# Folio's MCP server — connecting an assistant

Every Folio deployment serves an MCP endpoint at **`{base}/mcp`** — `/folio/mcp` with the
default `basePath`. There is nothing to install and no second artifact to deploy: it is a
route in the host Worker, authenticated by the same `api_tokens` table as `{base}/api/v1`,
and it exists the moment a host upgrades.

It speaks **MCP revision `2026-07-28`, and only that one.** That revision moved the
protocol to a stateless core — no `initialize` handshake, no session, no server-to-client
stream — which is the shape this endpoint already had, so there is nothing here holding
state on your behalf. The cost of implementing one revision is that a client which can
*only* speak a handshake-based revision (`2025-11-25` or earlier) cannot connect; it gets
a `400` naming what would work. Current clients negotiate this automatically.

Twenty-three tools, twenty-one of them an existing v1 route dispatched internally and two (`preview_document` and
`create_upload`) with no route of their own (see
[`docs/specs/platform/mcp-server.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/platform/mcp-server.md) decision 2). So an assistant can do what a person can
do, an agent's edit appears live in an open editor, and it lands in the activity trail
attributed to the token rather than to whoever minted it.

## 1. Mint a token

In the admin, **Access → Tokens → New token**. Name it for the job it does — the name is
what appears in the activity trail, so `claude` reads better than `token 3`. Pick the
narrowest scope set that lets it work; the tool list is filtered by scope, so a tool the
token cannot call **is never offered**, and a read-only assistant simply never sees
`write_content`.

**The token is shown once and stored as a hash.** There is nothing to read it back from.

The Access screen is absent under `auth: 'open'`, which has no access control by choice.
Scopes, and what each buys:

| Scope | Tools it unlocks |
| --- | --- |
| `content:read` | `get_schema`, `search_documents`, `query_documents`, `get_document`, `check_document`, `list_versions`, `list_schedules`, `list_field_options` |
| `content:read:draft` | the above, plus `preview_document` |
| `content:write` | the above, plus `create_document`, `write_content`, `patch_fields`, `move_document`, `duplicate_document`, `restore_version` |
| `publish` | the reads, plus `publish_document`, `unpublish_document`, `schedule_document`, `cancel_schedule` |
| `assets:write` | `upload_asset`, `create_upload`, `update_asset`, **and nothing else** |
| `admin` | everything, including `delete_document` |

Two of those are worth knowing rather than discovering (and a third, `list_field_options`, is how an
agent learns what a field that takes its options from the site's own data accepts: call it before
`patch_fields` or `write_content` on such a field, which refuse a value the list does not offer):

- **`assets:write` implies no content access at all**, which is the whole reason it is a
  separate scope. A token holding only it gets those three tools.
- **`check_document` checks the draft by default, which needs `content:read:draft`.** A
  `content:read` token is offered it and is refused that call naming the scope; it can
  still check the published copy with `status: "published"`. Every token that can write
  can read drafts, so a writing agent never meets the refusal.
- **`delete_document` needs `admin`, not `content:write`**, although its route accepts
  `content:write`. A delete is the one action in the list whose mistake no other tool call
  can undo. A script that means to delete asks for `admin`; an assistant helping with copy
  does not.

**`query_documents` takes a full-text `search` argument**
([`docs/specs/content-model/full-text-search.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/content-model/full-text-search.md)): the same query `GET
/api/v1/documents?search=` runs, ranked by relevance, with a `snippet` per item rather than
a single indexed field it filters on — so an agent can find the document about a topic
rather than guessing its title. A malformed value is never refused; see `docs/api.md`'s
Querying section for the parameter and the response shape. On a deployment with a `gate`
configured, a `search` is scoped to the gate's public value unless the call's own `where`
already names that field.

**On a multi-site deployment the endpoint is `{base}/~<site>/mcp`** (or a token bound to
the site on `{base}/mcp`), and a bare `{base}/mcp` is `400 site_required`. A scoped
session's `instructions` end with a sentence naming the site. **On a deployment with
`brands` it also names the brand**, says that other brands' documents, types and blocks
are not visible and that `get_schema` describes this brand only, and every tool
description lists that brand's types and blocks and no other's.

