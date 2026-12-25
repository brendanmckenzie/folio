# Changelog

One section per release tag. Each lists **Breaking changes** first, separately,
because they are the half you need before you bump; what you must run or edit to
absorb them is in [`UPGRADING.md`](UPGRADING.md), under the entry whose heading
names the tag. Folio follows [semver](https://semver.org/) from 1.0.0: a major
version is a removal or narrowing of the `exports` surface or of a `createFolio()`
config key. D1 migrations arrive in minor versions and are listed in
[the schema ledger](UPGRADING.md#the-schema-ledger).

## 1.9.4

A patch release with no migration. The package is the same as 1.9.3 apart from its version number; take this one.

### Fixed

- **The release checks run under Vite 8.4.** The end-to-end sweep's parallel dev servers shared one Vite cache,
  which 8.4 refuses, so 1.9.3 was tagged and never got a GitHub Release. Each server now has its own cache.

## 1.9.3

A patch release with no migration. Rolling back to 1.9.2 is safe; a HEIC uploaded in between goes back to
showing no preview.

### Fixed

- **HEIC photos show previews.** An iPhone photo was stored as `application/octet-stream`, so it had no
  thumbnail, was missing from the Images filter and could not be resized. It is now recognised by its bytes,
  stored as `image/heic` and converted by the Images binding: thumbnails, `srcFor()` variants and AI
  descriptions work, and the asset's plain URL answers a full-size JPEG, because only Safari displays HEIC
  itself. The admin's Download still gives the original (`?original=1`). A HEIC uploaded before this release must be uploaded again.

## 1.9.2

A patch release with no migration. It is additive, and rolling back to 1.9.1 is safe.

### Added

- **A wider inspector that remembers its width.** The side panel can now be dragged out to about half the
  window (it was capped at 640px), is re-clamped when the window shrinks so the page keeps a usable width, and
  opens at the width you left it, per document type (`folio.editor.inspector-width.<type>` in `localStorage`;
  a missing or corrupt value falls back to 340px). Double-clicking its edge jumps between the default and a wide
  column and back, **End** on the focused handle takes it to the widest, and the handle shows a grab cue when
  hovered or focused.
- **Form view.** A button beside the Desktop, Tablet and Phone switch hides the page and gives the inspector's
  fields the main column at a reading width (about 700px, centred). Groups, writing guides, length counters,
  asset pickers and conditional fields work as they do in the side panel; on a page the block rail stays so
  blocks can still be picked. Turning it off restores the previous layout and width. The choice is remembered per
  document type (`folio.editor.view.<type>`), so a site sets Posts to it once. A record with no preview is already
  a form and does not show the button.

## 1.9.1

A patch release with no migration. It is additive, and rolling back to 1.9.0 is safe.

### Added

- **Scheduling from the editor** (spec 49). The `▾` menu beside **Publish** gains **Schedule publish…** and
  **Schedule unpublish…** (**Reschedule** while one is pending), for a publisher. The picker takes a date and time
  in the editor's timezone, repeats the moment with its zone name, and shows the server's refusal (a past time, or
  more than ten years ahead) under the field. A pending schedule shows as a line under the top bar with **Cancel**;
  a retrying one shows amber, and one that failed three times or that the sweep never attempted shows red with the
  error and **Dismiss**. The top bar gains no control.
- **The editor's top bar, decluttered.** The same controls, regrouped: Undo and Redo and the Desktop, Tablet and
  Phone switch are icon buttons with names and tooltips (the shortcuts, **⌘Z** and **⇧⌘Z**, are in the tooltip),
  editing tools on the left and the viewport beside them. On the right, the publish state badge and the save
  state line become one chip (**Draft · Saved**, **Published · 3 unpublished changes**; the count still opens the
  comparison), **Open preview**, **View live** and **Share a preview** are one **Preview ▾** menu, and the **▾**
  is now the attached half of a split **Publish** button. The document's title is no longer repeated in the bar
  (the breadcrumb has it, and the bar's group is named for it). A narrow window wraps the bar onto a second line
  instead of clipping it. Every control keeps its permission gate and its reason.
- **Three MCP tools, the twenty-first to twenty-third: `schedule_document`, `cancel_schedule` and `list_schedules`**,
  over three new v1 routes: `POST /api/v1/documents/:id/schedule`, `DELETE …/schedule?action=` and
  `GET …/schedules`. `at` is epoch milliseconds or an ISO-8601 string **with an offset**; a string with no offset,
  or a date that does not exist, is a `400`. A publish takes the draft as it stands when the schedule fires. The
  writes need the `publish` scope, so a `publish` token's tool list gains two tools and a `content:read` token's
  gains `list_schedules`.

### Changed

- **A schedule no longer outlives the credential that set it.** When a schedule falls due, the sweep re-checks who
  set it. If that was an API token that has been revoked or has expired, or a user who no longer exists or no longer
  holds the publisher role on the document's site, the schedule is not run: it is marked `failed` at once, without
  retries, with the reason in `lastError`. It shows red in the editor and on the Schedules screen and in
  `list_schedules`. Previously a revoked token's queued schedules still fired. A token is matched by name, so keep
  token names distinct.
- **The editor stays in step with a schedule that fires.** It re-reads the document's schedules when one falls due
  and when the tab regains focus, so the line clears and the state updates, and it says the schedule sweep is not
  running only after a read taken past the sweep window still shows the schedule waiting. A fast switch between
  documents can no longer show the wrong document's schedules.
- **Clearer `at` errors on the schedule routes.** A date that does not exist (`2029-02-29T00:00:00Z`) now says so,
  and only a string with no offset is told to add one.

### Breaking changes

None. The `exports` surface and the `createFolio()` keys are unchanged, and the admin's own schedule routes are
untouched; MCP tools are discovered per session and are not part of the semver contract.

## 1.9.0

A minor release with one migration, `0020_upload_tickets.sql`, so it carries the D1 migration that minors carry.
**Apply it before you deploy the Worker**; see [Uploads from an agent's shell](UPGRADING.md#uploads-from-an-agents-shell-v190).
It is additive, and rolling back to 1.8.6 is safe.

### Added

- **`create_upload`, the twentieth MCP tool** (spec 48). It mints a ten-minute, single-use `PUT {base}/upload/:ticket`
  URL bound to the caller's credential and site, and returns it with a `curl` command, so an agent with a shell sends
  the file by HTTP instead of emitting its bytes as base64 tool arguments. Each PUT re-checks the token or session
  that minted the URL, so revocation stops it at once, and the PUT answers exactly what `upload_asset` answers. Only
  the URL's hash is stored, in the new `upload_tickets` table; `folio.sweepAuth` clears expired rows.
- **`upload_asset` accepts `url`** in place of `data`: the Worker fetches a public http(s) file (at most 20 MB, 15
  seconds, three re-screened redirects), refusing IP addresses, private names, and any host on the deployment's own
  domains. It is checked after the caller is authorised, so a caller who may not upload triggers no outbound fetch.

### Changed

- **`upload_asset`'s `data` is capped at 256 KB decoded**, and a larger value is refused, naming `create_upload`.
- **The tool list of an `assets:write` token gains `create_upload`.**
- **A body over a small upload limit reports it readably**: `File is larger than 488.3KB`, or for a `create_upload`
  `size`, "longer than the N bytes create_upload was told", instead of "larger than 0MB".

### Breaking changes

None. The `exports` surface and the `createFolio()` keys are unchanged; MCP tool arguments are discovered per
session and are not part of the semver contract, so capping `data` is a recorded behaviour change and not a break.

## 1.8.6

A patch release with nothing to run or edit. The `v1.8.5` tag was pushed but its release gates failed
on two end-to-end scripts (they assumed the old fall-back-to-the-original behaviour, and one read a
column too early), so no GitHub Release was made for it. 1.8.6 carries exactly the 1.8.5 changes
below, with those scripts corrected. Install `v1.8.6`, not `v1.8.5`.

### Breaking changes

None.

## 1.8.5

A patch release: no migration, no wire change, nothing to run or edit on an existing host.

### Fixed

- **A failed image transform no longer serves the original.** `serveAsset` retries a failed
  Images transform once, with the object re-read, and logs a `warn` when the retry recovers. If the
  retry fails too it answers `503` with `cache-control: no-store` and no body, logged at `error`. A
  source over Images' 100 MP limit (read from a ranged 64 KiB header, AVIF and HEIC included) or an
  Images error 9413 answers a short-lived `404` with no Images call. A request with no transform
  parameters, and SVG, are served as before.
- **No `IMPORT_IS_UNDEFINED` build warning** from the generated preview module when the blocks
  module exports no `wrap`. The consumer smoke test now fails if `vite build` prints it.
- **Dependabot alerts**: `undici`, `sharp`, `prosemirror-view` and `fast-uri` are pinned to patched
  releases through `pnpm-workspace.yaml` overrides.

### Breaking changes

None.

## 1.8.4

Additive: no migration, no `PROTOCOL_VERSION` change, nothing to run or edit on an existing host. A
record type with no `liveUrls` entry behaves exactly as before.

### Added

- **`liveUrls` in the `createFolio` config.** `liveUrls: { post: ({ slug, date }) => `/posts/${...}` }`, keyed by
  record type name (an unknown or non-record name throws at construction), gives a published record a "View live" link in the editor, in form mode and beside a preview pane. It is
  evaluated on the server from the **published** fields (`GET {base}/api/story/:id/live-url`), so an unpublished
  slug edit makes no dead link. A throw, or an answer that is not a plain same-site path, is no link. The record
  still has no `url`, so the sitemap, cache purge, query items and link checks do not see a page. `Manifest`
  gains `liveUrlTypes`, names only. On a deployment with `sites` there is no link.
- **"Open preview" on a record.** A record with a `previewRoot` or a `previewPath` page opens its draft preview in
  a new tab, published or not. It is the pane's own session-gated request; there is still no share link.

### Breaking changes

None.

## 1.8.3

A patch release: nothing to run or edit on an existing host. No migration, no wire
change (`PROTOCOL_VERSION` stays at 5), no change to the `exports` surface or to any
`createFolio()` key. It touches the admin's Settings screen only.

### Changed

- **The Settings screen is quieter on a large site.** Document types are three tables
  (Pages, Records, Singletons), each with only the columns that apply, and an empty
  one is left out. Block types are grouped into document roots and blocks, without
  the zero slot and preset counts. An empty Locales or Publish hooks section is one
  muted line, and the Sign-in and Caching explanations are one clamped line with the
  full text as a tooltip. The Sign-in count is providers only.

### Removed

- **The Globals section of Settings.** It repeated the singletons; a global is marked
  with a `global` badge in the Singletons table, which carries the `Open` link Globals
  had. This also removes a stray horizontal scrollbar.

### Breaking changes

None.

## 1.8.2

A patch with no migration, no wire change (`PROTOCOL_VERSION` stays at 5) and no change to any answer: the
same rows come back in the same order. It makes a listing sorted by an `indexed` field, and `recordBy`, read a
handful of D1 rows instead of every story of the type. Measured on a 129-post site, the home page's listing went
from 516 rows read to 28 and a post page's lookups from 1,418 to 14. Read
[Cheaper listings and record lookups](UPGRADING.md#cheaper-listings-and-record-lookups-v182) before you use
`querySlice`.

### Changed

- **A query ordered by an `indexed` field drives from `content_index`.** It was one `left join` from `stories`,
  which makes SQLite visit and sort every story of the type before taking a page. It is now one statement that
  walks the field's index in sort order and stops at the page (a numeric value, then a text-only value, then no
  value, as three arms of a `union all` that run only while the page is short), and it returns exactly the
  rows and order the old statement did, including the stories with no value for the field, which still sort
  last in both directions. A `where` on the sort field is folded into the index range, so "the post before this
  date" seeks instead of probing every story.
- **The walk is capped in rows read, so a listing costs at most the statement it replaced plus a small fixed
  amount.** `content_index` has no type or site column, so the walk sees every story that has the field, and
  values that many stories share (a boolean, a handful of categories) make big ties. The walk reads at most a few
  times the page straight off the index and uses only the rows strictly before the last one it read, so a tie
  group is never read or sorted whole. If that cannot fill the page (the field is shared with a larger type or
  site, many rows tie, or a filter is selective) one old statement answers at the old cost plus a couple of
  hundred rows. A page deeper than 150 rows uses the old statement outright. Queries ordered by `ord`,
  `publishedAt`, `title` or `relevance`, and every search, compile to byte-identical SQL.
- **`recordBy` is driven from `content_index_lookup`.** It was `id in (select …)` beside an equality on the
  type, which with no planner statistics read every story of the type; it now reads the one or two index rows
  that hold the value.

### Added

- **`folio.querySlice(env, q)` and `reader.querySlice(q)`.** `query` without the `count(*)`: reads one row
  past the page and answers a `ContentSlice` (`items`, `page`, `perPage`, `hasMore`, `total: null`,
  `pages: null`). A separate method, so the type of `query` is exactly what it was. New exported type
  `ContentSlice`. Not available on a `collection` field or the HTTP content API, which keep counting.

### Breaking changes

None. `querySlice` is a new member of the `FolioReader` and `Folio` interfaces, which Folio constructs; a host
that calls them is unaffected.

## 1.8.1

A patch with no migration and no wire change (`PROTOCOL_VERSION` stays at 5). It widens 1.8.0's
`previewRoot` from records to globals: a host that declares no `previewRoot` on a singleton gets byte-identical
`{base}/api/schema` and `{base}/api/v1/schema` answers. Spec 46
([`content-model/singleton-preview-root.md`](docs/specs/content-model/singleton-preview-root.md)); read
[Singleton preview without a host page](UPGRADING.md#singleton-preview-without-a-host-page-v181) before you use
it.

### Added

- **`previewRoot` on a `singleton` type that is one of `globals`.** The editor previews the global inside a blank
  instance of the named block (field defaults, no preset) that Folio builds per request and never stores, with
  the global's draft applied exactly as `&as=<name>` applies it on a `previewPath` page: every configured global
  drawn as usual, the edited one updating on every keystroke, and the frame static context in `off` mode. A
  header or footer previews above a short neutral frame instead of a real page's hero. `previewRoot` wins over
  `previewPath`. Still refused at construction on a `page`, for an unknown block and for a block with no
  `render`; newly refused on a singleton that is not one of the brand's `globals`, which the preview could
  not answer.
- **The Settings screen** says `Block “<label>”` for a singleton with `previewRoot`.

### Breaking changes

None.

## 1.8.0

A minor release with no migration and no wire change (`PROTOCOL_VERSION` stays at 5). **Every change adds**: a
host that declares no `previewRoot` gets byte-identical `{base}/api/schema` and `{base}/api/v1/schema`
answers. Spec 45 ([`content-model/record-preview-root.md`](docs/specs/content-model/record-preview-root.md),
issue #182); read [Record preview without a host page](UPGRADING.md#record-preview-without-a-host-page-v180)
before you use it.

### Added

- **`previewRoot` on a `record` type.** Names a block with a `render` in the record's brand's registry. The
  editor previews the record inside a blank instance of it (field defaults, no preset) that Folio builds per
  request, with `resolution.record` set, the record's draft at `resolution.docs[id]` and every global above
  it. No page is stored, so there is nothing to hide from the new-document menu, guard against publishing or
  keep alive on every deployment. `previewRoot` wins over `previewPath`, which keeps working for a frame an
  editor can change. Refused at construction on a `page` or `singleton`, for an unknown block, and for a block
  with no `render`.
- **The Settings screen** says how each record type previews: `Block “<label>”`, its `previewPath`, or
  `Form only`.

### Breaking changes

None.

## 1.7.0

A minor release with no migration, no wire change (`PROTOCOL_VERSION` stays at 5) and no new binding. **Every
change adds**: a host that declares none of the new keys gets byte-identical `{base}/api/schema`,
`{base}/api/v1/schema` and `/api/me` answers. Spec 44 ([`platform/admin-extensions.md`](docs/specs/platform/admin-extensions.md))
gives a host four narrow extension points; read the four `UPGRADING.md` entries named
[Host access to the editor session](UPGRADING.md#host-access-to-the-editor-session-v170),
[Host pages in the admin](UPGRADING.md#host-pages-in-the-admin-v170),
[Option sources on document fields](UPGRADING.md#option-sources-on-document-fields-v170) and
[Linked-data panels](UPGRADING.md#linked-data-panels-v170) before you use one.

### Added

- **`folio.editor(req, env, opts)` and `folio.requireEditor(req, env, opts)`.** A host route asks Folio, in
  process, who the signed-in editor is and their role on a scope, through whichever sign-in door the site
  uses. A redacted projection (no session hash), memoised per `Request`, no read for a request with no
  credential, `null` under `auth: 'open'`, off `sites.admin`, and for a refused `Origin` on an unsafe
  method; a scope is checked against the registry before a role is computed. `folio.signInUrl`,
  `folio.originAllowed` and `HOST_PAGE_HEADERS` (`frame-ancestors 'self'`, `no-store`) come with it.
- **Host pages in the admin.** `admin.pages` lists screens your Worker serves in Folio's sidebar and shows each
  in a same-origin iframe inside the chrome, with deep links (`{base}/host/<id>/…`), Back that mirrors and never
  pushes, a site chooser and `folio_scope` for a `site` page on a deployment with `sites`, and a versioned
  `postMessage` protocol for the title, breadcrumbs and a toast. `requireEditor({ page })` enforces the
  page's role, scope and brands. New exports `folio/host` (`framed`, `announce`, `notice`,
  `connectHostPage`, `scope`, `scoped`) and `folio/host.css`, served at `/folio-host.css`: Folio's semantic
  tokens as `--folio-*` and an opt-in element layer under `body.folio-host`. `/api/me` gains `hostPages`.
- **Sourced selects.** `select({ optionsFrom })` takes its choices from a host option source, registered under
  the new per-brand `optionSources` (separate from `forms.sources`, so no form can list, preview or render it;
  an id in both throws). The stored value is the host's id. The inspector offers the list, keeps a retired
  value shown (labelled by the source's new `lookup`) and says so. `GET /api/v1/options/:block/:field` and the
  nineteenth MCP tool `list_field_options` answer what a field offers; v1 writes to a sourced select are
  checked against its list (`400`, or `503 unavailable` for a list that never loaded). `check_document` gains
  `option-not-offered` and `option-list-unavailable`.
- **Linked-data panels.** `panels` registers, per document type, a host function whose small structured
  summary the inspector draws read-only on the root block, through `GET {base}/api/stories/:id/panel`.
  Nothing is cached on the server.
- **A new error code**, `unavailable` (`503`).
- **The demo** gains an Orders host page, a Product record with a catalogue source and a Shop panel, and a
  long-labelled page type.

### Changed

- **The admin's content list** keeps a long type label inside its column, with the full label as its title.
- `FolioErrorCode` gains `unavailable`: a TypeScript `switch` that is exhaustive over it must add the case.

### Breaking changes

None to the `exports` surface or to `createFolio()` keys; every key above is new and optional. The one
compile-time consequence is the new `FolioErrorCode` member (see
[Option sources on document fields](UPGRADING.md#option-sources-on-document-fields-v170)).

## 1.6.1

A patch with no migration and no change to the package's code. **Pin `v1.6.1`, not `v1.6.0`.**
The `v1.6.0` tag carries the same library, but its release gate failed and it has no GitHub
Release: the fictional-brand rename in #179 rewrote a substring of the base64 PNG fixture in
`scripts/fields-test.mjs`, so the end-to-end checks of image dimensions and transforms read a
corrupt file. This restores the fixture. Everything in 1.6.0 below applies, including its
migration and [v1.6.0 is roll-forward only](UPGRADING.md#v160-is-roll-forward-only).

## 1.6.0

A minor release with one migration, `0019_asset_access.sql`. **Apply it before you deploy the Worker**, and
read [Visitor access for files](UPGRADING.md#visitor-access-for-files-v160) and
[v1.6.0 is roll-forward only](UPGRADING.md#v160-is-roll-forward-only) first: once a file
is gated, a v1.5.x build cannot be redeployed over the database without serving it to
anyone holding its URL. A host that does not configure `gate.allowsAsset` runs the asset
route exactly as before.

### Added

- **Visitor access for media-library files** (spec 43, #178). A file and a folder carry an
  access value in the page gate's own vocabulary, a folder's reaches the files in it, and
  `{base}/asset/:key` asks the host's new `gate.allowsAsset` for a file that is not public.
  A granted response is `private, no-store`, originals and variants alike; a denied one is
  a bare `403`, or whatever `gate.assetDenied` answers. A file with no value is served as
  it always was, with no host call. The library, the admin API, `PATCH` and `POST` on
  `{base}/api/v1/assets` (`access`, `?access=`) and the MCP tools `upload_asset` and
  `update_asset` set it.
- **Signed file URLs.** The top-level `assetSigning` key, `folio.signAsset(env, src,
  opts)` and `page.signAsset(asset, opts)` mint a link that admits a request with no
  cookie, for a download manager, an emailed link or a headless front end.
- **A durable edge purge for a newly gated file.** Gating a public file queues a row in
  `asset_purges` in the same batch, tagged `asset:<id>`, and a drain retries until a purge
  has succeeded after a ten-minute settling window. `folio.runSchedules` carries the retry
  and reports `assetPurges`. `POST {base}/api/assets/purge-all` and the library's *Clear
  cached files* flush every cached file.
- **`resolveAsset` and asset links answer `access`** for a gated file, so a block can draw
  a lock without varying the page per visitor; `check_document` warns about a gated image
  embedded on a public page (`gated-asset-embedded`).
- **The `assetAccessChanged` hook**, and `assetAccess` on the manifest and `get_schema`.
- **`scripts/cache-probe.mjs --asset <key>`** gates a public file on a deployment and
  asserts that no cached copy survives.

### Changed

- **`update_asset`** is the eighteenth MCP tool.
- **A file with no row is a `404`** on a deployment that gates files, never served.

### Breaking changes

None to the `exports` surface or to `createFolio()` keys; every key above is new and
optional. The operational change is the migration order and the roll-forward-only rule
in [`UPGRADING.md`](UPGRADING.md#visitor-access-for-files-v160).

## 1.5.4

A patch release: nothing to run or edit on an existing host. No migration, no wire
change, no change to the `exports` surface or to any `createFolio()` key. The new
routes are under the admin-internal `{base}/api`, not `/api/v1`.

### Added

- **A page per person under Access** (`{base}/access/users/:id`), replacing the Rename
  and Edit access dialogs: name and email, access, passkeys (remove one or all) and
  removal, in one place. A name in the Editors table links to it.
- **An admin can change a person's sign-in email.** The address is normalised the way
  sign-in normalises it and must be unused. Every session the person holds is ended and
  an `email_changed` event is recorded; passkeys stay. Refused for your own address, for
  an address on a domain an identity provider owns (old or new), and for anyone holding
  a provider-placed grant, so a directory-managed account cannot be moved out of reach
  of the directory.
- **A revoked API token can be deleted**, with its site grants. An active token must be
  revoked first.

### Fixed

- The Access tables keep every row on one line: a permission list shows its first scope
  and a `+N` chip naming the rest, and the Editors row actions moved onto the person's
  page.
- A dialog's last control no longer has the bottom of its focus ring clipped.

## 1.5.3

A patch release: nothing to run or edit on an existing host. No migration, no wire
change, no change to the `exports` surface or to any `createFolio()` key. It carries
1.5.2's fix unchanged; **pin `v1.5.3`, not `v1.5.2`.**

### Fixed

- **A pnpm host can install the tag again.** 1.5.2's lockfile had lost its
  `pnpmfileChecksum` line (a dependency update regenerated it with `--ignore-pnpmfile`), and
  pnpm prepares a git dependency with a frozen install that reads `.pnpmfile.mjs`, so
  installing `v1.5.2` failed with `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`. npm hosts were not
  affected. CI now runs that frozen install on every pull request, so a lockfile without
  the checksum fails the PR instead of the release.

## 1.5.2

**Not installable with pnpm; use 1.5.3.** The tag is kept because tags never move.

A patch release: nothing to run or edit on an existing host. No migration, no wire
change, no change to the `exports` surface or to any `createFolio()` key.

### Fixed

- **A transient D1 `internal error` on a read is retried once, everywhere reads run.** D1
  occasionally answers `D1_ERROR: internal error; reference = ...`, and only the registry
  read retried it, so one blip was a 500 on a page render or a failed cron tick. The page
  read path, the schedule sweep and option-source refresh now share the registry's policy
  (`retryRead` in `server/db.ts`): one retry after a short delay, only for that message, logged
  at `warn`. Writes are never retried, and other D1 errors still fail at once.

## 1.5.1

A patch release: nothing to run or edit on an existing host. No migration, no wire
change, no change to the `exports` surface or to any `createFolio()` key.

### Fixed

- **A handled session re-check failure logs at `warn`, not `error`.** When the space and
  story sockets cannot re-check a session (a D1 blip, say), the socket stays open and the
  next frame past the interval retries. The failure is now logged with `console.warn`
  instead of `console.error`, so an error-level alert no longer pages on it. The cause is
  still logged.

## 1.5.0

A minor release that makes a git install much smaller and the admin lighter to load. No
migration, no wire change, nothing to run or edit on an existing host. Read
[A smaller install and a prebuilt admin](UPGRADING.md#a-smaller-install-and-a-prebuilt-admin-v150)
for the details.

### Changed

- **The admin ships prebuilt.** `folio/admin-entry` names `dist/admin/folio-admin.js`, and
  the Vite plugin serves it instead of compiling the admin in the consumer's tree. The
  plugin's new `adminFromSource` option serves it from `src/` for Folio's own demo.
- **The rich-text editor loads on demand.** The admin's initial JavaScript falls from about
  348 KB to about 166 KB gzipped.
- **The package ships only `dist/`.** `src/` is gone apart from the describer prompt files
  the eval gate reads (`describe-anthropic.ts`, `llm-tasks.ts`, `llm-tasks.json`), and
  `folio/render` is built like the other entries.
- **A git install builds only what it needs.** npm's cold install falls from 238 packages and
  128 MB to 85 and 31 MB, pnpm's prepare from 262 packages and 234 MB to 89 and 70 MB, and the
  consumer dependency tree from 78 packages to 22. pnpm's prepare is scoped to the root
  package by `.pnpmfile.mjs`.
- **The private `development` export condition is renamed `folio-source`.** A host that set
  `development` expecting Folio's source now gets `dist/`.
- **The shipped docs link repository files at the release tag.** Specs, scripts and tests
  that the package does not carry are linked on GitHub instead of named as local paths.

### Breaking changes

None. The `exports` surface and every `createFolio()` key are unchanged; the only
visible effect of the condition rename is for a host that set `development` expecting
source, which now gets the built package.

## 1.4.1

A patch release: nothing to run or edit on an existing host. No migration, no wire
change, no change to the `exports` surface or to any `createFolio()` key.

### Changed

- **The release gates run in parallel.** The end-to-end sweep runs its 26 scripts several
  at a time, each against its own dev server, port and state directory, and
  `release.yml` runs the tag check, tests, biome and typecheck, the sweep and the
  consumer smoke test as separate jobs that the release job needs. Nothing a check
  asserts changed. For a contributor: [`scripts/e2e.sh`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/e2e.sh) picks a free port and a fresh
  state directory instead of using 5199 and `examples/demo/.wrangler/state`, and no longer
  kills other vite processes. The demo's `vite.config.ts` reads `FOLIO_E2E_PORT` and
  `FOLIO_E2E_STATE`, which are unset in a normal `pnpm dev`.

### Fixed

- **The `cli` end-to-end script no longer fails intermittently in the parallel sweep.** It
  ran the CLI with `spawnSync`, which froze its event loop long enough for the dev server
  to drop the pooled keep-alive connection, so the next request failed with
  `ECONNRESET`. It now spawns the CLI asynchronously.

### Breaking changes

None.

## 1.4.0

A minor release for agents working on a Folio site: guidance and content checks in the
schema (spec 40), and a command line that checks, upgrades and extends a project (spec
41). No migration, no wire change, nothing to run or edit on an existing host. Read
[Authoring guidance and content checks](UPGRADING.md#authoring-guidance-and-content-checks-v140)
for the two sanctioned behaviour changes.

### Added

- **Authoring guidance in the schema.** `help` and `guidance` on blocks, `guidance` on
  every field, an advisory `length` on `text`, `textarea` and `richtext`, and
  `decorative` on `asset` and `multiasset`. The inspector draws a length counter, a
  "Writing guide" disclosure and block help, and the block picker leads with a block's
  help. The counter turns to the warning colour at 90% of a `max` and to the danger
  colour past it, where the over-limit sentence joins the control's description and the
  control is `aria-invalid`.
- **A writing guide per brand.** `writing: { voice, avoid }` on `createFolio` (or
  `brands.<id>.writing`), served only on the gated `GET {base}/api/v1/schema`, and so on
  `get_schema`.
- **Content checks.** `GET {base}/api/v1/documents/:id/check` and the `check_document`
  MCP tool report findings addressed by `{ uid, field, locale }` for `patch_fields`, each
  with a `fix` naming the tool. Advisory: nothing blocks a publish.
- **`folio doctor`** checks a host project (Node, the pin, the installed package, the
  wrangler bindings and Durable Object backends found by class rather than by name, the
  crons, the Vite plugin and blocks module, and local and `--remote` D1 migrations
  against the shipped ones). With `--url` it also checks that a running server
  constructed `createFolio` and serves the schema. It writes nothing to the project, and
  every finding carries a fix marked `local: true` or `false`. `--json` answers
  `folio.doctor/1`.
- **`folio upgrade`**, run as `npx github:brendanmckenzie/folio#vX.Y.Z upgrade`, plans an
  upgrade to vX.Y.Z from that release's `upgrade-ledger.json`. A dry run by default;
  `--apply` runs only the local steps (the pin, the reinstall, the local D1 apply,
  `folio agents`, the typecheck and a closing doctor). Remote migrations and deploys are
  printed in order and never run. `--url <deployment>` lets a deployment's reported
  version clear a release that requires another to be deployed first; without it a plan
  stops before any such release, and a stopped plan that reaches nothing exits 1.
  `--json` answers `folio.upgrade/1`.
- **`folio add block <name> [--into <block>.<field>]`** scaffolds a block beside the
  blocks module, lists it and makes it insertable, writing everything or nothing.
  `--json` answers `folio.add-block/1`.
- **`folio preview block <name> --url <origin>`** (also `add block --preview`) renders one
  block through a running server with MCP `preview_document` and saves the PNG or HTML.
  It needs `FOLIO_TOKEN`. `--json` answers `folio.preview-block/1`.
- **`upgrade-ledger.json`**, shipped at the package root: `UPGRADING.md`'s ledger as data,
  cross-checked against it, `CHANGELOG.md` and `migrations/` by a unit test.
- **The Vite plugin exposes `api.folio = { version: 1, blocks, basePath }`**, read-only
  data for tools.
- **Type exports**: `Guidance` and `TextLength` from `folio/core`; `WritingGuide`,
  `ContentCheck`, `ContentCheckReport` and `ContentCheckSeverity` from `folio/server`.

### Changed

- **`/folio/audit`'s `required-setting` treats a whitespace-only value, an empty richtext
  document or an empty list as empty**, matching the inspector. A richtext holding only an
  image or an embed still counts as filled.
- **`check_document` reports translations under an unconfigured locale once, as
  `unknown-locale` drift**, including on a single-locale site, where `/folio/audit` says
  nothing.
- **MCP has seventeen tools.** `get_schema`'s description and the server instructions
  mention guidance and `check_document`.
- **MCP `server/discover` reports the package version** in its serverInfo, where it said
  `0.0.0`.
- **A usage error from `folio init` or `folio agents` exits 2** rather than 1.

### Breaking changes

None to the `exports` surface or to `createFolio()` keys. Every change to either is
additive, and the behaviour changes above are described under the v1.4.0 entries in
[`UPGRADING.md`](UPGRADING.md).

## 1.3.2

A patch release: nothing to run or edit on an existing host. No migration.

### Fixed

- **The form builder's "Add a question..." menu no longer overlaps its own items.**
  The shared admin `Menu` gave every item a fixed one-row height, so the two-line
  items (label and hint) spilled into their neighbours. Items now grow to fit their
  content, with the highlight covering both lines, and one-line menus are unchanged.
  The list also caps to the space below its trigger and scrolls, keeping the
  keyboard-active item in view, so a long menu stays usable on a short viewport.
  See [Menu items grow (v1.3.2)](UPGRADING.md#menu-items-grow-v132).

### Breaking changes

None.

## 1.3.1

A patch release: nothing to run or edit on an existing host. No migration, no code
change to `SpaceDO`.

### Changed

- **`SpaceDO` is declared with `new_sqlite_classes` for new hosts.** The guidance in
  `docs/`, `UPGRADING.md`, both examples and the Workers test config said `new_classes`, a
  key-value-backed namespace. Since 2026-07-09 Cloudflare refuses to create new
  KV-backed namespaces on an account that has none, and Workers Free has only ever
  allowed SQLite-backed ones, so a fresh account could not deploy. `SpaceDO` stores
  nothing durable, so the backend is immaterial to it. A host that already deployed it
  under `new_classes` keeps that migration; a host that has never deployed it can
  switch its `v2` entry in place. See
  [SpaceDO migration (v1.3.1)](UPGRADING.md#spacedo-migration-v131).

### Breaking changes

None.

## 1.3.0

A minor release with two migrations, `0016` and `0017`. **Apply both before you deploy
the Worker**, and read [v1.3.0 is roll-forward only](UPGRADING.md#v130-is-roll-forward-only)
first: a v1.2.x build cannot be redeployed over a v1.3.0 database.

### Added

- **Form option sources.** A question's options can come from published content or from
  a host-registered source (`FolioForms.sources`), with the last good list kept in
  `option_lists` and the chosen labels stored on each response as `optionLabels`
  (`0016_option_sources.sql`, #129). `folio.refreshOptionSources` belongs in `scheduled()`.
- **Form actions.** A publisher attaches host actions (`formAction`, `FolioForms.actions`)
  to a form to check a submission before it is accepted and to deliver it afterwards,
  with a delivery log and retries (`0017_form_actions.sql`, #130). Refused submissions
  now count against `ratePerHour`.
- **Form steps and `folio/form`.** A form can be split into steps, and `folio/form`
  (the eighth export subpath) adds `useFolioForm`, an optional headless React hook.
  No migration (#131).

### Changed

- **A host's messages can override the server's default status text** for a submission
  (#132).
- **A question Folio cannot read is dropped on its own**, and logged, rather than emptying
  its whole form.

### Breaking changes

None to the `exports` surface or to `createFolio()` keys. The behaviour changes above
(refusals counting against the rate limit, a sourced question showing `stry_` ids to a
`submitted` hook that read raw values) are described under the v1.3.0 entries in
[`UPGRADING.md`](UPGRADING.md).

## 1.2.4

A patch release: nothing to run or edit.

### Fixed

- **"Last seen" moves for editors who stay signed in.** A session renewal now stamps
  `users.last_seen_at` as well as extending the session, so the Access screen is at most
  about half a session's life out of date for an active account, rather than showing its
  last sign-in indefinitely. The "Signs in with" column is unchanged by a renewal (#121).

## 1.2.3

A patch release: nothing to run or edit.

### Fixed

- **A display name can be edited.** Account has an Edit control beside the signed-in
  user's name (any role, a viewer included, through a new internal `PATCH {base}/api/me`),
  and Access has a Rename action on every user row. A rename signs nobody out (#116).
- **List screens no longer overflow on wide viewports.** Table cells other than the
  first are capped at 32ch with an ellipsis and the first column takes the remaining
  width, so a long title or slug no longer widens the table past its screen or changes
  its width when the sort changes. Capped screens are centred (#117).

## 1.2.2

A patch release: nothing to run or edit.

### Fixed

- **A transient D1 error refreshing the site registry no longer fails the request.**
  When the 10 s re-read rejects, the isolate answers from the registry it already holds
  (with a `console.warn`) while that copy is under 60 s old, and retries the read on the
  next request. With no usable copy the read is retried once before the error surfaces.
  A registry write still drops the held copy, so it is never served past the write.
  Seen as a 500 on `GET /` through `folio.cacheProps()` (#102).

## 1.2.1

A patch release: nothing to run or edit.

### Fixed

- **The block rail no longer draws one useless row for a flat record or global.** Since
  1.2.0 a record with `previewPath` counted as previewed and always drew the rail. An
  unrouted document now shows it only when it has blocks under its root, previewed or
  not; a routed page keeps it, and `⌘\` still toggles it.

## 1.2.0

A minor release: it adds a migration, a field kind and a record preview, and removes
nothing.

### Behaviour changes to know about

- **An explicit slug keeps its length up to 200.** A slug supplied on a create or
  rename used to be cut silently at 64; it is now kept, and one over 200 is a
  `400 bad_request`. A slug derived from a title is still cut at 64
  ([UPGRADING](UPGRADING.md#explicit-slugs-are-no-longer-truncated-v120)).
- **Referenced documents resolve two hops deep.** `resolution.docs` can hold documents
  the page only reaches through another reference, and a reference's `content` now
  resolves its own references (it nests one level, deeper ones arrive as data). At
  most 50 second-hop documents load per resolve, and a gated one is dropped
  ([UPGRADING](UPGRADING.md#referenced-documents-resolve-two-hops-deep-v120)).
- **A `unique` field refuses a duplicate publish.** Opt-in per field, but declaring it over
  content that already holds duplicates blocks the first publish of each one until it changes
  ([UPGRADING](UPGRADING.md#readerrecordby-and-unique-fields-v120)).
- **`Field['kind']` gains `'date'`.** A host with an exhaustive switch over it needs a
  case ([UPGRADING](UPGRADING.md#date-fields-and-field-groups-v120)).
- **Admin search boxes bound their term and match `%`, `_` and `\` literally.** A term
  over D1's 50-byte `LIKE` limit matched on its prefix instead of answering `500`
  ([UPGRADING](UPGRADING.md#search-boxes-bound-their-term-v120)).
- **The editor's preview no longer flashes on a structure change.** It is given the
  server's resolution instead of one the admin assembled, so ancestors, nested forms,
  and the page's site and path survive the first frame after a link or reference is added.

### Added

- **Preview a record in context.** A `record` type may declare `previewPath`; the editor
  then shows that host page with `resolution.record` set and the record's draft at
  `resolution.docs[id]`, updating per keystroke. Editor-only, with no share link
  ([UPGRADING](UPGRADING.md#previewing-a-record-through-a-host-page-v120)).
- **A `date` field** (`date({ time?, indexed? })`), stored as ISO 8601 (a UTC instant with
  `time`), indexable, validated by the v1 API, with a `date-invalid` audit check.
- **Field groups.** Every field accepts `group`, a collapsible inspector heading; the
  audit reports a split group (`group-split`).
- **Draft values and sorting in the Data table.** A reader of drafts sees and sorts by the
  draft's value. **Apply `0015_draft_data.sql` before deploying**, then run
  `POST {base}/api/reindex?drafts=1` once
  ([UPGRADING](UPGRADING.md#draft-values-in-the-data-table-v120)).
- **Host-supplied render parameters.** `reader.page()` and `reader.recordBy()` take `params`
  (read as `resolution.params`), `search` and `cacheable`; `defineBlock` takes `previewParams`
  so the editor's preview shows a representative state, with a `preview-params-conflict` audit
  check. A page given `params` is `no-store` unless `cacheable: true`
  ([UPGRADING](UPGRADING.md#render-parameters-v120)).
- **`unique` text fields and `reader.recordBy`.** `text({ indexed: true, unique: true })` is
  enforced at publish on every path (`409 conflict`), with a `unique-duplicate` audit check, and
  `reader.recordBy(type, field, value)` is `page()` for a record, with the editor's draft and no
  share access. A miss must be answered `no-store`
  ([UPGRADING](UPGRADING.md#readerrecordby-and-unique-fields-v120)).
- **`RenderRichtext` from `folio/render`** renders a richtext value you hold outside a
  block, such as a reference's `data.body`, with the field's limits and link resolution.
- **`MAX_SLUG`** from `folio/core`, and `slugify(input, max = 64)`.

### Fixed

- **`folio/vite` boots against the installed package.** It pre-bundles `react`,
  `react/jsx-runtime`, `react/jsx-dev-runtime` and `react-dom` for the Worker, so a dev
  server no longer dies with `module is not defined`; a host can drop its own copy of those
  entries ([UPGRADING](UPGRADING.md#foliovite-pre-bundles-reacts-commonjs-entries-v120)).
  The release smoke test now boots the starter under `vite dev`, which is what would have
  caught it.

## 1.1.0

A minor release: it adds a migration, new form keys and the `onUsage` hook, and
removes nothing.

### Behaviour changes to know about

- **`ResolvedFormField.required` means "required unconditionally".** A question
  whose requiredness depends on a `requireIf` reads `false` here, so a host
  rendering the `required` attribute without the engine never blocks a
  no-JavaScript submission; the server still enforces it. Forms with no conditions
  read exactly as before.
- **A form's `version` bumps on `min`, `max`, `pattern`, `accept` and `maxBytes`
  edits,** because the server enforces them.
- **A cold draft opens with its real content.** A story whose D1 row exists but
  whose Durable Object holds nothing (a database copied between environments) now
  seeds from its published document, else its newest version, instead of opening
  blank under a fresh root. Objects that already hold state are untouched.

### Added

- **Conditional form logic** (spec 35): `showIf` and `requireIf` on questions,
  sections that can be hidden as one, `hold`, and `prefill: 'query'`. `formState`
  in `folio/core` decides what is asked and required, and the submit route re-runs
  it: an unasked required question never blocks, and an answer or file posted for
  one is dropped. Responses record unasked questions, shown as "not asked".
  `prefillAnswers` ignores `utm_*` and click-id parameters, which the cache key strips.
  The exported output types `ResolvedForm`, `LayoutCell`, `FormResponse` and
  `NewResponse` gain required members (`sections`, `required`, `unasked`), which only
  breaks a host that builds one by hand.
  **Apply `0014_form_logic.sql` before deploying**
  ([UPGRADING](UPGRADING.md#conditional-questions-sections-and-prefill-2026-10-19-v110)).
- **`anthropicDescriber` takes `onUsage`**, called once per request with tokens, latency
  and an outcome (`ok`, `truncated`, `refused`, `error`), so a host can keep a cost
  ledger. `DescribeUsage` is exported from `folio/server`. `DEFAULT_DESCRIBE_MODEL` is
  unchanged and now lives in `src/server/llm-tasks.json`
  ([UPGRADING](UPGRADING.md#anthropicdescriber-reports-usage-2026-10-20-v110)).

### Fixed

- **A restore across differing roots works.** `restoreVersion` re-roots a version
  onto the live root, so a document that opened blank after a database copy is
  repaired by restoring its newest publish. A version whose root is another block
  type is refused with 409.

## 1.0.0

The first tagged release. Before it, Folio had no version number and consumers pinned
a full commit SHA. From here a consumer pins `github:brendanmckenzie/folio#v1.0.0`,
and the lockfile still records the commit that tag resolved to.

### Breaking changes

Relative to the last pre-1.0 commits the two live consumers were pinned to.

- **Roles are grants on a scope.** `0011_sites.sql` moves each person's role off
  `users` into `site_roles`, and is the first migration that is not purely additive.
  `users.role` and `users.role_from` are dropped by a later release, so the old
  columns remain until then. It changes what a rollback can do: read
  [the 0011 entry](UPGRADING.md#0011-roles-move-to-site_roles-2026-09-29-v100)
  before applying it.
- **Every read goes through a scope's brand.** `FolioRuntime` no longer carries
  `schema`, `types`, `registry`, `globals`, `forms`, `resolve` or `page` of its own.
  A route reads its brand from the request, and an entry point off a request reaches
  `rt.forScope` or `rt.brands`. A single-brand deployment is one brand like any other.
  A repeated block name in a registry is now a construction error rather than the last
  one winning.
- **`folio.reader` needs a request or a site on a multi-site deployment**, and
  `folio.cacheProps` takes `(req, env)`.
- **37 exported names are gone.** They were internals that leaked through an `index`
  re-export, among them the socket's server-side frames, which were never a host's
  to build against. The wire is private again. The exported surface that remains is
  documented in [the handbook](docs/handbook.md#the-exported-surface), so removing
  any of it from now on is a major version.
- **Wire protocol version 5.** A browser tab left open across a deploy is told to
  reload. The version guards a stale tab and is not part of the semver contract.
- **A title-only patch no longer moves the page**: `PATCH /documents/:id` with a
  `title` and no `slug` used to re-derive the slug, so renaming a page changed its
  URL. Pass `slug` to move one.
- **`item.doc` is absent from collection items unless the query asks for it.**
  `item.data` is unchanged. See the entry in `UPGRADING.md` for how to ask.
- **Migrations `0001` to `0008`, `0010`, `0011` and `0013`.** `0009` is a permanent
  gap and `0012` is claimed for the release that drops `users.role`. Apply them
  before the Worker that needs them goes live.

### Behaviour changes to know about

Not breaking in the semver sense: no export, `createFolio()` key or stored shape is
removed or narrowed, and nothing needs a migration or a host edit. Each changes what
a running site does, so read them before you bump.

- **Restore goes through the server.** The admin no longer diffs in the browser. A
  restore, from the admin or from `POST {base}/api/v1/documents/:id/restore`, first
  saves a "before restore" checkpoint version and fires the `checkpointed` hook for
  any actor who may restore, so a host with a `checkpointed` handler will now see
  one per restore. Cmd+Z does not undo a restore (the checkpoint is the way back),
  and restoring a bare layer unsets the fields it inherits.
- **A collection filter's `in` list is refused only when the whole statement would
  exceed D1's 100 bound parameters**, with a `bad_request` naming it. Every other
  caller-sized bind is now bounded, so a long publish, a wide page render or a large
  Data list no longer fails on the cap.
- **Forms inside globals and referenced documents resolve** to a `ResolvedForm`
  instead of `null`.
- **`render(props, resolution)`.** A block's `render` receives the page's
  `Resolution` as a second argument, so it can `resolveAsset` a referenced
  document's asset. Existing one-argument renders are unaffected.
- **Dependencies:** `vitest` 4.1.11, `@tiptap/core` 3.30.5 and `hono` 4.13.7, all
  security updates.

### Added

- **Multi-site.** A registry of sites and groups, a shared scope every site
  inherits from, per-site and per-group content layers, a role per scope, preview
  origins reached through a one-time handoff, and a scoped cache tag on every render.
- **Multi-brand.** Many brands in one deployment, each with its own block registry,
  types, globals, forms, migrations and preview bundle. The Vite plugin builds one
  preview bundle per brand.
- **Forms and responses.** A `form` field kind, a `ResolvedForm` on the resolution,
  a public `POST {base}/f/:id` route with abuse controls, a responses screen, a CSV
  export and a `submitted` hook. Form questions can sit beside each other in rows.
- **A media library with folders and tags**, and an optional AI describer for alt
  text.
- **Search** over published content, scoped to the public fields on a gated
  deployment.
- **Visitor gating** for a site whose membership lives outside Folio.
- **Auth providers:** magic link, OIDC, Cloudflare Access, trusted identity with SSO
  role mapping, passkeys, and an audit trail.
- **Editor share links** that give a reviewer one draft page without an account,
  and a share-a-preview control in the top bar.
- **The Content API** at `{base}/api/v1`: token-scoped, versioned, writing through
  the mutation log, documented in [`docs/api.md`](docs/api.md).
- **An MCP server**, documented in [`docs/mcp.md`](docs/mcp.md).
- **Caching of published pages with a purge on publish.** The tag set is computed at
  render from the resolution. `cacheControl`, `SITE_TAG` and `ANY_TYPE_TAG` are
  documented for hosts that assemble headers or purge by hand.
- **D1 read replication.** Reads run on a session, so a replica serves them.
- **Content migrations**, field-level localisation, collections, data documents,
  globals, redirects, scheduled publishing, and page history with restore.

### Packaging and documentation

- `folio init` scaffolds the release tag it came from, not a SHA or a branch.
- `prepare` cleans `dist/` before building, as `prepack` does, and source maps no
  longer embed the source (`src/` ships beside them and the declaration maps point
  at it).
- The links in the installed README to contributor material are absolute URLs on
  the `v1.0.0` tag.
- [`scripts/release.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/release.mjs) checks the names a host imports from each built entry, not
  only that the files exist, and refuses a tag whose remote copy points at a
  different commit.
- The handbook's exported-surface section now covers `toRegistry`, `cacheControl`,
  `ANY_TYPE_TAG`, `SITE_TAG`, `asAsset`, `newUid` and `ResolvedFormField`.
