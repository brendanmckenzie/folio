# Building a host on Folio

Instructions for a coding agent adding Folio to a project. `docs/handbook.md`
explains what each feature *is* and `docs/configuration.md` is every config key;
this file says what to do, in what order, and what you will get wrong. Where
they disagree, this file is about integration and those are about features and
settings — neither overrides the other.

Folio is a library, not an application. **The host owns its Worker, its routing
and its public pages.** Folio owns the editor, the sync engine and the block
render. Everything below follows from that.

## Install

```
npm install github:brendanmckenzie/folio#v1.0.0
```

**Starting a project from nothing?** Scaffold it instead — you get a working
Worker, a `wrangler.jsonc` with every binding, and the release tag pinned:

```
npx github:brendanmckenzie/folio#v1.0.0 init my-site
```

Pin an exact release tag (`#vX.Y.Z`), never a branch, a short SHA or a
`#semver:` range (unsupported on purpose: an upgrade must be a decision, not
something a fresh install does to you). There is no npm package; the tag is the
version, and `package-lock.json` still records the commit it resolved to. `npm install` runs the package's `prepare`, which
builds `dist/` on your machine — expect the install to take a few seconds and to
need `esbuild` and `typescript` to succeed.

Peer dependencies: React 19, React DOM 19, Vite 7 or 8.

**When you bump the pin, delete `node_modules/folio` first.** npm skips the
package's build if the directory is already there, leaving no `dist/`.

An upgrade is more than the pin when Folio has landed a D1 migration since
yours. `UPGRADING.md` is the procedure and the per-migration ledger — two of
them need a reindex, and one needs a cron you may not have.

Three commands do the checking for you, and each answers JSON with `--json`
(`docs/handbook.md`, "The command line"):

```
npx folio doctor                 # is this project set up right; every finding carries its fix
npx github:brendanmckenzie/folio#<tag> upgrade          # the plan to <tag>, changing nothing
npx github:brendanmckenzie/folio#<tag> upgrade --apply  # …then its local half
npx folio add block quote --into page.body              # scaffold a block and make it insertable
```

A fix step marked `"local": false` reaches Cloudflare (a remote migration, a
deploy). `upgrade` prints those and never runs them; neither should you, unasked.

## Point your own agent at this file

An agent working in *your* repository reads *your* root instructions, not this
file buried in `node_modules`. Paste this into your `AGENTS.md` or `CLAUDE.md`
so it knows to come here. The markers exist so it can be replaced wholesale on
an upgrade without disturbing anything around it.

```markdown
<!-- folio:begin -->
## Folio (CMS)

This project uses Folio, a Cloudflare-native block CMS mounted as a library.
**Before changing anything that touches it — blocks, the Worker entry, routing,
the Vite config — read `node_modules/folio/AGENTS.md`.** It states the one
sanctioned integration shape and the traps that read as library bugs when you
hit them.

The three rules broken most often:

- `folio.handle()` runs **first** in the Worker's `fetch` and returns `null` for
  anything it does not own. Your router runs after it, not before.
- A published page is **your** route, calling `folio.reader(env, req).page()` in its loader.
  Never render pages in the Worker entry — it works, and silently bypasses your
  framework's layout, meta and error boundaries.
- Read fields with `fieldValue()` / `dataOf()` from `folio/core`, never
  `blok.data[name]`, or translations silently fall back to the source locale.

After bumping the pinned tag, `rm -rf node_modules/folio` before installing.

When writing content through Folio's MCP tools, call `check_document` after writing
and before publishing, and fix what it reports.

Run `npx folio doctor --json` after bumping the pin or editing the wrangler config,
and fix what it reports. Upgrade with `npx github:brendanmckenzie/folio#<tag> upgrade`
(a dry run; then `--apply`), and never run a `"local": false` step without being asked.

If `createFolio` has `brands`, check the brand map in this file and in each
`app/brands/<brand>/CLAUDE.md` before you edit a block, type or route, and never import
from one brand's directory into another's.
<!-- folio:end -->
```

## The integration shape

There is one correct arrangement. Use it.

**1. Folio goes first in your Worker's `fetch`, as a miss-through.**

```tsx
export { SpaceDO, StoryDO } from 'folio/server'