## 2. Connect a client

### Claude Code

```bash
claude mcp add --transport http folio https://your-site.example/folio/mcp \
  --header "Authorization: Bearer folio_<your token>"
```

`--scope` controls where it is written: `local` (the default, this project only), `project`
(a checked-in `.mcp.json`), or `user` (all your projects). `--header` may be repeated.

To hand-write it instead, a project-scope `.mcp.json` at the repo root:

```json
{
  "mcpServers": {
    "folio": {
      "type": "http",
      "url": "https://your-site.example/folio/mcp",
      "headers": { "Authorization": "Bearer ${FOLIO_TOKEN}" }
    }
  }
}
```

`${FOLIO_TOKEN}` is expanded from the environment when the config loads, which is how a
project-scoped file gets committed without the token going with it.

### Claude Agent SDK

```typescript
mcpServers: {
  folio: {
    type: 'http',
    url: 'https://your-site.example/folio/mcp',
    headers: { Authorization: `Bearer ${process.env.FOLIO_TOKEN}` },
  },
}
```

### The Messages API MCP connector

```json
{
  "mcp_servers": [
    {
      "type": "url",
      "url": "https://your-site.example/folio/mcp",
      "name": "folio",
      "authorization_token": "folio_<your token>"
    }
  ]
}
```

Pass the raw token, not `Bearer <token>` — the connector adds the scheme. This needs the
`anthropic-beta: mcp-client-2025-11-20` header.

### claude.ai — works, but check it is enabled for you

Folio authenticates with a bearer token in a header and **deliberately does not implement
OAuth 2.1** (`mcp-server.md`, Out of scope: Folio is an OIDC *client*, not a provider). On
claude.ai, static-header auth for a custom connector is a **beta** capability that is still
being rolled out, so it may not be visible to your organisation yet.

If it is available: **Add custom connector**, then the **Request headers** section. Choose
`authorization` from the allowlist and enter the value **including the scheme** —
`Bearer folio_<your token>`, with the space. Leave every OAuth field blank; `Authorization`
cannot be set as a request header on a connection that also has OAuth configured. On Team
and Enterprise plans only an owner can add the connector.

If you do not see a **Request headers** section, that feature is not enabled for your
organisation and there is no workaround on that surface — a Folio token cannot be presented
through the OAuth fields. Use Claude Code or the SDK, or contact Anthropic for access.

## 3. Check it worked

Ask the assistant to list its tools, or:

```bash
curl -s -X POST https://your-site.example/folio/mcp \
  -H 'content-type: application/json' \
  -H 'mcp-protocol-version: 2026-07-28' \
  -H 'mcp-method: tools/list' \
  -H "authorization: Bearer $FOLIO_TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools[].name'
```

The two `mcp-*` headers are not optional decoration. Folio speaks **MCP revision
`2026-07-28`**, which has no handshake: every request declares its own revision, and
`Mcp-Method` mirrors the body's method so a gateway can route without parsing it. A
`tools/call` needs `Mcp-Name` as well, matching `params.name`. Miss one and the answer
is a `400` with code `-32020` naming the header, which is the fastest way to see what a
hand-written request is missing. Real clients do all of this for you.

**An empty tool list is the symptom of a missing or wrong credential, not of a broken
server.** `server/discover` and `tools/list` deliberately succeed with no credential at
all — an MCP client probes before it is configured, and a 401 there presents as "the
server is down" rather than "the token is missing" — so an unauthenticated client
connects cleanly and then sees nothing. If `tools/list` is `[]`, check the header before
anything else.

Other things that are working as intended:

- **`GET` and `DELETE` on `{base}/mcp` answer 405** with `Allow: POST`. `2026-07-28`
  removed the GET stream and protocol-level sessions from the transport, so there is no
  stream to open and no session to delete. An `Mcp-Session-Id` from an older client is
  ignored rather than honoured, and nothing here ever mints one.
