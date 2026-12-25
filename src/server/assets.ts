/**
 * Uploads, the media library, and serving.
 *
 * Uploads are proxied through the Worker into an R2 binding rather than going
 * straight to R2 with a presigned PUT. That needs no credentials and no
 * S3-compatible endpoint, so it works in `wrangler dev` against the local R2
 * simulator with nothing configured. Presigning can be added later without
 * changing a single stored value.
 *
 * Resizing happens behind Folio's own route, so a stored asset never encodes a
 * resizing strategy — a document written on a `workers.dev` preview renders
 * identically on a zone.
 */
import { NO_STORE } from "../core/cache-tags";
import type { Json } from "../core/doc";
import { type AssetValue, HEIC_CONTENT_TYPE } from "../core/values";
import type { AssetTransform } from "../core/resolve";
import { FolioError } from "./errors";
import { LIKE_ESCAPE, likePattern } from "./like";
import {
  DOWNLOAD_CONTENT_TYPE,
  formatLimit,
  isInlineContentType,
  isStoredContentType,
  isTransformableContentType,
  TRANSFORM_ONLY_CONTENT_TYPES,
} from "./validate";
import { type AssetFilter, type AssetSort, DEFAULT_ASSET_SORT } from "../core/assets";
import { folderSiteOf, subtreeWhere } from "./asset-folders";
import { MAX_TAG_FILTER, setAssetTags } from "./asset-tags";
import { DEFAULT_SITE, SINGLE_SITE_CHAIN } from "../core/sites";
import { clampLimit, type CursorPart, decodeCursor, type Page, paginate } from "../core/pagination";
import type { StoryMeta } from "../core/story";
import { assetReferences, clearInboundRefStatements } from "./content-index";
import { type Direction, type Keyset, keysetWhere, NEWEST_FIRST, orderBy, whereOf } from "./keyset";
import { chainClause, storiesFor } from "./stories";
import {
  type AssetGating,
  assetRecomputeStatements,
  encodeAccess,
  trackTransitions,
} from "./asset-access";
import { bindChunks, type FolioDb } from "./db";
import type { FolioLogger } from "./types";

/** Matches the Images binding's own input ceiling, so failures happen up front. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export interface AssetRow {
  id: string;
  key: string;
  filename: string;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  createdAt: number;
  /** Null is *unfiled*, a real state and the one every existing row starts in
   * (`migrations/0008_asset_organisation.sql`). */
  folderId: string | null;
  /** Human, longer than `alt` and searchable — what the file *is*, as against
   * what a screen reader should say. */
  description: string;
  /** Machine-written alt text. Separate from `alt` so a human edit is never
   * clobbered and a re-run is idempotent — `toAssetValue` reads `alt || altAuto`. */
  altAuto: string;
  /** The same, for `description`. */
  descriptionAuto: string;
  /** Null means never attempted; set with `describeError` non-null means tried
   * and failed. */
  describedAt: number | null;
  describeError: string | null;
}

const COLS = `id, key, filename, content_type as contentType, size, width, height,
              alt, created_at as createdAt, folder_id as folderId,
              description, alt_auto as altAuto, description_auto as descriptionAuto,
              described_at as describedAt, describe_error as describeError`;

/**
 * The three orderings the Assets screen offers, and their natural directions.
 * `core/assets.ts`'s `AssetSort` carries the argument for each direction — the
 * interesting one is `size` descending, because nobody sorts a media library
 * looking for the smallest file.
 *
 * Only `created` has an index behind it (`assets_created`); the other two are a
 * scan and a sort over a table bounded by what somebody uploaded by hand, which is
 * a deliberate non-decision recorded in `migrations/0002_asset_refs.sql` and pinned
 * as an *absence* by `migrations.test.ts`.
 */
const ORDERS = {
  created: NEWEST_FIRST,
  filename: { columns: ["filename", "id"], direction: "asc" },
  size: { columns: ["size", "id"], direction: "desc" },
} satisfies Record<AssetSort, Keyset>;

/** The sort key of a row, component for component with `ORDERS` — the one
 * correspondence `paginate` cannot check for its caller, which is why the two live
 * next to each other. */
function keyOf(sort: AssetSort, row: AssetRow): [CursorPart, CursorPart] {
  switch (sort) {
    case "created":
      return [row.createdAt, row.id];
    case "filename":
      return [row.filename, row.id];
    case "size":
      return [row.size, row.id];
  }
}

/**
 * **The one `where` builder over `assets`** — `listAssets` and `listAssetsByPage`
 * both call it, which is decision 13 of `media-library.md` and is not a tidiness
 * preference: two builders over one table is how the admin's grid and the count
 * beside it, or the cursor list and the versioned page list, come to mean
 * different things by `folder`.
 *
 * Returns fragments rather than a finished clause because both callers have a
 * keyset or an `offset` to concatenate; feed them straight into `whereOf`.
 *
 * **Every clause binds a bounded number of parameters** — five for `q`, one for
 * `kind`, three for `folder`, at most nine for `tags`, eighteen in total — so no
 * filter here can approach `D1_BIND_CAP` (`db.ts`) however deep the tree, however
 * many assets are in it, or however many tags an editor has invented. The folder
 * clause is a range over the materialised path (`asset-folders.ts`), which is what
 * keeps it that way: the alternative, resolving a folder to a list of descendant
 * ids and binding them, is exactly the caller-sized bind list `db.ts` warns about.
 * `tags` is the one clause whose width a caller chooses, which is why
 * `MAX_TAG_FILTER` is enforced *here* rather than only at the route: a captured
 * *select all* (phase 5's `FilterSelection<AssetFilter>`) reaches this composer
 * from a request body that never passed through the query-string parser.
 *
 * **`q` is five columns** and stays a substring scan (decision 12), so a
 * machine-written description is reachable by the one control an editor uses
 * first. The stated trigger for reversing that: the library passing ~50,000 rows,
 * or a settled `q` exceeding ~200ms at p50 against a real deployment.
 *
 * **`undescribed` is the enrichment backlog, and its clause belongs *here***
 * rather than at the run's call site (decision 13). It is served by
 * `assets_undescribed`, the partial index over `described_at` the migration
 * declares `where described_at is null`, so the backlog walk reads the backlog
 * rather than the table. Two things have to move together for it to mean
 * anything: this clause, and `CAPTURED_ASSET_FILTER`'s key in `validate.ts`. A
 * captured *select all* whose `undescribed` the validator strips composes as an
 * unfiltered run, which is the whole library described again at the host's
 * expense — the failure is silent, and it is silent in the expensive direction.
 *
 * **`failed` is the same shape, one column over.** `describe_error is not null`
 * has no partial index — a recorded failure is expected to be the rarer half of
 * the backlog, not the whole table — but it needs the same two-halves move as
 * `undescribed`: this clause and `CAPTURED_ASSET_FILTER`'s key, or a captured
 * *retry the failures* run silently becomes a run over everything again.
 */
