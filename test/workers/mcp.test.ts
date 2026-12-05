import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { blocks, defineBlock, select, text } from "../../src/core";
import { optionListKey } from "../../src/core/option-sources";
import type { NestedDoc } from "../../src/core/nested";
import type { DocumentType } from "../../src/core/schema";
import { singletonId } from "../../src/core/schema";
import type { AuthConfig, FolioBindings } from "../../src/server";
import { createFolio, magicLink } from "../../src/server";
import { SECURE_COOKIE } from "../../src/server/auth/cookie";
import type { Role, Scope } from "../../src/server/auth/roles";
import { createSession } from "../../src/server/auth/session";
import { createToken } from "../../src/server/auth/tokens";
import { createUser } from "../../src/server/auth/users";
import {
  HEADER_MISMATCH,
  MCP_PROTOCOL_VERSION,
  SUPPORTED_VERSIONS,
  UNSUPPORTED_PROTOCOL_VERSION,
} from "../../src/server/mcp/rpc";
import { ensureSingleton } from "../../src/server/stories";
import { STORY_STATE } from "../../src/server/validate";
import pkg from "../../package.json";

/**
 * `{base}/mcp` over real workerd, real D1 and real Durable Objects
 * (`../../docs/specs/platform/mcp-server.md` phase 3).
 *
 * Its own `createFolio` with providers configured, for the reason
 * `api.test.ts`'s header gives: every scope filter here is only observable under
 * `auth: 'session'`, because every gate short-circuits under `auth: 'open'`.
 * A second instance runs `auth: 'open'` precisely to assert that short-circuit,
 * and a third runs `mcp: false`.
 *
 * The **token is named `claude`** rather than `importer`, because
 * `token:<name>` in `versions.actor` is a spec requirement rather than a detail.
 */

const ORIGIN = "https://mcp.test";
const BASE = `${ORIGIN}/folio`;
const MCP = `${BASE}/mcp`;

const hero = defineBlock({
  name: "mcpHero",
  label: "Hero",
  summary: "heading",
  fields: { heading: text() },
  render: () => null,
});

const pageRoot = defineBlock({
  name: "mcpPage",
  label: "Page",
  summary: "title",
  fields: { title: text({ indexed: true }), body: blocks({ allow: ["mcpHero"] }) },
  render: () => null,
});

/** Unrouted (`document-types.md` decision 2): `preview_document`'s "nothing to
 * render" edge case, since a record has no `draftUrl` and no bare preview. */
const productRoot = defineBlock({
  name: "mcpProduct",
  label: "Product",
  fields: {
    sku: text(),
    // A sourced select, so `patch_fields` and `write_content` can show decision 20's refusals.
    catalogue: select({ optionsFrom: { source: "catalogue" } }),
  },
  render: () => null,
});

/** What the `catalogue` option source answers; `catalogueDown` makes its load throw. */
let catalogueDown = false;

/** `preview_document`'s fallback URL for a declared global — the one that
 * needed phase 4's `?mode=draft` fix on `/preview/global/:name`. */
const settingsRoot = defineBlock({
  name: "mcpSettings",
  label: "Settings",
  fields: { tagline: text() },
  render: () => null,
});

const settingsType: DocumentType = {
  name: "mcpSettingsType",
  label: "Settings",
  kind: "singleton",
  root: "mcpSettings",
};

const types: DocumentType[] = [
  { name: "mcpPageType", label: "Page", kind: "page", root: "mcpPage", default: true },
  { name: "mcpProductType", label: "Product", kind: "record", root: "mcpProduct" },
  settingsType,
];

const bindings = (e: Cloudflare.Env): FolioBindings => ({
  db: e.DB,
  story: e.STORY,
  media: e.MEDIA,
  images: e.IMAGES,
});

const auth: AuthConfig<Cloudflare.Env> = {
  providers: [magicLink<Cloudflare.Env>({ send: () => {} })],
};

/**
 * Every publish fires this, and it is **not** in `hooks.await` — so
 * `createHookRunner` hands it to `ctx.waitUntil`. That is the whole apparatus
 * the `ExecutionContext` assertion below needs: the purge itself is an internal
 * awaited hook and cannot be observed, and Workers Cache is not simulated by
 * miniflare at all, so the *hook* is what a test can watch.
 */
const publishedIds: string[] = [];

function build(over: { mode?: AuthConfig<Cloudflare.Env> | "open"; mcp?: boolean } = {}) {
  return createFolio<Cloudflare.Env>({
    blocks: [pageRoot, hero, productRoot, settingsRoot],
    types,
    bindings,
    basePath: "/folio",
    auth: over.mode ?? auth,
    route: (p) => (p ? `/${p}` : "/"),
    // `preview_document`'s no-binding path renders the draft's HTML
    // (`renderDraftHtml` in `mcp/shot.ts`), and `previewPage` refuses to run
    // at all without this configured (`validateAssets`) — the same
    // requirement any host has, not something the tool adds.
    assets: { admin: "/mcp-admin.js", preview: "/mcp-preview.js" },
    optionSources: {
      catalogue: {
        label: "Catalogue",
        load: () => {
          if (catalogueDown) throw new Error("https://shop.example/?key=SECRET");
          return [{ value: "sku_1", label: "Classic tee" }];
        },
      },
    },
    hooks: {
      published: async (e) => {
        // Deliberately asynchronous: a hook that resolves on the microtask queue
        // is one whose completion depends on `waitUntil` having been reached.
        await Promise.resolve();
        publishedIds.push(e.story.id);
      },
    },
    ...(over.mcp === undefined ? {} : { mcp: over.mcp }),
  });
}

const folio = build();
const open = build({ mode: "open" });
const off = build({ mcp: false });

function call(path: string, init?: RequestInit, on = folio, ctx = createExecutionContext()) {
  return on.handle(new Request(path, init), env, ctx) as Promise<Response>;
}

/** A token with these scopes, named `claude`, and the header to send it with. */
async function tokenFor(...scopes: Scope[]) {
  const { token } = await createToken(env.DB, { name: "claude", scopes });
  return { authorization: `Bearer ${token}` };
}

let people = 0;

async function cookieFor(role: Role) {
  const user = await createUser(env.DB, {
    email: `${role}${people++}@example.com`,
    name: role,
    role,
  });
  const session = await createSession(env.DB, user.id);
  return { cookie: `${SECURE_COOKIE}=${session.token}` };
}

/* ---------------------------------------------------------------- the wire --- */

