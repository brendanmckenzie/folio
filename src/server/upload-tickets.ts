/**
 * The one-time upload URLs MCP's `create_upload` mints
 * (`../../docs/specs/platform/mcp-upload-handoff.md`).
 *
 * A ticket is the same discipline as a sign-in link (`auth/challenges.ts`) and a
 * preview code (`auth/grants.ts`): 32 random bytes in the URL, only their SHA-256 in
 * the row, and a single `delete … returning` to claim it so two PUTs of one URL
 * cannot both win. The row names its holder but does not vouch for it: the PUT
 * route re-reads the token or session on every use, which is what makes revocation
 * end the URL without a blocklist.
 *
 * **Every read and the claim bind `site_id`.** The scope is the one the URL was
 * minted for, so a ticket PUT at another site's `~<scope>` is an unknown ticket,
 * not a ticket for the wrong site.
 */
import { hashToken, mintSecret } from "./auth/secrets";
import type { FolioDb } from "./db";

/** How long a minted URL answers. */
export const UPLOAD_TICKET_TTL_MS = 600_000;

/** What a secret in a URL must look like before any hashing or reading happens. */
export const UPLOAD_SECRET = /^[0-9a-f]{64}$/;

/** Whose credential minted the ticket; null only under `auth: 'open'`. */
export type UploadHolder = { tokenId: string } | { sessionId: string } | null;

export interface UploadTicketInput {
  filename: string;
  /** The raw `access` argument as text, re-parsed at the PUT. */
  access: string | null;
  size: number | null;
}

export interface UploadTicket {
  id: string;
  sessionId: string | null;
  tokenId: string | null;
  site: string;
  filename: string;
  access: string | null;
  size: number | null;
  createdAt: number;
  expiresAt: number;
}

interface RawTicket {
  id: string;
  session_id: string | null;
  token_id: string | null;
  site_id: string;
  filename: string;
  access: string | null;
  size: number | null;
  created_at: number;
  expires_at: number;
}

/** Stores a ticket and answers the secret, in the clear, exactly once. */
export async function mintUploadTicket(
  db: FolioDb,
  holder: UploadHolder,
  site: string,
  input: UploadTicketInput,
  now = Date.now(),
): Promise<{ secret: string; expiresAt: number }> {
  const secret = mintSecret();
  const expiresAt = now + UPLOAD_TICKET_TTL_MS;
  await db
    .prepare(
      `insert into upload_tickets
         (id, session_id, token_id, site_id, filename, access, size, created_at, expires_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      await hashToken(secret),
      holder && "sessionId" in holder ? holder.sessionId : null,
      holder && "tokenId" in holder ? holder.tokenId : null,
      site,
      input.filename,
      input.access,
      input.size,
      now,
      expiresAt,
    )
    .run();
  return { secret, expiresAt };
}

/** The live ticket for a secret at this site, or null. Does not claim it. */
export async function readUploadTicket(
  db: FolioDb,
  secret: string,
  site: string,
  now = Date.now(),
): Promise<UploadTicket | null> {
  if (!UPLOAD_SECRET.test(secret)) return null;
  const row = await db
    .prepare(
      `select id, session_id, token_id, site_id, filename, access, size, created_at, expires_at
         from upload_tickets where id = ? and site_id = ? and expires_at > ?`,
    )
    .bind(await hashToken(secret), site, now)
    .first<RawTicket>();
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.session_id,
    tokenId: row.token_id,
    site: row.site_id,
    filename: row.filename,
    access: row.access,
    size: row.size,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/** One statement, so of two concurrent PUTs exactly one gets true. */
export async function claimUploadTicket(
  db: FolioDb,
  secret: string,
  site: string,
  now = Date.now(),
): Promise<boolean> {
  if (!UPLOAD_SECRET.test(secret)) return false;
  const row = await db
    .prepare(
      "delete from upload_tickets where id = ? and site_id = ? and expires_at > ? returning id",
    )
    .bind(await hashToken(secret), site, now)
    .first<{ id: string }>();
  return row !== null;
}

/** Housekeeping, on no request path (`folio.sweepAuth`). Answers the rows removed. */
export async function sweepUploadTickets(db: FolioDb, now = Date.now()): Promise<number> {
  const result = await db
    .prepare("delete from upload_tickets where expires_at <= ?")
    .bind(now)
    .run();
  return result.meta.changes ?? 0;
}