export function assetFilterSql(
  filter: AssetFilter,
  /**
   * The scopes the rows are read in, **passed down to the two subqueries that would
   * otherwise scan** — the folder range and the tag join — so `asset_folders_path` and
   * `asset_tags_slug` (both `site_id` first since `0011`) are seeks. It adds no clause of
   * its own on `assets`: that is `scopedAssetFilter`'s, and a captured *select all*
   * arrives here with no scope at all. Absent, the subqueries are unscoped, exactly the
   * statements the pure tests pin.
   */
  scope?: readonly string[] | null,
  /**
   * `gate.public`, for the `gated` clause only: a file is gated when its effective value
   * is set and is not the public one. Absent means the deployment does not gate files,
   * and `gated` is then refused rather than silently ignored.
   */
  accessPublic?: string | number | boolean,
): { clauses: string[]; binds: unknown[] } {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  const within = scope ? chainClause(scope) : null;

  if (filter.q) {
    clauses.push(
      `(filename like ? ${LIKE_ESCAPE} or alt like ? ${LIKE_ESCAPE} or alt_auto like ? ${LIKE_ESCAPE}
        or description like ? ${LIKE_ESCAPE} or description_auto like ? ${LIKE_ESCAPE})`,
    );
    const like = likePattern(filter.q);
    binds.push(like, like, like, like, like);
  }
  if (filter.kind) {
    clauses.push(`content_type like ? ${LIKE_ESCAPE}`);
    binds.push(likePattern(filter.kind, { leading: false }));
  }
  if (filter.folder) {
    // A folder filter includes the folder's descendants (checkpoint 10), which
    // the materialised path makes a range rather than a join to a recursion.
    // `like` here would sweep in every sibling whose name starts with this one's.
    const range = subtreeWhere("path", filter.folder);
    clauses.push(
      `folder_id in (select id from asset_folders where ${within ? `${within.sql} and ` : ""}${range.sql})`,
    );
    binds.push(...(within?.binds ?? []), ...range.binds);
  }
  if (filter.unfiled) clauses.push("folder_id is null");

  if (filter.tags && filter.tags.length > 0) {
    // **AND, not OR** (decision 4): two chips mean "the assets that carry both".
    // `group by` then `having count(*) = n` is how a join answers that — the
    // subquery keeps only the asset ids that matched *every* slug. `count(*)` is
    // exact rather than `count(distinct …)` because `asset_taggings`'s primary key
    // is `(asset_id, tag_id)` and `asset_tags.slug` is unique, so one slug can
    // contribute at most one row per asset.
    //
    // **The cap of eight is a bind budget, not a product decision.** This clause
    // binds one parameter per slug plus one for the `having`, and `D1_BIND_CAP`
    // (`db.ts`) is 100 for the whole statement — shared with `q`'s five, the
    // folder's three, the keyset's and the `limit`. Deduplicated first so
    // `?tags=a&tags=a` cannot ask for two of one thing and then find nothing,
    // which is what `having count(*) = 2` over one slug would do.
    const slugs = [...new Set(filter.tags)];
    if (slugs.length > MAX_TAG_FILTER) {
      throw new FolioError(
        "bad_request",
        `tags must name ${MAX_TAG_FILTER} tags or fewer in one filter`,
      );
    }
    clauses.push(
      `id in (select g.asset_id from asset_taggings g
                join asset_tags t on t.id = g.tag_id
               where ${within ? `${within.sql.replace("site_id", "t.site_id")} and ` : ""}t.slug in (${slugs.map(() => "?").join(", ")})
               group by g.asset_id having count(*) = ?)`,
    );
    binds.push(...(within?.binds ?? []), ...slugs, slugs.length);
  }
  // `not exists` rather than `id not in (select asset_id from asset_taggings)`:
  // the correlated form probes `asset_taggings`'s primary key per row, while the
  // `not in` form materialises every tagging in the table. Binds nothing either
  // way. This is the retro-organise starting point — "what have I never filed?".
  if (filter.untagged) {
    clauses.push("not exists (select 1 from asset_taggings g where g.asset_id = assets.id)");
  }
  // Never attempted, as against attempted and failed: `described_at` is stamped
  // on the failure path too (`describe.ts`), which is what keeps a permanently
  // failing asset out of this set and therefore out of every sweep after the
  // first. Retrying those is an explicit run, not the default one. Binds
  // nothing.
  if (filter.undescribed) clauses.push("described_at is null");
  // The other half of that same split: attempted *and* failed. `describe_error`
  // is cleared (`describe.ts`'s `stamp`) on a successful re-describe, so an
  // asset a retry fixes leaves this set on its own — nobody has to untick it.
  // Binds nothing.
  if (filter.failed) clauses.push("describe_error is not null");
  // Spec 43. A scan, like every asset filter but folder and tag (`0019` adds no index on
  // `assets`). Refused when the scope does not gate files, so a captured *select all* of
  // "gated" files can never compose as the whole library.
  if (filter.gated) {
    if (accessPublic === undefined) {
      throw new FolioError("unsupported", "This site does not gate files");
    }
    clauses.push("(effective_access is not null and effective_access <> ?)");
    binds.push(encodeAccess(accessPublic));
  }

  return { clauses, binds };
}

/**
 * Which scopes' library rows a read covers (`../../docs/specs/foundation/multi-site.md`
 * decision 3): the **chain** — one scope for "the library", the whole chain for the
 * picker (`?chain=1`) — or `null` for every scope, which only the platform tier's bulk
 * describe asks for, being deployment-wide by design.
 *
 * Defaulted to `['default']` everywhere it is taken, which is every row of a
 * deployment with no `sites`, and bound either way: `assets_created`,
 * `assets_filename` and `assets_size` lead with `site_id` since `0011`, so a list that
 * leaves it out is a scan and a sort.
 */
export type AssetScope = readonly string[] | null;

/**
 * `assetFilterSql` with the scope in front of it. **Kept out of `assetFilterSql`
 * itself** on purpose: that composer is shared with a captured *select all*, which is a
 * JSON body a client wrote, and a scope in it would be one the client chose. The scope
 * comes from the request and is added here, by the reader.
 */
export function scopedAssetFilter(
  filter: AssetFilter,
  scope: AssetScope = SINGLE_SITE_CHAIN,
  accessPublic?: string | number | boolean,
): { clauses: string[]; binds: unknown[] } {
  const composed = assetFilterSql(filter, scope, accessPublic);
  if (scope === null) return composed;
  const within = chainClause(scope);
  return {
    clauses: [within.sql, ...composed.clauses],
    binds: [...within.binds, ...composed.binds],
  };
}

/**
 * `AssetFilter` (`core/assets.ts`) plus the paging controls — the filter half is
 * shared with a captured *select all* and with the query string a route parses,
 * which is why it is one type in `core/` rather than a second list of the same
 * names here.
 */
export interface ListAssetsOptions extends AssetFilter {
  limit?: number;
  cursor?: string;
  /** Adds `total` for the same filter. One extra `count(*)`, only when asked
   * (`../../docs/specs/foundation/pagination.md` decision 5). */
  count?: boolean;
  /** The scopes listed: the chain, or `null` for every scope. See `AssetScope`. */
  chain?: AssetScope;
  /** One of `core/assets.ts`'s `AssetSort` values. Absent is `created`. */
  sort?: AssetSort;
  /** `gate.public`, present when the scope's brand gates files; what `gated` compares against. */
  accessPublic?: string | number | boolean;
  /**
   * Reverses the ordering. Absent means the sort's own natural direction, which is
   * what a column header shows on its first click.
   *
   * Free and correct for the same reason it is on `listDocumentPage`: `keysetWhere`
   * and `orderBy` both read the direction off one `Keyset`, so flipping it flips
   * the resume comparison and the `order by` together and cannot leave them
   * disagreeing about which way the list runs.
   */
  dir?: Direction;
}

/**
 * The media library, paged. Newest first by default over `(created_at, id)`,
 * which is what `assets_created` indexes.
 *
 * Was `listAssets(db, limit = 200)`, capped and clamped to 500 with no cursor and
 * no search, so the 201st asset could not be reached by any route. Then paged, and
 * hard-wired to `NEWEST_FIRST`; the sort axis is the Assets screen's
 * (`docs/ui-architecture.md`: "filename search, type and size filters, sort by
 * date or name or size").
 */
export async function listAssets(
  db: FolioDb,
  opts: ListAssetsOptions = {},
): Promise<Page<AssetRow>> {
  const limit = clampLimit(opts.limit, 50, 200);
  const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;
  const sort = opts.sort ?? DEFAULT_ASSET_SORT;
  const keyset: Keyset = opts.dir ? { ...ORDERS[sort], direction: opts.dir } : ORDERS[sort];
  const resume = keysetWhere(keyset, cursor);

  const filter = scopedAssetFilter(opts, opts.chain, opts.accessPublic);
  const where = whereOf(...filter.clauses, resume.sql);

  const [rows, total] = await Promise.all([
    db
      .prepare(`select ${COLS} from assets ${where} ${orderBy(keyset)} limit ?`)
      .bind(...filter.binds, ...resume.binds, limit + 1)
      .all<AssetRow>(),
    // The count ignores the cursor deliberately: it counts the whole filter, which
    // is what a header means by "of 1,284" and what a bulk guard would compare.
    opts.count
      ? db
          .prepare(`select count(*) as n from assets ${whereOf(...filter.clauses)}`)
          .bind(...filter.binds)
          .first<{ n: number }>()
      : null,
  ]);

  const page = paginate(rows.results, limit, (row) => keyOf(sort, row));
  return total ? { ...page, total: total.n } : page;
}

