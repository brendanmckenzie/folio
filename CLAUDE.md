# Working in this repo

Folio is a Cloudflare-native block CMS with a live visual editor: a library, mounted by
a host Worker that owns its own routes. This file is how to work **on** it without
rediscovering things the hard way. The consumer-facing docs are elsewhere and are
where a change to behaviour has to land too: `README.md` is the landing page and
the tour, `docs/handbook.md` is the feature-by-feature deep dive (it *was* the
README until 2026-09-06 and still reads as one long document — most of the repo's
`README.md` cross-references, source comments included, now mean that file),
`docs/configuration.md` is every `createFolio()` key, `UPGRADING.md` is the
consumer's upgrade procedure and the per-migration ledger, and `AGENTS.md` is the
integration guide. `examples/starter` is a real workspace package that
`pnpm typecheck` gates and that `bin/folio.mjs init` copies — **change it and you
change what every new project starts from.**

**Multi-brand (spec 34) is done** (built 2026-09-30, verified on staging 2026-10-01): many brands — each its own block
registry, types, globals, forms, migrations and preview bundle — in one deployment.
Read `docs/specs/foundation/multi-brand.md`'s Implementation notes before touching
anything that reads a registry; `docs/multi-brand-plan.md` is the build and rollout plan.

**Multi-site (spec 23) is built** (2026-09-29, merged to `main`): read
`foundation/multi-site.md`'s Implementation notes before touching anything with a
scope, a chain, a grant or a preview origin — every phase records where the spec was
wrong. `docs/multi-site-plan.md` is the build and staging-rollout plan that produced it.

**Working towards 1.0? Start at `docs/1.0-plan.md`.** It is the execution plan for the
twenty issues on the tracker — six ordered phases, the four constraints that fix the
order, per-issue file scoping and model choice, and the orchestration rules from the
previous multi-agent runs. It is also the briefing file every subagent on that work
should read before its first edit, alongside "Invariants that are easy to break by
accident" below.

## Commands, and how to tell whether they passed

From the repo root:

```
pnpm typecheck          # tsc across the library, examples/demo and examples/starter
pnpm exec biome ci .    # lint + format, one of the release gates
pnpm test               # vitest: unit (Node) + workers (real workerd)
pnpm build              # the library build (esbuild + .d.ts)
pnpm build:demo         # demo vite build
```

**Gate on exit codes, not on output.** `biome ci` prints a reassuring
`Lint: No issues found` even when its *format* check failed further up, so a piped
`| tail` can hide a red gate.

- **Run `./node_modules/.bin/biome ci .` — the direct binary.** `pnpm exec biome ci .`
  is the documented form, but on a machine with a shell hook it can be rewritten into
  something that prints a plausible summary and never runs biome at all. It has
  reported `Lint: No issues found` over four real errors. `pnpm lint` is worse.
- `echo "EXIT=$?"` **after a pipe reads the last command's status, not biome's**.
  `cmd | tail; echo $?` is `tail`'s exit code, which is always 0 — that plus the
  rewrite above is how a red gate reads as green twice over.
- To auto-format, `./node_modules/.bin/biome format --write .` is reliable;
  `pnpm exec biome check --write` can be intercepted and silently do nothing.
- A **`biome-ignore` naming a rule that does not exist is itself an error**
  (`suppressions/parse`), and the rule it was meant to suppress stays reported. The
  group matters: `noImportantStyles` is `lint/complexity/`, not `lint/style/`.

**The root `devDependencies` are exactly what `prepare` runs; the rest live in `tooling/`.**
Never add a dev tool to the root: it re-bloats every consumer install. Every workflow's
`pnpm install --frozen-lockfile` passes `--ignore-pnpmfile`, but the lockfile must carry
`pnpmfileChecksum` when a tag is cut. Read `.claude/rules/packaging.md` before touching either.

`scripts/release.mjs` runs the first three before it will publish, then smoke-tests
the installed package (including a boot of the starter under `vite dev`). `.github/workflows/ci.yml` runs the same gates (`biome ci`, typecheck,
build, test) on every pull request, and `gate` is the status the `main` ruleset
requires. See the `folio-release` skill.