- **`initialize` answers `400` with `-32022`**, listing the revisions this server does
  support. That is not a fault to work around: Folio implements the current revision
  only, and a client old enough to open with a handshake cannot proceed. A *dual-era*
  client reads that same error and retries as a modern one, which is why the refusal
  names versions instead of simply saying "no such method".
- **`{base}/api/mcp` and `{base}/api/v1/mcp` both 404.** The endpoint sits outside the
  `/api` partition on purpose: everything under `/api` answers Folio's single error
  envelope, and MCP answers JSON-RPC's own. It is also unversioned, because MCP negotiates
  its own version and tools are discovered per session.
- **A tool you were not offered still refuses if you call it by name**, with the v1 route's
  own `forbidden` naming the scope you lack, rather than a message this layer invented.

To turn the endpoint off entirely: `createFolio({ mcp: false })`. It is on by default,
because it is gated by the same token table as `/api/v1` and so adds no surface a token
could not already reach — but a host that has minted no tokens should be able to say so in
config rather than leave it to be inferred.

## 4. Screenshots need one more thing

`preview_document` is the only tool that is not a v1 route: it renders the draft at
`?_folio=draft` and photographs it, so an assistant can *look* at a page rather than infer
it from markup. That needs **Cloudflare Browser Rendering**, a paid add-on the host binds
itself:

```jsonc
// wrangler.jsonc
{ "browser": { "binding": "BROWSER" } }
```

and passed through the host's `bindings` as `browser`. Folio needs no extra package for
this — the binding is driven directly and its type ships in `@cloudflare/workers-types`.

**Without the binding the tool still works**: it answers the draft's URL and the rendered
HTML, and says plainly that no screenshot was taken and why. An assistant with its own
browser can then go and look; one without can still check the content is there.

**It cannot work against `pnpm dev` at all.** Cloudflare's browser is remote and cannot
reach `localhost:5199`, so local development always takes the no-binding path. That is not
a misconfiguration, and it is what [`scripts/mcp-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/mcp-test.mjs) asserts.

Two limits the tool reports rather than hides:

- **What it photographs is Folio's preview shell, not your page layout.** The document's
  own content is node-for-node what the published page renders — which is what a screenshot
  clipped to one block is about — but the chrome around it stacks globals above the document
  instead of placing them the way your host does. Every result says so. A draft rendered
  inside a host's own layout is a real feature and a different one; see [`ROADMAP.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/ROADMAP.md).
- **`blok` clips to one block, and not every block can be clipped.** A block whose `render`
  returns a component rather than an element has no addressable node in the draft render (a
  deliberate trade: the wrapper that would carry one is an extra grid child, which is the
  most likely visual defect and exactly what the tool exists to catch). Naming one falls
  back to the viewport shot **and says it did**, so a model never draws conclusions about
  geometry from the wrong picture.

## 5. What an agent's edits look like afterwards

Every write goes through the mutation log, the same seam a keystroke uses. So an edit made
over MCP:

- appears **live** in an editor someone has open, through the same per-keystroke machinery;
- is attributed in the activity trail as **`token:<name>`** — the agent, not whoever minted
  the credential;
- is **undone by Cmd+Z** in that editor, in one step;
- reports `changed: 0` and writes nothing at all when a payload matches what is already
  stored, so a retried write is a no-op rather than a duplicate.

A double create is refused as a `conflict` by a unique index rather than making two pages,
which is why no tool asks a model to remember an idempotency key.

## 6. Checking before publishing

`get_schema` hands an agent what the site wrote about how to fill it in: each block's
and field's `help`, any `guidance` (tone and examples) and `length`, and the brand's
`writing` guide, its voice and the terms it avoids. The instructions tell an agent to
follow them and to check its work before publishing. The loop is:

1. **Write**: `create_document`, `write_content` or `patch_fields`.
2. **Check**: `check_document` with the document's `id`. Each finding carries the block
   `uid`, the `field`, and for one locale's value the `locale`; `fix` says which tool
   repairs it.