/**
 * How many library rows match a filter, and nothing else — `countStories`'s twin
 * for the media library, and for the same one reason: **it is the bulk guard**
 * (`../../docs/specs/content-model/media-library.md` decision 6, `bulk-writes.md` decision 3).
 *
 * The same `count(*)` over the same `assetFilterSql` the list route runs, so the
 * number in `Showing n of N` and the number the server re-checks before a bulk
 * write cannot disagree. That is what `pagination.md` decision 5 asks for when it
 * says one count implementation serves the header and the guard, and it is why
 * this is here rather than a second `select count(*)` inside `asset-bulk.ts`:
 * a guard that counts a different set from the one the person read is not a
 * guard.
 *
 * Binds nothing a caller sizes — `assetFilterSql`'s own header carries the
 * arithmetic (eighteen at the widest).
 */
export async function countAssets(
  db: FolioDb,
  filter: AssetFilter = {},
  scope: AssetScope = SINGLE_SITE_CHAIN,
  accessPublic?: string | number | boolean,
): Promise<number> {
  const { clauses, binds } = scopedAssetFilter(filter, scope, accessPublic);
  const row = await db
    .prepare(`select count(*) as n from assets ${whereOf(...clauses)}`)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function assetById(db: FolioDb, id: string): Promise<AssetRow | null> {
  return db.prepare(`select ${COLS} from assets where id = ?`).bind(id).first<AssetRow>();
}

/**
 * The scope that owns an asset (`assets.site_id`), or null for no such asset: what the
 * id-loader fence compares against (`multi-site.md` decision 10). A column of its own
 * rather than a field on `AssetRow`, so no row a client already parses changes shape
 * (`{base}/api/v1/assets` is a contract).
 */
export async function assetSiteOf(db: FolioDb, id: string): Promise<string | null> {
  const row = await db
    .prepare("select site_id as site from assets where id = ?")
    .bind(id)
    .first<{ site: string }>();
  return row?.site ?? null;
}

/**
 * The library rows for a set of ids, deduplicated and in no particular order —
 * `storiesFor`'s twin, and chunked for the identical reason.
 *
 * **The list is caller-sized by definition.** An explicit bulk selection is up to
 * `MAX_SELECTION_IDS` ids off a request body, which is five times `D1_BIND_CAP`
 * (`db.ts`), so a single `id in (…)` would fail on exactly the selections a bulk
 * route exists for. `bindChunks` sizes the statements; a caller cannot forget,
 * because there is no unchunked version to reach for.
 *
 * An id with no row behind it is simply absent, which is what lets `runAssetBulk`
 * tell "already gone" apart from "failed" per action.
 *
 * Empty in, empty out: `in ()` is not valid SQL.
 */
export async function assetsFor(
  db: FolioDb,
  ids: readonly string[],
  /** The scopes an id may be read in; an id owned elsewhere is simply absent. */
  scope: AssetScope = SINGLE_SITE_CHAIN,
): Promise<AssetRow[]> {
  if (ids.length === 0) return [];
  const within = scope === null ? null : chainClause(scope);
  const pages = await Promise.all(
    bindChunks([...new Set(ids)], 1 + (within?.binds.length ?? 0)).map(async (chunk) => {
      const { results } = await db
        .prepare(
          `select ${COLS} from assets
           where id in (${chunk.map(() => "?").join(", ")})${within ? ` and ${within.sql}` : ""}`,
        )
        .bind(...chunk, ...(within?.binds ?? []))
        .all<AssetRow>();
      return results;
    }),
  );
  return pages.flat();
}

/**
 * One batch of the assets a filter matches, walked by `id`, for a bulk write.
 *
 * **By `id` rather than by any of the orderings the screen offers**, exactly as
 * `storiesMatching` walks stories: the set is *changing as it is walked* — a bulk
 * move empties a folder filter, a bulk delete empties everything — and `id` is the
 * one key that is stable, unique and never rewritten by any of the four actions.
 * The keyset is therefore two lines rather than a `Keyset`: `id > ?` and
 * `order by id`.
 *
 * **`exclude` is deliberately not a parameter**, and that is the one place this
 * departs from `storiesMatching`, which binds the excluded ids straight into its
 * `id not in (…)`. A selection's `exclude` is caller-sized — up to 500 ids — so
 * that statement can bind well past `D1_BIND_CAP` on a large tick-off, and no
 * chunking helps: the cap is per *statement*, and splitting one `not in` into
 * three clauses still binds all three. `runAssetBulk` drops excluded rows from the
 * batch it read instead, which costs one `Set.has` per row and cannot overrun
 * anything. See its `filterBatch` for why the cursor still terminates correctly
 * when a batch acts on fewer rows than it read.
 */
export async function assetsMatching(
  db: FolioDb,
  filter: AssetFilter,
  opts: {
    limit: number;
    after?: string | null;
    /** The scopes walked: a captured filter is read against the request's, never a
     * scope of its own. `null` is every scope (the platform tier's describe run). */
    scope?: AssetScope;
    /** `gate.public`, for a captured `gated` filter. */
    accessPublic?: string | number | boolean;
  },
): Promise<AssetRow[]> {
  const { clauses, binds } = scopedAssetFilter(filter, opts.scope, opts.accessPublic);
  const sql = [...clauses];
  if (opts.after) {
    sql.push("id > ?");
    binds.push(opts.after);
  }
  const { results } = await db
    .prepare(`select ${COLS} from assets ${whereOf(...sql)} order by id limit ?`)
    .bind(...binds, opts.limit)
    .all<AssetRow>();
  return results;
}

/* ------------------------------------------------------------------ usage --- */

/**
 * Which published documents use one asset — `docs/ui-architecture.md`
 * dependency 4, for the detail panel's "where it is used" and for a delete
 * confirmation that names what it will break.
 *
 * Deliberately the same shape and the same rules as `stories.ts`'s
 * `documentUsage`, one field narrower:
 *
 *  - **Published usage only, and the dialog says so.** `content_refs` is written
 *    inside the publish batch, so that is all the table holds. Covering drafts
 *    would mean an edge table maintained per keystroke or a scan of every Durable
 *    Object, for a confirmation dialog.
 *  - **It warns and proceeds; it does not gate the delete.** Same call as for a
 *    referenced record (`data-documents.md` decision 4): maintaining referential
 *    integrity across drafts nobody can see costs more than a broken reference,
 *    which already degrades safely — a missing image renders as a missing image,
 *    which is visible and fixable, whereas a delete that refuses leaves an editor
 *    with no way to remove a file at all.
 *  - **No `kind` and no by-kind counts**, which is the one difference. Every asset
 *    edge is one kind (`refs.ts`'s `outboundRefs` says why), so a `kind` column
 *    would be the same word on every row and `links`/`references` would both be
 *    zero. **Rejected: carrying them anyway** so the two usage payloads are
 *    byte-identical — a field that is always the same value is not a shape, it is
 *    noise, and a client that reads `usage.total` reads it the same either way.
 *
 * Keyed by the **R2 key** rather than the asset id, because that is what a
 * document stores and therefore what the edge holds. The route looks the row up
 * first, which it has to do anyway to 404 an unknown id.
 *
 * In `assets.ts` rather than beside `documentUsage`: this is the reader for an
 * asset, and `stories.ts` would otherwise have to import the media library to turn
 * an id into a key. It reaches the other way instead — one import of `storiesFor`,
 * and `stories.ts` learns nothing about assets.
 *
 * The id list is genuinely unbounded here: outbound edges are capped at 400 rows
 * per document, but *inbound* ones are not, and a logo used on every page of a
 * 500-page site is the normal case for an asset rather than the pathological one.
 * `storiesFor` chunks, so that is its problem rather than this one's — it did not
 * always, and the call site used to have to know.
 */
export interface AssetUsage {
  /** Published documents using this asset. Routed first, by path; then unrouted
   * by title — an editor scanning "what breaks" wants the pages before the
   * records. */
  published: StoryMeta[];
  /** Distinct published documents, which is what "Used on N published pages"
   * counts. Equal to `published.length`; named so a caller reading only the count
   * does not have to know that. */
  total: number;
  /** Distinct published documents in scopes **outside the chain** that use it:
   * counted, never named (`multi-site.md`: "uses in readable scopes listed; others
   * counted"). A shared logo is used by sites the caller has no role on. */
  elsewhere: number;
}

export async function assetUsage(
  db: FolioDb,
  key: string,
  /** The scopes whose uses are named. */
  chain: readonly string[] = SINGLE_SITE_CHAIN,
): Promise<AssetUsage> {
  const from = await assetReferences(db, key);
  if (from.length === 0) return { published: [], total: 0, elsewhere: 0 };

  // A row whose source story has since been deleted is dropped rather than
  // reported as an untitled usage. `deleteStoryStatement` clears a deleted story's
  // edges in both directions, so this should not happen on a live site — but an
  // import that wrote edges directly would otherwise put a usage with no title and
  // no URL in front of somebody about to delete a file.
  // Read wherever they live (`null`), then split: the fence is on what is *named*, and
  // the sources are primary-key seeks either way.
  const sources = await storiesFor(db, from, [], null);
  const published = sources.filter((story) => chain.includes(story.site ?? DEFAULT_SITE));
  published.sort(
    (a, b) =>
      (a.path === null ? 1 : 0) - (b.path === null ? 1 : 0) ||
      (a.path ?? a.title).localeCompare(b.path ?? b.title),
  );
  return { published, total: published.length, elsewhere: sources.length - published.length };
}

/**
 * The field value for a library row. Copies `alt` in as a starting point; from
 * then on the two are independent, because alt text depends on what the image is
 * being used to say.
 *
 * **That independence is what makes an enrichment run structurally safe**
 * (`../../docs/specs/content-model/media-library.md` decision 9). The stored
 * `alt` is only ever a *default*, read here at pick time and never again, so a
 * describe run over three thousand images changes not one byte of any published
 * document, any draft, or any rendered page — there is nothing to purge and
 * nothing to republish.
 *
 * **`alt || altAuto`, in that order, and the order is the whole rule.** `alt` is
 * the column an editor types into and `altAuto` is the column a model writes
 * (`describe.ts`), so a human value always wins and a machine one fills the gap.
 * An editor clearing their alt text back to empty therefore makes the machine
 * text effective again, which is the right answer: clearing means "I have
 * nothing better", not "announce nothing".
 */
export function toAssetValue(row: AssetRow): AssetValue {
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

/**
 * Reads a request body under a hard byte cap, without ever buffering past it.
 *
 * `contentLengthHeader` (validate.ts) rejects a declared length over the cap
 * before a byte is read, but a declared length is only ever a claim: absent
 * entirely, or understated, it would otherwise let `uploadAsset`'s own
 * post-buffer check catch an oversized file only *after* the whole body sat in
 * memory. Reading incrementally and cancelling the moment the running total
 * passes `max` is what makes the cap real regardless of what the client
 * declared.
 */
export async function readCappedBody(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<ArrayBuffer> {
  if (!body) return new ArrayBuffer(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        throw new FolioError("too_large", `File is larger than ${formatLimit(max)}`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

export async function uploadAsset(
  db: FolioDb,
  bucket: R2Bucket,
  input: {
    bytes: ArrayBuffer;
    filename: string;
    /** The scope that owns the file (`multi-site.md` decision 3): the request's.
     * Default `default`, the one scope of a deployment with no `sites`. */
    site?: string;
    /**
     * The folder the file is filed in, **in the one insert** (`asset-access.md` decision 4):
     * a file uploaded while browsing a gated folder is gated from its first byte served.
     * An unknown folder, or one in another scope, is a `bad_request`.
     */
    folderId?: string | null;
    /** An own access value, already validated against the brand's gate field. Absent inherits. */
    access?: Json;
  },
): Promise<AssetRow> {
  if (input.bytes.byteLength === 0) throw new Error("Empty upload");
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`File is larger than ${Math.floor(MAX_UPLOAD_BYTES / 1024 / 1024)}MB`);
  }

  const site = input.site ?? DEFAULT_SITE;
  const folderId = input.folderId ?? null;
  if (folderId !== null && (await folderSiteOf(db, folderId)) !== site) {
    throw new FolioError("bad_request", "Unknown folder");
  }

  const id = `ast_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const filename = safeFilename(input.filename);
  // The filename rides along in the key so a download keeps its name and the URL
  // stays legible. The id prefix makes collisions impossible.
  const key = `${id}-${filename}`;
  const view = new Uint8Array(input.bytes);
  // The client's Content-Type header is a hint only, never trusted: what gets
  // stored — and later served back on this origin — is whatever the bytes
  // themselves say they are. A lying header is overridden; bytes matching no
  // known signature fall back to the download type, same as an explicit
  // mismatch would.
  const sniffed = sniffContentType(view);
  const contentType = sniffed && isStoredContentType(sniffed) ? sniffed : DOWNLOAD_CONTENT_TYPE;
  const dims = imageSize(view);

  // R2 first: the alternative (row first) can leave a library entry pointing at
  // an object that never made it into the bucket, which is the worse failure —
  // a broken image nobody can explain. Putting the object first only risks the
  // narrow window below, where the insert fails and an orphaned object is left
  // behind; that window is closed immediately by the compensating delete.
  await bucket.put(key, input.bytes, {
    httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" },
  });

  const row: AssetRow = {
    id,
    key,
    filename,
    contentType,
    size: input.bytes.byteLength,
    width: dims?.width ?? null,
    height: dims?.height ?? null,
    alt: "",
    createdAt: Date.now(),
    // Every new upload starts unfiled (unless a folder was named), untagged and
    // undescribed — the defaults the insert below leaves unspecified columns to
    // (`migrations/0008_asset_organisation.sql`).
    folderId,
    description: "",
    altAuto: "",
    descriptionAuto: "",
    describedAt: null,
    describeError: null,
  };

  try {
    // Today's insert, verbatim, when the upload names neither a folder nor an access value:
    // a deployment that does not gate files issues exactly the statement it always did.
    if (folderId === null && input.access === undefined) {
      await db
        .prepare(
          `insert into assets (id, key, filename, content_type, size, width, height, alt, created_at,
                               site_id)
           values (?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
        )
        .bind(
          row.id,
          row.key,
          row.filename,
          row.contentType,
          row.size,
          row.width,
          row.height,
          row.createdAt,
          site,
        )
        .run();
    } else {
      // `effective_access` in the same insert, derived from own values only
      // (`asset-access.md` decisions 3 and 4): the file is never served ungated.
      const own = input.access === undefined ? null : encodeAccess(input.access);
      await db
        .prepare(
          `insert into assets (id, key, filename, content_type, size, width, height, alt, created_at,
                               site_id, folder_id, access, effective_access)
           values (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?,
                   coalesce(?, (select effective_access from asset_folders where id = ? and site_id = ?)))`,
        )
        .bind(
          row.id,
          row.key,
          row.filename,
          row.contentType,
          row.size,
          row.width,
          row.height,
          row.createdAt,
          site,
          folderId,
          own,
          own,
          folderId,
          site,
        )
        .run();
    }
  } catch (e) {
    // Compensate: the object must not outlive the row that was supposed to
    // describe it. The compensating delete gets its own try/catch so a
    // failure in it can never displace `e` — the D1 failure is the one the
    // caller needs to see and debug; a failed cleanup is a secondary, orphaned
    // object, not the reportable error.
    try {
      await bucket.delete(key);
    } catch {
      // Best-effort: nothing else to do with a cleanup failure here.
    }
    throw e;
  }

  return row;
}

/**
 * What a `PATCH {base}/api/assets/:id` may change — `validate.ts`'s
 * `AssetPatchBody` in TypeScript. Every field is optional and **absent means
 * "leave it alone"**, which is why each is checked with `!== undefined` and never
 * for truthiness: `''` clears the alt text and `null` unfiles the asset, and both
 * are things an editor asks for.
 */
export interface AssetPatch {
  alt?: string;
  /** Human, longer than `alt`, and searchable through `q` (decision 12). */
  description?: string;
  /** `null` files the asset back into *Unfiled*. */
  folderId?: string | null;
  /** The **whole** set of tag ids, replacing whatever is there. */
  tags?: readonly string[];
  /**
   * The file's own access value, already validated against the brand's gate field
   * (`asset-access.md` decision 11); `null` inherits from the folder. Absent leaves it alone.
   */
  access?: Json | null;
}

/**
 * The three columns an editor can type into, plus the tag set.
 *
 * The `set` list is built rather than written out because absent and empty are
 * different things here — `{ alt: '' }` clears alt text, `{}` must not — and a
 * fixed statement with `coalesce(?, alt)` cannot express the difference at all.
 *
 * **`folderId` is checked against a real folder**, and refused as a
 * `bad_request` otherwise. `assets.folder_id` is deliberately not a foreign key
 * (`0008_asset_organisation.sql`: `deleteFolder` nulls it rather than cascading),
 * so an id nothing is behind would file the asset somewhere no folder filter
 * reaches *and* out of `unfiled` — visible only as a file that has vanished from
 * every list. `null` skips the check, because unfiling is always legal.
 *
 * The tag set goes through `setAssetTags`, which owns the replace semantics and
 * the chunking. Returns the row **after** the write, so the caller answers with
 * what is stored rather than with what it sent.
 */
export async function updateAsset(
  db: FolioDb,
  id: string,
  patch: AssetPatch,
  /** The scope the asset must be in: another scope's is absent (null), and a folder or
   * tag from another scope is an unknown one — filing and tagging across scopes are
   * refused (`multi-site.md`'s table). */
  site: string = DEFAULT_SITE,
  /** Present when the scope's brand gates files: queues the purge and records transitions. */
  gating?: AssetGating | null,
): Promise<AssetRow | null> {
  const row = await assetById(db, id);
  if (!row || (await assetSiteOf(db, id)) !== site) return null;

  if (patch.folderId) {
    if ((await folderSiteOf(db, patch.folderId)) !== site) {
      throw new FolioError("bad_request", "Unknown folder");
    }
  }

  const sets: string[] = [];
  const binds: unknown[] = [];
  if (patch.alt !== undefined) {
    sets.push("alt = ?");
    binds.push(patch.alt);
  }
  if (patch.description !== undefined) {
    sets.push("description = ?");
    binds.push(patch.description);
  }
  if (patch.folderId !== undefined) {
    sets.push("folder_id = ?");
    binds.push(patch.folderId);
  }

  if (patch.access !== undefined) {
    sets.push("access = ?");
    binds.push(patch.access === null ? null : encodeAccess(patch.access));
  }

  if (sets.length > 0) {
    const update = db
      .prepare(`update assets set ${sets.join(", ")} where id = ? and site_id = ?`)
      .bind(...binds, id, site);
    if (patch.folderId === undefined && patch.access === undefined) {
      await update.run();
    } else {
      // A new folder or a new own value changes what the route reads. The recompute is a
      // statement of its own, **after** the one that sets `folder_id`, reading the live
      // column rather than a folder id read before the batch (`asset-access.md` decision 3).
      await trackTransitions(
        db,
        gating,
        { where: "id = ? and site_id = ?", binds: [id, site] },
        () =>
          db.batch([
            update,
            ...assetRecomputeStatements(
              db,
              id,
              site,
              gating ? { public: gating.domain.public, now: Date.now() } : null,
            ),
          ]),
      );
    }
  }
  if (patch.tags !== undefined) await setAssetTags(db, id, patch.tags, site);

  return sets.length > 0 ? assetById(db, id) : row;
}

/**
 * Removes the library row, its inbound `content_refs` edges, and the object.
 *
 * **The documents are deliberately left alone.** Rewriting other stories' drafts
 * from here would bypass the mutation log, and a missing image is easier to spot
 * and fix than a silent edit nobody saw. `assetUsage` is what warns first, and the
 * confirmation names the pages — the same "warn and proceed" the delete of a
 * referenced record does.
 *
 * **The edges are not.** `content_refs` rows naming this key are the fact "page A
 * uses this asset", and nothing reads that fact once the asset is gone: every
 * reader of `to_id` is asked about a thing somebody is looking at. Left behind,
 * such a row is only rewritten when A is next published, so a site that never
 * republishes accumulates edges to keys with nothing behind them — exactly the
 * reasoning `clearInboundRefStatements` was written for a deleted *story*, which is
 * why this calls it unchanged rather than writing a second delete
 * (`migrations/0002_asset_refs.sql`).
 */
export async function deleteAsset(
  db: FolioDb,
  bucket: R2Bucket,
  id: string,
  /** The scope the asset must be in: another scope's is absent (false). */
  site: string = DEFAULT_SITE,
): Promise<boolean> {
  const row = await assetById(db, id);
  if (!row || (await assetSiteOf(db, id)) !== site) return false;
  // D1 before R2: if the row survives (the delete throws), the asset is still
  // listed and still resolves, so a retry is exactly a retry. Deleting the
  // object first and then failing the D1 delete would leave a row that points
  // at nothing, silently breaking whatever still references it.
  //
  // Batched, so the library row and its edges go together: a surviving edge to a
  // key with no row is a usage count for an asset that no longer exists.
  await db.batch([
    db.prepare("delete from assets where id = ? and site_id = ?").bind(id, site),
    ...clearInboundRefStatements(db, [row.key]),
    // `asset_purges` is deliberately **not** touched: the owed purge names an edge copy
    // by tag (`asset:<id>`), which outlives the row and the object, so a file gated and
    // then deleted still has its public copy to purge. The drain retires the row.
  ]);
  try {
    await bucket.delete(row.key);
  } catch {
    // The row is already committed gone by this point, so there is no longer
    // a "retry" that can reach this object: a second call 404s (assetById
    // finds nothing). Swallow rather than throw — the delete already
    // succeeded from the caller's perspective, and reporting a 500 on an
    // operation that in fact committed is worse than the alternative, an
    // orphaned R2 object with nothing left pointing at it.
  }
  return true;
}

/* -------------------------------------------------------------- serving --- */

/**
 * Bounds on `w`/`h`. The transform query is public and uncapped otherwise:
 * every distinct `w`/`h`/`q` mints its own Images transformation and its own
 * immutable cache entry, so an unclamped number is an unbounded number of
 * billable variants behind one URL. `MIN` rules out a variant too small to be
 * worth its own Images invocation; both ends snap rather than refuse, so a
 * page whose markup asks for something out of range still renders.
 */
export const MIN_TRANSFORM_DIMENSION = 16;
export const MAX_TRANSFORM_DIMENSION = 2400;

/** Bounds on `q`. Below 30 is not a usable image; above 90 is not a visibly
 * better one, just another billable variant nobody asked for. */
export const MIN_TRANSFORM_QUALITY = 30;
export const MAX_TRANSFORM_QUALITY = 90;

/**
 * A query param clamped into `[min, max]`. `null` (the param was never given)
 * stays `undefined` — the caller must not default an absent transform into a
 * requested one — but any parseable number, including one out of range, zero,
 * negative or fractional, snaps into range rather than being dropped. Only a
 * value `Number()` cannot make sense of at all is treated as absent.
 */
function clampedParam(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : undefined;
}

/** Clamps a focal-point coordinate into `[0, 1]` — the normalised range the
 * Images binding's `gravity` expects. Same snap-don't-reject rule as `w`/`h`/`q`:
 * an out-of-range `fp` (or one a page's own markup never validated) still
 * produces a servable crop instead of throwing the transform into its catch,
 * which would otherwise serve the full-size original at full R2 egress cost,
 * repeatably, since a thrown transform is never written to the Cache API. */
function clampFocal(n: number): number {
  return Math.min(Math.max(n, 0), 1);
}

export function parseTransform(
  params: URLSearchParams,
): AssetTransform & { focal?: { x: number; y: number } } {
  const fit = params.get("fit");
  const format = params.get("f");
  const [fx, fy] = (params.get("fp") ?? "").split(",").map(Number);

  return {
    width: clampedParam(params.get("w"), MIN_TRANSFORM_DIMENSION, MAX_TRANSFORM_DIMENSION),
    height: clampedParam(params.get("h"), MIN_TRANSFORM_DIMENSION, MAX_TRANSFORM_DIMENSION),
    quality: clampedParam(params.get("q"), MIN_TRANSFORM_QUALITY, MAX_TRANSFORM_QUALITY),
    ...(fit === "cover" || fit === "contain" || fit === "scale-down" ? { fit } : {}),
    ...(format === "webp" || format === "avif" || format === "jpeg" || format === "png"
      ? { format }
      : {}),
    ...(Number.isFinite(fx) && Number.isFinite(fy)
      ? { focal: { x: clampFocal(fx!), y: clampFocal(fy!) } }
      : {}),
  };
}

const IMMUTABLE = "public, max-age=31536000, immutable";
/**
 * Cache-control for a response that is *not* the variant a transform query
 * asked for — no Images binding or a non-GET request.
 * `immutable` on one of these pins the wrong bytes (wrong content-type, wrong
 * dimensions) in every downstream cache for a year with revalidation
 * suppressed; a short, revalidatable max-age lets the next request try again
 * instead of being stuck.
 */
const DEGRADED = "public, max-age=60";

/** Cloudflare Images' limit on a source's area (width x height), in pixels. */
const IMAGES_MAX_AREA = 100_000_000;
/**
 * How much of an object is read to learn its dimensions. A JPEG's frame header comes
 * after every APP segment before it (EXIF, ICC and XMP can run to tens of kilobytes);
 * the other formats put theirs in the first few hundred bytes.
 */
const SIZE_HEADER_BYTES = 64 * 1024;

/** Images reports a source over its area limit as `IMAGES_TRANSFORM_ERROR 9413`. */
const isSourceTooLarge = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === 9413 ||
  /\b9413\b/.test(err instanceof Error ? err.message : String(err));

/**
 * `sandbox` forbids scripts, forms, and origin-privileged execution outright,
 * so even a signature that slips past `sniffContentType` (or an object put into
 * the bucket by something other than `uploadAsset`) cannot run as this origin —
 * a second layer behind `nosniff`, not a replacement for it.
 */
export const CSP = "default-src 'none'; sandbox";

/**
 * Headers common to every response this route returns. `nosniff` and the CSP
 * apply regardless of branch: the content type is derived from a value a
 * client supplied at upload, on a route published pages link to from the
 * site's own origin, so the browser must never be allowed to improve on it,
 * and a mis-sniffed upload must still not be able to run. `content-disposition`
 * is explicit in both directions rather than left to the browser's default:
 * `inline` for the types this route renders, `attachment` for everything else.
 *
 * SVG renders inline, and the CSP above is the entire reason it may: a
 * `sandbox` without `allow-scripts` is what stops an inline SVG on this origin
 * being a script-execution vector. Weakening `CSP` therefore has to be read as
 * a change to what `SANDBOXED_CONTENT_TYPES` is allowed to contain, not as a
 * header tweak.
 */
function serveHeaders(cacheControl: string, contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": cacheControl,
    "x-content-type-options": "nosniff",
    "content-security-policy": CSP,
    "content-disposition": isInlineContentType(contentType) ? "inline" : "attachment",
  };
}

/**
 * The Cache API key for a transform response: origin, path, and the *clamped*
 * query — never the raw incoming request. `parseTransform` snaps every numeric
 * param into range, but that only bounds the set of distinct outputs; keying
 * the cache on the raw URL leaves every distinct raw query string (`w=99999`,
 * `w=3000`, `w=100&cachebust=1`, `w=+100`, all clamping to the same width) as
 * its own billable Images invocation and its own cache entry, which is exactly
 * the unbounded-cost hole the clamp was supposed to close. Building the key
 * from the transform Folio actually computed collapses all of those onto one
 * entry, and always as a fresh GET request — the only method the Cache API can
 * write a response against — regardless of the method the client used.
 */
function canonicalTransformRequest(
  url: string,
  transform: AssetTransform & { focal?: { x: number; y: number } },
  mode: ServeMode = "public",
): Request {
  const { origin, pathname } = new URL(url);
  const params = new URLSearchParams();
  if (transform.width) params.set("w", String(transform.width));
  if (transform.height) params.set("h", String(transform.height));
  if (transform.quality) params.set("q", String(transform.quality));
  if (transform.fit) params.set("fit", transform.fit);
  if (transform.format) params.set("f", transform.format);
  if (transform.focal) params.set("fp", `${transform.focal.x},${transform.focal.y}`);
  // A gated variant lives under a key no public request can form
  // (`asset-access.md` decision 6), so it is never found by a request that has not
  // passed the gate and a public variant stored before the file was gated is never
  // read for one that has.
  if (mode === "private") params.set(PRIVATE_KEY_PARAM, "1");
  const query = params.toString();
  return new Request(`${origin}${pathname}${query ? `?${query}` : ""}`);
}

/** Asks for the stored bytes of a type whose plain URL is converted (`?original=1`). */
const ORIGINAL_PARAM = "original";

/** The query parameter that separates a gated variant's Cache API key from a public one's. */
const PRIVATE_KEY_PARAM = "__folio_private";

/**
 * `'public'` is every asset response before spec 43 and is still what an ungated file
 * gets. `'private'` is a **granted** response for a gated file (`asset-access.md`
 * decision 6): every `cache-control` the client receives is `private, no-store`, so
 * Workers Caching stores neither original nor variant. Only the caller that has passed
 * the gate (`asset-gate.ts`) may ask for it.
 */
export type ServeMode = "public" | "private";

/**
 * The same response with `cache-control` forced to `private, no-store`: rebuilt, so the
 * response that was **stored** in the Cache API keeps `IMMUTABLE` (the Cache API will not
 * store a `private` one) and only what the client receives is mapped.
 */
function privately(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", NO_STORE);
  return new Response(response.body, { status: response.status, headers });
}

export async function serveAsset(
  bucket: R2Bucket,
  images: ImagesBinding | undefined,
  key: string,
  requested: AssetTransform & { focal?: { x: number; y: number } },
  request: Request,
  logger: FolioLogger = console,
  mode: ServeMode = "public",
): Promise<Response> {
  const object = await bucket.get(key);
  if (!object) throw new FolioError("not_found", "No such asset");

  // Second gate on the same allowlists the upload applies (validate.ts): only
  // the types an upload can be stored under are echoed back, so an
  // object written by anything other than `uploadAsset` — or before those
  // allowlists existed — downloads rather than rendering as HTML on this origin.
  const stored = object.httpMetadata?.contentType ?? "";
  const contentType = isStoredContentType(stored) ? stored : DOWNLOAD_CONTENT_TYPE;

  // A HEIC's plain URL answers a full-size JPEG, because it is what a page puts in an
  // `<img>` and only Safari displays the original, which has a URL of its own. Not a
  // query on `ResolvedAsset.src`: hosts append their own transform to that string.
  const unsized = !(requested.width || requested.height || requested.format);
  const transform =
    unsized &&
    TRANSFORM_ONLY_CONTENT_TYPES.has(contentType) &&
    !new URL(request.url).searchParams.has(ORIGINAL_PARAM)
      ? { ...requested, format: "jpeg" as const }
      : requested;

  const wantsTransform = Boolean(transform.width || transform.height || transform.format);
  // A transform only ever runs for a GET: the Cache API can only ever hold a
  // GET response, and HEAD is routable to this same path (an uptime monitor or
  // link-preview bot does exactly that) — running the transform anyway would
  // mint a billable Images invocation, and writing its result under a HEAD-keyed
  // request is what used to throw and get logged as a transform *failure* for a
  // transform that had, in fact, just succeeded.
  //
  // `isTransformableContentType` rather than "not a download": a sandboxed type is
  // served inline but never transformed. For SVG that is both pointless (vector
  // — `srcFor({ width })` on one is a no-op by nature) and unwanted (the Images
  // binding has no business decoding attacker-supplied XML), so it takes the
  // untransformed branch below and keeps its immutable cache-control there.
  const canTransform =
    Boolean(images) &&
    wantsTransform &&
    isTransformableContentType(contentType) &&
    request.method === "GET";

  if (!canTransform) {
    // Nothing here was ever going to be transformed — the type isn't one this
    // route resizes, or no transform was requested at all — is the correct,
    // stable response for the URL it answers and can be pinned for a year. A
    // request that *did* ask for a transform but isn't getting one right now
    // (no Images binding configured, or a non-GET method choosing not to spend
    // one) is a degraded response and must not be.
    const stable = !wantsTransform || !isTransformableContentType(contentType);
    return new Response(object.body, {
      headers: {
        ...serveHeaders(mode === "private" ? NO_STORE : stable ? IMMUTABLE : DEGRADED, contentType),
        etag: object.httpEtag,
      },
    });
  }

  // Every distinct clamped transform below is its own billable Images
  // invocation; the canonical request built above — not the raw request — is
  // the key, so a repeated request for the identical transform is a free hit
  // regardless of what cache-busting or out-of-range query string it arrived
  // under.
  //
  // Cast rather than typed directly off the global: `lib.dom.d.ts`'s own
  // `CacheStorage` (this project's tsconfig pulls in "DOM" for react-dom/server)
  // shadows the Workers one and has no `default` property, though the runtime
  // object underneath is the same either way.
  const cache = (caches as unknown as { default: Cache }).default;
  const canonical = canonicalTransformRequest(request.url, transform, mode);
  const cached = await cache.match(canonical);
  if (cached) return mode === "private" ? privately(cached) : cached;

  // Images refuses a source over 100 megapixels, and for some it fails with a lost
  // connection rather than an error code, even from its own size probe, so the size is
  // read here from a ranged prefix of the object. A header that cannot be parsed is
  // "unknown" and the transform goes ahead.
  const tooLarge = async (): Promise<boolean> => {
    const head = await bucket.get(key, { range: { offset: 0, length: SIZE_HEADER_BYTES } });
    if (!head) return false;
    const dims = imageSize(new Uint8Array(await new Response(head.body).arrayBuffer()));
    if (!dims || dims.width * dims.height <= IMAGES_MAX_AREA) return false;
    logger.warn(`folio: asset ${key} is over the Images size limit (${dims.width}x${dims.height})`);
    return true;
  };
  // Permanent for this key, so a short-lived 404 that is neither retried nor an alert,
  // and never the original: the source is the one thing that cannot be sent.
  const sourceTooLarge = () =>
    new Response(null, {
      status: 404,
      headers: { "cache-control": mode === "private" ? NO_STORE : DEGRADED },
    });

  const op: ImageTransform = {
    ...(transform.width ? { width: transform.width } : {}),
    ...(transform.height ? { height: transform.height } : {}),
    ...(transform.fit ? { fit: transform.fit } : {}),
    // Only meaningful when cropping, and `remainder` is the behaviour the
    // documented `XxY` gravity has: put the focal point of the output where it
    // sits in the original. `parseTransform` has already clamped both
    // coordinates into `[0, 1]`, which is what keeps an out-of-range `fp`
    // from throwing here.
    ...(transform.focal && transform.fit === "cover"
      ? { gravity: { x: transform.focal.x, y: transform.focal.y, mode: "remainder" as const } }
      : {}),
  };
  const runTransform = async (body: ReadableStream<Uint8Array>) => {
    const result = await images!
      .input(body)
      .transform(op)
      .output({
        format: `image/${transform.format ?? "webp"}` as ImageOutputOptions["format"],
        ...(transform.quality ? { quality: transform.quality } : {}),
      });
    // Buffered rather than streamed so an empty result can be caught. A
    // transform that yields nothing still comes back as a 200, and streaming it
    // through would put a silently broken image on the page — the worst
    // available failure mode. Transformed variants are small and cached
    // immutably, so this is paid once per variant.
    const out = await result.response().arrayBuffer();
    if (out.byteLength === 0) throw new Error("Transform produced no output");
    return { bytes: out, contentType: result.contentType() };
  };

  // The untransformed original is never served for a transform that was asked for: a
  // source can be many times the size of a variant, so a failure is a status with no
  // image. Images answers an occasional internal error on an image that transforms
  // fine next time, so a failure gets one retry with the object re-read, and only a
  // retry that also fails is an error, which keeps a sustained outage alerting.
  let bytes: ArrayBuffer;
  let outContentType: string;
  try {
    if (await tooLarge()) {
      await object.body.cancel();
      return sourceTooLarge();
    }
    ({ bytes, contentType: outContentType } = await runTransform(object.body));
  } catch (e) {
    if (isSourceTooLarge(e)) {
      logger.warn(`folio: asset ${key} is over the Images size limit`, e);
      return sourceTooLarge();
    }
    try {
      const again = await bucket.get(key);
      if (!again) throw new FolioError("not_found", "No such asset");
      ({ bytes, contentType: outContentType } = await runTransform(again.body));
      logger.warn(`folio: asset transform retried for ${key}`, e);
    } catch (retryErr) {
      if (retryErr instanceof FolioError) throw retryErr;
      if (isSourceTooLarge(retryErr)) {
        logger.warn(`folio: asset ${key} is over the Images size limit`, retryErr);
        return sourceTooLarge();
      }
      // Never silent: a transform failure that goes unlogged is indistinguishable
      // from "nobody ever requested this variant". Nothing caches a no-store.
      logger.error(`folio: asset transform failed for ${key}`, retryErr);
      return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
    }
  }

  const response = new Response(bytes, { headers: serveHeaders(IMMUTABLE, outContentType) });
  // Deliberately outside the transform's own try/catch, and never allowed to
  // turn a successful transform into a reported failure: the transform above
  // already succeeded, so a cache-write failure only costs the next request
  // its cache hit, not this one its correct response.
  try {
    await cache.put(canonical, response.clone());
  } catch (e) {
    logger.error(`folio: asset cache write failed for ${key}`, e);
  }
  return mode === "private" ? privately(response) : response;
}

/**
 * A submitted filename reduced to something that may safely be part of an R2
 * key: the basename only, lowercased, everything outside `[a-z0-9.]` collapsed
 * to a hyphen, and truncated.
 *
 * **Exported because `form-responses.ts` mints `sub_` keys from filenames a
 * stranger chose** (`../../docs/specs/content-model/forms.md` decision 15), and
 * a second implementation of this is a second chance to leave `..` or a `/` in a
 * key. Dropping the path segments is the whole of it: a key is a flat string, so
 * `../../etc/passwd` reaching the bucket verbatim is a collision or a traversal
 * depending on what else is co-tenanted there.
 */
export function safeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  return (
    base
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "file"
  );
}

