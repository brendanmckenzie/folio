# Feature: MCP uploads without base64 (`create_upload`)

> **Group:** platform
> **Build order:** 48
> **Size:** M
> **Status:** done
> **Wire version:** none. `PROTOCOL_VERSION` stays at 5; no socket or postMessage frame changes
> **Migration:** `0020_upload_tickets.sql` (one additive table, applied before the Worker is deployed)
> **Release:** v1.9.0 (minor, because it carries a migration; decision 12)
> **Last updated:** 2026-12-02

## Summary

The only way an MCP client can put a file into the media library today is `upload_asset`, whose
`data` argument is the file's bytes, base64-encoded (`src/server/mcp/tools.ts:569-591`, `body:
"base64"`), decoded by `decodeBase64` (`src/server/routes/mcp.ts:534`) into the body of an internal
`POST {base}/api/v1/assets`. Every byte of the file is therefore emitted by the model as tool-call
tokens: a 2 MB photograph is roughly 2.7 million characters of base64, which is ruinously expensive,
slow, and one dropped or mistyped character away from a corrupt file. Nothing caps it below the
route's own 20 MB (`src/server/assets.ts:40`).

This spec adds a twentieth MCP tool, `create_upload`, that mints a short-lived, single-use URL bound
to the caller's credential and scope; the agent PUTs the raw file there from its shell with the
`curl` command the tool returns, and the PUT answers exactly what `upload_asset` answers. The file
goes through the same code as `POST {base}/api/v1/assets`. `upload_asset` keeps `data` for small
files, capped at 256 KB decoded, and gains a `url` alternative that has the Worker fetch a public
file itself.

## Ground truth

Every fact below was read at `main` 8b90c9f (v1.8.6).

**The MCP tool table (`src/server/mcp/tools.ts`):**

- The header (`:1-25`) states the design rule: "A verb that is not a v1 route cannot be a tool",
  with `preview_document` (`:314`) as the one pathless, `narrowed` row. `McpTool.method`/`path` are
  optional for exactly that row (`:67-73`).
- `body?: "json" | "base64"` (`:84-90`); `base64` is `upload_asset` alone.
- `upload_asset` (`:569-591`): `required: ["filename", "data"]`, `query: ["filename", "access"]`,
  `body: "base64"`, `need: ASSETS`. Its `access` accepts `string | number | boolean` (no `null`).
- `update_asset` (`:593-613`) is the last row; the table has nineteen rows.
- `narrowed` (`:91-102`) marks a row the MCP layer gates itself with `ensureAccess`.

**The MCP route (`src/server/routes/mcp.ts`):**

- `dispatch` (`:181-255`) builds a sub-request to `{base}/api/v1{path}`, copies only
  `authorization`/`cookie` (`credentialHeaders`, `:172-179`), sets the scope header from
  `c.var.scope` (`:234`), and for `body === "base64"` calls `decodeBase64(args.data)` (`:245-247`).
- `tools/call` (`:454-480`) runs `ensureAccess` for a `narrowed` row (`:469`), then branches a
  pathless row to `previewDocument` (`:474-476`). Any `FolioError` thrown in a method is mapped by
  `rpcCodeFor` (`src/server/mcp/rpc.ts:117`): `bad_request` is `-32602`, everything else `-32603`,
  message verbatim (`rpc.ts:525-529`).
- `decodeBase64` (`:534-548`) calls `atob` on the whole string with no length check.
- `/mcp` reads the whole POST body with `c.req.text()` (`:494`); there is no body cap.
- `previewContext` (`:330-347`) shows the precedent for a pathless tool's context: the request URL
  as `origin`, the scope, the actor and the brand.

**The v1 upload route (`src/server/routes/api/index.ts:176-224`):**

- `POST /assets`, `requireAccess(rt, ASSETS)`; refuses with `unsupported` when no `media` bucket
  (`:178`); `filenameQuery` (`:180`), `accessQuery(c)` (`:183`), `contentLengthHeader(...,
  MAX_UPLOAD_BYTES)` (`:184`), `readCappedBody(c.req.raw.body, MAX_UPLOAD_BYTES)` (`:186`),
  `uploadAsset(db, media, { bytes, filename, site: requestScope(c, rt) ?? DEFAULT_SITE, access })`
  (`:187-192`), `describeOnUpload` on `waitUntil` when the brand has `describe.onUpload`
  (`:193-212`), `settleAssetWrite` (`:213-218`, the drain, the `assetAccessChanged` hook and the
  purge queue follow-up), `presentAssetRows` (`:219`), answering `{ asset, value, ...settled }`
  with `201` (`:220`). This JSON is what `upload_asset` returns, as the tool's text content
  (`routes/mcp.ts` `resultOf`, `:257-259`).
- `MAX_UPLOAD_BYTES = 20 * 1024 * 1024` (`src/server/assets.ts:40`). `readCappedBody`
  (`assets.ts:617-647`) throws `FolioError("too_large")` past the cap without buffering further.
  `uploadAsset` (`assets.ts:650`) sniffs the stored content type from the bytes and ignores any
  client header (`assets.ts:685-692`).
- `contentLengthHeader` (`src/server/validate.ts:1058-1065`) refuses a declared length over the cap
  before a byte is read; `filenameQuery` is `required(200)` (`validate.ts:971-973`).
- `accessQuery` (`src/server/routes/asset-write.ts:57-63`) parses `?access=` with
  `parseAccessQuery(domain, raw)` (`src/server/asset-access.ts:125`) and refuses `unsupported` on a
  scope that does not gate files; `settleAssetWrite` is `asset-write.ts:89-99`.

**Credentials and secrets:**

- Every credential is 32 random bytes stored as SHA-256; `src/server/auth/secrets.ts:7-9`: "There
  is no HMAC secret to configure, rotate or leak". `mintSecret` (`:28`), `hashToken` (`:44`).
- `assetSigning` is **optional** config (`src/server/types.ts:1000`), present only on hosts that
  sign gated files; its keys are checked to be at least 32 characters
  (`src/server/asset-signing.ts:25-39`). No other deployment-wide secret exists in `createFolio`.
- `readToken` (`src/server/auth/tokens.ts:193-209`) hashes the presented token, reads the row and
  stamps `last_used_at` in one batch, and answers null for a revoked or expired token.
  `deleteRevokedToken` (`tokens.ts:167-179`) removes a revoked token's row.
- `readSession` (`src/server/auth/session.ts:148-226`) reads the session, the user and every
  grant in one statement, and deletes an expired session or slides its renewal.
- `consumeChallenge` (`src/server/auth/challenges.ts:58-75`) and `consumeGrantCode`
  (`src/server/auth/grants.ts:145-175`) are the precedents for an atomic single-use claim in one
  statement. `site_grants` (`migrations/0011_sites.sql:138-151`) holds "a session's or a token's"
  code, `check ((session_id is null) <> (token_id is null))`, no foreign keys; `readGrant`
  (`grants.ts:200-259`) re-checks the holder on every read; `sweepGrants` (`grants.ts:313-325`) is
  called from `folio.sweepAuth` (`src/server/index.tsx:2174-2187`), whose report shape is the
  public `{ sessions, challenges, events }` (`src/server/types.ts:1435-1438`).

**Scope, actor and caching (`src/server/middleware.ts`, `src/server/index.tsx`,
`src/server/cache-request.ts`):**

- `withScope` (`middleware.ts:110-150`) reads `c.var.scope` and `c.var.brand` from the headers
  `handle()` wrote; `handle()` strips a `~<scope>` segment (`index.tsx:472`, `:1069-1080`) and on a
  deployment with `sites` answers everything under `{base}` on the admin origin (`:1077-1080`).
- `withActor` (`middleware.ts:390-418`) resolves the cookie or bearer (`auth/resolve.ts:84-116`),
  checks `Origin` only for a cookie-carrying unsafe request (`resolve.ts:137-147`), then calls the
  private `scopedActor` (`middleware.ts:266-336`), which computes a token's scopes on the scope
  (`tokenScopesOn`) or a person's effective role, and throws `forbidden` naming the scope when they
  do not reach it. `routeScope` (`:241-248`) classifies a bare path not in `UNSCOPED_PAGES`
  (`:218-227`) as `scoped`.
- `ensureAccess` (`:459-463`) is the in-handler gate; `requestScope` (`:570-572`) is `c.var.scope`
  with `sites`, `default` without.
- `withBindings` opens a `first-primary` D1 session for every non-GET request
  (`middleware.ts:66-91`), so a PUT reads its own and every earlier write.
- `cacheVerdictFor` (`cache-request.ts:106-133`): rule 1 bypasses every non-GET/HEAD; rule 6
  bypasses anything under `{base}` that is not `{base}/asset/`.

**The mount (`src/server/app.ts`):** `withBindings`, `withScope`, `withActor` on `*` (`:85-99`);
`/mcp` mounted on the bare tree when `config.mcp !== false` (`:239`); the `/api/*` JSON 404
terminator (`:254-256`); bare-mount routes follow (`:263-297`) and `shellRoutes`' wildcard is last
(`:318`).

**Errors (`src/server/errors.ts:14-66`):** codes `bad_request` 400, `unauthorized` 401,
`forbidden` 403, `not_found` 404, `conflict` 409, `too_large` 413, `unsupported` 501, `incomplete`
502, `unavailable` 503. There is no 410.

**Platform:** a Workers subrequest may not address an IP literal; it is refused with error 1003
("Direct IP Access Not Allowed") per Cloudflare's Workers known-issues page. Local `wrangler dev`
has no such refusal.

**Tests that pin today's shape:**

- `test/unit/mcp/tools.test.ts:113-125` asserts nineteen tools, one pathless (`preview_document`);
  `:353-356` asserts `upload_asset`'s body is `base64`; `:375-395` asserts the narrowed list is
  exactly `["preview_document", "delete_document"]`; `:397-419` maps every tool to its scope;
  `:144-160` asserts `upload_asset`'s `query` and `access` type.
- `test/unit/mcp/scopes.test.ts:128` and `test/workers/mcp.test.ts:592` assert an
  `assets:write` token is offered `["upload_asset", "update_asset"]`; `scripts/mcp-test.mjs:240`
  asserts the same live.
- `test/workers/mcp.test.ts:1061-1085` covers base64 decode and its refusal.
- `test/workers/scope-partition.test.ts:316-328` reads every mounted route off `app.routes`
  (skipping `ALL`); `:441-461` asserts a scoped route answers a named 403 off-scope; `:752`
  `SCOPED_BY_SQL`; `:774-960` fails on any `/:param` route not in `LOADERS`, `FENCED_ELSEWHERE`,
  `UNSCOPED_IDS` or `SCOPED_BY_SQL`.
- `test/workers/api-partition.test.ts:337-360` pins the v1 route list (`SINGLE`); it must not
  change.
- `test/workers/describe.test.ts:1458-1461` runs describe-on-upload against both upload routes.
- `test/workers/asset-access-routes.test.ts:686` covers `POST /api/v1/assets?access=`;
  `test/workers/multi-site-library.test.ts:154` covers a scoped v1 upload.
- `test/workers/smoke.test.ts:55-80` lists every table; `test/workers/migrations.test.ts:1979` lists
  every migration file; `test/unit/cli/doctor.test.ts:148-152` lists pending files after `0016`;
  `test/unit/cli/ledger.test.ts:145-176` ties each migration to its release's CHANGELOG section and
  a release's `rollback` to its headings.
- `CHANGELOG.md:8-9` says "D1 migrations arrive in minor versions".

## User stories

### An agent with a shell uploads a photograph
**As** an assistant connected over MCP with an `assets:write` token, running where it can execute
shell commands, **I want to** hand a local file to the media library without reading it into the
conversation, **so that** a 5 MB image costs a few hundred tokens instead of millions and arrives
byte for byte.

### An agent migrating a site imports images that are already online
**As** an assistant moving Harbour Travel's old pages into Folio, **I want to** pass
`https://www.harbour.example/img/hero.jpg` to `upload_asset` as `url`, **so that** the Worker
fetches it and I never handle the bytes.

### A site owner revokes a token mid-task
**As** an administrator who has just revoked a leaked token, **I want** every upload URL that token
minted to stop working at once, **so that** revocation means what it says.

## Architecture decisions

### 1. The upload URL is a hashed random secret in a D1 row, single use, re-checking its holder on every use

`create_upload` mints `mintSecret()` (32 random bytes, 64 hex), stores only its SHA-256 as the
primary key of an `upload_tickets` row together with the holder (the token's id or the session's
id), the scope, the filename, the raw access value and the declared size, and puts the secret in the
URL. The PUT looks the row up by hash, **re-resolves the holder from its current row** (revoked,
expired, signed out, narrowed scopes or a lowered role all refuse), and claims the row with one
`delete … returning` statement, so two PUTs of one URL cannot both win. It is the same discipline
as sign-in links (`challenges.ts:58`) and preview grants (`grants.ts:145`): no secret to
configure, a leaked database yields no usable URL, and revocation needs no blocklist.

**Rejected: a stateless HMAC-signed URL.** It needs a deployment-wide key, and Folio has none:
`assetSigning` is optional (`types.ts:1000`) and exists only on hosts that sign gated files, so
reusing it would make `create_upload` absent on most deployments, and a new required secret would
make every consumer configure one before the tool works. It also cannot be single use without
state, so a URL in a transcript could upload repeatedly for its whole lifetime.
**Rejected: a Durable Object per ticket or per scope.** `SpaceDO` is storage-free by its own
decision 1 (`src/server/space-do.ts:5-12`) and a new class is a wrangler migration in every
consumer's config, a heavier change than one D1 table.
**Rejected: reusing `site_grants`.** A row there with `code_hash` set is a redeemable preview code:
`consumeGrantCode` would turn an upload secret presented at `{base}/site/enter` into a draft-reading
grant, so the upload URL would carry more authority than it was minted for.
**Rejected: an object in the media bucket as the ticket store.** The bucket is what
`{base}/asset/:key` serves, and auth state does not belong beside public bytes.

### 2. A migration, `0020_upload_tickets.sql`, ships in the minor

Decision 1 needs a table, and no existing table can hold a ticket without lending it another
table's authority (decision 1's `site_grants` and `login_challenges` cases). The table is purely
additive and nothing in v1.8.6 reads it, so a rollback to v1.8.6 is safe and the ledger class is
`safe`. It is why the release is a minor: `CHANGELOG.md` says "D1 migrations arrive in minor
versions", and that sentence stands.
**Rejected: no migration at the cost of single use or a new secret** (decision 1's HMAC case):
the brief allows a migration where correctness needs one, and a reusable URL that outlives its
holder's revocation is the correctness failure this feature must not have.

### 3. The URL is `{base}/~<scope>/upload/:ticket`, unversioned, on the bare mount

`PUT {origin}{base}/upload/<secret>` on a deployment with no `sites`, and
`PUT {origin}{base}/~<scope>/upload/<secret>` with `sites`, where `origin` is the MCP request's own
origin (the admin origin on a multi-site deployment, `index.tsx:1077-1080`). The `~<scope>` segment
is always written on a multi-site deployment, even for a bound token, so the scope and brand reach
the route through the ordinary `handle()` → `withScope` path.
**Rejected: `{base}/api/v1/uploads/:ticket`.** A version segment is a promise to somebody's script
(`api-partition.test.ts`), and no script constructs this URL: the server mints it, it lives ten
minutes, and only the server that minted it (or the next deploy) ever answers it. A script holding
a token already uploads with `POST /api/v1/assets`. `SINGLE` in `api-partition.test.ts` stays
unchanged, which is the proof.
**Rejected: `{base}/api/uploads/:ticket`.** Internal admin JSON lives there; the upload URL is
reached by `curl`, not by the admin, and it answers the v1 envelope, so it belongs beside `/mcp` on
the bare mount.

### 4. The ticket, not the request, is the credential; the route reuses `scopedActor` and `ensureAccess`

The PUT handler ignores the request's own cookie and bearer for authority. It resolves the
ticket's holder to an `Actor` (`readTokenById`, `readSessionActor`, decision 9), passes it through
`scopedActor` (exported from `middleware.ts` for this, unchanged) so a token's scopes and a person's
role are computed on the URL's scope exactly as `withActor` computes them for `/mcp`, then
`ensureAccess(rt, actor, ASSETS)`, then `c.set("actor", actor)` so `settleAssetWrite`'s hook and
audit attribution (`actorString`) read `token:<name>` or the user id, as for `upload_asset`. Under
`auth: 'open'` the holder is null and every gate passes, as everywhere else.
`withActor` still runs first, as it does for every route: a request that carries a cookie whose
holder has no role on the scope is refused by it with a named 403 before the ticket is read. The
returned `curl` sends no credential, so this only reaches a caller who adds one.
**Rejected: teaching `resolveActor`/`credentialOf` a fourth credential kind.** That would make an
upload secret a credential `withActor` resolves on every path, and the reason a preview grant is
confined to `GRANT_READS` (`middleware.ts:347`) applies here with more force.
**Rejected: dispatching the PUT internally to `POST /api/v1/assets` with a synthesised
credential.** `routes/mcp.ts:130-131`: "A signed internal header that skipped the gate is how a gate
stops being one."

### 5. One upload code path: `ingestUpload` in `routes/asset-write.ts`

The body of `POST /api/v1/assets` from `readCappedBody` to the `201` (`routes/api/index.ts:185-223`)
moves verbatim into `ingestUpload(c, rt, { filename, access, max, size })`, and both the v1 route
and the PUT route call it. Access inheritance (`uploadAsset` with `asset-access.ts`), the purge
follow-up (`settleAssetWrite`), describe-on-upload, scope and brand (`requestScope`, `brandOf`) are
therefore one implementation; the PUT cannot answer differently from `upload_asset` without the v1
route doing so too.
**Rejected: a second copy of the six steps in the new route.** `describe.test.ts:1458` exists
because two upload routes drifted once already (`routes/api/index.ts:158-175`).

### 6. `create_upload` is a pathless, `narrowed` tool, like `preview_document`

`need: ASSETS`, `narrowed: true`, no `method`/`path`; `tools/call` gates it with `ensureAccess`
before it runs, and a pathless-tool table in `routes/mcp.ts` maps the name to its handler
(`createUpload` in `src/server/mcp/upload.ts`). It is offered to exactly the credentials offered
`upload_asset`.
**Rejected: a v1 route `POST /api/v1/uploads` behind a route-backed tool.** It would publish a
ticket API to every script forever (decision 3), for a capability only an agent that must not hold
its token in a shell needs. The header rule "A verb that is not a v1 route cannot be a tool" gains
its second named exception, and the header says so.

### 7. Arguments: `filename` required, `access` and `size` optional; no content type

`filename` (validated by `filenameQuery`), `access` (same type and semantics as `upload_asset`'s,
validated at mint time by `parseAccessQuery` against the brand's gate field so a bad value is
refused before the agent uploads, and re-validated at PUT time against the gate as it then is),
and `size` (integer bytes, 1 to `MAX_UPLOAD_BYTES`; when given, the PUT must be exactly that long).
No content-type argument: `uploadAsset` sniffs the type from the bytes and never trusts a header
(`assets.ts:685-692`), so a declared type would be a value nothing reads.
**Rejected: `size` required.** An agent can always learn it (`stat`), but a missing size should
not stop an upload; the 20 MB cap still applies.

### 8. Ten minutes, single use, claimed before the body is read

`UPLOAD_TICKET_TTL_MS = 600_000`. The PUT checks everything that can be checked from headers
first (ticket, holder, access, `Content-Length` against `size` and the cap) so a malformed request
does not spend the URL, then claims the row, then reads the body. A body that then fails (too long,
shorter than `size`, empty) has spent the URL; the agent calls `create_upload` again.
**Rejected: claiming after a successful write.** Two concurrent PUTs would both upload for the
length of the transfer, which is seconds for a large file.
**Rejected: releasing the claim on a failed body.** It reopens the window decision 1 closes, to
save the agent one tool call.

### 9. Holder readers by id, not by presented secret

`readToken` becomes `hashToken` then `readTokenById(db, id, now)`, the same batch (row plus
`last_used_at` stamp), so a PUT counts as use of the token exactly as a tool call does.
`readSessionActor(db, sessionId, now)` runs `readSession`'s select, shared as one constant, and
answers null for an expired session **without** the delete or the sliding renewal: the PUT is the
token's or session's use, not a browser's visit.
**Rejected: joining the holder inside the claim statement only.** The route needs the actor itself
(scopes, role, grants) to run `scopedActor` and attribute the write, so the readers are needed
either way.

### 10. `upload_asset`'s `data` is capped at 262 144 bytes decoded, checked on the string before `atob`

`MAX_INLINE_BYTES = 256 * 1024` and `MAX_INLINE_BASE64 = Math.ceil(MAX_INLINE_BYTES / 3) * 4`
(349 528 characters), in `src/server/mcp/bytes.ts`. `decodeInline` refuses a string longer than
`MAX_INLINE_BASE64` before calling `atob`, then refuses a decoded length over `MAX_INLINE_BYTES`
(base64 with embedded whitespace can pass the first check). Both refusals are `-32602` (an
`RpcFault(INVALID_PARAMS)`, as base64 refusals are today) naming `create_upload` and `url`. The
JSON-RPC body has already been parsed by then; the cap exists to keep bytes out of the model, not
to bound the request.
**Rejected: enforcing it on the v1 route.** `POST /api/v1/assets` takes raw bytes from scripts and
its 20 MB cap is correct there.

### 11. `url` is fetched in the MCP layer, guarded, and becomes the same sub-request body

`upload_asset` takes exactly one of `data` and `url` (`body: "bytes"`, replacing `"base64"`).
`fetchUploadUrl` (`src/server/mcp/bytes.ts`) fetches with `redirect: "manual"`, no credentials, a
`user-agent: folio/<FOLIO_VERSION> (upload_asset)`, one `AbortSignal.timeout(15_000)` covering every
hop and the body, at most 3 redirects with each `Location` re-screened, and `readCappedBody(body,
MAX_UPLOAD_BYTES)`; the bytes then go to `POST /api/v1/assets` through `dispatch` exactly as decoded
`data` does. The screen (`refusedUrl`) refuses: a scheme other than `http:`/`https:`; a URL with a
username or password; an explicit port other than the scheme's default; any IP literal, v4 or v6
(the platform refuses them anyway, per Ground truth's Platform entry, so refusing them here gives a
clear message and holds under `wrangler dev` too); `localhost` and any name ending `.localhost`,
`.local`, `.internal` or `.home.arpa`; a single-label host; and the deployment's own hosts and
domain (a Worker fetching its own route does not reach itself, the file is already in the library, and
Implementation notes records the widened rule).
**Rejected: `POST /api/v1/assets?url=`.** That makes a server-side fetch a v1 contract for every
token holder's script, widening the fetch surface beyond agents and promising it forever.
**Rejected: resolving hostnames to check their addresses.** workerd has no resolver; a DNS-over-HTTPS
pre-check would be answered by a different resolver than the one `fetch` uses, so it proves nothing
(see Risks under Edge cases).

### 12. Minor release, with an additive migration and one narrowed tool argument

v1.9.0 is a minor because it carries `0020_upload_tickets.sql` and `CHANGELOG.md` promises that D1
migrations arrive in minor versions. Semver here governs the `exports` surface and `createFolio`
keys (`CLAUDE.md`, the licence table); neither changes. MCP tool arguments are discovered per
session and are not in that row, so capping `data` is a sanctioned behaviour change, recorded in
`CHANGELOG.md` under "Changed" with "Breaking changes: none". The migration is additive and listed in
the ledger with `apply: before-deploy` and rollback class `safe`.
**Rejected: a patch (v1.8.7).** It would need the CHANGELOG promise reworded to let a patch carry a
migration, to save a version number.

### 13. `mcp: false` removes the upload route too

The route is mounted inside the same `config.mcp !== false` condition as `/mcp` (`app.ts:239`):
only `create_upload` mints tickets, so without MCP the route could only ever answer 404.
**Rejected: always mounting it.** A host that opted out of the agent surface should gain no new
path.

## Wire & schema changes

### D1 migration `0020_upload_tickets.sql`

```sql
-- One-time upload URLs minted by MCP's create_upload (docs/specs/platform/mcp-upload-handoff.md).
--
-- `id` is the SHA-256 of the secret in the URL, as for sessions and site_grants: the URL exists in
-- the agent's context and nowhere else. The holder is a session or a token; both are null only
-- under `auth: 'open'`. The PUT re-reads the holder, so revoking it ends the URL. No foreign keys,
-- following site_grants (0011): a row whose holder is gone is refused by the holder read, and
-- folio.sweepAuth deletes expired rows. A PUT deletes its row to claim it.
create table upload_tickets (
  id         text primary key,
  session_id text,
  token_id   text,
  site_id    text not null,
  filename   text not null,
  -- the raw `access` argument as text (what `?access=` would carry), re-parsed at the PUT
  access     text,
  -- declared byte count; the PUT must match it exactly when present
  size       integer,
  created_at integer not null,
  expires_at integer not null,
  check (session_id is null or token_id is null)
);
create index upload_tickets_expiry on upload_tickets (expires_at);
```

Additive. A v1.8.6 Worker never reads it.

### Core types

None. No `Doc`, `Blok`, `Field`, `Mutation`, `Resolution` or protocol change.

### New or changed MCP tools

**`create_upload`** (new, twentieth; `need: ASSETS`, `narrowed`, pathless). Placed in `MCP_TOOLS`
immediately before `upload_asset`.

- Input: `{ filename: string (required), access?: string | number | boolean, size?: integer }`,
  `additionalProperties: false`.
- Description (exact text): "Get a one-time URL to upload a file from your shell, so its bytes never
  pass through this conversation. Run the returned `curl` command (from the directory holding the
  file, or with the file's path in place of its name) within ten minutes; the URL accepts one PUT
  of the raw file and answers exactly what upload_asset answers: the asset and the value an `asset`
  field takes. Prefer this to upload_asset whenever you can run shell commands. `access` works as on
  upload_asset; `size`, if given, must be the file's exact byte count."
- Result: one text content item, JSON:
  `{ "url": "<absolute URL>", "method": "PUT", "expiresAt": "<ISO 8601>", "maxBytes": <size or
  20971520>, "curl": "curl -sS --fail-with-body -T '<filename>' '<url>'" }`. Both operands are
  single-quoted with `'` escaped as `'\''`.
- Refusals: no `media` bucket → `unsupported` "No media bucket is configured" (`-32603`); bad
  `filename` or `size` → `bad_request` (`-32602`); `access` on a scope that does not gate files →
  `unsupported`; an `access` value the gate field refuses → `bad_request`; `size` over 20 MB →
  `too_large`; a credential without `assets:write`/editor → `forbidden` naming the scope.

**`upload_asset`** (changed). Input `{ filename (required), data?, url?, access? }`, `required:
["filename"]`; exactly one of `data`/`url`. `body: "bytes"`.

- Description (exact text): "Upload an image or file to the media library and get back the value an
  `asset` field takes. If you can run shell commands, use create_upload instead: it sends the file
  without passing its bytes through this conversation. Otherwise give exactly one of `data`, the
  file base64-encoded (at most 256 KB decoded), or `url`, a public http(s) address the server
  fetches (at most 20 MB)."
- `data` description: "The file bytes, base64-encoded. At most 256 KB once decoded; for anything
  larger use create_upload or `url`."
- `url` description: "A public http or https URL the server downloads the file from (no IP
  addresses, private names or non-standard ports; at most 3 redirects, 15 seconds and 20 MB)."

`upload_asset` failures, all through `tools/call`:

| Case | Error | JSON-RPC code |
| --- | --- | --- |
| both or neither of `data`/`url` | `RpcFault` "Pass exactly one of data or url (or call create_upload)." | -32602 |
| `data` not a string, or not base64 | `RpcFault`, today's messages | -32602 |
| `data` longer than 349 528 chars, or over 262 144 bytes decoded | `RpcFault` "data is over the 256 KB inline limit. Use create_upload to send the file from a shell, or url if it is online." | -32602 |
| `url` unparseable, scheme not http(s), userinfo present, non-default port | `bad_request` naming the rule | -32602 |
| `url` host an IP literal, a private name, single-label, or this deployment's origin | `bad_request` "url's host '<host>' is not a public name" (own origin: "…is this deployment; reference the existing asset or use create_upload") | -32602 |
| redirect `Location` failing the same screen, or missing | `bad_request` "url redirected to '<location>', which is refused: <reason>" | -32602 |
| more than 3 redirects | `bad_request` "url redirected more than 3 times" | -32602 |
| upstream answered 4xx | `bad_request` "url answered <status>. If the site blocks automated downloads, fetch the file yourself and use create_upload." | -32602 |
| upstream answered 5xx, network failure | `unavailable` "Could not fetch url (<status or 'no answer'>); try again later" | -32603 |
| 15 s elapsed (headers or body) | `unavailable` "url did not finish within 15 seconds" | -32603 |
| declared `content-length` or streamed body over 20 MB | `too_large` "File is larger than 20MB" | -32603 |
| empty body | the v1 route's `bad_request` "Empty upload" | -32602 |

### New route

`PUT {base}/upload/:ticket` (and `{base}/~<scope>/upload/:ticket`), bare mount, mounted only when
`config.mcp !== false`, registered before `shellRoutes`. `ALL` on the same path answers `405` with
`allow: PUT` and no body, so a GET, HEAD or OPTIONS (a browser preflight) never reaches the shell
and no CORS header is ever sent.

- Auth: the ticket (decision 4). The request's own credential is not consulted by the handler.
- Request: raw file bytes as the body; any query string is ignored; `content-type` is ignored.
- Body limit: `size` when the ticket has one, else `MAX_UPLOAD_BYTES` (20 MB); declared
  `content-length` checked before the claim, `readCappedBody` after.
- Response: `201` with exactly `POST /api/v1/assets`'s JSON (`{ asset, value, purge? }`), from
  `ingestUpload`.
- Errors (the v1 envelope, `errors.ts`), in the order the handler checks:

| Step | Condition | Answer | Ticket spent |
| --- | --- | --- | --- |
| 1 | `:ticket` not 64 lowercase hex | `404 not_found` "This upload URL is unknown, used or expired. Call create_upload again." | no |
| 2 | no row with that hash, for this request's scope, unexpired | same `404` | no |
| 3 | session mode and the holder's token is revoked or expired, or session gone or expired, or the row has no holder | `401 unauthorized` "The credential that created this upload URL is no longer valid." | no |
| 4 | holder no longer reaches the scope (`scopedActor`) | `403 forbidden` naming the scope | no |
| 5 | holder lacks `ASSETS` (`ensureAccess`) | `403 forbidden`, `refusalOf`'s message | no |
| 6 | no `media` bucket | `501 unsupported` | no |
| 7 | stored `access` no longer valid for the gate (`parseAccessQuery`) | `400 bad_request` / `501 unsupported` | no |
| 8 | declared `content-length` over the limit | `413 too_large`; differs from `size` → `400 bad_request` "The file is N bytes; create_upload was told M." | no |
| 9 | claim (`delete … returning`) finds no row (a concurrent PUT won, or it expired) | `404` as step 1 | — |
| 10 | body over the limit / not exactly `size` / empty | `413` / `400` / `400 "Empty upload"` | yes |

`cacheVerdictFor`: `PUT` is `bypass` by rule 1, and `GET {base}/upload/…` is `bypass` by rule 6. No
change to `cache-request.ts`; the unit test gains both cases so a future path change cannot move it
under `{base}/asset/`.

## Acceptance criteria

### The handoff

```
GIVEN a token with assets:write and an MCP session on a single-site deployment
WHEN it calls create_upload { filename: "hero.png" } and PUTs a PNG to the returned url
THEN the PUT answers 201 with { asset, value } of the same shape upload_asset answers
AND the asset row has filename "hero.png", site_id 'default', and a content type sniffed from the bytes
AND the upload_tickets row is gone
AND a second PUT of the same url answers 404 not_found
```

```
GIVEN a ticket minted at ~alpha by a token bound to alpha
WHEN the same secret is PUT at ~bravo, and at {base}/upload/<secret> with no scope
THEN both answer 404, the row still exists, and a PUT at ~alpha then answers 201 with site_id 'alpha'
```

```
GIVEN a ticket minted by a token
WHEN the token is revoked (or expires, or loses assets:write) before the PUT
THEN the PUT answers 401 (revoked or expired) or 403 (scope removed), and no asset or object is written
```

```
GIVEN a ticket minted through a session cookie on /mcp
WHEN the session is signed out before the PUT
THEN the PUT answers 401
```

```
GIVEN a gating brand and create_upload { filename, access: "members" }
WHEN the file is PUT
THEN the asset's own access is "members", effective_access is "members", and the answer carries purge.pending
AND an ungated scope refuses create_upload's access with unsupported before any ticket is written
```

```
GIVEN a ticket older than ten minutes
WHEN it is PUT
THEN 404, and folio.sweepAuth deletes the row
```

```
GIVEN create_upload { filename, size: 100 }
WHEN the PUT declares content-length 101
THEN 400 before the claim, and the url still works for a 100-byte PUT
```

### `upload_asset`

```
GIVEN data of exactly 262144 decoded bytes
WHEN upload_asset is called
THEN it uploads
AND 262145 bytes, or a 349529-character string, is refused -32602 naming create_upload, without atob being called for the long string
```

```
GIVEN url "https://images.example/a.png" answering 302 to "http://127.0.0.1/x"
WHEN upload_asset { filename, url } is called
THEN -32602 naming the refused redirect, and the second location is never requested
```

```
GIVEN both data and url, or neither
THEN -32602 "Pass exactly one of data or url"
```

### Discovery

```
GIVEN a token holding only assets:write
WHEN it calls tools/list
THEN it is offered exactly create_upload, upload_asset, update_asset, in that order
AND a content:read token is offered none of the three
```

## Implementation plan

Every phase leaves `pnpm typecheck`, `./node_modules/.bin/biome ci .` and `pnpm test` green, gated
on exit codes. Phases 1, 2 and 4a share no file and may run in parallel; 3 needs 1 and 2; 4b needs
3 and 4a; 5 needs 4b.

### Phase 1: the ticket store (parallel with 2 and 4a)

Files:
- `migrations/0020_upload_tickets.sql` (new, the SQL above).
- `src/server/upload-tickets.ts` (new): `UPLOAD_TICKET_TTL_MS = 600_000`; `UPLOAD_SECRET =
  /^[0-9a-f]{64}$/`; `mintUploadTicket(db, holder: { tokenId } | { sessionId } | null, site,
  { filename, access: string | null, size: number | null }, now)` → `{ secret, expiresAt }`;
  `readUploadTicket(db, secret, site, now)` → the row or null (screens the secret, binds `site_id`
  and `expires_at > now`); `claimUploadTicket(db, secret, site, now)` → boolean, one `delete from
  upload_tickets where id = ? and site_id = ? and expires_at > ? returning id`;
  `sweepUploadTickets(db, now)` → `delete … where expires_at <= ?`.
- `src/server/auth/tokens.ts`: extract `readTokenById(db, id, now)` from `readToken` (`:193-209`);
  `readToken` hashes then calls it.
- `src/server/auth/session.ts`: hoist `readSession`'s select (`:154-162`) to a module constant;
  add `readSessionActor(db, sessionId, now)` building the same `UserActor`, null for missing or
  expired, no writes.
- `src/server/index.tsx` (`sweepAuth`, `:2174-2187`): `await sweepUploadTickets(db, now)` after
  `sweepGrants`, not counted in the report.
- Tests: `test/workers/upload-tickets.test.ts` (new): mint stores only the hash; read honours site
  and expiry; claim succeeds once and a second claim is false; a claim at another site is false and
  leaves the row; sweep removes expired rows only; `readTokenById` is null for revoked and expired
  and stamps `last_used_at`; `readSessionActor` is null for an expired session and leaves the row
  and its `expires_at` untouched. `test/workers/smoke.test.ts` table list gains `upload_tickets`;
  `test/workers/migrations.test.ts` name list gains `0020_upload_tickets.sql` and a `describe
  ("upload_tickets")` asserting the column list and the check constraint;
  `test/unit/cli/doctor.test.ts:148-152` pending list gains `0020_upload_tickets.sql` (the
  `:191-210` case installs only pre-`0016` files and is unaffected).
- Verify by breaking it: drop `and site_id = ?` from `claimUploadTicket` → "a claim at another site
  is false and leaves the row" goes red; make `readSessionActor` call `readSession`'s renewal →
  "leaves its expires_at untouched" goes red. Restore both.

### Phase 2: one upload code path (parallel with 1 and 4a)

Files:
- `src/server/routes/asset-write.ts`: add `ingestUpload<Env>(c, rt, { filename, access, max, size
  })`: `readCappedBody(c.req.raw.body, max)`; when `size` is set and the length differs, `bad_request`
  "The file is N bytes; create_upload was told M."; then `routes/api/index.ts:187-220` verbatim
  (upload, describe on `waitUntil`, `settleAssetWrite`, `presentAssetRows`, `201`), wrapped in
  `try … rethrow`.
- `src/server/routes/api/index.ts` (`:176-224`): keep the media, filename, access and
  content-length checks, then `return ingestUpload(c, rt, { filename, access, max:
  MAX_UPLOAD_BYTES })`.
- Tests: none new; the guard is the existing suite. `asset-access-routes.test.ts:686`,
  `describe.test.ts:1458-1461` ("the versioned route"), `multi-site-library.test.ts:154`,
  `api.test.ts`'s upload cases and `mcp.test.ts:1061` must stay green unchanged.
- Verify by breaking it: delete the `settleAssetWrite` call inside `ingestUpload` →
  `asset-access-routes.test.ts` "POST ?access= stores the value, and the list carries both fields"
  goes red (no `purge` key); delete the describe block → `describe.test.ts` "describing a new
  upload through the versioned route" goes red. Restore both.

### Phase 3: the PUT route (after 1 and 2)

Files:
- `src/server/middleware.ts`: `export` `scopedActor` (`:266`), body unchanged, with a comment
  naming its second caller.
- `src/server/routes/upload.ts` (new): `uploadRoutes<Env>(rt)` with `PUT /upload/:ticket` running
  the steps in the route table above in that order (steps 3 to 5 skipped under `auth: 'open'`;
  step 4 only with `sites`, returning its `Response` if it answers one), then `c.set("actor",
  actor)`, then `ingestUpload(c, rt, { filename, access, max: size ?? MAX_UPLOAD_BYTES, size })`;
  and `ALL /upload/:ticket` → `405`, `allow: PUT`, empty body.
- `src/server/app.ts`: `if (config.mcp !== false) app.route("/", uploadRoutes<Env>(rt));` on the
  bare mount after `handoffRoutes` (`:297`) and before `editorPageRoutes` (`:317`), with a comment
  pointing at this spec.
- Tests:
  - `test/workers/upload-route.test.ts` (new): every row of the route table (status, code, and
    whether the row survives), the 201 body compared key for key with a `POST /api/v1/assets` of
    the same bytes (ids, keys and times excluded), the actor attribution of the
    `assetAccessChanged` hook (`token:<name>`), `auth: 'open'`, a token losing `assets:write`, a
    session signed out, and that a request carrying another person's cookie with no role on the
    scope is refused by `withActor` and leaves the row.
  - `test/workers/scope-partition.test.ts`: add `"PUT /upload/:ticket"` to `SCOPED_BY_SQL` (`:752`)
    and its own cases: a ticket minted for `alpha` (by `mintUploadTicket`) is 404 at `/~bravo` and
    with no scope and the row survives, then 201 at `/~alpha` with `site_id = 'alpha'`; a ticket
    minted for `north` is 404 at `/~alpha`. The status walks must pass unchanged with the new route
    in `MOUNTED`.
  - `test/workers/api-partition.test.ts`: `PUT /folio/api/upload/x` and `PUT
    /folio/api/v1/upload/x` answer the JSON 404; `GET /folio/upload/x` answers `405` with `allow:
    PUT`; `SINGLE` unchanged.
  - `test/workers/describe.test.ts`: a third case beside `:1458`, describing an upload made through
    the PUT route.
  - `test/workers/asset-access-routes.test.ts`: a PUT with a ticket carrying `access` stores it
    and answers `purge`.
  - `test/unit/server/cache-request.test.ts`: `PUT` and `GET` of `{base}/upload/<hex>` are
    `bypass`.
- Verify by breaking it: replace the holder resolution with `c.var.actor` → "a token losing
  assets:write is 403" and the revoked-token rows go red; remove `ensureAccess` → "a token losing
  assets:write" goes red; bind the request's scope out of `readUploadTicket` → the
  `scope-partition.test.ts` cross-site case goes red; move the claim after `ingestUpload` → the
  concurrent-PUT case (two PUTs started together, exactly one 201) goes red. Restore all.

### Phase 4a: `upload_asset`'s cap and `url` (parallel with 1, 2 and 3)

Files:
- `src/server/mcp/bytes.ts` (new): `MAX_INLINE_BYTES`, `MAX_INLINE_BASE64`,
  `URL_FETCH_TIMEOUT_MS = 15_000`, `MAX_REDIRECTS = 3`; `decodeInline(value)` (today's
  `decodeBase64`, moved, with the two cap checks of decision 10); `refusedUrl(url: URL, self:
  string): string | null` (pure, decision 11's screen, answering the reason); `fetchUploadUrl(raw,
  { self, fetch = globalThis.fetch })` → `ArrayBuffer`, with the error table above.
- `src/server/mcp/tools.ts`: `body?: "json" | "bytes"` and its comment; the `upload_asset` row per
  "New or changed MCP tools" (properties `filename`, `data`, `url`, `access`; `required:
  ["filename"]`; `body: "bytes"`).
- `src/server/routes/mcp.ts`: in `dispatch`, `tool.body === "bytes"` → exactly-one check, then
  `decodeInline(args.data)` or `await fetchUploadUrl(args.url, { self: new URL(c.req.url).origin
  })`; delete the local `decodeBase64` (`:534-548`).
- Tests:
  - `test/unit/mcp/bytes.test.ts` (new): `decodeInline` at 262 144 bytes passes, 262 145 refused,
    a 349 529-character string refused with `vi.spyOn(globalThis, "atob")` not called; `refusedUrl`
    as a table (schemes, userinfo, ports `:443` normalised away and `:8443` refused, `127.0.0.1`,
    `[::1]`, `0x7f.1` normalised by `URL` to an IP literal, `localhost`, `a.localhost`, `x.local`,
    `svc.internal`, `printer.home.arpa`, `intranet`, the own origin, and accepted
    `https://images.example/a.png`); `fetchUploadUrl` against a stub fetch recording requested URLs:
    a 302 to `http://127.0.0.1/` refused with only one request made, four redirects refused, a
    declared 30 MB refused before the body is read, a streamed 21 MB refused, 404 → `bad_request`,
    503 → `unavailable`, a stub that never resolves → `unavailable` after the timeout (with fake
    timers), `redirect: "manual"` and no `authorization`/`cookie` on every request.
  - `test/unit/mcp/tools.test.ts`: `:353-356` asserts `body` is `bytes`; `upload_asset`'s
    `required` is `["filename"]` and its properties are exactly `access, data, filename, url`.
  - `test/workers/mcp.test.ts`: keep `:1061` and `:1077`; add "refuses data over 256 KB naming
    create_upload", "refuses both data and url", and "uploads from url" with `vi.stubGlobal("fetch",
    …)` answering a PNG (the precedent is `describe.test.ts:1641-1642`).
- Verify by breaking it: delete the pre-`atob` length check → the `atob` spy test goes red; change
  `redirect: "manual"` to `"follow"` → the "only one request made" assertion goes red. Restore both.

### Phase 4b: `create_upload` (after 3 and 4a)

Files:
- `src/server/mcp/upload.ts` (new): `createUpload(rt, ctx: UploadContext, args)` →
  `RpcResult`. `UploadContext` is `{ origin, scope, actor, brand, db, media: boolean }`. Validates
  `filename` (`filenameQuery`), `size`, `access` (`parseAccessQuery` with the brand's
  `gate?.assets`, `unsupported` without), refuses no `media`, derives the holder from the actor
  (`token` → `tokenId`, `user` → `sessionId`, null only when `rt.auth.mode !== "session"`, a
  `grant` refused `forbidden`), calls `mintUploadTicket`, builds the URL per decision 3 and the
  `curl` string with a `shellQuote` helper.
- `src/server/mcp/tools.ts`: the `create_upload` row before `upload_asset`; update the header
  (`:1-25`: twenty rows, eighteen route-backed, two pathless, and the exception's reason).
- `src/server/routes/mcp.ts`: an `uploadContext(c)` beside `previewContext`; replace the single
  pathless branch (`:474-476`) with a lookup `{ preview_document, create_upload }` keyed by name;
  a pathless name with no entry is a programming error (`throw new Error`).
- Tests:
  - `test/unit/mcp/tools.test.ts`: `:113-125` becomes twenty tools, pathless `["preview_document",
    "create_upload"]`; `:375-395` narrowed list `["preview_document", "delete_document",
    "create_upload"]`; `:397-419` gains `create_upload: "assets:write"`; `create_upload`'s
    `required` is `["filename"]` and its properties exactly `access, filename, size`.
  - `test/unit/mcp/scopes.test.ts:89`, `:128`, `:162`, and `test/workers/mcp.test.ts:592`:
    `["create_upload", "upload_asset", "update_asset"]`.
  - `test/workers/mcp.test.ts`: "create_upload answers a url and curl; a PUT to it answers what
    upload_asset answers" (tool call, then `SELF.fetch` PUT, then compare with an `upload_asset` of
    the same bytes); "create_upload with sites writes ~<scope> into the url, also for a bound token
    calling without one"; "create_upload refuses access on an ungated scope and writes no ticket";
    "a content:read token calling create_upload by name is refused naming the scope".
  - `scripts/mcp-test.mjs` (`:233-280`): the assets:write list, and a live mint → `fetch` PUT →
    replay-404 sequence.
- Verify by breaking it: drop `narrowed: true` from the row → the content:read call-by-name case
  goes red (nothing else gates a pathless tool); write the URL without `~<scope>` → the bound-token
  case's PUT answers 404 and goes red. Restore both.

### Phase 5: documents and release bookkeeping (after 4b)

- `package.json` `version` → `1.9.0`; `src/server/version.ts` `FOLIO_VERSION` → `"1.9.0"`
  (`test/unit/server/version.test.ts` enforces the pair).
- `upgrade-ledger.json`: `migrations["0020_upload_tickets.sql"] = { "release": "1.9.0", "apply":
  "before-deploy" }`; append the release `{ "version": "1.9.0", "rollback": "safe", "migrations": ["0020_upload_tickets.sql"],
  "headings": ["Uploads from an agent's shell (v1.9.0)"] }` plus a `date` field holding the day the release PR merges (`YYYY-MM-DD`), written in that PR as every release
  entry's is (`ledger.test.ts` requires a date on every release at or below `package.json`'s).
- `UPGRADING.md`: a schema-ledger row for `0020_upload_tickets.sql` ("`upload_tickets`, the one-time
  upload URLs MCP's `create_upload` mints" / "**Apply it before you deploy**: `create_upload` writes
  the table and `{base}/upload/:ticket` reads it, so a Worker deployed first fails both with `no
  such table`; nothing else reads it. Additive and safe ahead of the deploy."), avoiding the words
  "reindex" and "apply it, then deploy" (`ledger.test.ts:128-143` reads them); the landed-list
  sentence after the table gains `0020` and "the next free number is `0021`"; a `### Uploads from
  an agent's shell (v1.9.0)` entry under "Things that need an eye on upgrade": apply `0020` before
  deploying; `folio.sweepAuth` in the cron now also clears expired upload URLs; `upload_asset`'s
  `data` is capped at 256 KB and an agent is pointed at `create_upload`; `mcp: false` hosts get no
  new route; rolling back to v1.8.6 is safe (outstanding upload URLs stop answering).
- `CHANGELOG.md`: the preamble sentence at `:8-9` is left as it is; a `## 1.9.0` section naming
  `0020_upload_tickets.sql` (`ledger.test.ts:145-169` requires it), with "Added" (`create_upload`,
  `upload_asset`'s `url`), "Changed" (`data` capped at 256 KB; the tool lists of `assets:write`
  tokens gain `create_upload`) and "Breaking changes: None." with one sentence on why the cap is
  not a semver break (decision 12).
- `docs/mcp.md`: "Nineteen tools, eighteen…" (`:15`) → twenty, two not v1 routes; the scope table
  row (`:39`) and the "those two tools" sentence (`:47`) name three tools; a new section "Uploading
  files" (create_upload with a worked `curl`, the URL's lifetime, single use and revocation,
  `upload_asset`'s two modes and limits, and the `url` screen).
- `docs/handbook.md`: `:5972` "nineteen tools, eighteen…" → twenty; the `:5992` bullet gains
  `create_upload`; `:1356` names `create_upload`'s `access`.
- `docs/configuration.md` (`:945-953`): `mcp: false` also removes `{base}/upload/:ticket`; "on"
  still adds no surface a token could not already reach, since a ticket carries its holder's
  access and no more.
- `AGENTS.md` (`:571-579`): `create_upload` takes `access` too, and agents with a shell use it.
- `README.md` (`:74`): "eighteen tools" → "twenty tools", list `create_upload`.
- `CLAUDE.md`: "The two ledgers" gains `0020_upload_tickets.sql` (sixteen migrations, next free
  `0021`); "Where things live" says twenty tools, eighteen route-backed, two pathless; one invariant
  bullet: "An upload URL is a credential only on `PUT {base}/upload/:ticket`, and every PUT
  re-reads its holder; a ticket read without the request's scope bound, or a claim after the
  write, reopens what spec 48 closes."
- `docs/specs/README.md`: the claim sentences (`:346-348`, `:359`) record `0020` as landed for 48
  and `0021` as next free; spec 48's status line set to `done` with Implementation notes, as 45-47
  were.
- Tests: `test/unit/cli/ledger.test.ts` and `test/unit/server/version.test.ts` are the gates.
- Verify by breaking it: leave `0020_upload_tickets.sql` out of the CHANGELOG section →
  `ledger.test.ts` "attributes each migration to the release whose CHANGELOG section names it"
  goes red; set `FOLIO_VERSION` to `1.8.6` → `version.test.ts` goes red. Restore both.
- Then the release gates per `CLAUDE.md` "Releasing", plus `./scripts/e2e.sh
  scripts/mcp-test.mjs`, and on each consumer's staging: apply `0020` with `wrangler d1 migrations
  apply`, deploy, and run one `create_upload` → `curl` from a shell against the staging `/mcp`.

**Rollback.** Code: revert the release PR and redeploy v1.8.6; the table stays and is ignored.
Outstanding upload URLs answer whatever v1.8.6 answers for an unknown bare path, and expire within
ten minutes anyway. Nothing stored changes shape, so the ledger's `safe` holds.

## Edge cases

- **The response to a successful PUT is lost** → a replay is `404`; the file exists. An agent with
  `content:read` finds it with `GET /api/v1/assets?q=<filename>`; an `assets:write`-only agent
  cannot list and re-uploads, leaving a duplicate. Accepted: single use is the property that
  matters, and a duplicate is visible and deletable.
- **Two PUTs at once** → exactly one claims; the other is `404` at step 9.
- **A PUT carrying a cookie or bearer** → `withActor` resolves it first and may refuse it (a
  cross-site `Origin` with a cookie, or a holder with no role on the scope); the handler never uses
  it for authority. The `curl` sends neither.
- **A browser on another origin** → its preflight `OPTIONS` gets `405` with no CORS headers, so it
  cannot PUT. No CORS is offered because the URL is for a shell.
- **The token is bound to a group and the MCP session is scoped to a site in it** → the ticket is
  that site's; `scopedActor` on the PUT computes the same scopes the `/mcp` call had.
- **The gate field changes between mint and PUT (a deploy)** → step 7 re-parses `access` against
  the gate as it now is and refuses before the claim.
- **The scope is deleted between mint and PUT** → `withScope` answers `404` for the unknown scope.
- **`size` given and the body is chunked with no `content-length`** → the mismatch is found after
  the claim; the URL is spent and the agent mints again.
- **A token with an `expires_at` inside the ten minutes** → refused from that instant (step 3).
- **`auth: 'open'`** → tickets have no holder and need none; they are still scoped, single use and
  ten minutes long.
- **The URL appears in logs and the transcript** → it is a credential for ten minutes and one
  upload, bounded to the holder's scope and current access; that is the trade against holding the
  long-lived token in the shell, which is what the owner chose to avoid.
- **A hostname that resolves to a private address** (risk, named) → not detectable from workerd,
  which has no resolver. In production the request leaves through Cloudflare's network, which
  refuses IP-literal subrequests and does not route to RFC 1918 space without a VPC binding Folio
  does not use; under local `wrangler dev` a name pointing at `127.0.0.1` would be fetched. The
  exposure is to a token holder with `assets:write`, and only for a response that becomes a library
  file they can read back.
- **A host behind Cloudflare's "block AI bots"** → `url` is refused `403`; the message tells the
  agent to download and use `create_upload`.

## Testing requirements

**Unit (`test/unit/`):**
- `mcp/bytes.test.ts` (new): inline cap boundaries, `atob` not called past the string cap,
  `refusedUrl` table, `fetchUploadUrl` redirects, caps, timeout and status mapping.
- `mcp/tools.test.ts`, `mcp/scopes.test.ts`: twenty tools, two pathless, narrowed list, scope map,
  `assets:write` list, both upload tools' schemas.
- `server/cache-request.test.ts`: upload path `bypass` for PUT and GET.
- `cli/ledger.test.ts`, `cli/doctor.test.ts`, `server/version.test.ts`: the release bookkeeping.

**Workers (`test/workers/`, real workerd):**
- `upload-tickets.test.ts` (new): mint, read, claim once, site binding, sweep, holder readers.
- `upload-route.test.ts` (new): every row of the route's error table, parity with `POST
  /api/v1/assets`, attribution, `auth: 'open'`, concurrency.
- `scope-partition.test.ts`: `SCOPED_BY_SQL` entry and its cross-scope cases; the walks unchanged.
- `api-partition.test.ts`: the route off `/api`, `405` on GET, `SINGLE` unchanged.
- `mcp.test.ts`: create_upload end to end, data cap, exactly-one, url with stubbed fetch, lists.
- `describe.test.ts`, `asset-access-routes.test.ts`: the PUT route beside the two existing upload
  routes.
- `smoke.test.ts`, `migrations.test.ts`: the table and the file.

**End to end (`scripts/*.mjs` against a live dev server, `./scripts/e2e.sh`):**
- `scripts/mcp-test.mjs`: create_upload → PUT → replay 404, and the `assets:write` list. `url` is
  not exercised end to end: the screen refuses every local address, so it is covered by the
  workers test's stubbed fetch instead.

## Dependencies

- Spec 24 (`platform/mcp-server.md`): the tool table, `dispatch`, `narrowed`.
- Spec 43 (`platform/asset-access.md`): `access`, `settleAssetWrite`, the purge queue, reused
  unchanged through `ingestUpload`.
- Spec 23 (`foundation/multi-site.md`): `~<scope>`, `scopedActor`, the fence tests.
- Consumer action: apply `0020_upload_tickets.sql` before deploying v1.9.0. No new binding, secret or
  config key.

## Out of scope

- **A body cap on `POST {base}/mcp`.** The 256 KB `data` cap keeps bytes out of the model; capping
  the JSON-RPC request is a separate change touching every tool (`write_content` carries whole
  documents) and is not needed for this one.
- **Upload URLs for the admin or for scripts.** The admin uploads with its session; a script holds
  its token and uses `POST /api/v1/assets`.
- **Choosing a folder or tags on `create_upload`.** `upload_asset` cannot either; folder and tag ids
  have no versioned routes (`routes/api/index.ts:181-182`, `:235-236`).
- **Resumable or multi-part uploads.** The 20 MB cap fits one PUT.
- **Hostname resolution for `url`** (decision 11): workerd has no resolver and a separate DoH check
  proves nothing about the address `fetch` connects to.

## Implementation notes

All five phases are built (2026-12-02), and v1.9.0 awaits its tag. Where the plan was wrong or silent:

- **No `assetAccessChanged` hook fires for any upload, so decision 4's attribution is not observable
  from a response.** `ingestUpload` is the old route body verbatim, and that body never passed a
  gating to `uploadAsset`, so a new file has no transition to report on `POST /api/v1/assets`
  either. Phase 3 named a hook-attribution test (`token:<name>`); it cannot be written against an
  upload and was not. `c.set("actor", actor)` is still done, because `accessContext` reads it, but
  no test fails if it is removed. The tests that do pin whose authority the PUT runs under are the
  holder ones: another bearer or cookie on the request neither adds nor removes the ticket's
  access.
- **`asset-access-routes.test.ts`'s "POST ?access= stores the value" did not assert `purge`**, so
  phase 2's break (deleting `settleAssetWrite` from `ingestUpload`) stayed green. The test now
  asserts `purge.pending` on the gated upload.
- **The timeout is an `AbortController` and `setTimeout`, not `AbortSignal.timeout`.** The deadline
  has to be testable with fake timers, and `AbortSignal.timeout` is not driven by them. It races
  every hop and the body read, so the behaviour in decision 11 is unchanged, and a stub fetch that
  ignores its signal still times out.
- **A `size`-limited body over `size` is `413`, and its message is the ticket's.** The body limit is `size`
  (route table, step 10), and `readCappedBody` floored megabytes, so a file under 1 MB read "larger than 0MB".
  `formatLimit` (`validate.ts`) now words every cap as `20MB`, `488.3KB` or `10 bytes` (the three call sites share
  it), and `ingestUpload` rethrows a `too_large` on a ticket that carried a `size` as "The file is longer than the N
  bytes create_upload was told."
- **`parseAccess` joined `asset-write.ts`** (`accessQuery` is now `parseAccess` over the query
  value) so the PUT parses a ticket's stored text through the one refusal, including the
  `unsupported` for a scope that does not gate files.
- **Release bookkeeping** landed with phase 5: `upgrade-ledger.json`'s 1.9.0 entry carries its date and heading, the
  `UPGRADING.md` entry and `CHANGELOG.md` section name `0020`, and the "have landed" sentence and `CLAUDE.md` count
  `0020` with `0021` next free.

### Findings of the adversarial review, and what was decided

- **`url` was fetched before any authorization (high).** `upload_asset` is not `narrowed`, and its only gate was the
  `POST /api/v1/assets` route the dispatch calls *after* `fetchUploadUrl` had built the body. Any caller, anonymous
  included, could make the Worker fetch a public URL (three redirects, 15 seconds, 20 MB buffered) and read the status
  and `Location` back from the refusal. **Decision: `dispatch`'s `bytes` branch calls `ensureAccess(rt, c.var.actor,
  tool.need)` before `decodeInline` or `fetchUploadUrl`**, and the own-origin list (a registry read) is built only
  after it. `c.var.actor` is already the scoped actor `withActor` made for the request's site, so a wrong-scope token
  or a person with no role there is refused by the same `scopedActor` the route uses. Rejected: marking `upload_asset`
  `narrowed`, which would take it out of "the route is the only gate" for a tool whose other mode (`data`) needs
  nothing more, and change the narrowed-list tests for one argument. Pinned by workers tests that count outbound
  fetches and assert zero for an anonymous call, a `content:read` token and a viewer on one site, and for a person with
  no role, a viewer, a token without the scope and a token or person on another scope on multi-site.
- **The own-origin screen covered only the request's exact host (medium).** A Worker's `fetch` to another hostname in
  its own Cloudflare zone is sent to that zone's origin and skips the edge's Access and WAF rules, so a holder of an
  `assets:write` token could store a file from a protected sibling host. **Decision 11's screen now refuses a host
  equal to, or sharing a registrable domain with, any of: the request's origin, `sites.admin`, and every registry
  site's live hosts and preview origin.** The registrable domain is a heuristic, not the public suffix list: the last
  two labels, or three under a country-code registry (`co.uk`, `com.au` style second levels from a short list) or a
  shared tenant suffix (`workers.dev`, `pages.dev`, `github.io`, `vercel.app`). It **fails closed**: a suffix it does
  not know yields a shorter domain, which matches more hosts and so refuses more, never fewer. Host comparison
  lowercases and strips a trailing dot and a port first, which also closes the `admin.example.com.` bypass (low).
  Rejected: shipping and bundling the public suffix list (a large table for a screen the spec already calls
  best-effort, and one that needs refreshing); requiring `global_fetch_strictly_public` (it is the right setting and
  the docs may recommend it, but it is a host's `wrangler` flag, which Folio cannot check or set, so the screen must
  hold without it); refusing only the exact origins (it leaves the sibling-host case open).
- **The minted `curl` failed for `[` and `{` in a filename (low).** The command is now `curl -g -sS
  --fail-with-body -T <file> <url>`, with `./` put in front of a name that begins with `-`.
- **A refused over-long chunked body read "larger than 0MB" (low):** see the `413` note above.
- **No test covered a person whose site role is lowered after minting (low).** `scope-partition.test.ts` now mints for
  a person with an editor role on one site, lowers it to viewer, and expects `403` with the ticket unspent; removing
  the `scopedActor` call from the route turns it red.
