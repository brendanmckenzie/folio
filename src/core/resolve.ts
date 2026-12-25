/**
 * Turning stored ids into things a block can render.
 *
 * A document is deliberately self-contained and portable: it stores a story's
 * `id`, not its URL. That leaves the renderer needing a little context from
 * outside the document, and this is it.
 *
 * The awkward constraint is the preview client, which re-renders on every
 * keystroke with no network in the loop. So resolution can never be a per-render
 * fetch. Instead a `Resolution` is built once from data both sides already have
 * — D1 on the server, the story tree the admin has already loaded — and pushed
 * alongside the document. It is refreshed when *structure* changes, which is
 * rare and already an event both sides handle.
 */
import type { ReactNode } from "react";
import { childrenOf, type Doc, type Json } from "./doc";
import { defaultValue, type Field } from "./fields";
import type { ResolvedForm } from "./forms";
import { dataOf, type LocaleContext } from "./locales";
import {
  type CollectionField,
  collectionQuery,
  emptyContentPage,
  maxPerPageOf,
  queryKey,
  type ResolvedCollection,
} from "./query";
import { type SchemaIndex, slotsOf } from "./schema";
import type { SiteContext } from "./sites";
import type { StoryMeta } from "./story";
import {
  asAsset,
  asAssets,
  asLink,
  asStoryIds,
  HEIC_CONTENT_TYPE,
  isImageAsset,
  isSafeHref,
  type AssetValue,
  type LinkKind,
  type LinkValue,
} from "./values";

/** What a story id resolves to. Derived, never stored inside a document. */
export interface StoryRef {
  id: string;
  /** `''` for an unrouted document, which has no place in the URL namespace. */
  path: string;
  /**
   * `''` for an unrouted document rather than `null`: this is a published type
   * host code reads, and widening `string` to `string | null` would be a
   * breaking change forced on every consumer for a value they should not be
   * reading anyway (`document-types.md` architecture decision 6). `routable`
   * below is the field to test; `resolveLink` refuses to emit an href from a
   * ref that fails it.
   */
  url: string;
  title: string;
  /** The document type's name, for `reference`/`multilink` type filtering. */
  type: string;
  routable: boolean;
}