/* ------------------------------------------------------------- sniffing --- */

const ascii4 = (bytes: Uint8Array, offset: number): string =>
  bytes.length >= offset + 4
    ? String.fromCharCode(
        bytes[offset]!,
        bytes[offset + 1]!,
        bytes[offset + 2]!,
        bytes[offset + 3]!,
      )
    : "";

/**
 * The upload's real content type, off its own magic bytes. Covers exactly the
 * types validate.ts is willing to store: `SERVED_CONTENT_TYPES` — the
 * formats `imageSize` already reads (png, jpeg, gif, webp) plus avif, cheap to
 * add since its signature is a fixed 12-byte `ftyp` box — plus
 * `SANDBOXED_CONTENT_TYPES`, which is SVG, and `TRANSFORM_ONLY_CONTENT_TYPES`,
 * which is HEIC. Returns `undefined` for anything
 * else, which `uploadAsset` stores as `DOWNLOAD_CONTENT_TYPE`.
 *
 * Every signature below checks its *full* length rather than a short, cheaper
 * prefix: this function's output becomes the stored — and later served —
 * content-type on a route with `nosniff` as its only other defence, so a
 * partial match (a 4-byte PNG prefix, a 2-byte JPEG SOI, a 3-byte "GIF" with no
 * version) is a gap wide enough for an attacker-chosen payload with a matching
 * prefix to be stored and echoed back as that content-type.
 *
 * SVG has no magic bytes to check the length of, which is what `sniffSvg` is
 * for and why it is stricter than a substring search.
 */
