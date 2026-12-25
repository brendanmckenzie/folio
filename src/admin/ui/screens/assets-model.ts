/**
 * The Assets screen's arithmetic: what a tile and a table cell read, which
 * orderings exist and which direction each starts in, how the screen's state gets
 * into and out of a URL, and how the keyboard moves across a grid.
 *
 * Pure functions over plain data, for the admin's testing convention — no admin
 * test mounts a component (`vitest.config.ts` runs the unit project under
 * `environment: 'node'`), so a screen's *logic* has to live somewhere a Node test
 * can reach it. `content-model.ts` and `documents-model.ts` are the pattern; this
 * is the third instance of it.
 *
 * It replaces the decidable half of `AssetInput.tsx`'s `MediaLibrary`, which had
 * almost none: that surface fetched page one of `GET {base}/assets` and rendered
 * it, with no search, no filter, no sort, no metadata and no usage. Everything
 * below is new rather than ported, with three exceptions noted where they appear
 * (`humanSize`, the thumbnail URL shape, and `keyAssets` at the foot of the file —
 * the last of which is a *field's* concern rather than this screen's, and says so).
 */
import type { AssetFilter, AssetFolder, AssetSort, AssetTag } from "../../../core/assets";
import type { Doc, Json } from "../../../core/doc";
import type { ManifestAssetAccess, SchemaIndex } from "../../../core/schema";
import { type AssetValue, HEIC_CONTENT_TYPE, isImageAsset } from "../../../core/values";
import type { AssetRow as ServerAssetRow } from "../../../server/assets";

/**
 * A library row, as every unversioned asset route answers it: `server/assets.ts`'s
 * own `AssetRow` plus the `tags` array `withTags` (`routes/assets.ts`) attaches to
 * every read. Not the bare server type re-exported, because every fetch this screen
 * makes goes through that wrapper — `GET /assets`, `GET /assets/:id` and the
 * `PATCH` response all carry it — and a client type that omitted it would leave
 * every caller re-declaring the extension for itself.
 */
export interface AssetRow extends ServerAssetRow {
  tags: AssetTag[];
  /**
   * Own access value (null inherits) and the one the route reads (null is public).
   * Present **only** where the scope's brand gates files (`asset-access.md` decision 13);
   * a row from a deployment that does not has neither key.
   */
  access?: Json | null;
  effectiveAccess?: Json | null;
}

/* ------------------------------------------------------------------- kinds --- */

/**
 * The type filter. `?kind=` is a **`content_type` prefix** server-side
 * (`listAssets`: `content_type like ?`), so the URL carries the prefix itself
 * rather than a second vocabulary the client would have to translate.
 *
 * **Two kinds and no third, and `video` is the one deliberately missing.**
 * `uploadAsset` stores what the *bytes* say they are, screened against the two
 * inline allowlists in validate.ts — five raster image types, plus SVG — and
 * stores everything else as `application/octet-stream`. So no row in the table
 * can ever have a `video/` content type, and a `Video` chip would be a filter
 * that is guaranteed to select nothing. `ui-architecture.md` names `image`, `video` and `application` as the
 * examples of a prefix; two of them are reachable.
 *
 * **Rejected: offering it anyway** so the chips read like a complete taxonomy. A
 * control that cannot produce a result is the same fault as a disabled one with no
 * explanation, and this screen has no way to explain it.
 */
export type KindFilter = "all" | "image" | "application";

export const KINDS: readonly { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "image", label: "Images" },
  // "Files" rather than "Other" or "Documents": an upload that is not one of the
  // five raster types lands here whatever it is, and the honest name for that set
  // is the generic one.
  { value: "application", label: "Files" },
];

/**
 * The kind a field's `accept` implies, or `undefined` when it implies none.
 *
 * This is what lets the picker filter **server-side** for an `image()` field
 * instead of hiding rows a page at a time. An `accept` of `image/*` or
 * `image/png,image/webp` is a promise that only images may be chosen, and the
 * route already answers exactly that question.
 *
 * Deliberately narrow: only an `accept` whose every entry shares one prefix maps to
 * a kind, because `?kind=` is a single prefix and `image/png,application/pdf` is
 * not expressible as one. A mixed or absent `accept` means no imposed kind and the
 * picker shows the chips.
 */