interface RpcAnswer<T = unknown> {
  jsonrpc: string;
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

let nextId = 0;

/**
 * The request metadata revision `2026-07-28` requires on every POST: the revision
 * itself, the mirrored method, and the mirrored tool name for a `tools/call`.
 *
 * Derived here rather than written per test so that the forty-odd cases below go on
 * exercising tools rather than headers — and so the handful of tests that mean to
 * break one header do it through `call()` directly, where the absence is visible.
 */
function wireHeaders(method: string, params: Record<string, unknown>): Record<string, string> {
  const name = params.name;
  return {
    "content-type": "application/json",
    "mcp-protocol-version": MCP_PROTOCOL_VERSION,
    "mcp-method": method,
    ...(method === "tools/call" && typeof name === "string" ? { "mcp-name": name } : {}),
  };
}

async function rpc<T>(
  method: string,
  params: Record<string, unknown> = {},
  init: {
    headers?: Record<string, string>;
    on?: ReturnType<typeof build>;
    ctx?: ExecutionContext;
    /** Expected HTTP status. 200 unless a test is about a status that is not. */
    status?: number;
  } = {},
): Promise<RpcAnswer<T>> {
  const res = await call(
    MCP,
    {
      method: "POST",
      headers: { ...wireHeaders(method, params), ...(init.headers ?? {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }),
    },
    init.on ?? folio,
    init.ctx ?? createExecutionContext(),
  );
  // Asserted rather than merely returned: the status is protocol-significant now,
  // so a tool call that starts answering 400 should fail here and not silently.
  expect(res.status).toBe(init.status ?? 200);
  return (await res.json()) as RpcAnswer<T>;
}

interface ToolResult {
  content: { type: string; text: string }[];
}

const listed = async (headers?: Record<string, string>, on?: ReturnType<typeof build>) =>
  (
    await rpc<{ tools: { name: string; description: string }[] }>("tools/list", {}, { headers, on })
  ).result!.tools.map((tool) => tool.name);

/** A tool call, with its JSON payload already unwrapped when it succeeded. */
async function callTool<T>(
  name: string,
  args: Record<string, unknown>,
  headers?: Record<string, string>,
  ctx?: ExecutionContext,
): Promise<{ value?: T; error?: { code: number; message: string } }> {
  const answer = await rpc<ToolResult>("tools/call", { name, arguments: args }, { headers, ctx });
  if (answer.error) return { error: answer.error };
  return { value: JSON.parse(answer.result!.content[0]!.text) as T };
}

/** A routed page, created with `content:write`, and the token that made it —
 * shared by `tools/call` and `preview_document` below, both of which need a
 * document with a `draftUrl` to work against. */
const created = async (title = "Pricing") => {
  const headers = await tokenFor("content:write");
  const answer = await callTool<{ id: string }>(
    "create_document",
    { title, content: { type: "mcpPage", fields: { title, body: [] } } },
    headers,
  );
  return { id: answer.value!.id, headers };
};

const READS = [
  "get_schema",
  "search_documents",
  "query_documents",
  "get_document",
  "check_document",
  "list_versions",
  "list_schedules",
  "list_field_options",
];
/**
 * `READS` plus `preview_document` — the one tool whose own `need` is
 * `READ_DRAFT`, not `READ`. `IMPLIES` (`auth/roles.ts`) grants
 * `content:read:draft` from `content:write`, `publish` and `admin` as well as
 * from itself, and a session role reaches it too (`READ_DRAFT.role` is the same
 * `'viewer'` minimum `READ` declares) — so every case below except plain
 * `content:read` sees it.
 */
const READS_DRAFT = [...READS, "preview_document"];

beforeEach(async () => {
  publishedIds.length = 0;
  await env.DB.batch([
    env.DB.prepare("delete from sessions"),
    env.DB.prepare("delete from api_tokens"),
    env.DB.prepare("delete from users"),
    env.DB.prepare("delete from versions"),
    env.DB.prepare("delete from content_index"),
    env.DB.prepare("delete from content_refs"),
    env.DB.prepare("delete from stories"),
  ]);
});

/* ---------------------------------------------------------------- discovery --- */

describe("server/discover", () => {
  /**
   * **Succeeds with no credential, and that is deliberate.** An MCP client probes
   * before it is configured, and a 401 at discovery presents as "the server is
   * broken" rather than "the token is missing".
   *
   * The identity carries the real package version, read here from `package.json`
   * itself: `folio upgrade --url` clears a `requiresDeployed` gate from it, and the
   * constant it used to be (`0.0.0`) cleared nothing.
   */
  it("answers an unauthenticated probe with versions, capabilities and identity", async () => {
    const answer = await rpc<{
      resultType: string;
      supportedVersions: string[];
      capabilities: { tools: unknown };
      instructions: string;
      _meta: Record<string, { name: string; version: string }>;
    }>("server/discover");

    expect(answer.error).toBeUndefined();
    expect(answer.result?.resultType).toBe("complete");
    expect(answer.result?.supportedVersions).toEqual([...SUPPORTED_VERSIONS]);
    expect(answer.result?.capabilities).toEqual({ tools: {} });
    expect(answer.result?._meta["io.modelcontextprotocol/serverInfo"]).toEqual({
      name: "folio",
      version: pkg.version,
    });
  });

  /**
   * Optional in the spec and deliberately used: `instructions` is the only place a
   * server addresses the model in prose rather than through one tool's description,
   * and the two facts that hold across every tool live nowhere else.
   */
  it("tells the model the list is already scope-filtered and that writes are live", async () => {
    const answer = await rpc<{ instructions: string }>("server/discover");
    expect(answer.result?.instructions).toContain("filtered");
    expect(answer.result?.instructions).toContain("undoable");
    // Spec 40: a pointer at the guidance and the check, and nothing of any guide.
    expect(answer.result?.instructions).toContain("call check_document");
    expect(answer.result?.instructions).toContain("get_schema’s `writing`");
  });

  /**
   * A deployment with no `sites` has one scope and nothing to say about it: the
   * scoped-session sentence (`multi-brand.md` decision 19) is a multi-site addition,
   * so the text ends where it always did.
   */
  it("adds no scope sentence on a deployment with no sites", async () => {
    const answer = await rpc<{ instructions: string }>("server/discover");
    expect(answer.result?.instructions).not.toContain("scoped to");
    expect(
      answer.result?.instructions.endsWith(
        "then call check_document and fix what it reports before publishing.",
      ),
    ).toBe(true);
  });

  /**
   * **The cache hints are required, and promise nothing.** `DiscoverResult` and
   * `ListToolsResult` are both `CacheableResult` in the `2026-07-28` schema, and a
   * strict client refused `tools/list` while they were omitted. `0` is
   * "immediately stale"; `private` because the tool list varies by credential,
   * and because discovery declaring itself shareable across callers would be
   * broken by the first capability that depends on who is asking.
   */
  it("declares ttlMs 0 and a private cacheScope on discovery and the tool list", async () => {
    const headers = await tokenFor("content:read");
    for (const answer of [
      await rpc<Record<string, unknown>>("server/discover"),
      await rpc<Record<string, unknown>>("tools/list"),
      await rpc<Record<string, unknown>>("tools/list", {}, { headers }),
    ]) {
      expect(answer.result?.ttlMs).toBe(0);
      expect(answer.result?.cacheScope).toBe("private");
    }
  });

  /** The honest answer to "what may I do" with nothing presented: nothing. */
  it("offers no tools at all to an unauthenticated caller", async () => {
    expect(await listed()).toEqual([]);
  });

  /**
   * Liveness, answered without a credential like discovery above it. MCP requires a
   * receiver to answer `ping` promptly; a client that keepalives reads a `-32601` as
   * a dead peer and drops the connection, which for a hosted client nobody here can
   * patch is the most expensive way to be almost right.
   */
  it("answers ping, with or without a credential", async () => {
    expect((await rpc("ping")).result).toEqual({ resultType: "complete" });
    expect((await rpc("ping", {}, { headers: await tokenFor("content:read") })).result).toEqual({
      resultType: "complete",
    });
  });

  /**
   * **Every result carries `resultType`, not just discovery's.** A `2026-07-28`
   * client MUST reject a result without it — the absent-means-complete bridge is
   * for earlier-revision servers — and one strict client refused `tools/list`
   * while this was set on `server/discover` alone.
   */
  it("stamps resultType on the result of every method", async () => {
    const { id, headers } = await created();
    const answers = [
      await rpc<{ resultType: string }>("server/discover"),
      await rpc<{ resultType: string }>("ping"),
      await rpc<{ resultType: string }>("tools/list", {}, { headers }),
      await rpc<{ resultType: string }>(
        "tools/call",
        { name: "get_document", arguments: { id, status: "draft" } },
        { headers },
      ),
    ];
    for (const answer of answers) {
      expect(answer.error).toBeUndefined();
      expect(answer.result?.resultType).toBe("complete");
    }
  });

  it("answers a notification with 202 and no body", async () => {
    const res = await call(MCP, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  /**
   * `2026-07-28` removed the GET stream *and* protocol-level sessions, so both
   * verbs of the older transport are refused. DELETE is how a session used to be
   * terminated, and there has never been one here to terminate.
   */
  it("refuses a GET and a DELETE with 405 and Allow: POST", async () => {
    for (const method of [undefined, "DELETE"]) {
      const res = await call(MCP, method ? { method } : undefined);
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });

  /**
   * The older transport's session header is **ignored**, not honoured and not
   * refused — and nothing is ever echoed back, because a modern server mints no
   * session ids at all.
   */
  it("ignores Mcp-Session-Id and Last-Event-ID without echoing a session", async () => {
    const res = await call(MCP, {
      method: "POST",
      headers: {
        ...wireHeaders("ping", {}),
        "mcp-session-id": "pretend-session",
        "last-event-id": "42",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBeNull();
  });
});

/* ------------------------------------------------------- the transport rules --- */

describe("request metadata, over the wire", () => {
  /** Post a body with exactly these headers and nothing added. */
  const raw = (body: unknown, headers: Record<string, string>) =>
    call(MCP, { method: "POST", headers, body: JSON.stringify(body) });

  /**
   * A Legacy client's opening message. It cannot work — there is no handshake to
   * answer — and the refusal has one job: name the versions that would work, since
   * a Legacy client has no fall-forward and this is the only diagnostic its user
   * will see. A *dual-era* client reads the same recognised modern error and retries
   * as modern instead of falling back.
   */
  it("refuses initialize on a 400, naming the supported revisions", async () => {
    const res = await raw(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { "content-type": "application/json" },
    );
    expect(res.status).toBe(400);
    const answer = (await res.json()) as RpcAnswer;
    expect(answer.error?.code).toBe(UNSUPPORTED_PROTOCOL_VERSION);
    expect(answer.error?.data).toEqual({
      supported: [...SUPPORTED_VERSIONS],
      requested: "2025-06-18",
    });
  });

  it("refuses a POST with no MCP-Protocol-Version header", async () => {
    const res = await raw(
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { "content-type": "application/json", "mcp-method": "ping" },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as RpcAnswer).error?.code).toBe(HEADER_MISMATCH);
  });

  it("refuses the revision it used to answer, listing the one it does", async () => {
    const res = await raw(
      { jsonrpc: "2.0", id: 1, method: "ping" },
      {
        "content-type": "application/json",
        "mcp-protocol-version": "2025-06-18",
        "mcp-method": "ping",
      },
    );
    expect(res.status).toBe(400);
    const answer = (await res.json()) as RpcAnswer;
    expect(answer.error?.code).toBe(UNSUPPORTED_PROTOCOL_VERSION);
    expect(answer.error?.data).toEqual({
      supported: [...SUPPORTED_VERSIONS],
      requested: "2025-06-18",
    });
  });

  it("refuses a Mcp-Method header that disagrees with the body", async () => {
    const res = await raw(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      {
        "content-type": "application/json",
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        "mcp-method": "ping",
      },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as RpcAnswer).error?.code).toBe(HEADER_MISMATCH);
  });

  it("requires Mcp-Name on a tools/call", async () => {
    const res = await raw(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_schema" } },
      {
        "content-type": "application/json",
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        "mcp-method": "tools/call",
      },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as RpcAnswer).error?.code).toBe(HEADER_MISMATCH);
  });

  /**
   * 404 rather than a 200 carrying the error, because the status is how a client
   * separates "this endpoint does not implement that" from a 404 served by
   * something that is not an MCP endpoint at all.
   */
  it("answers an unimplemented method with 404 and -32601", async () => {
    const answer = await rpc("resources/list", {}, { status: 404 });
    expect(answer.error?.code).toBe(-32601);
  });
});

/* -------------------------------------------------------------- tools/list --- */

describe("tools/list", () => {
  it("content:read — the reads, and no write, publish, delete or draft preview", async () => {
    const offered = await listed(await tokenFor("content:read"));
    expect(offered).toEqual(READS);
    expect(offered).not.toContain("preview_document");
  });

  /**
   * **`preview_document` needs the draft scope, not plain `content:read`.**
   * `IMPLIES` is spelled out rather than derived from a chain, so this is the
   * one place a token actually exercises the direction that matters: holding
   * `content:read:draft` reaches it, holding only `content:read` does not.
   */
  it("content:read:draft adds preview_document to the same reads", async () => {
    const offered = await listed(await tokenFor("content:read:draft"));
    expect(offered).toEqual(READS_DRAFT);
  });

  it("content:write — the writes appear, delete_document does not", async () => {
    const offered = await listed(await tokenFor("content:write"));
    expect(offered).toContain("write_content");
    expect(offered).toContain("restore_version");
    expect(offered).toContain("preview_document");
    expect(offered).not.toContain("delete_document");
    expect(offered).not.toContain("publish_document");
  });

  it("publish — publish, unpublish and the draft preview, and no content write", async () => {
    const offered = await listed(await tokenFor("publish"));
    expect(offered).toEqual([
      ...READS_DRAFT,
      "publish_document",
      "unpublish_document",
      "schedule_document",
      "cancel_schedule",
    ]);
  });

  /** `IMPLIES` grants `assets:write` no content access at all, which is why it is
   * a separate scope rather than a rung on a ladder. */
  it("assets:write — the three asset tools and nothing else", async () => {
    expect(await listed(await tokenFor("assets:write"))).toEqual([
      "create_upload",
      "upload_asset",
      "update_asset",
    ]);
  });

  it("admin — every tool, including delete_document", async () => {
    const offered = await listed(await tokenFor("admin"));
    expect(offered).toContain("delete_document");
    expect(offered).toHaveLength(23);
  });

  /**
   * A session cookie reaches here too, and a `UserActor` is filtered by role
   * through the same `Access` pair with no special case. `preview_document`'s
   * `READ_DRAFT.role` is the same `'viewer'` minimum `READ` declares, so a
   * role check cannot hold it back from a viewer the way a scope check holds
   * it back from a plain `content:read` token.
   */
  it("filters a session cookie by role, with no special case", async () => {
    expect(await listed(await cookieFor("viewer"))).toEqual(READS_DRAFT);
    const publisher = await listed(await cookieFor("publisher"));
    expect(publisher).toContain("publish_document");
    expect(publisher).not.toContain("delete_document");
  });

  /**
   * **`auth: 'open'` offers every tool**, exactly as `/api/v1` already answers
   * every request: every route gate short-circuits on the mode, so filtering
   * here would advertise a restriction that does not exist. An open deployment
   * has no access control by choice, and MCP is not the place to invent some.
   */
  it("offers every tool on an open deployment, with no credential at all", async () => {
    expect(await listed(undefined, open)).toHaveLength(23);
  });

  /** Names the site's own declared types, which is a bounded list of strings
   * rather than their fields (decision 7). */
  it("names the declared document types and blocks in the descriptions", async () => {
    const answer = await rpc<{ tools: { name: string; description: string }[] }>(
      "tools/list",
      {},
      { headers: await tokenFor("content:write") },
    );
    const byName = new Map(answer.result!.tools.map((t) => [t.name, t.description]));
    expect(byName.get("create_document")).toContain(
      "Declared document types: mcpPageType, mcpProductType, mcpSettingsType.",
    );
    expect(byName.get("write_content")).toContain("mcpHero");
    expect(byName.get("write_content")).toContain("mcpPage");
    // The *names*, never the fields — those come from get_schema.
    expect(byName.get("write_content")).not.toContain("heading");
  });
});

/* -------------------------------------------------------------- tools/call --- */

describe("tools/call", () => {
  it("dispatches a read to its v1 route and answers the route’s own JSON", async () => {
    const { id, headers } = await created();
    const answer = await callTool<{ id: string; source: string; content: NestedDoc }>(
      "get_document",
      { id, status: "draft" },
      headers,
    );
    expect(answer.value?.id).toBe(id);
    expect(answer.value?.source).toBe("draft");
    expect(answer.value?.content.fields.title).toBe("Pricing");
  });

  /**
   * The attribution requirement: a token named `claude` produces `token:claude`
   * in `versions.actor`, in the object's log and in the activity trail — not the
   * person who minted the token.
   */
  it("writes and publishes as token:<name>", async () => {
    const { id, headers: write } = await created();

    const wrote = await callTool<{ changed: number }>(
      "write_content",
      {
        id,
        content: {
          type: "mcpPage",
          fields: { title: "Pricing", body: [{ type: "mcpHero", fields: { heading: "Plans" } }] },
        },
      },
      write,
    );
    expect(wrote.value?.changed).toBeGreaterThan(0);

    const published = await callTool<{ publishedAt: number }>(
      "publish_document",
      { id },
      await tokenFor("publish"),
    );
    expect(published.error).toBeUndefined();

    const row = await env.DB.prepare("select actor from versions where story_id = ?")
      .bind(id)
      .first<{ actor: string }>();
    expect(row?.actor).toBe("token:claude");

    const trail = await call(`${BASE}/api/story/${id}/activity`, {
      headers: await cookieFor("admin"),
    });
    const entries = (await trail.json()) as { rows: { actor: string }[] };
    expect(entries.rows.map((r) => r.actor)).toContain("token:claude");
  });

  /**
   * **The refusal is the v1 route's own `forbidden`, not a check the MCP layer
   * invented** — which is why `tools/call` looks a tool up over the whole table
   * rather than over the filtered list. The proof is the message: `refusalOf`
   * names the missing scope, and nothing in `server/routes/mcp.ts` can produce
   * that sentence.
   */
  it("lets the route refuse a tool the token’s scopes exclude", async () => {
    const { id } = await created();
    const answer = await callTool(
      "write_content",
      { id, content: { type: "mcpPage", fields: { title: "Nope" } } },
      await tokenFor("content:read"),
    );
    expect(answer.error?.code).toBe(-32603);
    expect(answer.error?.message).toBe("This token is missing the 'content:write' scope.");
  });

  /**
   * `check_document` (`authoring-guidance.md` decision 12): the draft by default,
   * refused by the route itself for a token that cannot read drafts, which is
   * offered the tool all the same and gets the published snapshot on request.
   */
  it("checks a draft through check_document, and lets the route refuse a draft to content:read", async () => {
    const { id, headers } = await created();
    const report = await callTool<{
      source: string;
      findings: { check: string; uid: string; field: string | null }[];
    }>("check_document", { id }, headers);
    expect(report.value?.source).toBe("draft");
    expect(report.value?.findings).toEqual([]);

    const reader = await tokenFor("content:read");
    expect(await listed(reader)).toContain("check_document");
    const refused = await callTool("check_document", { id }, reader);
    expect(refused.error?.message).toBe("This token is missing the 'content:read:draft' scope.");
    await callTool("publish_document", { id }, await tokenFor("publish"));
    const published = await callTool<{ source: string }>(
      "check_document",
      { id, status: "published" },
      reader,
    );
    expect(published.value?.source).toBe("published");
  });

  /**
   * The schedule tools over their v1 routes: an ISO string with an offset and epoch
   * milliseconds name the same instant, the row records `token:<name>`, and the read
   * tool shows what is pending until the cancel removes it.
   */
  it("schedules from an offset timestamp or epoch ms, lists it, and cancels one action", async () => {
    const { id } = await created();
    const publisher = await tokenFor("publish");
    const instant = Date.now() + 3 * 86_400_000;
    // Whole seconds, so the ISO form round-trips exactly.
    const at = Math.floor(instant / 1000) * 1000;
    const iso = new Date(at).toISOString().replace("Z", "+00:00");

    const set = await callTool<{ action: string; at: number; status: string; actor: string }>(
      "schedule_document",
      { id, action: "publish", at: iso },
      publisher,
    );
    expect(set.error).toBeUndefined();
    expect([set.value?.action, set.value?.at, set.value?.status, set.value?.actor]).toEqual([
      "publish",
      at,
      "pending",
      "token:claude",
    ]);

    const later = at + 86_400_000;
    await callTool("schedule_document", { id, action: "unpublish", at: later }, publisher);
    const listedRows = await callTool<{ schedules: { action: string; at: number }[] }>(
      "list_schedules",
      { id },
      await tokenFor("content:read"),
    );
    expect(listedRows.value?.schedules.map((s) => [s.action, s.at])).toEqual([
      ["publish", at],
      ["unpublish", later],
    ]);

    const cancelled = await callTool<{ deleted: number }>(
      "cancel_schedule",
      { id, action: "publish" },
      publisher,
    );
    expect(cancelled.value?.deleted).toBe(1);
    const left = await callTool<{ schedules: { action: string }[] }>(
      "list_schedules",
      { id },
      publisher,
    );
    expect(left.value?.schedules.map((s) => s.action)).toEqual(["unpublish"]);
  });

  it("refuses a time with no offset, a time in the past and a non-publisher, writing nothing", async () => {
    const { id, headers } = await created();
    const publisher = await tokenFor("publish");
    const future = new Date(Date.now() + 86_400_000).toISOString().slice(0, 19);
    const bare = await callTool(
      "schedule_document",
      { id, action: "publish", at: future },
      publisher,
    );
    expect(bare.error?.message).toMatch(/offset/);
    const past = await callTool(
      "schedule_document",
      { id, action: "publish", at: Date.now() - 60_000 },
      publisher,
    );
    expect(past.error?.message).toMatch(/must be in the future/);
    const writer = await callTool(
      "schedule_document",
      { id, action: "publish", at: Date.now() + 86_400_000 },
      headers,
    );
    expect(writer.error?.message).toBe("This token is missing the 'publish' scope.");
    expect(
      await env.DB.prepare("select count(*) as n from schedules where story_id = ?")
        .bind(id)
        .first<{ n: number }>(),
    ).toEqual({ n: 0 });
  });

  /**
   * `delete_document` is the **one** exception, because its `admin` requirement
   * is stricter than its route's `content:write` — so the MCP layer has to make
   * that check itself, and the document must survive.
   */
  it("refuses delete_document below admin, and leaves the document there", async () => {
    const { id, headers } = await created();
    const answer = await callTool("delete_document", { id }, headers);
    expect(answer.error?.code).toBe(-32603);
    expect(answer.error?.message).toBe("This token is missing the 'admin' scope.");

    const still = await env.DB.prepare("select id from stories where id = ?").bind(id).first();
    expect(still).toBeTruthy();
  });

  it("deletes with an admin token, which is the narrowing’s other half", async () => {
    const { id } = await created();
    const answer = await callTool<{ deleted: string[] }>(
      "delete_document",
      { id },
      await tokenFor("admin"),
    );
    expect(answer.value?.deleted).toEqual([id]);
  });

  /**
   * The validation loop the library already has: `fromNested` refuses the
   * payload, `NestedError` names the path, and `rethrow` maps it to
   * `bad_request` — which is JSON-RPC's *invalid params*. The message travels
   * verbatim, because that is what an agent learns the schema from.
   */
  it("answers a refused payload with the field error, having written nothing", async () => {
    const { id, headers } = await created();

    const wrongType = await callTool(
      "write_content",
      {
        id,
        content: {
          type: "mcpPage",
          fields: { body: [{ type: "mcpHero", fields: { heading: 42 } }] },
        },
      },
      headers,
    );
    expect(wrongType.error?.code).toBe(-32602);
    expect(wrongType.error?.message).toBe("body[0].fields.heading must be a string");

    const undeclared = await callTool(
      "write_content",
      {
        id,
        content: {
          type: "mcpPage",
          fields: { body: [{ type: "mcpHero", fields: { headng: "typo" } }] },
        },
      },
      headers,
    );
    expect(undeclared.error?.code).toBe(-32602);
    // Names the block *and* the field, which is the point of the refusal.
    expect(undeclared.error?.message).toBe("body[0].fields.headng is not a field of 'mcpHero'");

    // Nothing landed: the draft still holds no hero at all.
    const after = await callTool<{ content: NestedDoc }>(
      "get_document",
      { id, status: "draft" },
      headers,
    );
    expect(after.value?.content.fields.body).toEqual([]);
  });

  it("answers an unknown tool name with invalid params, naming it", async () => {
    const answer = await rpc("tools/call", { name: "drop_database", arguments: {} });
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toBe("No such tool: 'drop_database'.");
  });

  it("refuses a call with no tool name", async () => {
    const answer = await rpc("tools/call", { arguments: {} });
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toContain('"name" must name a tool');
  });

  it("reports a missing path argument as invalid params", async () => {
    const answer = await rpc(
      "tools/call",
      {
        name: "get_document",
        arguments: {},
      },
      { headers: await tokenFor("content:read") },
    );
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toBe("id is required");
  });
});

/* ---------------------------------------------------------- preview_document --- */

/**
 * `preview_document` (`../../docs/specs/platform/mcp-server.md` decisions 5,
 * 5a, phase 5) — every path that does not need an image, which is everything
 * except the image itself. This fixture's `bindings` declares no `browser`, so
 * every call here takes the no-binding shape of the answer — the only one a
 * workerd test, or a local dev server, can ever reach (`shot.ts`'s own header
 * comment).
 */
describe("preview_document", () => {
  interface PreviewContent {
    type: string;
    text?: string;
    data?: string;
    mimeType?: string;
  }

  const preview = (args: Record<string, unknown>, headers?: Record<string, string>) =>
    rpc<{ content: PreviewContent[] }>(
      "tools/call",
      { name: "preview_document", arguments: args },
      { headers },
    );

  /**
   * **The default path against a local dev server, stated as an acceptance
   * criterion rather than inferred**: no `browser` binding answers the draft
   * URL and the rendered HTML instead of an image, says plainly why, and is
   * not a JSON-RPC error — `answer.error` has to be `undefined`, not merely
   * unchecked.
   */
  it("answers the draft URL and rendered HTML with no browser binding, and does not fail", async () => {
    const { id, headers } = await created();
    const answer = await preview({ id }, headers);
    expect(answer.error).toBeUndefined();

    const content = answer.result!.content;
    expect(content).toHaveLength(2);
    expect(content[0]!.type).toBe("text");
    expect(content[0]!.text).toContain("No `browser` binding is configured");
    expect(content[0]!.text).toContain("_folio=draft");
    expect(content[1]!.type).toBe("text");
    // The second item is the rendered draft HTML itself, not a description of it.
    expect(content[1]!.text).toContain("Pricing");
  });

  it("answers not_found for an unknown document id", async () => {
    const answer = await preview(
      { id: "sto_does_not_exist" },
      await tokenFor("content:read:draft"),
    );
    expect(answer.error?.message).toBe("Unknown document");
  });

  /**
   * A record has no `draftUrl` and no bare global preview — nothing to render
   * at all — so the tool says so in one text item rather than answering an
   * empty image or an error the caller has to guess the meaning of.
   */
  it("says a record has no page to render, rather than erroring", async () => {
    const headers = await tokenFor("content:write");
    const { value } = await callTool<{ id: string }>(
      "create_document",
      {
        title: "Widget",
        type: "mcpProductType",
        content: { type: "mcpProduct", fields: { sku: "W-1" } },
      },
      headers,
    );
    const answer = await preview({ id: value!.id }, headers);
    expect(answer.error).toBeUndefined();
    expect(answer.result!.content).toHaveLength(1);
    expect(answer.result!.content[0]!.text).toContain("no page of its own");
  });

  /**
   * **A `blok` absent from the document names the uid, rather than an empty
   * image.** An empty image and a component-returning block that renders no
   * uid are indistinguishable from the outside, and the two have opposite
   * fixes — this is the half of that distinction a no-binding test can still
   * cover, since it happens before any capture is attempted.
   */
  it("names a blok uid absent from the document, not an empty image", async () => {
    const { id, headers } = await created();
    const answer = await preview({ id, blok: "not_a_real_uid" }, headers);
    expect(answer.error).toBeUndefined();
    const content = answer.result!.content;
    expect(content).toHaveLength(1);
    expect(content[0]!.text).toContain("not_a_real_uid");
    expect(content[0]!.text).toContain("get_document");
  });

  /**
   * **This is the fallback URL decision 5a names for a declared global**, and
   * the one phase 4's review found still pointed at the editing chrome before
   * `editor.ts`'s `?mode=draft` fix. `ensureSingleton` stands in for the
   * "first access creates the row" step `/preview/global/:name` itself does —
   * a test reaching straight for `storyById` would otherwise 404 before ever
   * exercising `chooseTarget`'s global branch.
   */
  it("targets the bare global preview, in draft mode, for a singleton", async () => {
    await ensureSingleton(env.DB, settingsType, null);
    const id = singletonId(settingsType);
    const answer = await preview({ id }, await tokenFor("content:read:draft"));
    expect(answer.error).toBeUndefined();
    expect(answer.result!.content[0]!.text).toContain("/preview/global/mcpSettingsType?mode=draft");
  });
});

/* ------------------------------------------------- building the sub-request --- */

describe("the sub-request the table builds", () => {
  it("sends query parameters, including the flag spelling `count` needs", async () => {
    const headers = await tokenFor("content:write");
    for (const title of ["Alpha", "Beta"]) {
      await callTool("create_document", { title }, headers);
    }

    const page = await callTool<{
      rows: { title: string }[];
      total?: number;
      cursor: string | null;
    }>("search_documents", { q: "alpha", count: true }, headers);
    expect(page.value?.rows.map((r) => r.title)).toEqual(["Alpha"]);
    expect(page.value?.total).toBe(1);

    // `routed` is a boolean argument whose route reads the string, so this also
    // pins that `String(false)` is what `?routed=` accepts.
    const records = await callTool<{ rows: unknown[] }>(
      "search_documents",
      { routed: false },
      headers,
    );
    expect(records.value?.rows).toEqual([]);
  });

  /**
   * **The advertised `state` domain reaches the route unrefused.** This shipped
   * wrong: the input schema offered `published`, which `StoryState` does not
   * name, and omitted `live`, which is the value that means published — so the
   * one value a model was most likely to pick was the one guaranteed to be a
   * `bad_request`. An `enum` in an input schema is a second copy of the route's
   * validation, which is decision 2's fork one layer in, and it is invisible
   * unless something sends the advertised values at the real screen.
   */
  it("accepts every state the schema advertises, and refuses one it does not", async () => {
    const headers = await tokenFor("content:read");
    for (const state of STORY_STATE.options) {
      const answer = await callTool<{ rows: unknown[] }>("search_documents", { state }, headers);
      expect([state, answer.error?.message]).toEqual([state, undefined]);
    }

    // The value the schema used to advertise, proving the screen is real and
    // that the list above is not simply being ignored.
    const refused = await callTool("search_documents", { state: "published" }, headers);
    expect(refused.error?.message).toContain("must be one of");
  });

  /**
   * **The tool table is the boundary, so an argument must not be able to move
   * the path** (decision 2). A traversal-shaped id stays one segment, because
   * `fillPath` percent-encodes the separator and `new URL()` does not decode it
   * — so it reaches the route's own `idParam` screen rather than a different
   * route. Asserted on the *message*: `id contains unsupported characters` can
   * only have come from `{base}/api/v1/documents/:id`, which is the proof that
   * nothing walked out. `routes/mcp.ts` carries the belt-and-braces prefix check
   * behind this, and `test/unit/mcp/tools.test.ts` pins the encoding.
   */
  it("keeps a traversal-shaped argument inside its own path segment", async () => {
    const read = await tokenFor("content:read");
    for (const id of ["../../../login", "../../..", "../schema", "/../mcp"]) {
      const answer = await callTool("get_document", { id }, read);
      expect([id, answer.error?.code]).toEqual([id, -32602]);
      expect([id, answer.error?.message]).toEqual([id, "id contains unsupported characters"]);
    }

    // The same for the method whose whole tail is the argument.
    const answer = await callTool(
      "delete_document",
      { id: "../../../api/tokens/tok_x" },
      await tokenFor("admin"),
    );
    expect(answer.error?.message).toBe("id contains unsupported characters");
  });

  it("repeats an array argument as a repeated query key", async () => {
    const headers = await tokenFor("content:write");
    const { value } = await callTool<{ id: string }>(
      "create_document",
      { title: "Findable", content: { type: "mcpPage", fields: { title: "Findable" } } },
      headers,
    );
    await callTool("publish_document", { id: value!.id }, await tokenFor("publish"));

    const hit = await callTool<{ items: { id: string }[] }>(
      "query_documents",
      { where: ["title:eq:Findable"], type: "mcpPageType" },
      headers,
    );
    expect(hit.value?.items.map((d) => d.id)).toEqual([value!.id]);

    // Two `where` clauses that cannot both hold: the second key reaching the
    // route at all is the thing being asserted, since one clause would pass
    // whether or not the array repeated.
    const miss = await callTool<{ items: unknown[] }>(
      "query_documents",
      { where: ["title:eq:Findable", "title:eq:Nope"] },
      headers,
    );
    expect(miss.value?.items).toEqual([]);
  });

  /**
   * The one row whose body is not JSON: `POST /assets` reads raw bytes, and
   * JSON-RPC cannot carry them, so `data` is base64 and is decoded before the
   * sub-request is built.
   */
  it("decodes base64 into the raw body upload_asset’s route reads", async () => {
    const png = "iVBORw0KGgo=";
    const answer = await callTool<{ asset: { key: string; filename: string } }>(
      "upload_asset",
      { filename: "pixel.png", data: png },
      await tokenFor("assets:write"),
    );
    expect(answer.error).toBeUndefined();
    expect(answer.value?.asset.filename).toBe("pixel.png");
    const stored = await env.MEDIA.get(answer.value!.asset.key);
    expect(new Uint8Array((await stored!.arrayBuffer()).slice(0, 4))).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );
  });

  it("refuses data over 256 KB, naming create_upload, before any route is reached", async () => {
    const count = async () =>
      (await env.DB.prepare("select count(*) as n from assets").first<{ n: number }>())?.n;
    const before = await count();
    const big = btoa("a".repeat(256 * 1024 + 1));
    const answer = await callTool(
      "upload_asset",
      { filename: "big.bin", data: big },
      await tokenFor("assets:write"),
    );
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toContain("create_upload");
    expect(await count()).toBe(before);
  });

  it("refuses both data and url, and neither", async () => {
    const token = await tokenFor("assets:write");
    for (const args of [
      { filename: "x.png", data: "iVBORw0KGgo=", url: "https://images.example/a.png" },
      { filename: "x.png" },
    ]) {
      const answer = await callTool("upload_asset", args, token);
      expect([answer.error?.code, answer.error?.message]).toEqual([
        -32602,
        "Pass exactly one of data or url (or call create_upload).",
      ]);
    }
  });

  it("uploads from url, fetching with the Worker's own fetch", async () => {
    const png = Uint8Array.from(atob("iVBORw0KGgo="), (ch) => ch.charCodeAt(0));
    const stub = vi.fn(async () => new Response(png, { status: 200 }));
    vi.stubGlobal("fetch", stub);
    try {
      const answer = await callTool<{ asset: { key: string; filename: string } }>(
        "upload_asset",
        { filename: "remote.png", url: "https://images.example/a.png" },
        await tokenFor("assets:write"),
      );
      expect(answer.error).toBeUndefined();
      expect(stub).toHaveBeenCalledTimes(1);
      expect(answer.value?.asset.filename).toBe("remote.png");
      const stored = await env.MEDIA.get(answer.value!.asset.key);
      expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(png);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fetches nothing for a caller who may not write assets: anonymous, content:read, viewer", async () => {
    const stub = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    vi.stubGlobal("fetch", stub);
    try {
      const args = { filename: "x.png", url: "https://images.example/a.png" };
      for (const headers of [
        undefined,
        await tokenFor("content:read"),
        await cookieFor("viewer"),
      ]) {
        const answer = await callTool("upload_asset", args, headers);
        expect(answer.error).toBeDefined();
        expect(answer.error?.message).not.toMatch(/^url /);
      }
      expect(stub).not.toHaveBeenCalled();
      // The same call from a writer does reach the fetch, so the zero above is the gate's.
      await callTool("upload_asset", args, await tokenFor("assets:write"));
      expect(stub).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses the request host's whole domain and a trailing-dot spelling, fetching nothing", async () => {
    const stub = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal("fetch", stub);
    try {
      const token = await tokenFor("assets:write");
      for (const url of [
        "https://mcp.test/asset/x",
        "https://mcp.test./asset/x",
        "https://internal.mcp.test/x",
        "https://MCP.TEST/x",
      ]) {
        const answer = await callTool("upload_asset", { filename: "x.png", url }, token);
        expect([url, answer.error?.code]).toEqual([url, -32602]);
        expect(answer.error?.message).toContain("this deployment");
      }
      expect(stub).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses a url that redirects to an internal address, naming it", async () => {
    const stub = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/x" } }),
    );
    vi.stubGlobal("fetch", stub);
    try {
      const answer = await callTool(
        "upload_asset",
        { filename: "x.png", url: "https://images.example/a.png" },
        await tokenFor("assets:write"),
      );
      expect(answer.error?.code).toBe(-32602);
      expect(answer.error?.message).toContain("http://127.0.0.1/x");
      expect(stub).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses data that is not base64, before any route is reached", async () => {
    const answer = await callTool(
      "upload_asset",
      { filename: "x.png", data: "not base64!!" },
      await tokenFor("assets:write"),
    );
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toContain("base64");
  });
});

/**
 * `create_upload` (spec 48): the tool mints a one-time URL, and the PUT to it answers what
 * `upload_asset` answers. The multi-site url and the route's own error table are in
 * `scope-partition.test.ts` and `upload-route.test.ts`.
 */
describe("create_upload", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgo="), (ch) => ch.charCodeAt(0));
  const tickets = async () =>
    (await env.DB.prepare("select count(*) as n from upload_tickets").first<{ n: number }>())?.n;

  beforeEach(async () => {
    await env.DB.prepare("delete from upload_tickets").run();
  });

  it("answers a url and curl; a PUT to it answers what upload_asset answers", async () => {
    const headers = await tokenFor("assets:write");
    const minted = await callTool<{
      url: string;
      method: string;
      expiresAt: string;
      maxBytes: number;
      curl: string;
    }>("create_upload", { filename: "it's hero.png" }, headers);
    expect(minted.error).toBeUndefined();
    const ticket = minted.value!;
    expect(ticket.url).toMatch(/^https?:\/\/[^/]+\/folio\/upload\/[0-9a-f]{64}$/);
    expect(ticket.method).toBe("PUT");
    expect(ticket.maxBytes).toBe(20 * 1024 * 1024);
    expect(Date.parse(ticket.expiresAt)).toBeGreaterThan(Date.now());
    expect(ticket.curl).toBe(`curl -g -sS --fail-with-body -T 'it'\\''s hero.png' '${ticket.url}'`);
    // Only the hash is stored, and the PUT carries no credential at all.
    expect(await tickets()).toBe(1);

    const put = await call(ticket.url, { method: "PUT", body: PNG });
    expect(put.status).toBe(201);
    type Uploaded = { asset: { id: string; filename: string; size: number }; value: unknown };
    const viaPut = (await put.json()) as Uploaded;
    const viaTool = await callTool<Uploaded>(
      "upload_asset",
      { filename: "it's hero.png", data: btoa(String.fromCharCode(...PNG)) },
      headers,
    );
    expect(Object.keys(viaPut).sort()).toEqual(Object.keys(viaTool.value!).sort());
    expect(Object.keys(viaPut.asset).sort()).toEqual(Object.keys(viaTool.value!.asset).sort());
    expect(viaPut.asset.filename).toBe(viaTool.value!.asset.filename);
    expect(viaPut.asset.size).toBe(viaTool.value!.asset.size);
    expect(await tickets()).toBe(0);
    expect((await call(ticket.url, { method: "PUT", body: PNG })).status).toBe(404);
  });

  it("reports size as maxBytes and holds the PUT to it", async () => {
    const headers = await tokenFor("assets:write");
    const minted = await callTool<{ url: string; maxBytes: number }>(
      "create_upload",
      { filename: "a.png", size: PNG.byteLength },
      headers,
    );
    expect(minted.value?.maxBytes).toBe(PNG.byteLength);
    const wrong = await call(minted.value!.url, {
      method: "PUT",
      body: new Uint8Array(PNG.byteLength + 1),
      headers: { "content-length": String(PNG.byteLength + 1) },
    });
    expect(wrong.status).toBe(400);
    expect((await call(minted.value!.url, { method: "PUT", body: PNG })).status).toBe(201);
  });

  it("refuses a bad filename or size before writing a ticket", async () => {
    const headers = await tokenFor("assets:write");
    for (const args of [
      {},
      { filename: "" },
      { filename: "a.png", size: 0 },
      { filename: "a.png", size: 1.5 },
      { filename: "a.png", size: 21 * 1024 * 1024 },
    ]) {
      const answer = await callTool("create_upload", args, headers);
      expect([JSON.stringify(args), answer.error !== undefined]).toEqual([
        JSON.stringify(args),
        true,
      ]);
    }
    expect(await tickets()).toBe(0);
  });

  it("refuses access on an ungated scope and writes no ticket", async () => {
    const answer = await callTool(
      "create_upload",
      { filename: "a.png", access: "members" },
      await tokenFor("assets:write"),
    );
    expect(answer.error?.message).toBe("This site does not gate files");
    expect(await tickets()).toBe(0);
  });

  it("a content:read token calling it by name is refused naming the scope", async () => {
    const answer = await callTool(
      "create_upload",
      { filename: "a.png" },
      await tokenFor("content:read"),
    );
    expect(answer.error?.message).toMatch(/assets:write/);
    expect(await tickets()).toBe(0);
  });

  it("mints on the session behind a cookie, and the PUT ends with the session", async () => {
    const headers = await cookieFor("editor");
    const minted = await callTool<{ url: string }>("create_upload", { filename: "a.png" }, headers);
    expect(minted.value?.url).toBeDefined();
    await env.DB.prepare("delete from sessions").run();
    expect((await call(minted.value!.url, { method: "PUT", body: PNG })).status).toBe(401);
  });

  it("works under auth: 'open', with no holder", async () => {
    const answer = await rpc<ToolResult>(
      "tools/call",
      { name: "create_upload", arguments: { filename: "a.png" } },
      { on: open },
    );
    const { url } = JSON.parse(answer.result!.content[0]!.text) as { url: string };
    expect((await call(url, { method: "PUT", body: PNG }, open)).status).toBe(201);
  });

  it("is not offered, and its URL is a 404, with mcp: false", async () => {
    const res = await call(
      `https://example.com/folio/upload/${"0".repeat(64)}`,
      { method: "PUT", body: PNG },
      off,
    );
    expect(res.status).not.toBe(405);
    expect(res.headers.get("allow")).toBeNull();
  });
});

/* -------------------------------------------------- the ExecutionContext --- */

/**
 * **The thing decision 2 is most likely to get wrong, and no cache can see it.**
 *
 * Publish and delete purge the cache after they commit, on `ctx.waitUntil`. A
 * route reaches it through `hookCtx(c)`, which dereferences `c.executionCtx` —
 * populated by Hono from the third argument to `app.fetch`. The internal
 * dispatch therefore has to hand the *outer* request's context to the inner one,
 * and `platform/caching.md` warns that a missing `waitUntil` is unobservable in
 * every test because Workers Cache is not simulated by miniflare.
 *
 * So this asserts it **on the hook**: the context handed to `folio.handle` for
 * the `/mcp` POST records what is deferred on it, and a publish dispatched
 * through a tool call must show up there. A read must not, which is what rules
 * out the assertion passing for some unrelated reason.
 */
describe("the ExecutionContext reaches the dispatched route", () => {
  const spying = () => {
    const real = createExecutionContext();
    const deferred: Promise<unknown>[] = [];
    const spy = Object.create(real) as ExecutionContext;
    spy.waitUntil = (p: Promise<unknown>) => {
      deferred.push(p);
      real.waitUntil(p);
    };
    return { real, spy, deferred };
  };

  it("carries the live context into publish, so the after-commit hook runs", async () => {
    const write = await tokenFor("content:write");
    const { value } = await callTool<{ id: string }>(
      "create_document",
      { title: "Live", content: { type: "mcpPage", fields: { title: "Live" } } },
      write,
    );
    const id = value!.id;

    const { real, spy, deferred } = spying();
    const answer = await callTool("publish_document", { id }, await tokenFor("publish"), spy);
    expect(answer.error).toBeUndefined();

    // The inner route deferred work on the context the *outer* request was
    // handed. Dropping the ctx in the dispatch makes this empty.
    expect(deferred).toHaveLength(1);

    await waitOnExecutionContext(real);
    expect(publishedIds).toEqual([id]);
  });

  it("defers nothing for a read, so the assertion above is about the hook", async () => {
    const read = await tokenFor("content:read");
    const { spy, deferred } = spying();
    await callTool("get_schema", {}, read, spy);
    expect(deferred).toEqual([]);
  });
});

/* ---------------------------------------------------------------- mcp: false --- */

describe("createFolio({ mcp: false })", () => {
  /**
   * Owner checkpoint 2: on by default, off in config. Gated by the same token
   * table as `/api/v1`, so "on" adds no reachable surface a token could not
   * already reach — but a host with no tokens minted should be able to say so
   * rather than leave it to be inferred.
   */
  it("does not answer the endpoint at all", async () => {
    const res = await call(
      MCP,
      { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) },
      off,
    );
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("jsonrpc");
  });

  it("leaves /api/v1 alone, so the flag is about the endpoint and nothing else", async () => {
    const res = await call(
      `${BASE}/api/v1/schema`,
      { headers: await tokenFor("content:read") },
      off,
    );
    expect(res.status).toBe(200);
  });
});

/* ------------------------------------------------------------ sourced selects --- */

describe("a sourced select, through the write tools (platform/admin-extensions.md decision 20)", () => {
  const putCatalogue = async (values: string[]) => {
    await env.DB.prepare("delete from option_lists where source = 'catalogue'").run();
    if (values.length === 0) return;
    await env.DB.prepare(
      `insert into option_lists (brand, source, key, options, digest, loaded_at, attempted_at)
       values ('', 'catalogue', ?, ?, 'd', ?, ?)`,
    )
      .bind(
        optionListKey(undefined, ""),
        JSON.stringify(values.map((value) => ({ value, label: value }))),
        Date.now(),
        Date.now(),
      )
      .run();
  };
  const record = async () => {
    const headers = await tokenFor("content:write");
    const made = await callTool<{ id: string }>(
      "create_document",
      {
        title: "A product",
        type: "mcpProductType",
        content: { type: "mcpProduct", fields: { sku: "tee" } },
      },
      headers,
    );
    return { id: made.value!.id, headers };
  };

  beforeEach(() => {
    catalogueDown = false;
  });

  it("patch_fields refuses an id the list lacks as invalid params, naming the field and source", async () => {
    await putCatalogue(["sku_1"]);
    const { id, headers } = await record();
    const refused = await callTool("patch_fields", { id, fields: { catalogue: "sku_x" } }, headers);
    expect(refused.error?.code).toBe(-32602);
    expect(refused.error?.message).toContain("mcpProduct.catalogue");
    expect(refused.error?.message).toContain("`catalogue`");
    expect(refused.error?.message).toContain("list_field_options");
    const ok = await callTool<{ changed: number }>(
      "patch_fields",
      { id, fields: { catalogue: "sku_1" } },
      headers,
    );
    expect(ok.value?.changed).toBe(1);
  });

  it("write_content refuses it the same way", async () => {
    await putCatalogue(["sku_1"]);
    const { id, headers } = await record();
    const refused = await callTool(
      "write_content",
      { id, content: { type: "mcpProduct", fields: { catalogue: "sku_x" } } },
      headers,
    );
    expect(refused.error?.code).toBe(-32602);
    expect(refused.error?.message).toContain("mcpProduct.catalogue");
  });

  it("a list that never loaded is a server condition, with the message verbatim and no vendor detail", async () => {
    await putCatalogue([]);
    catalogueDown = true;
    const { id, headers } = await record();
    const refused = await callTool("patch_fields", { id, fields: { catalogue: "sku_1" } }, headers);
    expect(refused.error?.code).toBe(-32603);
    expect(refused.error?.message).toContain("has not loaded");
    expect(refused.error?.message).not.toContain("SECRET");
  });
});