export function sniffContentType(bytes: Uint8Array): string | undefined {
  if (
    bytes.length >= 8 &&
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) === 0x89504e47 &&
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(4) === 0x0d0a1a0a
  ) {
    return "image/png";
  }
  // SOI (FF D8) is always immediately followed by another marker, which always
  // starts with FF: without that third byte, "FF D8" alone is not a JPEG
  // signature, just its first two bytes.
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // The full 6-byte header, not just the 3-byte "GIF" that precedes it: either
  // version string, "GIF87a" or "GIF89a".
  if (
    bytes.length >= 6 &&
    ascii4(bytes, 0).slice(0, 3) === "GIF" &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (bytes.length >= 12 && ascii4(bytes, 0) === "RIFF" && ascii4(bytes, 8) === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 12 && ascii4(bytes, 4) === "ftyp" && ascii4(bytes, 8) === "avif") {
    return "image/avif";
  }
  if (isHeic(bytes)) return HEIC_CONTENT_TYPE;
  if (sniffSvg(bytes)) return "image/svg+xml";
  return undefined;
}

/** The still-image HEVC brands. */
const HEIC_BRANDS: ReadonlySet<string> = new Set(["heic", "heix", "heim", "heis"]);

/**
 * An `ftyp` box naming a HEIC brand, as its major brand or, under the generic
 * `mif1` (which AVIF files use too), among its compatible ones.
 */