Setup: Node 26.13.0 (`.nvmrc`), pnpm from `package.json` `packageManager`
(`corepack enable`). On a fresh clone run `pnpm --filter demo cf-typegen` once: the
demo's `worker-configuration.d.ts` is gitignored and `pnpm typecheck` needs it. `pnpm install` also installs the git hooks (lefthook):
Biome and gitleaks on commit, commitlint on the message, and a refusal to push
`main`.

## End-to-end scripts

`./scripts/e2e.sh scripts/<name>-test.mjs` runs one; `./scripts/e2e-all.sh` runs them all. Both
propagate the exit code. **Never run the sweep alongside `pnpm test` on one machine, and never
run two scripts in one database.** `.claude/rules/e2e.md` has the knobs and the conventions for a
new script; it loads when you work in `scripts/`.

## Local login

The demo configures the magic-link provider with a `send` that **logs the link**
rather than emailing it — there is no mail binding. Seeded accounts live in
`examples/demo/seed.sql`: `demo@example.com` (admin), `editor@example.com`,
`viewer@example.com`.

1. `pnpm --filter demo db:local && pnpm --filter demo db:seed` (an empty `users` table
   is the usual cause of "nothing happens": the login route answers 200 identically
   whether or not an address is known, so it cannot be used to enumerate accounts, and
   an unknown email therefore looks exactly like a successful one)
2. Submit an address at `/folio/login`
3. `curl -s localhost:5199/dev/last-signin` → the link. Open it.

`/dev/last-signin` is a demo-only stand-in for a mailbox and 404s off localhost. It is
not a Folio route and should not be copied into a real host.

## This was greenfield, and the licence is now three licences

**This section used to open "Zero users. No remote. Nothing deployed."** All three
stopped being true, in two steps, and the licence narrowed each time without ever
being revoked. What is true now: **two consumers, one remote, four live
deployments, and a version number.**

- Two consumer sites, each its own private repository, each with a staging and a
  production deployment.

Both pin a full 40-character SHA, both hold real content in D1 and R2, and both
have real editors signing in. (This section said "one consumer … two live
deployments" until 2026-09-07, while "Releasing" below said "two private sites".
The lower number was the one the licence's own argument rested on, which is the
worst place for a stale count to sit.)

**The instinct toward compatibility you will find in this repo's history is still
mostly wrong** — two known consumers that pin a SHA and upgrade deliberately are
not users, and a breaking change is still a line in an upgrade commit rather than
a deprecation cycle. What has changed is that "break what you need to" now means
three different things depending on what you are breaking:

| What | Licence |
| --- | --- |
| **Stored documents, the mutation log** | **Break freely.** Unchanged. Both are per-Durable-Object state, `scripts/e2e.sh` wipes them on every run, and neither is part of the published contract. |
| **The `exports` surface, `createFolio`'s config keys** | **Breaking is a major bump.** (Not `PROTOCOL_VERSION`, below.) From `1.0.0` this repo honours semver (#1), so removing or narrowing any of them is `2.0.0`, not a line in a commit. |
| **The D1 schema** | **A new migration, only.** Never edit a landed one. |

Two things about the middle row, because it is the one that is easy to
over-apply.

**A major bump is cheap here and is not a deprecation cycle.** No consumer uses a
floating range, so honouring semver means incrementing a number — never
maintaining a `1.x` branch, never shipping a shim, never keeping a name alive for
somebody who might be using it. If a design is wrong, replace it and bump. "A
thing existing is not an argument for keeping it" survives intact; only the
bookkeeping changed. Pivots are still allowed.

**`PROTOCOL_VERSION` is still cheap to bump, and semver does not touch it.** Both
ends ship in the same deploy, so the version is a guard against a *stale tab*
rather than a compatibility mechanism — a mismatch is refused and the tab is told
to reload, which is the whole feature. Semver governs the **package version**, not
that number. This distinction is easy to lose and losing it would make people
reluctant to bump the one version whose entire purpose is being bumped. It is at
**5** (spec 23: `unset`, the cross-origin bridge, the space channel per scope).
What made it expensive for a while was `folio/engine` re-exporting the frame types, so a host could in principle have built against them; #13 removed
them (`605e62b`), and the wire is private again.

**The schema row is the oldest of the three narrowings** and the most concrete:
`0001`–`0010` are applied to four live databases now, so *editing a landed
migration in place no longer does what it used to* — a fresh database gets your
edit and those four do not, and they diverge with nothing to say so. The July 2026
collapse of ten migrations into `0001_init.sql` was correct then and would be
wrong now. **Rebuilding a table is still fair game — spell it as a new
migration.**