export interface Resolution {
  stories: Record<string, StoryRef>;
  /**
   * The stored access value of every media-library file this resolution's documents
   * reach whose effective value is gated, keyed by R2 key
   * (`../../docs/specs/platform/asset-access.md` decision 12). The same for every
   * visitor, so a public page's HTML stays cacheable; **whether this visitor may open
   * the file is never rendered by Folio**. Absent rather than `{}` when nothing is
   * gated (or the deployment does not gate files), so such a resolution serialises
   * byte for byte as it did before.
   */
  gatedAssets?: Record<string, Json>;
  /**
   * Where the asset route is mounted. Held here rather than baked into stored
   * values so remounting Folio under a different base path does not invalidate
   * every asset reference in the database.
   */
  assetBase: string;
  /**
   * Documents pulled in by `reference` fields, keyed by story id. Populated only
   * for the ids a document actually points at, and **two hops deep**: the page's
   * own references, and the documents those reference, so a referenced record's
   * own `reference`/`references` fields resolve inside `content`. Nothing past the
   * second hop is loaded. `content` nests one level, so the
   * flat map cannot make a render recurse: a reference inside a `content` render
   * resolves as data with `content: null`. A second-hop document is never a gated
   * page, never the page itself, and at most 50 are loaded.
   */
  docs?: Record<string, Doc>;
  /**
   * A site's singletons — headers, footers, settings — keyed by *type name*
   * rather than story id, because a caller says `'header'` and should not have
   * to know the `sng_<type>` id convention (`../../../docs/specs/content-model/
   * globals.md`). Populated by the same query `docs` is, from `FolioConfig.globals`.
   *
   * Deliberately a separate field rather than merged into `docs`: they are keyed
   * by type name, not story id, and are resolved per layer chain, so a global
   * rendered inside a referenced document still reads its own content.
   */
  globals?: Record<string, Doc>;
  /**
   * Which language this render is in (`../../../docs/specs/content-model/
   * localisation.md` architecture decision 5).
   *
   * The locale rides here rather than being a second argument to `render`,
   * because "which language" then lives in exactly one place — the same place
   * `assetBase` and the story map already live, built once and pushed alongside
   * the document. `published()` hands back the same document whatever the
   * locale; this is what makes it read as French.
   *
   * **Absent means the source locale**, including on a site that has locales
   * configured and is looking at its default. So a default-locale render takes
   * the identical path it did before localisation existed, rather than a
   * fallback chain that happens to land in the same place.
   */
  locale?: LocaleContext;
  /**
   * Answers to the `collection` queries this document contains, keyed by
   * `queryKey` (`../../docs/specs/content-model/collections.md` decision 5).
   *
   * The same treatment `docs` gets, one level up: the queries are collected from
   * the document, run once each, and their answers pushed alongside it — so a page
   * with no collection field costs no extra reads, two blocks with the same
   * configuration cost one read between them, and the preview client re-renders
   * per keystroke against data it already holds.
   */
  collections?: Record<string, ResolvedCollection>;
  /**
   * Which page every collection field in this document is showing (1-based).
   *
   * Rides on the resolution rather than being a second argument to `render` for
   * exactly the reason `locale` does: it is part of the key `resolveValue` has to
   * compute to find its answer, so it has to be somewhere both the code that ran
   * the queries and the code that reads them can see. A host reads `?page=` and
   * passes it to `folio.resolve`. A page with two *independently* paginated lists
   * is out of scope — `?page` is one number.
   */
  page?: number;
  /**
   * The full-text term every `searchable` `collection` field in this document
   * runs against (`../../docs/specs/content-model/full-text-search.md`
   * architecture decision 10). Rides here for the same reason `page` does: a
   * host reads its own `?q=` and passes it to `folio.resolve`, and it wins over
   * whatever an editor stored on the field's own Search input.
   *
   * A `collection` that does not declare `searchable: true` ignores this
   * entirely — `collectionQuery` drops it on the way out, the same double
   * enforcement `filterable` already has.
   */
  search?: string;
  /**
   * Render parameters the host supplies (`FolioPageOptions.params`), or that a
   * block type declares for the editor's preview (`BlockDef.previewParams`).
   * Opaque to Folio: a block reads them in `render` and nothing else does. **Never
   * part of a cache tag**, which is why a host passing them owns the decision to
   * cache the page (`FolioPageOptions.cacheable`). Absent unless given.
   */
  params?: Record<string, Json>;
  /**
   * Compiled descriptors for the `form` fields this document contains, keyed by
   * form id (`../../docs/specs/content-model/forms.md` architecture decision 4).
   *
   * The same treatment `collections` gets, one map over: form ids are collected
   * from the document walk, compiled once each, and pushed alongside it — so a
   * page embedding no form issues no forms query at all. Absent rather than
   * `{}` when the document embeds none, the same bootstrap-identical rule
   * `docs` and `globals` follow.
   */
  forms?: Record<string, ResolvedForm>;
  /**
   * The site this render is for (`../../docs/specs/foundation/multi-site.md`
   * decision 15): its registry fields, the surface it was reached on, its chain
   * and the documents that layer. **Absent with no `sites`**, so a single-site
   * resolution is byte-identical to one from before multi-site existed.
   */
  site?: SiteContext;
  /**
   * The id of the record being previewed **in the context of this page**, set only by
   * the editor's preview of a record whose type declares a `previewRoot` (the page is
   * then a blank instance of that block) or a `previewPath` (the page is the stored
   * one there). The host page's block reads it with `resolveReference(resolution.record, resolution)`,
   * which answers the record's draft from `docs`. Absent on every other render, a
   * live page included, so a block treats its absence as "render the page as usual".
   */
  record?: string;
  /**
   * The rendered story's path, when `resolve` was given one — what a
   * `path:<site>:<path>` tag needs. Absent with no `sites`, for the same reason.
   */
  path?: string;
}