export default {
  async fetch(req, env, ctx) {
    // Your own routes win. Put them before folio.handle() if they could collide.
    const handled = await folio.handle(req, env, ctx)
    if (handled) return handled

    // …then your router, unchanged.
    return router.fetch(req, env, ctx)
  },
}
```

`folio.handle()` returns a `Response` for surfaces Folio owns (the admin, its
JSON API, `{base}/mcp`, preview) and **`null` for everything else**. It never
intercepts, so it needs no blocklist and cannot swallow one of your paths.

**2. A published page stays *your* route.** Do not render pages inside the
Worker entry. In your framework's loader (or handler, or controller):

```tsx
const r = folio.reader(env, req)                  // one D1 session per request
const page = await r.page(path, { locale })       // doc + story + resolution + access + headers
if (!page) {
  const miss = await r.miss(path)                 // redirect + state, one round trip
  // `miss.to` is rooted (`/guides/new`), so this is a URL and not a path the
  // browser would resolve against the page it is already on. Reattach
  // `url.search` yourself if you want query strings to survive.
  if (miss.kind === 'redirect') return Response.redirect(new URL(miss.to, url.origin), miss.status)
  return new Response('Not found', { status: miss.kind === 'gone' ? 410 : 404 })
}
return html(
  <YourLayout>
    {folio.render(page.doc, { resolution: page.resolution })}
    {/* Only reachable at all if `createFolio` declared `gate` — otherwise
        `page.access` is always 'public'. On 'denied', `page.doc` is already
        the redacted document (root kept, body dropped), so this render is
        unchanged; add your own paywall where the body was. */}
    {page.access === 'denied' ? <YourPaywall /> : null}
  </YourLayout>,
  page.headers,                                   // no-store on a draft or a gated page, tags on a public one
)
```

**A gated page is `private, no-store` whether it answers `granted` or
`denied`** — see "Visitor access" in `docs/handbook.md`. `page.access` is the whole
security property: `cacheVerdictFor` has no opinion on your own route, so this
value is the only thing keeping members-only content out of a shared cache
under its real URL.

**Always `folio.reader(env, req)` for a page, never the top-level
`folio.published(env, …)`.** A render makes three or four reads, and a reader
runs them on one D1 session: that is what lets a read replica near the visitor
answer them instead of the primary (which may be on another continent — it was
~280ms per query on the first production host), and it is what guarantees they
all see the same version of the database. The top-level calls each open their
own session and are for one-shot use from a cron or a deploy script. Pass the
`Request`; it is what makes draft mode work and what carries an editor's
read-your-writes bookmark.

This keeps your framework's layout, `meta`/`head` exports, error boundaries and
SEO helpers. It works because `Resolution` is plain JSON — the rich objects
(`asset.srcFor`, a reference's `content`) are rebuilt from it at render time, so
it survives a loader boundary.

**Draft mode comes with `page()`**, so editors and reviewers see the page
rendered from its draft at its own URL: `page.draft` tells you to draw a banner
and `page.headers` is already `no-store`. All you add is `draftMode: true` in
`createFolio`, which is the promise to Folio that this branch exists — without
it a share link lands on `?_folio=draft` and Folio answers with its own preview
shell instead of your page.

It costs an ordinary visitor nothing: the credential is a cookie, so the test is
a header read before any query.

**A record is read by a value with `reader.recordBy`.** `recordBy('illustrator', 'slug', slug)`
is `page()` for a record whose type declares `text({ indexed: true, unique: true })`: same
`FolioPage`, same `headers`. Do not build its headers by hand, and **answer its miss
`Cache-Control: no-store`, never with `reader.miss()`'s headers**, which would cache a 404 past
the publish that creates the record. A draft is the editor's alone and a share never reaches
one. `unique` is enforced at publish (`409 conflict`), not on a keystroke. Folio writes no
redirect when a slug changes.

**A record is previewed in a block of yours, if its type names one.** A `record`
type (a person, an office) has no URL, so with neither key below the editor opens it
as a form with no preview. Give the type `previewRoot: 'personFrame'` (any block with a
`render`) and the editor renders a blank instance of *that block*, built per request and
never stored, beside the form, with `resolution.record` set to the record's id and the
record's **draft** at `resolution.docs[id]`. No page has to exist. Use `previewPath:
'team/member'` (the path of a routed page) instead when an editor should be able to
change the frame around the record; it renders *that page* the same way, and
`previewRoot` wins when both are set. Either block draws the record like this:

```tsx
render: ({ heading }, resolution) => {
  // Undefined on every live render, so the block falls back to its normal data.
  const person = resolveReference(resolution.record, resolution, ['person'])
  return <main><h1>{heading}</h1>{person ? <Card name={String(person.data.name)} /> : null}</main>
}
```

**A record's "View live" comes from `liveUrls` in the `createFolio` config** (`liveUrls: { post:
({ slug, date }) => `/posts/${String(date).slice(0, 4)}/${slug}` }`, keyed by record type name; never on
the block, whose source is in the public preview bundle): a function of the
*published* fields returning a same-site path or null. It runs on the server, shows in form mode
too, and an unsafe or throwing answer is no link. It does not give the record a `url`. A record
with a working preview also gets an "Open preview" button that opens the draft preview in a tab
(editor session only; there is still no share link for a record).

This is editor-only: there is no share link for a record, and the frame renders
with no edit markers, so the form is the editing surface. Nothing in your route
changes, and `resolution.record` is never set outside the editor.

**A form question can take its choices from a source** (spec 37, `docs/handbook.md`
"Options from a source"). `forms.sources` registers a host list, and `folio.refreshOptionSources`
belongs in `scheduled()`. Folio never calls `load` while rendering, and a page showing a list
that has never loaded is `no-store`, so build headers with `reader.page()` or check
`hasUnavailableOptions(resolution)`. A content-sourced answer is stored as a story id, so read
the label from `optionLabels`, not from the value.

**Anything that forwards a form response belongs in `forms.actions` before
`hooks.submitted`** (spec 36, `docs/handbook.md` "Form actions"). Write it with
`formAction`: a `check` refuses a submission with a declared code and fails closed, and
a `deliver` runs after the response commits and is logged, retried from
`folio.runSchedules` and shown with a Retry button in Responses. A check is a read; put
anything with a side effect in `deliver` and use `ctx.key` as the idempotency key.
Render a refusal from `form.refusals[reason]` (with the `<action>.error` fallback),
never by echoing `folio_reason`. `submitted` stays for fire-and-forget work.

**3. Add the Vite plugin.** `folio/vite` supplies the admin entry, the client
build and the asset constants. Do not hand-roll them.

**Write guidance into the schema for the people and agents who fill it in**
(spec 40, `docs/handbook.md` "Writing guidance and content checks"). An agent reads
all of it in `get_schema` and an editor sees it in the inspector, so write it once:

- A field's `help` is its purpose, one line. A block's `help` (at most 500
  characters) says what the block is for and when to choose it over its
  neighbours; it leads the block picker entry.
- `guidance: { tone, examples }` on a block or a field is how to write it: the
  register, what to lead with, and up to ten real values that fit. Examples an
  agent can imitate beat adjectives.
- `length: { max, min?, unit? }` on `text`, `textarea` and `richtext` is a limit
  the inspector counts against and `check_document` reports. Advisory: a value
  over it is still saved and published.
- `decorative: true` on an image field that carries no information (a background
  under a gradient), so it is not reported for missing alt text.
- `writing: { voice, avoid }` in `createFolio` (per brand with `brands`) is the
  brand's voice, served to agents on the gated `get_schema` only, and the terms it
  does not use, which the check reports with their replacement.

`help` and `guidance` ride in the unauthenticated manifest, like labels. Anything a
brand would not publish belongs in `writing`.

## Your own admin screens

A host that needs screens of its own (orders, stock, discounts) does not build a second login or
put code in Folio's bundle. Declare the pages in `createFolio({ admin: { pages } })`; Folio lists
them in its sidebar and shows each inside the admin's chrome, in a same-origin iframe of **your**
route (`docs/handbook.md`, "Extending the admin"). Your route is the authority:

```tsx
const gate = await folio.requireEditor(req, env, { page: 'orders' })
if (gate instanceof Response) return gate            // 302 to sign-in, 401, or 403
const { editor, headers } = gate                     // spread `headers` onto your response
return new Response(html, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } })
```

- **Send the `headers` `requireEditor` returns.** They carry `frame-ancestors 'self'` and `no-store`;
  a route that drops them is framable by a same-site sibling and may be cached.
- **Serve the page on the admin origin.** With `sites` that is `sites.admin`: `editor()` answers
  `null` on a live host or a preview origin, and under `auth: 'open'`. `admin.pages` is refused under
  `auth: 'open'`.
- **A `site` page keeps its scope in `folio_scope` (or `x-folio-scope`)**, which `requireEditor`
  checks against the registry. In the page, `connectHostPage` from `folio/host` adds it to every link
  and form, and `scoped()` adds the header to a `fetch`. Style with `/folio-host.css` and
  `class="folio-host"` on the body.
- **Never read Folio's session cookie yourself.** `folio.editor()` is the one way to ask who is signed in.

## A multi-site host

Skip this unless `createFolio` has a `sites` key. Without one, none of it applies
and nothing above changes. With one, the deployment holds many sites (spec 23,
[`docs/specs/foundation/multi-site.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/foundation/multi-site.md); the feature is `docs/handbook.md` "Many sites
in one deployment"), and the host does six things differently. **Turning `sites` on
is the point of no return** (`UPGRADING.md`); do not do it to a production
deployment on the strength of this file.

