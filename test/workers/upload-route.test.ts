import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { defineBlock, select, text } from "../../src/core";
import type { FolioConfig } from "../../src/server";
import { createFolio, magicLink } from "../../src/server";
import { SECURE_COOKIE } from "../../src/server/auth/cookie";
import { createSession, revokeUserSessions } from "../../src/server/auth/session";
import { createToken, revokeToken } from "../../src/server/auth/tokens";
import { createUser } from "../../src/server/auth/users";
import type { AssetAccessChangedHookPayload } from "../../src/server/hooks";
import { formatLimit } from "../../src/server/validate";
import { mintUploadTicket } from "../../src/server/upload-tickets";

/**
 * `PUT {base}/upload/:ticket` (`docs/specs/platform/mcp-upload-handoff.md` phase 3), over
 * real D1 and R2: every row of the route's error table, what each leaves behind, and that
 * the 201 is `POST {base}/api/v1/assets`'s answer. The multi-site rows (a ticket at another
 * scope, a holder that no longer reaches it) are in `scope-partition.test.ts`.
 */

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (ch) => ch.charCodeAt(0),
);

const page = defineBlock({
  name: "urPage",
  label: "Page",
  summary: "title",
  fields: {
    title: text({ indexed: true }),
    access: select({
      options: [
        { label: "Everyone", value: "public" },
        { label: "Members", value: "members" },
      ],
      indexed: true,
    }),
  },
  render: () => null,
});

const gate = {
  field: "access",
  public: "public",
  visitor: () => null,
  allows: () => false,
  allowsAsset: () => false,
};

const hookEvents: AssetAccessChangedHookPayload<Cloudflare.Env>[] = [];

function config(
  extra: Partial<Record<string, unknown>> = {},
  media = true,
): FolioConfig<Cloudflare.Env> {
  return {
    blocks: [page],
    types: [{ name: "urPage", label: "Page", kind: "page", root: "urPage", default: true }],
    bindings: (e: Cloudflare.Env) => ({
      db: e.DB,
      story: e.STORY,
      ...(media ? { media: e.MEDIA, images: e.IMAGES } : {}),
    }),
    basePath: "/folio",
    assets: { admin: "/folio-admin.js", preview: "/folio-preview.js" },
    auth: { providers: [magicLink<Cloudflare.Env>({ send: () => {} })] },
    route: (p: string) => (p ? `/${p}` : "/"),
    gate,
    hooks: {
      assetAccessChanged: (e: AssetAccessChangedHookPayload<Cloudflare.Env>) => {
        hookEvents.push(e);
      },
      await: ["assetAccessChanged"],
    },
    ...extra,
  } as unknown as FolioConfig<Cloudflare.Env>;
}

const folio = createFolio<Cloudflare.Env>(config());
const noMedia = createFolio<Cloudflare.Env>(config({}, false));
const open = createFolio<Cloudflare.Env>(config({ auth: "open", gate: undefined }));

const ORIGIN = "https://example.com";

