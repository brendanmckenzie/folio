/**
 * `/folio/api/v1/documents` — the documented, token-scoped door into content
 * (`../../../../docs/specs/platform/content-api.md`).
 *
 * **Why this is a second surface rather than the existing routes declared public**
 * (architecture decision 2): the admin ships inside this library, so its routes
 * are internal and free to change with it. An API is a contract with somebody's
 * script. Declaring `/folio/stories` public would freeze it and make every admin
 * refactor a breaking change for people who never asked to depend on it. So: two
 * surfaces, one set of services — every handler here calls the same
 * `createStory`, `publish`, `deleteStoryStatement`, `listVersions` the admin's
 * routes do, and adds only the translation to and from the nested shape.
 *
 * Everything a consumer sees is stable on purpose: the nested document shape
 * (`core/nested.ts`), the `ContentPage` a query answers, and the one error
 * envelope `errors.ts` produces. Nothing here invents a shape of its own.
 */
import type { Context } from "hono";
import { Hono } from "hono";
import { deepEqual, diff } from "../../../core/diff";
import type { Doc, Json } from "../../../core/doc";
import { isBareLayer } from "../../../core/layers";
import { isKnownLocale } from "../../../core/locales";
import type { Mutation } from "../../../core/mutations";
import { fieldShapeError, fromNested, type NestedDoc, toNested } from "../../../core/nested";
import { type DocumentType, SINGLETON_PREFIX, typeByName } from "../../../core/schema";
import { DEFAULT_SITE, layerSeed, singletonTypeOf } from "../../../core/sites";
import type { StoryMeta, StoryState } from "../../../core/story";
import {
  actorName,
  actorString,
  CREATE,
  EDIT,
  MANAGE,
  PUBLISH,
  READ,
  READ_DRAFT,
} from "../../auth/roles";
import {
  deleteDocument,
  type DocumentDeps,
  duplicateDocument,
  moveDocument,
} from "../../documents";
import { gatedValues } from "../../asset-access";
import { checkDocument } from "../../checks";
import { answerMiss, FolioError, rethrow } from "../../errors";
import {
  chainResolver,
  ensureAccess,
  fenceParent,
  fenceStory,
  brandIdOf,
  hookCtx,
  inFence,
  type Reach,
  requestChain,
  requestScope,
  requestSite,
  requestUrls,
  requireAccess,
} from "../../middleware";
import { checkpoint, publish, unpublish } from "../../publish";
import type { FolioRuntime } from "../../runtime";
import {
  checkScheduleTime,
  clearSchedule,
  listSchedules,
  setScheduleStatements,
} from "../../schedules";
import {
  createStory,
  ensureSingleton,
  pathMiss,
  publishedDocsByIds,
  storiesFor,
  storyByPath,
  storyById,
} from "../../stories";
import type { ReadBindings, FolioEnv } from "../../types";
import {
  CheckpointBody,
  checkStatusQuery,
  ContentPutBody,
  DocumentCreateBody,
  FieldsPatchBody,
  idempotencyKeyHeader,
  idParam,
  limitParam,
  localeQuery,
  parseBody,
  parseOptionalBody,
  RestoreBody,
  scheduleActionQuery,
  ScheduleApiBody,
  StoryDuplicateBody,
  StoryPatchBody,
  storyPathParam,
} from "../../validate";
import { listVersions } from "../../versions";
import { brandKey, checkSourcedSets, readLists } from "../../option-sources";
import { commitAll, restoreVersion, writeDocument, type WriteActor } from "../../write";
import { queryFromParams } from "../content";
import { brandOf, draftOf } from "../stories";
import { servedSite } from "./served";

/** A document's row, as the API reports it. Every field is stable surface. */
export interface ApiDocumentMeta {
  id: string;
  /** Document type name, not the root block's name. */
  type: string;
  title: string;
  /** `null` for an unrouted document — a record or a singleton has no URL. */
  path: string | null;
  url: string | null;
  /** The editing render: `folio-editing`, uid markers, the postMessage bridge. */
  previewUrl: string | null;
  /** The same document rendered as the site would serve it (`mcp-server.md` decision 5). */
  draftUrl: string | null;
  /** Lifecycle: never published, live, taken down, or live with newer draft. */
  state: StoryState;
  publishedAt: number | null;
  updatedAt: number;
  /**
   * The scope that owns the document — a site, a group or `shared`
   * (`multi-site.md` decision 3). **Present on a multi-site deployment only**, so a
   * single-site deployment's payload is byte-for-byte what it was: a script written
   * before `sites` never sees the key.
   */
  site?: string;
}

export interface ApiDocument extends ApiDocumentMeta {
  /** Which snapshot `content` is: the published one, or the live draft. */
  source: "published" | "draft";
  /**
   * Present only on a locale-resolved read, where `content.fields` hold that
   * locale's values and `i18n` is gone. Its presence is the flag that says this
   * payload is for reading and must not be written back.
   */
  locale?: string;
  content: NestedDoc;
}