function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || ascii4(bytes, 4) !== "ftyp") return false;
  const major = ascii4(bytes, 8);
  if (major !== "mif1") return HEIC_BRANDS.has(major);
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  // Compatible brands follow the 4-byte minor version, to the end of the box.
  for (let o = 16; o + 4 <= Math.min(size, bytes.length); o += 4) {
    if (HEIC_BRANDS.has(ascii4(bytes, o))) return true;
  }
  return false;
}

/**
 * How far into a file the root element is looked for. An SVG may open with a
 * byte-order mark, an XML declaration, a DOCTYPE and any number of comments
 * before `<svg`, and generators are fond of long licence comments — Illustrator
 * and Inkscape both emit them. Bounded so this stays a header check rather than
 * a scan of a multi-megabyte body.
 */
const SVG_SNIFF_BYTES = 4096;

/**
 * Whether the first *element* in the document is `<svg`.
 *
 * Deliberately not "does `<svg` appear near the start": an HTML page carries an
 * inline `<svg>` all the time, and matching one would store an HTML file as
 * `image/svg+xml` and serve it back on this origin. So the prologue is walked —
 * whitespace, a BOM, `<?xml …?>`, `<!DOCTYPE …>`, `<!-- … -->` — and whatever
 * follows must be the root tag itself. `<html>` fails at exactly that point.
 *
 * The scan works on bytes rather than a decoded string. Every token it needs to
 * recognise is ASCII, and a UTF-16 SVG (which would interleave NULs and fail
 * here) is not a file this route needs to serve inline.
 */
