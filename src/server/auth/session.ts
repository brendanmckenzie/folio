/**
 * Sessions: create one, read the actor behind a cookie, revoke, prune.
 *
 * Pure over a `D1Database` — no Request, no Hono — so the middleware, the login
 * routes and the Durable Object's revocation re-check all reach the same three
 * functions rather than each writing their own SQL against the same two tables.
 */
import {
  expiredSessionGrantsDelete,
  otherGrantsDelete,
  sessionGrantsDelete,
  userGrantsDelete,
} from "./grants";
import type { Actor, Role } from "./roles";
import { isRole } from "./roles";
import { hashToken, mintSecret } from "./secrets";
import { parseGrantMap, type UserRow, touchUserStatement, userColour } from "./users";
import type { FolioDb } from "../db";

/** Default session length. Overridable with `AuthConfig.sessionDays`. */
export const DEFAULT_SESSION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How much of a session's life must elapse before a read renews it. Half:
 * renewing on every request would be a D1 write per request, and renewing only
 * near the end means a browser that is used daily still gets logged out on the
 * one day it is not.
 */
const RENEW_AFTER = 0.5;

export interface NewSession {
  /** The raw token. Goes in the cookie and nowhere else — it is not stored. */
  token: string;
  /** `sessions.id`: the SHA-256 of `token`. */
  id: string;
  expiresAt: number;
}

/**
 * Mints a session for a user. The raw token is returned to the caller (which
 * puts it in a `Set-Cookie` and forgets it); only its hash is written, so a
 * leaked database yields no usable cookies.
 */
export async function createSession(
  db: FolioDb,
  userId: string,
  opts: { days?: number; userAgent?: string | null; provider?: string | null } = {},
): Promise<NewSession> {
  const session = await newSession(opts);
  await db.batch(sessionStatements(db, userId, session, opts));
  return session;
}

/**
 * The token, its hash and its expiry, with nothing written yet.
 *
 * Split from `createSession` for `completeSignIn`, which provisions a user,
 * mints a session, stamps the provider and appends an event in **one** batch
 * (`../../../docs/specs/foundation/auth-providers.md` decision 3) and therefore
 * cannot use a function that runs its own.
 */
export async function newSession(opts: { days?: number; now?: number } = {}): Promise<NewSession> {
  const token = mintSecret();
  const id = await hashToken(token);
  const now = opts.now ?? Date.now();
  return { token, id, expiresAt: now + (opts.days ?? DEFAULT_SESSION_DAYS) * DAY_MS };
}

/**
 * The two statements a fresh session always writes: the row itself, and the
 * `users` touch that stamps `last_seen_at` and the provider that minted it.
 *
 * `provider` is threaded through both, so `sessions.provider` (which logout
 * reads to decide where the browser goes next) and `users.provider` (which the
 * Access screen draws) cannot disagree.
 */