async function put(
  f: typeof folio,
  secret: string,
  init: RequestInit = { body: PNG },
  path = "/folio/upload",
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await f.handle(
    new Request(`${ORIGIN}${path}/${secret}`, { method: "PUT", ...init }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  if (!res) throw new Error("handle() answered null");
  return res;
}

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;

const rows = async (table: "upload_tickets" | "assets") =>
  (await env.DB.prepare(`select count(*) as n from ${table}`).first<{ n: number }>())?.n;
const objects = async () => (await env.MEDIA.list()).objects.length;

const INPUT: { filename: string; access: string | null; size: number | null } = {
  filename: "hero.png",
  access: null,
  size: null,
};
const ticketFor = async (
  holder: Parameters<typeof mintUploadTicket>[1],
  input: Partial<typeof INPUT> = {},
) => (await mintUploadTicket(env.DB, holder, "default", { ...INPUT, ...input })).secret;

beforeEach(async () => {
  hookEvents.length = 0;
  for (const o of (await env.MEDIA.list()).objects) await env.MEDIA.delete(o.key);
  await env.DB.batch([
    env.DB.prepare("delete from upload_tickets"),
    env.DB.prepare("delete from asset_purges"),
    env.DB.prepare("delete from assets"),
    env.DB.prepare("delete from sessions"),
    env.DB.prepare("delete from api_tokens"),
    env.DB.prepare("delete from site_roles"),
    env.DB.prepare("delete from users"),
  ]);
});

const writer = () => createToken(env.DB, { name: "uploader", scopes: ["assets:write"] });

describe("the route's error table", () => {
  it("1: a secret that is not 64 lowercase hex is 404 and spends nothing", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id });
    for (const bad of ["x", secret.toUpperCase(), secret.slice(1)]) {
      const res = await put(folio, bad);
      expect([bad, res.status, (await errorOf(res)).code]).toEqual([bad, 404, "not_found"]);
    }
    expect(await rows("upload_tickets")).toBe(1);
  });

  it("2: an unknown or expired ticket is 404", async () => {
    const { row } = await writer();
    expect((await put(folio, "0".repeat(64))).status).toBe(404);
    const expired = (
      await mintUploadTicket(env.DB, { tokenId: row.id }, "default", INPUT, Date.now() - 700_000)
    ).secret;
    const res = await put(folio, expired);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).message).toMatch(/Call create_upload again/);
  });

  it("3: a revoked token, an expired token, a signed-out session and a holderless ticket are 401", async () => {
    const revoked = await writer();
    const revokedSecret = await ticketFor({ tokenId: revoked.row.id });
    await revokeToken(env.DB, revoked.row.id);

    const expired = await createToken(env.DB, {
      name: "e",
      scopes: ["assets:write"],
      expiresAt: Date.now() + 60_000,
    });
    const expiredSecret = await ticketFor({ tokenId: expired.row.id });
    await env.DB.prepare("update api_tokens set expires_at = ? where id = ?")
      .bind(Date.now() - 1, expired.row.id)
      .run();

    const user = await createUser(env.DB, {
      email: "ann@example.com",
      name: "Ann",
      role: "editor",
    });
    const session = await createSession(env.DB, user.id);
    const sessionSecret = await ticketFor({ sessionId: session.id });
    await revokeUserSessions(env.DB, user.id);

    const holderless = await ticketFor(null);

    for (const secret of [revokedSecret, expiredSecret, sessionSecret, holderless]) {
      const res = await put(folio, secret);
      expect([res.status, (await errorOf(res)).code]).toEqual([401, "unauthorized"]);
    }
    expect(await rows("upload_tickets")).toBe(4);
    expect(await rows("assets")).toBe(0);
    expect(await objects()).toBe(0);
  });

  it("5: a token without assets:write is 403, and nothing is written", async () => {
    const { row } = await createToken(env.DB, { name: "reader", scopes: ["content:read"] });
    const res = await put(folio, await ticketFor({ tokenId: row.id }));
    expect([res.status, (await errorOf(res)).code]).toEqual([403, "forbidden"]);
    expect(await rows("upload_tickets")).toBe(1);
    expect(await rows("assets")).toBe(0);
    expect(await objects()).toBe(0);
  });

  it("5: a token that loses assets:write after minting is 403", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id });
    await env.DB.prepare(`update api_tokens set scopes = '["content:read"]' where id = ?`)
      .bind(row.id)
      .run();
    expect((await put(folio, secret)).status).toBe(403);
    expect(await rows("upload_tickets")).toBe(1);
    expect(await objects()).toBe(0);
  });

  it("6: no media bucket is 501", async () => {
    const { row } = await writer();
    const res = await put(noMedia, await ticketFor({ tokenId: row.id }));
    expect([res.status, (await errorOf(res)).code]).toEqual([501, "unsupported"]);
    expect(await rows("upload_tickets")).toBe(1);
  });

  it("7: a stored access the gate refuses is 400, before the claim", async () => {
    const { row } = await writer();
    const res = await put(folio, await ticketFor({ tokenId: row.id }, { access: "bogus" }));
    expect([res.status, (await errorOf(res)).code]).toEqual([400, "bad_request"]);
    expect(await rows("upload_tickets")).toBe(1);
  });

  it("8: a declared length that differs from size is 400 before the claim, and the URL still works", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id }, { size: PNG.byteLength });
    const wrong = await put(folio, secret, {
      body: new Uint8Array(PNG.byteLength + 1),
      headers: { "content-length": String(PNG.byteLength + 1) },
    });
    expect([wrong.status, (await errorOf(wrong)).message]).toEqual([
      400,
      `The file is ${PNG.byteLength + 1} bytes; create_upload was told ${PNG.byteLength}.`,
    ]);
    expect(await rows("upload_tickets")).toBe(1);
    expect((await put(folio, secret)).status).toBe(201);
  });

  it("8: a declared length over 20 MB is 413 before the claim", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id });
    const res = await put(folio, secret, {
      body: PNG,
      headers: { "content-length": String(21 * 1024 * 1024) },
    });
    expect([res.status, (await errorOf(res)).code]).toEqual([413, "too_large"]);
    expect(await rows("upload_tickets")).toBe(1);
  });

  it("9: of two PUTs started together exactly one is 201 and the other 404", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id });
    const statuses = (
      await Promise.all([put(folio, secret), put(folio, secret), put(folio, secret)])
    ).map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 404)).toHaveLength(2);
    expect(await rows("assets")).toBe(1);
  });

  it("10: an empty body is 400 and has spent the URL", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id });
    const res = await put(folio, secret, { body: new Uint8Array(0) });
    expect([res.status, (await errorOf(res)).message]).toEqual([400, "Empty upload"]);
    expect(await rows("upload_tickets")).toBe(0);
    expect((await put(folio, secret)).status).toBe(404);
    expect(await rows("assets")).toBe(0);
  });

  it("10: a chunked body over size is 413 after the claim", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id }, { size: 10 });
    const res = await put(folio, secret, {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(PNG);
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    const error = await errorOf(res);
    expect([res.status, error.code]).toEqual([413, "too_large"]);
    // In the ticket's terms, not "larger than 0MB".
    expect(error.message).toBe("The file is longer than the 10 bytes create_upload was told.");
    expect(await rows("upload_tickets")).toBe(0);
    expect(await rows("assets")).toBe(0);
  });

  it("10: a body over a small cap with no ticket size names a readable limit", async () => {
    expect(formatLimit(20 * 1024 * 1024)).toBe("20MB");
    expect(formatLimit(500_000)).toBe("488.3KB");
    expect(formatLimit(2048)).toBe("2KB");
    expect(formatLimit(10)).toBe("10 bytes");
  });

  it("10: a chunked body shorter than size is 400 after the claim", async () => {
    const { row } = await writer();
    const secret = await ticketFor({ tokenId: row.id }, { size: PNG.byteLength + 5 });
    const chunked = new ReadableStream({
      start(controller) {
        controller.enqueue(PNG);
        controller.close();
      },
    });
    const res = await put(folio, secret, {
      body: chunked,
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(400);
    expect(await rows("upload_tickets")).toBe(0);
    expect(await rows("assets")).toBe(0);
  });
});

