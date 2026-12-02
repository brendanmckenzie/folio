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
npm installs every devDependency of a git dependency before it runs `prepare`, so anything
at the root is downloaded by every npm consumer build (a cold npm install was 238 tarballs,
128 MB before this and 85, 31 MB after; most of the difference was workerd, biome, sharp and
lefthook). **pnpm needed its own fix:** it prepares a git dependency by running `pnpm install`
in the fetched tree, which reads `pnpm-workspace.yaml` and would install `tooling/` and
`examples/*` as well. `.pnpmfile.mjs` narrows that one install to the root project, keyed on
`npm_lifecycle_event === 'pnpm-install'` (pnpm's internal name for it), so a pnpm consumer
downloads the same root devDependencies an npm one does (a cold install's prepare went from
262 packages / 234 MB to 89 / 70 MB). A contributor's or CI's `pnpm install` never runs under
that event and stays recursive. Loading the file records a
`pnpmfileChecksum` in `pnpm-lock.yaml`, which Renovate's `--ignore-pnpmfile` lockfile
regeneration removes, so **every workflow's `pnpm install --frozen-lockfile` passes
`--ignore-pnpmfile`** (a new one must too, or the next Renovate PR fails it with
`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`) and a developer's plain `pnpm install` puts the line back.
**But the line must be there when a tag is cut**, because a consumer's pnpm prepares the
package with a frozen install that *does* read the pnpmfile: v1.5.2 was tagged from a
lockfile Renovate had stripped, and every pnpm host failed to install it. So `ci.yml`'s
`check` job has one deliberate exception, `lockfile carries the pnpmfile checksum`
(`pnpm install --frozen-lockfile --lockfile-only --ignore-scripts`, no `--ignore-pnpmfile`).
A Renovate PR that touches the lockfile goes red on it; fix it with `pnpm install
--lockfile-only` and push the lockfile to the Renovate branch. The checksum is of the file's bytes, so editing `.pnpmfile.mjs`, even a comment, needs a `pnpm install` and the lockfile committed. `release.mjs`'s pnpm smoke stage fails if the install covers
the workspace again, which is what a pnpm rename of the event would look like. **There is
deliberately no `prepack` script:** pnpm runs it after `prepare`, so it built twice. The root keeps `esbuild`,
`typescript`, `react`, `react-dom`, the tiptap packages, `@floating-ui/dom`, and the
type packages `tsc -p tsconfig.build.json` reads through `tsconfig.json`'s `types`
(`@types/node`, `@types/react`, `@types/react-dom`, `@cloudflare/workers-types`, `vite`).
Biome, vitest, `@cloudflare/vitest-plugin`, happy-dom, testing-library, commitlint and
lefthook are in the private `tooling/` workspace package. `publicHoistPattern` in
`pnpm-workspace.yaml` links them (and their bins) into the root `node_modules`, which is
why `./node_modules/.bin/biome`, `vitest.config.ts` and the tests work unchanged from the
root. **A new dev tool goes in `tooling/package.json` and, if a root script or config
imports it, in that hoist list. Adding to the root `devDependencies` re-bloats every
consumer install; only add what `prepare` needs.**

`scripts/release.mjs` runs the first three before it will publish, then smoke-tests
the installed package (including a boot of the starter under `vite dev`). `.github/workflows/ci.yml` runs the same gates (`biome ci`, typecheck,
build, test) on every pull request, and `gate` is the status the `main` ruleset
requires. See "Releasing" below.

Setup: Node 26.13.0 (`.nvmrc`), pnpm from `package.json` `packageManager`
(`corepack enable`). On a fresh clone run `pnpm --filter demo cf-typegen` once: the
demo's `worker-configuration.d.ts` is gitignored and `pnpm typecheck` needs it. `pnpm install` also installs the git hooks (lefthook):
Biome and gitleaks on commit, commitlint on the message, and a refusal to push
`main`.

## End-to-end scripts

`scripts/*-test.mjs` drive a live dev server over plain `fetch`/`WebSocket` — no
browser. The server is on a **free port the run picks**, never a fixed 5199 (another
dev server may hold it, and the sweep needs a port per script); the scripts read the
origin from `FOLIO_E2E_BASE`, which `e2e.sh` sets, and fall back to
`http://localhost:5199` when run by hand against `pnpm dev`. Run them with:

```
./scripts/e2e.sh scripts/sync-test.mjs     # one script
./scripts/e2e-all.sh                       # all 28, one fresh database each, several at a time
./scripts/e2e-all.sh scripts/sync-test.mjs scripts/space-test.mjs   # a subset
FOLIO_E2E_JOBS=2 ./scripts/e2e-all.sh      # choose how many at once
```

**Both propagate the script's exit code**, so either can gate something. `e2e.sh` used
to discard it — `node "$SCRIPT" ... || true` with a trailing `pkill ... || true` as the
last statement — which meant the whole tier was decorative for as long as it existed.

**The sweep is parallel, and what makes that safe is that nothing is shared.** Each
script gets its own port, its own wrangler state directory (D1 **and** Durable Object
state, through `persistState` in `examples/demo/vite.config.ts` and `--persist-to` for
wrangler) and its own dev server, so "one fresh database each" is unchanged; only the
waiting is gone. `scripts/lib/e2e-sweep.mjs` is the pool: it runs `build:js` once,
migrates and seeds once into a template state directory that each script copies, hands
out ports itself, buffers each script's output and prints it whole when the script ends,
and on failure names the script's output file and dev-server log. Cold, 28 scripts take
about 35 seconds on a 10-core laptop, against about nine minutes serially before.

Knobs, all environment variables:

- `FOLIO_E2E_JOBS` — scripts at a time. Default half the CPUs, between 2 and 6. More
  is not faster: each is a vite process plus a workerd.
- `e2e.sh` alone: `FOLIO_E2E_PORT` (default a free port), `FOLIO_E2E_STATE` (default a
  fresh temp directory, removed on success and kept on failure — it never defaults to
  `examples/demo/.wrangler/state`, so a run cannot wipe the database of a dev server
  you are using), `FOLIO_E2E_TEMPLATE` (a migrated and seeded state to copy instead of
  running migrate and seed), `FOLIO_E2E_SKIP_BUILD`, `FOLIO_E2E_OUT`, `FOLIO_E2E_DEV_LOG`.

**`e2e.sh` only ever signals the server it started.** It used to `pkill -f
vite/bin/vite.js`, which would end every other run's server and any unrelated vite on
the machine; that line is why a parallel sweep was impossible. With a state directory set
the demo also starts without a Node inspector (`inspectorPort: false`), because several
servers race for 9229 and the loser dies on `EADDRINUSE`.

**Do not run the sweep alongside `pnpm test` on one machine.** The workers project
(real workerd) starves under that load and fails as `Timeout starting cloudflare-pool
runner`, which reads as a regression. CI keeps them on separate runners for that reason.

**Never run two scripts in one database.** They mutate content and are not idempotent,
so a stale database produces failures that look like real bugs. A new script needs
nothing for this: take the origin from `FOLIO_E2E_BASE` (and, for a CLI that reads the
local database, `FOLIO_E2E_STATE`) and never assume a port or a state path.

When writing a new one, follow two conventions that already exist:

- **Stamp the wire version on every frame, not just `hello`:**
  `send: (m) => ws.send(JSON.stringify({ ...m, v: PROTOCOL_VERSION }))`. The Durable
  Object refuses a frame that omits it, and a refused frame looks like a hang rather
  than an error. Import the constant from source so a version bump carries the script.
- **Sign in.** Every route needs a session. `scripts/lib/auth.mjs` exports
  `signInGlobally()`, which makes the process's `fetch` and `WebSocket` carry the
  cookie the way a browser does.
- `import './lib/ts-resolve.mjs'` first if you import library source; it resolves the
  extensionless relative specifiers the library uses.

`scripts/cache-probe.mjs` is **not** one of these and `e2e.sh` does not glob it: it
takes a deployment URL, because Workers Cache does not exist locally. A tool, not a
test, and it cannot gate a release. **There are deployments to point it at now** (each consumer site has a staging and a
production one), so the one thing no test in this repository can observe, a real cache
hit and a real purge, is finally checkable. Point it at a consumer's staging deployment.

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

**D1 migrations** (`migrations/`). **There are seventeen: `0001`–`0008`, `0010`, `0011`, `0013`, `0014`, `0015`, `0016`, `0017`, `0019` and `0020`.**
`0001_init.sql` holds the base schema — the ten that preceded it were collapsed into
it (`docs/specs/README.md` keeps the record of what each added) — and `0002`–`0010`
landed on top, five of them on 2026-09-06 with specs 28–33. **`0009` is a permanent
gap**: nothing will ever take it, because a migration numbered below `0010` cannot
alter the `forms` tables that `0010` creates on a fresh database (wrangler applies by
numeric prefix, so it would run before they exist). `0011_sites.sql` (spec 23) landed
2026-09-29; it is the first migration that is not purely additive, and `UPGRADING.md`
says what that costs. **`0012_users_role_contract.sql` is claimed and is the release
after**: it drops `users.role` and `users.role_from`, and must not be written or
applied until the `0011` release is deployed everywhere it will go.
`0013_site_brands.sql` (spec 34) landed 2026-09-30 ahead of the unwritten `0012` — a
stand-in `0012` applied after it on a local database, so the order costs nothing.
`0014_form_logic.sql` (spec 35) landed 2026-10-19: two additive columns, `forms.layout`
(sections) and `form_responses.unasked`, both read by the release that carries them, so
it must be applied before that Worker is deployed.
`0015_draft_data.sql` (issue #82) landed 2026-10-22: one nullable column, `stories.draft_data`, a JSON mirror
of the draft's root scalars written by the story Durable Object, selected by the Data list of the release
that carries it, so it must be applied before that Worker is deployed.
`0016_option_sources.sql` (spec 37) landed 2026-11-03: the `option_lists` table and
`form_responses.option_labels`, both read by the release that carries them, so it must be applied
before that Worker is deployed. `0017_form_actions.sql` (spec 36) landed 2026-11-03: `forms.actions`,
the `form_deliveries` log and `form_refusals` (refused attempts, for the rate limit), read by the same
release, so it must be applied before that Worker is deployed. v1.3.0 is roll-forward only
(`UPGRADING.md`, "v1.3.0 is roll-forward only"). `0018` is spec 39's claim, not on disk.
`0019_asset_access.sql` (spec 43) landed 2026-11-16 ahead of it, as `0013` did before `0012`: four
nullable columns (`assets.access`, `assets.effective_access`, `asset_folders.access`,
`asset_folders.effective_access`) and the `asset_purges` queue, all read or written by the release that
carries them (v1.6.0), so it must be applied before that Worker is deployed. v1.6.0 is roll-forward only
(`UPGRADING.md`, "v1.6.0 is roll-forward only"). `0020_upload_tickets.sql` (spec 48) landed 2026-12-02 and is
the table behind `create_upload`'s URLs, read and written by the release that carries it (v1.9.0), so it must be
applied before that Worker is deployed; rolling back is safe. Next free is `0021`.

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
- **One focus trap, in `admin/hooks/useFocusTrap.ts`.** All six admin dialogs use it:
  focus in on open, back to the opener on close, Tab cycle, Escape. Do not hand-roll a
  seventh — and note `autoFocus` fights it, because React applies it during commit,
  before the trap reads `activeElement` to remember the opener. The admin's toast is a
  permanently mounted `role="status"` live region; making it conditional again breaks
  announcement, which is why the unconditional render carries a comment.
- **`tokens.css`'s global layer is opt-in, and a subtree that forgets it looks like a
  padding bug.** Everything in that file outside `:root` is scoped under
  `.folio-ui` — deliberately, because the admin mounts into a *host's* document and
  must not restyle it. Apply it with `scoped()` from `admin/ui/scope.ts`, never a
  string literal. Without it a subtree silently loses `box-sizing: border-box`, so
  **every `width: 100%` control is its own padding-plus-border wider than its parent
  and is clipped at the parent's edge** — plus the one focus treatment, the UI font
  and the reduced-motion override.

  This shipped. For the whole eight-phase port the class was on `Kitchen.tsx` and
  nowhere else — the design system was reviewed on the kitchen-sink page, the one
  page that had it — so in the real admin every inspector input and every record
  field was 18px too wide. It was reported as "the right panel has no padding",
  three components away from the omission.

  **A portal must re-declare it**: `createPortal` moves a subtree to `document.body`,
  outside the shell, and CSS scoping does not follow. Four surfaces portal today and
  each carries it. `test/unit/admin/ui-scope.test.ts` asserts that, and that
  `color-scheme` is the only real property allowed outside the scope (the user agent
  reads it for the scrollbar; a subtree cannot reach that).
- **A hover-only control must not hold layout, and a `.ticked`-style edge must not be
  an inset `box-shadow`.** An inset shadow is clipped by the border radius, so a 2px
  left edge on a rounded row draws a curved bracket `(`, not a bar. `List.module.css`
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
- **The admin ships prebuilt, and what it imports is a devDependency.** `scripts/build-admin.mjs`
  (run by `prepare` and `pnpm build`) bundles `src/admin/main.tsx` with esbuild, React and
  tiptap inlined, into `dist/admin/`; the Vite plugin emits it at the build root (and serves it
  from `dist/` in dev), so a consumer compiles none of it.
  A package the admin imports belongs in `devDependencies`, never `dependencies`: a runtime
  dependency would put the editor back in every consumer's `node_modules`. The admin may
  code-split (`splitting`, ESM): chunks are `folio-admin-<hash>.js`, emitted beside the entry,
  and esbuild puts a chunk's CSS in the entry's `folio-admin.css`, which is the one file linked.
  The demo alone compiles from source (`adminFromSource`), which is why its `vite.config.ts`
  carries the tiptap `optimizeDeps`/`dedupe` block the plugin used to.

## Releasing

**This repository is the package.** `package.json` is at the root, `src/`,
`test/` and `migrations/` beside it, and `docs/`, `examples/` and `scripts/` are
siblings that `files` does not ship. `github:brendanmckenzie/folio#vX.Y.Z` finds
the `package.json` where npm expects it, so **`git push` is the whole of
publishing** and `origin/main` is what consumers install.

**This replaced a `git subtree split` in August 2026**, and the history is worth
knowing only so nobody reintroduces it. The package used to live in
`packages/folio/`, npm cannot install from a subdirectory of a git dependency, so
a second repository held a split of that one directory with the package hoisted
to its root. Two unrelated histories, re-derived on every release, which had to
stay byte-identical or every pinned SHA was orphaned. All of that machinery was
paying for the subdirectory. The subdirectory is gone.

What survives from it, because it was never about the split:

- **The gates run twice.** `ci.yml` runs them on every pull request (`check` and `test`
  on separate runners) and `gate` is required to merge, and it fails if any job it
  needs failed or was cancelled; `release.mjs` runs them again, locally, before it
  publishes and again in `release.yml` for a tag. It refuses to publish if any fails.
- **A pinned tag or SHA keeps resolving** as long as it stays reachable from a
  pushed ref, so a release is additive for everyone who has not bumped. Consumers
  pin an exact `vX.Y.Z` tag from 1.0.0 (`#semver:` ranges are unsupported on purpose,
  see `UPGRADING.md`), and their lockfile records the commit it resolved to; today
  that is two private sites.
- **A tag is never moved or deleted.** A repository ruleset blocks update and
  delete of `v*` tags, which is the real protection, and `release.mjs` backs it up
  by refusing a tag whose remote copy points at a different commit than the one
  it is releasing (`--tag` locally, always in `--ci`, where it reads the remote's
  current answer rather than the ref the run started from). A mistake in a pushed
  tag is a new patch version, not a retag.
- **A non-fast-forward push is refused**, because it would orphan those pins.

Changes reach `main` only through a squash-merged pull request that passed `gate`.
A release is a tag on a commit that has merged:

1. Bump `package.json` `version` to `X.Y.Z` in a PR and merge it. The same PR bumps
   `FOLIO_VERSION` in `src/server/version.ts` (MCP serverInfo reports it, and
   `folio upgrade --url` trusts it), and gives `upgrade-ledger.json`'s entry for
   `X.Y.Z` its `date`, its migrations and the exact `###` headings naming `vX.Y.Z`;
   the version and ledger tests enforce all three, and `release.mjs --tag`/`--ci`
   refuses a tag whose version is not the ledger's newest release.
2. `git tag -a vX.Y.Z <sha-on-main> -m vX.Y.Z && git push origin vX.Y.Z` (annotated, so
   it is a permanent ref).
3. `release.yml` runs `node scripts/release.mjs --tag --ci` as five jobs at once, one
   `--stage` each (`verify`: tag matches `package.json`, sits on `main`, is not a moved
   tag; `tests`; `static`: biome and typecheck; `e2e`: the sweep; `smoke`: the consumer
   smoke test), then a `release` job that `needs` all five creates the GitHub Release,
   so any failed or cancelled stage means no Release. They are separate runners and not
   parallel processes because the workers tests and the sweep must not share a machine.
   Locally, with no `--stage`, the stages run in that order on one machine. Its notes are the
   `UPGRADING.md` `###` entries whose heading names the tag (for example
   `### Roles move (v1.0.0)`), then the generated commit list.

Dry run first with Actions > release > Run workflow, giving the tag; it runs the
same gates and creates nothing.

The local script still exists for a pre-flight:

```
node scripts/release.mjs           # gate, smoke-test, print the push command
node scripts/release.mjs --tag     # …and the end-to-end sweep
node scripts/release.mjs --smoke-only  # just the consumer smoke test, on the working tree
```

It refuses a dirty tree or a branch other than `main`, runs the three gates by
exit code, then **installs this repo the way a consumer does** — `git+file:`
against itself, so it runs before the push — and checks that every `exports`
subpath resolves, that the built entries still export the names a host cannot do
without (`anchors` in `smokeTest`: add to it when a name joins the contract), and that the consumer-facing documents are in the installed
package. It then runs a **consumer boots** stage: `folio init`, the starter's own
`npm install` against the commit under test, `folio doctor --json` before and after
`db:local` (failing only on `d1.local`, then passing), `folio add block` and the
host's typecheck, `folio upgrade --json` (which must answer `hops: []`), `vite dev`
(which must answer `/` and `/folio/login` with no CommonJS error and no 5xx, and pass
`doctor --url … --check server.mounted`), and `npm run build`. A consumer's
dev server takes `dist/` for `folio/server`, not the private `folio-source`-condition
source Folio's own demo resolves, so React's CommonJS entries reach workerd raw
there and nothing else in the gates sees it. That is the only check that exercises
the package's own `prepare` build and the package running: the three gates run
against the workspace, and nobody installs the workspace.

`--smoke-only` runs just the smoke test against the working tree, snapshotted to a
throwaway ref so uncommitted work can be installed. It cannot publish, so it skips
the clean-tree and branch refusals, and it refuses `--push`, `--tag`, `--ci` and
`--force`. It needs the network, for the starter's dependencies.

`--force` exists for exactly one act, the cutover from the old split history,
whose commits are unrelated to these by construction. It is not a way past a
conflict.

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

Specs 40 (authoring guidance and content checks, `content-model/authoring-guidance.md`) and 41 (the agent CLI, `foundation/agent-cli.md`) were built 2026-11-04 and ship together as v1.4.0 (ledger date 2026-11-05); neither adds a migration or touches the wire. 40 added `GET {base}/api/v1/documents/:id/check` and the seventeenth MCP tool, `check_document`; 41 added `folio doctor`, `folio upgrade`, `folio add block` and `folio preview block`, and `upgrade-ledger.json`.

Spec 45 (record preview without a host page, `content-model/record-preview-root.md`) was built 2026-11-17 and
ships as v1.8.0, with no migration and no wire change: `previewRoot` on a `record` type, a blank instance of
a brand block that `previewPage(rt, bindings, null, { root, record })` draws with no story and no stored page.
`previewBranch` reads `?record=` **before** the page at the path, and a `previewRoot` type never reads the
path; a fourth `previewPage` caller with a story is unchanged. Its Implementation notes record where the plan
was wrong.

Spec 46 (singleton preview without a host page, `content-model/singleton-preview-root.md`) was built
2026-11-18 and ships as v1.8.1, same shape: `previewRoot` on a global, drawn by
`previewPage(rt, bindings, null, { root, as })` with the unchanged `&as=` bootstrap (the page is never
hydrated, so the frame is told nothing). `previewBranch` answers it after the record branch and before the
page lookup; a singleton without `previewRoot` takes the unchanged path. A singleton that is not one of
`globals` may not declare it.

**An ordered listing by an `indexed` field is one capped index walk, and `contentSql` is the oracle (v1.8.2).**
`runQuery` runs `indexedOrderSql`'s statement (three `union all` arms: numeric value, text-only value, no value;
`cross join` from `content_index` so the walk stays the outer loop; a later arm gated behind a leading
`select 1 where …` row, because a `where` term would not stop the scan) in place of `contentSql`'s `left join`
statement, which stays exactly as it was, is the fallback, and is what `test/workers/query-order.test.ts`
compares every page against. **`content_index` has no type or site column**, so the walk is capped
(`WALK_FACTOR`, `WALK_SLACK`) in rows *read* (it orders by the one index column only, because the full sort key
makes SQLite read and sort a whole tie group, and trusts only rows strictly before its K-th value) and a page it
cannot fill falls back to the old statement; `query-order-cost.test.ts`
asserts rows read at thousands of rows for the shapes that go wrong (a field shared with a larger type, a small
site beside a large one, a selective filter, a boolean or few-valued field). Change either test's subject and both are the guard. `ord`,
`publishedAt`, `title` and search never take the new path. `querySlice` is its own method, **not** an option on
`query`, so `query`'s type (and `Awaited<ReturnType<…>>` of it) is what it was; `query-types.test.ts` pins that.

Spec 48 (MCP uploads without base64, `platform/mcp-upload-handoff.md`) was built 2026-12-02 and ships as v1.9.0
with `0020_upload_tickets.sql` and no wire change. It adds the twentieth MCP tool `create_upload` (a pathless,
`narrowed` tool that mints a ten-minute, single-use `PUT {base}/upload/:ticket` URL), `upload_asset`'s `url` and a
256 KB cap on its `data`; `PUT` and `POST /api/v1/assets` share `ingestUpload`. Its Implementation notes record where
the plan was wrong and the review's findings.

Spec 44 (admin extensions, `platform/admin-extensions.md`) was built 2026-11-17 and ships as v1.7.0, with no migration and
no wire change (`PROTOCOL_VERSION` stays at 5; the host-page frames are their own public protocol). It adds
`folio.editor`, `folio.requireEditor`, `folio.signInUrl` and `folio.originAllowed`, `admin.pages` and the
`folio/host` and `folio/host.css` exports, `select({ optionsFrom })` with the per-brand `optionSources` registry, the
nineteenth MCP tool `list_field_options`, the `unavailable` error code, two check names and `panels`. Its
Implementation notes record where the plan was wrong; the browser pass on the demo (the iframe's joint history,
the mirror, the look) is the owner's before tagging.

Spec 43 (visitor access for media-library files, `platform/asset-access.md`) was built 2026-11-16 and
ships as v1.6.0 with `0019_asset_access.sql` (issue #178). It adds `gate.allowsAsset`, `gate.assetDenied`,
the top-level `assetSigning`, `folio.signAsset` and `page.signAsset`, the `asset_purges` queue, the
eighteenth MCP tool `update_asset`, the `assetAccessChanged` hook and `POST {base}/api/assets/purge-all`;
no wire change. Its Implementation notes record where the plan was wrong, and `scripts/cache-probe.mjs
--asset` is the only check that a purge reaches every copy, so run it on a consumer's staging before
tagging a release that touches the asset route, the tags or the queue.

Specs 36 (form actions), 37 (form option sources) and 38 (form steps and the `folio/form` hook, `content-model/form-steps.md`) were built 2026-11-03/04 and released together as v1.3.0 on 2026-11-04, after the owner's browser review on multi-brand-host staging; 38 adds no migration. `folio/form` joined the seven code subpaths (`core`, `engine`, `server`, `vite`, `form`, `render`, `preview`) that `exports` carries beside `./admin-entry`, and `release.mjs`'s anchors check `dist/form.js`. Spec 44 adds two entries, `./host` (code, so anchored on `dist/host.js`) and `./host.css` (the file `dist/admin/folio-host.css`): eight code subpaths, and `./admin-entry` and `./host.css` as files.

**Specs 1–22, 24–38, 40, 41, 43, 44 and 48 are done** (36–38 in v1.3.0, 40 and 41 in v1.4.0, 43 in v1.6.0, 44 in v1.7.0, 48 in v1.9.0; 39 and 42 are `draft`) — 34 (`foundation/multi-brand.md`) since the owner's
browser pass on staging, 2026-10-01. **23 (`foundation/multi-site.md`, XL) is built** and
merged to `main` (2026-09-29) and stamped `review` until its staging
verification is recorded; its plan is `docs/multi-site-plan.md`. (This said "two are `draft`" until 2026-09-29, with 33
among them, long after 33 landed as `0010_forms.sql`.) 28, 29, 30, 31 and 32 were all
built on the branch `specs-31-30-28-29` on 2026-09-05/06 and merged to `main`; each
carries an `## Implementation notes` section recording where its plan was wrong,
which is the half worth reading.

**They built in the order 31 → 30 → 28 → 29 → 32, and 33 follows** (owner,
2026-09-05), which is not the order they are numbered in — the numbers were assigned when they were drafted and
are identities, not a queue. Each spec's header carries its place. **31 is done**
(`ebd45e6`, `41cd2e2`) and 30 is part-built. Three of the four gaps between them are
hard constraints and one is sequencing:

- **29 after 28**, phases 1–2: the provider union, `completeSignIn`,
  `sessions.provider`, `auth/jwt.ts`.
- **30 after 31.** This paragraph used to say "30 and 31 have no ordering
  constraint" and that stopped being true on 2026-09-05, when 30 gained decision 11:
  a search on a gated deployment is scoped to `gate.public` unless the caller filters
  the field, compiled from 31's `ResolvedGate`. Without it, 30 and 31 are each
  internally consistent and the pair leaks — `snippet()` returns a marked extract of
  exactly the prose `redactDoc` withholds, so an unfiltered search page renders the
  paywalled half of a gated document with the matched words highlighted. Build 30
  first and you write the search path twice.
- **32 after 29, before 23.** Its own checkpoint 8: landing the asset tables before
  multi-site scopes every list route means 23 scopes them in the same pass instead of
  retrofitting them.
- **33 (`content-model/forms.md`, L) after 32, before 23**, its own header's sequence,
  for the same reason: it adds tables and a list route, and 23 scopes every list route.
- **23 after all of them**, and it is the older constraint: it scopes every list
  route, so it and anything else reshaping a list route must not land out of order.

Migration numbers in the drafts are claims. **On the decided order: 31 carries none,
30 takes `0005` (landed), 28 takes `0006` (landed), 29 takes `0007`, 32 takes `0008`,
33 takes `0010`, and 23 restamped to `0011` and `0012` (2026-09-29) once `0009` proved unusable.** The old rule still governs if the order
moves again — whichever builds first takes the next free number and the others
restamp, which is exactly what 23 just did.

This paragraph said "18 (`foundation/pagination.md`) is the current one and is
`draft`" until 2026-08-29, long after pagination and its API-prefix move had landed
in full, and it listed 25 and 26 as drafts until 2026-09-05, a week after both had
shipped. A `draft` stamp in this file is a claim about a moving target; check the
spec's own stamp before believing it.

One rule from it is worth knowing before adding any route: **a version segment is a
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