export function sessionStatements(
  db: FolioDb,
  userId: string,
  session: NewSession,
  opts: { userAgent?: string | null; provider?: string | null; now?: number } = {},
): D1PreparedStatement[] {
  const now = opts.now ?? Date.now();
  return [
    db
      .prepare(
        `insert into sessions (id, user_id, created_at, expires_at, user_agent, provider)
         values (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        session.id,
        userId,
        now,
        session.expiresAt,
        opts.userAgent?.slice(0, 300) ?? null,
        opts.provider ?? null,
      ),
    touchUserStatement(db, userId, now, opts.provider ?? undefined),
  ];
}

interface SessionJoin {
  session_id: string;
  expires_at: number;
  created_at: number;
  user_id: string;
  email: string;
  name: string;
  colour: string | null;
  /** From the `*` grant; null when the user holds none. */
  role: string | null;
  provider: string | null;
  /** `sessions.provider`, which is not `users.provider`: the first is which
   * provider minted *this* browser's session, the second is the one that signed
   * this person in most recently anywhere. They differ the moment somebody signs
   * in on a second machine by another door. */
  session_provider: string | null;
  role_from: string | null;
  /** Every grant, as `json_group_object(scope_id, role)`; `'{}'` for none. */
  grants: string | null;
}

/** `readSession`'s one statement, by session id; `readSessionActor` runs the same. */
const SESSION_SELECT = `select s.id as session_id, s.expires_at, s.created_at, s.provider as session_provider,
              u.id as user_id, u.email, u.name, u.colour, g.role, u.provider, g.role_from,
              (select json_group_object(r.scope_id, r.role) from site_roles r
                where r.user_id = u.id) as grants
         from sessions s join users u on u.id = s.user_id
         left join site_roles g on g.user_id = u.id and g.scope_id = '*'
        where s.id = ?`;

/**
 * The actor behind a raw cookie token, or null.
 *
 * One indexed read joining `sessions` to `users`, and to the user's `*` grant in
 * `site_roles` for the role: the middleware needs the role and the display name on
 * every request, and two queries for one credential would double the per-request
 * D1 cost of being signed in at all. A left join, so a user with no grant still
 * resolves, as `viewer` (`0011_sites.sql`; nothing here reads `users.role`, which
 * `0012` drops).
 *
 * **Every other grant rides in the same statement**, as a correlated
 * `json_group_object` over `site_roles`' primary key (`multi-site.md` decision
 * 10), so a deployment with sites pays no second query to learn which scopes a
 * person reaches. `withActor` turns them into the effective role on the request's
 * scope; `role` here stays the `*` grant, which is the whole answer with no
 * `sites`.
 *
 * An expired row answers null *and* is deleted, so an abandoned tab prunes its
 * own session on the request that discovers it — the periodic sweep
 * (`deleteExpiredSessions`) exists for the sessions nobody ever comes back to.
 * A row whose user has been removed answers null for free: the join finds
 * nothing.
 */
export async function readSession(
  db: FolioDb,
  token: string,
  opts: { days?: number; now?: number } = {},
): Promise<Actor | null> {
  const id = await hashToken(token);
  const row = await db.prepare(SESSION_SELECT).bind(id).first<SessionJoin>();
  if (!row) return null;

  const now = opts.now ?? Date.now();
  if (row.expires_at <= now) {
    await db.batch([
      sessionGrantsDelete(db, id),
      db.prepare("delete from sessions where id = ?").bind(id),
    ]);
    return null;
  }

  // Sliding renewal, past the halfway mark only: see RENEW_AFTER.
  const days = opts.days ?? DEFAULT_SESSION_DAYS;
  const life = days * DAY_MS;
  let expiresAt = row.expires_at;
  if (now - row.created_at > life * RENEW_AFTER) {
    expiresAt = now + life;
    // Batched with the user stamp: this is the only write an active editor's
    // session makes, so it is where "last seen" has to move or the Access screen
    // shows their original sign-in forever. No provider, so `users.provider`
    // keeps answering how they last signed in.
    await db.batch([
      db
        .prepare("update sessions set created_at = ?, expires_at = ? where id = ?")
        .bind(now, expiresAt, id),
      touchUserStatement(db, row.user_id, now),
    ]);
  }

  return actorOfSession(row, id, expiresAt);
}

/**
 * The actor behind a session **id**, for a holder known by id (an upload ticket,
 * `upload-tickets.ts`), or null for a missing or expired session. Reads and nothing
 * else: no delete of an expired row and no sliding renewal, because the PUT is a
 * token's or session's use, not a browser's visit, and a session must not be kept
 * alive by an agent's uploads.
 */
export async function readSessionActor(
  db: FolioDb,
  sessionId: string,
  now = Date.now(),
): Promise<Actor | null> {
  const row = await db.prepare(SESSION_SELECT).bind(sessionId).first<SessionJoin>();
  if (!row || row.expires_at <= now) return null;
  return actorOfSession(row, sessionId, row.expires_at);
}

function actorOfSession(row: SessionJoin, id: string, expiresAt: number): Actor {
  const user: UserRow = {
    id: row.user_id,
    email: row.email,
    name: row.name,
    colour: row.colour,
    role: isRole(row.role) ? row.role : "viewer",
    // From the join, not a hard-coded null. It read `null` here for as long as
    // the column existed, which cost nothing until `completeSignIn` made the
    // column true and `/me` had a reader for it.
    provider: row.provider,
    roleFrom: row.role_from,
    // Only `userColour` reads this row; the actor below carries the grants.
    grants: [],
    createdAt: row.created_at,
    lastSeenAt: null,
  };
  return {
    kind: "user",
    id: user.id,
    name: user.name,
    colour: userColour(user),
    role: user.role as Role,
    session: id,
    expiresAt,
    provider: row.session_provider,
    email: user.email,
    roleFrom: row.role_from,
    grants: parseGrantMap(row.grants),
  };
}

/** Whether a session id is still live, without loading the user. What the
 * Durable Object's periodic re-check asks (checkpoint 5). */
export async function sessionExpiry(db: FolioDb, sessionId: string): Promise<number | null> {
  const row = await db
    .prepare("select expires_at from sessions where id = ?")
    .bind(sessionId)
    .first<{ expires_at: number }>();
  return row?.expires_at ?? null;
}

/**
 * Which provider minted the session behind a raw cookie token, or null.
 *
 * What `POST {base}/api/logout` asks before it revokes the row, so it can answer
 * `next` (`../../../docs/specs/foundation/auth-providers.md` decision 4): a
 * redirect or trusted provider may have a sign-out URL of its own, and the
 * browser has to be sent there *after* Folio's own session is gone. Read
 * separately rather than as a `delete … returning` so the revocation stays one
 * unconditional statement, and read here rather than in the route because
 * `sessions` SQL lives in this file and nowhere else.
 */
export async function sessionProvider(db: FolioDb, token: string): Promise<string | null> {
  const row = await db
    .prepare("select provider from sessions where id = ?")
    .bind(await hashToken(token))
    .first<{ provider: string | null }>();
  return row?.provider ?? null;
}

/** Signs out one browser. Takes the raw cookie token, since that is what the
 * logout route has. */
export async function revokeSession(db: FolioDb, token: string): Promise<void> {
  const id = await hashToken(token);
  // Its preview grants in the same batch (`grants.ts`): `readGrant` would refuse
  // them anyway, and this is what keeps the table from growing.
  await db.batch([
    sessionGrantsDelete(db, id),
    db.prepare("delete from sessions where id = ?").bind(id),
  ]);
}

/**
 * Every live session a person holds, newest first — the account screen's
 * "signed in on" list (`../../../docs/specs/foundation/passkeys.md` decision 6).
 *
 * `id` is the SHA-256 of a cookie token, so it is handed out **truncated** by
 * the route rather than whole: the hash is not a credential and cannot be
 * presented as one, but the smallest value that still lets a person tell two
 * rows apart is the one that cannot leak later.
 *
 * Expired rows are filtered rather than deleted: `readSession` prunes the row a
 * browser actually presents, and a list route is a read.
 */
export async function listUserSessions(
  db: FolioDb,
  userId: string,
  now = Date.now(),
): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `select id, created_at, expires_at, user_agent, provider
         from sessions where user_id = ? and expires_at > ?
        order by created_at desc, id`,
    )
    .bind(userId, now)
    .all<{
      id: string;
      created_at: number;
      expires_at: number;
      user_agent: string | null;
      provider: string | null;
    }>();
  return results.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    userAgent: row.user_agent,
    provider: row.provider,
  }));
}

export interface SessionRow {
  /** `sessions.id`: the SHA-256 of the cookie token. Truncated before it ships. */
  id: string;
  createdAt: number;
  expiresAt: number;
  userAgent: string | null;
  provider: string | null;
}

/**
 * "Sign out other browsers": every session this person holds except the one
 * presenting the cookie, by its hash.
 *
 * Takes the session **id** rather than the raw token, because the caller is a
 * route that already resolved an actor and holds the hash — hashing it a second
 * time to compare would be hashing a hash. Answers how many went, which is what
 * the screen reports.
 */
export async function revokeOtherSessions(
  db: FolioDb,
  userId: string,
  keepId: string,
): Promise<number> {
  const [, result] = await db.batch([
    otherGrantsDelete(db, userId, keepId),
    db.prepare("delete from sessions where user_id = ? and id != ?").bind(userId, keepId),
  ]);
  return result?.meta.changes ?? 0;
}

/**
 * Every browser a user holds, and every preview grant those sessions hold, as
 * statements to batch: the grants first, because their delete finds them through
 * the sessions. What a role change batches (`sign-in.ts`, `routes/access.ts`) and
 * what removing a user batches (`users.ts`), so no `delete from sessions` for a
 * whole user is written without its grants.
 */
export function userSessionsDelete(db: FolioDb, userId: string): D1PreparedStatement[] {
  return [
    userGrantsDelete(db, userId),
    db.prepare("delete from sessions where user_id = ?").bind(userId),
  ];
}

/** Signs out every browser a user holds — what a role downgrade or a "sign out
 * everywhere" acts on. */
export async function revokeUserSessions(db: FolioDb, userId: string): Promise<void> {
  await db.batch(userSessionsDelete(db, userId));
}

/** Housekeeping for sessions nobody returns to. Not on any request path. */
export async function deleteExpiredSessions(db: FolioDb, now = Date.now()): Promise<number> {
  const [, result] = await db.batch([
    expiredSessionGrantsDelete(db, now),
    db.prepare("delete from sessions where expires_at <= ?").bind(now),
  ]);
  return result?.meta.changes ?? 0;
}