describe("what the 201 is", () => {
  it("is POST /api/v1/assets's answer for the same bytes, key for key", async () => {
    const { row, token } = await writer();
    const viaPut = await put(folio, await ticketFor({ tokenId: row.id }, { filename: "same.png" }));
    expect(viaPut.status).toBe(201);
    const ctx = createExecutionContext();
    const viaPost = (await folio.handle(
      new Request(`${ORIGIN}/folio/api/v1/assets?filename=same.png`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: PNG,
      }),
      env,
      ctx,
    ))!;
    expect(viaPost.status).toBe(201);
    type Body = { asset: Record<string, unknown>; value: Record<string, unknown>; purge?: unknown };
    const a = (await viaPut.json()) as Body;
    const b = (await viaPost.json()) as Body;
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect(Object.keys(a.asset).sort()).toEqual(Object.keys(b.asset).sort());
    expect(Object.keys(a.value).sort()).toEqual(Object.keys(b.value).sort());
    const strip = (o: Record<string, unknown>) => {
      const { id, key, createdAt, ...rest } = o;
      void id;
      void key;
      void createdAt;
      return rest;
    };
    expect(strip(a.asset)).toEqual(strip(b.asset));
    expect(a.purge).toEqual(b.purge);
    const stored = await env.DB.prepare("select content_type, site_id from assets where id = ?")
      .bind(a.asset.id)
      .first();
    expect(stored).toEqual({ content_type: "image/png", site_id: "default" });
  });

  it("takes no ticket-less authority from the request's own bearer", async () => {
    const reader = await createToken(env.DB, { name: "r", scopes: ["content:read"] });
    const writing = await writer();
    const secret = await ticketFor({ tokenId: reader.row.id });
    // A bearer with assets:write on the request does not lend its authority to a ticket
    // whose holder lacks it.
    const res = await put(folio, secret, {
      body: PNG,
      headers: { authorization: `Bearer ${writing.token}` },
    });
    expect(res.status).toBe(403);
    expect(await rows("assets")).toBe(0);
  });

  it("works under auth: 'open' with a holderless ticket", async () => {
    const secret = await ticketFor(null);
    const res = await put(open, secret);
    expect(res.status).toBe(201);
    expect(await rows("upload_tickets")).toBe(0);
    expect((await put(open, secret)).status).toBe(404);
  });

  it("sends no CORS header, and answers a GET with 405", async () => {
    const res = await put(folio, "0".repeat(64));
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const ctx = createExecutionContext();
    const get = (await folio.handle(
      new Request(`${ORIGIN}/folio/upload/${"0".repeat(64)}`),
      env,
      ctx,
    ))!;
    expect([get.status, get.headers.get("allow")]).toEqual([405, "PUT"]);
  });
});

describe("withActor runs first", () => {
  it("a signed-in cookie on the request does not replace the ticket's holder", async () => {
    const user = await createUser(env.DB, { email: "bob@example.com", name: "Bob", role: "admin" });
    const { token } = await createSession(env.DB, user.id);
    const reader = await createToken(env.DB, { name: "r", scopes: ["content:read"] });
    const secret = await ticketFor({ tokenId: reader.row.id });
    const res = await put(folio, secret, {
      body: PNG,
      headers: { cookie: `${SECURE_COOKIE}=${token}`, origin: ORIGIN },
    });
    expect(res.status).toBe(403);
    expect(await rows("upload_tickets")).toBe(1);
  });
});