export const DEFAULT_ASSET_BASE = "/folio/asset";

export const EMPTY_RESOLUTION: Resolution = { stories: {}, assetBase: DEFAULT_ASSET_BASE };

/**
 * Every story gets a ref, unrouted ones included: a `reference` to a record
 * needs its title even though it has no URL (`document-types.md` architecture
 * decision 6). What an unrouted ref does *not* get is a usable `url`, which is
 * what `resolveLink` checks before emitting an href.
 */
export function buildResolution(
  stories: readonly StoryMeta[],
  assetBase: string = DEFAULT_ASSET_BASE,
): Resolution {
  const out: Record<string, StoryRef> = {};
  for (const s of stories) {
    const routable = s.path !== null;
    out[s.id] = {
      id: s.id,
      path: s.path ?? "",
      url: routable ? (s.url ?? `/${s.path}`) : "",
      title: s.title,
      type: s.type,
      routable,
    };
  }
  return { stories: out, assetBase };
}

/** What a `multilink` field hands to `render`. Null when nothing is set. */
export interface ResolvedLink {
  kind: LinkKind;
  href: string;
  target?: "_blank";
  rel?: string;
  /** The link points at a story that has since been deleted. */
  broken?: boolean;
  /** Title of the linked story, handy as a default label. */
  title?: string;
  /** An `asset` link to a gated file: the file's stored access value (`Resolution.gatedAssets`). */
  access?: Json;
}

/**
 * `types`, when given, is the field's own `multilink({ types })` — re-checked
 * here as well as narrowed in the admin's picker, because content can also
 * arrive from an importer or over the API.
 */
export function resolveLink(
  value: Json | undefined,
  resolution: Resolution,
  types?: readonly string[],
): ResolvedLink | null {
  const link = asLink(value);
  if (!link) return null;

  switch (link.kind) {
    case "story": {
      const story = resolution.stories[link.id];
      // A deleted story leaves the link in place rather than dropping it, so an
      // editor can see what broke instead of the link quietly vanishing.
      if (!story) return { kind: "story", href: "#", broken: true, ...windowing(link) };
      // The same treatment for a target that has no URL to offer, or one the
      // field's own `types` does not permit: "there is no URL for this" and
      // "this URL is gone" are the same problem for an editor
      // (`document-types.md` architecture decision 5).
      if (!story.routable || (types && !types.includes(story.type))) {
        return { kind: "story", href: "#", broken: true, title: story.title, ...windowing(link) };
      }
      return {
        kind: "story",
        href: `${story.url}${hash(link.anchor)}`,
        title: story.title,
        ...windowing(link),
      };
    }
    // Both hrefs below come from a stored string. `asLink` already applied the
    // allow-list to `url`; re-checking here makes it true of everything this
    // function emits, whoever hands it a value.
    case "url":
      return isSafeHref(link.url) ? { kind: "url", href: link.url, ...windowing(link) } : null;
    case "email": {
      const query = link.subject ? `?subject=${encodeURIComponent(link.subject)}` : "";
      return { kind: "email", href: `mailto:${link.email}${query}` };
    }
    case "anchor":
      return { kind: "anchor", href: hash(link.anchor) };
    case "asset": {
      const file = decorateAsset(link.asset, resolution);
      return isSafeHref(file.src)
        ? {
            kind: "asset",
            href: file.src,
            ...(file.access !== undefined ? { access: file.access } : {}),
            ...windowing(link),
          }
        : null;
    }
  }
}

export interface AssetTransform {
  width?: number;
  height?: number;
  fit?: "cover" | "contain" | "scale-down";
  format?: "webp" | "avif" | "jpeg" | "png";
  /** 1..100. */
  quality?: number;
}

