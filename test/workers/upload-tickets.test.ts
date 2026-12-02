import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "../../src/server/auth/secrets";
import { createSession, readSession, readSessionActor } from "../../src/server/auth/session";
import { createToken, readTokenById, revokeToken } from "../../src/server/auth/tokens";
import { createUser } from "../../src/server/auth/users";
import {
  claimUploadTicket,
  mintUploadTicket,
  readUploadTicket,
  sweepUploadTickets,
  UPLOAD_TICKET_TTL_MS,
} from "../../src/server/upload-tickets";

/**
 * The upload-ticket store and the two holder readers it relies on
 * (`docs/specs/platform/mcp-upload-handoff.md` phase 1), against real D1.
 */

const NOW = 1_800_000_000_000;
const INPUT = { filename: "hero.png", access: null, size: null };

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("delete from upload_tickets"),
    env.DB.prepare("delete from sessions"),
    env.DB.prepare("delete from api_tokens"),
    env.DB.prepare("delete from site_grants"),
    env.DB.prepare("delete from site_roles"),
    env.DB.prepare("delete from users"),
  ]);
});

describe("upload tickets", () => {
  it("stores only the hash of the secret, with its holder and scope", async () => {
    const { secret, expiresAt } = await mintUploadTicket(
      env.DB,
      { tokenId: "tok_1" },
      "alpha",
      { filename: "a.png", access: "members", size: 12 },
      NOW,
    );
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(expiresAt).toBe(NOW + UPLOAD_TICKET_TTL_MS);
    const { results } = await env.DB.prepare("select * from upload_tickets").all<
      Record<string, unknown>
    >();
    expect(results).toHaveLength(1);
    const row = results[0]!;
    expect(row.id).toBe(await hashToken(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row).toMatchObject({
      token_id: "tok_1",
      session_id: null,
      site_id: "alpha",
      filename: "a.png",
      access: "members",
      size: 12,
      created_at: NOW,
      expires_at: expiresAt,
    });
  });

  it("stores a session holder, and no holder at all for auth: open", async () => {
    await mintUploadTicket(env.DB, { sessionId: "ses_1" }, "default", INPUT, NOW);
    await mintUploadTicket(env.DB, null, "default", INPUT, NOW);
    const { results } = await env.DB.prepare(
      "select session_id, token_id from upload_tickets order by session_id desc",
    ).all();
    expect(results).toEqual([
      { session_id: "ses_1", token_id: null },
      { session_id: null, token_id: null },
    ]);
  });

  it("reads a ticket at its own site and before its expiry only", async () => {
    const { secret, expiresAt } = await mintUploadTicket(env.DB, null, "alpha", INPUT, NOW);
    expect((await readUploadTicket(env.DB, secret, "alpha", NOW + 1))?.filename).toBe("hero.png");
    expect(await readUploadTicket(env.DB, secret, "bravo", NOW + 1)).toBeNull();
    expect(await readUploadTicket(env.DB, secret, "alpha", expiresAt)).toBeNull();
    expect(await readUploadTicket(env.DB, "not-hex", "alpha", NOW)).toBeNull();
    // Reading does not claim it.
    expect(await readUploadTicket(env.DB, secret, "alpha", NOW + 2)).not.toBeNull();
  });

  it("claims once, and a second claim is false", async () => {
    const { secret } = await mintUploadTicket(env.DB, null, "default", INPUT, NOW);
    expect(await claimUploadTicket(env.DB, secret, "default", NOW + 1)).toBe(true);
    expect(await claimUploadTicket(env.DB, secret, "default", NOW + 1)).toBe(false);
    expect(await readUploadTicket(env.DB, secret, "default", NOW + 1)).toBeNull();
  });

  it("lets exactly one of two concurrent claims win", async () => {
    const { secret } = await mintUploadTicket(env.DB, null, "default", INPUT, NOW);
    const results = await Promise.all([
      claimUploadTicket(env.DB, secret, "default", NOW + 1),
      claimUploadTicket(env.DB, secret, "default", NOW + 1),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("a claim at another site is false and leaves the row", async () => {
    const { secret } = await mintUploadTicket(env.DB, null, "alpha", INPUT, NOW);
    expect(await claimUploadTicket(env.DB, secret, "bravo", NOW + 1)).toBe(false);
    expect(await readUploadTicket(env.DB, secret, "alpha", NOW + 1)).not.toBeNull();
  });

  it("an expired claim is false", async () => {
    const { secret, expiresAt } = await mintUploadTicket(env.DB, null, "alpha", INPUT, NOW);
    expect(await claimUploadTicket(env.DB, secret, "alpha", expiresAt)).toBe(false);
  });

  it("sweeps expired rows only", async () => {
    const old = await mintUploadTicket(env.DB, null, "default", INPUT, NOW - UPLOAD_TICKET_TTL_MS);
    const fresh = await mintUploadTicket(env.DB, null, "default", INPUT, NOW);
    expect(await sweepUploadTickets(env.DB, NOW)).toBe(1);
    expect(await readUploadTicket(env.DB, old.secret, "default", NOW - 1)).toBeNull();
    expect(await readUploadTicket(env.DB, fresh.secret, "default", NOW)).not.toBeNull();
  });
});

describe("readTokenById", () => {
  it("answers the actor and stamps last_used_at", async () => {
    const { row } = await createToken(env.DB, { name: "ci", scopes: ["assets:write"] });
    const actor = await readTokenById(env.DB, row.id, NOW);
    expect(actor).toMatchObject({ kind: "token", id: row.id, name: "ci" });
    const stamped = await env.DB.prepare("select last_used_at from api_tokens where id = ?")
      .bind(row.id)
      .first<{ last_used_at: number }>();
    expect(stamped?.last_used_at).toBe(NOW);
  });

  it("is null for a revoked token, an expired one and an unknown id", async () => {
    const revoked = await createToken(env.DB, { name: "r", scopes: ["assets:write"] });
    await revokeToken(env.DB, revoked.row.id);
    const expired = await createToken(env.DB, {
      name: "e",
      scopes: ["assets:write"],
      expiresAt: NOW - 1,
    });
    expect(await readTokenById(env.DB, revoked.row.id, NOW)).toBeNull();
    expect(await readTokenById(env.DB, expired.row.id, NOW)).toBeNull();
    expect(await readTokenById(env.DB, "nope", NOW)).toBeNull();
  });
});

describe("readSessionActor", () => {
  const seed = async (days: number) => {
    const user = await createUser(env.DB, {
      email: "ann@example.com",
      name: "Ann",
      role: "editor",
    });
    return createSession(env.DB, user.id, { days });
  };

  it("answers the same actor readSession does", async () => {
    const session = await seed(30);
    const byId = await readSessionActor(env.DB, session.id);
    const byToken = await readSession(env.DB, session.token);
    expect(byId).toEqual(byToken);
    expect(byId).toMatchObject({ kind: "user", role: "editor" });
  });

  it("is null for an unknown session", async () => {
    expect(await readSessionActor(env.DB, "nope")).toBeNull();
  });

  it("is null for an expired session, and leaves the row and its expires_at untouched", async () => {
    const session = await seed(30);
    await env.DB.prepare("update sessions set expires_at = ? where id = ?")
      .bind(NOW - 1, session.id)
      .run();
    expect(await readSessionActor(env.DB, session.id, NOW)).toBeNull();
    const row = await env.DB.prepare("select expires_at from sessions where id = ?")
      .bind(session.id)
      .first<{ expires_at: number }>();
    expect(row?.expires_at).toBe(NOW - 1);
  });

  it("does not renew a session past its halfway mark", async () => {
    const session = await seed(30);
    const old = NOW - 20 * 24 * 60 * 60 * 1000;
    await env.DB.prepare("update sessions set created_at = ?, expires_at = ? where id = ?")
      .bind(old, NOW + 10 * 24 * 60 * 60 * 1000, session.id)
      .run();
    await readSessionActor(env.DB, session.id, NOW);
    const row = await env.DB.prepare("select created_at, expires_at from sessions where id = ?")
      .bind(session.id)
      .first<{ created_at: number; expires_at: number }>();
    expect(row).toEqual({ created_at: old, expires_at: NOW + 10 * 24 * 60 * 60 * 1000 });
  });
});
