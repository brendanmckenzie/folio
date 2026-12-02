/**
 * The mounted app: one error envelope, one bindings middleware, and a sub-app per
 * resource. Everything under `basePath` is answered from here.
 */
import { Hono } from "hono";
import { envelope, FolioError, INTERNAL } from "./errors";
import { withActor, withBindings, withScope } from "./middleware";
import { accessRoutes } from "./routes/access";
import { API_VERSION, apiRoutes } from "./routes/api";
import { assetFileRoutes, assetRoutes } from "./routes/assets";
import { authRoutes, sessionRoutes } from "./routes/auth";
import { bulkRoutes } from "./routes/bulk";
import { contentRoutes } from "./routes/content";
import { editorPageRoutes, editorRoutes } from "./routes/editor";
import { formRoutes, formSubmitRoutes } from "./routes/forms";
import { handoffRoutes } from "./routes/handoff";
import { uploadRoutes } from "./routes/upload";
import { historyRoutes } from "./routes/history";
import { mcpRoutes } from "./routes/mcp";
import { migrationRoutes } from "./routes/migrations";
import { passkeyRoutes } from "./routes/passkeys";
import { draftRoutes } from "./routes/draft";
import { shareRoutes, sharePageRoutes } from "./routes/preview";
import { redirectRoutes } from "./routes/redirects";
import { scheduleRoutes } from "./routes/schedules";
import { shellRoutes } from "./routes/shell";
import { siteRoutes } from "./routes/sites";
import { spaceRoutes } from "./routes/space";
import { fieldOptionRoutes } from "./routes/api/options";
import { panelRoutes } from "./routes/panels";
import { storyRoutes } from "./routes/stories";
import type { Manifest } from "../core/schema";
import type { FolioRuntime } from "./runtime";
import type { FolioConfig, FolioEnv, GatedReaderFactory } from "./types";

/**
 * What `GET {base}/api/schema` answers on a deployment with `brands` when the request
 * names no scope (`multi-brand.md` decision 12): no types, blocks or globals, because
 * none of them belongs to a brand nobody named. `locales` and `hooks` are the
 * deployment's, the same under every brand, so they ride as they always did. Built
 * from the first brand's manifest only to read those two.
 */
export function neutralManifest(rt: FolioRuntime): Manifest {
  const { locales, hooks } = [...rt.brands.values()][0]?.manifest ?? {};
  return {
    types: [],
    blocks: [],
    root: "",
    globals: [],
    ...(locales ? { locales } : {}),
    ...(hooks ? { hooks } : {}),
  };
}