**1. Three hostnames per site, and one admin.** A site has live hosts
(`alpha.example`) and, if it previews drafts, a preview origin
(`https://preview.alpha.example`). The whole deployment has one admin origin,
`sites.admin` (`https://cms.example`). Route all of them to the Worker. Folio answers
a different slice on each and returns `null` for the rest:

| Origin | `folio.handle()` answers |
| --- | --- |
| admin | the admin, its API, sign-in, passkeys, the registry, `{base}/mcp` |
| a live host | `{base}/asset/:key` and `POST {base}/f/:id` only. **Published pages are your route.** |
| a preview origin | those two, plus `share`, `site/enter`, `draft/enter|exit`, `?_folio=` and `GET {base}/~<site>/api/v1/*`. **Drafts exist only here.** |

**2. `sites.admin` and `route`.**

```tsx
const folio = createFolio<Env>({
  …,
  sites: { admin: 'https://cms.example', settings: 'siteSettings' },
  // Absolute for a site: the admin is on another origin. `site` is undefined for
  // a scope that is not a site, and for Folio's own preview branch.
  route: (path, locale, site) => {
    const tail = path ? `/${path}` : '/'
    return site?.hosts[0] ? `https://${site.hosts[0]}${tail}` : tail
  },
})
```

The admin origin must not be any site's live host or preview origin.

**3. A reader always says which site.** `folio.reader(env, req)` reads the request's
host and gates it by the site's status. `folio.reader(env, { site: 'alpha' })` is for
a caller with no request (a sitemap build, a cron) and reads that site's live surface.
**`folio.reader(env)` with neither throws** on this deployment, as do the top-level
one-shot reads. A host that is not any site's (an unknown hostname, a draft site's
live host, a site not yet `live`) gets a reader that answers as a site with no content:
`page()` is `null`, so your existing miss branch produces your 404. `await
reader.site()` answers the registry row or `null`, and `folio.settings(page.resolution)`
the merged site settings (`null` with no settings type):

```tsx
const r = folio.reader(env, req)
const page = await r.page(path, { locale })
const theme = page ? folio.settings(page.resolution) : null
```

Call `page.headers` as before; its tags now include `site:<id>` and `path:<id>:<path>`.

**4. The cached loopback passes props.** The Workers Cache key is not the host, so
the site and the surface have to be in the props or two sites at one path share an
entry:

```ts
this.ctx.exports.CachedPages({ props: await folio.cacheProps(req, this.env) })
  .fetch(req, { cf: { cacheKey: folio.cacheKey(req.url) } })
