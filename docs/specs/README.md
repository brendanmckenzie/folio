# Specs

One spec per feature, each written so it can be implemented from without
re-discovering the codebase first. Origins: the raw wants in `docs/feedback.md`, one
prerequisite (`foundation/document-types.md`) that three of them silently assumed, one
companion (`foundation/identity-and-access.md`) that two of them are blocked on, and
six quick wins from a scan of Payload, Strapi, Contentful, EmDash, Storyblok and Sanity.

Format is `_TEMPLATE.md`. The load-bearing sections are **Ground truth** (verified
facts about the code, so a plan is not built on a guess) and **Architecture
decisions** (each naming the alternative it beat).

These are *product* phases. They are not the phases in `PARITY.md`, which is a
parity plan for one specific site and overlaps this set in several places, noted per
spec.

## Quick wins (1–7)

Cheap, independently valuable, and none of them blocked on anything. Two carry a
migration and therefore have to precede `document-types`, which rebuilds `stories`;
the rest can land in any order.

| # | Spec | Group | Size | Wire | Pre-collapse Migration | From |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [Unpublish](editing/unpublish.md) | editing | S | — | `0003` | competitor scan |
| 2 | [Redirects](platform/redirects.md) | platform | S | — | `0004` | competitor scan |
| 3 | [Unpublished changes](editing/unpublished-changes.md) | editing | S | — | `0005` | feedback #2 |
| 4 | [Conditional fields](editing/conditional-fields.md) | editing | S | — | — | competitor scan |
| 5 | [Defaults and presets](editing/field-defaults-and-presets.md) | editing | S | — | — | competitor scan |
| 6 | [Duplicate and paste](editing/duplicate-and-paste.md) | editing | S–M | — | — | competitor scan |
| 7 | [Lifecycle hooks](platform/publish-hooks.md) | platform | S | — | — | competitor scan |

## The main line (8–16)

| # | Spec | Group | Size | Wire | Pre-collapse Migration | From |
| --- | --- | --- | --- | --- | --- | --- |
| 8 | [Document types](foundation/document-types.md) | foundation | M | — | `0006` | prerequisite |
| 9 | [Globals](content-model/globals.md) | content model | S | — | — | feedback #5 |
| 10 | [Identity and access](foundation/identity-and-access.md) | foundation | L | — | `0007` | companion |
| 11 | [Schema migrations](foundation/schema-migrations.md) | foundation | M | v2 | `0008` | feedback #3 |
| 12 | [Localisation](content-model/localisation.md) | content model | L | v3 | `0009` | feedback #1 |
| 13 | [Collections and query](content-model/collections.md) | content model | L | — | `0010` | feedback #4 |
| 14 | [Data documents](content-model/data-documents.md) | content model | M | — | — | feedback #6 |
| 15 | [Content API](platform/content-api.md) | platform | M | — | — | feedback #7 |
| 16 | [Live collaboration](editing/live-collaboration.md) | editing | M | v4 | — | feedback #8 |