/** What an `asset` field hands to `render`. */
export interface ResolvedAsset extends AssetValue {
  /** The original, unresized; for a HEIC file, a full-size JPEG of it, which browsers can show. */
  src: string;
  /** `object-position` for the focal point, or `50% 50%` when none is set. */
  objectPosition: string;
  isImage: boolean;
  /**
   * The file's stored access value, present exactly when it is a gated library file
   * (`Resolution.gatedAssets`): what a host renders a lock or a "Members only" label
   * from. The same for every visitor; whether this one may open it is the route's
   * decision, never rendered here.
   */
  access?: Json;
  /**
   * URL for a resized variant. Assets we do not host come back untouched — Folio
   * will not proxy a third party's image.
   */
  srcFor: (transform: AssetTransform) => string;
}

export function resolveAsset(
  value: Json | undefined,
  resolution: Resolution,
): ResolvedAsset | null {
  const asset = asAsset(value);
  return asset ? decorateAsset(asset, resolution) : null;
}

export function resolveAssets(value: Json | undefined, resolution: Resolution): ResolvedAsset[] {
  return asAssets(value).map((a) => decorateAsset(a, resolution));
}

/**
 * R2 keys are free-form: a space, a `#` or a `?` in one truncates or breaks the
 * URL it is pasted into. Each path segment is encoded, `/` left alone, so the
 * route still sees the key's shape.
 */
const encodeKey = (key: string) => key.split("/").map(encodeURIComponent).join("/");