3. **Patch**: for a `patch_fields` finding, call `patch_fields` with
   `{ id, bloks: [{ uid, fields: { [field]: newValue } }], locale }`. A `write_content`
   finding is structural (an unknown block, an empty required slot). A `schema` finding
   is drift only a code change or a content migration can clear: tell your person rather
   than trying a write that will be refused.
4. **Check again**, until nothing you can fix is left, then publish or hand over.

Findings are errors, then warnings, then info, and the check is advisory throughout:
nothing in it stops `publish_document`. The check names and what each means are in the
handbook's [Checking a document](handbook.md#checking-a-document).

## 7. Uploading files

An agent with a shell should use **`create_upload`**. It returns a URL and a `curl` command:

```json
{
  "url": "https://your-site.example/folio/upload/<64 hex characters>",
  "method": "PUT",
  "expiresAt": "2026-12-02T03:10:00.000Z",
  "maxBytes": 20971520,
  "curl": "curl -g -sS --fail-with-body -T 'hero.png' 'https://your-site.example/folio/upload/<64 hex characters>'"
}
```

Run the `curl` command from the directory holding the file. The PUT carries the raw file and no credential: the
URL is the credential, it is good for ten minutes and one request, and the answer is exactly what `upload_asset`
answers (the asset, and the value an `asset` field takes). The file's bytes never pass through the model, and the
token never enters its context. On a deployment with `sites` the URL names its site (`/~<scope>/upload/...`).

The URL is only as strong as the credential that minted it, and is re-checked on every use: revoke the token, expire
it, sign the person out, or lower their role, and an outstanding URL stops working at once. Pass `access` as on
`upload_asset` to gate the file from its first byte, and `size` to require an exact length.

An agent with no shell has two other routes through `upload_asset`, giving exactly one of:

- **`data`**, the file base64-encoded, **at most 256 KB decoded**. Over that the call is refused and names
  `create_upload`.
- **`url`**, a public http(s) address the Worker fetches itself, **at most 20 MB**, 15 seconds and three redirects,
  each re-checked. It refuses IP addresses, `localhost` and other private names, a URL with credentials or a
  non-standard port, and any host sharing a domain with your deployment (its own hosts, the admin origin, each
  site's hosts and preview origin). A site that blocks automated downloads answers the Worker with a refusal; fetch
  the file yourself and use `create_upload`. The screen cannot see where a public name resolves, so it is a guard
  against honest mistakes and not a boundary: a token that may upload may also ask the Worker to fetch any public URL.

## 8. Scheduling a publish or an unpublish

`schedule_document` (`publish` scope) takes `id`, `action` (`publish` or `unpublish`) and `at`.
**`at` is an ISO-8601 timestamp that includes its UTC offset** (`2026-12-08T09:00:00+11:00`, or
`2026-12-07T22:00:00Z`) **or epoch milliseconds**. A time with no offset is refused, not guessed at,
so an agent that has only a local time must say which zone it is in. The time must be in the future and at
most ten years ahead, and it fires on the first minute-sweep at or after it: up to a minute late, never early.

A publish takes the **draft as it stands when the schedule fires**, not as it stands when the call is made,
so edits made in between go live. Scheduling again for the same document and action replaces the earlier time,
a publish and an unpublish can both be pending (a campaign window), and a manual publish does not cancel a
pending schedule. `cancel_schedule` (`publish` scope) takes `id` and `action` and removes only that one;
`list_schedules` (`content:read`) answers a document's pending and failed schedules, each with `at` (epoch
milliseconds, UTC), `status`, `attempts` and `lastError`. A schedule that has fired is no longer listed.

**A schedule does not outlive the token that set it.** When it falls due the sweep checks that token
again: if it has been revoked or has expired, the schedule is not executed. It is marked `failed` at
once, without retries, with `lastError` saying so, and `list_schedules` shows it until it is cancelled.
Revoking a token therefore also stops what it queued. Give each token its own name (the check matches
on it).

## See also

- `docs/api.md` — the v1 Content API every tool dispatches to, including the document
  shape `write_content` and `patch_fields` take.
- [`docs/specs/platform/mcp-server.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/platform/mcp-server.md) — why it is built this way, every alternative
  rejected, and the implementation notes.
