/**
 * `create_upload` (`../../../docs/specs/platform/mcp-upload-handoff.md`): mints the
 * one-time URL an agent PUTs a file to from its shell, so the file's bytes never pass
 * through the model and the long-lived token never enters its context.
 *
 * Pathless on purpose, like `preview_document` (decision 6): a ticket API as a v1 route
 * would be a promise to every script for a capability only an agent needs. The caller
 * (`routes/mcp.ts`) has already run `ensureAccess`, which is the only gate; what this
 * validates is the arguments, so a bad `access` or `size` is refused before the agent
 * has a URL to waste. The PUT re-validates `access` against the gate as it then is.
 */
import { DEFAULT_SITE } from "../../core/sites";
import { parseAccessQuery } from "../asset-access";
import { MAX_UPLOAD_BYTES } from "../assets";
import type { Actor } from "../auth/roles";
import type { FolioDb } from "../db";
import { FolioError } from "../errors";
import type { BrandRuntime, FolioRuntime } from "../runtime";
import { mintUploadTicket, type UploadHolder } from "../upload-tickets";
import { filenameQuery } from "../validate";
import type { RpcResult } from "./rpc";

export interface UploadContext {
  /** The MCP request's own origin: the admin origin on a multi-site deployment. */
  origin: string;
  /** `c.var.scope`; null with no `sites`. */
  scope: string | null;
  actor: Actor | null;
  brand: BrandRuntime | null;
  db: FolioDb;
  /** Whether a `media` bucket is bound. */
  media: boolean;
}

/** A value for a POSIX shell, single-quoted with `'` written as `'\''`. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Whose credential this ticket is minted on: the token, or the session behind a cookie. */
function holderOf(rt: FolioRuntime, actor: Actor | null): UploadHolder {
  if (rt.auth.mode !== "session") return null;
  if (actor?.kind === "token") return { tokenId: actor.id };
  if (actor?.kind === "user") return { sessionId: actor.session };
  // A preview grant reaches no MCP tool; this is a refusal rather than a hole if one ever did.
  throw new FolioError("forbidden", "This credential cannot create an upload URL.");
}

export async function createUpload(
  rt: FolioRuntime,
  ctx: UploadContext,
  args: Record<string, unknown>,
): Promise<RpcResult> {
  if (!ctx.media) throw new FolioError("unsupported", "No media bucket is configured");

  const filename = filenameQuery(typeof args.filename === "string" ? args.filename : undefined);

  const rawSize = args.size;
  let size: number | null = null;
  if (rawSize !== undefined && rawSize !== null) {
    if (typeof rawSize !== "number" || !Number.isInteger(rawSize) || rawSize < 1) {
      throw new FolioError("bad_request", "size must be a whole number of bytes, at least 1");
    }
    if (rawSize > MAX_UPLOAD_BYTES) {
      throw new FolioError("too_large", `File is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024}MB`);
    }
    size = rawSize;
  }

  let access: string | null = null;
  const rawAccess = args.access;
  if (rawAccess !== undefined && rawAccess !== null) {
    if (
      typeof rawAccess !== "string" &&
      typeof rawAccess !== "number" &&
      typeof rawAccess !== "boolean"
    ) {
      throw new FolioError("bad_request", "access must be a string, number or boolean");
    }
    const domain = ctx.brand?.gate?.assets ?? null;
    if (!domain) throw new FolioError("unsupported", "This site does not gate files");
    access = String(rawAccess);
    // Checked now so a bad value is refused before the agent uploads; kept as the text a
    // `?access=` would carry, and checked again at the PUT.
    parseAccessQuery(domain, access);
  }

  const holder = holderOf(rt, ctx.actor);
  const { secret, expiresAt } = await mintUploadTicket(ctx.db, holder, ctx.scope ?? DEFAULT_SITE, {
    filename,
    access,
    size,
  });

  // With `sites` the scope is always written, even for a bound token, so the scope and
  // brand reach the PUT through the ordinary `handle()` -> `withScope` path (decision 3).
  const scoped = rt.sites && ctx.scope !== null ? `/~${ctx.scope}` : "";
  const url = `${ctx.origin}${rt.base}${scoped}/upload/${secret}`;
  // `-g` stops curl globbing `[` and `{` in the name; a leading `-` would be read as an option.
  const local = filename.startsWith("-") ? `./${filename}` : filename;
  const answer = {
    url,
    method: "PUT",
    expiresAt: new Date(expiresAt).toISOString(),
    maxBytes: size ?? MAX_UPLOAD_BYTES,
    curl: `curl -g -sS --fail-with-body -T ${shellQuote(local)} ${shellQuote(url)}`,
  };
  return { content: [{ type: "text", text: JSON.stringify(answer) }] };
}
