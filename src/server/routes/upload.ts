/**
 * `PUT {base}/upload/:ticket` — the file half of MCP's `create_upload`
 * (`../../../docs/specs/platform/mcp-upload-handoff.md`).
 *
 * **The ticket, not the request, is the credential** (decision 4). The handler
 * ignores the request's own cookie and bearer for authority: it reads the ticket for
 * this request's scope, re-reads the token or session that minted it (so revoking
 * either ends the URL), passes that actor through `scopedActor` exactly as `withActor`
 * would on this scope, and gates it with `ensureAccess`. `withActor` still runs first
 * as it does for every route, which is why a request carrying a cookie with no role on
 * the scope is refused before a ticket is read; the `curl` `create_upload` returns
 * carries neither.
 *
 * **Everything that can be checked from headers is checked before the claim** (decision
 * 8), so a malformed request does not spend the URL; the claim is one `delete …
 * returning`, made before the body is read, so two PUTs cannot both upload. The body
 * then goes through `ingestUpload`, the one copy `POST /api/v1/assets` answers through.
 *
 * Mounted only with MCP (decision 13). A `GET` and the rest answer `405` with no CORS
 * header, so a browser on another origin can never PUT and nothing reaches the shell.
 */
import { Hono } from "hono";
import { MAX_UPLOAD_BYTES } from "../assets";
import { ASSETS } from "../auth/roles";
import { readSessionActor } from "../auth/session";
import { readTokenById } from "../auth/tokens";
import { FolioError } from "../errors";
import { ensureAccess, requestScope, scopedActor } from "../middleware";
import type { FolioRuntime } from "../runtime";
import type { FolioEnv } from "../types";
import { contentLengthHeader } from "../validate";
import { claimUploadTicket, readUploadTicket } from "../upload-tickets";
import { ingestUpload, parseAccess } from "./asset-write";

const UNKNOWN = "This upload URL is unknown, used or expired. Call create_upload again.";

export function uploadRoutes<Env>(rt: FolioRuntime): Hono<FolioEnv<Env>> {
  const app = new Hono<FolioEnv<Env>>();

  app.put("/upload/:ticket", async (c) => {
    const secret = c.req.param("ticket");
    const now = Date.now();
    const { db, media } = c.var.bindings();

    // Steps 1 and 2: the ticket, for this request's scope. A multi-site request that
    // named none reaches no row, which is the same answer as an unknown secret.
    const site = requestScope(c, rt);
    const ticket = site === null ? null : await readUploadTicket(db, secret, site, now);
    if (site === null || !ticket) throw new FolioError("not_found", UNKNOWN);

    // Steps 3 to 5: the holder as it stands now, on this scope.
    if (rt.auth.mode === "session") {
      const holder = ticket.tokenId
        ? await readTokenById(db, ticket.tokenId, now)
        : ticket.sessionId
          ? await readSessionActor(db, ticket.sessionId, now)
          : null;
      if (!holder) {
        throw new FolioError(
          "unauthorized",
          "The credential that created this upload URL is no longer valid.",
        );
      }
      let actor = holder;
      if (rt.sites) {
        const scoped = await scopedActor(c, rt, rt.sites, holder);
        if (scoped instanceof Response) return scoped;
        if (scoped === null) throw new FolioError("unauthorized", "Sign in to continue.");
        actor = scoped;
      }
      ensureAccess(rt, actor, ASSETS);
      c.set("actor", actor);
    }

    // Step 6.
    if (!media) throw new FolioError("unsupported", "No media bucket is configured");
    // Step 7: the stored value, against the gate as it now is.
    const access = parseAccess(c, ticket.access);

    // Step 8: the declared length, before the claim.
    const max = ticket.size ?? MAX_UPLOAD_BYTES;
    contentLengthHeader(c.req.header("content-length"), MAX_UPLOAD_BYTES);
    const declared = Number(c.req.header("content-length"));
    if (ticket.size !== null && Number.isFinite(declared) && declared !== ticket.size) {
      throw new FolioError(
        "bad_request",
        `The file is ${declared} bytes; create_upload was told ${ticket.size}.`,
      );
    }

    // Step 9: the claim. Whoever loses a race is told what an unknown secret is told.
    if (!(await claimUploadTicket(db, secret, site, now))) {
      throw new FolioError("not_found", UNKNOWN);
    }

    // Step 10: the body, which has spent the URL whatever it turns out to be.
    return ingestUpload(c, rt, {
      filename: ticket.filename,
      access,
      max,
      size: ticket.size,
    });
  });

  // Every other method, so a browser's preflight or a stray GET never reaches the shell
  // and no CORS header is ever sent.
  app.all("/upload/:ticket", () => new Response(null, { status: 405, headers: { allow: "PUT" } }));

  return app;
}