export function createApp<Env>(
  config: FolioConfig<Env>,
  rt: FolioRuntime,
  /** Builds a reader for a route that gated the site itself (`routes/api/pages.ts`). */
  readerFor?: GatedReaderFactory<Env>,
): Hono<FolioEnv<Env>> {
  const app = new Hono<FolioEnv<Env>>().basePath(rt.base);

  /**
   * Every failed request answers `{ error: { code, message } }`.
   *
   * A FolioError carries a message a route wrote deliberately. Anything else is
   * a bug or a platform failure: it is logged with the route that raised it —
   * the library's first observability hook, and the only place an internal
   * message is allowed to appear — and the client is told nothing beyond a
   * generic 500, so raw D1 text never travels.
   *
   * It lives on this app alone: Hono ignores a mounted sub-app's own `onError`,
   * which is the point — one envelope, in one place, for every route below.
   */
  app.onError((err, c) => {
    if (err instanceof FolioError) return c.json(envelope(err), err.status);
    rt.logger.error(`folio: unhandled error in ${c.req.method} ${c.req.path}`, err);
    return c.json(INTERNAL, 500);
  });

  // Ahead of every route, because Hono runs middleware in registration order and
  // a handler registered first would never see it. All it installs is a thunk, so
  // running in front of a route that never asks for the bindings costs that route
  // nothing and — the part that matters — makes it depend on nothing new. See
  // middleware.ts.
  app.use("*", withBindings(config));

  // The scope and the gated site `handle()` passed in its internal headers
  // (`../../docs/specs/foundation/multi-site.md` decision 11), ahead of the actor,
  // which will need the scope to know which role applies. Reads nothing on a
  // deployment with no `sites`.
  app.use("*", withScope(rt));

  // Straight after the bindings, because it needs them (behind their thunk) and
  // because every route below reads `c.var.actor`. It resolves an identity; it
  // refuses nothing. What each route *requires* is declared at that route's own
  // mount with `requireAccess`, so the gate is visible where the handler is
  // rather than in a table of paths somewhere else
  // (identity-and-access.md architecture decision 5).
  app.use("*", withActor(rt));

  /*
   * ## Where a route goes, and why
   *
   * **A version segment is a promise. Its absence is the absence of one.**
   * (`../../docs/specs/foundation/pagination.md` decision 3.)
   *
   *   `{base}/api/v1/*`  a contract with somebody's script. Changes by adding a
   *                      `v2`, never by changing what `v1` answers.
   *   `{base}/api/*`     internal to the admin. Ships in the same deploy as its
   *                      only caller and may change shape in any commit.
   *   `{base}/*`         pages and public files: the shell's screens, the sign-in
   *                      flow, a story's preview, an asset's bytes.
   *
   * The two `/api` surfaces look like siblings and are not, which was the
   * objection to sharing one prefix. `test/workers/api-partition.test.ts` asserts
   * the split rather than leaving it to a reader's memory, so adding
   * `{base}/api/v1/stories` by reflex fails CI. **An internal route may never be
   * named `v1` or `v2`.**
   *
   * Mount order below is load-bearing in three places, each marked.
   */

  // (1) `/api/v1` first, so `/api/v1/documents/:id` is never read as one of the
  // internal routes' `:id` patterns. Mounted *after* `withActor`, like everything
  // else, so a token and a session cookie are resolved by the same middleware.
  app.route(`/api/${API_VERSION}`, apiRoutes<Env>(rt, readerFor));

  /**
   * The manifest is derived from the config alone: no bindings, no I/O, no way for
   * the host's environment to turn this into a 500. Deliberately ungated, because
   * the admin bundle needs it before it can render a sign-in prompt of its own.
   *
   * **The rule for what may go in it, since "it describes the code, not the
   * content" has already been read too widely once.** The manifest carries the
   * *declarations a client needs before it can authenticate* — document types,
   * block schemas, locales, globals, declared publish hooks. **Anything that
   * describes a security decision belongs behind `withActor` instead, however
   * configuration-shaped it looks.**
   *
   * The case that set the rule: sign-in providers and session policy were added
   * here for the Settings screen and taken straight back out. `provision` told an
   * unauthenticated stranger whether any account at the configured IdP becomes an
   * editor and at what role, and `linksPerHour` published the exact throttle on
   * the sign-in flow. Neither made the site more exploitable — an attacker learns
   * both by trying — but both turned something you had to attempt into something
   * you could read, and a public route is the wrong place to answer either. They
   * live on `GET {base}/api/me` now, which is the route that already knows who is
   * asking; `auth/config.ts`'s `AuthPolicy` carries the argument in full.
   *
   * So, before adding a field here: would you be content to see it in an
   * unauthenticated `curl`? If the answer needs a caveat, it goes on `/me`.
   */
  // The scope's brand's manifest. A branded deployment asked with no scope has no
  // brand to answer for, and answers the neutral manifest the bare shell needs before
  // it redirects to the caller's first scope (`multi-brand.md` decision 12).
  app.get("/api/schema", (c) => c.json(c.var.brand?.manifest ?? neutralManifest(rt)));

  // (2) Inside `/api`, `/login/verify` has no counterpart to be confused with, but
  // `/story/:id/...` patterns are still shadow-prone, so the specific ones go
  // first. Nothing in `sessionRoutes` needs a credential to *reach*, which is what
  // makes it safe ahead of any gate.
  app.route("/api", sessionRoutes<Env>(rt));
  app.route("/api", accessRoutes<Env>(rt));
  /**
   * `{base}/api/me/passkeys*`, `{base}/api/me/sessions*` and the admin's
   * `{base}/api/users/:id/passkeys` (`../../docs/specs/foundation/passkeys.md`).
   *
   * **After `accessRoutes`, and that is load-bearing.** That mount declares
   * `app.use('/users/*', requireAuthConfigured, requireAccess(ADMIN))`, and Hono
   * assembles a request's handler chain in registration order — so the admin gate
   * is already in front of `/users/:id/passkeys` by the time this file's own
   * handler runs. The route declares both guards itself as well, because a gate
   * that depends on the order of two `app.route` lines is a gate somebody will
   * reorder.
   *
   * Unversioned, under `/api` and not `/api/v1`: this is the admin talking to its
   * own server, and a version segment is a promise to somebody's script
   * (`../../docs/specs/foundation/pagination.md` decision 3).
   */
  app.route("/api", passkeyRoutes<Env>(rt));
  app.route("/api", storyRoutes<Env>(rt));
  app.route("/api", fieldOptionRoutes<Env>(rt));
  app.route("/api", panelRoutes<Env>(rt));
  // After `storyRoutes`, which owns `/story/:id/publish` and `/unpublish`. Order is
  // not load-bearing here — `/story/:id/schedule` is a distinct literal segment,
  // not a `:param` either one could swallow — and it reads next to its siblings.
  app.route("/api", scheduleRoutes<Env>(rt));
  // Also after `storyRoutes`, and order is not load-bearing here either: `/bulk/*`
  // shares no prefix with anything else on this mount. It reads next to the routes
  // whose per-document twins it performs in a loop.
  app.route("/api", bulkRoutes<Env>(rt));
  // After `storyRoutes` for the same reason `scheduleRoutes` is: `/story/:id/share`
  // is a distinct literal segment that no `:param` here can swallow, so the order
  // is for reading rather than for correctness. `/shares` and `/shares/:id` share no
  // prefix with anything on this mount.
  app.route("/api", shareRoutes<Env>(rt));
  app.route("/api", historyRoutes<Env>(rt));
  app.route("/api", assetRoutes<Env>(rt));
  app.route("/api", editorRoutes<Env>(rt));
  app.route("/api", redirectRoutes<Env>(rt));
  // `/forms` and `/forms/:id/...`, sharing no prefix with anything on this mount,
  // so the order is for reading rather than for correctness. The *public* submit
  // route is not here: it is on the bare mount, because a browser navigates to it
  // and its URL is baked into published HTML
  // (`../../docs/specs/content-model/forms.md` architecture decision 3).
  app.route("/api", formRoutes<Env>(rt));
  app.route("/api", migrationRoutes<Env>(rt));
  app.route("/api", contentRoutes<Env>(rt));
  app.route("/api", spaceRoutes<Env>(rt));
  // `/sites*`, the registry (`multi-site.md` decision 1). Unscoped and platform
  // tier; mounts nothing on a deployment with no `sites`.
  app.route("/api", siteRoutes<Env>(rt));

  /**
   * `{base}/mcp` — the MCP endpoint (`../../docs/specs/platform/mcp-server.md`
   * decision 8). **Outside `/api` and unversioned**, which is why it is mounted
   * on the bare tree here rather than beside `apiRoutes` above: everything under
   * `/api` answers `errors.ts`'s single envelope, and MCP answers JSON-RPC — a
   * 200 carrying an `error` object with its own code space. One prefix with two
   * error envelopes is the sibling confusion `api-partition.test.ts` exists to
   * prevent, so `{base}/api/mcp` and `{base}/api/v1/mcp` both 404 and that file
   * asserts it.
   *
   * Under `withActor`, like everything else, so a token and a session cookie are
   * resolved by the same middleware — and it is mounted *before* the `/api/*`
   * terminator only in reading order; the paths do not overlap.
   *
   * **On by default; `createFolio({ mcp: false })` opts out** (owner checkpoint
   * 2). It is gated by the same token table as `/api/v1`, so "on" adds no
   * reachable surface a token could not already reach — but a host with no tokens
   * minted should be able to say so in config rather than by inference.
   *
   * `app` is passed to itself deliberately: every tool is a v1 route dispatched
   * through this same app's `fetch`, so the gate, the validator and the error
   * envelope have exactly one implementation (decision 2). Hono resolves a path
   * at request time, so handing over a reference that is still being registered
   * on is safe.
   */
  if (config.mcp !== false) app.route("/", mcpRoutes<Env>(rt, app));

  /**
   * An unmatched path under `/api` is a **JSON 404**, and this line is what makes
   * it one.
   *
   * Without it the shell's wildcard below catches everything unmatched — including
   * a typo'd or retired API path — and answers 200 with an HTML document. A `fetch`
   * then fails inside `res.json()` with a syntax error pointing at `<!doctype`,
   * which is about as far from the real problem as a message can get.
   * `test/workers/api-partition.test.ts` found this, and now asserts it.
   *
   * `app.all`, not `app.get`: a POST to a path that no longer exists deserves the
   * same answer as a GET to one.
   */
  app.all("/api/*", () => {
    throw new FolioError("not_found", "No such API route");
  });

  // The bare mount: pages and public bytes. All of these are navigated to or
  // embedded in HTML, so none of them may move under `/api`.
  //
  // `authRoutes` stays ahead of the rest for its original reason: `/login/verify`
  // must not be read as `/login/:provider`.
  app.route("/", authRoutes<Env>(rt));
  app.route("/", assetFileRoutes<Env>(rt));
  /**
   * `{base}/f/:id` — the public form submit
   * (`../../docs/specs/content-model/forms.md` architecture decision 3).
   *
   * Here rather than under `/api` for `assetFileRoutes`' exact reason: its URL is
   * baked into published HTML that is cached for a week, and a browser navigates
   * to it with a native `<form method="post">`. It is **the one route in this
   * server an anonymous stranger may write through**, which is why the id in its
   * path is anchored to the mint format rather than screened by charset.
   *
   * Never cached, and not by anything this file does: `cacheVerdictFor`'s rule 1
   * bypasses every non-GET, and its rule 6 bypasses a GET to the same path for
   * being under `{base}` and not `{base}/asset/`.
   */
  app.route("/", formSubmitRoutes<Env>(rt));
  /**
   * `{base}/share?t=…` — the one route in the server a stranger holding a credential
   * may reach (`../../docs/specs/platform/draft-sharing.md`). It has to be here,
   * ahead of `shellRoutes`' wildcard, or a reviewer with no account is redirected to
   * a sign-in page they can never complete. It answers 404 entirely under
   * `auth: 'open'`, where the whole mechanism would be ceremony around an open door.
   */
  app.route("/", sharePageRoutes<Env>(rt));
  // Browser navigations that set and clear the draft flag, so they sit with the
  // other HTML routes rather than under `/api`.
  app.route("/", draftRoutes<Env>(rt));
  /**
   * `{base}/~<site>/site/start` and `{base}/site/enter` — the preview handoff
   * (`../../docs/specs/foundation/multi-site.md` decision 13). Browser navigations,
   * so on the bare mount, and ahead of `shellRoutes`' wildcard, which would answer
   * both with the admin shell. Mounts nothing on a deployment with no `sites`.
   */
  app.route("/", handoffRoutes<Env>(rt));
  /**
   * `PUT {base}/upload/:ticket` (and `{base}/~<scope>/upload/:ticket`): the file half
   * of MCP's `create_upload` (`../../docs/specs/platform/mcp-upload-handoff.md`). Bare
   * mount, and with `/mcp` or not at all: only `create_upload` mints a ticket, so with
   * `mcp: false` the route could only answer 404 (decision 13).
   */
  if (config.mcp !== false) app.route("/", uploadRoutes<Env>(rt));

  // (3) `shellRoutes`' wildcard covers every bare path, and it now covers
  // `{base}/edit/:id` too — **port phase 7 landed, so the rebuilt editor owns the
  // URL.** `editorPageRoutes` used to be registered ahead of it for exactly the
  // reason the comment here recorded: that ordering is what kept the working
  // single-screen editor serving while the shell was built around it, and removing
  // the registration was the whole of the handover.
  //
  // `editorPageRoutes` still precedes it, and still must: it resolves `/edit/:id`
  // server-side and 404s an unknown id before the host's bindings are taken, which a
  // wildcard cannot do. What changed is what it *renders* — the shell, not the old
  // admin's bootstrap.
  //
  // **Port phase 8 landed too**: the old admin is deleted, so there is no longer a
  // second application to keep unreachable. The comment that used to be here listed
  // eight pure functions the new editor imported out of it, as the prerequisite for
  // deleting the files — there turned out to be **ten**, the ninth being a *hook*,
  // which a list assembled by reasoning about pure functions could not see. All ten
  // moved to the file that uses them.
  app.route("/", editorPageRoutes<Env>(rt));
  app.route("/", shellRoutes<Env>(rt));

  return app;
}