/**
 * The `ApiDocumentMeta` projection of a story row, shared with
 * `routes/api/search.ts` (`mcp-server.md` decision 4) — a search result and a
 * `GET /documents/:id` answer describe a document identically, on purpose,
 * rather than each carrying its own copy of this field list.
 */
export function toApiDocumentMeta(
  rt: FolioRuntime,
  story: StoryMeta,
  /** `rt.withUrls`, or the request's site's (`requestUrls`): a multi-site row's URLs
   * are the host's `route()` answer for a site. */
  urls: FolioRuntime["withUrls"] = rt.withUrls,
): ApiDocumentMeta {
  const decorated = urls(story);
  return {
    id: story.id,
    type: story.type,
    title: story.title,
    path: story.path,
    url: decorated.url ?? null,
    previewUrl: decorated.previewUrl ?? null,
    draftUrl: decorated.draftUrl ?? null,
    state: story.state,
    publishedAt: story.publishedAt,
    updatedAt: story.updatedAt,
    ...(rt.sites ? { site: story.site ?? DEFAULT_SITE } : {}),
  };
}

/** The token's own name, or the person's id. Never anything a client sent. */
function writeActor<Env>(c: Context<FolioEnv<Env>>): WriteActor {
  return {
    id: actorString(c.var.actor) ?? "api",
    name: actorName(c.var.actor) ?? "API",
  };
}

/**
 * `{ layer: 'bare' }` for a layer document with something below it (`multi-site.md`
 * decision 8), so the nested shape reads an absent key as inherited and `null` as
 * removed. Nothing on a deployment with no `sites`, where nothing layers.
 *
 * **With `brands` the layer's chain decides** (`multi-brand.md` decision 5), as it
 * does for the seed: a group's layer, and a layer on a site with no group, are the
 * bottom of their chains and are full, which the id alone cannot say.
 */
export async function layerOption<Env>(
  c: Context<FolioEnv<Env>>,
  rt: FolioRuntime,
  story: StoryMeta,
): Promise<{ layer?: "bare" }> {
  if (!rt.sites) return {};
  if (brandOf(c).brand === null) return isBareLayer(story.id) ? { layer: "bare" } : {};
  const layer = singletonTypeOf(story.id);
  if (!layer) return {};
  return layerSeed(await rt.sites.registry(c.env), layer.scope) === "bare" ? { layer: "bare" } : {};
}