Also gone: "nothing deployed" was the reason `scripts/cache-probe.mjs` could not
be run. It can be, against any of the four.

Documents written before any of this argue at length for additive change and
byte-identical serialisation — `docs/sync-design.md` invariant 10 is the clearest
case, and it says so in place. Read those arguments as *history*, not as rules.
The engineering in them is often still good; the reason given for it is not.

What still applies, for ordinary reasons rather than compatibility ones: a change
should leave the tree green, and a schema change should be one obvious file rather
than a scatter.

## The two ledgers

**D1 migrations** (`migrations/`). `UPGRADING.md`'s ledger says what each one does and when to
apply it; `docs/specs/README.md` records which spec claimed which number. What bites:

- **`0009` is a permanent gap**: nothing will ever take it.
- **`0012_users_role_contract.sql` is claimed and unwritten.** It drops `users.role` and
  `users.role_from`, and must not be written or applied until the `0011` release is deployed
  everywhere it will go.
- `0018` is spec 39's claim, not on disk. Next free is `0021`.

A new one is the next number and normally a plain `alter table`, but rebuilding a
table — `stories` included — is fair game when the shape is wrong. **A new migration
touches three artefacts, not two:** the file, its row in `UPGRADING.md`'s ledger, and
its entry in `upgrade-ledger.json` (spec 41), which `folio upgrade` plans from.
`test/unit/cli/ledger.test.ts` fails when the JSON disagrees with `migrations/`, with
`CHANGELOG.md`, or with the prose it is derived from (the `###` headings naming each
release, the ledger rows' apply class and reindex, the claimed numbers). When `0012`
is written, its release must declare `requiresDeployed` at or above the release that
shipped `0011`, and the same test refuses it otherwise. **Editing a
landed one is not**, now that four live databases have them applied: a fresh database
would get the edit and those four would not. A rebuild has to
carry every column and recreate every index, which is a correctness chore, not a
reason to avoid it.

`0001_init.sql` uses plain `create table`, not `if not exists`: applying it over an
existing database should fail loudly, and the fix is to reset. Two things it does
that are easy to undo by accident, and both are pinned by
`test/workers/migrations.test.ts`:

- **`stories_edited` is an expression index** over
  `coalesce(draft_updated_at, updated_at)`. `draft_updated_at` is null until a
  document's first debounced write and SQLite sorts nulls last under `desc`, so
  ordering by the bare column puts a page created minutes ago *below* one edited
  years ago. Every reader of "last edited" wants the coalesce.
- **`stories_draft_updated` is deliberately absent.** It existed for ten migrations
  and nothing ever ordered by it. Do not restore it by copying an old file; the test
  asserts the absence.

**`PROTOCOL_VERSION`** (`src/core/protocol.ts`) is carried by every
socket frame and every admin↔preview postMessage frame; a mismatch is refused, not
guessed at. It is at **5**. Both ends ship in the same deploy, so a version is a
guard against a stale tab, not a compatibility mechanism — bumping is cheap, and so
is redesigning what the frames contain.

**The mutation log is not sacred.** It is per-Durable-Object state, `scripts/e2e.sh`
wipes it on every run, and it is not part of the published contract — the top row of
the licence table above, and the one row that did not narrow. (This said "on a system
with no users", which stopped being true on 2026-09-06; the conclusion did not
change, because it never rested on that. Editors on four deployments have live drafts
in these objects, and the log is still resettable, because resetting one costs a
person a redo rather than costing the site a document: the published snapshot is in
D1.) A wire change may reinterpret what older frames meant, and it may drop them: the
fallback for an unreadable log is to reset local state. Two shims exist purely for the old
rule — a `set` with no `locale` meaning a source-locale write, and `invert` omitting
the key so a fresh inverse serialises byte-identically to a pre-v3 one — and both
are free to go the next time that code is touched.

## Invariants that are easy to break by accident

- **The pre-hello quarantine is `joined`, not "has an attachment".** A socket's
  attachment now exists from upgrade time, so the old
  `if (!socket.deserializeAttachment())` guard would be true for every socket.
  `broadcast` / `peers` / `departed` all gate on `joined`. Guarded by
  `keeps deltas away from a socket that has not said hello` in `story-do.test.ts`.
- **Every D1 read runs on a session, and `db` is `FolioDb`, not `D1Database`.**
  `src/server/db.ts` explains why: a query only reaches a read replica if it is
  issued on `db.withSession(...)`, and everything else is served by the primary
  wherever in the world it is — ~280ms per query, three per page render, on the
  first host to run this in production. Three things follow, and each is silent
  when broken:
  - **A new query helper takes `FolioDb`** (`Pick<D1Database, 'prepare' | 'batch'>`),
    never `D1Database`. Taking the wider type compiles, and then no session can
    be threaded through it.
  - **A new read path needs a session.** `withBindings` makes one per request
    under `basePath`; `folio.reader(env, req)` makes one per host render; the
    `?_folio=` branch in `index.tsx` makes its own because it lives outside the
    Hono app. A fourth entry point that calls `config.bindings(env).db` directly
    is back on the primary and nothing will say so.
  - **A test that counts queries has to follow `withSession` *and* `bind`.**
    `bind()` answers a new statement object, so a proxy that watches only
    `prepare` records nothing at all and every count silently reads zero. Both
    `globals.test.ts` and `read-session.test.ts` say so where the proxy is.

  The Durable Objects are deliberately *not* converted. `StoryDO` reads what it
  just wrote, and staying off sessions keeps it on the primary by construction.
- **`resolve()`'s published branch runs its two passes concurrently, and the
  draft branch cannot.** On the published branch the `known.has` pre-filter
  changes nothing (`publishedDocsByIds` returns nothing for an absent id), so
  waiting for pass one cost a whole round trip for free. In draft mode the same
  filter is load-bearing: asking a deleted story for its draft *creates* a
  Durable Object for it. `read-session.test.ts` pins the concurrency by
  asserting the send/receive order, which is the only way to see it — both
  orderings return identical rows.
- **A purge is scoped to the entrypoint that issued it.** Cloudflare: "a purge
  from `PublicAPI` does not affect cached responses stored by `AdminAPI`, even if
  they share tag names or path prefixes." The publish hook purges from whichever
  entrypoint handled the triggering request, so a host that caches on one
  entrypoint and handles writes on another purges an empty namespace and keeps
  serving the stale page for its whole TTL — silently. The fix is the host's
  (route writes through the cached entrypoint) but the trap is ours to document,
  and `docs/handbook.md` does. The same applies to `runSchedules` from a `scheduled()`
  handler — the host picks that context too, so a cron must be routed through the
  cached entrypoint like any other write. Nothing purges from inside a Durable
  Object (`StoryDO`'s only alarm is a debounced watermark write), so that case
  does not arise. `scripts/cache-probe.mjs --token` is the only thing that can
  detect any of this.
- **A page route calls `reader.page()`, and answers with the `headers` it
  returns.** Two silent failures live in that one value: a draft answered with
  `cacheHeaders` is unpublished content on the edge under the page's real URL,
  and a published page answered with `Cache-Control` and no `Cache-Tag` is cached
  for a week with no purge path (`caching.md` decision 2's half-configured
  state). Assembling them by hand at a call site puts both back. `page()` also
  reads the `stories` row once where `published` + `storyAt` read it twice — a
  whole round trip for an id the caller already had.
- **Caching is per-*entrypoint*, never Worker-wide, and that is a security
  property.** Workers Caching is opt-out and stores a `200` with no
  `Cache-Control` for two hours under heuristic freshness. The admin is
  authenticated by a cookie, and a request cookie is not a bypass condition —
  only `Set-Cookie` on the response is — so a Worker-wide `cache.enabled` puts
  admin JSON in a shared cache. `cacheVerdictFor` (`server/cache-request.ts`) is
  the gate, and its `'bypass'` rules are the load-bearing half: every non-asset
  Folio path, and any request carrying a session, draft or share cookie. Note
  `{base}/asset/:key` is the one cached Folio path and `{base}/api/assets` is the admin's gated
  list — one letter apart, pinned by `cache-request.test.ts`. A file given an access value is
  not cached (`gate.allowsAsset`, below), and an asset request carrying `sig` is `'bypass'`.
  **The Cache API is a different store.** `cache.purge()` reaches Workers
  Caching only, so anything a host puts in `caches.default` is unpurgeable by a
  publish. `caching.md` predates the split and says "Workers Cache" throughout;
  read it as Workers Caching.
- **The asset route's gate precedes every cache read, and a gated file never answers a
  `public` cache-control** (spec 43). With `rt.assetGating` (any brand's gate has `allowsAsset`) the
  route reads the file's row first, and `serveAsset`'s `'private'` mode is the only way a gated
  file's bytes leave the Worker: every `cache-control` is `private, no-store`, and a transform's copy
  in `caches.default` lives under a separate key (`__folio_private=1`) that a public request for the
  same file never matches. A gated file is never in Workers Caching; a public one carries
  `Cache-Tag: asset:<id>,asset:*` (only on a gating deployment). With no `allowsAsset` the route is
  today's code and reads no row, which is why a new branch there must stay behind `rt.assetGating`.
  A file with no row is a `404`, never served: an orphaned object would go out `public, immutable`.
- **Every write that changes an asset's `folder_id` or `access`, or a folder's `access`, `path` or
  `parent_id`, goes through `asset-access.ts`, in the write's own batch** (spec 43). The route reads
  one denormalised column, `effective_access`, which is always derived from the own values
  (`assets.access`, then the folder chain), so a statement that sets `folder_id` directly leaves a
  stale effective value that nothing recomputes and the file is served under the old rule. A folder
  delete first writes the inherited value onto every file and child folder that held `null`, so
  deleting a folder never opens a file; keep that statement ahead of the re-parent. The recompute
  reads `assets.folder_id` live, never a pre-read id.
- **A public-to-gated transition commits its `asset_purges` row in the same batch** (spec 43). The
  purge itself can fail and shares Workers Caching's five-a-minute budget, so the row is what makes
  the failure recoverable: a drain issues exactly one call (`asset:<id>` per row, `asset:*` above
  100) and retires a row only by a purge that succeeded after its `settle_at` (ten minutes, for a
  lagging replica). `folio.runSchedules` is the retry, so it must reach the cached entrypoint, like
  every purge. A fourth write path that gates a file and does not queue a row ships a file that is
  public at the edge for a year, and nothing errors. `deleteAsset` leaves its row on purpose.
- **`folio.editor` reads on a session, and only on the admin origin** (spec 44). It resolves the
  credential on `sessionFor(...)` like the reader, memoises per `Request` in the closure `createFolio`
  returns (module scope would let two instances answer each other), reads no D1 with no credential,
  answers `null` under `auth: 'open'`, off `sites.admin`, for a token without `tokens: true` and for a
  refused `Origin` on an unsafe method, and **checks a scope against the registry before computing a
  role**: `effectiveRole` answers the `*` grant for any id, because `writersOf` always appends `*`.
  With no scope the role is `grants['*']`, never `UserActor.role` (which defaults to `viewer`).
  `requireEditor({ page })` is where a host page's role, scope and brands are enforced; the sidebar is
  not a permission.
- **An upload URL is a credential only on `PUT {base}/upload/:ticket`, and every PUT re-reads its holder** (spec 48).
  The ticket row holds a hash, the scope and the creating token or session; a PUT re-reads that holder, runs it through
  `scopedActor` for the URL's own scope and `ensureAccess`, and only then claims the row (one `delete ... returning`,
  before the body is read). A ticket read without the request's scope bound, or a claim after the write, reopens what
  the spec closes. **`upload_asset`'s `url` is fetched only after `ensureAccess`**, and `refusedUrl` refuses every host
  of the deployment and its registrable domain: a fetch before the check is an open fetch proxy for anyone, anonymous
  included.
- **Host-page frames are a public protocol versioned apart from `PROTOCOL_VERSION`** (spec 44). The
  `{ folio: 'host-page', v: 1 }` messages are the other end of a contract that does not ship with Folio,
  so they change only by adding a `v: 2` the admin accepts beside `v: 1`, whatever the wire version
  does. The admin accepts one only from its own iframe on its own origin and screens every string
  (`screenHostFrame`); it mirrors the frame's location with `replaceState` and never pushes, and
  promotes only `http(s)` locations on its origin that are under no declared page.
- **Every registry read goes through the scope's brand** (spec 34). `FolioRuntime`
  has no `schema`, `types`, `registry`, `globals`, `forms`, `resolve` or `page` of its
  own: a route reads `c.var.brand`, an entry point off a request reaches
  `rt.forScope` / `rt.brands`, and a single-brand runtime is one `BrandRuntime` like any
  other. A registry read with no scope on a branded deployment is `400 site_required`,
  never the first brand — a default brand compiles, passes every single-brand test and
  answers the wrong schema to every request of the other brand.
- **A chain never crosses a brand.** On a branded deployment `chain()` omits `shared`,
  and `chain` / `sitesUnder` skip a group of another brand even when SQL paired them.
  If a fix needs a story's own site to pick its brand, a chain has crossed; the one
  sanctioned exception is the cron, which has no request scope.
- **A null brand serves nothing.** A row with no configured brand leaves the serving
  snapshot (`servingRegistry`); it is neither the first brand nor every brand. Token
  bindings and grants refuse it the way they refuse an unknown scope.
- **Brand migration ids carry their brand** (`harbour/0001-…`), refused at
  construction otherwise, because `schema_migrations` is keyed by id alone. A brand id
  is permanent once rows carry it.
- **Every id-set read takes the chain** (spec 23). `storiesFor` and
  `publishedDocsByIds` take it as a required argument, every path lookup takes it,
  and `null` ("every scope") is spelled out and commented at the few readers that
  genuinely span scopes. An id outside the chain resolves exactly like a deleted one.
  With no `sites` the chain is `['default']` — and it must still be bound: `site_id`
  leads every re-keyed index, so an unbound lookup is a table scan, which a query-plan
  test catches. `scope-partition.test.ts` reads every mounted id route from Hono and
  fails on one that is not fence-tested; there is no deferred list, keep it that way.
- **The internal scope and site headers are deleted from every inbound request**
  before `handle()` sets them (the `withIdentity` discipline), and MCP sets its scope
  header from its own `c.var.scope`, never from the client.
- **A preview never writes.** On a multi-site deployment, draft-mode `resolve()` reads
  layers without `ensureSingleton`, and a `GrantActor` never reaches a write, an
  `{base}/api` admin route or a socket. A layer row is created only by an editor's
  first write, which is what keeps a draft site that was previewed deletable.
- **A grant is re-checked against current roles on every read.** `readGrant` is one
  statement joining the session (or token) and a current `site_roles` row reaching
  the site. Do not replace it with "delete grants when a role changes": there are four
  role writers and a fifth would forget. Draft authority on a preview origin is
  decided by `mayPreviewDrafts` alone, for every credential kind — the phase 5 review
  found `allows()` ignoring the scope on the render paths.
- **`folio.reader` needs a request or a site on a multi-site deployment.**
  `folio.reader(env)` with neither throws rather than answering as no site, which
  would empty a sitemap with nothing to say why. `folio.cacheProps` is `(req, env)`.
- **D1 in workerd pins `PRAGMA foreign_keys` at 1**, so "asserted with foreign keys
  off" is not available. Prove an explicit delete by recording the batch through a
  proxy (`auth-session.test.ts`), and revocation by expiring or revoking by `update`,
  so no cascade runs and only the join can refuse.
- **Build presence frames with `presenceOf()`. Never spread the attachment** — it
  carries `role`, `session` and `expiresAt`, and leaking a session id onto a broadcast
  is a security bug.
- **Read fields with `fieldValue(blok, name, locale)` / `dataOf(blok, locale)`**
  (`core/locales.ts`), never `blok.data[name]`. Translations live in `i18n`, a sibling
  of `data` on `Blok`.
- **`resolveValue`'s switch over field kinds is exhaustive.** A new kind must be
  handled there.
- **`resolve()` loads only the ids a document needs** — links, references, ancestors,
  globals — not every story. **The ids inside richtext link marks are part of that
  set**: a Folio-native link mark stores a structured `attrs.link` and has no `href`,
  because the href is derived at render. Narrowing the walk without them makes every
  internal prose link render as unstyled text. See `core/refs.ts`'s header.
- **A host's own routes win at any path.** `folio.handle()` returns `null` for anything
  it does not own. Folio never intercepts, which is why `folio.redirect()` and
  `folio.status()` are things a host calls in its own miss branch.
- **A draft read of an existing id goes through `initDraft`** (via `draftFor` /
  `draft`, `runtime.ts`), never a direct `stub.getOrInit(content)`; that call is only
  for an id created in the same request. A cold object (a row copied in without its
  Durable Object) seeds from `published_doc`, else the newest version, else blank, at
  the row's own sync position. A new direct `getOrInit` on an existing id silently
  reopens #28 and freezes a blank document into the object.
- **A delivery row is written in the response's batch and deleted in every response
  delete's batch; a fourth delete path must add it. A result write is fenced by the
  claim token.** `form_deliveries` has no foreign key, so a delete path that forgets it
  leaves rows (with their stored mapping and any `detail`) behind, and a result write
  without the claim lets a stale runner overwrite a newer attempt. A delivery reads the
  mapping snapshotted at submit (`inputs_map`), never the form's current one.
- **Writes go through the mutation log.** `StoryDO.commit` for programmatic writes,
  `tx` for keystrokes. Writing `published_doc` or the object's `doc` row directly is
  faster and breaks sync, undo, presence and the activity trail — visible only to
  whoever had the page open.
- `deleteStoryStatement` returns **five** things now, including `indexStatements` and
  `scheduleStatements`, all of which a caller must batch — and there is now exactly
  **one** caller that does: `deleteDocument` in `server/documents.ts`. Four places used
  to batch those arrays and the fifth was added by forgetting one of them, which is
  what `documents.ts` exists to stop. Those statements clear `content_refs` in **both** directions on a
  delete; **unpublish deliberately clears only the outbound half**, because the story
  still exists and "used by N" is still a true warning about it. Two builders
  (`clearIndexStatements`, `clearInboundRefStatements`) rather than one with a flag,
  and `records.test.ts` pins the difference against a later tidy-up that merges them.
  uses a `::before`. Both of these are UI-review findings that no test could catch.
- **Only `dist/` ships, and `folio-source` is the one way into `src/`.** `files` carries no `src/`,
  `evals/` or `examples/starter/dist`; every `exports` subpath (render and preview included)
  is built by `build:js` with `sourcesContent` embedded, so a stack trace resolves without the
  source. The private `folio-source` condition in `exports` points at `src/` and is set only by
  `examples/demo`'s Vite config and its tsconfig (`customConditions`); it was the public
  `development` condition, which Vite applied in every host's dev server. Folio's own tests import
  by relative path and do not use it. `release.mjs`'s smoke test fails if the installed package has
  a `src/`, and fetches `folio/preview` from the starter's dev server to show the client
  environment resolves `dist/`. `preview.css` ships beside `dist/preview.js` (esbuild `copy` loader).
- **Admin UI invariants are in `.claude/rules/admin.md`**, which loads when you work in
  `src/admin/`: one shared focus trap, `scoped()` on every subtree and portal, no hover-only
  control that holds layout, and what the admin imports is a devDependency, never a dependency.

## Releasing

**This repository is the package**, installed from git, so `origin/main` is what consumers get.
Changes reach `main` only through a squash-merged pull request that passed `gate`. **A tag is
never moved or deleted** (a mistake is a new patch version), and a non-fast-forward push is
refused because it would orphan consumers' pins. `--force` is not a way past a conflict. The
steps are in the `folio-release` skill (`.claude/skills/folio-release/SKILL.md`).

## Where things live

`core/schema.ts` holds `BlockSchema`, `Manifest`, `SchemaIndex`, `blankBlok`,
`summarise`, `slotsOf`, `allocateSubtree`, `DocumentType`. `core/block.ts` holds
`defineBlock`, `toRegistry`, `toSchemaIndex`, `toManifest` and imports the types from
`schema.ts`. Several older comments point at `block.ts` for the former; they are wrong.

Exports are deliberate: `folio/core` is the whole contract for defining blocks and
rendering resolved pages; `folio/engine` is document tooling for bulk imports and
migrations (`apply()` outside a transaction bypasses sync, undo and multiplayer).

The MCP tools are one table, `server/mcp/tools.ts`: twenty, eighteen of them a v1
route dispatched internally and `preview_document` and `create_upload` the two that are not.
`check_document` is the route-backed `GET {base}/api/v1/documents/:id/check`, computed
by `server/checks.ts`, and `test/unit/mcp/tools.test.ts` pins the count.

The CLI is `bin/folio.mjs` with its modules in `bin/lib/`: `init`, `agents`, `doctor`,
`upgrade`, `add block` and `preview block`, every one but `init` and `agents` with a
`--json` answer. `bin/` is plain ESM with **zero dependencies** (every import is
`node:*` or relative) and no build step, so the CLI that diagnoses a broken install
never depends on `prepare` having succeeded (spec 41 decision 1). `doctor`
writes nothing to the project, and `upgrade` never runs a remote step under any flag;
both are tested, and both are what an agent is told it may rely on.

## Specs

`docs/specs/` is one spec per feature, in `_TEMPLATE.md`'s format. The load-bearing
sections are **Ground truth** (verified `file:line` facts, so a plan is not built on a
guess) and **Architecture decisions** (each naming the alternative it beat — a decision
with no rejected alternative is a description).

Specs 1–17 are **done** and restamped in place with an `## Implementation notes`
section recording what actually landed, where the spec was wrong, and what was
deferred. Read the notes, not just the plan: several specs' Ground truth was accurate
when written and stale by the time it was built.

What each finished spec shipped, and in which version, is in `docs/specs/README.md`, the spec's own
Implementation notes and `CHANGELOG.md`. Check a spec's own stamp before believing any summary of
its status, and do not add per-spec history to this file. A migration number in a draft is a
claim: whichever builds first takes the next free number and the others restamp.

Ordered listings by an `indexed` field have their own trap: read `.claude/rules/query.md` before
changing `runQuery` or `indexedOrderSql`.

One rule from spec 18 (`foundation/pagination.md`) is worth knowing before adding any route: **a version segment is a
promise.** `{base}/api/v1/*` is a contract with somebody's script; `{base}/api/*`
with no version is internal to the admin and may change shape in any commit. A
workers test pins the partition, so adding `{base}/api/v1/stories` by reflex fails
`pnpm test`.

Four things from 17 (`platform/caching.md`) are worth knowing before touching
anything cache-shaped, because all four are wrong in ways that look right:

- The purge set **cannot** be computed from `content_refs`. Globals, collections
  and ancestors leave no edge, a title change fires no event, and it truncates at
  400 rows. Tags are computed at *render*, from the `Resolution`.
- **`caches.default.delete()` is per-colo**, so "purge the cache in a publish hook"
  invalidates one data centre and no others.
- **`cloudflare:workers`' `cache` export is request-scoped.** At module scope its
  `purge` is not a function, so a held reference is a permanent no-op that never
  purges, never errors and passes every test. Dereference it inside the hook.
- **`max-age` is 0 on purpose** in `cacheHeaders`. A purge cannot reach a browser
  cache; raising it buys a stale copy nothing can evict.

Workers Cache is not simulated by miniflare, so no test here can observe a hit or a
purge — which is why everything computable is a pure function and
`scripts/cache-probe.mjs` (a tool, never CI) covers the rest against a deployment.

Deferred work is in `ROADMAP.md`, under `## Next`, `## Uncovered from the reference
project` and `## Known smaller issues`. `docs/feedback.md` records what the owner
asked for, in their words — **do not edit it**, and never write in the owner's voice.

## Commit messages and pull requests

**Conventional Commits:** `type(scope): subject`, imperative, lowercase subject, no
trailing period, under about 72 characters. Types: `feat`, `fix`, `docs`, `style`,
`refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`; mark a breaking change
with `!` and a `BREAKING CHANGE:` footer. The scope is optional here (one package);
use the area when it helps, for example `fix(sync): ...`. lefthook's `commit-msg`
hook and the `lint` job both run commitlint (`commitlint.config.mjs`).

Work happens on a `type/short-description` branch and merges through a pull request.
Merging squashes, and **the squash commit subject is the PR title**, so the title is
the commit message that `git log` and a consumer's `git log <pin>..<new>` will show.
Write it as a Conventional Commit. The PR body links the issue with `Fixes #N`,
because merging to `main` is what releases to consumers who pin it.

The body argues the decision and names the alternative it beat, and says plainly when
there is a sanctioned behaviour change. Prose and em-dashes are welcome in commit
bodies; this is internal output. Commits before the switch (October 2026) are plain
sentences describing what is now true; read `git log` for the reasoning, not the format.

`style: reformat to biome baseline` is a mass reformat; list its SHA in
`.git-blame-ignore-revs` and run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Issues are the tracker: labels are defined in `scripts/github/labels.mjs`
(`node scripts/github/labels.mjs --dry-run` shows drift).