export function kindForAccept(accept: string | undefined): KindFilter | undefined {
  const parts = (accept ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const prefixes = new Set(parts.map((part) => part.split("/")[0] ?? ""));
  if (prefixes.size !== 1) return undefined;
  const only = [...prefixes][0];
  return only === "image" || only === "application" ? only : undefined;
}

/* -------------------------------------------------------------------- view --- */

export type AssetView = "grid" | "table";

/**
 * The default when neither the URL nor the browser's memory says anything. A grid,
 * because the first question about a media library is "which one is it" and a
 * filename answers that worse than a picture does; the table is for the second
 * question, which is about bytes and dates.
 */
export const DEFAULT_ASSET_VIEW: AssetView = "grid";

export function isAssetView(raw: string): raw is AssetView {
  return raw === "grid" || raw === "table";
}

/* --------------------------------------------------------------------- URL --- */

export interface AssetsUrl {
  view: AssetView;
  sort: AssetSort;
  /** Absent means the sort's own natural direction — see `naturalDir`. Only
   * present once somebody has reversed it. */
  dir: "asc" | "desc" | undefined;
  kind: KindFilter;
  q: string;
  /**
   * A folder's `path`, including its descendants (decision 3, checkpoint 10).
   * **Mutually exclusive with `unfiled`** — both narrow the same axis, and
   * `assetFilterSql` composing both honestly would yield an empty list the route
   * refuses instead (`routes/assets.ts`'s `assetFolderFilter`). `withFilter` is
   * what keeps this screen from ever writing both at once.
   */
  folder: string | undefined;
  /** `folder_id is null` — every file nothing has filed yet. Mutually exclusive
   * with `folder`, for the reason above. */
  unfiled: boolean;
  /** Tag slugs, ANDed (decision 4), capped at `MAX_TAG_FILTER`. Mutually
   * exclusive with `untagged`. */
  tags: readonly string[];
  /** No tagging rows — the retro-organise starting point (decision 4's user
   * story). Mutually exclusive with `tags`. */
  untagged: boolean;
  /**
   * `described_at is null` — every file the enrichment has never been asked
   * about (decision 9). The **backlog view**, and the one filter here that is
   * exclusive with nothing: a backlog is a question you ask *within* a folder,
   * a tag, a type or a search, and every combination of those means something.
   *
   * It is a filter like any other and not a mode, which is why it lives here
   * rather than in the run panel's state — the panel's own *backlog only*
   * checkbox narrows the **job**, and this narrows the **screen**. A host with
   * no `describe` configured never sees the control, but a hand-written URL
   * still filters, because the column exists either way.
   */
  undescribed: boolean;
  /**
   * `describe_error is not null` — every file the enrichment attempted and
   * could not describe. The other half of the backlog split, and exclusive
   * with nothing for the same reason `undescribed` is: "never attempted" and
   * "attempted and failed" narrow different rows, so every combination with a
   * folder, a tag, a type or a search means something. A host with no
   * `describe` configured never sees the control, but a hand-written URL
   * still filters, because the column exists either way.
   */
  failed: boolean;
  /**
   * Files whose effective access is a gated value (`asset-access.md` decision 11). Only
   * drawn where the manifest carries `assetAccess`; exclusive with nothing, like the
   * backlog filters, because "gated" is a question asked inside a folder, a tag or a
   * search.
   */
  gated: boolean;
  /**
   * The asset whose detail panel is open.
   *
   * In the URL because **an asset is a thing somebody sends a colleague**: "have a
   * look at this logo" is a link, and a detail panel that only existed as component
   * state would make it a set of instructions instead. It is also the one piece of
   * this screen's state that names a *record* rather than a view — which is why it
   * survives a filter change (see `withFilter`).
   */
  asset: string | undefined;
}

export function parseAssetsUrl(
  query: Readonly<Record<string, string>>,
  /** What to use when the URL says nothing — the last choice, remembered. */
  defaults: { view: AssetView },
): AssetsUrl {
  const folder = query.folder || undefined;
  // Deduplicated and capped defensively, the way `tagsQuery` (`server/validate.ts`)
  // is on the route's side of the same string — a hand-edited URL is the one place
  // this screen's own `withFilter` cannot have kept it inside `MAX_TAG_FILTER`.
  const tags = query.tags
    ? [...new Set(query.tags.split(",").filter(Boolean))].slice(0, MAX_TAG_FILTER)
    : [];
  return {
    view: query.view !== undefined && isAssetView(query.view) ? query.view : defaults.view,
    sort: isAssetSort(query.sort) ? query.sort : "created",
    dir: query.dir === "asc" || query.dir === "desc" ? query.dir : undefined,
    kind: isKindFilter(query.kind) ? query.kind : "all",
    q: query.q ?? "",
    folder,
    // A folder wins over `unfiled` when a hand-edited URL names both, rather than
    // sending the route the pair it refuses with a 400 — the one case `withFilter`
    // cannot prevent, because nothing here wrote this particular URL.
    unfiled: folder === undefined && query.unfiled === "1",
    tags,
    untagged: tags.length === 0 && query.untagged === "1",
    undescribed: query.undescribed === "1",
    failed: query.failed === "1",
    gated: query.gated === "1",
    asset: query.asset || undefined,
  };
}

/**
 * The inverse, as the query object `href` takes. Defaults are written as
 * `undefined` so they leave the URL rather than sitting in it: `?view=grid&
 * sort=created&dir=desc&kind=all` says exactly what the bare path says.
 *
 * `view` is omitted when it is the *hard* default rather than the remembered one,
 * which is the same trade `contentQuery` makes: a bare `{base}/assets` sent to
 * somebody who last chose the table opens their table. The alternative is writing
 * `?view=` on every URL so a link always means one thing, at the cost of every
 * link carrying a parameter nobody set — and the owner's rule is linkable first,
 * *convenient second*, in that order but with both.
 */
export function assetsQuery(url: AssetsUrl): Record<string, string | undefined> {
  return {
    view: url.view === DEFAULT_ASSET_VIEW ? undefined : url.view,
    sort: url.sort === "created" ? undefined : url.sort,
    dir: url.dir === naturalDir(url.sort) ? undefined : url.dir,
    kind: url.kind === "all" ? undefined : url.kind,
    q: url.q || undefined,
    folder: url.folder,
    unfiled: url.unfiled ? "1" : undefined,
    // Comma-joined, matching `useEditor.ts`'s `wanted`: this screen's own address
    // bar is a `Record<string, string>` (`route.ts`'s `parseQuery` keeps only the
    // last of two repeated keys), so a multi-valued filter has to ride in one
    // parameter here even though `assetsParams` sends it to the route repeated —
    // see that function's own note.
    tags: url.tags.length > 0 ? url.tags.join(",") : undefined,
    untagged: url.untagged ? "1" : undefined,
    undescribed: url.undescribed ? "1" : undefined,
    failed: url.failed ? "1" : undefined,
    gated: url.gated ? "1" : undefined,
    asset: url.asset,
  };
}

/**
 * Each sort's own direction — the one it shows before anybody reverses it.
 *
 * Stated here and in `server/assets.ts`'s `ORDERS` on purpose, and the two have to
 * agree: the URL is written here and read there. `core/assets.ts`'s `AssetSort`
 * carries the argument for each, and the interesting one is `size` **descending** —
 * nobody sorts a media library looking for the smallest file; they sort it because
 * the bucket is bigger than expected and they are hunting the 8MB PNG.
 */
export function naturalDir(sort: AssetSort): "asc" | "desc" {
  return sort === "filename" ? "asc" : "desc";
}

/** The direction in force, resolving the absent case. */
export function dirOf(url: AssetsUrl): "asc" | "desc" {
  return url.dir ?? naturalDir(url.sort);
}

/**
 * What choosing an ordering means: the same one flips direction, a different one
 * starts at its own natural direction.
 *
 * The second half is the part worth stating, and it is the same rule
 * `documents-model.ts`'s `withSort` records: carrying the previous column's
 * direction over is the obvious implementation and it is wrong. Reversing
 * `filename` to Z→A and then choosing `size` would give you smallest-first, which
 * nobody asked for and which reads as a bug rather than a preserved preference.
 */
export function withSort(url: AssetsUrl, sort: AssetSort): AssetsUrl {
  if (url.sort !== sort) return { ...url, sort, dir: naturalDir(sort) };
  return { ...url, dir: dirOf(url) === "asc" ? "desc" : "asc" };
}

/**
 * Switching grid ↔ table, **and it keeps the filters** — which is the one place
 * this toggle deliberately differs from Content's `[ Tree | Flat ]`.
 *
 * `withView` there clears the state, type and search when you go back to Tree,
 * because a tree loaded one level at a time *cannot* show a filtered result
 * without silently dropping matches whose ancestors do not match. Nothing like
 * that applies here: a grid and a table are two arrangements of the same page of
 * the same query, so a filter means precisely the same thing in both and clearing
 * it would be destroying state for a cosmetic change.
 */
export function withView(url: AssetsUrl, view: AssetView): AssetsUrl {
  return { ...url, view };
}

/**
 * A filter change. **The open asset survives it**, deliberately.
 *
 * A filter is about the *list*; `asset` names a file. Closing the panel because
 * somebody typed in the search box would throw away the thing they were reading in
 * order to help them find something else. The panel renders from a row the screen
 * has already seen, so it stays correct even once the filter excludes it.
 */
export function withFilter(
  url: AssetsUrl,
  patch: Partial<
    Pick<
      AssetsUrl,
      "kind" | "q" | "folder" | "unfiled" | "tags" | "untagged" | "undescribed" | "failed" | "gated"
    >
  >,
): AssetsUrl {
  const next = { ...url, ...patch };
  // The two pairs the route refuses together (`assetFolderFilter`, `assetTagFilter`
  // in `routes/assets.ts`): whichever side of a pair this patch is *turning on*
  // wins outright, rather than composing into a filter that can only ever answer
  // nothing. `folder` is checked against `undefined` rather than truthiness — an
  // empty string is not a legal path — and the two booleans against truthiness,
  // because turning one *off* has nothing to clear on the other side.
  if (patch.folder !== undefined) next.unfiled = false;
  if (patch.unfiled) next.folder = undefined;
  if (patch.tags !== undefined) next.untagged = false;
  if (patch.untagged) next.tags = [];
  return next;
}

/**
 * Every filter, off — what *Clear filters* means.
 *
 * **The inverse of `isNarrowed`, and it has to be stated once or it drifts.** The
 * empty state assembled this patch inline and was missing `failed`, so with the
 * *Failed* chip on, *Clear filters* cleared six things, left the seventh, and
 * answered the same empty list — a button that visibly does nothing. `undescribed`
 * would have gone the same way the next time a chip was added.
 *
 * `assets-screen.test.ts` asserts the pair against each other rather than against a
 * list written a third time: clearing this must make `isNarrowed` false whatever a
 * URL was narrowed by.
 */
export const NO_FILTERS = {
  kind: "all",
  q: "",
  folder: undefined,
  unfiled: false,
  tags: [],
  untagged: false,
  undescribed: false,
  failed: false,
  gated: false,
} as const satisfies Parameters<typeof withFilter>[1];

/**
 * Telling "nothing uploaded yet" from "nothing matches", which are different empty
 * states — offering *clear filters* under the first is offering to clear nothing.
 */
export function isNarrowed(url: AssetsUrl): boolean {
  return (
    url.kind !== "all" ||
    url.q.trim() !== "" ||
    url.folder !== undefined ||
    url.unfiled ||
    url.tags.length > 0 ||
    url.untagged ||
    url.undescribed ||
    url.failed ||
    url.gated
  );
}

/**
 * The request `GET {base}/api/assets` gets for a screen state.
 *
 * One function so the URL the screen shows and the request it makes cannot
 * disagree — the same rule `documents-model.ts`'s `documentsParams` follows.
 *
 * **`asset` is not a parameter**, and it is worth saying why it is missing rather
 * than looking missing: the selected id is a *place on this screen*, not a
 * narrowing of the list. It is resolved by `GET {base}/api/assets/:id` when the page
 * does not already hold it — see `panelSubject`.
 */
export function assetsParams(
  url: AssetsUrl,
  opts: { limit: number; cursor?: string | null; count?: boolean; chain?: boolean },
): URLSearchParams {
  const params = new URLSearchParams({
    sort: url.sort,
    dir: dirOf(url),
    limit: String(opts.limit),
  });
  if (url.kind !== "all") params.set("kind", url.kind);
  const q = url.q.trim();
  if (q) params.set("q", q);
  if (url.folder !== undefined) params.set("folder", url.folder);
  if (url.unfiled) params.set("unfiled", "1");
  // Repeated, not comma-joined: this is the fetch query the route parses with
  // `c.req.queries('tags')` (`validate.ts`'s `tagsQuery`), not the screen's own
  // address bar — see `assetsQuery`'s note on why those two differ.
  for (const tag of url.tags) params.append("tags", tag);
  if (url.untagged) params.set("untagged", "1");
  if (url.undescribed) params.set("undescribed", "1");
  if (url.failed) params.set("failed", "1");
  if (url.gated) params.set("gated", "1");
  if (opts.count) params.set("count", "1");
  if (opts.cursor) params.set("cursor", opts.cursor);
  // A picker reads everything the scope may use — its own library and the chain's —
  // where the Assets screen manages the scope's own (`multi-site.md`'s route table).
  if (opts.chain) params.set("chain", "1");
  return params;
}

function isAssetSort(raw: string | undefined): raw is AssetSort {
  return raw === "created" || raw === "filename" || raw === "size";
}

function isKindFilter(raw: string | undefined): raw is KindFilter {
  return raw === "all" || raw === "image" || raw === "application";
}

/* -------------------------------------------------------------- organisation --- */

/**
 * How many tag filters this screen offers at once — mirrors
 * `server/asset-tags.ts`'s `MAX_TAG_FILTER`, decision 4's bind budget rather than a
 * product decision (`assetFilterSql`'s tag clause binds one parameter per slug plus
 * one for its `having`, against `D1_BIND_CAP`). Duplicated rather than imported for
 * `assetValue`'s reason below: that module's neighbour is a Worker module, and
 * importing it here to reuse one number is the wrong trade. The unit test asserts
 * the two agree.
 */
export const MAX_TAG_FILTER = 8;

/**
 * Adds or removes one tag slug from the filter, capped at `MAX_TAG_FILTER`. A click
 * past the cap is a no-op rather than a ninth chip the route would refuse with a
 * 400 naming a limit the click gave no reason for.
 */
export function toggleTagFilter(tags: readonly string[], slug: string): readonly string[] {
  if (tags.includes(slug)) return tags.filter((value) => value !== slug);
  if (tags.length >= MAX_TAG_FILTER) return tags;
  return [...tags, slug];
}

/**
 * A tag chip's label — the name, plus its count in parentheses when the list
 * carries one. `listTags`'s `?counts=1` is opt-in (`asset-tags.ts`'s
 * `ListTagsOptions`), so a sidebar chip gets a count and a bare autocomplete option
 * does not; this reads either without needing to know which it was given.
 */
export function tagChipLabel(tag: Pick<AssetTag, "name" | "count">): string {
  return tag.count === undefined ? tag.name : `${tag.name} (${tag.count})`;
}

/**
 * How deeply nested a folder is — the number of `/` in its `path`, so a root
 * folder is depth 0. `listFolders` already answers the tree in depth-first,
 * alphabetical order (decision 3): this is what turns that flat, already-ordered
 * list into something that reads as a tree, without reconstructing the nesting in
 * JavaScript.
 */
export function folderDepth(folder: Pick<AssetFolder, "path">): number {
  return folder.path.split("/").length - 1;
}

/**
 * What to say a filed asset's folder is, given a folder list that may not have
 * arrived — the read-only register of the detail panel (issue #7).
 *
 * **`Unfiled` is a claim, not a fallback**, and separating the two is the whole
 * job. `folders.find(…) ?? 'Unfiled'` is the obvious spelling and it is wrong:
 * `useFolders` starts `loading` with an empty list, so a file in *Brand/Logos*
 * reads as unfiled for the length of a round trip — and for ever if the fetch
 * fails, since the failure lands in `folders.error` and a fallback never looks
 * there. The control this replaced guarded the same value with `disabled={saving
 * || folders.loading}`; a read-only register cannot disable anything, so its
 * guard has to be saying less instead.
 *
 * Four answers, and each is a different fact: `null` is genuinely *Unfiled*, the
 * one case needing no fetch at all; a match is the name; no match while loading
 * is "not known yet"; and no match after loading is a folder that has been
 * deleted out from under the row, which is an absence rather than a state.
 *
 * Pure and here rather than in the component, so the four are testable without a
 * DOM — `../../../../test/unit/admin/assets-screen.test.ts`.
 */
export function folderNameFor(
  folderId: string | null,
  folders: { folders: readonly Pick<AssetFolder, "id" | "name">[]; loading: boolean },
): string {
  if (folderId === null) return "Unfiled";
  const folder = folders.folders.find((f) => f.id === folderId);
  if (folder) return folder.name;
  // An ellipsis while it is still coming, and then the em dash every other absent
  // cell on this screen uses.
  return folders.loading ? "…" : "—";
}

/**
 * A folder's name, indented for a plain-text context — a `<select>`'s `<option>`,
 * which cannot reliably take CSS padding across browsers the way a real element in
 * the sidebar tree can. Two non-breaking spaces per level of depth: a regular space
 * collapses in option text the same way it does everywhere else in HTML.
 */
export function indentedFolderName(folder: Pick<AssetFolder, "path" | "name">): string {
  return `${"  ".repeat(folderDepth(folder))}${folder.name}`;
}

/* ----------------------------------------------------------------- columns --- */

export type AssetColumnKind = "filename" | "type" | "dimensions" | "size" | "created";

export interface AssetColumn {
  key: string;
  label: string;
  kind: AssetColumnKind;
  /** Right-aligned and tabular. */
  numeric?: boolean;
  /** The ordering this header asks the route for, or absent when the column
   * cannot be sorted. */
  sort?: AssetSort;
}

/**
 * The table's columns. **Every one of the three orderings has a column here**,
 * which is the property Documents could not have — an `indexed` value lives in
 * another table and is null for anything unpublished, so two of its columns sort
 * and the rest do not. An asset's filename, size and creation stamp are all real
 * columns on `assets`, so the header row and the sort axis are the same three
 * facts, and nothing on this screen sorts by something you cannot see.
 *
 * `type` and `dimensions` are the two that do not sort, and neither wants to:
 * `core/assets.ts`'s `AssetSort` argues `contentType` out (it would order by the
 * spelling of a MIME string, when `?kind=` is what somebody grouping by type
 * actually wants), and a sort by pixel area has no index, no cursor pair and no
 * question behind it.
 */
export const ASSET_COLUMNS: readonly AssetColumn[] = [
  { key: "filename", label: "File", kind: "filename", sort: "filename" },
  { key: "type", label: "Type", kind: "type" },
  { key: "dimensions", label: "Dimensions", kind: "dimensions", numeric: true },
  { key: "size", label: "Size", kind: "size", numeric: true, sort: "size" },
  { key: "created", label: "Added", kind: "created", numeric: true, sort: "created" },
];

/** Which column the current sort belongs to, for `Table`'s `aria-sort`. Derived
 * rather than hard-coded, so a column that gains a sort needs no edit here. */
export function sortColumnKey(url: AssetsUrl): string {
  return ASSET_COLUMNS.find((column) => column.sort === url.sort)?.key ?? "";
}

/* ------------------------------------------------------------------- cells --- */

/**
 * Bytes, as somebody reads them. Carried over from `AssetInput.tsx`'s `humanSize`,
 * which is one of exactly two things worth keeping from the surface this screen
 * replaces.
 *
 * `Math.max(1, …)` on the kB branch is not cosmetic: a 300-byte favicon rounds to
 * `0 kB` otherwise, and a file listed as taking no space reads as a broken row
 * rather than a small one. Bytes below a kilobyte are shown exactly, because at
 * that size the exact number is shorter than the rounded one.
 */
export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

/** `1200×800`, or `''` for a file whose header `imageSize` could not read — which
 * is every non-image and any image format it does not parse. */
export function dimensionsOf(row: Pick<AssetRow, "width" | "height">): string {
  return row.width && row.height ? `${row.width}×${row.height}` : "";
}

/**
 * The short type label: the filename's extension, uppercased.
 *
 * The extension rather than the content type, and the reason is that the stored
 * content type is deliberately lossy. `uploadAsset` stores
 * `application/octet-stream` for everything outside the five raster types it
 * serves inline, so a PDF, a zip and a font are all one string — and `PDF` is what
 * a person is scanning the column for. Falls back to the content type's subtype
 * when a filename has no extension at all.
 */
export function typeLabel(row: Pick<AssetRow, "filename" | "contentType">): string {
  const ext = extensionOf(row.filename);
  if (ext) return ext.toUpperCase();
  return row.contentType.split("/")[1] ?? row.contentType;
}

/** The extension without its dot, lowercase, or `''`. A leading-dot filename
 * (`.gitignore`) has none — `split` would otherwise call the whole name one. */
export function extensionOf(filename: string): string {
  const at = filename.lastIndexOf(".");
  return at > 0 ? filename.slice(at + 1).toLowerCase() : "";
}

/**
 * Whether `/asset/:key` will render this row inline as an image — which is a
 * narrower question than "is this an image", and getting the two confused is how a
 * grid ends up with broken tiles.
 *
 * **Deliberately not `core/values.ts`'s `isImageAsset`.** That one also accepts a
 * *filename* that looks like an image, which is right for a field value that may
 * point at an external URL. Here the bytes are ours and the stored content type has
 * already been screened at upload against validate.ts's inline allowlists, so the
 * content type is the only honest test: a `logo.svg` that failed the sniff is
 * stored as `application/octet-stream` and served as an attachment, and it would
 * still pass `isImageAsset` on its filename alone and get an `<img>` pointing at a
 * download.
 *
 * An SVG that *did* pass the sniff is stored as `image/svg+xml`, served inline
 * behind the sandbox CSP, and renders here — which is why this stayed a prefix
 * test rather than becoming a set membership check against `SERVED_CONTENT_TYPES`
 * when SVG was added. A HEIC renders for the same reason: `thumbUrl` always asks for a
 * WebP, and the transform route converts it.
 */
export function isRenderableImage(row: Pick<AssetRow, "contentType">): boolean {
  return row.contentType.startsWith("image/");
}

/**
 * A thumbnail URL, through the transform route — so a 4MB original is never the
 * 160px tile.
 *
 * `mount` and **not** `apiBase`: `/asset/:key` is not part of the admin's internal
 * JSON and stays on the bare mount, because published pages point their `<img>`
 * tags at it and its URL is baked into rendered HTML through `Resolution.assetBase`
 * (`server/routes/assets.ts` says so at the mount). The same shape
 * `AssetInput.tsx` already used, which is the second of the two things worth
 * keeping from it.
 *
 * `w` and a format, and deliberately **no `fit`**: every distinct clamped transform
 * is its own billable Images invocation and its own immutable cache entry, so
 * asking for `fit=cover` at a tile's aspect ratio would mint a second variant of
 * every image in the library for a crop `object-fit: cover` does for free in the
 * browser. Widths are therefore a small fixed set — see the callers.
 */
export function thumbUrl(mount: string, row: Pick<AssetRow, "key">, width: number): string {
  return `${mount}/asset/${encodeURIComponent(row.key)}?w=${width}&f=webp`;
}

/** The original bytes, untransformed — for a download link and for a file the
 * transform route will not touch. A HEIC has to ask: its plain URL answers a JPEG. */
export function originalUrl(mount: string, row: Pick<AssetRow, "key" | "contentType">): string {
  const url = `${mount}/asset/${encodeURIComponent(row.key)}`;
  return row.contentType === HEIC_CONTENT_TYPE ? `${url}?original=1` : url;
}

/**
 * The value an asset field stores for a library row.
 *
 * A copy of `server/assets.ts`'s `toAssetValue` rather than an import of it, and
 * the reason is bundling: that module is a Worker module — it reaches for
 * `R2Bucket`, `D1Database`, the Images binding and `readCappedBody` — and pulling
 * it into the admin's bundle to reuse eight property assignments is the wrong
 * trade. The unit test asserts the two agree over the same row, which is what keeps
 * a copy honest.
 *
 * Note what is **not** carried: `focal`. A focal point is a property of a *use*, not
 * of a file (see `AssetDetail`), so there is nothing on an `AssetRow` to copy.
 *
 * **`alt || altAuto`, and the order is the rule** (`media-library.md` decision 9):
 * `alt` is the column an editor types into and `altAuto` is the one a describe run
 * writes, so a human value always wins and a machine one fills the gap. Drop the
 * fallback here and the server keeps it, and the feature silently stops working
 * from the one place anybody picks an asset.
 */
export function assetValue(row: AssetRow): AssetValue {
  return {
    key: row.key,
    filename: row.filename,
    contentType: row.contentType,
    size: row.size,
    ...(row.width ? { width: row.width } : {}),
    ...(row.height ? { height: row.height } : {}),
    alt: row.alt || row.altAuto,
  };
}

/* ------------------------------------------------------------------- panel --- */

/**
 * What the detail column is showing, which is not simply "a row or nothing" — there
 * are five answers and four of them need saying out loud.
 */
export type PanelSubject =
  | { state: "none" }
  | { state: "row"; row: AssetRow }
  /** Being fetched. Skeleton, not a spinner: the panel's shape is known. */
  | { state: "loading" }
  /** The route answered 404. A genuinely stale link — the file has been deleted. */
  | { state: "gone" }
  /** Something else went wrong. **Not the same as `gone`**, and conflating them is
   * the failure this type exists to prevent: telling somebody their file was deleted
   * because their laptop lost wifi is a lie that would send them looking for a
   * backup. */
  | { state: "error"; message: string };

/**
 * Which of the five the panel is in, and the precedence between them.
 *
 * `inHand` is a row the screen already has — either on the page the list returned, or
 * one it resolved earlier and kept. It **wins over every lookup state**, which is
 * what stops the panel flickering to a skeleton every time the list is re-read after
 * a `PATCH` or a delete.
 *
 * The other half of the same rule lives in the caller and is why this takes `inHand`
 * separately rather than looking at the lookup alone: **no request is made at all
 * when the row is in hand.** `?asset=` naming something on the page in front of you
 * is the common case, and it costs nothing.
 *
 * Pure and exported because the precedence is the decidable part, and because
 * `gone` vs `error` is exactly the distinction a test should hold still.
 */
export function panelSubject(
  asset: string | undefined,
  inHand: AssetRow | null,
  lookup: { row: AssetRow | null; gone: boolean; error: string | null; loading: boolean },
): PanelSubject {
  if (!asset) return { state: "none" };
  if (inHand && inHand.id === asset) return { state: "row", row: inHand };
  if (lookup.row && lookup.row.id === asset) return { state: "row", row: lookup.row };
  if (lookup.gone) return { state: "gone" };
  if (lookup.error) return { state: "error", message: lookup.error };
  // Loading last among the failures but before `none`: an id with nothing resolved
  // and nothing refused yet is a request in flight, including the first render before
  // the effect has run.
  return { state: "loading" };
}

/* ------------------------------------------------------------------- dates --- */

/**
 * When a file was added, relative and coarse.
 *
 * The same scale as `content-rows.ts`'s `when`, and deliberately **not** that
 * function: `when` is typed on a story's two timestamps and encodes the
 * `coalesce(draft_updated_at, updated_at)` rule that makes "last edited" mean
 * something. An asset has one timestamp and no drafts, so calling it would mean
 * handing it a fake `draftUpdatedAt: null` and making a file look like a document.
 *
 * `now` is a parameter so this is pure — a clock read inside would make it the one
 * thing in this file a test could not pin.
 */
export function addedAgo(at: number, now: number = Date.now()): string {
  const seconds = Math.round((now - at) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The absolute stamp, for the detail panel — where the exact date is the point
 * and "412d ago" is not. */
export function addedOn(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ---------------------------------------------------------------- keyboard --- */

/**
 * Where an arrow key moves in a **grid** of tiles.
 *
 * `rank.ts`'s `nextIndex` is the one-dimensional version and this is deliberately
 * not a call to it, for two reasons that are both about the second axis:
 *
 * 1. **↑ ↓ move by a row of tiles, not by one item.** The column count is a layout
 *    fact — `repeat(auto-fill, …)` decides it from the available width — so it is
 *    passed in, measured from the DOM by the caller. There is no way to derive it
 *    here and no way for the caller to avoid measuring it.
 * 2. **It clamps where `nextIndex` wraps.** `nextIndex`'s ArrowDown is modulo, so
 *    the last row steps to the first. In a grid that is a jump across two axes at
 *    once — bottom-right to top-left — and reads as the focus having been lost
 *    rather than moved. `Home` and `End` are how you cross the whole set.
 *
 * `null` for a key this does not claim, so the caller can leave it to the browser.
 */
export function gridStep(
  key: string,
  current: number,
  count: number,
  columns: number,
): number | null {
  if (count === 0) return null;
  const cols = Math.max(1, columns);
  // -1 is "focus is on the container, nothing active yet" — every direction lands
  // on the first tile from there rather than computing an offset from nowhere.
  const from = current < 0 ? 0 : current;
  const clamp = (n: number) => Math.min(count - 1, Math.max(0, n));
  switch (key) {
    case "ArrowRight":
      return current < 0 ? 0 : clamp(from + 1);
    case "ArrowLeft":
      return current < 0 ? 0 : clamp(from - 1);
    case "ArrowDown":
      return current < 0 ? 0 : clamp(from + cols);
    case "ArrowUp":
      return current < 0 ? 0 : clamp(from - cols);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    // Three rows, which is roughly a screen of tiles at the sizes this grid uses.
    // `nextIndex` pages by a flat 10 rows; in a grid the same gesture has to be
    // expressed in tiles, and 10 tiles at six columns is not a page of anything.
    case "PageDown":
      return clamp(from + cols * 3);
    case "PageUp":
      return clamp(from - cols * 3);
    default:
      return null;
  }
}

/* ----------------------------------------------------------------- uploads --- */

export type UploadStatus = "uploading" | "done" | "failed";

/** One file in the batch currently being uploaded, or the one that just was. */
export interface UploadEntry {
  /** Minted, never stored: a React key and nothing else. Two files with the same
   * name in one batch are two entries. */
  id: string;
  filename: string;
  status: UploadStatus;
  /** Set for `failed` only, and it is the server's own message — the byte cap and
   * the empty-body refusal both say something specific and useful. */
  error?: string;
}

export interface UploadSummary {
  busy: boolean;
  done: number;
  failed: number;
  /** The line above the per-file list. */
  text: string;
}

/**
 * How a batch reads while it runs and once it stops.
 *
 * **The per-file list is the report, not this line** — `ui-architecture.md`'s
 * acceptance for this phase asks for failures reported per file rather than as one
 * toast, because `MAX_UPLOAD_BYTES` and the content-length check mean a batch of
 * ten can land nine. So this is a heading over the detail, and it names the split
 * (`9 uploaded · 1 failed`) rather than rounding it to "some files failed".
 */
export function uploadSummary(entries: readonly UploadEntry[]): UploadSummary {
  const done = entries.filter((e) => e.status === "done").length;
  const failed = entries.filter((e) => e.status === "failed").length;
  const busy = entries.some((e) => e.status === "uploading");
  if (busy) {
    // The count of what has settled, out of the batch — so a long upload shows
    // movement without needing a byte-level progress event (`fetch` has none).
    return { busy, done, failed, text: `Uploading ${done + failed + 1} of ${entries.length}…` };
  }
  if (failed === 0) {
    return { busy, done, failed, text: `Uploaded ${done} ${done === 1 ? "file" : "files"}` };
  }
  return {
    busy,
    done,
    failed,
    text: done === 0 ? `${failed} failed` : `${done} uploaded · ${failed} failed`,
  };
}

/* ------------------------------------------------------------- field cards --- */

/*
 * `keyAssets` and its two comparisons, moved here from `admin/AssetInput.tsx` when
 * port phase 8 deleted the old admin. It belongs to a `multiasset` *field* rather
 * than to this screen, and it is here anyway because it is the only asset
 * arithmetic in the port that a Node test can reach: the field is
 * `screens/fields/AssetField.tsx`, whose `useAssetKeys` is the hook around this and
 * cannot be tested without a renderer.
 */

/**
 * One card's stable React key, paired with the asset it is drawn from.
 *
 * The key is **local and minted here**. It is never written back: a `multiasset`
 * value is an array of `AssetValue`, and adding an id to it would put a
 * client-side render detail into the mutation log, where it would outlive every
 * deploy. So identity is reconstructed on each render instead, from the previous
 * render's answer.
 */
export interface KeyedAsset {
  /** Minted, not stored. Only ever a React key. */
  id: string;
  asset: AssetValue;
}

/** The R2 key, or the absolute URL for an asset hosted elsewhere. Not unique —
 * the same file may legitimately appear twice in one list, which is exactly why
 * the index was being used as a key in the first place. */
const mediaOf = (a: AssetValue) => a.key ?? a.url ?? "";

/** Whole-value equality: the card is showing precisely this, alt and focal
 * point included. */
const sameAsset = (a: AssetValue, b: AssetValue) =>
  a.key === b.key &&
  a.url === b.url &&
  a.filename === b.filename &&
  a.contentType === b.contentType &&
  a.size === b.size &&
  a.width === b.width &&
  a.height === b.height &&
  a.alt === b.alt &&
  a.focal?.x === b.focal?.x &&
  a.focal?.y === b.focal?.y;

/**
 * Carry the previous render's card ids onto this render's assets, minting one
 * wherever nothing matches. Pure and exported so the reorder case is tested
 * without mounting.
 *
 * `asAssets` rebuilds every object on every render, so object identity is worth
 * nothing here and the match has to be made on content. It happens in two
 * passes, and the order is the whole point:
 *
 * 1. **Byte-identical first.** A reorder moves values around without changing
 *    any of them, so every card finds its own id and React moves DOM nodes
 *    instead of remounting them. That is what stops a reorder dropping focus.
 * 2. **Then same media, edited.** Typing in a card's alt box changes the value
 *    but not the card, so an unclaimed entry with the same `key`/`url` hands its
 *    id over. Without this pass every keystroke would remount the card and the
 *    caret would be lost after one character — a worse bug than the one being
 *    fixed.
 *
 * Both passes consume from the same pool, so two copies of one file get two
 * distinct ids and keep them.
 */
export function keyAssets(
  previous: readonly KeyedAsset[],
  assets: readonly AssetValue[],
  mint: () => string,
): KeyedAsset[] {
  const spare: (KeyedAsset | undefined)[] = [...previous];
  const out: (KeyedAsset | undefined)[] = assets.map(() => undefined);

  const claim = (at: number, asset: AssetValue): KeyedAsset => {
    const taken = spare[at]!;
    spare[at] = undefined;
    return { id: taken.id, asset };
  };

  assets.forEach((asset, i) => {
    const at = spare.findIndex((e) => e !== undefined && sameAsset(e.asset, asset));
    if (at !== -1) out[i] = claim(at, asset);
  });

  assets.forEach((asset, i) => {
    if (out[i]) return;
    const at = spare.findIndex((e) => e !== undefined && mediaOf(e.asset) === mediaOf(asset));
    out[i] = at === -1 ? { id: mint(), asset } : claim(at, asset);
  });

  return out as KeyedAsset[];
}

/* --------------------------------------------------------------- selection --- */

/*
 * The bulk selection, its two shapes, and the wire bodies built from it.
 *
 * **Here rather than in `AssetBrowser.tsx`, since 2026-09-07**, and the move was
 * paid for by a bug this file's own header predicts. `describeBody` below used to
 * be assembled inline in the component, one spread short of the shape the route
 * parses — every batched *Describe* answered `selection must be a JSON object`,
 * and nothing could have caught it, because no test mounts a component. Building
 * a request body is arithmetic over plain data, so it belongs where a Node test
 * can reach it. `responses-model.ts`'s `selectionBody` is the precedent.
 */
/**
 * What the bulk layer holds, in the two shapes a selection comes in
 * (`core/bulk.ts`'s `BulkSelection<AssetFilter>`, as component state).
 *
 * `Set`s rather than arrays because every read here is a membership test — one
 * per tile, per render — and the wire shape is built once, at post time, by
 * `selectionBody`. The captured half stores the *filter*, not the URL: a select-all
 * captures conditions at the moment it is clicked and must survive the person
 * changing a chip afterwards, which is the property the server's `expected`
 * guard is checking against.
 */
export type Ticked =
  | { all: false; ids: ReadonlySet<string> }
  | { all: true; filter: AssetFilter; expected: number; exclude: ReadonlySet<string> };

export const NOTHING: Ticked = { all: false, ids: new Set() };

export function isTicked(ticked: Ticked, id: string): boolean {
  return ticked.all ? !ticked.exclude.has(id) : ticked.ids.has(id);
}

/** How many files the selection means. Never below zero: `exclude` can outgrow
 * `expected` if the set shrank under a person who kept ticking. */
export function tickCount(ticked: Ticked): number {
  return ticked.all ? Math.max(ticked.expected - ticked.exclude.size, 0) : ticked.ids.size;
}

/** Ticking a row off a select-all **adds to `exclude`** rather than collapsing
 * the selection into ids — which is what keeps "all 4,812 except these two" four
 * small JSON fields instead of 4,810 of them. */
export function toggleTick(ticked: Ticked, id: string): Ticked {
  if (ticked.all) {
    const exclude = new Set(ticked.exclude);
    if (!exclude.delete(id)) exclude.add(id);
    return { ...ticked, exclude };
  }
  const ids = new Set(ticked.ids);
  if (!ids.delete(id)) ids.add(id);
  return { all: false, ids };
}

export function tickAllShown(ticked: Ticked, rows: readonly AssetRow[]): Ticked {
  const on = rows.length > 0 && rows.every((row) => isTicked(ticked, row.id));
  if (ticked.all) {
    const exclude = new Set(ticked.exclude);
    for (const row of rows) {
      if (on) exclude.add(row.id);
      else exclude.delete(row.id);
    }
    return { ...ticked, exclude };
  }
  const ids = new Set(ticked.ids);
  for (const row of rows) {
    if (on) ids.delete(row.id);
    else ids.add(row.id);
  }
  return { all: false, ids };
}

/**
 * The screen's filter as a captured `AssetFilter` — the same conditions
 * `assetsParams` puts on the list request, so the count the person read and the
 * count the guard re-runs are over one set of clauses.
 *
 * `kind: 'all'` and an empty `q` are omitted rather than sent, because
 * `assetFilterSql` reads both for truthiness and a captured `q: ''` would be a
 * filter key that means nothing and looks like it means something.
 */
export function capturedFilter(url: AssetsUrl): AssetFilter {
  const q = url.q.trim();
  return {
    ...(q ? { q } : {}),
    ...(url.kind === "all" ? {} : { kind: url.kind }),
    ...(url.folder === undefined ? {} : { folder: url.folder }),
    ...(url.unfiled ? { unfiled: true } : {}),
    ...(url.tags.length === 0 ? {} : { tags: [...url.tags] }),
    ...(url.untagged ? { untagged: true } : {}),
    ...(url.undescribed ? { undescribed: true } : {}),
    ...(url.failed ? { failed: true } : {}),
    ...(url.gated ? { gated: true } : {}),
  };
}

/** The `selection` field of a bulk body. `exclude` is omitted when empty rather
 * than sent as `[]`: the route's two options are `v.strictObject`, so every key
 * in the body is one it reads. */
export function selectionBody(ticked: Ticked): Record<string, unknown> {
  if (!ticked.all) return { ids: [...ticked.ids] };
  return {
    all: true,
    filter: ticked.filter,
    expected: ticked.expected,
    ...(ticked.exclude.size === 0 ? {} : { exclude: [...ticked.exclude] }),
  };
}

/**
 * The whole body a describe run posts — **`selection` and its siblings**, not the
 * selection on its own.
 *
 * The nesting is the entire point of this function existing. `POST
 * {base}/api/assets/describe` reads `body.selection` (`AssetDescribeBody`), the
 * same as every other bulk route, and the component built `{ ...selection,
 * dryRun }` instead — so a run refused on its own request body before it reached
 * the count guard, with a message about JSON that names nothing anybody clicked.
 * One place builds it now, both the dry run and the real one call it, and the
 * test below pins the shape.
 *
 * `backlogOnly` reshapes the *selection* and nothing else, and only for a captured
 * *select all*: it adds `undescribed` to the filter, which means `expected` has to
 * be recounted for the narrowed filter or the guard refuses every time — so the
 * count comes in as an argument rather than being read here. A ticked list of ids
 * has nothing to narrow; those files were chosen one at a time.
 */
export function describeBody(
  ticked: Ticked,
  opts: {
    /** The narrowed selection to use instead, when a captured *select all* is
     * being run over the backlog. Built by the caller because it needs a count. */
    backlog?: Record<string, unknown>;
    dryRun?: boolean;
    continueFrom?: string | null;
  } = {},
): Record<string, unknown> {
  return {
    selection: opts.backlog ?? selectionBody(ticked),
    ...(opts.dryRun === undefined ? {} : { dryRun: opts.dryRun }),
    ...(opts.continueFrom === undefined || opts.continueFrom === null
      ? {}
      : { continueFrom: opts.continueFrom }),
  };
}

/**
 * The narrowed selection a *describe the backlog* run walks: the captured filter
 * plus `undescribed`, counted afresh.
 *
 * `exclude` is kept rather than dropped: a file somebody ticked off must stay
 * untouched. It may not be in the narrowed set at all, which makes the job's
 * ceiling an under-count and stops the walk early — the safe direction, and the
 * only one available without materialising ids.
 */
export function backlogSelection(
  ticked: Extract<Ticked, { all: true }>,
  expected: number,
): Record<string, unknown> {
  return {
    all: true,
    filter: { ...ticked.filter, undescribed: true } satisfies AssetFilter,
    expected,
    ...(ticked.exclude.size === 0 ? {} : { exclude: [...ticked.exclude] }),
  };
}

/* ------------------------------------------------------------------ access --- */

/**
 * Visitor access to files (`../../../../docs/specs/platform/asset-access.md`), the
 * half of it the admin can decide without a server: what a value is called, whether a
 * row is gated, what "Inherit" means in this folder, and what a move will change.
 *
 * **Every function takes the manifest's `assetAccess` and answers nothing without it.**
 * A deployment whose brand has no `allowsAsset` has no such key, and then no row is
 * gated, no label exists and no control is offered, which is how that deployment keeps
 * drawing exactly what it drew before this feature.
 */
export type AssetAccessConfig = ManifestAssetAccess;

/**
 * Gated is "a value, and not the one that means ungated". Strict equality, the
 * comparison the server makes (`isUngated`): `0` and `""` are values like any other,
 * and `null` is the one effective value that means public.
 */
export function isGatedValue(
  value: Json | null | undefined,
  config: AssetAccessConfig | undefined,
): boolean {
  if (!config || value === null || value === undefined) return false;
  return value !== config.public;
}

/** A library row is gated by its **effective** value, never its own. */
export function rowGated(
  row: Pick<AssetRow, "effectiveAccess">,
  config: AssetAccessConfig | undefined,
): boolean {
  return isGatedValue(row.effectiveAccess, config);
}

/**
 * The name a lock carries, or null when the file is not gated. The one test every
 * surface that draws a lock asks, so a tile, a row and the panel cannot disagree.
 */
export function lockLabel(
  row: Pick<AssetRow, "effectiveAccess">,
  config: AssetAccessConfig | undefined,
): string | null {
  if (!config || !rowGated(row, config)) return null;
  return accessLabel(row.effectiveAccess, config);
}

/** What the public value is called: the gate field's own label for it, else "Public". */
export function publicLabel(config: AssetAccessConfig): string {
  return config.options?.find((o) => o.value === config.public)?.label ?? "Public";
}

/**
 * A value's name. A `select`'s label where there is one, "Public" for the ungated value
 * and for no value at all, and the value itself for anything else (a number or free
 * text has no other name).
 */
export function accessLabel(value: Json | null | undefined, config: AssetAccessConfig): string {
  if (value === null || value === undefined) return publicLabel(config);
  const option = config.options?.find((o) => o.value === value);
  if (option) return option.label;
  if (value === config.public) return publicLabel(config);
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** What the access control offers: a fixed list, or a value to type. */
export type AccessChoices =
  { kind: "options"; options: { value: Json; label: string }[] } | { kind: "text" | "number" };

/**
 * The control's vocabulary, from the same field the page gate uses. A `select` lists its
 * options (the server has already narrowed them to what every declaring page type
 * shares), a boolean has its two values, and a number or free text is typed.
 */
export function accessChoices(config: AssetAccessConfig): AccessChoices {
  if (config.options) {
    return {
      kind: "options",
      options: config.options.map((o) => ({ value: o.value, label: o.label })),
    };
  }
  if (typeof config.public === "boolean") {
    const other = !config.public;
    return {
      kind: "options",
      options: [
        { value: config.public, label: publicLabel(config) },
        { value: other, label: `Gated (${config.field}: ${String(other)})` },
      ],
    };
  }
  return { kind: typeof config.public === "number" ? "number" : "text" };
}

/** A typed value for a number or free-text gate, or why it cannot be one. */
export function parseAccessInput(
  config: AssetAccessConfig,
  raw: string,
): { ok: true; value: Json } | { ok: false; error: string } {
  const text = raw.trim();
  if (text === "") return { ok: false, error: "Enter a value first" };
  if (typeof config.public === "number") {
    const value = Number(text);
    return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: "Enter a number" };
  }
  if (text.length > 200) return { ok: false, error: "Use 200 characters or fewer" };
  return { ok: true, value: text };
}

/** The folders by id, for walking a chain. */
function byId(folders: readonly AssetFolder[]): Map<string, AssetFolder> {
  return new Map(folders.map((f) => [f.id, f]));
}

/**
 * The folder whose own value an inheriting file or folder is actually taking: the
 * nearest one at or above `start` that has an own value. Null when nothing above sets
 * one, which is public. A depth guard rather than trust, because a parent loop in bad
 * data must not hang the panel.
 */
export function accessSource(
  folders: readonly AssetFolder[],
  start: string | null | undefined,
): AssetFolder | null {
  const index = byId(folders);
  let at = start ? index.get(start) : undefined;
  for (let hops = 0; at && hops < 64; hops += 1) {
    if (at.access !== null && at.access !== undefined) return at;
    at = at.parentId ? index.get(at.parentId) : undefined;
  }
  return null;
}

/** "Inherit (Members, from Member downloads)", or "Inherit (Public)" with no source. */
export function inheritLabel(
  effective: Json | null | undefined,
  source: Pick<AssetFolder, "name"> | null,
  config: AssetAccessConfig,
): string {
  const value = accessLabel(effective, config);
  return source ? `Inherit (${value}, from ${source.name})` : `Inherit (${value})`;
}

/** The null option's label for a **file**: its folder's effective value and where it comes from. */
export function assetInheritLabel(
  row: Pick<AssetRow, "folderId">,
  folders: readonly AssetFolder[],
  config: AssetAccessConfig,
): string {
  const folder = row.folderId ? folders.find((f) => f.id === row.folderId) : undefined;
  return inheritLabel(folder?.effectiveAccess, accessSource(folders, row.folderId), config);
}

/** The null option's label for a **folder**: its parent's effective value and source. */
export function folderInheritLabel(
  folder: Pick<AssetFolder, "parentId">,
  folders: readonly AssetFolder[],
  config: AssetAccessConfig,
): string {
  const parent = folder.parentId ? folders.find((f) => f.id === folder.parentId) : undefined;
  return inheritLabel(parent?.effectiveAccess, accessSource(folders, folder.parentId), config);
}

/**
 * The summary line under a file's control: what it is, and why. "Members only, set on
 * this file", "Members, inherited from Member downloads", or "Public".
 */
export function accessSummary(
  row: Pick<AssetRow, "access" | "effectiveAccess" | "folderId">,
  folders: readonly AssetFolder[],
  config: AssetAccessConfig,
): string {
  const label = accessLabel(row.effectiveAccess, config);
  if (row.access !== null && row.access !== undefined) return `${label}, set on this file`;
  const source = accessSource(folders, row.folderId);
  return source ? `${label}, inherited from ${source.name}` : label;
}

/**
 * The folder id an upload should be filed in: the folder the editor has open
 * (`decision 4`), or none for All files, Unfiled, or a path no longer in the list.
 */
export function folderIdForPath(
  folders: readonly AssetFolder[],
  path: string | undefined,
): string | undefined {
  if (path === undefined) return undefined;
  return folders.find((f) => f.path === path)?.id;
}

/* -------------------------------------------------------------------- moves --- */

export interface MoveImpact {
  /** Selected files that are gated now and public after the move. */
  toPublic: number;
  /** Selected files that are public now and gated after the move. */
  toGated: number;
  /**
   * Whether every selected file was in hand. A captured *select all matching* can name
   * rows this page does not hold, and their access is not known here; the count is then
   * of the files shown, and the sentence says so.
   */
  complete: boolean;
}

/**
 * How many selected files change between gated and public if they are filed in a folder
 * whose effective value is `destination` (null for Unfiled). A file with an own value
 * keeps it wherever it goes; one without takes the destination's (decision 4). Counted
 * from the rows on screen, so a deployment that does not gate files, whose rows carry no
 * access, counts nothing.
 */
export function moveImpact(
  rows: readonly AssetRow[],
  ticked: Ticked,
  destination: Json | null | undefined,
  config: AssetAccessConfig | undefined,
): MoveImpact {
  const none: MoveImpact = { toPublic: 0, toGated: 0, complete: true };
  if (!config) return none;
  let toPublic = 0;
  let toGated = 0;
  let shown = 0;
  for (const row of rows) {
    if (!isTicked(ticked, row.id)) continue;
    shown += 1;
    const before = rowGated(row, config);
    const own = row.access;
    const after = isGatedValue(own !== null && own !== undefined ? own : destination, config);
    if (before && !after) toPublic += 1;
    else if (!before && after) toGated += 1;
  }
  return { toPublic, toGated, complete: shown >= tickCount(ticked) };
}

/** The sentence a move confirmation adds, or null when no file changes. */
export function moveImpactText(impact: MoveImpact): string | null {
  const files = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
  const parts: string[] = [];
  if (impact.toPublic > 0) parts.push(`${files(impact.toPublic)} will change from gated to public`);
  if (impact.toGated > 0) parts.push(`${files(impact.toGated)} will change from public to gated`);
  if (parts.length === 0) return null;
  const body = `${parts.join(", and ")}.`;
  return impact.complete
    ? body
    : `Of the files shown here, ${body} Files not shown on this page are not counted.`;
}

/* ------------------------------------------------------------------ decoding --- */

/** The pending-purge answer, `{ pending, oldest }`; anything unreadable is "nothing owed". */
export interface PurgeState {
  pending: number;
  oldest: number | null;
}

export function decodePurges(body: unknown): PurgeState {
  const raw = (body ?? {}) as { pending?: unknown; oldest?: unknown };
  const pending =
    typeof raw.pending === "number" && Number.isFinite(raw.pending) && raw.pending > 0
      ? Math.floor(raw.pending)
      : 0;
  const oldest = typeof raw.oldest === "number" && Number.isFinite(raw.oldest) ? raw.oldest : null;
  return { pending, oldest: pending === 0 ? null : oldest };
}

/** The notice a non-zero queue shows, or null when nothing is owed. */
export function purgeNotice(state: PurgeState): string | null {
  if (state.pending <= 0) return null;
  const n = state.pending.toLocaleString("en-US");
  return state.pending === 1
    ? `${n} file may still be served from the edge cache; Folio is retrying.`
    : `${n} files may still be served from the edge cache; Folio is retrying.`;
}

/**
 * `GET {base}/api/assets/access`'s answer: `{ [key]: value }` for gated keys only. A
 * body that is not an object, and a null or missing value, decode to nothing, so a
 * malformed answer draws no lock rather than a wrong one.
 */
export function decodeAccessMap(body: unknown): Record<string, Json> {
  const out: Record<string, Json> = {};
  if (typeof body !== "object" || body === null || Array.isArray(body)) return out;
  for (const [key, value] of Object.entries(body)) {
    if (value !== null && value !== undefined) out[key] = value as Json;
  }
  return out;
}

/** The most keys one `GET {base}/api/assets/access` takes (`routes/assets.ts`). */
export const MAX_ACCESS_KEYS = 500;

/** The query for the inspector's lookup: every key, repeated, deduplicated and capped. */
export function accessKeysQuery(keys: readonly string[]): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of [...new Set(keys)].slice(0, MAX_ACCESS_KEYS)) params.append("key", key);
  return params;
}

/* ---------------------------------------------------------------- inspector --- */

/**
 * Whether the document being edited is a **public page** for decision 14's warning: its
 * root does not declare the gate field, or declares it and holds the public value. A
 * root that declares the field and holds nothing is gated (a missing value fails closed,
 * spec 31), so it is not public and draws no warning.
 */
export function isPublicPage(
  doc: Doc | null,
  schema: SchemaIndex,
  config: AssetAccessConfig | undefined,
): boolean {
  if (!doc || !config) return false;
  const root = doc.bloks[doc.root];
  if (!root) return false;
  if (!schema[root.type]?.fields[config.field]) return true;
  return root.data[config.field] === config.public;
}

/**
 * What the inspector hands an asset field so its cards can draw a lock: the gated keys of
 * the open document, the manifest's vocabulary, and whether the page is public.
 */
export interface AssetLocks {
  gated: Readonly<Record<string, Json>>;
  config: AssetAccessConfig;
  publicPage: boolean;
}

/**
 * What an asset card shows for one file: a lock when the file is gated, and the warning
 * only for an embedded **image** on a public page. A link or a non-image in an asset
 * field is a download offer, which is the legitimate case (decision 14).
 */
export function assetLock(
  asset: AssetValue,
  gated: Readonly<Record<string, Json>>,
  config: AssetAccessConfig,
  publicPage: boolean,
): { label: string; warning: string | null } | null {
  const value = asset.key ? gated[asset.key] : undefined;
  if (value === undefined || !isGatedValue(value, config)) return null;
  const label = accessLabel(value, config);
  return {
    label,
    warning:
      publicPage && isImageAsset(asset) ? `${label}: most visitors will see a broken image` : null,
  };
}