export function documentRoutes<Env>(rt: FolioRuntime): Hono<FolioEnv<Env>> {
  const app = new Hono<FolioEnv<Env>>();

  const requireType = (c: Context<FolioEnv<Env>>, name: string | undefined): DocumentType => {
    const brand = brandOf(c);
    if (name === undefined) return brand.defaultType;
    const type = brand.typeOf(name);
    if (!type) throw new FolioError("unsupported", `Unknown document type: ${name}`);
    return type;
  };

  /**
   * The row behind an id, or 404.
   *
   * **A `sng_*` id is addressable here, exactly like an ordinary story id**, which
   * is this spec's answer to the question `globals.md` left it: a global is an
   * ordinary document with a derived id, and an API that could not read or write
   * site settings would be missing the case a deploy script most wants. Asking is
   * what creates a singleton (`document-types.md` decision 7) — an editor never
   * does — so on a deployment with no `sites` a first read of one that nothing has
   * opened yet ensures the row, the same as `GET /folio/documents` already does at
   * the same access level. Bounded and predictable: only an id whose `sng_` prefix
   * names a *declared* singleton type can cause that write. **With `sites` only a
   * write creates a layer**; a read of one nobody has written is a 404.
   */
  const load = async (c: Context<FolioEnv<Env>>, id: string, reach: Reach): Promise<StoryMeta> => {
    const bindings = c.var.bindings();
    const brand = brandOf(c);
    if (id.startsWith(SINGLETON_PREFIX)) {
      if (!rt.sites) {
        const type = typeByName(brand.types, id.slice(SINGLETON_PREFIX.length));
        if (type?.kind === "singleton") return ensureSingleton(bindings.db, type, brand.schemaId);
      } else {
        /**
         * **The layer's scope is checked before `ensureSingleton`** (`multi-site.md`
         * decision 10), so asking for `sng_<type>:bravo` under `~alpha` is a 404 and
         * never a row created in somebody else's scope. In the chain for a read, the
         * request's own scope for a write, exactly as for any other row.
         */
        const layer = singletonTypeOf(id);
        const type = layer ? typeByName(brand.types, layer.type) : undefined;
        // **A read never creates a layer** (`multi-site.md` decision 8, "a preview
        // never writes"): a layer row is made by an editor's first write, so a read
        // of one nobody has written is the 404 below, exactly as the reader treats
        // it as absent. A row created here would land in the scope's owned content
        // and make a site that was only previewed undeletable and unrebrandable.
        if (layer && type?.kind === "singleton" && reach === "write") {
          if (!(await inFence(c, rt, { site: layer.scope }, reach))) {
            throw new FolioError("not_found", "Unknown document");
          }
          return ensureSingleton(bindings.db, type, brand.schemaId, layer.scope);
        }
      }
    }
    const story = await storyById(bindings.db, id);
    // Outside the fence is exactly absent: a 404, never a 403 that confirms the id.
    if (!story || !(await inFence(c, rt, story, reach))) {
      throw new FolioError("not_found", "Unknown document");
    }
    return story;
  };

  const meta = (urls: FolioRuntime["withUrls"], story: StoryMeta): ApiDocumentMeta =>
    toApiDocumentMeta(rt, story, urls);

  /**
   * One document, in the nested shape.
   *
   * `?locale=` reads every field through `fieldValue`'s fallback chain and drops
   * `i18n`, which is what a French mobile app wants. Without it the payload is the
   * authoring shape — source values plus translations alongside — and that is the
   * one that round-trips through `PUT`.
   */
  const payload = async (
    c: Context<FolioEnv<Env>>,
    urls: FolioRuntime["withUrls"],
    story: StoryMeta,
    doc: Doc,
    source: "published" | "draft",
    locale: string | undefined,
  ): Promise<ApiDocument> => ({
    ...meta(urls, story),
    source,
    ...(locale !== undefined ? { locale } : {}),
    content: toNested(doc, brandOf(c).schema, {
      locale: rt.localeOf(locale),
      ...(await layerOption(c, rt, story)),
    }),
  });

  /** `?locale=`, screened and checked against the declared set. */
  const askedLocale = (c: Context<FolioEnv<Env>>): string | undefined => {
    const raw = c.req.query("locale");
    if (raw === undefined) return undefined;
    const code = localeQuery(raw);
    if (!isKnownLocale(rt.locales, code)) {
      throw new FolioError("unsupported", `Unknown locale: ${code}`);
    }
    return code;
  };

  /**
   * The sourced-select membership check, on this request's session and brand
   * (`platform/admin-extensions.md` decision 20). A deployment whose brand has no field source
   * returns before reading anything.
   */
  const sourcedCheck = (c: Context<FolioEnv<Env>>, mutations: Mutation[], draft: Doc) =>
    checkSourcedSets(
      { rt, env: c.env, db: c.var.bindings().db, brand: brandOf(c) },
      mutations,
      draft,
    );

  const deps = (c: Context<FolioEnv<Env>>, bindings: ReadBindings, story: StoryMeta) => ({
    draft: () => draftOf(c, rt)(story),
    stub: rt.stub(bindings, story.id),
  });

  /**
   * What `documents.ts`' three workflows need, off this request — the same object
   * `routes/stories.ts` builds.
   *
   * This is where the API's own copy of the delete batch and the two patch hooks
   * went. It used to hold both inline, under a comment saying "reimplementing either
   * would mean two orderings to keep right" above a reimplementation of both; a
   * third caller (`routes/bulk.ts`) is what made keeping them honest impossible by
   * hand. What each route still owns is its answer to *absence*: this one 404s where
   * the admin's answers `{ deleted: [] }`.
   */
  const documentDeps = (c: Context<FolioEnv<Env>>): DocumentDeps<unknown> => {
    const bindings = c.var.bindings();
    return {
      db: bindings.db,
      types: brandOf(c).types,
      stub: (id: string) => rt.stub(bindings, id),
      draft: draftOf(c, rt),
      hooks: rt.hookRunner(hookCtx(c), brandIdOf(c)),
      chainOf: chainResolver(c, rt),
    };
  };

  /* ------------------------------------------------------------- reading --- */

  /**
   * `ContentQuery` over published content, spelled as query parameters — the same
   * parser `GET /folio/content` uses, so the two cannot answer differently.
   *
   * **`?status=draft` is refused rather than ignored** (decision 4). A draft lives
   * in a Durable Object, so a query over drafts means opening one object per
   * candidate row; the honest answer is "that is not a query this API runs", and
   * `GET /documents/:id?status=draft` is the per-document read that is. Ignoring
   * the parameter would silently hand back published content for a request that
   * asked for drafts, which is the worst of the three options.
   */
  app.get("/documents", requireAccess<Env>(rt, READ), async (c) => {
    const url = new URL(c.req.url);
    const status = url.searchParams.get("status");
    if (status !== null && status !== "published") {
      throw new FolioError(
        "unsupported",
        "This route queries published content only. A draft lives in its own Durable Object, so it is read one document at a time: GET /documents/:id?status=draft.",
      );
    }
    // The request's chain, deduped by decision 6's walk, with its site's URLs — the
    // same call `GET /content` makes, so the two cannot answer differently.
    return c.json(
      await brandOf(c).query(
        c.var.bindings(),
        queryFromParams(url.searchParams),
        await requestChain(c, rt),
        await requestSite(c, rt),
      ),
    );
  });

  /**
   * One document. `?status=draft` needs `content:read:draft`, checked here rather
   * than at the mount because which access this route needs is decided by what the
   * request asked for.
   */
  app.get("/documents/:id", requireAccess<Env>(rt, READ), async (c) => {
    const story = await load(c, idParam("id", c.req.param("id")), "read");
    const locale = askedLocale(c);
    const wantDraft = c.req.query("status") === "draft";
    const urls = await requestUrls(c, rt);

    if (wantDraft) {
      ensureAccess(rt, c.var.actor, READ_DRAFT);
      return c.json(await payload(c, urls, story, await draftOf(c, rt)(story), "draft", locale));
    }
    const published = await publishedFor(c, story);
    return c.json(await payload(c, urls, story, published, "published", locale));
  });

  /**
   * The same document, addressed by its public path. `''` (a bare
   * `/documents/by-path/`) is the root story.
   *
   * An unrouted document is a 404 here by design (`document-types.md`): a record
   * has no path, so there is no URL that could name one. `storyByPath` matches on
   * `path = ?` and an unrouted row stores NULL, so this falls out of the SQL — the
   * check is spelled out below anyway, because it is a rule rather than an
   * accident of semantics.
   */
  const byPath = async (c: Context<FolioEnv<Env>>) => {
    const bindings = c.var.bindings();
    const path = storyPathParam(c.req.param("path"));
    // The status gate (`multi-site.md` decision 16), on the page-shaped reads only:
    // `/pages/{path}` and this one. A site the caller's surface would not serve is a 404
    // here as it is there. It is deliberately not on `/documents`, `/documents/:id` or
    // search: a credentialed caller reads those by id or query on any scope it holds
    // `content:read` on (decision 4), and the gate is about which host serves a page.
    await servedSite(c, rt);
    const within = await requestChain(c, rt);
    const story = within.length > 0 ? await storyByPath(bindings.db, within, path) : null;
    if (!story || story.path === null) {
      // The reader's `miss()` for the same site, without a reader: `pathMiss` over the
      // request's chain, headers from `answerMiss`, so this and `/pages/{path}` agree.
      const miss = answerMiss(
        within.length > 0 ? await pathMiss(bindings.db, within, path) : { kind: "not-found" },
        rt.sites ? c.var.scope : null,
        path,
      );
      throw new FolioError("not_found", "No document at that path", miss);
    }
    const locale = askedLocale(c);
    const urls = await requestUrls(c, rt);
    if (c.req.query("status") === "draft") {
      ensureAccess(rt, c.var.actor, READ_DRAFT);
      return c.json(await payload(c, urls, story, await draftOf(c, rt)(story), "draft", locale));
    }
    return c.json(await payload(c, urls, story, await publishedFor(c, story), "published", locale));
  };
  app.get("/documents/by-path", requireAccess<Env>(rt, READ), byPath);
  app.get("/documents/by-path/:path{.*}", requireAccess<Env>(rt, READ), byPath);

  const publishedFor = async (c: Context<FolioEnv<Env>>, story: StoryMeta): Promise<Doc> => {
    // Within the request's chain, though `story` has already been fenced: the row's
    // document is read under the same rule as the row.
    const docs = await publishedDocsByIds(
      c.var.bindings().db,
      [story.id],
      await requestChain(c, rt),
    );
    const doc = docs[story.id];
    if (!doc) {
      throw new FolioError(
        "not_found",
        "That document has nothing published. Add ?status=draft to read the draft.",
      );
    }
    return doc;
  };

  app.get(
    "/documents/:id/versions",
    requireAccess<Env>(rt, READ),
    fenceStory<Env>(rt, "read", { absent: "pass" }),
    async (c) =>
      c.json({
        // `.rows` rather than the envelope: this route's contract is a `versions`
        // array, and v1 does not change shape. Paging it with numbers is its own
        // change, and nobody has asked for a hundredth version of a document.
        versions: (
          await listVersions(c.var.bindings().db, idParam("id", c.req.param("id")), {
            limit: limitParam(c.req.query("perPage"), 50, 200),
          })
        ).rows,
      }),
  );

  /**
   * The content checks for one document (`authoring-guidance.md` decisions 8 to
   * 12): what is wrong and exactly where, each finding addressed the way
   * `PATCH /documents/:id/fields` addresses a write. Advisory: nothing here
   * gates a publish.
   *
   * **The draft by default**, unlike `GET /documents/:id`: a check exists to run
   * before a publish, and checking the published copy of what was just written
   * would report the old page clean. The draft needs `content:read:draft`, which
   * every token that can write already holds.
   *
   * Reads the story through the fence (`load`), the document through the same
   * paths `GET /documents/:id` uses, and every link and reference target in one
   * `storiesFor` over the request's chain, on the request's session. A target
   * outside the chain reads exactly like a deleted one, and no target's Durable
   * Object is ever asked for anything.
   */
  app.get("/documents/:id/check", requireAccess<Env>(rt, READ), async (c) => {
    const status = checkStatusQuery(c.req.query("status"));
    const story = await load(c, idParam("id", c.req.param("id")), "read");
    const locale = askedLocale(c);
    const brand = brandOf(c);
    let doc: Doc;
    if (status === "draft") {
      ensureAccess(rt, c.var.actor, READ_DRAFT);
      doc = await draftOf(c, rt)(story);
    } else {
      doc = await publishedFor(c, story);
    }
    const db = c.var.bindings().db;
    const chain = await requestChain(c, rt);
    return c.json(
      await checkDocument(doc, brand, {
        id: story.id,
        source: status,
        ...(rt.locales ? { locales: rt.locales } : {}),
        ...(locale !== undefined ? { locale } : {}),
        bare: (await layerOption(c, rt, story)).layer === "bare",
        targets: (ids) => storiesFor(db, ids, [], chain),
        ...(brand.gate?.assets ? { gatedAssets: (keys) => gatedValues(db, keys) } : {}),
        ...(brand.fieldSources.size > 0
          ? { optionLists: (refs) => readLists(db, brandKey(brand.brand), refs) }
          : {}),
      }),
    );
  });

  /* ------------------------------------------------------------- writing --- */

  /**
   * Create a document: a D1 row and a Durable Object, in that order.
   *
   * **Not atomic across the two stores, and it cannot be** (decision 5): D1 and a
   * Durable Object share no transaction. So the order is chosen for its failure
   * mode. Row first leaves, at worst, a story whose document is blank — which is
   * indistinguishable from a page an editor created and never filled in, a state
   * the system already understands and can recover from. Document first would
   * leave an orphaned object nothing points at and nothing cleans up.
   *
   * The content is validated and turned into a document *before* the row is
   * written, and then seeded in one `getOrInit` — so a refused payload writes
   * nothing at all, and a created document's content arrives with it rather than
   * as a follow-up transaction there is nobody yet to broadcast to.
   */
  app.post("/documents", requireAccess<Env>(rt, CREATE), async (c) => {
    const body = await parseBody(c.req, DocumentCreateBody);
    await fenceParent(c, rt, body.parentId);
    const bindings = c.var.bindings();
    const type = requireType(c, body.type);
    if (type.kind === "singleton") {
      throw new FolioError(
        "conflict",
        `'${type.name}' is a singleton and already exists; write to '${SINGLETON_PREFIX}${type.name}' instead of creating one`,
      );
    }

    // Before any write, so a payload the schema refuses costs nothing.
    const brand = brandOf(c);
    const blank = brand.seed(type, body.title);
    let seeded = blank;
    if (body.content !== undefined) {
      try {
        seeded = fromNested(body.content, brand.schema, seeded, { mode: "merge" });
      } catch (e) {
        rethrow(e);
      }
      // Still before the row is written: a sourced select the list does not offer refuses
      // the create with nothing written (`platform/admin-extensions.md` decision 20).
      await sourcedCheck(c, diff(blank, seeded), blank);
    }

    let story: StoryMeta;
    try {
      // In the request's scope — the `~<scope>` segment or the token's binding
      // (`multi-site.md` decision 14) — and `default` with no `sites`.
      story = await createStory(
        bindings.db,
        { ...body, type, schemaId: brand.schemaId, site: requestScope(c, rt) ?? undefined },
        brand.types,
      );
    } catch (e) {
      rethrow(e);
    }

    const actor = actorString(c.var.actor);
    await brand.publishDeps(bindings, hookCtx(c)).hooks?.run("created", { story, actor });

    try {
      await rt.stub(bindings, story.id).getOrInit(seeded);
    } catch {
      // The row is already committed, so success would be a lie and a 500 would
      // blame this server for a request that half-worked. Names the id, because
      // what the caller does next — retry the content, or delete the row —
      // depends on knowing it exists.
      throw new FolioError(
        "incomplete",
        `Document '${story.id}' was created, but its content could not be written. Retry with PUT /documents/${story.id}/content.`,
      );
    }

    return c.json(
      await payload(c, await requestUrls(c, rt), story, seeded, "draft", undefined),
      201,
    );
  });

  /**
   * Replace, or (by default) merge, a document's content.
   *
   * Read the draft, build the target, `diff`, commit. So an open editor receives
   * the delta and re-renders through the same per-keystroke machinery, the activity
   * trail says `token:<name>`, Cmd+Z undoes it, and an unchanged payload produces
   * zero mutations and writes nothing at all.
   *
   * `mode: 'merge'` is the default (the spec's resolved open question): absent
   * fields are left alone, which makes a partial payload safe and makes the whole
   * locale problem go away. `mode: 'replace'` is opt-in and is the only mode that
   * can discard content it was not told about — see `fromNested`.
   */
  app.put("/documents/:id/content", requireAccess<Env>(rt, EDIT), putContent);

  async function putContent(c: Context<FolioEnv<Env>>) {
    const body = await parseBody(c.req, ContentPutBody);
    const key = idempotencyKeyHeader(c.req.header("idempotency-key"));
    const bindings = c.var.bindings();
    const story = await load(c, idParam("id", c.req.param("id")), "write");
    const schema = brandOf(c).schema;
    const layer = await layerOption(c, rt, story);

    try {
      return c.json(
        await writeDocument(
          deps(c, bindings, story),
          (current) =>
            fromNested(body.content, schema, current, {
              mode: body.mode ?? "merge",
              ...layer,
            }),
          writeActor(c),
          key,
          layer.layer,
          // The membership check for a sourced select, between `diff` and `commitAll`.
          (mutations, current) => sourcedCheck(c, mutations, current),
        ),
      );
    } catch (e) {
      rethrow(e);
    }
  }

  /**
   * Targeted field writes: one `set` per field and nothing else.
   *
   * Skips the diff entirely, which is what a bulk price update wants — it never
   * touches structure, so it cannot reorder or remove a block by accident. `fields`
   * names the root blok (where a document's own metadata lives), `bloks` names any
   * other by uid, and `locale` scopes the whole request to one language.
   *
   * A uid this document does not have is **dropped rather than 404'd**: it is a
   * no-op by the mutation vocabulary's own rule, and the response reporting
   * `changed: 0` is the honest answer. 404 would turn a legitimate
   * concurrent-delete race into an error. A field whose value already equals what
   * is stored is dropped for the same reason — a write that changes nothing should
   * log nothing, or every no-op sync would leave the story reporting unpublished
   * changes.
   */
  app.patch("/documents/:id/fields", requireAccess<Env>(rt, EDIT), async (c) => {
    const body = await parseBody(c.req, FieldsPatchBody);
    const key = idempotencyKeyHeader(c.req.header("idempotency-key"));
    const bindings = c.var.bindings();
    const story = await load(c, idParam("id", c.req.param("id")), "write");

    const locale = body.locale;
    if (locale !== undefined && !isKnownLocale(rt.locales, locale)) {
      throw new FolioError("unsupported", `Unknown locale: ${locale}`);
    }

    const draft = await draftOf(c, rt)(story);
    const schema = brandOf(c).schema;
    const mutations: Mutation[] = [];
    const setsFor = (uid: string, fields: Record<string, unknown>, where: string) => {
      const blok = draft.bloks[uid];
      if (!blok) return;
      const def = schema[blok.type];
      for (const [name, value] of Object.entries(fields)) {
        const field = def?.fields[name];
        if (!field) {
          throw new FolioError("bad_request", `${where}.${name} is not a field of '${blok.type}'`);
        }
        if (field.kind === "blocks") {
          throw new FolioError(
            "bad_request",
            `${where}.${name} holds blocks, not a value — use PUT /content to change structure`,
          );
        }
        const shape = fieldShapeError(field, value);
        if (shape) throw new FolioError("bad_request", `${where}.${name} ${shape}`);

        const current = locale === undefined ? blok.data[name] : blok.i18n?.[locale]?.[name];
        if (deepEqual(current ?? null, (value ?? null) as Json)) continue;
        mutations.push(
          locale === undefined
            ? { t: "set", uid, field: name, value: value as Json }
            : { t: "set", uid, field: name, value: value as Json, locale },
        );
      }
    };

    setsFor(draft.root, body.fields ?? {}, "fields");
    for (const [i, entry] of (body.bloks ?? []).entries()) {
      setsFor(entry.uid, entry.fields, `bloks[${i}].fields`);
    }

    await sourcedCheck(c, mutations, draft);
    return c.json(await commitAll(deps(c, bindings, story).stub, mutations, writeActor(c), key));
  });

  /**
   * Row metadata: title, slug, parent, position. Deliberately not content — a
   * page's own title lives on its root block and is written through
   * `PATCH /fields`; this is the URL and the tree.
   *
   * `MANAGE` (publisher+), matching the admin's own gate and for the reason the
   * role table gives: all four of these change what URLs the site serves, which is
   * a publishing act even when nothing is published in the same breath.
   */
  app.patch(
    "/documents/:id",
    requireAccess<Env>(rt, MANAGE),
    fenceStory<Env>(rt, "write"),
    async (c) => {
      const id = idParam("id", c.req.param("id"));
      const body = await parseBody(c.req, StoryPatchBody);
      await fenceParent(c, rt, body.parentId);

      let next: StoryMeta;
      try {
        // `moveDocument` fires both hooks the admin's own PATCH fires, which is what
        // keeps a host hook from being able to tell which door a write came through.
        next = (await moveDocument(documentDeps(c), id, body, actorString(c.var.actor))).next;
      } catch (e) {
        rethrow(e);
      }

      return c.json(meta(await requestUrls(c, rt), next));
    },
  );

  /**
   * Delete a document, its descendants, their versions and their index rows.
   *
   * The same four-statement batch and the same purge-after-commit ordering the
   * admin's delete uses, comments and all — see `routes/stories.ts`. Reimplementing
   * either would mean two orderings to keep right.
   */
  app.delete(
    "/documents/:id",
    requireAccess<Env>(rt, MANAGE),
    fenceStory<Env>(rt, "write"),
    async (c) => {
      const target = idParam("id", c.req.param("id"));
      const redirect = c.req.query("redirect") !== "false";

      let found: Awaited<ReturnType<typeof deleteDocument>>;
      try {
        found = await deleteDocument(
          documentDeps(c),
          target,
          { redirect },
          actorString(c.var.actor),
        );
      } catch (e) {
        rethrow(e);
      }
      // A 404 where the admin's route answers `{ deleted: [] }`, and the difference is
      // deliberate: this is a contract with a script, and a script deleting an id that
      // is not there has a bug worth surfacing.
      if (!found) throw new FolioError("not_found", "Unknown document");

      return c.json({ deleted: found.deleted });
    },
  );

  /** Publish the draft. `publish()` does the work; this only translates. */
  app.post("/documents/:id/publish", requireAccess<Env>(rt, PUBLISH), async (c) => {
    const bindings = c.var.bindings();
    const story = await load(c, idParam("id", c.req.param("id")), "write");
    const result = await publish(
      brandOf(c).publishDeps(bindings, hookCtx(c)),
      story,
      actorString(c.var.actor),
    );
    return c.json(result);
  });

  /**
   * A named checkpoint of the draft.
   *
   * **`PUBLISH`, not `content:write`, and that is a deliberate narrowing of the
   * spec's route table.** A checkpoint publishes nothing, so `content:write` is
   * arguable — but the admin already gates the identical operation at `publisher`+
   * with the `publish` scope, and the same act being cheaper over the API than in
   * the editor is a hole rather than a feature. A token that needs to snapshot
   * before an import asks for `publish`, which it almost certainly wants anyway.
   */
  app.post("/documents/:id/versions", requireAccess<Env>(rt, PUBLISH), async (c) => {
    const bindings = c.var.bindings();
    const story = await load(c, idParam("id", c.req.param("id")), "write");
    const body = await parseOptionalBody(c.req, CheckpointBody);
    return c.json(
      await checkpoint(brandOf(c).publishDeps(bindings, hookCtx(c)), story, {
        label: body.label,
        actor: actorString(c.var.actor),
      }),
      201,
    );
  });

  /**
   * Take the document down. `unpublish()` (`../../publish.ts`) is idempotent —
   * unpublishing an already-unpublished document answers the existing timestamp
   * and writes nothing — so this route needs no guard of its own, matching the
   * admin's own `/story/:id/unpublish` (`routes/stories.ts:503`).
   *
   * `unpublish()` reports only the timestamp, not the row, so the response
   * re-loads it: cheaper than re-deriving the state transition `unpublish()`
   * already computed and threw away.
   */
  app.post("/documents/:id/unpublish", requireAccess<Env>(rt, PUBLISH), async (c) => {
    const bindings = c.var.bindings();
    const id = idParam("id", c.req.param("id"));
    const story = await load(c, id, "write");
    await unpublish(brandOf(c).publishDeps(bindings, hookCtx(c)), story, actorString(c.var.actor));
    return c.json({ story: meta(await requestUrls(c, rt), await load(c, id, "write")) });
  });

  /**
   * What is scheduled for one document: at most two rows (one per action), pending or
   * failed, soonest first. `READ`, like the admin's `GET /schedules?story=`. There is no
   * site-wide queue here on purpose (`scheduled-publishing.md`, Out of scope).
   */
  app.get("/documents/:id/schedules", requireAccess<Env>(rt, READ), async (c) => {
    const story = await load(c, idParam("id", c.req.param("id")), "read");
    const page = await listSchedules(c.var.bindings().db, { storyId: story.id, limit: 10 });
    return c.json({ schedules: page.rows });
  });

  /**
   * Schedule a publish or an unpublish, replacing whatever was pending for the same
   * document and action: the admin's `POST /story/:id/schedule` over the same
   * `setScheduleStatements`, with an `at` that may also be an ISO-8601 string with an
   * offset (`ScheduleApiBody`). A publish takes the draft **as it stands when the
   * schedule fires**, not as it stands now. `PUBLISH`, because scheduling a publish is
   * publishing with a delay.
   */
  app.post("/documents/:id/schedule", requireAccess<Env>(rt, PUBLISH), async (c) => {
    const bindings = c.var.bindings();
    const story = await load(c, idParam("id", c.req.param("id")), "write");
    const body = await parseBody(c.req, ScheduleApiBody);
    checkScheduleTime(body.at, Date.now());
    const { schedule, statements } = setScheduleStatements(bindings.db, {
      storyId: story.id,
      action: body.action,
      at: body.at,
      actor: actorString(c.var.actor),
    });
    await bindings.db.batch(statements);
    return c.json(schedule, 201);
  });

  /**
   * Cancel one action's schedule. `?action=` is required, as on the admin route: a
   * campaign window has two. Answers `{ deleted: n }` and does not 404 for nothing
   * scheduled or for a document that is gone, but a document outside the request's
   * scope is still refused.
   */
  app.delete(
    "/documents/:id/schedule",
    requireAccess<Env>(rt, PUBLISH),
    fenceStory<Env>(rt, "write", { absent: "pass" }),
    async (c) => {
      const id = idParam("id", c.req.param("id"));
      const action = scheduleActionQuery(c.req.query("action"));
      return c.json({ deleted: await clearSchedule(c.var.bindings().db, id, action) });
    },
  );

  /**
   * Copy a document (mirrors `routes/stories.ts:439`'s `/stories/:id/duplicate`).
   *
   * No `index?` in the body, though the spec's own first draft of this route
   * table had one: `duplicateDocument` (`../../documents.ts`) has no positioning
   * argument, and neither does the admin's own `StoryDuplicateBody`. A caller
   * wanting a specific position already has `PATCH /documents/:id` for a second
   * call — two requests, which is also what dragging a duplicated row is.
   */
  app.post("/documents/:id/duplicate", requireAccess<Env>(rt, CREATE), async (c) => {
    // The source may be anywhere in the chain and the copy lands in the request's scope
    // ("source in chain, copy in scope"): see `routes/stories.ts`.
    const story = await load(c, idParam("id", c.req.param("id")), "read");
    const body = await parseOptionalBody(c.req, StoryDuplicateBody);
    await fenceParent(c, rt, body.parentId);

    let created: StoryMeta;
    try {
      created = await duplicateDocument(
        documentDeps(c),
        story,
        { ...body, site: requestScope(c, rt) ?? DEFAULT_SITE },
        actorString(c.var.actor),
      );
    } catch (e) {
      rethrow(e);
    }

    return c.json({ document: meta(await requestUrls(c, rt), created) }, 201);
  });

  /**
   * Restore a version: read-diff-commit, with the version's document as the
   * target instead of a payload's — `writeDocument` (`../../write.ts:175`) is
   * `PUT /content` in three lines, and this is the same three lines.
   *
   * `getVersion`'s third argument is load-bearing, not optional
   * (`../../versions.ts:93`): a version stored under an earlier `schemaId` is
   * migrated on read, so `diff(live, target)` never reintroduces a pre-migration
   * field key. The object is assembled exactly as `routes/history.ts:70` already
   * does for the version-read route — reused, not rebuilt.
   *
   * A version naming a different `story_id` is refused with 400, not 404: the
   * version id is globally unique, so the lookup would succeed and the diff
   * would rewrite this document from a stranger's history — a caller error,
   * not a missing thing.
   */
  app.post("/documents/:id/restore", requireAccess<Env>(rt, EDIT), async (c) => {
    const id = idParam("id", c.req.param("id"));
    const body = await parseBody(c.req, RestoreBody);
    const key = idempotencyKeyHeader(c.req.header("idempotency-key"));
    const bindings = c.var.bindings();
    const story = await load(c, id, "write");

    const brand = brandOf(c);

    try {
      return c.json(
        await restoreVersion(
          deps(c, bindings, story),
          bindings.db,
          id,
          body.versionId,
          { migrations: brand.migrations, schema: brand.schema, typeOf: brand.typeOf },
          writeActor(c),
          (doc) =>
            checkpoint(brandOf(c).publishDeps(bindings, hookCtx(c)), story, {
              label: "before restore",
              actor: actorString(c.var.actor),
              doc,
            }),
          key,
          (await layerOption(c, rt, story)).layer,
        ),
      );
    } catch (e) {
      rethrow(e);
    }
  });

  return app;
}
