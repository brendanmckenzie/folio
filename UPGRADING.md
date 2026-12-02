# Upgrading Folio

Folio is installed from a release tag (`#vX.Y.Z`), so an upgrade is deliberate:
nothing changes under you until you move the tag. What follows is the procedure, then the
per-migration ledger of what each schema change needs, then the things that are
silent when you skip them.

**Folio honours semver from 1.0.0.** A breaking change to the `exports` surface or
a `createFolio()` config key is a major version, and the CHANGELOG lists it
separately. There is no deprecation cycle and no maintained `1.x` branch: a wrong
design is replaced, the major version is bumped, and the break lands as a line in
your upgrade commit. Read [the ledger](#the-schema-ledger) before you bump, not
after.

---

## The procedure

Or let the CLI do the local half. Run the target release's own CLI, so the plan
comes from that release's ledger:

```bash
npx github:brendanmckenzie/folio#<new-tag> upgrade           # the plan; changes nothing
npx github:brendanmckenzie/folio#<new-tag> upgrade --apply   # steps 3 to 5, then a doctor
```

`--apply` refuses uncommitted changes to `package.json` or the lockfile, because
`git checkout` of those two files is its rollback. It prints step 7's remote
migrations and the deploy, in order, and never runs them. By hand:

```bash
# 1. Find the tag you want: an exact vX.Y.Z, never a branch, never a short SHA,
#    never a #semver: range (see below).
git ls-remote --tags https://github.com/brendanmckenzie/folio 'v*'

# 2. Read what changed between your tag and it: CHANGELOG.md, then the entries
#    below whose heading names the new tag.
git log --oneline <your-current-tag>..<new-tag>   # in a clone of the repository

# 3. Bump the tag, and delete the installed copy FIRST. See the trap below.
rm -rf node_modules/folio
npm install github:brendanmckenzie/folio#<new-tag>

# 4. Apply any new D1 migrations — local first, then staging, then production.
wrangler d1 migrations list  folio --local
wrangler d1 migrations apply folio --local

# 5. Typecheck. This is where a breaking API change surfaces.
npm run typecheck

# 6. Run it locally and click through the editor.
npm run dev

# 7. Deploy, then apply the same migrations remotely.
wrangler d1 migrations apply folio --remote
npm run deploy
```

Steps 4 and 7 are in that order on purpose: **apply migrations before the
Worker that needs them goes live.** Every landed migration up to `0010` is
additive (`create table` / `alter table add column`), so applying one ahead of the
deploy that uses it is safe — the old code never looks at the new column. The
reverse is not: a new Worker reading a column that does not exist yet is a 500 on
every request until the migration lands. `0011` is the first that is not purely
additive, and [its section](#0011-roles-move-to-site_roles-2026-09-29-v100) says what
that costs between the two steps.

### Tags, ranges and the lockfile

**Pin an exact tag.** `github:brendanmckenzie/folio#semver:^1.0.0` is valid npm
syntax and is deliberately unsupported. npm would resolve it against whatever tags
exist at install time, so the next fresh install (a new machine, a build with no
lockfile) could take a release you have not read, and a major version is a
migration you have to choose. Write `#v1.0.0`, and move it by editing that tag.

**The lockfile still pins a commit.** npm resolves the tag to a SHA and records it
as `resolved: git+ssh://.../folio.git#<sha>` in `package-lock.json`, so `npm ci`
installs byte-identical code even if a tag were ever moved. The tag is what you
read and bump; the lockfile is what guarantees what you get. Release tags are
protected against update and deletion on the repository, so the two agree.

### The trap that catches everybody

> **`rm -rf node_modules/folio` before reinstalling.**

npm skips a git package's `prepare` build when the directory is already there,
so you end up with the new source and **no `dist/`**. The symptom is imports
failing from a stack that names nothing you wrote. A clean install has never had
this problem, which is exactly why it survives so long unnoticed.

If you use pnpm, `pnpm store prune` is not enough either — remove the directory.

---

## The schema ledger

D1 migrations live in the **package**, and your `wrangler.jsonc` points
`migrations_dir` at `./node_modules/folio/migrations`, so bumping the pin is
what puts new files in front of `wrangler d1 migrations apply`. It records what
it has run, so it never re-runs one and never drops a table.

`wrangler d1 migrations list folio --remote` is the authoritative answer to
"what does this database still need". The table below is what each one is for,
and whether it needs anything from you beyond applying it.

| | Adds | Anything else to do |
| --- | --- | --- |
| `0001_init.sql` | The whole base schema | Nothing. See the note below about applying it over an existing database. |
| `0002_asset_refs.sql` | Asset edges in `content_refs`, so the media library can answer "used by N" | **Republish or reindex** — existing published documents have no asset edges until something writes them. |
| `0003_schedules.sql` | Scheduled publish and unpublish | Add `"triggers": { "crons": ["* * * * *"] }` and a `scheduled()` handler that calls `folio.runSchedules`. Without them the routes work and nothing ever fires. |
| `0004_shares.sql` | Draft share links | Nothing required. Set `draftMode: true` and render through `reader.page()` if you want reviewers to land on real URLs. |
| `0005_content_fts.sql` | `content_text` + an FTS5 index over it | **Reindex** — the index is written at publish, so existing content is invisible to search until you rebuild it. |
| `0006_auth.sql` | `sessions.provider`, a role-decided column, `auth_events` | Wire `folio.sweepAuth(env)` into your cron. Nothing breaks without it; the table just grows forever. |
| `0007_passkeys.sql` | The WebAuthn credential store | Add `passkeys()` to `auth.providers`. Listing it is the whole opt-in. |
| `0008_asset_organisation.sql` | Asset folders, tags, and six columns on `assets` | Nothing. Existing assets land at the root with no tags. |
| `0009` | **Permanently absent.** Nothing will ever take it: a migration numbered below `0010` cannot alter the tables `0010` creates on a fresh database, so the number is unusable. | — |
| `0010_forms.sql` | Forms and responses | Nothing required. Add a `form()` field to a block to embed one, and a `submitted` hook to forward responses. |
| `0011_sites.sql` | The site registry, a site column on stories, redirects, assets, folders, tags, forms, responses and shares, roles as grants in `site_roles`, preview grants; every global unique index re-keyed with the site leading | **Apply it, then deploy, within minutes, with no role changes or invitations in between**, then run the post-deploy grant statement. Read [the 0011 section](#0011-roles-move-to-site_roles-2026-09-29-v100) first: it changes what a rollback can do. |
| `0013_site_brands.sql` | One nullable `sites.brand` column | **Apply it before you deploy, on every deployment with `sites`**: this release's registry read selects the column, so a Worker deployed first fails every registry read with `no such column`. It is additive and safe ahead of the deploy. It changes nothing until you configure `brands`; read [the brands section](#0013-and-turning-brands-on-2026-09-30-v100) before you do. |
| `0014_form_logic.sql` | `forms.layout` (a form's sections) and `form_responses.unasked` (the questions a response was never asked) | **Apply it before you deploy**: this release's form reads select `forms.layout` and its response reads select `unasked`, so a Worker deployed first fails every form read with `no such column`. Both columns are additive with defaults (`'{}'` and `'[]'`), safe ahead of the deploy, and change nothing for a form until an editor gives it a condition or a section. Read [conditional questions](#conditional-questions-sections-and-prefill-2026-10-19-v110) before you do. |
| `0015_draft_data.sql` | One nullable column, `stories.draft_data` (a JSON mirror of the draft's root scalars, for the Data table) | **Apply it before you deploy**: the Data list selects it for anyone who may read drafts, so a Worker deployed first answers `500` to every editor. Additive and nullable, so safe ahead of the deploy. Then run `POST {base}/api/reindex?drafts=1` once. Read [draft values](#draft-values-in-the-data-table-v120) first. |
| `0016_option_sources.sql` | `option_lists` (the last good list per host option source) and `form_responses.option_labels` | **Apply it before you deploy**: v1.3.0 reads `option_lists` when it renders a form and selects `option_labels` in every response read, so a Worker deployed first fails both with `no such table` / `no such column`. Additive and safe ahead of the deploy. v1.3.0 is **roll-forward only**: read [that section](#v130-is-roll-forward-only) first. |
| `0017_form_actions.sql` | `forms.actions` (a form's attached actions), the `form_deliveries` log, and `form_refusals` (refused attempts, for the rate limit) | **Apply it before you deploy**: this release's form reads select `forms.actions` and every submission's rate check reads `form_refusals`, so a Worker deployed first fails both with `no such column` / `no such table`. Additive, safe ahead of the deploy, and independent of `0016`. v1.3.0 is **roll-forward only**: read [that section](#v130-is-roll-forward-only) first. |
| `0019_asset_access.sql` | `assets.access` and `assets.effective_access`, `asset_folders.access` and `asset_folders.effective_access` (visitor access for media-library files), and the `asset_purges` queue of edge purges owed for files that went from public to gated | **Apply it before you deploy**: this release selects the four columns and writes the queue, so a Worker deployed first fails every asset write with `no such column` / `no such table`. Additive, nullable and safe ahead of the deploy; every existing file reads null (public, inheriting), so nothing is gated until you configure `gate.allowsAsset` and an editor sets a value. Read [visitor access for files](#visitor-access-for-files-v160) first: it changes what a rollback can do. |
| `0020_upload_tickets.sql` | `upload_tickets`, the one-time upload URLs MCP's `create_upload` mints | **Apply it before you deploy**: `create_upload` writes the table and `{base}/upload/:ticket` reads it, so a Worker deployed first fails both with `no such table`; nothing else reads it. Additive and safe ahead of the deploy. |

`0011`, `0013`, `0014`, `0015`, `0016`, `0017`, `0019` and `0020` have landed. `0012` is still claimed and is **not in the package yet**: `0012_users_role_contract.sql` drops the two `users` columns `0011` retires, in the release after the one that carries `0011`, and its entry will repeat that it must never be applied in the same step as `0011`. `0018` is spec 39's claim and is not in the package; `0019` landed first, as `0013` did before `0012`, and the next free number is `0021`. `0013` is numbered after a file that does not exist yet, which is fine: wrangler applies whatever is unapplied by filename, so a database that takes `0013` first takes `0012` later.

**A note on `0001_init.sql`:** it is plain `create table`, not
`create table if not exists`. Applying it over a database that already has those
tables **fails loudly** rather than adopting it, which is deliberate — a silent
adoption would leave an older schema in place under a ledger claiming otherwise.
If you hit this locally, delete `.wrangler/state` and start again.

### Reindexing

Two migrations above say "reindex". So does any schema change of your own that
marks an existing field `indexed: true` or `searchable: true` — publish writes
those rows, so nothing existing has them.

```bash
curl -X POST https://your-site/folio/api/reindex \
  -H "authorization: Bearer $FOLIO_TOKEN"
```

Or `folio.reindex(env)` from a deploy step. It is batched and resumable — re-call
with the previous answer's `continueFrom` until it is null — and idempotent, so
racing a publish is harmless.

---

## The machine-readable ledger

`upgrade-ledger.json`, at the package root, is this document's schema ledger and
release headings as data: per migration, the release that first shipped it,
whether it is applied ahead of the deploy or with it, and what it needs afterwards;
per release, its migrations, the headings in this document that name its tag,
whether an older pin can be redeployed over it (`rollback`: `safe`, `conditional`
or `none`), and any release that must be deployed before it; and the claimed
numbers that have not shipped. `folio upgrade` computes its plan from it, and
`folio doctor` reads it to say which release a database's migrations came from.

**This document wins.** The ledger is derived from it, never the other way round,
and a unit test ([`test/unit/cli/ledger.test.ts`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/test/unit/cli/ledger.test.ts)) fails whenever the two disagree,
or when the ledger disagrees with `migrations/` or `CHANGELOG.md`. It checks the
fields a plan is computed from, not only the names: a migration is `with-deploy`
exactly when its row above says "apply it, then deploy"; it is followed by a reindex
exactly when its row says so (with drafts when the row says `drafts=1`); it belongs to
the release whose CHANGELOG section names it; a release is roll-forward only exactly
when one of its headings says so; the claimed files are exactly the unshipped ones
this section names; and a migration this section says must never share a step with
another ships in a later release that declares `requiresDeployed`. So a pull request
that adds a migration or a heading naming a release updates both, or fails
`pnpm test`.

---

## Two ledgers with confusingly similar names

They are unrelated and both are called "migrations".

| | **D1 migrations** | **Content migrations** |
| --- | --- | --- |
| What | Folio's database schema | *Your* documents, when *your* block schemas change |
| Where | `node_modules/folio/migrations/*.sql` | `src/migrations.ts` in your project |
| Written by | Folio | You |
| Run by | `wrangler d1 migrations apply` | `folio.migrate(env)`, or `POST {base}/api/migrate` |
| When | On upgrade | When you rename a field or a block type |

You need a **content** migration when you change a block's schema in a way that
strands stored data, which happens quietly:

- Rename a field and every stored document keeps writing to the old key. The
  value is still sitting in `blok.data`, invisible, and the field the admin now
  draws is empty.
- Rename a block *type* and every existing instance renders "Unknown block type"
  in the editor and nothing at all on the live page.
- Add a field with a `default` and existing documents have no such key at all —
  `Field.default` is read at *creation* only.

Both failures are quiet by construction, because the renderer iterates the
schema's fields and a key the schema no longer declares is never read again.

```ts
// src/migrations.ts
import { defineMigration, field } from 'folio/engine'

export const migrations = [
  defineMigration({
    id: '0001-hero-heading-to-title',
    description: 'Hero: heading → title',
    up: (_doc, ctx) => ctx.each('hero', (blok) => field.rename(blok, 'heading', 'title')),
  }),
]
```

Then `migrations` in `createFolio`, and run it from a deploy step:

```bash
curl -X POST https://your-site/folio/api/migrate -H "authorization: Bearer $FOLIO_TOKEN"
```

**Nothing runs automatically**, deliberately: a migration that ran itself on the
first request after a deploy would run inside a request whose CPU limit it can
exceed, on a cold Worker, with nobody watching.

The ids must **sort in run order** — `stories.schema_id` records how far a
document has come and compares lexicographically — and `createFolio` throws at
construction if the declared order and the sort order disagree.

Applying a migration to an already-migrated document produces **zero**
mutations, which is what makes the runner re-runnable after a partial failure
and makes "did that actually work" answerable by running it again and watching
nothing happen.

### The drift audit

The audit tells you which schema changes have already stranded data, so you can
find out before an editor does:

```bash
curl https://your-site/folio/api/audit -H "authorization: Bearer $FOLIO_TOKEN"
```

Or `folio.audit(env)`. It is also the Model screen in the admin.

---

## Things that need an eye on upgrade

### A story with no Durable Object opens with its content (2026-10-19) (v1.1.0)

**No action for a deployment that has never copied a database between
environments.** A Durable Object that already holds a draft is untouched, so every
document an editor has opened is as it was. There is no migration, no wire bump and
no config key.

What changed: a `stories` row whose Durable Object holds nothing (the usual cause is
copying D1 from production to staging, which does not copy object storage) used to
open **blank**, and the blank document was then frozen into the object. It now seeds
from the row's published copy, else its newest version, else blank, the first time
its draft is read. Restore also now works across differing root uids, where it used
to fail with "Cannot diff documents with different roots".

**Documents already seeded blank are not healed automatically**, because their
objects hold state. If an editor shows a **blank** page that renders fine on the live
site: open it, History, and restore the newest publish. That now succeeds. It saves
the blank draft first as a "before restore" version, so undoing it is restoring that
version.

### The wire version

`PROTOCOL_VERSION` ([`src/core/protocol.ts`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/src/core/protocol.ts), currently **5**) is carried by every
socket frame and every admin↔preview message. A mismatch is refused rather than
guessed at. **The release that carries `0011` bumps it from 4 to 5** (three wire
changes ride the one bump: the mutation log's `unset`, the preview bridge's
cross-origin rule, and the space channel being per scope), so an editor with a tab
open across that deploy is told to reload.

**This is not a compatibility mechanism and needs nothing from you.** Both ends
ship in the same deploy, so it is a guard against a stale browser tab, not
against a version skew you have to manage. The user-visible symptom of a bump is
that an editor who left a tab open across your deploy has to reload. Bumps are
cheap and are made freely.

### 0011: roles move to `site_roles` (2026-09-29) (v1.0.0)

`0011_sites.sql` gives every row a site (`default`, on a deployment that
configures no `sites`) and moves each person's role off `users` into a grant in
`site_roles` on the scope `*`. The migration backfills one `*` grant per user from
`users.role` and `users.role_from`. **From this release on, Folio reads and writes
roles only in `site_roles`.** `users.role` and `users.role_from` stay in place,
unread, until `0012` drops them. With no `sites` configured nothing you can see
changes: one site, one role per person, the same URLs and cache tags.

**Apply `0011`, then deploy, within minutes, and change no roles and invite nobody
in between.** Until the new Worker is serving, the old one is still reading and
writing `users.role`: a role changed or a person invited through it in that window
lands only in the old column and is not carried over. The old code also **cannot
create an asset tag or a form** in the window: its `on conflict (slug)` and
`on conflict (name)` no longer match a unique index, so both fail. Nothing closes the window
for you, deliberately — a trigger mirroring the old column would collide with the
seeds' own grant insert and, on a rollback, mint grants from every old-code edit.

**When the deploy finishes, run this once.** It is idempotent. It gives anyone who
signed in for the first time during the window (a provider that creates accounts
cannot be told to wait) the `*` grant their row says, and touches nobody else:

```sql
insert into site_roles (user_id, scope_id, role, role_from, created_at)
  select id, '*', role, role_from, created_at from users
  where id not in (select user_id from site_roles);
```

Then check that it left nobody out, which should answer `0`:

```sql
select count(*) from users where id not in (select user_id from site_roles);
```

**Seeds and bootstrap SQL change shape.** A user is two inserts now, and neither
names `users.role`, so the same statement works before and after `0012`:

```sql
insert into users (id, email, name, created_at) values ('usr_admin', 'admin@example.com', 'Admin', 0);
insert into site_roles (user_id, scope_id, role, created_at) values ('usr_admin', '*', 'admin', 0);
```

A script of your own that inserts `users (…, role, …)` still runs against `0011`,
but the role it names is ignored: the person signs in as `viewer` until they have
a grant. Change it to the shape above.

**Rolling back to a build before `0011`** works on a deployment that never turned
`sites` on, with two costs. The old code reads `users.role`, which is each
person's role as of the migration, so first restore the column from the grants,
which are all `*` grants on such a deployment:

```sql
update users set
  role = coalesce(
    (select role from site_roles where site_roles.user_id = users.id and scope_id = '*'),
    'viewer'),
  role_from =
    (select role_from from site_roles where site_roles.user_id = users.id and scope_id = '*');
```

And the old code **cannot create an asset tag or a form** against `0011`: its
`on conflict (slug)` and `on conflict (name)` no longer match a unique index, so
both inserts fail until you roll forward again. Everything else works.

**Rolling forward again** after a rollback: the grants are as they were when you
rolled back, and the old code wrote only to `users.role`, so a role it changed is
stale in `site_roles` — a person it demoted would get their old role back. Deploy,
then resync every `*` grant from the column once (instead of the post-deploy
statement above, which fills only missing grants):

```sql
insert into site_roles (user_id, scope_id, role, role_from, created_at)
  select id, '*', role, role_from, created_at from users where true
  on conflict (user_id, scope_id) do update
    set role = excluded.role, role_from = excluded.role_from;
```

**Turning `sites` on is the point of no return.** Once a deployment has a second
site, code with no site dimension would serve every site's rows as one site, so
there is no rolling back past this release from there. Roll forward instead.

**`0012` comes in the release after, never in the same step.** It drops
`users.role` and `users.role_from`. Applied together with `0011` from a build
before `0011`, it removes the column the still-running old Worker signs people in
with, and takes sign-in down until the deploy finishes. Deploy the release that
carries `0011` everywhere it will go, then take `0012` with the next one.

### Turning `sites` on: what the host changes (2026-09-29) (v1.0.0)

Applying `0011` and deploying this release changes nothing you can see. **Adding
`sites` to `createFolio` is a separate act with its own costs**, and the point of no
return: once a second site exists, code with no site dimension would serve every
site's rows as one, so there is no rolling back past it (roll forward). Do it on
staging first, and only after the post-deploy grant statement above has answered `0`.

**1. Three kinds of hostname, and the admin moves.** Each site has live hosts
(`alpha.example`), optionally a preview origin (`https://preview.alpha.example`), and
the deployment has one admin origin (`sites.admin`, `https://cms.example`). Route all
of them to the Worker. **The admin origin must not be any site's live host or preview
origin**, and every hostname is unique across the deployment; the registry refuses a
clash. If the admin was on a site's host until now, **it moves, and that has two
costs for editors**: their session cookie belongs to the old host, so they sign in
again, and passkeys bind to the admin host (`rpId`), so they **re-enrol each passkey**
on the new one. Moving `sites.admin` later costs the same again.

**2. `createFolio`.**

```ts
sites: { admin: 'https://cms.example', settings: 'siteSettings' },   // settings is optional
route: (path, locale, site) => {          // required with `sites`; `site` is the third parameter
  const tail = path ? `/${path}` : '/'
  return site?.hosts[0] ? `https://${site.hosts[0]}${tail}` : tail   // absolute on a site's host
},
```

`route` gained its third parameter and, with `sites`, must answer an **absolute** URL
for a site, because the admin is on another origin. A host with no `sites` keeps
`(path, locale)` and is not affected.

**3. Every reader is built from a request.** `folio.reader(env, req)`, or
`folio.reader(env, { site: 'alpha' })` for a caller with no request (a sitemap build,
a cron), which reads that site's live surface. **`folio.reader(env)` throws** with
`sites`, as does every top-level one-shot read (`folio.published(env, …)`), because
answering as no site would give an empty sitemap and no error. Grep for `.reader(env)`
and for `folio.published(`, `folio.storyAt(`, `folio.query(` in your own code.

**4. The cached loopback passes props.**

```ts
this.ctx.exports.CachedPages({ props: await folio.cacheProps(req, this.env) })
  .fetch(req, { cf: { cacheKey: folio.cacheKey(req.url) } })
```

Without it two sites at the same path share one cache entry, and a preview origin's
`noindex` reaches the live site. `cacheProps` takes the environment because the
registry read needs the binding. To check it against a deployment, run, from a checkout of the Folio repository (scripts
are not in the package),
`node scripts/cache-probe.mjs <live url> --admin <admin origin> --site <id> --preview <preview origin> --token …`
(the script's `--help` has the rest): it reports that the preview origin is its own
entry and that one publish purges both.

**5. Live hosts answer only `{base}/asset/:key` and `POST {base}/f/:id`.** An editor's
bookmark to `alpha.example/folio` would fall to your router's 404. Add, before
`folio.handle`, a redirect for a `GET` or `HEAD` on any host that is not the admin
origin, for `{base}` and `{base}/…` other than `{base}/asset/…` and `{base}/f/…`, to
the same path and query on the admin origin.

**6. Scripts and tokens.** Writes go to the admin origin under the site's segment:
`https://cms.example/folio/~alpha/api/v1`. A route that needs a scope and gets none is
`400 site_required`, and that includes a bare `{base}/mcp`; use `{base}/~alpha/mcp` or
a token bound to the site. Existing tokens are unbound (`site` null) and keep working
with the `~<site>` segment. Mint a bound one with `POST /tokens` and `site` (a bound
token can never hold `admin`). Idempotent upserts are unchanged, scoped by the
binding.

**7. People.** Roles become grants per scope. Every existing person holds one grant on
`*`, which on a deployment with `sites` means **that role on every site**: after you
turn `sites` on, edit each person's grants on the Access screen (or
`PATCH /users/:id` with `grants`) before you create the second site, or they are an
editor of all of it. Sign-in providers: `provision.role`, `roleFromClaim`'s `default`,
and `provision: { create: true }` with no `roleFrom` are **refused at construction**;
map directory groups to scopes with `roleFromClaim({ map: { group: { scope, role } } })`
or a `RoleMapper` answering `{ alpha: 'editor' }`. A person placed by a provider has
their grants replaced at each sign-in and cannot be edited by hand.

**8. Sites.** `0011` inserted the `default` site (`live`, no hosts). In the Sites
screen (or `POST /api/sites`) give it its hosts and, if you want drafts previewed on
their own origin, a preview origin. Until a site has a live host and status `live`, its
host is your router's 404. Then create the others.

**9. Hooks and the wire.** Every hook payload gains `site` and, when the event purged,
`purge`; `siteChanged` is new. Both are additive. Open editor tabs reload once
([the wire version](#the-wire-version)).

**Getting it wrong is mostly loud**: the constructor throws for a missing `route`, a
bad `sites.admin`, or a provisioning shape it cannot honour, and `reader(env)` throws
where it would otherwise answer empty. What is silent is a cache with no props (two
sites sharing an entry) and a purge issued from the wrong entrypoint, so run the probe.

### 0013 and turning `brands` on (2026-09-30) (v1.0.0)

`0013_site_brands.sql` adds one nullable column, `sites.brand`. **Applying it and
deploying this release changes nothing you can see beyond the additive fields
below.** Apply it before the deploy on a deployment with `sites`, because the new
Worker selects the column on every registry read. A deployment with no `sites` never
reads the table.

**What every deployment sees, `brands` or not.** All additive, all new keys:

- **Every hook payload carries `brand`**, `null` without `brands`, on single-site
  deployments too. A host that forwards a payload verbatim, or compares one for exact
  equality, now sees the key.
- **`GET {base}/api/sites` rows and `/me`'s `sites.scopes[]` carry `brand: null`**, and
  `GET {base}/api/sites` answers `shared: true` at the top.
- **`GET {base}/~<site>/api/v1/schema` gains `scope`** on a multi-site deployment, and a
  scoped MCP session's `instructions` gain one sentence naming the site.
- **A v1 404 from `pages/{path}` and `documents/by-path/{path}` carries `error.miss`**
  (`redirect`, `gone` or `not-found`), and `reader.miss()` answers `headers` (`Cache-Control`
  and the `Cache-Tag` a later publish at the path purges). A client that treats any 404 as
  a miss is unchanged.
- **`MagicLinkMail` gains `scope?`** on a deployment with `sites`, parsed from the
  sign-in's `next`.
- **`folio/server` and `folio/core` export the multi-site types and the scoped tag
  builders** (`SitesConfig`, `SiteRef`, `HookBase`, `siteTag`, `pathTag`, and the rest).
- **A block registry that repeats a name now throws at construction**, and so does an
  object registry whose key is not its block's name. Both used to keep the last block
  and drop the first without a word.
- **A v1 read of a layer nobody has written is now `404`, and a layer is created by its
  first write.** Before, reading a layer created the row. It
  applies to every deployment with `sites`; a deployment with no `sites` still creates a
  singleton by asking for it. A script that read a layer to create it writes first
  (`PATCH …/fields` with `{ fields: {} }`).
- **`FolioConfig` is a union**, `FolioSingleConfig | FolioBrandedConfig`. Every config
  literal still type-checks; `Partial<FolioConfig>` no longer spreads over a base config, so
  write `Partial<FolioSingleConfig>`.

**Turning `brands` on is its own change**, for a deployment whose sites do not share a
design. Each brand has its own blocks, types, preview and policy, and a site belongs to
one. Do it on staging first.

**1. Set every existing row's brand, right after `0013` and before the deploy that
configures `brands`.** A site or group with no brand, or a brand `brands` does not name,
is left out of the registry: it has no chain and answers `404 No site or group` at every
`~<scope>` and its hosts serve nothing. `0011` inserted `default` with no brand, so on
its own the deploy serves every `default` page as a 404:

```sql
update sites set brand = 'atlas' where id = 'default';
```

Use your own brand id, and repeat for every other site and group you already have. The
column is unread until `brands` is configured, so this is safe to run ahead of the
deploy. Groups take their sites' brand, and a site and its group must agree.

**2. There is no `shared` scope.** A branded deployment's chain is a site and its group,
and `~shared` is a `404` whose rows nothing can read or write. If you keep content in
`shared`, copy it into each brand's own scope first.

**3. Config moves.** `blocks`, `root`, `types`, `globals`, `previewCss`, `previewWrap`,
`gate`, `forms`, `describe` and `migrations` move into `brands.<id>`, and `sites.settings`
becomes `brands.<id>.settings`. Everything about people and requests stays at the top.
[The configuration reference](docs/configuration.md#many-brands-in-one-deployment) has the
shape and the construction refusals, which name the key.

**4. The Vite plugin takes a record.** `folio({ blocks: { atlas: './…', harbour:
'./…' } })` builds `folio-preview-<brand>.js` and `.css` per brand and defines
`__FOLIO_ASSETS__` with a `brands` map, which you pass to `createFolio`'s `assets`
unchanged. **A record with `cssCodeSplit: false` fails the build**, at the top level or on
the client environment, because one stylesheet would carry every brand's CSS into every
brand's preview. Remove the flag. A string `blocks` is unchanged, byte for byte, and keeps
`cssCodeSplit: false`.

**5. Content migration ids carry the brand.** Every id starts `<brand>/`
(`harbour/0001-fifty-fifty-to-feature`), refused at construction otherwise, because
`schema_migrations` is keyed by id alone. **Converting an existing deployment is not
supported.** Its documents carry the old unprefixed ids in `stories.schema_id`, and
`schema_migrations` records them, so after the rename every document reads as behind and
the next `migrate` runs every migration again. The built-in `field.*` helpers are
idempotent; an `up` of your own may not be. A brand that has no migrations is unaffected.

**6. Hosts read through a brand.** `folio.registry` throws on a branded deployment;
`folio.registryFor(brand)` answers a brand's block registry, and `folio.render(doc,
{ resolution })` takes its brand from `resolution.site`, throwing without one.
`folio.reader(env, req)` reads the request's site as before, and `(await
reader.site())?.brand` is the brand. A hook tells brands apart by the payload's `brand`.

**7. Scripts and tokens name a scope.** On a branded deployment `{base}/api/v1/schema`
with no scope is `400 site_required`, as are unscoped `POST /migrate`, `/reindex`, `GET
/audit`, `/migrations` and `/assets/describe`. Call them under `{base}/~<site>/…` (the
route runs that site's brand over that brand's sites), or bind the token to a site. A
bound token cannot reach a site of another brand.

**8. The brand id is permanent once rows carry it.** Renaming or removing a key in
`brands` takes every row holding the old id out of the registry, so its hosts stop
routing and every `~scope` is a `404`, and `PATCH { brand }` is `409` on a scope that
holds content even where the registry is the same. Repair it with SQL, applied with the
deploy that renames the key:

```sql
update sites set brand = '<new>' where brand = '<old>';
```

Changing a site's brand through the admin works only while the scope holds no content
(stories, assets, folders, tags, forms, responses or redirects), and never on a group
that has sites. Do it on a scope nobody is editing: another Worker isolate answers the
old brand for up to ten seconds after the change.

**9. The admin origin is brand-neutral and moving it costs every passkey.** A branded
deployment has one sign-in, so `sites.admin` belongs to no brand, and sign-in mail is
sent from one address. `MagicLinkMail.scope.brand` lets `send` word the mail per brand.
Passkeys bind to the admin host; see [step 1 of turning `sites` on](#turning-sites-on-what-the-host-changes-2026-09-29-v100).

**Going back** is a config change: remove `brands` and restore the single-registry keys.
The brand column is then unread, `shared` is a scope again, and nothing stored changes.
Brand-prefixed migration ids stay in `schema_migrations` and in `stories.schema_id`, so a
deployment that goes back renames its list to the old ids by hand.

### Conditional questions, sections and prefill (2026-10-19) (v1.1.0)

`0014_form_logic.sql` adds `forms.layout` and `form_responses.unasked`. **Apply it
before you deploy**, the same rule as `0013`: the release selects both columns, and a
Worker that reaches a database without them fails every form read with `no such
column`. Applying it first is safe, because both are additive and default to "no
sections" and "nothing unasked".

Nothing changes for a form until an editor gives a question a condition, a
requirement rule, a section or a prefill. What changes in the code regardless:

- **`ResolvedFormField.required` now means "required unconditionally".** A question
  stored as required that is conditionally asked (its own `showIf`, or its section's)
  or that has a `requireIf` compiles to `required: false` plus
  `requireIf: { all: [] }`. For every form that exists today nothing differs. A host
  that renders `required={field.required}` and has no client logic stays correct,
  because it can never put a browser `required` on a question that might not apply
  (which would make a no-JavaScript form unsubmittable). A host that evaluates the
  rules itself calls `formState(form, answers)` from `folio/core`, which reads the
  same answer off the descriptor that the server reads off the stored row.
- **`ResolvedForm.sections` is always present** (`[]` with none), `LayoutCell` gains
  `required`, and `formLayout(form, answers)` now evaluates when given answers
  (before, the second argument was accepted and ignored). With no answers it shows
  everything, which is what a no-JavaScript render wants.
- **A response records what it was never asked.** `submitted`'s `response` and the
  response reads gain `unasked: string[]` (`[]` for a form with no logic and for every
  response stored before `0014`). A question that was not asked is not validated, an
  answer posted for it is dropped rather than stored, and a file uploaded for it is
  never written. The responses table reads `not asked` and the CSV `(not asked)`.
  Blank answers still store no key, so `—` means "no answer recorded".
- **`version` moves for more edits.** `shapeOf` now covers everything the server
  enforces, so a first save that changes a question's `max`, `min`, `pattern`,
  `accept` or `maxBytes` bumps `version` and fires `formChanged`, where before it only
  purged. Label, help, placeholder, translation, layout, `hold`, `prefill` and which
  unconditional section a question is in still bump nothing.
- **`FieldCondition` gains `includes`**, the one way to ask about a `checkboxes`
  answer. An admin bundle older than this release reads it as unrecognised and hides
  the field, which is the safe wrong answer that file already chose.
- **New exports from `folio/core`**: `formState`, `answersFrom`, `prefillAnswers`,
  `MAX_FORM_SECTIONS` and the types `FormState`, `FormSection`, `FormLayout`.
- **Prefill is opt-in per question** (`prefill: 'query'`), never on by default. A host
  that already seeds inputs from the query string by hand keeps working untouched.

**The rollback hazard.** A build from before this release reads a form's questions
through a validator that does not know the new keys, so it strips them: every
conditional question becomes unconditional, and one that was "required whenever
shown" becomes required always, which can block visitors it never applied to. The
columns stay in the database and the older build ignores them. If you must roll back,
clear `required` on the conditional questions first, or roll forward instead.

### Draft values in the Data table (v1.2.0)

`0015_draft_data.sql` adds one nullable column, `stories.draft_data`. **Apply it
before you deploy**, the same rule as `0013` and `0014`: the Data list selects the
column for anyone who may read drafts, so a Worker that reaches a database without it
answers `500` to every editor opening a type under Data. Applying it first is safe,
because the column is additive and nothing reads it until the new Worker runs.

Then run the backfill once, after the deploy:

```
curl -X POST -H "content-type: application/json" -d '{"batch":200}' \
  "$ORIGIN/folio/api/reindex?drafts=1"
```

Repeat with `"continueFrom"` set to the previous answer's `continueFrom` until it is
`null`. It is the admin's call (`ADMIN`), the same shape as `reindex`, safe to repeat
and safe beside editors. `dryRun: true` only counts the stories a run would visit and
writes nothing. Without it a record nobody edits keeps blank cells in the table until
somebody does: the Durable Object mirrors a draft's values when it is edited and when
it is created with content, and never on a read.

What changes in the table:

- **A person who may read drafts sees the draft's values** where a story has them. A
  value that differs from the published copy is italic with a dotted underline. A
  token holding `content:read` alone, or anyone who may not read drafts, sees
  published values only, in published order.
- **Every column header sorts**, not only the title and last edited. An indexed
  column orders by the value the cell shows: numbers numerically, dates by instant,
  booleans false first, text without regard to case, and rows with no value last in
  either direction. It pages by offset, so editing a row across a page boundary can
  repeat or skip a row until the next reload.
- **`GET {base}/api/documents?sort=field:<name>`** is the route behind it, internal
  like every unversioned `{base}/api` route. It needs `?type=` and an `indexed` field
  of that type's root block, or it answers `400`.

A Worker deployed before the migration keeps its unpublished-changes badge: the
Durable Object writes the mirror as a statement of its own, so a missing column is
logged and costs nothing else. If you roll the Worker back the column is unread and
harmless.

### Render parameters (v1.2.0)

**No action; one caching rule to know.** `reader.page(path, opts)` and `reader.recordBy()` take
`params` (a `Record<string, Json>`, read in a block as `resolution.params`), `search` (the term
`searchable` collections run against) and `cacheable`. `folio.resolve(doc, { params })` takes
`params` too, and `defineBlock` takes `previewParams`. If a host React context carries the
`?tag=` or `?page=` a block reads, replace it with `params`, and a block's `render` then reads
`resolution.params` instead.

- **A page given `params` answers `Cache-Control: no-store` with no `Cache-Tag`**, unless you also
  pass `cacheable: true`, which asserts the params are a pure function of the request URL.
  Folio cannot see what they depend on. Never set `cacheable` for anything derived from a
  cookie, a random value or geography. A draft and a gated page stay `no-store` regardless.
  No existing call passes `params`, so no existing response changes.
- **`previewParams`** on a block gives the editor's preview, `?_folio=draft` and the MCP
  screenshot a representative `resolution.params`. Merged root first, depth first in slot
  order, first declaration of a key winning. `GET {base}/api/audit` reports
  `preview-params-conflict` when two block types declare one key with different values.

### `reader.recordBy` and `unique` fields (v1.2.0)

**No action; opt-in.** `text({ indexed: true, unique: true })` marks a root field no two
published records of one type hold in common (per owning scope and locale), and
`reader.recordBy(type, field, value)` answers a `FolioPage` for the record that holds a value,
for a route like `/illustrator/:slug`. Nothing changes for a site that does not use the flag. No
migration and no `PROTOCOL_VERSION` bump.

- **Declaring `unique` over content that already has duplicates does not break the deploy, but
  the first publish of any record in a duplicate group is refused (`409 conflict`) until one of
  them changes.** The publish check only looks at the record being published. The audit
  reports `unique-duplicate` for fields that are already declared, so it cannot warn you
  first: deploy, run `GET {base}/api/audit`, and fix each group it names.
- **Enforcement is at publish only**, on the admin, the v1 publish route, bulk publish and the
  scheduler. A draft may hold a duplicate. Two publishes of one value in the same instant can
  both pass; the audit finds the result.
- **Answer a `recordBy` miss `Cache-Control: no-store`.** A record's publish purges by
  `story:<id>` and `type:<t>` and emits no `path:` tag, so a 404 cached with `reader.miss()`'s
  headers outlives the publish that creates the record. Send only a hit's `page.headers`.
- **The draft half reads `stories.draft_data`**, so apply `0015` before deploying a Worker that
  calls `recordBy` in draft mode. A draft is found only for an editor; a share link never
  admits a record.
- **A slug change writes no redirect.** Keep your own map if a record's old URL must forward.

### Previewing a record through a host page (v1.2.0)

**No action; opt-in per type.** A `record` type may now declare `previewPath`, the
path of a routed page of yours, as a singleton already could. The editor then opens
that record on that page, rendered with `resolution.record` set to the record's id
and its **draft** at `resolution.docs[id]`, updating on every keystroke. A record
type without `previewPath` keeps form mode exactly as before.

The page's own block draws the record, so this is the host's work:

```tsx
render: ({ heading }, resolution) => {
  const author = resolveReference(resolution.record, resolution, ['author'])
  return <main><h1>{heading}</h1>{author ? <AuthorCard name={String(author.data.name)} /> : null}</main>
}
```

`resolution.record` is undefined on every render outside the editor's preview, so a
block falls back to its normal data path and a live page is unchanged. If you built
a "record preview" workaround page, a routed page whose only job was to show one
record, point `previewPath` at it and read `resolution.record` there instead of
whatever it used to find the record. The preview is editor-only: there is no share
link for a record, and the `?_folio=preview&record=<id>` request is handed back to
your router for a draft render. No migration, no `PROTOCOL_VERSION` bump.

### Referenced documents resolve two hops deep (v1.2.0)

**A behaviour change with no migration.** `resolve()` now loads the documents that a
page's referenced documents reference, so a record's own `reference` and `references`
fields resolve inside its `content`. Before, `content` rendered with `docs` emptied and
a nested record came out as nothing.

- **`resolution.docs` can hold second-hop documents.** A host that reads it as "exactly
  what this page points at" sees extra entries. Their story rows were already in
  `resolution.stories` and the page's cache tags now carry `story:<id>` for each, so
  publishing one purges the page.
- **`content` nests exactly one level.** A reference met inside a `content` render
  resolves as data (`id`, `title`, `data`, `url`) with `content: null`; so does a
  document already being rendered above it, which is what stops a cycle. Draw a
  nested record's card from `data`.
- **Nothing past the second hop is loaded**: a third-hop field resolves to nothing.
- **Three bounds on the second hop.** At most 50 documents are loaded per resolve (the
  rest resolve to nothing, though their story rows still load), the page itself is never
  one of its own references, and a gated page is dropped because `resolve()` has no
  visitor. A first-hop reference to a gated page is the documented gap in
  [`docs/specs/platform/visitor-access.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/platform/visitor-access.md), unchanged by this.

A published page with no second-hop references costs the same two reads as before. A
page that reaches one costs four, in two concurrent pairs.

### Explicit slugs are no longer truncated (v1.2.0)

**A behaviour change.** A slug supplied on a create or rename, in the admin or as `slug`
through `{base}/api/v1`, used to be cut silently at 64 characters. It now keeps its
length up to 200, exported as `MAX_SLUG` from `folio/core`, and a longer one is a
`400 bad_request`. A slug derived from a title is still cut at 64. The 200 check runs after
the `-2`, `-3` collision suffix, so a 200-character slug that collides is refused too.
`slugify(input, max = 64)` gains the optional `max`.

Nothing is rewritten: a path already stored keeps its 64 characters. What changes is that a
script which sent a 90-character slug and got 64 back now gets 90, so a URL you derived from
the response by hand, or a redirect you wrote against the cut one, no longer matches.
`GET {base}/api/v1/documents/by-path/*` also accepts a path up to 1024 characters, up from 500.

### `date` fields and field groups (v1.2.0)

**One thing to check if you switch a field.** `date({ time?, indexed? })` is a new field
kind that stores `YYYY-MM-DD`, or with `time: true` a UTC instant
`YYYY-MM-DDTHH:mm:ssZ`. It is additive: a field you do not change is untouched.

- **Switching an ISO `text` field to `date` is a builder change, not a data migration.**
  Stored values that do not fit the form (a freehand `3 March`, an impossible `2026-02-30`)
  render as written and are listed by `GET {base}/api/audit` as `date-invalid`. Run the audit
  after the change and fix what it names. The v1 documents API refuses such a value from then on.
- **`Field['kind']` gains `'date'`.** A host with an exhaustive `switch` over it needs a case,
  which is a compile error rather than a silent miss.
- **An indexed `date` fills both `content_index` columns**, so `order`, `gte` and `lte` agree.
  An `indexed` ISO `text` field already projected both, so switching it needs no reindex.
- **A `date` field is not search text.** Full-text search indexes `text`, `textarea` and
  `richtext` only, so a field switched from ISO `text` to `date` leaves the search index at
  the next publish, and a search excerpt stops quoting the stamp.

Every field also accepts `group`, a heading the inspector draws over consecutive fields that
share it. It is presentational and changes nothing stored or rendered. The audit's `group-split`
check reports a group whose fields are not declared together.

### `folio/vite` pre-bundles React's CommonJS entries (v1.2.0)

**Nothing to do; one thing you may delete.** `folio/vite` now adds `react`,
`react/jsx-runtime`, `react/jsx-dev-runtime` and `react-dom`, as well as
`react-dom/server.edge`, to the Worker environment's `optimizeDeps.include`. Without them a
dev server that took the installed package died at startup with `ReferenceError: module is not
defined`. A host that added those lines to its own `ssr.optimizeDeps.include` to get past that
can remove them. A host that renames the Worker environment away from `ssr` still repeats the
list under its own name.

### Search boxes bound their term (v1.2.0)

**A behaviour change, small.** D1 refuses a `LIKE` pattern over 50 bytes, so a long term typed
into a Data, media, redirects or form-responses search box used to answer `500`. The term is now
cut to fit (counting wildcards, escapes and UTF-8 bytes) and matches on its prefix, and the same
bound applies to `contains` and `startsWith` in content queries. `%`, `_` and `\` in a term now
match themselves in the four admin search boxes, where before they acted as wildcards.

### Form option sources (v1.3.0)

`0016_option_sources.sql` adds one table and one column. Apply it before you deploy.
Nothing changes for a form until an editor gives a question a source. What changes
in the code regardless:

- **`FolioForms` gains `sources`**, per brand on a deployment with `brands`. It is
  optional, and absent means only the built-in `content` source is offered.
- **`ResolvedFormField` gains `optionsFrom`** on a sourced question: `{ source, types?,
  unavailable? }`. `options` already holds the full list, so a host that renders
  `field.options` needs no change. `unavailable: true` means the list could not be
  read and only the editor's typed extras are present. Render that however your
  design says "temporarily unavailable". `reader.page()` does not edge-cache such a
  page.
- **A content-sourced question whose list is empty, and which has no typed options,
  is not asked**: it arrives with `showIf: { any: [] }`, so `formLayout` omits it,
  and the response lists it in `unasked`.
- **`FormResponse` and the response reads gain `optionLabels`**, `{ [question]: {
  [value]: label } }`, holding what the visitor read when they chose. It is `{}` for
  every response stored before `0016`. A content option's value is a story id, so a
  `submitted` hook that showed the raw value now shows `stry_…`: read the label from
  here.
- **A new submit refusal**: `folio_status=error`, JSON `code: 'source_unavailable'`,
  HTTP 503, sent only when a question's list has never loaded and the visitor
  answered it or it is required.
- **The CSV** puts a sourced question's labels in its column and the stored values
  in a following `<name>:value` column.
- **Add `await folio.refreshOptionSources(env, { waitUntil: ctx.waitUntil.bind(ctx) })`
  to `scheduled()`** if you register a host source. Without it, a list refreshes only
  on saves and submissions.
- **A question Folio cannot read is now dropped on its own**, and logged, rather than
  emptying its whole form.
- **New exports**: `folio/core` gains `CONTENT_SOURCE`, `MAX_SOURCED_OPTIONS`,
  `materialiseOptions`, `hasUnavailableOptions` and the types `OptionsFrom`,
  `ContentOptionSettings` and `ResolvedOptionsFrom`. `folio/server` gains the types
  `FolioOptionSource`, `OptionSourceInput` and `OptionSourceItem`.

### Form actions (v1.3.0)

`0017_form_actions.sql` adds a column and two tables. Apply it before you deploy.
Nothing changes for a form until code registers an action, with one exception:
**refused submissions now count against `ratePerHour`**. A visitor who is answered
`invalid` ten times in an hour is then answered `rate`. What changes in the code
regardless:

- **`FolioForms` gains `actions`**, per brand on a deployment with `brands`. Write each
  with the new `formAction`. A publisher attaches an action to a form in the builder,
  maps its inputs to questions and writes the text of each refusal code.
- **New exports from `folio/server`**: the value `formAction`, and the types
  `FormAction`, `ActionInputDef`, `ActionInputKind`, `ActionSettingDef`, `ActionCodeDef`,
  `CheckContext`, `CheckResult`, `DeliverContext`, `DeliverResult`, `ActionQuestion`,
  `DeliveryStatus`, `DeliveryFailureCategory`, `DeliveryRow`, `DeliveryRunReport`,
  `DeliveryFailure`, `FolioForms`, and the four payload types `ResponseValue`,
  `FormResponse`, `FormMeta` and `SubmittedFile`. **A host that redefined those four
  locally may delete its copies.** The vocabulary (attachments, `refusalsOf`,
  `validateSettings`) is public from `folio/core`.
- **`ResolvedForm` gains `refusals`** and a native refused submission redirects with
  `folio_status=refused&folio_reason=<action>.<code>`. Render the text by lookup, and
  never print the parameter, which is attacker-controlled:

  ```ts
  const reason = params.get('folio_reason') ?? ''
  const text = form.refusals?.[reason]
    ?? form.refusals?.[`${reason.split('.')[0]}.error`]
    ?? 'We could not accept that submission.'
  ```

  The second fallback covers a page cached before a deploy that added a code. The key
  is absent when the form has no checking action, so an existing descriptor is
  unchanged. A JSON submission gets the resolved message in `error.message`, with
  `reason` beside it.
- **`ScheduleRunReport` gains `deliveries`**, present only on the `folio.runSchedules`
  call that finishes the sweep (`continueFrom` null). That call also retries failed
  deliveries, so a `scheduled()` that already loops on `continueFrom` needs no change;
  without a cron a delivery gets its first attempt and no retries.
- **Configuring actions needs `publisher`.** An editor can still change everything else
  on a form.

### Form steps and the `folio/form` hook (v1.3.0)

This ships in the same v1.3.0 as form option sources and form actions, after them. It
adds no migration and no config key: steps live in `forms.layout`, the JSON column
`0014_form_logic.sql` added. Nothing to run. What changes in the code regardless:

- **A form with no steps compiles byte-for-byte as before.**
- **New subpath `folio/form`**: `useFolioForm`, an optional headless React hook, and the
  types `FolioForm` and `FolioFormOptions`. A host that does not import it is
  unaffected.
- **New `folio/core` names**: `checkSubmission`, `stepStatus`, `readSubmitStatus`,
  `statusLocation`, `SUBMIT_STATUSES`, `DEFAULT_STATUS_MESSAGES`, `MAX_FORM_STEPS`, and
  the types `AnswerRefusal`, `SubmissionCheck`, `StepStatus`, `SubmitStatus`,
  `SubmitStatusRead`, `FormStep`, `LayoutStep` and `ResolvedFormStep`.
- **`FormLayoutView` gains `steps`** (additive; `sections` is unchanged).
- **`ResolvedForm.steps` and `ResolvedFormField.step` appear only on a stepped form.**
  A host that ignores them renders a stepped form as one page, which works.
- **The submit route's status texts now come from `DEFAULT_STATUS_MESSAGES`**, with no
  change in wording.
- **`LayoutRow.key` is stable under conditions**, so a keyed row keeps its identity
  as other questions appear and disappear.
- **A required action input mapped onto a question on a conditional step is now a
  mapping problem**, like one on a conditional section, because the question is not
  always answered.

Rolling back is covered under "v1.3.0 is roll-forward only" below, where steps add one
item. A host importing `folio/form` must also remove that import to build against v1.2.x.

### v1.3.0 is roll-forward only

**v1.3.0 cannot be rolled back to v1.2.x.** If something is wrong after the upgrade,
deploy a v1.3.x fix. Do not redeploy a v1.2.x pin. A v1.2.x build reading a v1.3.0
database breaks the following, and none of it is undone by redeploying v1.3.0 (spec 37's
items come first, spec 36's after them, the form steps' last):

- **Enquiries are lost while visitors are told they were received.** On any form
  with a sourced question that has no typed options, v1.2.x reads the whole form as
  having no questions. Pages cached by v1.3.0 keep showing it for up to a week, and
  every submission to it is stored empty, answered `ok`, and handed to your
  `submitted` hook with no answers.
- **A sourced question is un-sourced for good** if anyone saves its form in the
  v1.2.x builder: the older build strips the source on save, and rolling forward does
  not bring it back.
- **The builder shows those forms with no questions**, and a save from there
  overwrites the stored questions permanently.
- **Responses taken meanwhile have no option labels**, so their content-sourced
  answers read as story ids in Responses and the CSV, permanently.
- **Checks stop running.** A form that relied on one accepts what it would have
  refused.
- **Deliveries stop, and the gap is permanent.** Pending rows wait untouched and are
  attempted on the roll-forward, possibly hours late. Responses received while the
  older build is live get **no delivery rows at all**, and attachment is forward-only,
  so they are never delivered by Folio.
- **Mappings are unprotected.** The older builder has no mapping refusals, so an editor
  can delete or retype a question an action reads. After the roll-forward, every
  checking form whose mapping was broken that way refuses every visitor until a
  publisher remaps it.
- **Deleted responses leave their delivery rows behind.** The older delete paths do not
  know `form_deliveries`, so rows (with their stored mapping and any action `detail`)
  outlive the responses they were about, until the roll-forward's sweep finds and drops
  them one by one.
- **Refused attempts stop counting** against the rate limit.
- **Steps are lost, and conditional steps misapply.** A v1.2.x build shows a stepped form
  as one page and ignores a step's `showIf`, so a required question on a conditional step
  is required of every visitor, including those it never applied to. Any save of a
  stepped form in the v1.2.x builder (renaming it, opening or closing it, editing its
  success message, as much as editing a question) drops its `steps` and every `step` key
  for good, because the older build writes the layout and the questions back on every
  save. Before rolling back, remove the conditions from steps, or roll forward.

The new tables and columns stay in the database, and an older build ignores them.
That is the only part of this release that a rollback leaves alone.

### `anthropicDescriber` reports usage (2026-10-20) (v1.1.0)

**No action.** `anthropicDescriber` gains an optional `onUsage` hook, and
`DescribeUsage` is exported from `folio/server`. Nothing changes for a host that does
not pass it.

```ts
anthropicDescriber({
  apiKey: env.ANTHROPIC_API_KEY,
  onUsage: (u) => ctx.waitUntil(recordUsage(u)),
})
```

It is called once per request that was sent, with `model`, `inputTokens`,
`outputTokens`, `cacheCreationInputTokens`, `cacheReadInputTokens`, `latencyMs` and an
`outcome` of `ok`, `truncated` (the model hit `max_tokens`), `refused`, or `error` (a
non-2xx, a network failure with zero tokens, or an answer that was not JSON). It is not
called when no request was made, and a hook that throws or rejects is ignored, so a
ledger write cannot fail a describe. Folio records nothing itself: this is the seam for
a host that keeps its own cost ledger.

`DEFAULT_DESCRIBE_MODEL` now comes from `src/server/llm-tasks.json`, where the model
watch and the eval suite read it. Its value is unchanged (`claude-opus-5`).

### A title-only patch no longer moves the page (2026-09-06) (v1.0.0)

**Two bugs, one upgrade, and both were silent.** Read this one even if you skip
the rest.

`PATCH /documents/:id` with a `title` and no `slug` re-derived the slug from the
new title, so **renaming a page changed its URL**, recorded a redirect and fired
`pathsChanged` — while the handbook had documented the opposite all along ("a
title-only patch … fires no `pathsChanged`, by design"). Creating a document
still derives its slug from its title, which is right; updating one no longer
does. Pass `slug` when you mean to move a page.

**Check your content.** Anything that patched a title through the API or the
admin may have moved. Renamed pages are still reachable — a redirect was
recorded — but their URLs are slugified titles rather than the slugs somebody
chose. Look for auto redirects whose target is a long slugified title:

```sql
select from_path, to_path from redirects where source = 'auto' order by created_at desc;
```

Fix one by patching the slug back (`PATCH /documents/:id {"slug":"safari"}`) and
republishing; the redirect from the accidental path stays, which is harmless.

And `FolioMiss.to` is now **rooted** — `/guides/new`, not `guides/new`. It is the
one path-shaped value in the API that leaves as a `Location` header, where a bare
path is a *relative* URL: the browser resolves it against the page it is already
on, so `/guides/safari` redirecting to `guides/new` landed on
`/guides/safari/guides/new` and 404'd. Every rename redirect was broken in that
shape on any host that wrote `redirect(miss.to)` — which is what `AGENTS.md` and
`README.md` both showed, and both are corrected. If you copied the careful
spelling from the handbook or either example (`new URL(miss.to, url.origin)`),
nothing changes for you: that answers the same URL either way. An absolute
off-site target is untouched.

### Collection items no longer carry each document (2026-09-06) (v1.0.0)

`item.doc` on a `collection` field and on a `folio.query` result is now
**absent unless the query asks for it**. `item.data` — the root block's fields,
which is what a card renders from — is unchanged and still on every item.

Ask for the body where a block genuinely inlines one:

```ts
list: collection({ type: 'guide', withDoc: true })
// or, over the API and in a host's own query:
await folio.query(env, { type: 'guide', withDoc: true })
// GET {base}/content?type=guide&doc=1
```

**Why, and what it is worth.** An item carried a full `Doc` on every query, so a
list paid for every body whether or not anything rendered one. Measured on a live
site: an eleven-item guides rail put **250 kB** of unrendered prose into the SSR
payload of the home page and of all thirteen guide pages — 68% of a 367 kB
response, and 92% of the hydration payload once gzipped. The D1 read is unchanged
(`published_doc` is still read, because `item.data` comes out of it); the bytes
come off the response.

**What to check when you bump.** `tsc` finds the render sites for you — `doc` is
now `Doc | undefined`. Anything that reads `item.doc` without declaring
`withDoc` is a page that was rendering an inlined document and will now render
nothing, so it fails to compile rather than silently emptying. Two other surfaces
change shape for the same reason, both additively reversible with `doc=1`:
`GET {base}/content` and `GET {base}/api/v1/documents`.

`queryKey` is unchanged for a field that does not declare `withDoc`, so
`Resolution.collections` keys are byte for byte what they were.

**The read shrank too, not just the response.** A query without `withDoc` no
longer selects `published_doc` at all: SQLite projects the root block out of it
(`json_extract(published_doc, '$.bloks."' || … || '"')`) and ships that instead.
On one production database that is 27 kB against 542 kB across 32 published
pages. Nothing to do on your side — `item.data` is identical either way, and a
test asserts exactly that by running the same query both ways and comparing.

### Durable Object migration tags

If you are upgrading from a pin old enough to predate `SpaceDO`, you need both
the binding and a **second** migration tag:

```jsonc
"durable_objects": { "bindings": [
  { "name": "STORY", "class_name": "StoryDO" },
  { "name": "SPACE", "class_name": "SpaceDO" }
]},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["StoryDO"] },
  { "tag": "v2", "new_sqlite_classes": ["SpaceDO"] }
]
```

`SpaceDO` holds no storage at all (presence lives in socket attachments and
nothing it knows outlives them), so either backend works for it. It is
`new_sqlite_classes` because Cloudflare no longer creates new KV-backed
namespaces on an account that has none, and Workers Free never has. A deployed
class's backend **cannot be changed**, which is why each class gets its own tag
rather than sharing one. See [SpaceDO migration (v1.3.1)](#spacedo-migration-v131)
if you already declared it with `new_classes`.

Without the binding, Folio degrades cleanly: per-story presence, and a tree you
refresh yourself. No error, no retry loop.

### Your agent instructions

`AGENTS.md` ships a paste block delimited by `<!-- folio:begin -->` /
`<!-- folio:end -->` for your own `AGENTS.md` or `CLAUDE.md`. The markers exist
so an upgrade can replace it wholesale without disturbing what surrounds it:

```bash
npx github:brendanmckenzie/folio#<new-tag> agents
```

Or copy it by hand out of `node_modules/folio/AGENTS.md`.

---

### SpaceDO migration (v1.3.1)

New hosts now declare `SpaceDO` with `new_sqlite_classes` (above), because since
2026-07-09 Cloudflare refuses to create a new KV-backed Durable Object namespace
on an account that has none, and Workers Free has only ever allowed SQLite-backed
classes. `SpaceDO` stores nothing durable, so the code is identical on both
backends and no Folio code changed. What to do depends on your `wrangler.jsonc`:

- **You have never deployed `SpaceDO`** (a fresh account, or a Worker that has not
  shipped yet): change the `v2` entry in place from `"new_classes": ["SpaceDO"]` to
  `"new_sqlite_classes": ["SpaceDO"]`. Nothing has recorded the old value, so this
  is not a migration of anything.
- **You already deployed `SpaceDO` under `new_classes`**: leave the migration as it
  is. A deployed class's backend cannot be changed by a migration, and editing the
  tag does not convert it. The class keeps working exactly as before. Nothing to do.

### Menu items grow (v1.3.2)

The admin's shared `Menu` gave every item a fixed one-row height, so a menu whose items
carry two lines of text (the form builder's "Add a question..." menu: a label and a hint)
drew each item over the next. Items now take `min-height` rather than `height`, and the
list caps to the space below its trigger and scrolls. Nothing to run or edit: it is
admin UI only, and one-line menus render at the same height as before.

### Authoring guidance and content checks (v1.4.0)

Additive, with nothing to do. No migration, no wire change, no new required key. A
host that declares none of the new keys gets byte-identical `{base}/api/schema` and
`{base}/api/v1/schema` answers, an unchanged inspector and an unchanged preview digest.

To adopt it, add `help` and `guidance` to blocks, `guidance` and `length` to fields
(`decorative: true` on purely decorative image fields), and `writing` to `createFolio`
(or `brands.<id>.writing`). Block and field guidance is served on the unauthenticated
manifest, like `help`, so put anything private in `writing`, which only the gated
`{base}/api/v1/schema` carries. A malformed key throws at construction, naming the
block and field.

Two sanctioned behaviour changes:

- **`/folio/audit`'s `required-setting` reads blank more strictly.** A required site
  setting holding only whitespace, an empty richtext document (empty paragraphs and
  nothing else) or an empty list of references or assets is now reported as empty,
  which is what the inspector already said about the same field. A richtext holding
  only an image or an embed still counts as filled. Expect new `required-setting`
  findings on a site whose required settings were cleared to whitespace; fill them in
  or relax `required`.
- **`check_document` reports undeclared-locale translations as drift, on a
  single-locale site too.** Overrides stored under a locale code the deployment does
  not configure are reported once per block and code as `unknown-locale` (`fix:
  "schema"`), never as per-field findings that `patch_fields` would refuse. Where
  `locales` is configured that is the audit's own finding; on a site with no `locales`
  the audit stays silent and the check is the only place it appears. It usually means
  a locale was dropped from config, or content was imported with `i18n` before locales
  were declared. Clear the overrides or declare the locale.

Rolling back to v1.3.x is safe once the new keys are removed. TypeScript rejects them
on the v1.3.x builders; at runtime v1.3.x passes unknown field keys through to the
manifest and ignores a top-level `writing`.

### The `folio` command line (v1.4.0)

Nothing to do: no migration, no wire bump, no config key. v1.4.0 adds four commands to
the CLI the package already ships, and each answers JSON with `--json`.

- `npx folio doctor` checks this project and names the fix for each finding. It
  writes nothing to the project. Pass `--remote` to read the deployed database too,
  and `--url http://localhost:<port>` to check a running dev server.
- `npx github:brendanmckenzie/folio#<tag> upgrade` plans the upgrade to `<tag>` from
  that release's own `upgrade-ledger.json` and changes nothing. `--apply` runs the
  local half: the pin, the reinstall, the local migrations, the agent instructions and
  the typecheck. It prints the remote migrations and the deploy, in order, and never
  runs them.
- `npx folio add block <name> --into page.body` scaffolds a block and makes it
  insertable, writing everything or nothing.
- `npx folio preview block <name> --url <origin>` renders one block through a running
  server and saves the image or HTML. It needs `FOLIO_TOKEN`.

`npx folio` runs the installed copy. In a project without Folio installed, use the
`npx github:…#<tag>` form, because the npm registry's `folio` is another package. The
handbook's "The command line" section has every flag and the JSON shapes.

MCP `server/discover` now reports the package version in its serverInfo, where it
said `0.0.0`. `folio upgrade --url <deployment>` reads it to clear a release that
requires another to be deployed first, so a deployment on v1.4.0 or later can prove
what it runs and an earlier one never does. A usage error from `folio init` or `folio
agents` now exits 2 rather than 1.

### A smaller install and a prebuilt admin (v1.5.0)

Nothing to run and no migration: bump the pin and redeploy. No wire change, no change
to a `createFolio()` key, and every `exports` subpath still resolves to the same names.
Rolling back is a pin change.

What changed is what a git install fetches and builds. The package used to compile the
admin in every consumer's tree and ship `src/` beside `dist/`. It now ships the admin
prebuilt and ships only `dist/`, so a cold install fetches and builds far less. Measured
against a fresh cache:

| | before | after |
| --- | --- | --- |
| npm cold git install | 238 packages, 128 MB | 85 packages, 31 MB |
| pnpm prepare | 262 packages, 234 MB | 89 packages, 70 MB |
| admin initial JavaScript | about 348 KB gzipped | about 166 KB gzipped |
| consumer dependency tree | 78 packages | 22 packages |

The admin's rich-text editor is now a separate chunk that loads when a screen needs a
rich-text field, which is most of the drop in initial JavaScript. pnpm's git prepare is scoped to the root package
by a `.pnpmfile.mjs` that only applies during that prepare, so a pnpm consumer no longer
installs Folio's own workspace.

Three details a host may notice:

- **`folio/admin-entry` names the built admin file.** The export points at
  `dist/admin/folio-admin.js` rather than a source module. The Vite plugin serves it for
  you; a host that imported the export directly gets the bundle.
- **The Vite plugin has an `adminFromSource` option.** It serves the admin from `src/`
  instead of the prebuilt file, and exists for Folio's own demo, which edits the admin
  live. A host has no reason to set it, and the package no longer ships the source it
  would read.
- **`src/` is no longer in the package**, apart from the three files the describer eval
  gate reads: `src/server/describe-anthropic.ts`, `src/server/llm-tasks.ts` and
  `src/server/llm-tasks.json`. Sourcemaps embed their source, so stack traces still
  resolve, and docs that named other `src/` paths now link the repository on GitHub.

### The `development` export condition is now `folio-source` (v1.5.0)

Every `exports` subpath carried a private `development` condition that resolved to
Folio's TypeScript source, for Folio's own demo. It is renamed `folio-source`. Vite
applies `development` in any dev server, so until now a host's `vite dev` could resolve
some Folio subpaths to source while its production build used `dist/`. Both now use
`dist/`, which is what a consumer wants, and a host needs no change. Only a host that deliberately builds
against Folio's source needs to add `folio-source`, and the source is no longer in the
package to resolve to, so in practice that means working from a clone of the repository.

### Visitor access for files (v1.6.0)

`{base}/asset/:key` used to serve every file in the library to anyone holding its URL.
This release lets a deployment gate files with the same vocabulary as pages. It is
opt-in: a host that does not configure `gate.allowsAsset` runs the asset route exactly
as before, and nothing below applies to it.

1. **Apply `0019_asset_access.sql` before you deploy.** The Worker selects the four new
   columns and writes `asset_purges`.
2. **Let the deploy that enables `allowsAsset` reach 100% of traffic before gating any
   file.** Until then the previous version answers some requests from its own untagged
   copies and ignores the columns, so a file gated in that window can still be served.
3. **On a deployment that shares the Workers cache across versions, run
   `POST {base}/api/assets/purge-all` once** after the deploy that enables `allowsAsset`,
   and after any re-enable. It is an administrator action routed through the cached
   entrypoint like any write.
4. **Route the cron's `folio.runSchedules` through the cached entrypoint** if it is not
   already. A purge that failed waits in `asset_purges`, and the cron is what retries it.

Rolling back is covered under "v1.6.0 is roll-forward only" below.

### v1.6.0 is roll-forward only

**v1.6.0 cannot be rolled back to v1.5.x once any file is gated.** If something is wrong
after the upgrade, deploy a v1.6.x fix. Do not redeploy a v1.5.x pin. A v1.5.x Worker
reading a v1.6.0 database does the following, and none of it is undone by redeploying
v1.6.0:

- **Gated files become public.** A pre-v1.6.0 Worker ignores the access columns and
  serves every file in the library to anyone holding its URL, with `immutable`.
- **They stay public at the edge for a year.** Because the Worker version is in the
  cache key, the older version answers from entries it stored before any file was gated,
  and what it serves now is stored under the same rule.

A host that must roll back first moves protected files out of the library (or deletes
them), then rolls back.

### Host access to the editor session (v1.7.0)

Nothing to do. `folio.editor`, `folio.requireEditor`, `folio.signInUrl` and `folio.originAllowed`
are new, and `folio/server` exports `HOST_PAGE_HEADERS` and the `FolioEditor` types. A host that
calls none of them runs exactly as before. Two behaviours to know before you rely on them: under
`auth: 'open'` `editor()` answers `null`, and on a deployment with `sites` it answers only on
`sites.admin`. See "Your own routes behind Folio's sign-in" in `docs/handbook.md`.

### Host pages in the admin (v1.7.0)

Nothing to do until `admin.pages` is set. A host that sets it serves each page on the admin origin,
sends `HOST_PAGE_HEADERS` (returned by `requireEditor`), and gates the route with
`folio.requireEditor(req, env, { page })`. `admin.pages` is refused under `auth: 'open'`. New exports:
`folio/host` (the browser helper), `folio/host.css` and `/folio-host.css`. See "Extending the admin" in
`docs/handbook.md`.

### Option sources on document fields (v1.7.0)

`optionSources` (per brand with `brands`) registers sources for document fields only; no form can list,
preview or render them. A field may also name a `forms.sources` source. `forms.sources` is unchanged,
and an id in both throws at construction. `select({ optionsFrom })` is new. v1 writes to a sourced select
are checked against its list and may answer `503` with the new error code `unavailable`: a TypeScript
`switch` that is exhaustive over `FolioErrorCode` must add it. `check_document` gains
`option-not-offered` and `option-list-unavailable`, and MCP gains `list_field_options`. If you register a
source used only by fields, keep `folio.refreshOptionSources` in `scheduled()`, or its list refreshes only
when an editor or a write asks.

### Linked-data panels (v1.7.0)

Nothing to do until `panels` is set (per brand with `brands`). A panel is a host function per document type
that answers a small structured summary the inspector draws on the document's root block; it is called per
open with a timeout and nothing is cached on the server. `Manifest.panels` appears only when a brand declares
one. See "Linked-data panels" in `docs/handbook.md`.

**Rolling back from v1.7.0** is safe once `admin`, `optionSources`, `panels` and every `optionsFrom` are removed:
there is no migration and no wire change. Do not move field-only sources under `forms.sources` to keep them,
because that exposes them to the form builder and to published forms. A field that held a sourced id becomes
`text({ indexed: true })` for the rollback, so the stored strings stay valid and indexed.

### Record preview without a host page (v1.8.0)

**No action; opt-in per type.** A `record` type may now declare `previewRoot`, the name of a
block (with a `render`) in its brand's registry. The editor then previews the record inside a blank
instance of that block that Folio builds per request and never stores, rendered with
`resolution.record` set to the record's id, its **draft** at `resolution.docs[id]` and every configured
global above it, updating on every keystroke. A type that declares only `previewPath`, or neither, behaves
exactly as before, and `previewRoot` wins when both are set. `previewRoot` on a `page` or a `singleton`, an
unknown block, and a `defineRecord` block with no `render` each throw at construction.

If you built the `previewPath` workaround, an unpublished page of a type nobody should create, kept alive by
an importer step and a check script and guarded by a router branch that 404s it, migrate in this order:

1. Write the frame block: any block with a `render` that reads `resolveReference(resolution.record,
   resolution, [...types])`, as the page's own block did. Two record types may share one.
2. Declare `previewRoot: '<block>'` on each record type, and deploy. Leave `previewPath` in place for now; the
   root wins, so the page is already unused.
3. Delete the hidden page, its type, the router guard, and the importer and verification steps that kept it
   alive.
4. Remove `previewPath` from the record types.

The request `/?_folio=preview&record=<id>` must reach `folio.handle()` before your own routes, which the
documented integration does; the path in it is ignored. Share links for records and MCP `preview_document`
are unchanged (neither applies to a record). No migration, no `PROTOCOL_VERSION` bump.

**Rolling back from v1.8.0** is safe once `previewRoot` is removed from your types: nothing is stored and
there is no wire change. A record type left on `previewRoot` on an older release is a key the older release
does not read, so the editor opens it as a form (or through `previewPath` if you kept it).

### Singleton preview without a host page (v1.8.1)

**No action; opt-in per type.** A `singleton` type that is one of the brand's `globals` may now declare
`previewRoot`, the name of a block (with a `render`) in its brand's registry, as a `record` type could in
v1.8.0. The editor then previews the global inside a blank instance of that block that Folio builds per request
and never stores, with the global's draft applied exactly as `&as=<name>` applies it on a `previewPath` page:
every configured global drawn as usual, the edited one updating on every keystroke, and the frame drawn as
static context with no edit markers. A header or footer editor then shows the globals and a short neutral
frame rather than a page hero. A singleton that declares only `previewPath`, or neither, behaves exactly as
before, and `previewRoot` wins when both are set. `previewRoot` on a `page`, an unknown block, a block with no
`render`, and a singleton that is not one of `globals` each throw at construction.

The frame receives its own field defaults and the ordinary preview `Resolution` (the globals, the site, the
locale, any `previewParams`). Nothing on it names the global being edited, and it is not re-rendered on a
keystroke, so write it as a neutral stand-in for a page body; Folio draws the globals itself, above it, in
the order `globals` declares them.

To adopt it, write the frame block, declare `previewRoot: '<block>'` on the singleton type, and deploy. If the
`previewPath` page existed only to host the preview, remove `previewPath` and then the page. The request
`/?_folio=preview&as=<name>` must reach `folio.handle()` before your own routes, which the documented
integration does; the path in it is ignored. The bare `{base}/preview/global/:name` route, share links and MCP
`preview_document` are unchanged. No migration, no `PROTOCOL_VERSION` bump.

**Rolling back from v1.8.1** is safe once `previewRoot` is removed from your singleton types: nothing is stored
and there is no wire change. v1.8.0 refuses `previewRoot` on a singleton at construction, so a config that
keeps it will not start on the older release.

### Cheaper listings and record lookups (v1.8.2)

**No action.** Two reads got cheaper and neither changes an answer, so there is nothing to edit and no
migration. A query ordered by an `indexed` field (`order: { field: 'date', dir: 'desc' }`) used to read every
story of its type to return one page, three rows per story; it now walks that field's index and reads about the
page, in one statement, and returns the same rows in the same order (a story with no value for the field still
sorts last in either direction). A `where` on that same field narrows the index range rather than probing each
story. `reader.recordBy` reads `content_index` first, so a lookup by slug no longer reads the whole type.
Queries ordered by `ord`, `publishedAt` or `title`, and searches, are unchanged down to the SQL.

The index is not per type or per site, so when the field is shared with a much larger type, or sites share one
database, the walk could not fill the page cheaply. It is capped (a few times the page), and past the cap the
old statement answers: those listings cost what they did plus a couple of hundred rows, never more. A page deeper
than 150 rows skips the index walk and costs what it did.

**Opt in to `querySlice` where you do not read `total` or `pages`.** A home-page rail, a "next" link, an
older/newer neighbour: call `querySlice` and the `count(*)` is skipped. It takes the same query as `query` and
answers a `ContentSlice` with `hasMore` in place of `total` and `pages` (both `null`):

```ts
const { items, hasMore } = await folio.querySlice(env, {
  type: 'post',
  order: { field: 'date', dir: 'desc' },
  perPage: 12,
})
```

`query` is untouched, including its type, so nothing you wrote against it changes. If you hand-write a stand-in
for the whole `FolioReader` or `Folio` interface (rather than `Pick<…, 'query'>`), it now needs a `querySlice`
too. For the cheapest "the post before this one", filter the sort field with a **number** (`Date.parse(date)`),
which `content_index` stores beside the text: a numeric bound is an index seek, a string bound is a filter.
Results are the same either way for `YYYY-MM-DD` dates.

**Upgrading from v1.5.3.** Nothing in 1.8.2 needs you to touch your queries. The one schema change between 1.5.3
and here is `0019_asset_access.sql` in v1.6.0, which is roll-forward only and is applied before you deploy (see
[Visitor access for files (v1.6.0)](#visitor-access-for-files-v160)); every other release in between is safe to
roll back, and each one's entry above says what, if anything, it asks of you.

**Rolling back from v1.8.2** is safe: there is no stored change. Remove `querySlice` calls first, since 1.8.1
does not have the method.

### Uploads from an agent's shell (v1.9.0)

**One migration, applied before you deploy.** `0020_upload_tickets.sql` adds the `upload_tickets` table. The
MCP tool `create_upload` writes it and `PUT {base}/upload/:ticket` reads it, so a Worker deployed first fails both
with `no such table`. Nothing else reads it, so applying it ahead of the deploy changes nothing the old Worker
does. Run `wrangler d1 migrations apply` first, then deploy.

What changes for an agent, with nothing for you to edit:

- **`create_upload` is the twentieth MCP tool** (`assets:write`). It returns a ten-minute, single-use URL and a
  `curl` command; the agent PUTs the file from its shell, so the bytes never pass through the model and the
  long-lived token never enters its context. Each PUT re-reads the token or session that minted the URL, so
  revoking the token stops an outstanding URL at once. Only the URL's hash is stored.
- **`upload_asset`'s `data` is capped at 256 KB decoded**, and the refusal names `create_upload`. It gains a
  `url` argument instead: the Worker fetches a public http(s) file itself (20 MB, 15 seconds, three redirects),
  refusing IP addresses, private names and any host on your deployment's own domains, so an agent cannot use it to
  reach an internal service. A script that sent more than 256 KB through `data` must switch to `create_upload`,
  `url` or `POST {base}/api/v1/assets`.
- **`folio.sweepAuth`**, in the cron you already run, also clears expired upload URLs.
- **A host with `mcp: false` gets no new route**: `{base}/upload/:ticket` is mounted only where `{base}/mcp` is.

**Rolling back from v1.9.0** is safe. The table stays and is ignored, and an outstanding upload URL answers what
v1.8.6 answers for an unknown path (it would have expired within ten minutes anyway). Nothing stored changes shape.

## Rolling back

Move the pin back and redeploy. A SHA keeps resolving as long as it is reachable
from a pushed ref, so an older pin is always installable.

**The database does not roll back.** Content migrations have no `down`, and D1
migrations are not reverted by pointing `migrations_dir` at an older package —
`wrangler` will simply report fewer pending files than the database has already
applied. Every landed migration up to `0010` is additive, so an older Worker
against a newer schema works: it ignores the columns and tables it does not know
about. **`0011` is the exception**: rolling back past it needs one statement first
and loses two writes, and is impossible once `sites` is on — see
[its section](#0011-roles-move-to-site_roles-2026-09-29-v100).

The exception is content. A content migration that rewrote documents has already
rewritten them, through the mutation log — so the recovery is the History tab
(restore a version) rather than a schema operation.

---

## If something is wrong after an upgrade

| What you see | What it is |
| --- | --- |
| Imports fail; `node_modules/folio/dist` is missing | npm skipped `prepare` because the directory already existed. `rm -rf node_modules/folio` and install again. |
| `no such column` / `no such table` on every request | The Worker deployed ahead of its migrations. `wrangler d1 migrations apply folio --remote`. |
| Editors get "reload to continue" once, then it is fine | `PROTOCOL_VERSION` was bumped and their tab predates the deploy. Working as intended. |
| Search returns nothing for content that exists | The FTS index has no rows for documents published before `0005`. Reindex. |
| "Used by N" says 0 for an asset that is plainly in use | Asset edges are written at publish. Reindex, or republish. |
| Editor loads but shows no other cursors and the tree never updates | The `space` binding is absent, or its migration tag was never added. |
| Typecheck reports two incompatible `Plugin` types | Folio got installed by directory path or symlink instead of a SHA. It resolves `vite` from Folio's own tree. |
| Scheduled publishes stopped firing | The cron trigger, or the `scheduled()` handler, did not survive the merge. |
| `400 site_required` from a script or `{base}/mcp` | The deployment has `sites`, and the route needs a scope. Use `{base}/~<site>/…`, or a token bound to the site. |
| Every page of a site is a `404` and `~<site>` answers `No site or group`, on a deployment with `brands` | The row's `brand` is null or is not a key of `brands`. `GET {base}/api/sites` lists it; set the column (see [turning `brands` on](#0013-and-turning-brands-on-2026-09-30-v100)). |
| `createFolio` throws `folio: 'blocks' belongs to a brand beside 'brands'` (or another moved key) | The config has `brands` and one of the keys that moved into a brand. Move it. |
| The build fails with `blocks` is a record of brands, which cannot be built with `cssCodeSplit: false` | Remove `build.cssCodeSplit: false`. |
| `folio.reader` throws "a read must say which site it is for" | The deployment has `sites`. Pass the request, or `{ site }`. |
| Editors can sign in but their passkey is gone | The admin origin moved, and passkeys bind to its host. Re-enrol. |
| A site's pages are the host's 404 | The site is not `live`, or the hostname is not in the registry. Check `GET {base}/api/v1/sites/resolve?host=…`. |

More of these, including the ones that are not upgrade-specific, are in
[`AGENTS.md`](AGENTS.md) under "When something breaks".

---

## See also

- [`README.md`](README.md) — what Folio is, and the quick start.
- [`docs/configuration.md`](docs/configuration.md) — every config key, with its
  default and its failure mode.
- [`docs/handbook.md`](docs/handbook.md) — "Content migrations" has the full
  argument, including why the same function has to reach three copies of a
  document.
- [`docs/specs/README.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/README.md) — the record of what every
  migration added, per feature.