function sniffSvg(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, SVG_SNIFF_BYTES);
  // UTF-8 BOM. UTF-16's BOM is deliberately not skipped: see above.
  let i = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;

  const at = (offset: number, literal: string) => {
    if (offset + literal.length > end) return false;
    for (let n = 0; n < literal.length; n++) {
      if (bytes[offset + n] !== literal.charCodeAt(n)) return false;
    }
    return true;
  };
  /** Past the next occurrence of `literal`, or `-1` if it is not within range. */
  const skipTo = (offset: number, literal: string) => {
    for (let n = offset; n + literal.length <= end; n++) {
      if (at(n, literal)) return n + literal.length;
    }
    return -1;
  };

  while (i < end) {
    const byte = bytes[i]!;
    // Space, tab, LF, CR.
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      i++;
      continue;
    }
    if (at(i, "<?xml")) {
      i = skipTo(i, "?>");
    } else if (at(i, "<!--")) {
      i = skipTo(i, "-->");
    } else if (at(i, "<!DOCTYPE") || at(i, "<!doctype")) {
      // An internal subset (`[ … ]`) can itself contain `>`, so close on `]>`
      // when one is opened. A DOCTYPE this route never serves is not worth
      // parsing further than that.
      const bracket = skipTo(i, "[");
      const close = skipTo(i, ">");
      i = bracket !== -1 && (close === -1 || bracket < close) ? skipTo(i, "]>") : close;
    } else {
      // The first thing that is not prologue. It is the root tag or nothing.
      // `<svg` must be followed by a delimiter, so `<svgfoo>` is not a match.
      if (!at(i, "<svg")) return false;
      const next = bytes[i + 4];
      return (
        next === 0x20 ||
        next === 0x09 ||
        next === 0x0a ||
        next === 0x0d ||
        next === 0x2f || // /
        next === 0x3e // >
      );
    }
    if (i === -1) return false;
  }
  return false;
}

