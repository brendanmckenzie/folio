# Configuring Folio

Every knob, with its default and — more usefully — what happens when you leave
it out. Folio's optional keys are designed so that *absent* is a complete,
defined behaviour rather than a gap: no `locales` is a single-locale site, no
`gate` is a public site, no `describe` is a media library that does not write
alt text for you. None of them is a half-configured state.

Four things configure a Folio deployment, and they have to agree with each
other:

1. **`createFolio()`** in your Worker — everything below.
2. **`wrangler.jsonc`** — the bindings `bindings` reads, plus the cron trigger,
   the D1 migrations directory, and the caching flag.
3. **`folio/vite`** — the admin bundle, the preview bundle and the asset
   constants.
4. **Two things nothing will remind you about** — a seeded admin user and a
   cron. See [Deploy-time obligations](#deploy-time-obligations).

Where a mistake can be caught at construction, it is: `createFolio` throws when
the config is wrong rather than letting the error surface as a 500 on whichever
request happens to reach that code path first. The [Refused at
construction](#refused-at-construction) section is the list.

---

## `createFolio(config)`

### Required

#### `blocks: readonly AnyBlockDef[] | Registry`

Your block definitions — the array you export from `src/blocks/index.ts`. Every
block a document can contain, including the root blocks named by `types`.

Nothing distinguishes a root block from any other; it is a root because a
document type names it.

**Every block needs a distinct name.** An array that repeats a name throws
`folio: duplicate block '<name>'`, and an object registry whose key is not its
block's `name` throws `folio: registry key '<key>' names block '<name>'`. With
[`brands`](#brands-recordstring-foliobrandenv) this key moves into each brand
and is absent at the top.

#### `auth: AuthConfig<Env> | 'open'`

**No default, on purpose.** Either name your sign-in providers, or write
`auth: 'open'` to say deliberately that anyone who reaches the editor may edit
and publish. `createFolio` throws when the key is missing, because a host that
simply forgot it used to get a publicly editable CMS in silence, whose failure
mode is a defaced site.

```ts
auth: {
  providers: [
    magicLink({ send: (env, { email, url }) => sendMail(env, email, url) }),
    passkeys(),
  ],
  sessionDays: 30,   // default 30
  linksPerHour: 5,   // sign-in links per address per hour. Default 5
}
```

| Provider | From `folio/server` | What it is |
| --- | --- | --- |
| `magicLink({ send })` | ✔ | Emailed sign-in link. Folio renders the URL and owns the session; **you** send the mail, because only you have the binding and the from-address. `send` receives `{ email, url, expiresAt }` and, on a deployment with `sites`, a `scope` of `{ id, name, brand }` when the sign-in's `next` names a `~<scope>` in the registry (`brand` is `{ id, label }` on a branded deployment, else `null`), so one sender can word the mail per brand. |
| `oidc({ … })` | ✔ | Any OIDC provider: Google, Okta, Entra. Redirect kind. |
| `cloudflareAccess({ … })` | ✔ | Trusted-identity provider that **verifies** the Access JWT against your team's published keys. |
| `trusted({ resolve })` | ✔ | You verify an identity however you like and hand it back. The verification is the whole of the security. |
| `passkeys()` | ✔ | WebAuthn. Listing it is the entire opt-in. |

Each provider also takes `domains` (route `@acme.com` addresses to this
provider and no other), `provision` (`'refuse'` — the default — or
`{ create: true, role }`), and `roleFrom` (map an SSO claim to a Folio role
with `roleFromClaim`). A `RoleMapper` answers `Role | RoleGrants | null`, where
`RoleGrants` is a record of scope id (or `*`) to role, and `roleFromClaim`'s map
values may be a role, a `{ scope, role }` target, or an array of either, with the
highest match per scope. The scoped forms mean something only with
[`sites`](#sites-sitesconfig); **with `sites`, a provider may not set
`provision.role` and `roleFromClaim` may not set `default`** (both would be a role
on every site for anybody the directory admits), and `provision: { create: true }`
needs a `roleFrom`.

`provision: 'refuse'` means an address your IdP verified but Folio has never
heard of is turned away: access is a list somebody maintains, not a consequence
of holding an account at the provider.

> **Site-visitor auth is not this key.** `auth` is who may *edit*. Who may
> *read* a published page is [`gate`](#gate-foliogateenv).

#### `bindings: (env: Env) => FolioBindings`

Maps your Worker's env to what Folio needs.

| Binding | | Without it |
| --- | --- | --- |
| `db: D1Database` | **required** | — |
| `story: DurableObjectNamespace<StoryDO>` | **required** | — |
| `space: DurableObjectNamespace<SpaceDO>` | optional | Cross-story presence and live tree updates degrade to per-story presence and a tree you refresh yourself. No error: the admin is told through its bootstrap and never opens the socket. |
| `media: R2Bucket` | optional | The media library is read-only. |
| `images: ImagesBinding` | optional | Assets serve at their original size. Everything else works. |
| `browser: BrowserRun` | optional | The MCP `preview_document` tool answers a URL and HTML instead of a screenshot, and says why. Cannot reach a local `wrangler dev` at all — Cloudflare's browser is remote. |

```ts
bindings: (env) => ({
  db: env.DB,
  story: env.STORY,
  space: env.SPACE,
  media: env.MEDIA,
  images: env.IMAGES,
}),
```

---

### Document model

#### `types: readonly DocumentType[]`

Every shape of document this site has. Each declares its own root block, so a
person record is not a page with six unused fields.

```ts
types: [
  { name: 'page',     label: 'Page',          kind: 'page',      root: 'page' },
  { name: 'insight',  label: 'Insight',       kind: 'page',      root: 'insightPage', under: ['page'] },
  { name: 'person',   label: 'Person',        kind: 'record',    root: 'personRecord', titleField: 'fullName' },
  { name: 'settings', label: 'Site settings', kind: 'singleton', root: 'settingsRoot' },
]
```

| Field | | Meaning |
| --- | --- | --- |
| `name` | required | Stored in `stories.type`. |
| `label` | required | What editors see. |
| `kind` | required | `'page'` lives in the tree and owns a URL. `'record'` and `'singleton'` leave the tree entirely (`parent_id` and `path` are both null), so naming a person "Contact" cannot take `/contact` from the page that needs it. |
| `root` | required | The block type used as this document's root. Page metadata lives there. |
| `titleField` | | Root field holding the display title. Defaults to `title` when the root block has one, then the root block's `summary` field, then nothing. |
| `under` | | `page` kinds only. Constrains where a document may be created *and* dragged, with a refusal notice. Declaring it also means the type can never sit at the top level. |
| `default` | | The type a bare "New page" creates. Implicitly the first `page` type. |
| `group` | | Sidebar heading. `record` kinds only, purely presentational. Worth it above roughly eight record types. Unrelated to a field's own `group`, which heads a run of fields in the inspector. |
| `previewPath` | | `singleton` and `record` kinds only: the path of a routed document the admin loads as the preview. A singleton's draft renders on that page with `&as=<name>`, so a header previews on a real page rather than a blank background. A record opens on that page with `resolution.record` set to its id and its draft at `resolution.docs[id]`, for a host block to draw with `resolveReference`; without one (or a `previewRoot`) a record is edited as a form. `''` is the root story. `previewRoot` wins on a singleton or a record that declares both. |
| `previewRoot` | | `record` and `singleton` kinds only: the name of a block with a `render` in this brand's registry. The admin previews the document inside a blank instance of it that Folio builds per request (field defaults, no preset, never stored), so no host page has to exist. A record renders with `resolution.record` set to its id and its draft at `resolution.docs[id]`. A singleton must be one of `globals` and renders as with `&as=<name>` on a `previewPath` page: the frame is static context that is told nothing about the global, every configured global is drawn above it, and the edited one's draft updates on every keystroke, so a header or footer previews without a page hero. Wins over `previewPath` when both are set. Refused at construction on a `page`, for an unknown block, for a block with no `render`, and on a singleton that is not one of `globals`. |

> `root: 'page'` (the string form, without `types`) is the older sugar for a
> single routable page type. It still works and is deprecated. `types` and
> `root` are mutually exclusive, and passing both — or neither — throws.

#### `globals: readonly string[]`

The `singleton` types loaded into **every** page's `Resolution`, so your layout
can place a header and footer that editors control.

```ts
globals: ['header', 'settings'],
```

An explicit list rather than "every declared singleton", because a singleton
your host reads once at boot with `folio.global()` has no business in a
per-request resolution. Every name must name a declared `singleton`.

#### `locales: LocaleConfig`

```ts
locales: {
  default: 'en',                       // the SOURCE locale — the one `Blok.data` holds
  available: [
    { code: 'en', label: 'English' },
    { code: 'fr', label: 'Français' },
    { code: 'fr-CA', label: 'Français (CA)', fallback: 'fr' },
  ],
},
```

**Absent means a single-locale site**: no locale reaches a `Resolution`, every
read is the source locale, and nothing about any document or any URL changes.

One document holds every language. `default` is the source locale;
everything else is a per-field override in `Blok.i18n`, so publishing publishes
all languages at once. Mark a field `translatable: true` to put it in front of
a translator.

`fallback` is the locale an untranslated field tries *before* the source; the
chain is followed to its end.

> Changing `default` later is a **content migration** (swap `data` with
> `i18n[new]`), not a config edit. Nothing here rewrites documents.

#### `writing: WritingGuide`

The brand's writing guide, for agents: its voice, and the terms it does not use.
Absent by default, and absent changes nothing.

```ts
writing: {
  voice: 'Plain words, second person, short sentences. Say what it does before why.',
  avoid: [
    { term: 'cheap', use: 'good value', reason: 'We sell on quality.' },
    { term: 'synergy', use: 'working together' },
  ],
},
```

| Key | | Meaning |
| --- | --- | --- |
| `voice` | required | Voice, audience, tone, house style. Markdown, 1 to 16,000 characters, served to agents verbatim. Folio never judges it. |
| `avoid` | | At most 200 `{ term, use?, reason? }`, terms distinct ignoring case. `check_document` reports each `term` found in source-locale prose (`term-avoided`), case-insensitively and on word boundaries, with `use` as the suggestion. |

**Served only on the gated `GET {base}/api/v1/schema`**, as `writing` beside the
manifest, which is what the MCP `get_schema` tool reads. It is never in the open
`{base}/api/schema` manifest or the MCP instructions, both of which answer without
a credential, so it is the place for anything a brand would rather not publish.
With [`brands`](#many-brands-in-one-deployment) it is a brand key.

The per-block and per-field keys that go with it (`help` and `guidance` on a
block, `guidance` on any field, `length` on `text`, `textarea` and `richtext`,
`decorative` on `asset` and `multiasset`) are declared in `defineBlock` rather than
here, and are public like `help`: the handbook's
[Writing guidance and content checks](handbook.md#writing-guidance-and-content-checks)
covers them.

---

### Routing and rendering

#### `basePath: string`

Where Folio's routes mount. Default `/folio`. Must match the Vite plugin's
`basePath`.

#### `route: (path: string, locale?: string, site?: SiteRef) => string`

Public URL for a story path. `''` is the site root.

```ts
route: (path, locale) => {
  const prefix = locale && locale !== 'en' ? `/${locale}` : ''
  return path ? `${prefix}/${path}` : prefix || '/'
},
```

**You own the URL shape** — a path prefix, a subdomain, a query parameter —
because only you know how you encoded it. `locale` is the second parameter and
the only place a locale reaches a URL; Folio needs the inverse only for its own
preview route, and derives it by asking this function rather than assuming a
convention.

`site` is the third parameter, and it is passed **only on a deployment with
[`sites`](#sites-sitesconfig)**: the registry row (`id`, `name`, `group`, `status`,
`hosts`, `preview`) of the site the URL is for. There `route` is **required** (it is
refused at construction if absent) and must answer an **absolute URL** on one of
the site's live hosts when it is given a site, because the admin is on another
origin and a relative URL would resolve against it. It is still called without a
site for a scope that is not one (`shared`, a group) and by Folio's own preview
branch, so answer the relative path then, and for a site with no live host yet.

```ts
route: (path, locale, site) => {
  const tail = path ? `/${path}` : '/'
  return site?.hosts[0] ? `https://${site.hosts[0]}${tail}` : tail
},
```

> **On a single-site deployment the URL this returns must resolve to the same
> origin the admin is served from.** The preview URL is this URL with a flag
> appended, loaded into the admin's iframe, and the admin↔preview bridge checks
> `event.origin` on every frame in both directions. A `route` pointing at a
> different origin does not degrade to a broken preview — the iframe simply never
> talks to the editor.
>
> **With `sites` this is turned around.** The pane loads
> `{base}/~<site>/site/start` on the admin origin, which hands the editor to the
> site's preview origin (a one-time redirect that sets a cookie there), and the
> bridge hears only that origin. Point `route` at the live host and let Folio put
> the preview on the preview origin.

#### `draftMode: boolean`

Default `false`. **A promise that your own route calls `reader.page()` (or
`folio.draftAt`).**

With it, a share link redirects a reviewer to the story's real URL, so they
approve the page as it will actually ship. Without it they land on
`?_folio=draft`, which Folio answers itself with its preview shell.

Not inferred, because there is nothing to infer from — Folio cannot see whether
your miss branch calls `draftAt`. Not defaulted on, because the failure mode of
guessing wrong is the worst one available: a reviewer confidently approving a
*published* page that looks correct and is stale.

**The one way to hold this wrong** is to set it and not write the branch.

#### `previewWrap: PreviewWrap`

Wraps the previewed document in your own providers — a router, a theme, an i18n
context — for the **server** render of the preview page.

On a published page those come from your own tree, but Folio's preview mounts a
document and nothing else, so a block calling `useLocation()` throws before a
byte is sent, from a stack that names the block and not the missing provider.

**Its client half is a `wrap` export from your blocks module**, which the Vite
plugin's generated preview entry passes to `mountPreview`. Both are required:
this one alone and hydration throws; that one alone and the server render
throws; two different ones and React discards the server markup as a mismatch.
Export the component once and name it in both places.

A memory router is usually right — the iframe's URL is Folio's, not the
page's — but that is your call.

#### `assets`, `adminCss`, `previewCss`

```ts
declare const __FOLIO_ASSETS__: { admin: string; preview: string; devClient?: string; adminCss?: string[]; previewCss?: string[] }

assets: __FOLIO_ASSETS__,     // the global the Vite plugin defines
previewCss: ['/site.css'],    // your site stylesheet, so the preview looks like the site
adminCss: ['/admin-tweaks.css'],
```

`assets` is not something you author — pass the plugin's global through, in the
same file as `createFolio`.

On a deployment with [`brands`](#brands-recordstring-foliobrandenv) the
global's shape is `{ admin, devClient?, adminCss?, brands: { <brand>: { preview,
previewCss? } } }`, `previewCss` moves into each brand, and `assets.brands` must
name exactly the brands `brands` does.

**These two lists are for stylesheets Vite does not bundle**: a hand-written
`public/site.css`, a font provider's URL, a CDN link. CSS that reaches your
blocks through an `import` — a CSS module beside a component, a `.scss` your
block pulls in — is already in the client build, and `assets` carries it: the
plugin resolves what each entry actually needs at bundle time, including the
shared chunks Rollup hoists that CSS into once your own pages import the same
blocks. You could not name those anyway, since their filenames carry a content
hash and `__FOLIO_ASSETS__` is baked before Rollup picks one.

So list `/site.css` here if you serve one, and nothing at all if your blocks are
styled by imports.

---

#### `admin: { pages: HostPage[] }`

Absent by default, and absent is a complete behaviour: the sidebar is Folio's own. Each page is a
screen your Worker serves, listed in the sidebar and shown inside the admin's chrome
(`docs/handbook.md`, "Extending the admin"): `id` (`/^[a-z][a-z0-9-]{0,31}$/`, unique), `label` (1 to
40 characters), `path` (a path on the admin's origin, normalised, with no `?`, `#` or trailing `/`,
not `basePath` or under it, and no page's path a prefix of another's), `icon` (`window` by default;
`receipt`, `box`, `tag`, `stack`, `percent`, `people`, `chart`), `role` (`viewer` by default), `group`
(a sidebar heading, 1 to 40 characters), `scope` (`deployment` by default, or `site` with `sites`) and
`brands` (a `site` page under `brands`). At most 20. Deployment-wide: it is not a brand key.

Failure modes, all at construction: an unknown key, a duplicate or malformed `id`, a `path` that breaks a
rule, nested paths, an unknown `icon` or `role`, `scope: 'site'` without `sites`, `brands` without
`brands` or on a `deployment` page, an unconfigured brand id, more than 20 pages, and any page under
`auth: 'open'`. The sidebar is not a permission: the host route calls
`folio.requireEditor(req, env, { page })`, which enforces the role, scope and brands.

### Many sites in one deployment

#### `sites: SitesConfig`

Absent by default, and **absent is a complete behaviour**: the deployment is one
implicit site called `default`, and nothing about any request, URL, cache tag or
role changes. Its presence turns multi-site on. The sites and groups themselves are
rows a platform admin creates in the admin, not config, so this says only what has
to exist before the first row. **Turning it on is the point of no return**; read
[`UPGRADING.md`](../UPGRADING.md#0011-roles-move-to-site_roles-2026-09-29-v100) first, and
[the handbook chapter](handbook.md#many-sites-in-one-deployment) for what it does.

```ts
sites: {
  admin: 'https://cms.example',
  settings: 'siteSettings',
  resolve: (req, registry) => null,
},
```

| Key | | What it is |
| --- | --- | --- |
| `admin` | **required** | The one origin of the admin, sign-in, OIDC callbacks, passkeys, the registry and MCP. An absolute origin with no path: `https:`, or `http:` on `localhost`. Config because somebody must sign in to create the first site, and passkeys bind to its host. A request on it is the admin's before any registry row is looked at, and no site's live host or preview origin may equal it. **Moving it invalidates every enrolled passkey**, which editors re-enrol. |
| `settings` | optional | The name of a declared `singleton` type holding site-level fields (a theme, features, contact details). It is always loaded as a global and layers shared, group, site like every global. Read it with `folio.settings(resolution)`. Absent: `folio.settings` answers `null`. |
| `resolve(req, registry)` | optional | Replaces the first step of host-to-site only, answering a site id or `null`. Folio still gates the answer by the site's status, and a group, `shared` or an unknown id is no site. Absent: the site whose live host, or whose preview origin, the URL is. |

What changes elsewhere once it is set:

- **`route`** is required and takes the site (above).
- **`folio.reader(env, req)`** must be given the request (or `{ site }`, gated as that
  site's live surface). With neither it **throws** on this deployment, though on a
  single-site one `folio.reader(env)` is fine. The top-level one-shot reads
  (`folio.published(env, …)`) throw too.
- **`folio.cacheProps(req, env)`** goes in the cached loopback's props.
- **`hooks`** gains `siteChanged`, and every payload gains `site` and `purge`.
- **`auth`** grants are per scope, and two provisioning shapes are refused.
- **The admin** mounts at `{base}/~<scope>/…` on the admin origin.
- **`brands`**, if you also set it, is the next section.

---

### Many brands in one deployment

#### `brands: Record<string, FolioBrand<Env>>`

Absent by default, and absent is a complete behaviour: the deployment has one registry
of blocks and types, exactly as every section above describes. Set it when the sites in
one deployment do **not** share a design, not even a theme's worth: two agencies' sites
whose block names collide with different fields, whose preview needs a different global
stylesheet. A **brand** is a named registry (blocks, types, globals, preview shell,
forms policy, describer and content migrations) that a site belongs to. It needs
[`sites`](#sites-sitesconfig). One Worker, one D1, one R2 bucket, one admin origin and
one sign-in serve every brand; what makes a brand look and behave like itself is looked
up through the brand of the scope a request is for. Read
[the handbook chapter](handbook.md#many-brands-in-one-deployment) for what that means,
and [`UPGRADING.md`](../UPGRADING.md#0013-and-turning-brands-on-2026-09-30-v100) before you
turn it on.

```ts
createFolio<Env>({
  brands: {
    atlas: {
      label: 'Atlas Guides',
      blocks: aaaBlocks,
      types: aaaTypes,
      settings: 'siteSettings',
      previewCss: ['/atl.css'],
      previewWrap: AaaPreviewWrap,
      forms: { verify: verifyTurnstile, ratePerHour: 10 },
      describe: aaaDescribe,
    },
    harbour: {
      label: 'Harbour Travel',
      blocks: hbrBlocks,
      types: hbrTypes,
      forms: { verify: verifyHCaptcha, ratePerHour: 20 },
      migrations: [fiftyFiftyToFeature], // id 'harbour/0001-fifty-fifty-to-feature'
    },
  },
  sites: { admin: 'https://cms.example' },
  assets: __FOLIO_ASSETS__,
  auth: [magicLink({ send: sendSignIn }), passkeys({ rpName })],
  hooks, route, bindings, basePath: '/folio', draftMode: true,
})
```

**The brand's id** is its key. It follows the site id rule (lowercase letters, digits and
hyphens, up to 32 characters) and is what `sites.brand` holds on each row. **It is
permanent once a row carries it**: renaming or removing a key takes every row with the old
id out of the registry, and the repair is SQL (`UPGRADING.md`).

| `FolioBrand` key | | What it is |
| --- | --- | --- |
| `label` | **required** | Shown to people and to models: the switcher (the optgroup heading), the sign-in mail's `scope.brand`, MCP's instructions. Not blank. |
| `blocks` | **required** | This brand's block registry. Same as the top-level key, and a repeated name throws. |
| `root`, `types`, `globals` | optional | Same as the top-level keys, over this brand's blocks. |
| `settings` | optional | The brand's site-settings singleton. It replaces `sites.settings`, which is refused beside `brands`. Each brand has its own type, so `/me`'s `sites.settings` is null on a branded deployment and the scoped manifest carries `settings`. |
| `previewCss`, `previewWrap` | optional | This brand's preview stylesheets and wrap. The wrap's client half is a `wrap` export of the brand's own blocks module. |
| `gate` | optional | This brand's visitor gate, validated against this brand's root blocks. |
| `forms` | optional | `verify`, `ratePerHour` and `actions` for a submission on this brand's live hosts, and its option sources. |
| `describe` | optional | This brand's describer, `onUpload` and `concurrency`. |
| `writing` | optional | This brand's [writing guide](#writing-writingguide). `get_schema` on one of this brand's scopes answers this brand's guide and no other. |
| `migrations` | optional | This brand's content migrations. **Each id starts `<brand>/`.** `migrate` runs a brand's list over that brand's sites only. |

Each key means what the same key means at the top of a single-brand config, for this
brand's sites.

**What stays at the top**: `bindings`, `auth`, `basePath`, `route`, `locales`, `adminCss`,
`assets.admin`, `hooks`, `logger`, `mcp`, `draftMode`, `sites.admin` and `sites.resolve`.
Everything about people, requests and the deployment is one thing, whatever the brand.
The rule for what moved is that a key moves into a brand when it is validated against the
block registry or the types, or is rendered with them, or is a per-brand policy.

**The type is a union.** `FolioConfig<Env>` is `FolioSingleConfig<Env> | FolioBrandedConfig<Env>`,
so a key that belongs in a brand and is set at the top is a type error before it is a
construction error. `FolioBrand`, `BrandRef` (`{ id, label }`), `FolioSingleConfig` and
`FolioBrandedConfig` are exported from `folio/server`.

**`sites` is required**, because a brand is a property of a site row. Sites and groups
are still rows an admin creates, and a create on a branded deployment must name `brand`
(one of the configured ids). A site and its group must have the same brand, and a
brand can change only while the scope holds no content.

**What a branded deployment does differently:**

- **A row with no brand, or one `brands` does not name, serves nothing.** It is out of
  the registry, so it has no chain, its hosts are the host's 404 and every `~<scope>`
  answers `404 No site or group`. `GET {base}/api/sites` still lists it, with its brand,
  so a platform admin can repair it.
- **There is no `shared` scope.** A chain is a site and its group, and never leaves the
  brand. `~shared` is a `404`, and `/me` offers no Shared scope to anyone.
- **Every route reads its registry through the scope's brand.** `GET {base}/api/schema`
  answers the scope's brand's manifest (with `brand`, and `settings` if declared) and,
  with no scope, a neutral manifest with no types or blocks. `GET {base}/api/v1/schema`
  adds `scope: { id, name, kind, brand }`, and with no scope is `400 site_required`.
- **Unscoped registry-wide routes are `400 site_required`**: `POST /migrate`,
  `POST /reindex`, `GET /audit`, `GET /migrations` and `/assets/describe`. Under
  `~<scope>` each runs that scope's brand over that brand's sites, and its report names
  the brand. `folio.migrate`, `folio.reindex` and `folio.audit` off a request iterate the
  brands: `continueFrom` is `<brand>/<inner>`, each call covers one brand in `brands`
  order, and in a migrate report `complete` means every brand.
- **`folio.registry` throws.** `folio.registryFor(brand)` answers a brand's block
  registry (and throws for an id `brands` does not name). `folio.render(doc, { resolution })`
  and `folio.renderGlobal(resolution, name)` use `resolution.site.brand` and throw without
  a resolution that names a site. `folio.settings(resolution)` is `null` for one that
  names none.
- **A preview page carries `<html data-folio-brand="<id>">`**, so a brand's global
  stylesheet can be authored under `[data-folio-brand="<id>"]`. The preview's bootstrap
  carries a digest of the brand's blocks; a preview bundle built from another brand's
  module draws a notice naming the missing and extra blocks in edit mode and still renders.
- **MCP** names the site and the brand in a scoped session's instructions, and every
  tool description lists that brand's types and blocks only.

**Refused at construction** (each throw names the key): `brands` without `sites`;
`brands` empty or not an object; a brand id that is not shaped like a site id; a blank
`label`; any moved key at the top level beside `brands`; `sites.settings` beside `brands`;
`assets` whose `brands` keys differ from `brands`' keys, or an `assets.preview` or
`assets.previewCss` at the top; a brand migration id that does not start with `<brand>/`;
and every check a single-brand config gets, run per brand and rethrown as `folio: brand
'<id>': …`.

**The migration prefix and an existing deployment.** Turning `brands` on for a deployment
that already runs content migrations means renaming its ids to `<brand>/…`, and its
documents carry the old ids in `stories.schema_id`. Folio does not convert them: every
document then reads as behind, and the next `migrate` runs the whole list again. The
built-in `field.*` helpers are idempotent, and an `up` of your own may not be.

---

### Behaviour

#### `panels: Record<string, FolioPanel<Env>>`

Absent by default: the inspector draws no linked-data card. Keyed by document type name, per brand with
`brands`. Each panel is `{ label, role?, timeoutMs?, load }`: `label` is the card's heading (1 to 40
characters), `role` the minimum role on the document's scope (default `viewer`), `timeoutMs` how long `load` may
take before the card says "timed out" (500 to 10000, default 3000), and `load(ctx, env)` answers a
`FolioPanelSummary` (`items`, `note`, `link`) or `null` for "nothing linked". Nothing is cached. See
`docs/handbook.md`, "Linked-data panels".

Failure modes, at construction: a key that names no declared document type, an unknown key on a panel, a `label`
outside 1 to 40 characters, a `load` that is not a function, an unknown `role`, and a `timeoutMs` that is not a
whole number from 500 to 10000. At run time a `load` that throws, times out or answers nothing usable is a
category on the card, and a token with `content:read:draft` is refused a panel whose role is above `viewer`.

#### `hooks: FolioHooks<Env>`

After-commit callbacks in your own Worker. Not webhooks: your host and Folio are
the same Worker, so a notification is a typed function call rather than an HTTP
round trip to yourself.

They run **after** a write has landed, never inside it. There is no `before`
hook and no way to veto or rewrite a publish.

| Event | Fires when |
| --- | --- |
| `published` / `unpublished` | A document went live, or was taken down |
| `created` / `deleted` | A document was created or deleted |
| `updated` | A published document changed without its path changing (a title-only patch) |
| `pathsChanged` | A move or rename rewrote descendant paths |
| `checkpointed` | A checkpoint version was written, by a checkpoint request or by the "before restore" snapshot of a restore (so any actor who may restore can fire it) |
| `migrated` | `runMigrations` rewrote `published_doc` |
| `reindexed` | `POST {base}/reindex` changed what every collection answers |
| `redirectsChanged` | A manual redirect was added or removed |
| `formChanged` | A form's shape changed |
| `submitted` | Somebody filled in a form. **This is the entire programmatic surface for responses** — no API route, no MCP tool. Forward to a CRM here. |
| `assetAccessChanged` | A write changed a file's or a folder's access value, on a deployment whose `gate` has `allowsAsset`. The payload carries `assets` (`id`, `key`, `scope`, and the effective `from` and `to`, `null` being public; at most 500, with `truncated` when there are more) and `pending`, the files in the scope whose cache purge is still owed. |
| `siteChanged` | A site or group was created, edited or deleted. Fires only on a deployment with [`sites`](#sites-sitesconfig); the payload carries the changed row (`null` once deleted). |
| `await` | `readonly HookEvent[]` — the subset a write waits for before responding. Everything else rides `waitUntil`. |

Every payload also carries `site`, the scope that owns what changed (`default`
without `sites`; `null` for `migrated` and `reindexed`, which touch every scope),
`brand` (below), and `purge` — `{ tags: string[] }` or `{ everything: true }` — when the event made
Folio purge anything. `purge` is exactly what Folio asked Workers Cache for, taken
from the purger's own return value, so a headless host can forward it to a front
end that caches on another entrypoint (a purge reaches only the entrypoint that
issued it).

**`brand` is the brand of the payload's `site`**: `null` on a deployment with no
`brands`, and on an event that touches no brand. `migrated` and `reindexed` carry the
brand being swept on a branded deployment. Folio sets it, and
a payload cannot carry another. `hooks` stays deployment-wide, so a handler that
behaves differently per brand branches on it (`submitted` is the usual case: one
brand's enquiry email, another's CRM forward). A host that forwards a payload
verbatim or compares it for equality now sees the key on every deployment.

Unknown keys throw at construction, naming the typo and listing the valid names.

> **Do not put a cache purge here.** Folio purges by tag internally, from the
> render's own dependency set. And never call `caches.default.delete()` keyed on
> a path: that delete is per-colo, and a hook runs in exactly one data centre,
> so every other one keeps serving the stale page. Invalidation in appearance
> only.

#### `logger: FolioLogger`

Where Folio sends its own operational log lines: a cache purge that did not
happen, a scheduled publish that failed three times, a sign-in provider whose
mapper threw. Default `console`, so an unconfigured host's log output does not
change.

```ts
interface FolioLogger {
  error(message: string, ...detail: unknown[]): void
  warn(message: string, ...detail: unknown[]): void
}
```

```ts
logger: {
  error: (message, ...detail) => captureException(message, detail),
  warn: (message, ...detail) => captureMessage(message, detail),
},
```

Two methods, not a level, a filter, or structured fields (request id, trigger,
story id) — every one of the roughly forty existing call sites already knows
whether it is `error` or `warn`, and a structured shape can arrive later as an
**additional optional argument** without touching this signature. `...detail`
is a rest parameter rather than a fixed second one because the calls it
replaces pass an `Error` in most places, a plain string in some, and an array
of D1's own errors in one — this interface does not decide anything about
their shape, and the messages themselves, including their `folio:` prefix, are
unchanged.

Threaded through `FolioRuntime` the way `hooks` and `gate` are: resolved once
at construction, then read at every call site. A Durable Object (`StoryDO`,
`SpaceDO`) is the one exception — it is constructed by the platform from a
config with no path back to `createFolio`'s, so its two log lines stay on
`console` regardless of this key.

#### `gate: FolioGate<Env>`

Members-only pages, for a site whose membership lives outside Folio.

```ts
gate: {
  field: 'access',        // a root-block field
  public: 'public',       // the one stored value meaning "no gate"
  visitor: (req, env) => lookUpMember(req, env),          // who is asking
  allows: (visitor, value, ctx) => visitor !== null,      // may they read it
},
```

**Absent is the whole of "this site is public"**: no field is read, no host code
runs, and every page answers `access: 'public'` with the cache headers it always
had.

Folio owns only the cheap part — reading one named field and comparing it
strictly to `public`. That comparison happens **before** `visitor` is touched,
which is the property the design turns on: a public page stays cacheable and
costs no host call, and code that may verify a token or call an IdP runs only
when a document has asked for it.

Anything other than `public` — including no value at all — reaches `allows`, so
a document created before the field existed fails closed rather than open.

`field` must be one of the five scalar kinds, `indexed: true`, never
`translatable`, and declared on a `page` root. Each is checked at construction,
because a gate the editor believes in and nothing enforces is worse than none.

##### `gate.allowsAsset` and `gate.assetDenied`: files

```ts
gate: {
  // field, public, visitor and allows as above
  allowsAsset: (visitor, value, ctx) => visitor?.plan === value,
  assetDenied: (req, env, ctx) => redirectToSignIn(req, ctx.value),
},
```

**`allowsAsset` being present is the whole of "this deployment gates media-library
files".** Absent, `{base}/asset/:key` runs the code it always ran, reads no row, and
every file is public. With it, an asset and a folder carry an access value in this gate
field's vocabulary, and the route asks `allowsAsset` for a file whose effective value is
not `public`. It is a second method rather than a wider `allows` because its context is a
library row, not a document: `ctx` is `{ asset: { id, key, filename, contentType, size,
folderId }, scope, site, inherited }`. `value` is `undefined` when the stored value is
unreadable (the file is treated as gated). It shares `visitor` with `allows`.

It is **never called** for a public file, for a Folio credential that may read the file's
scope (an editor, a token holding `content:read`, a preview grant, a share link to a page
that uses the file), or for a request carrying a valid signature. `visitor` or
`allowsAsset` throwing is logged and is a denial. A brand with no `allowsAsset` serves its
files as it always did, which is the sanctioned way to switch the feature off for one
brand; a gated file whose scope has no brand is a bare `403`.

**`assetDenied(req, env, ctx)`** answers a denied visitor instead of the bare `403`:
`ctx` is the context above plus `value`, the value that refused them. Return a
`Response` (typically a `302` to a sign-in or purchase page) or `null` for the `403`.
Folio rebuilds what it returns with `Cache-Control: private, no-store`, because the
answer varies by visitor. A throw is logged and is the `403`. Branch on `Sec-Fetch-Dest`
so an `<img>` is not redirected to an HTML page it cannot draw (see the handbook,
"Visitor access", "Gating files"). It requires `allowsAsset`: `createFolio` throws when
`assetDenied` is set without it, and when either is not a function.

Both are per brand, so on a branded deployment they sit inside a brand's `gate`.

#### `assetSigning: { keys(env): readonly string[] }`

Signed URLs for gated files, which are what `folio.signAsset(env, src, { expiresIn })` and
`page.signAsset(asset, { expiresIn })` mint.

```ts
assetSigning: { keys: (env) => [env.ASSET_KEY_2026_11, env.ASSET_KEY_2026_05] },
```

**Absent, nothing can be signed**: both methods answer the plain URL, and a `sig`
parameter on a request is ignored. The first key signs and every key verifies, which is
rotation. Each key must be at least 32 characters, **and distinct per deployment**
(staging and production sharing one lets a staging link open a production file).
`keys` runs per request, with `env`, so a key can be a Workers secret; a list that is
empty or holds a short key is logged and every signature is then treated as invalid.
`expiresIn` is seconds, default 300, capped at 86 400. It is a top-level key beside
`brands`, never inside one: verification must not depend on a brand before the file's
row has been read.

#### `optionSources: Record<string, FolioOptionSource<Env>>`

Absent by default: no document field takes its options from a source. Registers sources for
**document fields only** (`select({ optionsFrom: { source, settings? } })`), per brand with `brands`.
Each source is `{ label, load, lookup?, settings?, ttl?, localised? }`, exactly `forms.sources`'s shape
plus `lookup(values, input, env)`, which labels a stored value the list no longer offers for the admin
(at most 20 values, under a short deadline, never stored). It is a separate key from `forms.sources`
because that registry is listed by `GET {base}/api/forms/registry`, previewed by the form builder and
rendered on published forms: a source here reaches none of those. A field may name a source from either
key. Defaults and limits are spec 37's (`ttl` 3600, 60 to 604800; at most 500 options of 1 to 120
characters). Keep `folio.refreshOptionSources` in `scheduled()`. See `docs/handbook.md`, "A document
field that takes its options from a source".

Failure modes, at construction: an id in both `optionSources` and `forms.sources`, a `load` or `lookup`
that is not a function, a `ttl` out of range, and (per field) a source in neither registry, `content`, an
undeclared or wrong-kind setting, `translatable`, a default that is not a typed option, and a sourced
select as the `gate` field. At run time a never-loaded list answers `503 unavailable` to a content API
write.

#### `forms: FolioForms<Env>`

```ts
forms: {
  ratePerHour: 20,                          // per IP-hash. Default 10, valid 1–100, 0 disables
  verify: async ({ req, body, form }, env) => turnstile(env, body['cf-turnstile-response']),
},
```

**Absent is a complete answer, not a gap** — the honeypot always runs and the
default limit still applies. What is missing is only the verification Folio
cannot do on your behalf.

`verify` receives the **raw** body, before undeclared keys are dropped, because
the token's field name belongs to your widget and Folio does not know it. It
**fails closed, including on a throw** — the opposite posture to the hooks
above, and deliberately: a hook runs after a write and must never undo one,
while `verify` runs before and its whole job is to refuse traffic nobody can
vouch for. A captcha that opens on error is decorative.

Validated a rung more insistently than `gate` or `describe`, because the request
that would otherwise discover a broken `verify` is an anonymous POST from the
public internet — so the symptom would be a contact form that silently collects
nothing.

`sources` gives a `select`, `radio` or `checkboxes` question its choices from a
list you supply. Editors pick the source and its settings in the form builder.

```ts
forms: {
  sources: {
    countries: {
      label: 'Countries',                        // what an editor sees
      settings: { region: select({ options: [{ value: 'all', label: 'All' }, { value: 'africa', label: 'Africa' }], default: 'all' }) },
      ttl: 86_400,                               // seconds fresh. Default 3600, valid 60–604800
      localised: false,                          // default: one list serves every locale
      async load({ settings, locale, signal }, env) {
        const rows = await crm(env).countries(settings.region, { signal })
        return rows.map((c) => ({ value: c.iso2, label: c.name }))
      },
    },
  },
},
```

`content` is built in and needs nothing here: it lists published documents of one
type, and a chosen value is the story id.

**Folio never calls `load` while rendering a page.** It calls it in four situations:

- in the background after an editor saves a form;
- when an editor previews a list in the builder;
- during a submission, but only for a list that has never loaded (3 s), with a
  stale list refreshed in the background;
- from `folio.refreshOptionSources(env, { waitUntil })`, which belongs in your
  `scheduled()` beside `runSchedules`.

Without that cron call, a list refreshes only on saves and submissions. A list that
changes, or loads for the first time, purges the pages showing it. The purge comes
from whichever entrypoint ran the refresh, so route your cron through the entrypoint
you cache on. While a list has never loaded, a page showing it answers
`cache-control: no-store` from `reader.page()`. If you assemble headers yourself,
check `hasUnavailableOptions(resolution)`.

Set `localised: true` only if your labels differ by language. The source is then
loaded once per locale, and `locale` is the code wanted. Otherwise `locale` is
always `null`.

`load` gets an `AbortSignal` that fires at the caller's timeout. It must return 1–500
`{ value, label }` entries:

- a value is 1–120 characters;
- a label is truncated at 200 characters;
- a repeated value keeps its first label;
- anything past 500 is dropped, with a warning.

An empty list, a throw or a timeout counts as a failure and leaves the last good list
in place. **A submission during an outage is checked against the last list that
loaded, and is refused only if the list has never loaded.** Folio stores the error
category for editors and logs the error itself.

`settings` takes `text`, `number`, `boolean` and `select` fields from `folio/core`.
An id is lowercase letters, digits and hyphens, and `content` is reserved. Editors
see your sources through a signed-in admin route, never the public schema.

`actions` registers the integrations an editor can attach to a form. Each is written
with `formAction`, which only exists to infer the types, and declares what it needs
(`inputs`), what a publisher can tune (`settings`), what it can refuse with (`codes`)
and up to two phases.

```ts
import { formAction } from 'folio/server'

export const crmEnquiry = formAction({
  id: 'crm-enquiry',
  label: 'File in CRM',
  inputs: { email: { kind: 'email', label: 'Email', required: true } },
  settings: { area: { kind: 'text', label: 'Area', help: 'Defaults to the form slug' } },
  codes: { duplicate: { label: 'Already enquired', message: 'We already have your enquiry.' } },
  async check(ctx, env: Env) {
    return (await crm(env).exists(ctx.inputs.email, { signal: ctx.signal }))
      ? { ok: false, code: 'duplicate' }
      : { ok: true }
  },
  async deliver(ctx, env: Env) {
    if (!isLiveHost(ctx.host)) return { skipped: 'Not a production host' }
    await crm(env).file(ctx.inputs, { idempotencyKey: ctx.key, signal: ctx.signal })
  },
})

forms: { actions: [crmEnquiry] }
```

**Two phases, with opposite postures.** A `check` runs after validation and before the
response is stored. It can refuse with a declared code, and it **fails closed**: a
throw, a timeout or a malformed answer refuses the visitor with the action's `error`
code. A `deliver` runs after the response has committed. It never changes what the
visitor is told, is recorded as a row in the response's `form_deliveries`, and is
retried with backoff (eight attempts) from `scheduled()`. **A `check` is a read with no
side effects**: it may run for a submission that is then refused by a later check or
collapsed as a duplicate, so anything that creates or changes state belongs in
`deliver`, which runs once per stored response and receives `ctx.key` as an
idempotency key.

**Inputs and the mapping.** An action names the inputs it needs (`text`, `email`,
`number`, `boolean`, `list` or `file`), and the editor maps each one to a question in
the form builder. Folio refuses a save that would leave a required input unfed, or
that deletes or retypes a question an action reads. A delivery reads the mapping as it
stood when the visitor submitted, so renaming a question never breaks a retry.

**Settings are not secrets.** They are `text`, `textarea`, `number`, `boolean`, `date`
or `select` fields the publisher sees and fills in, and they are visible to anyone who
can read the form. Their defaults are applied when an action is attached, not when it
runs. Keys belong in `env`.

**A check's verdict is public.** Anyone who can post the form can learn the answer, so
a code like `duplicate` is an oracle for "is this address already known". Refused
attempts count against `ratePerHour`, which bounds the probing, but a code that
reveals something about a person belongs on a brand that also configures `verify`, so
each probe costs a solved captcha. Folio logs a warning at construction for a brand
that registers a check with codes and no `verify`.

**Production-only rules are an outcome.** Both phases receive `host`, the hostname that
received the submission (stored on the delivery, so a retry hours later still sees
it). An action that must not act off production returns `{ skipped: 'reason' }` from
`deliver`, and Responses shows the reason against that response. A thrown message is
never shown to editors: it goes to the logger, and the screen shows a category.

The editor writes the visitor-facing text of each code, per locale, when attaching the
action. A host renders it from `ResolvedForm.refusals`, never from the
`folio_reason` parameter itself.

#### `describe: FolioDescribe<Env>`

Machine-written alt text, descriptions and tags for the media library. One
function; Folio holds no API key and chooses no model.

```ts
describe: {
  fn: async (input, env) => callYourModel(env, input.url),
  onUpload: true,    // describe new uploads in the background. Default true
  concurrency: 4,    // in-flight model calls per batch. Default 4, range 1–8
},
```

**Absent is the whole of "this site does not do this"**: the describe routes
answer `unsupported`, no machine column is ever written, and an upload behaves
exactly as it does today.

`input` gives you `url` (a 512px WebP wherever `images` is bound — an order of
magnitude fewer tokens than a 20MB original) and `bytes()` (lazy, for a
deployment a model API cannot reach). Whatever your function returns is clamped
and bounded before a byte of it is stored: it is arbitrary text from a model,
and a model is a caller.

`folio/server` exports an Anthropic-shaped helper if you want one rather than
writing the call yourself.

#### `migrations: readonly Migration[]`

Content migrations, in run order. Each is a pure function from a document to a
list of mutations, written with `defineMigration` from `folio/engine`.

```ts
// src/migrations.ts
import { defineMigration, field } from 'folio/engine'

export const migrations = [
  defineMigration({
    id: '0001-hero-heading-to-title',
    description: 'Hero: heading → title',
    up: (_doc, ctx) => ctx.each('hero', (blok) => field.rename(blok, 'heading', 'title')),
  }),
]
```

Declared rather than discovered, because **the order is the contract**:
`stories.schema_id` records how far a document has come and compares
lexicographically, so the ids must sort in run order. `createFolio` checks that
rather than assuming it.

**Nothing runs automatically.** `folio.migrate(env)` from a script or a deploy
step, or `POST {base}/api/migrate` from the admin. A migration that ran itself on
the first request after a deploy would run inside a request whose CPU limit it
can exceed, on a cold Worker, with nobody watching.

See [`UPGRADING.md`](../UPGRADING.md) for how these relate to D1 schema
migrations — they are unrelated ledgers with confusingly similar names.

#### `mcp: boolean`

Default `true`. `false` removes `{base}/mcp` entirely, and with it `{base}/upload/:ticket`, the URL `create_upload` mints.

On by default because it is gated by the same `api_tokens` table as
`/api/v1`: every tool is one of those routes, dispatched internally with the
caller's own credential, so "on" adds no reachable surface a token could not
already reach: an upload URL carries its holder's access and no more, and is re-checked against it on every use. Turn it off if you have minted no tokens, or do not want an agent
surface at all.

---

## `wrangler.jsonc`

```jsonc
{
  "main": "./src/index.tsx",
  "compatibility_date": "2026-07-27",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "binding": "ASSETS" },

  // Workers Caching. The whole of the opt-in: no API token, no zone, no paid
  // plan. Without it the headers `folio.cacheHeaders()` returns are inert and
  // every purge is a no-op — which is what makes it safe to adopt the headers
  // first and this flag second.
  "cache": { "enabled": true },

  // Scheduled publish/unpublish. This key plus a `scheduled()` handler is the
  // whole integration — no queue, no polling loop, no external cron.
  "triggers": { "crons": ["* * * * *"] },

  "d1_databases": [{
    "binding": "DB",
    "database_name": "folio",
    "database_id": "<from `wrangler d1 create folio`>",
    // The package's copy, so your project and Folio share one migration history.
    "migrations_dir": "./node_modules/folio/migrations"
  }],

  "durable_objects": { "bindings": [
    { "name": "STORY", "class_name": "StoryDO" },
    { "name": "SPACE", "class_name": "SpaceDO" }
  ]},

  // The backend of an already-deployed class cannot be changed. SpaceDO holds no
  // storage at all (presence lives in socket attachments), so either backend
  // works for it, but Cloudflare no longer creates new KV-backed namespaces:
  // declare both as SQLite. Each class gets its own tag.
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["StoryDO"] },
    { "tag": "v2", "new_sqlite_classes": ["SpaceDO"] }
  ],

  "r2_buckets": [{ "binding": "MEDIA", "bucket_name": "folio-media" }],
  "images": { "binding": "IMAGES" },
  "observability": { "enabled": true }
}
```

### Caching goes on an entrypoint, never Worker-wide

This is a security property, not a tuning choice. Workers Caching is **opt-out**:
a `200` with no `Cache-Control` is stored for two hours under heuristic
freshness. The admin is authenticated by a cookie, and a request cookie is not a
bypass condition — only `Set-Cookie` on the *response* is. So `cache.enabled` on
the default entrypoint puts the admin's authenticated JSON in a shared cache.

Disable it on the default entrypoint, enable it on one cached entrypoint, and
gate what reaches that with `folio.cacheVerdict(req)`.

And note the corollary: **a purge is scoped to the entrypoint that issued it.**
A host that caches on one entrypoint and handles writes on another purges an
empty namespace and keeps serving the stale page for its whole TTL, silently.
Route writes — and `runSchedules` from `scheduled()` — through the cached
entrypoint.

**With `sites`, the loopback passes props.** The Workers Cache key is path,
entrypoint, props and version, and *not the host*, so two sites at the same path
would share an entry. `folio.cacheProps(req, env)` answers `{ site, surface }` (`{}`
for the admin origin, an unknown host, or a deployment with no `sites`):

```ts
this.ctx.exports.CachedPages({ props: await folio.cacheProps(req, this.env) })
  .fetch(req, { cf: { cacheKey: folio.cacheKey(req.url) } })
```

The surface is in the key so that headers you set only on a preview origin
(`X-Robots-Tag: noindex`, Folio's `frame-ancestors`) are never served on the live
site.

### D1 read replication

Turn it on in the Cloudflare dashboard: **D1 → your database → Settings →
Enable Read Replication.** Folio issues every read on a session, but without
this flag every session still resolves to the primary.

Then make sure every page read goes through `folio.reader(env, req)` (on a
deployment with `sites` that is not optional: the request's host decides the
site, or pass `{ site }` when there is no request). The
top-level calls (`folio.published`, `folio.storyAt`, …) each open their own
session and are for one-shot use from a cron or a deploy script. A page render
makes three or four reads; a reader runs them on one session, which is both what
lets a replica near the visitor answer them and what guarantees they all see the
same version of the database.

On the first host to run this in production, an unsessioned query cost ~280ms.

---

## The Vite plugin

```ts
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { folio } from 'folio/vite'

export default defineConfig({
  plugins: [
    react(),
    folio({
      blocks: './src/blocks/index.ts',  // module with a named `blocks` export
      basePath: '/folio',               // must match createFolio. Default /folio
    }),
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
  ],
})
```

The admin is **not** rebuilt per project — it is schema-driven and ships
compiled, so your block code never enters that bundle. The plugin supplies the
admin entry, generates the preview entry from your blocks, and defines
`__FOLIO_ASSETS__`.

Two things it does that you can undo by accident:

- **It force-includes React's CommonJS entries in the Worker's `optimizeDeps`**:
  `react`, `react/jsx-runtime`, `react/jsx-dev-runtime`, `react-dom` and
  `react-dom/server.edge`. Left external, workerd loads them raw and throws
  `ReferenceError: module is not defined` or `require is not defined` *during
  startup*, from a stack naming neither Folio nor React. A host does not need to
  list them in its own `ssr.optimizeDeps.include`. If you override
  `optimizeDeps`, re-include all five. If you rename the Worker environment away
  from `ssr`, repeat the list under your name.
- **It needs `build.cssCodeSplit: false` set in your own config.** If a
  framework plugin sets it instead, the plugin cannot see that and throws at
  `configResolved` naming the cause — because by then the asset paths are baked
  and refusing to ship is all that is left.

**With [`brands`](#brands-recordstring-foliobrandenv), `blocks` is a record**
of brand id to blocks module, and the plugin builds one preview bundle each:

```ts
folio({
  blocks: {
    atlas: './app/brands/atlas/folio/blocks.ts',
    harbour: './app/brands/harbour/folio/blocks.ts',
  },
})
```

Each key gets `folio-preview-<brand>.js` and `folio-preview-<brand>.css`, and
`__FOLIO_ASSETS__` becomes `{ admin, devClient, adminCss, brands: { <brand>: {
preview, previewCss } } }`, which `createFolio`'s `assets` takes unchanged. A key
must be shaped like a site id, and an empty record throws. **A record cannot be built
with `cssCodeSplit: false`** (set at the top level or on the client environment): one
stylesheet would carry every brand's CSS into every brand's preview, so the build
fails. That is the reverse of the single-brand rule above, which needs the flag. A
string `blocks` is unchanged, byte for byte.

**The plugin exposes its resolved options on its `api` property**, as read-only
data for tools: `api.folio` is `{ version: 1, blocks, basePath }`, with `blocks` as
you passed it (a string or a brand record) and `basePath` defaulted to `/folio`.
`folio doctor`, `folio add block` and `folio preview block` load your Vite config
with your own `vite` and read it there, so they find the blocks module the build
uses. Nothing in the plugin reads it back; writing to it changes nothing.

---

## Deploy-time obligations

Two things nothing in Folio will remind you about.

**1. Seed the first admin user.** A CMS with accounts has a chicken-and-egg
problem: nobody can sign in until a row exists, and no route may create the
first admin — an endpoint that creates an admin is an endpoint that creates an
admin. So it is a deploy step:

```bash
ID="usr_$(openssl rand -hex 8)"
wrangler d1 execute folio --remote \
  --command "insert into users (id, email, name, created_at) values ('$ID', 'you@example.com', 'You', unixepoch() * 1000);
             insert into site_roles (user_id, scope_id, role, created_at) values ('$ID', '*', 'admin', unixepoch() * 1000)"
```

The role is a grant, not a column on the user: `*` is every scope, and `*` with
`admin` is the platform admin. Leave `users.role` unnamed, as above; it is
unread, and `0012` drops it.

> If login "does nothing", this is almost always why. The login route answers
> 200 identically whether or not an address is known — so it cannot be used to
> enumerate accounts — and an unknown email therefore looks exactly like a
> successful one.

**2. Wire the crons.** Two sweeps, both host obligations, both silent when
forgotten:

```ts
async scheduled(_controller, env, _ctx) {
  // Scheduled publish/unpublish. Loop on `continueFrom`, never on
  // `report.remaining` — a schedule that failed transiently is still due, so
  // that loop spins.
  let cursor: string | null = null
  let batches = 0
  do {
    const report = await folio.runSchedules(env, { continueFrom: cursor })
    cursor = report.continueFrom
  } while (cursor !== null && ++batches < 20)
  // The call that finishes the schedule sweep also retries failed form
  // deliveries (`report.deliveries`); without a cron, a delivery gets its
  // first attempt and no retries.

  // Auth housekeeping: expired sessions, consumed challenges, auth_events past
  // its 90-day retention. Nothing breaks when this is never wired up — an
  // expired session already fails on read — so the failure mode is unbounded
  // growth rather than an outage, and nothing anywhere says so. `GET
  // {base}/api/auth-events`'s `oldestAt` is the one surface that shows it.
  await folio.sweepAuth(env)
}
```

---

## Refused at construction

`createFolio` throws rather than deferring the error to a request. The list, so
you can recognise one:

| What | Why |
| --- | --- |
| `auth` missing | A forgotten key used to mean a publicly editable CMS |
| `types` and `root` both given, or neither | A configuration mistake should not become a 500 on one code path |
| A `globals` entry that is not a declared `singleton` | It would resolve to nothing, per request, in silence |
| `locales`: a default that is not available, a duplicate code, a fallback that does not exist, a fallback cycle | Each produces an unterminated read at render time |
| `gate.field` translatable, unindexed, the wrong kind, or on no `page` root | A gate the editor believes in and nothing enforces |
| `gate.allowsAsset` or `gate.assetDenied` not a function, or `assetDenied` without `allowsAsset` | A key that reads as a constraint and enforces nothing |
| `describe.fn` not a function, or `concurrency` outside 1–8 | Would 500 on whichever request reached it first |
| `forms.verify` not a function, `ratePerHour` outside 0–100 | The discovering request is an anonymous POST from the internet |
| `panels`: a key that is not a declared document type name, an unknown key, a `label` outside 1 to 40 characters, a `load` that is not a function, an unknown `role`, or a `timeoutMs` outside 500 to 10000 | The editor who opens a document of that type is the first to find it |
| `optionSources`: an id in both it and `forms.sources`; a source with a `load` or `lookup` that is not a function; or a field whose `optionsFrom` names a source in neither registry, names `content`, sets an undeclared or wrong-kind setting, is `translatable`, has a default that is not a typed option, or is the `gate` field | One `option_lists` row per source id, a picker nothing can fill, or a public value that cannot be checked against a list that loads later |
| `forms.sources`: an id that is not `[a-z][a-z0-9-]*` or is `content`, a `load` that is not a function, `ttl` outside 60–604800, `localised` not a boolean, a setting of another kind | A form naming the source would fail on an anonymous POST |
| `forms.actions`: a duplicate or malformed id, no `check` or `deliver`, a setting kind outside the six, a code named `error`, codes on an action with no `check` | An integration an editor attaches and nothing runs |
| An unknown key in `hooks` (or in `hooks.await`) | A typo means a hook that silently never fires |
| `migrations` whose declared order and sort order disagree | Documents would migrate in an order depending on which comparison ran |
| A `presets` entry naming a field the block does not declare | The preset would silently do nothing |
| `length` on a field that is not `text`, `textarea` or `richtext`; a `length.min` that is not a whole number of 0 or more, a `max` that is not one of 1 or more or is below `min`, a `unit` other than `characters` or `words` | A limit the host believes in and nothing would ever report |
| `decorative` on a field that is not `asset` or `multiasset`, or not a boolean | An opt-out from a check the field never ran |
| A block `help` over 500 characters; `guidance` that is not `{ tone?, examples? }`, a `tone` over 500 characters, more than 10 `examples` or one outside 1–500 characters (an existing field `help` is not capped) | Guidance is served to every agent session; the caps keep it a guide |
| `writing` with no `voice`, a `voice` over 16,000 characters, more than 200 `avoid` terms, two terms equal ignoring case, an unknown key | A malformed guide would surface on an agent's first check rather than at deploy |
| `sites.admin` that is not an origin (a path, a non-`https:` scheme off localhost) | Sign-in and passkeys bind to it; a wrong one is found by the first person to sign in |
| `sites.settings` naming a type that is not a declared `singleton` | The settings layers would resolve to nothing, in silence |
| `sites` without `route` | Every site's URLs are absolute, and a default relative `route` would resolve against the admin origin |
| A layered global or settings type whose layer id (`sng_<name>:<scope>`) cannot fit 64 characters for a 32-character scope id | Creating a layer for a long-named scope would fail on whichever editor did it first |
| With `sites`: a provider with `provision.role`, `provision: { create: true }` without `roleFrom`, or a `roleFromClaim` with `default` | Each is a role on every site for somebody the directory admits, or a created person with nowhere to work |
| `brands` without `sites`, empty, or a brand id not shaped like a site id (lowercase letters, digits, hyphens, at most 32 characters) | A brand is a property of a site row, and the id is what the row stores and what a preview bundle is named after |
| A key that belongs in a brand (`blocks`, `types`, `globals`, `previewCss`, `previewWrap`, `gate`, `forms`, `describe`, `writing`, `migrations`, `root`) at the top beside `brands`, or `sites.settings` | It would be validated against no registry, or an arbitrary one |
| `assets.brands` whose keys differ from `brands`', or `assets.preview` at the top with `brands` | A brand with no preview bundle, or a bundle for a brand that does not exist |
| A brand migration id without its `<brand>/` prefix | `schema_migrations` is keyed by id alone, so two brands' `0001` would collide |
| `admin.pages`: a malformed or duplicate `id`, a `path` off the admin origin, under `basePath` or nested with another page's, an unknown `icon` or `role`, `scope: 'site'` without `sites`, `brands` without `brands` or on a `deployment` page, more than 20 pages, or any page under `auth: 'open'` | A sidebar item the frame cannot show, a filter nothing enforces, or a page that would refuse everyone |
| `sites` with `auth: 'open'` | Not refused: it logs a warning, because every scope is then editable and every preview origin shows drafts to anyone who reaches it |

---

## See also

- [`README.md`](../README.md) — the tour and the quick start.
- [`AGENTS.md`](../AGENTS.md) — the integration shape, in order, with the traps.
- [`docs/handbook.md`](handbook.md) — what each of these features actually does.
- [`UPGRADING.md`](../UPGRADING.md) — bumping the pin and applying migrations.
- [`examples/starter`](../examples/starter) — the smallest correct configuration.
- [`examples/demo`](../examples/demo) — nearly every key on this page, with the
  reasoning inline.