```

`cacheProps` takes `env` (it reads the registry). Everything else in "Caching goes on
one entrypoint" stands, including routing writes through the cached entrypoint.

**5. Redirect the admin path on live hosts.** `handle()` leaves `{base}/…` to you on a
live host, so an editor's `alpha.example/folio` bookmark lands on your 404. Before
`folio.handle`, for a `GET` or `HEAD` on a host that is neither the admin origin nor
a preview origin, whose path is `{base}` or `{base}/…` other than `{base}/asset/…` and
`{base}/f/…`, answer a `302` to the same path and query on the admin origin. **Leave
preview origins alone**: they serve `{base}/site/enter`, `{base}/share` and
`{base}/draft/*` themselves, and redirecting them bounces every preview handoff back
to the admin. `(await folio.cacheProps(req, env)).surface === 'preview'` tells you
which a request is on.

**6. A preview origin renders drafts through your route too.** There the credential
is the ask: a request whose preview grant (or session, or token) may preview the site
gets the chain's drafts from your `reader.page()` route, with no draft cookie. A
share keeps to its one story, a live host never gets a draft whatever the request
carries, and a single-site deployment still needs the draft cookie (as in "Draft mode
comes with `page()`"). With `draftMode: true`, `{base}/draft/enter` on the preview
origin accepts a preview grant in place of a session, and with neither redirects to
`site/start`, which is how an editor arriving without a grant gets one. Cache none of it: `page.headers` is already
`no-store`, and `folio.cacheVerdict` bypasses a request carrying the grant, draft or
share cookie. `page.headers` on a preview origin also carries
`Content-Security-Policy: frame-ancestors <sites.admin>` (never on a live host), so the
admin's frame works with no code of yours. A response header you set only on preview origins
(`X-Robots-Tag: noindex`) is safe because the surface is in the cache key.

**A headless front end** (a separate Worker or a service binding) does not link
Folio's reader; it calls, with a token, `GET {base}/api/v1/sites/resolve?host=` (host
to site and surface, `grantRequired: true` for a draft site's preview origin),
`GET {base}/api/v1/sites` (every non-draft site, its hosts and preview origin) and
`GET {base}/~<site>/api/v1/pages/{path}?surface=live|preview` (`{ story, document,
resolution, draft, access }` plus a `folio-cache-tags` header). A `hooks` handler
forwards each payload's `purge` (`{ tags }` or `{ everything: true }`) to the front
end's cached entrypoint, because a purge reaches only the entrypoint that issued it,
and `siteChanged` refreshes its host map.

**Scripts, MCP and tokens** address a scope: `{base}/~<site>/api/v1/…`,
`{base}/~<site>/mcp`. An unscoped call to a scoped route is `400 site_required`. A
token can be bound to one site (`POST /tokens` with `site`), and then supplies the
scope itself.

## A multi-brand host

Skip this unless `createFolio` has a `brands` key. Without one, none of it applies. With
one, the deployment holds sites of more than one **brand**, each its own registry of
blocks, types, preview and policy (spec 34, [`docs/specs/foundation/multi-brand.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/foundation/multi-brand.md); the
feature is `docs/handbook.md` "Many brands in one deployment", the keys are in
`docs/configuration.md`). It builds on "A multi-site host" above, and everything there
still applies. **Do not turn `brands` on for a deployment on the strength of this file**:
read the `UPGRADING.md` section first, because a site with no brand serves nothing.

**What Folio does for you.** Per-brand `blocks`, `types`, `globals`, `settings`,
`previewCss`, `previewWrap`, `gate`, `forms`, `describe` and `migrations` live in
`brands.<id>`, and each is looked up through the brand of the scope. `folio.registry`
throws: use `folio.registryFor(brand)`, or hand `render` a resolution and it finds the
brand itself. A chain never crosses a brand and there is no `shared` scope. Migration ids
start `<brand>/`. A hook tells brands apart by its payload's
`brand`, and `magicLink`'s `send` gets `mail.scope.brand`.

**The route tree.** One React Router app serves every brand, and this is host code. It is
made safe by structure, not by care. Six rules:

1. **One brand resolver.** `brandOf(request, env)` answers `(await folio.reader(env,
   request).site())?.brand ?? null`. Nothing else reads a hostname to decide a brand. The
   root loader calls it once and puts it on the loader context.
2. **Brand directories.** `app/brands/<brand>/` holds that brand's Folio blocks and
   `FolioBrand`, components, styles, route modules and queries. `app/shared/` holds only
   code neither brand styles (an API client, a payment-key picker, the resolver). A lint
   rule forbids an import from one brand's directory into another's.
3. **Colliding paths are dispatch modules.** `/`, `*`, `sitemap.xml`, `robots.txt` and
   every path both brands serve is one route module whose loader and action call the
   brand's own module (`brands/<brand>/routes/<name>.ts`) and whose component renders the
   brand's component from the loader data. A path only one brand has is guarded: another
   brand's host answers 404.
4. **Per-brand root layout and CSS scoping.** The root sets `<html
   data-folio-brand="<brand>">` and renders the brand's layout. Every brand stylesheet is
   authored under `[data-folio-brand="<brand>"]`, resets included, and a build check
   fails on any rule in a brand's compiled CSS outside that scope except `@font-face` and
   `@keyframes`. Folio's own preview and draft pages carry the same attribute, so the same
   selector holds there.
5. **`public/` holds only brand-neutral files**, because Workers Assets serve it before
   the Worker runs. `robots.txt`, favicons and each brand's `_headers` rules become routes
   or one merged `_headers`.
6. **One client per upstream service.** One codegen config reading its token from the
   environment, one generated client, every brand's query documents, and call shapes that
   differ by brand reconciled at their call sites.

**How an agent knows which brand it is editing.** Four independent signals, so no single
one is load-bearing:

1. **The repository.** The host's root `CLAUDE.md` or `AGENTS.md` holds the brand map:
   brand id, sites, hosts, preview origins and the MCP URL per site. Each
   `app/brands/<brand>/CLAUDE.md` says which brand the directory is and that nothing in it
   may import from another brand's directory.
2. **The credential.** Mint tokens for scripts and MCP **bound to a site**
   (`POST /tokens` with `site`), so a token for one brand cannot write another's even at
   an unscoped URL.
3. **MCP names it.** A scoped session's instructions say "This session is scoped to site
   '<name>' (`<id>`) of brand '<label>'; documents, types and blocks of other brands are
   not visible, and get_schema describes this brand only." Tool descriptions list that
   brand's types and blocks.
4. **The schema says it.** `GET {base}/~<site>/api/v1/schema` carries `scope` with the
   brand, and with no scope on a branded deployment it is `400 site_required`.

If the brand map and the schema disagree, trust the schema and stop.

**Scripts and tooling** address a scope, as on any multi-site deployment. Unscoped
`POST /migrate`, `/reindex`, `GET /audit`, `/migrations` and `/assets/describe` are `400
site_required` on a branded deployment: call them under `{base}/~<site>/…`, and each runs
that site's brand.

## Rules

- **`folio.handle()` first, and it returns `null`.** If a Folio path 404s, your
  router ran first.
- **Gate every host admin route, and its JSON endpoints, with `folio.requireEditor`.** It is the
  one place a host asks who is signed in (`docs/handbook.md`, "Your own routes behind Folio's
  sign-in"); spread the `headers` it returns onto the response. Never read Folio's session cookie
  yourself.
- **`redirect()` and `status()` belong in your own miss branch.** Folio will not
  answer them for you, deliberately — it does not own your 404.
- **Read fields with `fieldValue(blok, name, locale)` / `dataOf(blok, locale)`**
  from `folio/core`. Never `blok.data[name]`: translations live in `i18n`, a
  sibling of `data`, and a direct read silently returns the source locale.
- **`folio/core` is the contract** for defining blocks and rendering resolved
  pages. `folio/engine` is bulk-import and migration tooling — its `apply()`
  outside a transaction bypasses sync, undo and multiplayer, so it must never
  run against content someone might have open.
- **A host renders a Folio form with its own markup.** `useFolioForm` from `folio/form`
  is the optional React binding (state, steps, the error summary, prefill, the submit
  round trip). The form must still be a plain `<form>` posting to `form.action`, so
  that it works with no JavaScript and when the hook degrades.
- **Render richtext you hold outside a block with `RenderRichtext`** from
  `folio/render`: `<RenderRichtext value={author.data.bio} field={def.fields.bio}
  resolution={resolution} />`. A reference's `data.body` is a stored value, not
  HTML. Pass `field` so its `marks`, `nodes` and `headingLevels` limits apply;
  without it only the unsafe-`href` stripping does.
- **A supplied slug is kept up to 200 characters** (`MAX_SLUG` from `folio/core`);
  a slug derived from a title is cut at 64. A longer one is a `400 bad_request`,
  never a silent truncation.
- **A block's `render` is a pure function of its own fields and the resolution**
  (`resolution.params` included). It receives `PropsOf<fields> & { uid: string }`
  and, second, the page's `Resolution`. It must not read the request, cookies or
  time itself: anything a render needs from the request reaches it through
  `params`, which the host passes to `reader.page(path, { params })`. **Passing
  `params` makes the page `no-store`** unless you also pass `cacheable: true`, which
  asserts the params derive from the URL alone. Never pass it with a cookie.
- **A script that drives the admin login raises `auth.linksPerHour` in its dev config.**
  It defaults to 5 sign-in links per address per hour, and requests past it are dropped
  quietly, so the sixth scripted login in local dev never gets a link.
- **Pin an exact tag.** A branch, a short SHA or a `#semver:` range will resolve differently later.
- **Declare a length rather than writing one into `help`.** `help: "Around 150
  characters"` is prose nobody counts; `length: { max: 160 }` is a counter in the
  inspector and a `length-over` finding an agent can fix.

## Do not

- **Do not render published pages in the Worker entry** when you have a router.
  It works, and it silently bypasses your framework's layout, meta and error
  boundaries. The demo in `examples/demo` does exactly this because it is a bare
  Worker with nowhere to hand off to — that part of it is not a template.
- **Do not install by directory path or symlink.** It resolves `vite` from
  Folio's own tree and TypeScript then sees two incompatible `Plugin` types. Use
  a git SHA, or `npm pack` a tarball.
- **Do not override `optimizeDeps` without re-including React's CommonJS entries**
  (`react`, `react/jsx-runtime`, `react/jsx-dev-runtime`, `react-dom`,
  `react-dom/server.edge`). `folio/vite` lists them; a host adding its own copy of
  the list is no longer needed. See the table below.
- **Do not write `published_doc` or a story's `doc` row directly.** Writes go
  through the mutation log or they break sync, undo, presence and the activity
  trail — visibly only to whoever had the page open.
- **Do not add a `{base}/api/v1/*` route of your own.** A version segment is a
  promise to somebody's script; unversioned `{base}/api/*` is internal to the
  admin and changes shape freely.

## When something breaks

Run `npx folio doctor` first (`--url http://localhost:<port>` with the dev server
up, to check the Worker constructed). It reads the pin, the installed package, the
bindings and the D1 migrations, and names the fix for each finding.

| What you see | What it is |
| --- | --- |
| `ReferenceError: require is not defined` or `module is not defined` at Worker startup, from a stack naming nothing you wrote | React's CommonJS entries (`react`, `react-dom`, `react-dom/server.edge` and the two JSX runtimes) were left external. `folio/vite` force-includes all five in the Worker's `optimizeDeps`; a host that replaced that config dropped them. A host on an older Folio that fixed this with its own `ssr.optimizeDeps.include` can delete those lines once it is on 1.2.0. |
| Admin renders unstyled; its stylesheet 404s behind a 200 | `build.cssCodeSplit: false` reached the build without being set in your own `vite.config.ts` — usually a framework plugin set it. The plugin cannot see that and throws at `configResolved` naming the cause. Set it in your own config. |
| The editor's preview iframe renders your blocks unstyled, and the live page is fine | Fixed in the plugin: with code splitting on, Rollup hoists CSS shared between the preview entry and your own pages into a content-hashed chunk that `previewCss` could not name, and `folio-preview.css` held only Folio's editing chrome. The plugin now `@import`s the hoisted files from it. If you still see this, your `folio` is older than that fix. |
| A referenced document's field is empty or missing | The reference is more than two hops from the page (a third-hop reference resolves to nothing), or the target is a gated page reached through a second-hop reference (not loaded). Read what you need from `resolveReference(value, resolution)` in a block's `render`, whose second argument is the `Resolution`. |
| Typecheck reports two incompatible `Plugin` types | Folio installed by directory path. Use a SHA or a tarball. |
| The editor shows a blank page that renders fine on the live site, after copying a database | The story's Durable Object predates the reseed fix and was seeded blank, so it holds state. Open History and restore the newest publish; restore re-roots across environments. A story whose object is empty seeds from D1 on its own. |
| A path Folio should own returns your 404 | Your router ran before `folio.handle()`. |
| With `sites`: `folio.reader` throws "a read must say which site it is for" | Pass `req`, or `{ site }`. `reader(env)` is only valid on a single-site deployment. |
| With `sites`: a page that renders on the live host is a 404 on its preview origin, or two sites serve each other's page | The site is `draft`, or the loopback passes no `cacheProps`. The first is the status gate; the second is a shared cache entry. |
| With `sites`: `alpha.example/folio` is your 404 | Live hosts answer only assets and forms. Redirect the admin path to `sites.admin` (step 5). |
| A page taken down reads as 404 instead of 410 | You did not call `reader.miss()` (or `folio.status()`). It exists to tell "unpublished on purpose" from "never existed". |
| Pages are fast for you and slow for everyone else | Your D1 primary is far from your readers. Turn on read replication for the database (**Settings → Enable Read Replication**) and make sure every page read goes through `folio.reader(env, req)`. Folio issues every query on a session; without replication enabled they all still go to the primary. |
| Login appears to do nothing | The `users` table is empty. The login route answers 200 identically whether or not an address is known, so it cannot enumerate accounts — an unknown email looks exactly like a successful one. |
| Editor loads but shows no other cursors and the tree never updates | The optional `space` binding is absent. Nothing else depends on it. |
| After bumping the pinned tag, imports fail or `dist/` is missing from `node_modules/folio` | npm skipped the package's `prepare` build because a `node_modules/folio` directory was already there. `rm -rf node_modules/folio` and install again. A clean install has never had this problem, which is why it survives so long unnoticed. |

## Limitations worth knowing before you design around them

- **`render` receives the `Resolution` as its second argument**, and a block can
  read a referenced document's data from it with `resolveReference`. Referenced
  documents resolve two hops deep: the page's references and what those reference.
  A reference's `content` nests exactly one level, so a reference met inside a
  `content` render arrives as data (`id`, `title`, `data`, `url`) with
  `content: null`, as does a document already being rendered above it.
- **Draft mode is opt-in, and forgetting the branch fails quietly.** Set
  `draftMode: true` *and* render pages through `reader.page()`. Setting the key
  without the branch sends reviewers to a published page that looks correct and
  is stale, which is the one way to hold this wrong. Answer with `page.headers`
  and never assemble your own: `folio.noStore()` and `folio.cacheHeaders()` look
  interchangeable and the wrong one puts unpublished content at the edge under
  the page's real URL.
- **Caching goes on one entrypoint, never on the Worker.** Workers Caching is
  opt-out and stores an untagged `200` for two hours, so enabling it Worker-wide
  puts the admin's cookie-authenticated JSON in a shared cache. Disable it on the
  default entrypoint, enable it on one cached entrypoint, and gate what reaches
  that with `folio.cacheVerdict(req)`. Use Workers Caching and not the Cache API:
  they are separate stores and `cache.purge()` — what a publish calls — only
  reaches the former.
- **Files are public unless `gate.allowsAsset` is set, and an agent loading protected
  material must set the access value on the upload.** `POST {base}/api/v1/assets?access=…`
  and the MCP `upload_asset` and `create_upload` take `access`, from the gate field's vocabulary
  (`get_schema` answers it as `assetAccess`); a file uploaded without it is public until
  somebody gates it, and a public file that is gated afterwards leaves copies at the edge
  that a queued purge then chases. `update_asset` and `PATCH {base}/api/v1/assets/:id`
  change it later (`null` inherits the folder's). An agent with a shell loads files with `create_upload`
  (a one-time URL and a `curl`), not base64 `data`, which is capped at 256 KB. A gated file's name, alt text and tags
  stay public, and one embedded as an image on a public page is a broken image for
  most visitors: `check_document` warns (`gated-asset-embedded`). Route the cron's
  `folio.runSchedules` through the cached entrypoint too, because that is what retries a
  failed purge. See "Visitor access" in `docs/handbook.md`.
- **Many sites in one deployment is opt-in and one-way.** Without `sites` a deployment
  is one site, as it always was. With it, see "A multi-site host" above; there is no
  turning it off again once a second site exists.
- **Many brands in one deployment is opt-in.** Without `brands` a deployment has one
  registry, as it always did. With it, see "A multi-brand host" above. A site with no
  brand, or one the config does not name, serves nothing, and a brand id is permanent
  once rows carry it.
- **No host-defined custom field types.** The field set is what `folio/core`
  exports. What a host can do instead is `select({ optionsFrom })`: a select whose choices come from
  a source you register under `optionSources` (the stored value is your id; `reference` is not
  extended to external ids, and a multi-value external pick is a block list of one-field blocks).

## LLM tasks

`src/server/llm-tasks.json` is the registry of every model call Folio ships, today
`media.describe`. The model id lives there and nowhere else: code reads it through
`taskModel()` in `src/server/llm-tasks.ts`, and [`test/unit/llm-registry.test.ts`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/test/unit/llm-registry.test.ts) fails
on a model id written anywhere else. [`src/server/llm-prices.json`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/src/server/llm-prices.json) prices the models for
evals only; Folio spends nothing itself, and a host records its own spend through the
`onUsage` hook on `anthropicDescriber`. The task's eval suite is `evals/media.describe`
(ten CC0 photographs, sources in its `SOURCES.md`); `node scripts/llm/eval.mjs` ([source](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/llm/eval.mjs)) runs it from a clone of the repository.
The suite gates prompt changes in Folio; consumers own model choice and the model
watch, so the registry has `watch: false`. Lifecycle: [`docs/operations/README.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/operations/README.md).

**Secrets in CI.** `ci.yml` is secret-free except for one job: `evals`, which holds
`ANTHROPIC_EVAL_KEY` as `ANTHROPIC_API_KEY`, runs only on a same-repo PR that changes an
LLM task, and is capped at USD 2.00. A fork PR skips it and `gate` treats that skip as a
pass; a failed or cancelled `evals` still fails `gate`. `llm-eval.yml` is the other user
of the key (dispatch only).

## Where to look next

- `docs/configuration.md` — every `createFolio()` key, every binding, every
  Vite option, each with its default and its failure mode. Start here for
  "what does this setting do".
- `docs/handbook.md` — every feature, with worked examples and the reasoning.
- `UPGRADING.md` — bumping the pinned tag, and which D1 migrations need more
  than applying.
- `docs/api.md` — the `{base}/api/v1` contract.
- `docs/mcp.md` — pointing an assistant at a running site.
- `examples/starter` — the smallest correct host, and what `folio init`
  scaffolds. **This is the template**; it renders its page through a function
  the comments name as the one a router would call.
- `examples/demo` — a working host with nearly every feature switched on. Read
  it for block definitions and config; see the "Do not" note above about its
  page rendering.