/* ------------------------------------------------------------ dimensions --- */

/**
 * Width and height straight out of the file header.
 *
 * Done by hand rather than through `env.IMAGES.info()` so dimensions are
 * recorded even when no Images binding is configured. They are worth having
 * regardless of resizing: a known aspect ratio is what lets a page reserve space
 * for an image instead of reflowing when it loads.
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number, le = false) => view.getUint16(o, le);
  const u32 = (o: number, le = false) => view.getUint32(o, le);
  const ascii = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n));

  if (bytes.length >= 24 && u32(0) === 0x89504e47 && ascii(12, 4) === "IHDR") {
    return { width: u32(16), height: u32(20) };
  }

  if (bytes.length >= 10 && ascii(0, 3) === "GIF") {
    return { width: u16(6, true), height: u16(8, true) };
  }

  if (bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8X") {
      // 24-bit little-endian, stored as (dimension - 1).
      const w = (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)) + 1;
      const h = (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) + 1;
      return { width: w, height: h };
    }
    if (chunk === "VP8 ") {
      return { width: u16(26, true) & 0x3fff, height: u16(28, true) & 0x3fff };
    }
    if (chunk === "VP8L") {
      const bits = u32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }

  if (bytes.length >= 4 && u16(0) === 0xffd8) return jpegSize(bytes, view);

  // AVIF and HEIC: the `ispe` (image spatial extents) property, version/flags then
  // width and height. A file can carry several (thumbnails, tiles); the largest wins.
  if (bytes.length >= 12 && ascii(4, 4) === "ftyp") {
    let best: { width: number; height: number } | null = null;
    for (let o = 4; o + 16 <= bytes.length; o++) {
      if (ascii(o, 4) !== "ispe") continue;
      const width = u32(o + 8);
      const height = u32(o + 12);
      if (width > 0 && height > 0 && (!best || width * height > best.width * best.height)) {
        best = { width, height };
      }
    }
    return best;
  }

  return null;
}

function jpegSize(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1]!;
    // Start-of-frame markers carry the dimensions. C4, C8 and CC are tables and
    // arithmetic-coding conditioning, not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

/**
 * The same listing, paged by **number** for `{base}/api/v1/assets`.
 *
 * Two idioms on purpose (`../../docs/specs/foundation/pagination.md`
 * decision 1): the admin's list is live and pages by cursor, while a script
 * walking a media library wants "page 3 of 7" over content that is not being
 * edited underneath it. Sharing the reader would mean giving one of them the
 * wrong one.
 *
 * Offset paging is the correct trade here and the reason is worth stating: a
 * skipped or repeated row costs a script one duplicate, and it buys a total and a
 * page count that a cursor cannot give.
 */
export async function listAssetsByPage(
  db: FolioDb,
  opts: {
    page: number;
    perPage: number;
    filter?: AssetFilter;
    /** The scopes listed; see `AssetScope`. Default: the single-site chain. */
    chain?: AssetScope;
  },
): Promise<{ assets: AssetRow[]; total: number }> {
  const perPage = clampLimit(opts.perPage, 50, 200);
  const page = Math.max(1, Math.trunc(opts.page) || 1);
  // The same composer `listAssets` uses (decision 13). Absent, it emits nothing
  // and the statement is the unfiltered one this route has always answered — the
  // filters are additive, so a caller passing none gets exactly today's rows.
  const filter = scopedAssetFilter(opts.filter ?? {}, opts.chain);
  const where = whereOf(...filter.clauses);
  const [rows, total] = await Promise.all([
    db
      .prepare(
        `select ${COLS} from assets ${where} order by created_at desc, id desc limit ? offset ?`,
      )
      .bind(...filter.binds, perPage, (page - 1) * perPage)
      .all<AssetRow>(),
    db
      .prepare(`select count(*) as n from assets ${where}`)
      .bind(...filter.binds)
      .first<{ n: number }>(),
  ]);
  return { assets: rows.results, total: total?.n ?? 0 };
}