**The `Pre-collapse Migration` column is history, not a claim.** Ten migrations were
folded into `0001_init.sql` in July 2026, so a number here is what the spec held
*before* that and says nothing about what is on disk now — spec 12's `0009` is a
deliberate hole today and spec 13's `0010` is on disk as forms. What each of the
collapsed ten added is recorded under [D1 migration ledger](#d1-migration-ledger),
which is also the only place to read the current numbering and the next free
number. `CLAUDE.md`'s "The two ledgers" says the same thing from the other side.

## After the main line (17–)

Specs written once 1–16 were done, from `ROADMAP.md` and then from
`../completion-plan.md` rather than from the original wants. Numbered in the same
sequence because the dependency graph is the same one.

| # | Spec | Group | Size | Wire | Migration | From |
| --- | --- | --- | --- | --- | --- | --- |
| 17 | [Caching and purge](platform/caching.md) | platform | M | — | — | roadmap: uncovered |
| 18 | [Pagination, everywhere](foundation/pagination.md) | foundation | L | — | `0001_init` | roadmap: next 1 + 1a |
| 19 | [Scheduled publishing](platform/scheduled-publishing.md) | platform | M | — | `0003` | completion plan: gap 1 |
| 20 | [Bulk write endpoints](platform/bulk-writes.md) | platform | M | — | — | completion plan: gap 2 |
| 21 | [Draft preview sharing](platform/draft-sharing.md) | platform | M | — | `0004` | completion plan: gap 4 |
| 22 | [Build artifacts and `.d.ts`](foundation/package-build.md) | foundation | S | — | — | completion plan: gap 5 |
| 23 | [Many sites in one deployment](foundation/multi-site.md) | foundation | XL | 5 | `0011`, `0012` | owner, 2026-08-01 |
| 24 | [An MCP server](platform/mcp-server.md) | platform | M–L | — | — | feedback: ai-friendliness |
| 25 | [Draft mode](platform/draft-mode.md) | platform | M | — | — | roadmap, twice: host-layout draft + cookie draft mode |
| 26 | [Documentation that ships](foundation/documentation.md) | foundation | M | — | — | owner, 2026-08-29 |
| 27 | [A draft seeds from what is published](foundation/draft-seeding.md) | foundation | M | — | — | staging incident, 2026-08-30 |
| 28 | [Auth providers, part 2](foundation/auth-providers.md) | foundation | L | — | `0006` | owner, 2026-09-05 |
| 29 | [Passkeys](foundation/passkeys.md) | foundation | M–L | — | `0007` | owner, 2026-09-05 |
| 30 | [Full-text search](content-model/full-text-search.md) | content model | M | — | `0005` | owner, 2026-09-05 |
| 31 | [Visitor access](platform/visitor-access.md) | platform | M | — | — | owner, 2026-09-05 |
| 32 | [Media library organisation](content-model/media-library.md) | content model | L | — | `0008` | owner, 2026-09-05 |
| 33 | [Forms and responses](content-model/forms.md) | content model | L | — | `0010` | owner, 2026-09-05 |
| 34 | [Many brands in one deployment](foundation/multi-brand.md) | foundation | L | — | `0013` (landed) | owner, 2026-09-30 |
| 35 | [Conditional questions, sections and prefill on forms](content-model/form-logic.md) | content model | L | — | `0014` (landed) | issue #33, slice 1 |
| 36 | [Form actions](content-model/form-actions.md) | content model | L | — | `0017` (landed) | owner, 2026-11-03 |
| 37 | [Form option sources](content-model/form-option-sources.md) | content model | L | #54 | `0016` (landed) | owner, 2026-11-03 |
| 38 | [Form steps and the folio/form hook](content-model/form-steps.md) | content model | L | #55 | none | owner, 2026-11-03 |
| 39 | [Agent suggestions, and agents in the room](editing/agent-suggestions.md) | editing | L | 6 | `0018` (claimed) | owner, 2026-11-04 |
| 40 | [Authoring guidance and content checks](content-model/authoring-guidance.md) | content model | L | — | none | owner, 2026-11-04 |
| 41 | [An agent-friendly CLI](foundation/agent-cli.md) | foundation | M | — | none | owner, 2026-11-04 |
| 42 | [The command palette](editing/command-palette.md) | editing | M | — | none | owner, 2026-11-04 |
| 43 | [Visitor access for media library assets](platform/asset-access.md) | platform | L | — | `0019` (landed) | issue #178 |
| 44 | [Admin extensions: the editor session, host pages, sourced selects and linked-data panels](platform/admin-extensions.md) | platform | L | — | none | owner, 2026-11-17 |
| 45 | [Record preview without a host page (`previewRoot`)](content-model/record-preview-root.md) | content model | S | 14, #74 | none | issue #182 |
| 46 | [Singleton preview without a host page (`previewRoot` on globals)](content-model/singleton-preview-root.md) | content model | S | 45 | none | owner, 2026-11-18 |
| 47 | [A record's live URL and "Open preview" (`liveUrl`)](content-model/record-live-url.md) | content model | S | 45 | none | owner, 2026-11-24 |
| 48 | [MCP uploads without base64 (`create_upload`)](platform/mcp-upload-handoff.md) | platform | M | — | `0020` | owner, 2026-12-02 |
| 49 | [Scheduling from the editor and from MCP](editing/schedule-from-editor.md) | editing | S | 19, 24 | none | owner, 2026-12-05 |

**48 is done** (built 2026-12-02, v1.9.0): `create_upload`, a one-time upload URL an agent PUTs a file to from its
shell, and `upload_asset`'s 256 KB `data` cap and `url` alternative. It claims `0020_upload_tickets.sql` and
ships as v1.9.0 (a minor, because of the migration), with no wire change. Its Implementation notes record
where the plan was wrong and what the adversarial review found.

**46 is done** (built 2026-11-18, v1.8.1, branch `feat/singleton-preview-root`): `previewRoot` on a global
previews it with `&as=` above a synthetic block instead of a stored page, with no migration and no wire change.
It amends 45's decision 4.

**45 is done** (built 2026-11-17, v1.8.0, branch `feat/record-preview-root`): `previewRoot` on a `record` type
previews the record inside a synthetic block with no stored host page, with no migration and no wire change. Its Implementation notes record
where the plan was wrong.

**44 is done** (built 2026-11-17, v1.7.0, branch `feat/admin-extensions`; the owner's browser pass is outstanding): four additive extension points
(`folio.editor` and `requireEditor`, `admin.pages`, `select({ optionsFrom })` with an `optionSources`
registry, and `panels`), no migration and no wire change. It shares no source file with 39 or 42.
**40 and 41 are done** (built 2026-11-04, shipping together in v1.4.0, sharing no source
file). **43 is done** (built 2026-11-16, v1.6.0, issue #178): it took `0019` while `0018`
stayed spec 39's claim, and shares no source file with 39 or 42. **39 and 42 are `draft`**
(2026-11-04) and build in the order 39 (`PROTOCOL_VERSION` 6 and `0018`), then 42, after a UI
review of the core flows and after 39, whose changes to `EditorShell.tsx` it rebases onto.

**28–31 build in the order 31 → 30 → 28 → 29** (owner, 2026-09-05), which is not the
order they are numbered in. The numbers are identities, assigned when the four were
drafted together; the build order was decided after reading them side by side. Two
constraints in it are real and the rest is sequencing: **29 cannot start before 28's
phases 1–2** (the provider union, `completeSignIn`, `sessions.provider`, `auth/jwt.ts`),
and **30 wants 31 landed first**, because 30 decision 11 compiles a predicate out of
31's `ResolvedGate` to keep gated documents out of an unfiltered search. Building 30
first would mean writing the search path twice and shipping a window in which a search
page renders paywalled prose. The claimed migration numbers move with the build order,
per the rule below: on this order 31 carries none, 30 takes `0005`, 28 takes `0006`,
29 takes `0007`, and 23 stays behind all of them. **Spec 32 (media library) joined
after this paragraph was written** and its own header sequences it **after 29 and
before 23**, so it takes `0008` and 23 restamps to `0009` (later `0011` and `0012`, below) — before multi-site scopes
every list route, so 23 scopes the new asset tables in the same pass rather than
retrofitting them. **`0005` has landed** — the column
above now reads the decided number rather than the drafted one for all three.

**Spec 34 (multi-brand) builds after 23, with its first phase ahead of the
`v1.0.0` tag.** It adds the brand — a block registry, its types, its preview shell
and its per-brand policy — that a site belongs to, and it **supersedes 23's decision
7 on a deployment that configures `brands`**: 23 assumed one design per deployment,
and two brands that collide on `pageRoot`, `prose` and `page` share nothing but the
agency. It needs 23's registry, scopes, chains and preview origins, so it cannot
start before 23 has landed; its phase 1 (a repeated block name becomes a construction
error) narrows accepted config, which is free before the tag and a `2.0.0` item after,
so it goes to `main` before `../1.0-plan.md`'s phase 6. Its build and test-deployment
plan is [`../multi-brand-plan.md`](../multi-brand-plan.md). **It is built** on the branch
`multi-brand` (2026-09-30, phases 1 to 8, with an `## Implementation notes` subsection
per phase recording where the spec was wrong), released at `c097c70`, verified on a
staging deployment serving both brands from one Worker, and **done** since the owner's
browser pass on 2026-10-01.

Spec 26 is **done**, and its own `## Implementation notes` records that it shipped a
different answer from the one it planned: the package moved to the repository root and
the subtree split was deleted, rather than the docs moving inside the split prefix.

Sizing matches `PARITY.md`: **S** ≈ a day, **M** ≈ a few days, **L** ≈ a week
or two. Relative weight, not a quote.

## Why this order

```
1  unpublish ─────────── a missing primitive; publish has no pair
2  redirects ─────────── the rename footgun; updateStory already knows the paths
3  unpublished-changes ─ the diff and restore paths already exist, aimed elsewhere
4  conditional-fields ┐
5  defaults+presets   ├─ pure Field metadata + inspector; no storage, no wire
6  duplicate+paste    ┘  (5 and 6 share allocateSubtree)
7  hooks ────────────── unblocks host-side caching, indexing, notifications

8  document-types ──┬── 9  globals
                    ├── 13 collections ──┬── 14 data-documents
                    │                    └── 15 content-api
                    └── 12 localisation ─┘

10 identity-and-access ──┬── 15 content-api
                         └── 16 live-collaboration

11 schema-migrations ──── everything after it churns block schemas

17 caching ───────────── needs 7's seam, 9's globals and 13's collections to
                         know what a rendered page actually depends on

19 scheduled publishing ─ needed 1's unpublish() and 7's alarmHookCtx before it
                         could be a cron rather than a request

20 bulk writes ───────── 18's StoryFilter is what a selection captures, and 18's
                         opt-in count is what guards it

21 draft sharing ─────── 10 built the credential discipline it reuses and the actor
                         model it deliberately stays outside of
```

- **1–2 first** because both are near-bug-fixes, and because both add `stories`
  columns that `0006`'s table rebuild has to carry forward. Doing them after
  `document-types` would work (an `alter table` is trivial) but means rewriting that
  migration.
- **3** because the diff, the read-only preview and the restore-as-a-transaction path
  it needs all exist already, pointed at versions instead of at the published document.
  It also wants `unpublish` to exist first so the tree's state machine is designed once
  with "not live" in it.
- **4–6** are the authoring-quality tier: field metadata and one filter in
  `Inspector.tsx`, plus a clone primitive. No storage, no protocol, no migration.
- **7** before the caching and search work anyone will want next, because it is the
  seam all of it hangs off.
- **8** before collections, data documents and globals, which are all "a document that
  is not a page", and `createFolio` currently takes exactly one root block type
  (`src/server/types.ts:44`).
- **10** before anything programmatic or collaborative. It is also the standing biggest
  gap in `ROADMAP.md`, and the seams are already cut (validated inputs, one error
  envelope, versioned wire, `publish()` with no `Request` dependency).
- **11** before the content model churns further: every spec after it changes what a
  stored document looks like, and nothing today can move stored documents from one
  schema to the next. It also builds `StoryDO.commit`, which **15** needs.
- **16** last: the only item whose value is entirely additive, and it wants verified
  identity underneath it.
- **17** could not have been written before **9** and **13** landed. Its central
  decision is that a page's cache tags are computed from what a render loaded, and
  globals and collections are the two things that make that set larger than "this
  page" — neither existed to be discovered when **7** predicted this work.
- **19** is the first of `../completion-plan.md`'s delivery gaps rather than a spec from
  the original set, and two earlier specs are what made it small. **1** wrote
  `unpublish()` against D1 alone so a scheduled unpublish could reach it, and **7**
  built `alarmHookCtx` so a caller with no `ExecutionContext` fires the same
  after-commit hooks — which is what lets a cron-driven publish purge the cache and
  broadcast to open editors without restating either.
- **20** could only be written after **18**, and the dependency is exact rather than
  thematic: a select-all captures `StoryFilter` and is guarded by the *same*
  `count(*)` the list header opts into, so **18** had to settle both shapes first.
  Building it is also what proved decision 5's warning about drift — the guard could
  not reproduce the header's number until the routed/unrouted axis moved onto the
  filter, because a list route states that scope positionally and a captured filter
  has no positions.
- **21** needed **10** twice over, and in opposite directions. It *reuses* the
  credential discipline — `auth/secrets.ts` is the only place a bearer secret is minted
  or hashed, so a share link cost no new crypto and no new secret to configure — and it
  deliberately stays *outside* the `Actor` model that file's spec built: a
  `ShareGrant` has no role and no scopes, so `allows()` cannot be called with one and
  no route gate in the server can be satisfied by it. It also needed **9**, for the
  opposite reason again: `?as=<global>` renders a singleton's draft in a page's
  context, which is the one thing a per-document grant had to be taught to refuse.
- **22** is last because it is the only one that is not a feature: it is the same
  library, packaged. It depends on nothing and nothing depends on it, which is exactly
  why it kept getting deferred. It is also the only spec whose central decision is
  about what *stays* source — `folio/preview` and `folio/admin-entry` are entry points
  of the host's bundle, not modules a host imports, and the 82KB `folio-admin.css`
  that `pnpm build` produces is the reason.
- **24** could not have been written before **15**, and what it mostly does is *notice*
  how much of itself already exists. Every write already goes through the mutation log,
  so an agent's edit is live, attributed and undoable without a line of new sync code;
  `api_tokens` already models a caller that is not a person; and `?_folio=preview`
  already renders a draft to a bearer token, which is the one item `docs/feedback.md`
  predicted the content API would not reach. So it is an endpoint plus the three verbs
  v1 was missing — unpublish, duplicate, restore — and its central decision is that a
  tool *is* a v1 route rather than a second path to the same service, which is what
  makes the missing three a precondition rather than a nice-to-have. The exception is
  preview, where the bar is not "read the content back" but *see whether the page looks
  right* — so it needs an image, and photographing the only draft render there is would
  photograph the editor's DOM rather than the page's. That is also why **24 changes 21's
  behaviour**: a share link points at the editing render today, so a client reviewing a
  draft gets hover outlines and dead links, and the chrome-free mode 24 adds is the fix.
- **28 before 29**, and the dependency is exact: 29 is a fifth sign-in path, and 28 is
  what makes a fifth path cheap. It collapses the identity → user → session logic that
  `verify` and `callback` each carry their own copy of into one `completeSignIn`, so
  a passkey assertion, a trusted header and an SSO callback all mint a session the
  same way and none of them can forget the provider stamp, the domain rule or the
  audit row. It also reworks 10's provider bag into a union of kinds, and `passkey`
  is one of the kinds. Neither needs 23, and 23 needs neither — 23 moves the role off
  `users`, and 28's `role_from` moves with it.
- **30 stands alone**, and its central claim is about 18: decision 8 rejected FTS5 as
  "a second write path", and 30's answer is that there is none — the FTS rows are
  emitted by the same `indexStatements` in the same publish batch as `content_index`,
  and `search` becomes a term of 13's `ContentQuery` so every surface that runs a
  query gets it from one compiler. Joins through `stories`, so 23's `site_id` needs
  no FTS change.
- **31 stands alone too**, and reuses 25's shape rather than 10's: Folio decides
  whether *this request* may see *this page* and the host renders the answer, exactly
  as `draftAt` does. It needs 13 (`indexed`, `in`) so a host can filter lists
  itself, and 17 (`cacheHeaders`, `NO_STORE`) because the whole risk is a gated page
  under a public cache key.

## Wire version ledger

`PROTOCOL_VERSION` (`src/core/protocol.ts:10`) is carried by every socket frame and
every admin↔preview postMessage frame, and a mismatch is refused rather than guessed
at (`src/server/story-do.ts`, close code 4001).

| Version | Lands with | Change |
| --- | --- | --- |
| 1 | — | today |
| 2 | schema-migrations | `Mutation` gains `retype` |
| 3 | localisation | `set` gains an optional `locale`; `hello` sheds the identity fields auth has already made advisory |
| 4 | live-collaboration | `presence` carries a field, and a second space-level channel appears |

Nothing in the quick-wins tier touches either wire. Globals changes the preview
*bootstrap* (`window.__FOLIO__`) rather than the postMessage protocol, and
identity-and-access makes `hello`'s identity fields advisory without changing their
shape. Neither needs a version.

**Bumping is cheap and the specs lean on that.** Both ends of both wires ship in the
same deploy, so a version is a guard against a stale tab, not a compatibility
mechanism. The thing that must stay readable across versions is the **mutation log**,
which outlives every deploy — so every change above is additive to a logged mutation,
and an old log entry replays under its old meaning (a `set` with no `locale` is a
source-locale write, forever).

## D1 migration ledger

`migrations/` sits at the repo root beside `src/` and is shared by every consuming
project (the demo points `migrations_dir` at it). It used to live under
`packages/folio/`; the subdirectory went away with the subtree split in August 2026.

**`0001_init.sql` holds the whole schema**, and it replaced the ten below as spec 18's
phase 1 (`foundation/pagination.md` decision 10). They were sequenced only because they
were written in sequence; nothing is deployed and there is no remote, so the history
they recorded had no audience. Each row below is added by the spec that landed the
migration, so the table trails `migrations/` whenever one has landed and its spec has
not been restamped yet — read the directory for what exists, this for what each was
for:

| # | Spec | Contents |
| --- | --- | --- |
| `0002_asset_refs.sql` | (asset usage, port phase 4) | `content_refs.to_story` → `to_id`, plus a third `kind` value |
| `0003_schedules.sql` | scheduled publishing | `schedules` table, two partial indexes |
| `0004_shares.sql` | draft preview sharing | `shares` table, one unique index and one ordinary one |
| `0005_content_fts.sql` | full-text search (30) | `content_text` table, one unique index, and the `content_fts` FTS5 virtual table external to it |
| `0008_asset_organisation.sql` | media library organisation (32) | `asset_folders`, `asset_tags`, `asset_taggings`, plus six columns and four indexes on `assets` — reversing `0002`'s refusal to index `filename` and `size`, on the measurement `0002` itself named |
| `0010_forms.sql` | forms and responses (33) | `forms` and `form_responses`, five indexes (one of them partial), and a fourth `content_refs.kind` — `'form'` — with no DDL at all, which is `0002`'s no-CHECK rule paying for itself a second time |

`0002` was a plain rename and `0003`, `0004` and `0005` plain `create table`s, which is
what every one after them is expected to be. `0005` is the first to create a *virtual*
table; `test/workers/sql-split.ts` needed no change for it, because the DDL uses no
triggers (spec 30 decision 1) and therefore no `BEGIN … END`.

**Nothing is a claim any more.** `0005`–`0008` and `0010` all landed on the branch
`specs-31-30-28-29` over 2026-09-05/06, merged to `main` — `0005_content_fts.sql` (30),
`0006_auth.sql` (28: two `alter table add column`s and an `auth_events` table),
`0007_passkeys.sql` (29), `0008_asset_organisation.sql` (32), `0010_forms.sql` (33).
Spec 32's drafted contents named an `asset_tag_links` table that was built as
`asset_taggings`.

**`0009` is a permanent hole.** It was spec 23's `sites` migration, and 33 took `0010`
rather than closing the gap. It cannot be filled now: wrangler applies migrations by
numeric prefix, so a `0009` that alters `forms` would run before `0010` creates it on
a fresh database. Spec 23 (rewritten 2026-09-29, built on the branch `multi-site` the
same day, release pending) took `0011_sites.sql`, which has landed, and claims
`0012_users_role_contract.sql` for the release after, which will drop the two `users`
columns `0011` retires. Its build plan is
[`../multi-site-plan.md`](../multi-site-plan.md). Spec 34 (multi-brand) took
`0013_site_brands.sql`, one nullable `sites.brand` column; it has landed on the branch,
is additive and may be applied before `0012` exists. Spec 35 (form logic) took
`0014_form_logic.sql`, two additive columns on `forms` and `form_responses`; it has
landed and must be applied before the Worker that reads it is deployed. `0016` (spec 37,
`0016_option_sources.sql`) and `0017` (spec 36, `0017_form_actions.sql`) have landed and ship
together in v1.3.0. `0019_asset_access.sql` (spec 43, v1.6.0) has landed beside spec 39's claim on `0018`, as
`0013` did beside `0012`: four nullable columns on `assets` and `asset_folders` and the `asset_purges`
queue, applied before the Worker that reads them is deployed. `0020_upload_tickets.sql` (spec 48) has landed
(one additive table, in v1.9.0). The next free number after those is `0021`.

That is the standing rule having run its course rather than an exception to it: a
claim is a stamp, not a landing, and every one of these restamped at least once as
the build order settled — 28 and 29 both moved when 30 went first, and 23 moved to
make room for 32.

**Landed on `main`: `0001`–`0008` and `0010`, and applied to Atlas Guides's
staging and production databases on 2026-09-06. `0011` (23) is built and lands on `main`
with spec 23's release; `0012` (23) is claimed for the release after that and does not
exist yet; `0013` (34) has landed on the branch `multi-brand` and reaches `main` with
spec 34's release; `0014` (35) has landed; `0009` is a permanent gap. `0016` (37) and `0017` (36) have landed. `0018` is spec 39's claim and `0019` (43) has landed. `0020` (48) has landed. The next free number after those is `0021`.** Do not derive a number by counting the
landed rows above; take the one your spec's header names, and if it is already on
disk, stop rather than picking the next one yourself.

**These are applied to a real database now, which changes what a mistake costs.**
Everything before 2026-09-06 was greenfield in the literal sense — nothing was
deployed, so a migration could be rewritten or renumbered freely. That is no longer
true of `0001`–`0010`: two live D1 databases have them in `d1_migrations`, so
editing one in place changes what a fresh database gets without changing either of
those, and the two diverge silently. Add a new migration instead. The greenfield
licence in `CLAUDE.md` still applies to the *schema* — rebuilding a table is fair
game — but it now has to be spelled as a migration rather than an edit.

Spec 23 restamped `0008` → `0009` to make room for 32, which its own header sequences
after 29 and before 23; spec 33 (forms) then took `0010`, sequencing itself after 32
and before 23 in turn, so 23 stays last. It moved once more on 2026-09-29, to `0011`
and `0012`, when `0009` turned out to be unusable below `0010`. That is the standing rule working as intended rather than an
exception to it: a claim is a stamp, not a landing, and the spec that builds first
takes the number.

The table is kept as a **record of what each spec added**, since each spec's own
*Wire & schema changes* section still names its migration and those sections are
history rather than instructions:

| Was | Spec | Contents |
| --- | --- | --- |
| `0001_initial.sql` | — | `stories`, `versions`, `assets` |
| `0002_slug_unique.sql` | — | `stories_parent_slug` |
| `0003_unpublish.sql` | unpublish | `stories.unpublished_at`, `unpublished_by` |
| `0004_redirects.sql` | redirects | `redirects` table |
| `0005_draft_watermark.sql` | unpublished-changes | `stories.draft_sync_id`, `draft_updated_at`, `published_sync_id` |
| `0006_document_types.sql` | document-types | `stories.type`; `path` becomes nullable (**table rebuild**); partial unique indexes |
| `0007_identity.sql` | identity-and-access | `users`, `sessions`, `login_challenges`, `api_tokens` |
| `0008_schema_migrations.sql` | schema-migrations | `schema_migrations` ledger; `stories.schema_id`, `versions.schema_id` |
| `0009_locales.sql` | localisation | `stories.title_i18n` |
| `0010_content_index.sql` | collections | `content_index`, `content_refs` |

**The rule `0006` established still applies.** A rebuild of `stories` has to carry
every column forward explicitly, because a positional copy is how a rebuild loses one
silently. `0001_init.sql` has no copy step, so the hazard is not live today — but the
next spec that needs to drop a `not null` will meet it again.

The collapse also **dropped one index rather than carrying it forward**:
`stories_draft_updated` was never read by anything, and
`test/workers/migrations.test.ts` now asserts its absence. See
`foundation/pagination.md` decision 2a. That absence is a pattern now rather than a
one-off — `0002` records the same refusal for `assets.filename`/`size`, `0003` for
`schedules(story_id)` and `0004` for `shares(story_id)`, each asserted, so adding one of
them later is a deliberate act with a measurement behind it.

**Two rules about a CHECK constraint, both learned the expensive way.**
`versions.kind` carries one, and it is the whole reason an unpublish has no version row
to this day: SQLite cannot widen a CHECK without rebuilding the table.
`content_refs.kind` (`0002`) and `schedules.action`/`status` (`0003`) therefore carry
none, so a new enum value in any of the three costs no DDL at all. `0004` answers the
lesson a third way — by having no enum column: `shares`' `live`/`lapsed` vocabulary is
`revoked_at is null and expires_at > now`, computed in the `where` clause, so there is
nothing stored that could disagree with the clock.

Six specs needed no migration at all: conditional fields, defaults and presets,
duplicate and paste and lifecycle hooks are code-only; globals and data documents
build on the `type` column; the content API builds on `api_tokens`.

## Status

Each spec carries its own `> **Status:**` stamp. All sixteen specs in the quick-wins and
main-line tables are **done**, restamped in place with an `## Implementation notes`
section recording what actually landed. Spec 17 (caching) is **done** too, and so are
specs 19 (scheduled publishing), 20 (bulk writes), 21 (draft preview sharing), 22
(build artifacts) and 24 (an MCP server). **Spec 18 (pagination) is done too**, and this
paragraph said "in-progress: its phase 1, the schema collapse, has landed" until
2026-08-05 — the spec's own stamp has read *"done — every phase landed"* since its last
route went with `ui-architecture.md`'s port phase 3, so the index was a revision behind
its own entry. Spec 25 (draft mode) is **done**, built 2026-08-30 — its `## Implementation notes`
record four Ground-truth corrections and the surprise that `READ_DRAFT` is a
*viewer*-level gate, so every signed-in account can enter draft mode. Spec 23
(multi-site) is the last one not marked done: its three open questions were resolved in
place on 2026-08-04, it was rewritten on 2026-09-29 and **built on the branch
`multi-site` that day** (phases 1 to 9, with `## Implementation notes` per phase). It
stays `draft` in its own header until it has been released and verified on staging
(the plan's Phase V), at which point it is restamped like the others. Spec 26 (documentation that ships) is **done**, written and built on 2026-08-29 after
the owner observed that building a host meant pointing an assistant at *this*
workspace — which was the only channel there was, because the split published no prose
at all. It shipped a structural answer rather than the editorial one it planned.
A spec that gets built is restamped the same way, the way `../../PARITY.md`
records what landed.

**Spec 24 amended spec 21 in place.** A share link now lands on `?_folio=draft` rather
than `?_folio=preview`, because there was only one draft render and it was the editing
one — so a client sent a draft to review got the editor's outlines and dead links. Spec
21's `## Implementation notes` records the change and why it counts as a fix rather than
an extension. Spec 24 built out of order, before 23: it needs nothing 23 touches, and it
reshapes no list route, so the ordering constraint below does not reach it.

Spec 23 is the first one whose ordering is a real constraint rather than a preference:
it rebuilds four unique indexes and scopes every list route, and spec 18 reshapes those
same routes. Landing them in the wrong order means resolving two sets of conflicts
across the ~265 literal paths pagination already touches.

**Spec 27 is a bug fix with a spec**, written because the fix is a lifecycle change
rather than a patch: it moves when a draft's seed is built so it can be built from
something other than blank. Found by a real environment where every document was
unrecoverable. **Done (2026-10-19, issue #28)**: a cold object seeds from D1 and restore
re-roots its target; the reseed route the first draft proposed was dropped. No ordering
constraint — it touches the seed path and nothing else.

**Specs 28–31 were drafted together on 2026-09-05** from an owner list — passkeys,
bring-your-own auth, SSO, full-text search, member-gated content — and each was
`draft`. Two of them reverse earlier decisions in place and say so where the
decision was made: 29 reverses 10's "passkeys are out", and 30 takes the FTS5 that
18's decision 8 rejected, because the trigger 18 named for reversal fired. 28 must
precede 29; 30 and 31 are independent of everything, including each other.

**Spec 30 (full-text search) is done**, built 2026-09-05 across seven phases; its
`## Implementation notes` records the two live bugs phase 1's D1 bound-parameter
measurement found in code this spec merely extended — `indexStatements` and the
unchunked `storiesFor` — and that decision 11 (gate-scoped search) was added after
drafting, when the owner read 30 and 31 together.

**Spec 28 (auth providers, part 2) is done**, built 2026-09-05 across five
phases; its `## Implementation notes` records that `sign_in_refused` landed in
phase 3, not phase 4 as the plan had it — a refusal and the row explaining it
are one decision, and phase 4 was told not to add the write a second time — and
that the Cloudflare Access certs shape and its bare-team-URL `iss` remain
assumptions never checked against a live tenant, verified only against a
stand-in endpoint injected through `fetchImpl`; both fail loudly rather than
silently if wrong.

**Spec 29 (passkeys) is done**, built 2026-09-05 across five phases; its
`## Implementation notes` leads with the one gap that matters most: the
hand-rolled WebAuthn verifier is proven against a synthetic authenticator in
full, but `test/fixtures/webauthn/` — real registration and assertion
responses captured from Chrome and Safari — was never populated, so the
*parsing* half of the gate is unverified against an actual device. A `todo`
in `pnpm test` names the gap rather than a green suite quietly hiding it, and
the documented fallback (`@simplewebauthn/server` behind the same exports) is
neither taken nor ruled out until then. The notes also record two Ground
truth premises that turned out false — `GET {base}/api/me/events` was spec
28's phase 4, not its phases 1–2, and `sign_in_refused` landed in 28's phase
3 rather than 4 — and that `GET {base}/api/me` gained the person's email and
`roleFrom` projection only afterwards, riding the join `readSession` already
runs, because decision 6's account screen needed both and neither existed yet.

**Spec 32 (media library organisation) is done**, built 2026-09-05 to 2026-09-06
across eight phases. Its `## Implementation notes` lead with the premise that turned
out false — decision 8 says twice that the admin reads the describe configuration off
`Manifest`, which carries the content model and deliberately not a screen's
configuration, so it got its own one-field read at `GET {base}/api/assets/describe`
instead — and with the duplicate that nearly shipped wrong: `toAssetValue` has a
deliberate copy in the admin (`assets-model.ts`'s `assetValue`) whose agreement test
passed over fixtures that all had an empty `alt_auto`, so decision 9's `alt || altAuto`
rule landed on one side only and the picker would have written an empty `alt` for every
described asset. **Folio names a vendor for the first time here**, in
`anthropicDescriber` — an adapter that *returns* a `describe.fn` rather than a second
seam — and it has never made a live call: every test of it stubs `fetch`, because no
key exists in this repository, and the README says so where a host will read it.

**Spec 33 (forms and responses) is done**, built 2026-09-06 across eight phases,
and it is the first feature in this library with a route an anonymous stranger may
write to. Its `## Implementation notes` lead with the two things that were wrong
rather than merely missing: `validateFormFields` throws a plain `Error`, so the
first unwrapped route answered **500 for a client's own mistake** until phase 2
re-raised at the edge; and `deleteForm` deleted D1 rows only until phase 5, which
would have orphaned every file anybody ever attached. The notes also record a
limitation the spec does not cover — a form embedded in a **global** or in a
referenced document resolves to `null`, because its id is not known until the pass
that loads the global — and that `sniffContentType` could not answer the
`documents` half of a `file` question at all, so every PDF would have been refused
until a sniffer was written beside it.

**Spec 26 had no ordering constraint** and was taken first for that reason. It moved
the package to the repository root and deleted the subtree split, so every path in the
specs above that reads `packages/folio/src/...` is now `src/...`. Ground truth written
before 2026-08-29 carries the old prefix; the file it names is otherwise unchanged.