function decorateAsset(asset: AssetValue, resolution: Resolution): ResolvedAsset {
  const original = asset.key ? `${resolution.assetBase}/${encodeKey(asset.key)}` : asset.url!;
  // Only Safari displays a HEIC, so a block that renders a bare `src` needs a conversion.
  const src =
    asset.key && asset.contentType === HEIC_CONTENT_TYPE ? `${original}?f=jpeg` : original;
  const focal = asset.focal;
  const gated = resolution.gatedAssets;
  const access =
    asset.key && gated && Object.hasOwn(gated, asset.key) ? gated[asset.key] : undefined;

  return {
    ...asset,
    src,
    ...(access !== undefined ? { access } : {}),
    isImage: isImageAsset(asset),
    objectPosition: focal ? `${pct(focal.x)} ${pct(focal.y)}` : "50% 50%",
    srcFor: (t) => {
      if (!asset.key) return src;
      const p = new URLSearchParams();
      if (t.width) p.set("w", String(Math.round(t.width)));
      if (t.height) p.set("h", String(Math.round(t.height)));
      if (t.fit) p.set("fit", t.fit);
      if (t.format) p.set("f", t.format);
      if (t.quality) p.set("q", String(Math.round(t.quality)));
      // Cropping to a new aspect ratio has to know what to keep in frame.
      if (focal && (t.width || t.height)) p.set("fp", `${round(focal.x)},${round(focal.y)}`);
      const query = p.toString();
      return query ? `${original}?${query}` : src;
    },
  };
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Story ids a document points at through `reference` and `references` fields.
 *
 * The caller loads exactly these and nothing else, so a page with no references
 * costs no extra reads at all — and a `references()` field naming six people
 * costs one document read per distinct target, batched with everything else
 * (`data-documents.md` decision 3).
 */
export function referencedIds(doc: Doc, schema: SchemaIndex): string[] {
  const out = new Set<string>();
  for (const blok of Object.values(doc.bloks)) {
    const fields = schema[blok.type]?.fields;
    if (!fields) continue;
    for (const [name, field] of Object.entries(fields)) {
      if (field.kind === "reference") {
        const id = blok.data[name];
        if (typeof id === "string" && id) out.add(id);
        continue;
      }
      if (field.kind === "references") {
        for (const id of asStoryIds(blok.data[name])) out.add(id);
      }
    }
  }
  return [...out];
}

/** The metadata half of a resolved reference. The renderer adds the rendered content. */
export interface ReferenceTarget {
  id: string;
  title: string;
  path: string;
  url: string;
  /** Root block data of the referenced document, for reading its fields directly. */
  data: Record<string, Json>;
  doc: Doc;
}

/**
 * What a `reference` field hands to `render`. Either read `data` and build your
 * own UI from it, or drop `content` in to inline the referenced page wholesale.
 */
export interface ResolvedReference extends ReferenceTarget {
  content: ReactNode;
}

/**
 * `types` is the field's own `reference({ types })`. A target of the wrong type
 * resolves to `null`, exactly like a deleted one, so the block renders its
 * empty state — the visible failure a value written by an importer needs
 * (`document-types.md` architecture decision 5).
 */
export function resolveReference(
  value: Json | undefined,
  resolution: Resolution,
  types?: readonly string[],
): ReferenceTarget | null {
  if (typeof value !== "string" || !value) return null;
  const story = resolution.stories[value];
  const doc = resolution.docs?.[value];
  // Unresolvable either because the story is gone or because nothing loaded its
  // document. Both are the caller's cue to render nothing.
  if (!story || !doc) return null;
  if (types && !types.includes(story.type)) return null;
  const root = doc.bloks[doc.root];
  return {
    id: value,
    title: story.title,
    path: story.path,
    url: story.url,
    // Read in the resolution's own locale (`localisation.md`): a referenced
    // person card inlined into a French page shows the French bio, and a block
    // author reading `data` directly gets the same answer `content` renders.
    data: root ? dataOf(root, resolution.locale) : {},
    doc,
  };
}

/**
 * What a `references` field hands to `render`, before the renderer adds each
 * entry's `content`: the targets that resolved, **in the stored order**.
 *
 * Unresolvable entries are **dropped rather than left as holes**
 * (`data-documents.md` decision 3): a deleted person should not render an empty
 * card, and a block author iterating the list must not have to guard every item.
 * The admin's input shows the same entry as "missing (deleted)" so the editor can
 * see why the list got shorter — the renderer hides the damage, the editor
 * surfaces it, which is the same split `multilink`'s `broken` flag makes.
 *
 * `types` is the field's own `references({ types })`, re-checked here as well as
 * narrowed in the picker, for the reason `resolveReference` re-checks its own:
 * content also arrives from an importer and over the API.
 */
export function resolveReferences(
  value: Json | undefined,
  resolution: Resolution,
  types?: readonly string[],
): ReferenceTarget[] {
  const out: ReferenceTarget[] = [];
  for (const id of asStoryIds(value)) {
    const target = resolveReference(id, resolution, types);
    if (target) out.push(target);
  }
  return out;
}

/**
 * What a `collection` field hands to `render`: the answer the resolution already
 * holds for this field's query, or an empty page.
 *
 * An empty page rather than null (and never a throw) because the miss is
 * ordinary: a host that renders a document without running its queries, a preview
 * frame that arrived before the fetch settled, or a collection whose document type
 * has been removed from the config. A block iterating `items` renders its own
 * empty state in every one of those cases, which is the right answer for all of
 * them.
 */
export function resolveCollection(
  field: CollectionField,
  value: Json | undefined,
  resolution: Resolution,
): ResolvedCollection {
  const q = collectionQuery(field, value, resolution.page, resolution.search);
  const key = queryKey(q, maxPerPageOf(field));
  return resolution.collections?.[key] ?? emptyContentPage(q.page, q.perPage);
}

/**
 * A stored field value as `render` should receive it, per `ValueOf<Field>`: an
 * absent value resolves to its kind's empty value, not to `''` for everything.
 *
 * The dispatch is exhaustive on purpose. A new field kind should fail to compile
 * here rather than fall through and hand a block author the wrong type.
 *
 * `richtext` and `blocks` resolve to `ReactNode`, which needs the registry: the
 * renderer builds those itself and never asks for them here.
 */
export function resolveValue(
  field: Field,
  value: Json | undefined,
  resolution: Resolution,
): unknown {
  switch (field.kind) {
    case "multilink":
      return resolveLink(value, resolution, field.types);
    case "asset":
      return resolveAsset(value, resolution);
    case "multiasset":
      return resolveAssets(value, resolution);
    case "reference":
      return resolveReference(value, resolution, field.types);
    case "references":
      return resolveReferences(value, resolution, field.types);
    case "collection":
      return resolveCollection(field, value, resolution);
    case "form":
      // A lookup on the resolution, like `collection` above: compiling a form
      // needs the schema, the database and the base path, none of which this
      // function has, so the work happens in `resolve()` and lands here
      // pre-computed (`forms.md` architecture decision 4).
      return typeof value === "string" ? (resolution.forms?.[value] ?? null) : null;
    case "number":
      // Deliberately `defaultValue(field)`, never `field.default`: this runs on
      // every render, and a schema edit must not retroactively change what an
      // already-published page says (`field-defaults-and-presets.md`, decision
      // 4). `field.default` is consulted only at creation, in `blankSubtree`.
      return typeof value === "number" ? value : defaultValue(field);
    case "boolean":
      return typeof value === "boolean" ? value : false;
    case "richtext":
    case "blocks":
      return null;
    case "text":
    case "textarea":
    case "select":
    // The stored string, passed through as written: a value that is not a valid
    // date is the audit's finding (`date-invalid`), not a render-time failure.
    case "date":
      return value ?? "";
    default: {
      const unhandled: never = field;
      throw new Error(`Unhandled field kind: ${(unhandled as Field).kind}`);
    }
  }
}

function hash(anchor: string | undefined): string {
  if (!anchor) return "";
  return anchor.startsWith("#") ? anchor : `#${anchor}`;
}

/**
 * `rel` is defaulted rather than left to each block author: a new-window link
 * without `noopener` hands the opener a live `window` reference, and that is not
 * a mistake a CMS should let a block make.
 */
function windowing(link: LinkValue): { target?: "_blank"; rel?: string } {
  if (!("target" in link) || link.target !== "_blank") {
    return "rel" in link && link.rel ? { rel: link.rel } : {};
  }
  const rel = ("rel" in link && link.rel) || "noopener noreferrer";
  return { target: "_blank", rel };
}

/**
 * The render parameters a document's preview is given: every `previewParams` its
 * block types declare (`BlockDef.previewParams`), merged into one object.
 *
 * **Root first, depth first, in slot order, and the first declaration of a key
 * wins.** Order is the whole rule: two block types may declare the same key (the
 * audit's `preview-params-conflict` says when they disagree), and the answer must not
 * depend on which one an editor happened to add first, or the server's preview, the
 * editor's posted resolution, `?_folio=draft` and the MCP screenshot would each show a
 * different representative state. Slots are walked in the block's declared field
 * order and children in sibling order. Given several documents (a record previewed in
 * its host page), the earlier one's declarations win.
 *
 * Pure. `undefined` when nothing declares any, so a resolution with none is
 * byte-identical to one from before this existed.
 */
export function previewParamsOf(
  docs: Doc | readonly (Doc | undefined)[],
  schema: SchemaIndex,
): Record<string, Json> | undefined {
  // The common case, and the one the editor asks per keystroke: nothing declares any.
  if (!Object.values(schema).some((def) => def.previewParams)) return undefined;
  const out: Record<string, Json> = {};
  let seen = new Set<string>();
  const walk = (doc: Doc, uid: string) => {
    const blok = doc.bloks[uid];
    if (!blok || seen.has(uid)) return;
    seen.add(uid);
    const def = schema[blok.type];
    for (const [key, value] of Object.entries(def?.previewParams ?? {})) {
      if (!Object.hasOwn(out, key)) out[key] = value;
    }
    for (const [slot] of slotsOf(def)) {
      for (const kid of childrenOf(doc, uid, slot)) walk(doc, kid.uid);
    }
  };
  for (const doc of Array.isArray(docs) ? docs : [docs as Doc]) {
    if (!doc) continue;
    seen = new Set();
    walk(doc, doc.root);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
