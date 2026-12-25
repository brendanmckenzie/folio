# The Folio handbook

Every feature Folio has, what it is for, and why it is shaped the way it is.
This is the long document — read it when you want to understand something, not
when you want to start something.

- **Starting out?** [`README.md`](../README.md) is the landing page, and its Quick
  start gets a site running; [Getting started in detail](#getting-started-in-detail)
  has the rest.
- **Adding Folio to an existing project?** [`AGENTS.md`](../AGENTS.md) is the
  integration guide: what to do, in what order, and what you will get wrong.
- **Looking up a config key?** [`configuration.md`](configuration.md) is every
  knob on `createFolio()` and everything around it.
- **Bumping the pin?** [`UPGRADING.md`](../UPGRADING.md).
- The `{base}/api/v1` contract is [`api.md`](api.md); the assistant surface is
  [`mcp.md`](mcp.md).
- **Wondering what you may import?** [The exported surface](#the-exported-surface)
  is every name Folio ships, by subpath, and what each is for.

Sections are ordered roughly the way you meet them: the integration surface,
then the content model, then editing, then the platform underneath.

## Why Folio

Every CMS is excellent at three or four things and asks you to live with the
rest. The one with the beautiful click-a-block-in-the-page editor keeps your
content model in a web form, so it drifts from your components. The one with
schema-as-code has no visual editor at all. The one with genuine real-time
collaboration has no publishing workflow, and the one with the workflow renders
your pages on somebody else's boxes, in somebody else's region, behind somebody
else's cache.

Folio is what came of refusing to pick:

- **Nested blocks, edited in the page**: click a block in the rendered page and
  change it there, with a real draft/published split behind it.
- **Schema as code**, colocated with the component, so the admin form, the prop
  types and the HTML cannot drift apart.
- **A local-first mutation log**: optimistic apply, delta sync, per-user undo
  and multiplayer, the way a modern issue tracker works rather than the way a
  CMS usually does. Because an agent's write goes through the same log, it
  syncs, undoes and shows in the activity trail like any other edit.
- **One platform, fully committed to**: Workers, D1, Durable Objects and R2.
  No adapter layer, no lowest common denominator.

It is a **library, not an application**. Your project owns its Worker, its
routing and its public pages. Folio owns the editor, the sync engine and the
block render, and returns `null` for every path it does not own, so it can
never swallow one of yours.

## Getting started in detail

The README's quick start is:

```bash
npx github:brendanmckenzie/folio#v1.4.0 init my-site
cd my-site && npm install
npm run db:local && npm run db:seed
npm run dev
```

Open <http://localhost:5173/folio/login> and enter the address the scaffolder
seeded (it prints it, and asks for it). There is no mail binding on a fresh
project, so the sign-in link is **logged to your terminal**. Follow it, and you
land in the editor on the home page. Add a Hero, type into it, hit **Publish**:
it is live at `/`. Open the editor in a second window to watch multiplayer.

`init` scaffolds a complete, working Cloudflare project: a Worker that mounts
Folio and renders published pages, three example blocks, a `wrangler.jsonc` with
every binding wired up, the D1 migrations pointed at the package's copy, and an
`AGENTS.md` for your coding agent. It pins the release tag the scaffolder itself
came from; see [Versioning and installing](#versioning-and-installing).

Two things about that first command. It is `npx github:…` rather than
`npm create folio`, because `npm create` needs a package on the npm registry and
Folio is not on one. And it takes a minute the first time: npm builds the library
on your machine before it can run anything from it. Nothing has hung.

What it writes is [`examples/starter`](../examples/starter), which is a real
package in this workspace and typechecked on every commit, so it compiles before
it reaches you. Prefer to do it by hand, or adding Folio to a project that
already exists? [`AGENTS.md`](../AGENTS.md) is the integration guide. It is
written for a coding agent and reads perfectly well as a checklist for a person.

**Requirements:** Node 20.19+ or 22.12+ (Vite's floor), a Cloudflare account,
React 19, and Vite 7 or 8.

## What Folio has, by area

Grouped roughly the way you meet them. Each item has its own section below.

### Authoring

- **Visual editing.** Your real page in an iframe; click any block to select it.
  Edits apply optimistically and stream to the preview without a reload.
- **Multiplayer.** Cursors, selections and presence across the whole site, over
  a Durable Object. Undo is per-user, not per-document.
- **Nested blocks** with per-slot `allow` lists and maximums, drag to reorder,
  duplicate, and copy/paste between documents and between sites.
- **Richtext** built on TipTap, constrainable per field down to "bold, italic
  and links, one paragraph". Internal links store a document *id*, so renaming
  a page fixes every link pointing at it.
- **Conditional fields**, field **defaults and presets**, and a **history** tab
  with versions, restore, minimal diffs and an activity trail.

### The content model

- **Three kinds of document.** `page` lives in the tree and owns a URL;
  `record` is unrouted data (people, offices, products); `singleton` is exactly
  one of a thing (site settings, a header).
- **Globals**: singletons loaded into every page's resolution, so your layout
  can place a header and footer that editors control.
- **References and collections.** Point at another document, hand-pick an
  ordered list of them, or query published content by an indexed field with
  filtering, sorting and pagination.
- **Full-text search** over published content, with snippets, gate-aware.
- **Localisation.** One document holds every language; translations live
  alongside the source value per field. You own the URL shape.
- **Forms.** Built in the admin, embedded by id, submitted to a route Folio
  owns. Responses are stored, exportable as CSV that Excel will not execute,
  and forwarded by a hook.

### Assets

- A **media library** on R2 with folders, tags, bulk edits and usage counts.
- On-the-fly **resizing** and format conversion through the Images binding,
  with focal points and per-usage alt text.
- Optional **machine-written alt text**, descriptions and tags: you supply the
  model call; Folio holds no API key and picks no vendor.

### Publishing and the platform

- **Draft / published split**, with **draft mode**: browse the real site from
  its drafts at real URLs, and **share links** that give a reviewer one page
  and no account.
- **Scheduled publish and unpublish**, off one cron trigger.
- **Redirects**, and a 404 branch that can tell "taken down on purpose" (410)
  from "never existed" (404).
- **Caching** that actually invalidates: cache tags are computed from what a
  render *loaded*, and a publish purges by tag, globally.
- **D1 read replication**, wired through a per-request session so a reader in
  Sydney is not waiting on a primary in Virginia.
- **Publish hooks**: typed after-commit callbacks in your own Worker, not
  webhooks to yourself.

### Access and integration

- **Auth with no default**: magic links, OIDC, Cloudflare Access, passkeys, or
  `auth: 'open'` said out loud. Roles, per-domain provider enforcement, and an
  auth event log with a retention sweep.
- **Visitor access**: members-only pages, where *your* membership system
  answers who the visitor is and Folio does the cheap part.
- **A versioned Content API** (`{base}/api/v1`) with token scopes, plus an
  in-process `folio.write()` for your own Worker.
- **An MCP server** at `{base}/mcp`, so an assistant can read and write content
  with a scoped credential.
- **Content migrations**: pure functions from a document to a list of
  mutations, applied through the same log the editor writes to, plus a drift
  audit that tells you which schema changes have stranded data.
- **Many sites in one deployment** and **many brands in one deployment**: both
  opt-in. See their chapters below.

What is not built, deliberately or not yet, is listed in [Not built yet](#not-built-yet).

## The integration surface

Folio is not the running application. A host project owns its Worker, its
routing and its public pages; Folio owns the editor, the sync engine and the
preview render. Three touch points:

**1. Define blocks.** Schema and renderer in one file, so the admin form, the
prop types and the HTML cannot drift.

```tsx
// src/blocks/hero.tsx
import { defineBlock, blocks, select, text } from 'folio/core'

export const hero = defineBlock({
  name: 'hero',
  label: 'Hero',
  summary: 'heading',
  fields: {
    heading: text({ required: true }),
    align: select({
      options: [{ label: 'Left', value: 'left' }, { label: 'Centre', value: 'center' }],
      default: 'center', // a new hero starts centred, not on the first option by accident
    }),
    actions: blocks({ allow: ['button'], max: 2 }),
  },
  // `align` is typed 'left' | 'center'; `actions` arrives already rendered.
  render: ({ heading, align, actions }) => (
    <section className={`hero hero--${align}`}>
      <h1>{heading}</h1>
      <div>{actions}</div>
    </section>
  ),
})
```

**2. Mount it in your Worker.**

```tsx
import { createFolio, Shell } from 'folio/server'
import { blocks } from './blocks'

export { SpaceDO, StoryDO } from 'folio/server'

const folio = createFolio<Env>({
  blocks,
  // Every shape of document this site has. `root: 'page'` is sugar for exactly
  // the first entry and still works; see "Document types" below.
  types: [
    { name: 'page', label: 'Page', kind: 'page', root: 'page' },
    { name: 'person', label: 'Person', kind: 'record', root: 'personRecord', titleField: 'fullName' },
    { name: 'settings', label: 'Site settings', kind: 'singleton', root: 'settingsRoot' },
  ],
  // Loaded into every page's Resolution, so any render can place them. See
  // "Globals" below.
  globals: ['settings'],
  // The languages this site is available in, or omit for one language. `default`
  // is the *source* locale. See "Localisation" below.
  locales: { default: 'en', available: [{ code: 'en', label: 'English' }, { code: 'fr', label: 'Français' }] },
  // The public URL for a story path, and the only place a locale reaches a URL:
  // Folio owns no URL shape, so a prefix, a subdomain or `?lang=` are all yours.
  route: (path, locale) => `${locale && locale !== 'en' ? `/${locale}` : ''}${path ? `/${path}` : '/'}`,
  // `space` is optional; without it the editor loses cross-story presence and
  // live tree updates and nothing else. See "Live collaboration" below.
  bindings: (env) => ({ db: env.DB, story: env.STORY, space: env.SPACE }),
  // Required, with no default. Either name sign-in providers or say 'open' —
  // there is no third option, because a host that forgets this key would
  // otherwise be serving a publicly editable CMS. See "Auth" below.
  auth: 'open',
  assets: __FOLIO_ASSETS__,
})

export default {
  async fetch(req, env, ctx) {
    // Your own routes win: put them before folio.handle().
    if (url.pathname === '/health') return Response.json({ ok: true })

    // Returns null for anything Folio does not own, including a preview
    // request for a path with no story behind it. No blocklist required.
    const handled = await folio.handle(req, env, ctx)
    if (handled) return handled

    // One reader per request, so every read below runs on one D1 session. That
    // is what lets them be served by a replica near the visitor instead of by
    // the primary wherever in the world it is, and what guarantees they all see
    // the same version of the database. See "Reads and replicas".
    const r = folio.reader(env, req)

    // Published pages look however you want them to. Your own `route` above
    // decides how a locale is encoded, so reading it back out is yours too.
    // Paths are locale-independent: /about and /fr/about are the same story.
    const { locale, path } = parseLocale(url.pathname)

    // One call: the document (draft or published), the story behind it, the
    // resolution, and the cache headers this response must carry. See
    // "One page, one call" below for why it returns headers.
    const page = await r.page(path, { locale })
    if (!page) {
      // What to do about a path with no live page, in one round trip: a rename
      // or move records a redirect for the path just vacated, and a page taken
      // down on purpose (410) is not one that never existed (404). Asked only
      // once `page` has already said null, so a live page always wins — Folio
      // never intercepts inside handle() either.
      const miss = await r.miss(path)
      if (miss.kind === 'redirect') {
        const location = new URL(miss.to, url.origin)
        location.search = url.search // query strings survive a redirect
        return Response.redirect(location.toString(), miss.status)
      }
      return new Response('Not found', { status: miss.kind === 'gone' ? 410 : 404 })
    }
    return render(
      <Shell title={title}>
        {folio.renderGlobal(page.resolution, 'settings')}
        {folio.render(page.doc, { resolution: page.resolution })}
      </Shell>,
      { headers: page.headers },
    )
  },
}
```

**3. Add the Vite plugin.**

```ts
plugins: [react(), folio({ blocks: './src/blocks/index.ts' }), cloudflare()]
```

### Why this works

`defineBlock` holds two separable things: `fields` (pure data) and `render`
(code). The editor UI is driven entirely by `fields`.

So **the admin never sees your components.** It ships prebuilt inside the
package and fetches `/folio/schema` at runtime. Your block code never enters
that bundle, and you never rebuild the admin.

Only two surfaces need real components, and both are already your build:

- the **Worker**, which SSRs pages, and
- the **preview client**, which re-renders on every mutation.

The Vite plugin generates the preview entry as a virtual module that imports
your block registry, and adds the library's prebuilt admin to your client build.

### Conditional fields

A field can hide its *input* until a sibling field says otherwise, so a `hero`
with a `layout` select and four fields that only apply when `layout ===
'split'` can be one block instead of three:

```tsx
fields: {
  layout: select({ options: [{ label: 'Full', value: 'full' }, { label: 'Split', value: 'split' }] }),
  image: asset({ showIf: { field: 'layout', eq: 'split' } }),
  imageAlt: text({ showIf: { all: [{ field: 'layout', eq: 'split' }, { field: 'image', isSet: true }] } }),
  legacyId: text({ hidden: true }), // superseded field, kept only so a later migration can read it
}
```

`showIf` takes a small condition object — `eq`/`ne`/`in`/`isSet` plus
`all`/`any`/`not` — evaluated against the same block's own data, never a parent
block or another document. Conditions are data, not functions: the admin ships
prebuilt and learns your schema by fetching `/folio/schema`, and a function
cannot survive that trip. `hidden: true` is shorthand for a field that never
shows regardless of any condition.

Hiding a field hides the input, never the value: the stored value persists and
still renders exactly as a visible field's does, so toggling a select back and
forth loses nothing, and a block that wants different *output* per layout
still decides that in `render`.

`matches` is exported from `folio/core`, so `render` can reuse the identical
condition instead of restating it in JavaScript and risking the two drifting
apart:

```tsx
import { matches } from 'folio/core'

render: ({ layout, image }) =>
  matches({ field: 'layout', eq: 'split' }, { layout }) ? <img src={image?.url} alt="" /> : null
```

### Dates

`date({ time?, indexed? })` stores an ISO 8601 string: `YYYY-MM-DD`, or with
`time: true` a **UTC instant**, `YYYY-MM-DDTHH:mm:ssZ` (seconds required, no
offset, no fractional seconds). The admin shows a native date input, or a
`datetime-local` input that displays the editor's local time and stores UTC. It
resolves to the stored string (`''` when empty), typed `string`, so a block
renders it with `new Date(value)` or `Intl.DateTimeFormat`.

```tsx
fields: { published: date({ indexed: true }), starts: date({ time: true }) }
```

Switching an ISO `text` field to `date` is a change to the builder and nothing
else: there is no data migration, and the audit lists the stored values that do
not fit (`date-invalid`). `indexed: true` fills both `content_index` columns (the
string, and epoch milliseconds), so `order`, `gte`/`lte` and `eq` agree. A date is
not searchable. The v1 documents API refuses a string that is not the field's
exact form or not a real calendar date (`2026-02-30`); `null` and `''` pass. The
admin input cannot produce an invalid value, and rendering never refuses one: a
bad stored value passes through as written.

### Grouping fields in the inspector

Every field accepts `group`, a heading the inspector draws over consecutive fields
that share it:

```tsx
fields: {
  title: text({ group: 'Basics' }),
  slug: text({ group: 'Basics' }),
  ogImage: asset({ group: 'Sharing' }),
}
```

It is presentational only: stored data, the content API, the renderer and the
index are untouched. (It is unrelated to `DocumentType.group`, the sidebar heading
for a record type.) The heading is a collapsible disclosure. It opens by default
unless every field in it is empty, always opens when it holds the focused field,
and collapsing keeps the inputs mounted so an upload in flight survives. Open state
is per block and per group, local to the panel and not remembered across reloads. A
group whose fields are all hidden or `showIf`-false draws no heading, and emptiness
reads the source locale, so a translator sees a group open whenever the source has
content. **Declare a group's fields next to each other:** a group interrupted by
another field draws as two headings, and the audit reports it once per group
(`group-split`).

### Field defaults and presets

A new block starts as its kind's zero value — `''`, `0`, the first select
option — unless a field says otherwise:

```tsx
fields: {
  label: text({ default: 'Read more' }),
  variant: select({ options: [{ label: 'Primary', value: 'primary' }, { label: 'Ghost', value: 'ghost' }], default: 'ghost' }),
}
```

`default` is written once, when the block is created, never at render: adding
one to a field does not change what an already-published page says, because
nothing re-reads the schema for a document that already exists. Backfilling
existing documents is a content migration (`field.default(blok, name, value)`),
not this.

A **preset** is a named, reusable variant — field values layered over the
field defaults, optionally with children of its own:

```tsx
export const hero = defineBlock({
  name: 'hero',
  label: 'Hero',
  fields: {
    heading: text(),
    theme: select({ options: THEMES, default: 'light' }),
    actions: blocks({ allow: ['button'], max: 2 }),
  },
  presets: [
    { name: 'dark', label: 'Hero — dark', data: { theme: 'dark' } },
    {
      name: 'cta',
      label: 'Hero — with button',
      children: [{ slot: 'actions', type: 'button', preset: 'primary' }],
    },
  ],
  render: /* … */,
})
```

Picking "Hero — with button" in the add menu inserts the hero *and* the
button as one transaction — one undo step, one delta, one activity entry. A
preset naming an unknown type, an unknown slot, a type its slot's `allow`
forbids, or a field the block does not declare fails at startup, not from
inside a request. `presetsOnly: true` hides a block's bare version from the
add menu, for a block that must always be one of its named variants.

A document's starting content is nothing new: it is the root block's own
preset named `'default'`. A root block with no such preset seeds a bare root,
exactly as before this feature existed.

### Duplicate and paste

Every block-level copy is `insert` mutations through the ordinary store, so it
is one transaction: one undo step, one delta, one activity entry, whatever
sync, undo and multiplayer already give any other edit. Duplicating a block
clones its whole subtree with fresh uids, dropped in right after the
original:

```tsx
onDuplicate={(uid) => blocks.duplicate(uid)}
```

Copy (`Cmd+C`, or a menu action) writes a small self-describing JSON payload
to the system clipboard — `{ folio: 1, bloks, from }` — with
`navigator.clipboard.writeText`. Paste (`Cmd+V`) reads the browser's own
`paste` event instead of asking for clipboard-read permission, and validates
before building a single mutation: the payload's shape, every block's type
against the schema, and every child's type against its actual parent's
declared slot. Uids are always re-allocated, so pasting the same clipboard
twice inserts two independent copies, and a payload from another site or an
older schema is refused with a message naming what was wrong rather than
silently doing nothing.

Duplicating a whole document works the same way one level up: `POST
/folio/stories/:id/duplicate` clones the *draft* (what the editor is actually
looking at, unpublished changes included), re-allocates every uid, and seeds a
brand-new story — unpublished, with no version history of its own. The
source page is never touched.

### Misconfiguration is refused at construction

`createFolio()` takes one object. Three keys are required (`blocks`, `auth`,
`bindings`) and the rest are opt-in, and every optional key's absence is a
complete, defined behaviour rather than a gap.
[`configuration.md`](configuration.md) is the full reference: every key with its
default, its failure mode, the `wrangler.jsonc` bindings, the Vite plugin
options, and the two things (a seeded admin user, a cron trigger) that nothing
will remind you about.

Most misconfiguration is refused at construction rather than at request time. A
gate on a translatable field, a locale fallback cycle, a typo in `hooks`, a
migration list whose declared order and sort order disagree: all of them throw
when `createFolio` runs, because a configuration mistake in a CMS should not
become a 500 on whichever code path reaches it first.

The Vite plugin supplies the prebuilt admin, the preview bundle and the asset
constants, and `folio.reader(env, req)` is the one call a page route makes. Because
`Resolution` is plain JSON, that survives a loader boundary, so the same shape
works inside React Router, TanStack Start, or whatever else owns your routes.
Your layout, your `<head>`, your error boundaries.

## Writing guidance and content checks

A field's `help` says what it is for. Folio has four more places to say how to
write it, and one way to ask whether a document is sound. People see them in the
inspector; an agent reads them in `get_schema` and asks with `check_document`.
All of it is advisory: nothing here refuses a write or a publish.

```tsx
export const hero = defineBlock({
  name: 'hero',
  label: 'Hero',
  help: 'The first thing on a landing page: one promise, one image.',
  fields: {
    heading: text({
      help: 'The promise.',
      length: { max: 60 },
      guidance: { tone: 'Second person.', examples: ['Find your next safari'] },
    }),
    image: asset({ decorative: true }),
  },
  render: …,
})
```

- **A block's `help`** (at most 500 characters) is what the block is for and when
  to choose it. It is the first line of the block's entry in the block picker,
  above the description Folio derives from its fields, and it sits under the
  block's head in the inspector.
- **`guidance`**, on a block or on any field (`blocks` slots included), is
  `{ tone?, examples? }`: how to write it, and up to ten good values of at most 500
  characters each. A field's purpose stays in `help`; `guidance` does not have a
  second word for it. The inspector shows a field's guidance in a closed "Writing
  guide" disclosure under its help line.
- **`length`**, on `text`, `textarea` and `richtext` only, is
  `{ min?, max?, unit? }`. `unit` is `characters` (the default) or `words`.
  Characters are Unicode code points after trimming, so an emoji counts as however
  many code points it is; words are runs of non-whitespace, which undercounts
  Chinese, Japanese and Thai, so use `characters` for those languages. Richtext is
  measured over its plain text, so marks and links add nothing. Each stored value
  is measured on its own: the source, and each locale's override. The inspector
  draws a counter beside the label (`42 / 60`) that turns the warning colour
  outside the bounds, and the field's warning line says the same sentence the
  check reports. An empty value is never measured, because emptiness is
  `required`'s business. Declare a limit here rather than writing it into `help`.
- **`decorative: true`**, on `asset` and `multiasset`, opts an image field out of
  the alt-text check. An empty `alt` cannot say "decorative" by itself, because it
  is also what every asset holds before anybody types one.

`length` on any other kind does not compile, and a JS host is refused at
construction, as it is for a `min` above its `max`, a `max` of 0, an unknown
`unit`, or guidance over its caps. An existing `help` is not capped.

**Block and field guidance is public.** It travels in the manifest beside `help`,
labels and presets, and the manifest is served unauthenticated at
`{base}/api/schema`, because the admin needs it before it can draw a sign-in
prompt. Write nothing into `help` or `guidance` that you would not show in an
unauthenticated `curl`.

### The brand's writing guide

`writing` is the private half: a brand's voice, and the terms it does not use.

```ts
createFolio({
  // …
  writing: {
    voice: 'Plain words, second person, short sentences. Say what it does before why.',
    avoid: [
      { term: 'cheap', use: 'good value', reason: 'We sell on quality.' },
      { term: 'synergy', use: 'working together' },
    ],
  },
})
```

`voice` is Markdown, 1 to 16,000 characters, served to agents verbatim. `avoid` is
at most 200 terms, distinct ignoring case. On a deployment with `brands`, `writing`
is a brand key (`brands.<id>.writing`) and is refused at the top level, so every
site of a brand reads that brand's guide and never another's.

It is served **only on the gated `GET {base}/api/v1/schema`**, as a `writing` key
beside the manifest, which is the call `get_schema` makes. It is never on the open
`{base}/api/schema`, and the MCP instructions (also served without a credential)
point at it without quoting it. The admin does not show it: editors keep reading
their style guide wherever the brand keeps it.

Folio never judges the voice prose; the agent reading it is the model. The `avoid`
terms are the one machine-checked part: each is matched case-insensitively, as a
literal, on Unicode word boundaries, in source-locale `text`, `textarea` and
`richtext` values. "cheap" does not match "cheapest", so list both if both are out.
A term inside a link's target is not matched, because a link mark holds its target
in attributes rather than in the text.

### Checking a document

`GET {base}/api/v1/documents/:id/check` (the `check_document` MCP tool) answers
what is wrong with one document and exactly where. It checks the **draft** by
default, which needs `content:read:draft`; `?status=published` checks the
published snapshot at `content:read`. `?locale=` limits the per-locale findings to
one locale; source-locale findings are always reported. It reads the document
through the same scope fence as `GET /documents/:id`, and every link and reference
target in one indexed read within the request's chain, so a target on another
site reads exactly like a deleted one.

Each finding names its block `uid`, `field` and, for one locale's value, `locale`:
exactly what `PATCH /documents/:id/fields` (`patch_fields`) takes, the root
included. `path` is the block's place in the nested shape, and `fix` says which
tool repairs it: `patch_fields` for a value, `write_content` for structure, and
`schema` for drift only a code change or a content migration can clear.

| `check` | Severity | `fix` | What it means |
| --- | --- | --- | --- |
| `unknown-type` | error | `write_content` | A block whose type nothing declares; it renders nothing. |
| `field-shape` | error | `patch_fields` | A stored value that does not fit its field (`detail.reason`). |
| `link-broken` | error | `patch_fields` | A link to a document that is missing, has no URL, or is a type the field does not allow (`detail.reason`). |
| `reference-broken` | error | `patch_fields` | A reference to a missing document or a disallowed type. |
| `required-empty` | warning | `patch_fields`, or `write_content` for a slot | A `required` field holding nothing, by the inspector's own blank rule. |
| `alt-missing` | warning | `patch_fields` | An image with no alt text; `detail.index` for a `multiasset` entry. |
| `length-over`, `length-under` | warning | `patch_fields` | A value outside its `length`. |
| `term-avoided` | warning | `patch_fields` | A brand `avoid` term, with `detail.use` when the guide gives one. |
| `link-unpublished`, `reference-unpublished` | warning | `patch_fields` | A target that is a draft or taken down. |
| `orphan-key` | warning | `schema` | A stored key the schema no longer declares. |
| `translated-not-translatable` | warning | `schema` | Translations in a field not marked `translatable`. |
| `unknown-locale` | warning | `schema` | Translations under an undeclared locale (`locale` is the code). |
| `missing-field` | info | `patch_fields` | A declared field with no stored key. |
| `translation-missing` | info | `patch_fields` | A translatable field with source content and nothing in `locale`. |

The `check` names are a v1 contract: a name may be added and is never renamed or
removed within v1. The `message` text is not. `counts` cover every finding;
`findings` are errors first, then warnings, then info, each in document order, and
are capped at 500 with `truncated: true`. On a layer with something below it,
`missing-field` and `required-empty` are skipped, because absent means inherited.

**Nothing blocks a publish.** `required` is not enforced anywhere, and a check is a
tool an agent uses before asking a person to look, not a gate on what goes live.

## Document types

A document is not necessarily a page. `types` declares each shape one, with its
own root block and therefore its own fields — an insight is not a page with six
unused fields and a comment explaining which ones matter.

`kind` is the whole routing story:

| kind | routable | in the page tree | how many | example |
| --- | --- | --- | --- | --- |
| `page` | yes | yes, with `parent_id`/`path` | many | Page, Insight |
| `record` | no | no (both columns null) | many | Person, Office |
| `singleton` | no | no | exactly one | Site settings, Header |

An **unrouted** document (a record or a singleton) leaves the page tree
entirely: `parent_id` and `path` are both null, and it is ordered by `ord`
within its own type. That is what stops a record called "Contact" taking
`/contact` away from the page that needs it — the two are in different slug
namespaces, so the collision is not merely resolved, it is unrepresentable. A
record's slug is unique *per type* instead, because the content API needs a
stable machine-readable handle for it.

There are **no per-type routing rules**. Folio derives a path from the tree, so
an insight created under the "Insights" page already serves at
`/insights/whatever` with nothing to configure.

A **singleton**'s id is derived from its type name (`sng_settings`), which is
the entire uniqueness mechanism: there is no other id a second one could be
created under. It is created on first *access* — the admin's Data rail asking
for it — never by an editor, because it exists because the schema says so, and
deleting it would only mean it comes back empty. `DELETE` and `duplicate` both
refuse it.

Optional keys on a type:

- `titleField` — which root field is the display title, cached into
  `stories.title` on publish. Defaults to `title` when the root block has one,
  then to the root block's `summary` field. A `person` whose root has
  `fullName` and no `title` needs this, or the tree would cache nothing.
- `under` — the parent types a document of this type may live under. Constrains
  creation *and* drag targets, with a refusal notice rather than a silent
  no-op. Declaring it also means the type can never sit at the top level.
- `default` — the type a bare "New page" creates. Implicitly the first `page`
  type.

`reference` and `multilink` can both be narrowed by type:

```ts
person: reference({ types: ['person'] })       // only Person records are offered
href: multilink({ types: ['page'] })           // only Pages, and never a record
```

Enforced twice, the same discipline `richtext`'s `marks` follow: the admin's
picker only offers matching documents, *and* resolution re-checks, because
content also arrives from importers and over the API. A `reference` of the wrong
type resolves to `null` and the block renders its empty state; a `multilink`
pointing at an unrouted or wrong-type document resolves to
`{ broken: true, href: '#' }`, because "there is no URL for this" and "this URL
is gone" are the same problem for an editor.

Routes: `GET /folio/stories` is the page tree (page types only), `GET
/folio/documents?type=person` is the flat per-type list, and `GET
/folio/documents` returns every unrouted document — which is also what brings
each declared singleton into being. `POST /folio/stories` takes a `type`;
an undeclared one answers `501 unsupported`, because the request is
well-formed and the server simply has no such type. Changing a document's type
is refused: that is a schema migration, not a patch.

A row whose `type` is no longer declared in code is not an error. The tree
shows it with an "Unknown type" chip and the Data rail gives it its own
heading — deleting rows because the code changed is worse.

`createFolio` validates all of this at construction, before a request is
served: an unknown root block, a duplicate name, two defaults, a `titleField`
the root block lacks, an `under` chain that never reaches the top level, or both
`types` and `root` at once.

## Prose pages

Not every page is a stack of blocks. A news article, an FAQ entry, a privacy policy
is a heading and a body, and Folio already expresses that: a document's root is
just a block, and nothing requires it to have a `blocks()` slot. Put the body on
the root as a `richtext` field and the type is a prose page.

```ts
{ name: 'article', label: 'Article', kind: 'page', root: 'articleRoot', under: ['page'] }

export const articleRoot = defineBlock({
  name: 'articleRoot',
  label: 'Article',
  summary: 'title',
  fields: {
    title: text({ label: 'Title', required: true, translatable: true, indexed: true }),
    published: text({ label: 'Publish date', placeholder: '2026-03-14', indexed: true }),
    standfirst: textarea({ label: 'Standfirst', rows: 2, translatable: true }),
    body: richtext({ label: 'Body', headingLevels: [2, 3], translatable: true }),
    description: textarea({ label: 'Meta description', rows: 3, translatable: true }),
  },
  render: ({ title, standfirst, body }) => (
    <article>
      <h1>{title}</h1>
      {standfirst ? <p>{standfirst}</p> : null}
      {body}
    </article>
  ),
})
```

Routing, publishing, versions, draft mode, collections and cache tags all work
unchanged, because nothing about a document knows whether its root has children.
`insightPage` in the demo is the hybrid: prose fields on the root with a `blocks()`
tail for the occasional pull quote or image. An FAQ is the same pattern with
`references({ types: ['question'] })` on the root, or a `blocks(['faqItem'])` slot if
editors should reorder answers inline.

**The editor and a long body.** A routed type opens with the stage and the
inspector, and the inspector is a side panel: 340px to start, but drag its edge (or
double-click it to jump between the default and a wide column) up to about half the
window, and Folio remembers the width per document type. For a field-heavy type the
top bar's **Form view** button hides the page and gives the fields the main column at
a reading width, and that choice is remembered per type too, so a site sets Posts to
it once. On a page the block rail stays beside the form, so picking a block there
edits its fields in the column; the preview and its Desktop, Tablet and Phone switch
are what step aside. Draft mode is still how you read the page in its real layout.

**Search.** `richtext` cannot be `indexed`, so the body is not filterable through
`content_index` — `title` and `published` are, and that is what an archive page
sorts and filters by. Full-text search over bodies is FTS5's job and spec 30's
([`docs/specs/content-model/full-text-search.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/content-model/full-text-search.md)) — see "Search" below.

**Gating.** If this type carries a `gate` field, a denial nulls `body` itself —
the root-level `richtext` — in `data` and every `i18n` locale, exactly as it
drops a stack of children on a block-based page.

## Globals

A header, a footer, a bag of site-wide settings: content that is on every
page but is not itself a page. A global is a `singleton` document — nothing
new — plus a way for a host's shell to render one and a way to edit one when
it has no page of its own to be previewed in.

```ts
const folio = createFolio<Env>({
  types: [
    { name: 'page', label: 'Page', kind: 'page', root: 'page' },
    { name: 'header', label: 'Header', kind: 'singleton', root: 'headerRoot',
      previewPath: '' },   // the root story, so an edit previews in context
    { name: 'footer', label: 'Footer', kind: 'singleton', root: 'footerRoot' },
  ],
  // Loaded into every page's Resolution — a subset of the declared
  // singletons, explicit rather than "every one of them", so a singleton
  // read once at boot (folio.global) costs nothing on the hot path.
  globals: ['header', 'footer'],
})
```

`resolve()` folds each configured global's id into the same query
`reference` fields already run, so a site with globals costs no extra D1
read. The result rides on `Resolution.globals`, keyed by *type name* rather
than story id, next to (never merged into) `Resolution.docs`: a global is
resolved per layer chain and a document by id, and a header rendered inside a
referenced document still needs its own content.

The host places a global in its own shell — Folio never wraps a page in a
layout:

```tsx
<Shell>
  {folio.renderGlobal(resolution, 'header')}
  <div id="folio-root">{folio.render(doc, { resolution })}</div>
  {folio.renderGlobal(resolution, 'footer')}
</Shell>
```

`renderGlobal` returns the same `<div data-folio-global="header">` wrapper
in every mode — a published page, an ordinary page preview, or the
in-context editor below — so a client hydrating into it never meets a
markup mismatch. A global nothing has been published for renders nothing,
with no error. `folio.global(env, name)` is the plain server-side read: a
singleton's published document by name, whether or not it is a configured
global — for a "read once at boot" singleton that has no business in a
per-request resolution.

A singleton has no URL of its own to be previewed at, so its type declares
`previewPath` — a routed document's own path (`''` for the root story) — and
opening the singleton in the admin loads that page's own preview with
`&as=<name>` appended. The named global becomes the one editable document on
screen, hydrated into its own wrapper; the page around it stays static and
is not clickable. Every other configured global still renders read-only,
with the ordinary edit markers, so clicking a block inside one from an
ordinary page preview offers "Edit `<name>` →" instead of selecting it —
there is exactly one editable document at a time. A singleton with no
`previewPath` gets a bare preview instead: itself, alone, with a note that
no host page was configured.

A real page is often the wrong context for a header or footer: its hero dominates
the preview and the footer sits below a screen of content. Give the type
`previewRoot` instead, naming a block of yours with a `render`, and the admin
previews the global above a blank instance of that block, built per request and
never stored, at `/?_folio=preview&as=<name>`:

```ts
{ name: 'footer', label: 'Footer', kind: 'singleton', root: 'footerRoot',
  previewRoot: 'chromeFrame' },   // a short neutral block, not a page type's root
```

Everything else is the `previewPath` behaviour above: the edited global is the one
editable document and updates on every keystroke, every other configured global
renders as usual, and the frame is static context with no edit markers. The globals
are drawn above the frame in the order `globals` declares them, as on any preview in
Folio's own shell. The frame receives its own field defaults and the ordinary
`Resolution`; nothing on it names the global being edited, so write it as a neutral
stand-in for a page body. The singleton must be one of `globals` (only a configured
global answers `&as=`), and the block must exist and render, or construction throws.
`previewRoot` wins over `previewPath` when both are set, and the path in the URL is
never read. The bare `{base}/preview/global/:name` route is unchanged.

A global is a document like any other: it drafts, versions, undoes and
publishes the same way, through the same inspector. What it does not do is
string interpolation — `{{ settings.phone }}` inside a text field is out of
scope; a block that needs the phone number reads it off the settings global
directly.

## Localisation

One document per story holds **every language**. A translatable field's source
value lives in `Blok.data` exactly where it always did; a translation is an entry
in `Blok.i18n[code]`:

```ts
{ uid: 'hero1', type: 'hero', /* … */
  data: { heading: 'Hello', sub: 'World' },
  i18n: { fr: { heading: 'Bonjour' } } }
```

The reason for that shape rather than a story row per language: **a translation is
an ordinary `set` mutation with a locale on it.** So translations inherit
multiplayer, undo, versioning, the activity trail, atomic publish and
per-keystroke preview without one new mechanism. Two translators working in
different languages on the same page never conflict, because they are writing
different keys of the same blok.

The cost is stated plainly: a translator cannot restructure a page. Adding a block
adds it to every language. That is the same trade Storyblok's field-level
translation makes, and for the same reason.

**Translatable is opt-in per field.** `text({ translatable: true })`. Most
`select`, `boolean`, `number` and `asset` fields should not diverge per language,
and a default of "everything is translatable" turns every schema into a
translation surface nobody asked for. The cost of opt-in is annotating existing
blocks, so `GET /folio/audit` reports the text-ish fields that are *not* marked —
the omissions are findable rather than invisible. `blocks` cannot be translatable
and does not compile if you try.

The renderer **does not check the flag**: if a value is in `i18n`, it wins. That
asymmetry is deliberate — the same one richtext already has, where the editor
constrains input and the renderer sanitises output — and it means un-marking a
field cannot silently hide content somebody already translated. The audit reports
that case too.

### Reading a value

```ts
import { fieldValue, dataOf } from 'folio/core'

fieldValue(blok, 'heading', resolution.locale) // one field, in the active language
dataOf(blok, resolution.locale)                // the whole blok's data, layered
```

Everything Folio renders goes through `fieldValue`, and it implements one rule in
one place: the first **defined and non-null** candidate wins — the active locale,
then each fallback in the chain, then the source. Which means:

| in `i18n[fr]`     | `/fr/about` renders | reads as     |
| ----------------- | ------------------- | ------------ |
| absent            | the source value    | untranslated |
| `'Bonjour'`       | `Bonjour`           | translated   |
| `''`              | *empty*             | translated   |
| `null`            | the source value    | untranslated |

`''` versus absent is what makes "clear this heading in French" expressible.
`null` is how *un*-translating is expressible at all, since the mutation
vocabulary has no delete-key — so writing `{ locale: 'fr', value: null }` is the
undo of a translation.

A locale may declare a `fallback` to try before the source, and a chain is
followed to its end. A cycle is refused at construction, along with a default that
is not in `available`, a duplicate code, and a fallback that does not exist.

### The locale in a URL

**Paths are locale-independent.** `/about` and `/fr/about` are the same story, one
row, one path, one Durable Object. Translated slugs are out of scope: they make
`path` per-locale, which forks the unique index, the `derivePaths` walk, the tree
and every link resolution.

**The host owns the URL shape**, because only the host knows how it encoded it:

```ts
route: (path, locale) => `${locale && locale !== 'en' ? `/${locale}` : ''}/${path}`
```

A prefix, a subdomain, `?lang=` — Folio only ever needs the *inverse*, for its own
preview branch, and derives that by calling your `route` rather than by assuming a
convention. So reading the locale back out of a request is host code:

```ts
const { locale, path } = parseLocale(url.pathname)   // yours, one line
const doc = await folio.published(env, path, locale) // refuses an undeclared code
const resolution = await folio.resolve(env, doc, { locale })
```

`published()` hands back the same document whatever the locale — there is only one
— and the locale rides on the `Resolution`, which keeps "which language" in
exactly one place instead of two. What the argument *does* do is refuse a locale
this site never declared, so `/xx/about` answers your own 404 rather than serving
English under a URL that means nothing.

`folio.stories(env)` gives each routed row a `urls` and a `previewUrls` map, one
entry per declared locale, built from your own `route` — so a sitemap covering
every language needs no second call and no knowledge of the shape.

### In the editor

A language switcher sits in the top bar. On the source locale the editor is
exactly what it was; on any other, each field is in one of two states:

- **translatable** — the input is bound to that locale's own *raw* value, so an
  untranslated field is empty rather than pre-filled with the source (a
  pre-filled input would copy the English into the French the moment somebody
  typed one character). The source appears beside it in a read-only column, with
  richtext rendered formatted, because that is what a translator is translating
  from.
- **shared** — the input is disabled and labelled *shared across all languages*.
  Nothing writes a locale-scoped value from there.

Switching language **reloads the preview iframe** at that locale's own preview
URL. The per-keystroke rule (no network in the loop) applies to *editing*, not to
switching language: the host's own chrome, its `<html lang>` and possibly its
stylesheet all change, and no postMessage reaches those.

### Publishing

**Publishing publishes every language at once.** One document, one `published_doc`,
one atomic snapshot. So a half-translated page goes live with fallbacks — which is
what Storyblok does under field-level translation, and is usually what you want,
since launching one language first is how most sites ship. The admin warns before
publishing when a locale is incomplete and *names what is missing*; a complete page
publishes on one click, because a confirmation that always appears is a
confirmation nobody reads.

`stories.title_i18n` caches translated titles so a translator's content tree is
not in English. Best-effort by definition: it is written by publish, so a French
title that exists only in the draft reads in the source language until the page
goes live. A stale entry costs a wrong label in a tree, never wrong content on a
page.

### Notes and limits

- **Bytes, not bloks.** Eight languages of a long richtext field is eight times
  the payload against `MAX_DOC_BYTES` (8 MB) with the same block count. One `set`
  is still one field value, so `MAX_FRAME_BYTES` is unaffected.
- **Removing a locale from config** leaves its values inert — nothing reads that
  code — and the audit reports them. Nothing strips them automatically, because a
  locale is at least as often removed by mistake as on purpose.
- **Adding one** needs no migration and no write: every field reads as
  untranslated and falls back.
- **Changing the source locale** is not a config edit. `data` holds the source
  values, so it means a content migration that swaps `data` with `i18n[new]`.
- **`GET {base}/story/:id/translation?locale=fr`** answers `{ total, translated,
  missing }` for one story, for a caller that wants the number without opening the
  document.

## Stories, paths and page metadata

A story is keyed by an opaque, stable `id`, which is also its Durable Object
name — so renaming or moving a page never orphans its draft or mutation log.
`path` is derived from the ancestor chain and recomputed for the whole subtree
on rename or move. The root story has `path = ''` and serves `/`, so there is no
`home` special-case anywhere.

D1 holds only routing structure: `id`, `type`, `parent_id`, `slug`, `path`,
`ord`.

D1 also holds each row's `type`, and `path` is null for an unrouted document
(see "Document types" above).

**Page metadata lives in the document, not the database.** `title`,
`description`, `socialImage`, `noindex` are ordinary fields on the root block,
selectable in the tree as "Page settings" — or "Person settings", since the
label comes from the root block's own. That means editing them is the same
inspector as everything else, and they inherit multiplayer, undo, versioning and
atomic publish for free. Which fields exist is per type, so a record's root
carries none of the four; `titleField` says which one the tree caches.
`title` is denormalised into D1 purely so the tree can render without loading
every Durable Object; the document is the source of truth.

Sibling order is a fractional index, the same primitive used for blocks.

**Copying a database between environments.** D1 copies; Durable Object storage does
not, and the draft lives in the object. A story whose row exists but whose object
holds nothing is seeded the first time anything reads its draft: from its published
copy, else its newest version (migrated through the brand's migrations, as a
restore would), else a blank document. Unpublished edits that never left the source
object are not recoverable from D1. The object's log starts at the row's own
`draft_sync_id`/`published_sync_id`, so a row that arrived `changed` reads `changed`
until its next publish, even though its draft now equals its publish. Only a draft
read of an existing story seeds this way; creating a story still seeds it with the
caller's content.

A slug derived from a title is cut at 64 characters, which keeps a long headline
from becoming a long URL. A slug somebody supplies, in the Address panel or as
`slug` on a create or rename through `{base}/api/v1`, keeps its full length up
to 200 (`MAX_SLUG`, exported from `folio/core` beside `slugify`), and one over
200 is a `400 bad_request`, never a silent cut. The check runs after the `-2`,
`-3` suffix that resolves a collision with a sibling, so a 200-character slug
that collides is refused too. `slugify(input, max = 64)` takes the cap as an
optional second argument.

Slug and parent are edited in the **Address** panel that appears at the top of
the inspector when "Page settings" is selected. Pages can also be reparented and
reordered by dragging in the Content tree, subject to `under`. Switching pages is
client-side, so the rail keeps its tab and there is no reload. An unrouted
document has no Address panel and no URL of its own: a record with no
`previewPath` has no preview iframe either, and one with a `previewPath` is
previewed through that page (see "The Data section"). Records and singletons live in the **Data** rail instead.

## How editing works

An edit is never a form save. It is a mutation against a normalized document:

```
{ root: 'u0', bloks: { u0: { type: 'page', … }, u1: { type: 'hero', parent: 'u0', slot: 'body', order: 'a1', data: {…} } } }
```

```
keystroke
  → apply locally (store + preview iframe, same reducer, no network)
  → send to the story's Durable Object over WebSocket
      → append to mutation log, update draft
      → broadcast delta to every other editor
      → echo to sender as the acknowledgement
```

Consequences that fall out of the model rather than being built:

- **Preview updates per keystroke.** The iframe holds the same document and the
  same reducer; the admin posts mutations to it. Zero network in the loop.
- **Undo/redo** is `invertAll()` against pre-apply state, replayed as a new
  transaction. Typing on one field coalesces into a single undo entry.
- **Multiplayer** is the same broadcast, including per-field presence rings.
  Seeing people in *other* documents needs a second channel — see "Live
  collaboration".
- **Reconnect** sends a `lastSyncId` watermark and gets only the deltas it
  missed, falling back to a full bootstrap past 200.
- **Reordering never conflicts.** Position is a fractional index, so a move
  writes one field instead of renumbering an array.

Published pages read a snapshot from D1 and **ship no JavaScript at all** —
hydration is a preview-mode concern.

Blocks get their `data-folio-uid` marker injected by the renderer via
`cloneElement`, so unlike Storyblok's `{...storyblokEditable(blok)}` a block
author cannot forget to make one editable.

## Live collaboration

Multiplayer inside one document has always worked: edits broadcast per keystroke,
presence shows who is where, reconnection replays what you missed. The **space
channel** is everything one step out — who is in the *site* rather than in this
document, and the fact that somebody else just renamed, created, deleted or
published something.

It is a second Durable Object, `SpaceDO`, with one instance for the whole site.
It **holds no storage at all**: everything it knows lives in socket attachments,
so it cannot lose anything that matters, it hibernates the moment nobody is
typing, and a full eviction rebuilds a peer list that is still correct. The
alternative — polling a D1 table of heartbeats — is a write per editor every few
seconds and is always slightly wrong.

```
"durable_objects": { "bindings": [ …, { "name": "SPACE", "class_name": "SpaceDO" } ]},
"migrations": [ …, { "tag": "v2", "new_sqlite_classes": ["SpaceDO"] } ]
```

```tsx
export { SpaceDO, StoryDO } from 'folio/server'
bindings: (env) => ({ db: env.DB, story: env.STORY, space: env.SPACE }),
```

**The binding is optional, and that is deliberate.** Leave it out and everything
here degrades to the behaviour before it — per-story presence, a tree you refresh
yourself — rather than failing. The admin learns from its own bootstrap whether
the channel exists and never opens the socket at all, so there is no retry loop
and nothing in the console. A library that hard-required a new binding would
break every existing host on upgrade.

What it buys, on every open editor:

- **Who is in the site.** Avatars in the top bar, one per person rather than per
  tab, saying which document each of them has open — or that they are elsewhere in
  the CMS, which is a real answer and not a missing one.

  Three things over presence are **deferred past 1.0** (owner, 2026-09-07) and are
  named here rather than described as working: a dot on that page's row in the
  tree; follow-mode on clicking an avatar, which would be a client feature over
  presence with nothing new on the wire; and the language each person is editing
  in, which the wire carries and no client fills — the active locale is editor
  state rather than a URL parameter (`localisation.md` decision 6), so the shell
  that draws the avatar row cannot see it.

  Continuous following was already not built, and for its own reasons: it needs an
  exit affordance, a "they left" state and scroll sync the preview bridge has no
  way to carry.
- **A rename fixes your links.** Somebody else moving a page reaches your tree,
  and the resolution rebuilt from it reaches your preview as a `resolve` frame —
  so every link to that page in the page you are looking at updates live, with no
  iframe reload and without your document being fetched or touched. This is the
  payoff the link design was built for: links store ids, so the document is
  byte-unchanged.
- **A publish or a delete is explained.** You are told who published the page you
  have open, and told that Ben deleted it rather than discovering it through a
  terminal socket close with no explanation.

**Presence is advisory and nothing is ever locked.** A field somebody else has
focused shows their colour and name, and you may both type. Every lock needs a
release, and a lock released by timeout — locked out of your own page for thirty
seconds — is a worse failure than an overwrite you were warned about. So the
warning is the feature: when a change from somebody else lands on the field you
have focused, you are told whose it was. The locale is named whenever it differs
from yours, because two people in one field in two languages are writing
different keys and are not in conflict at all.

Richtext gets one extra rule, and it is the highest-value line in this section for
anyone who has actually tried two people in one prose field. Pushing an incoming
value into the editor calls `setContent`, which resets the caret — so an external
change is **deferred while that field has focus** and applied on blur, with a note
saying your copy is behind. This is not a merge and does not pretend to be one:
last write still wins, and collaborative richtext (a CRDT) stays out of scope for
the reason "Not built yet" gives. What it fixes is that last-write-wins was
*unusable* with two people in one prose field, rather than merely lossy.

**What the channel deliberately does not carry.** No content. A delta stays on its
story's own socket, where the watermark and the catchup logic live: putting
content here would mean a second ordering to reconcile, which is the one thing the
sync design is careful about. Everything on this channel is advisory, unordered
and never authoritative — the authoritative answer is always one
`GET /folio/stories` away — so there is no watermark, no catchup and no sequence
number anywhere in it. See `docs/sync-design.md`.

A **token** cannot open this socket (close code 4004), for the same reason it
cannot open the sync socket: a token is a script, and presence is a person with a
cursor. A `viewer` can, because seeing who else is here is not an editing
capability.

## Links

A `multilink` field points at one of four things: another story, an external URL,
an email address, or an anchor on the current page.

A story link stores `{ kind: 'story', id }` and nothing else. It never stores a
path, because paths are derived from the ancestor chain and recomputed for the
whole subtree on rename or move — a link that captured a path would rot silently
the first time someone reorganised the tree. Storyblok stores `cached_url` and
has exactly that problem.

So a link is resolved at render time, and a block author receives it already
resolved:

```tsx
fields: { href: multilink({ label: 'Link' }) },
render: ({ href }) => <a href={href?.href ?? '#'} target={href?.target} rel={href?.rel} />
```

`rel="noopener noreferrer"` is filled in whenever `target` is `_blank`, so a
block cannot forget it. A link whose story has since been deleted arrives with
`broken: true` rather than vanishing, so the mistake is visible.

Resolution comes from a **`Resolution`**: a plain map of story id to current URL,
passed to the renderer alongside the document. It exists because the preview
re-renders in the browser on every keystroke with no network in the loop, so
resolution can never be a per-render fetch. Both sides build it from data they
already hold — D1 on the server, and in the admin the story tree it has already
loaded, so links cost no extra requests. It is rebuilt only when structure
changes, which is exactly when a URL can have moved.

## Assets

`asset` and `multiasset` upload into an R2 bucket through the Worker, and record
a row in a media library table so a file can be reused rather than re-uploaded.

Uploads are proxied rather than presigned. `env.MEDIA.put(key, body)` needs no
credentials and no S3-compatible endpoint, so it works against `wrangler dev`'s
local R2 with nothing configured. Presigning is a later optimisation that would
not change a single stored value.

**What may be stored is decided by the bytes, not the upload header.** Five
raster types (png, jpeg, gif, webp, avif) plus SVG; everything else is kept but
stored as `application/octet-stream` and served as an attachment, so a media
library can hold a PDF without that PDF ever becoming a page on your origin.

**HEIC, the iPhone's photo format, is stored as `image/heic` and converted on the
way out.** Only Safari displays one, so previews and every `srcFor()` variant are
converted by the Images binding, the plain `/folio/asset/:key` (`src`) answers a
full-size JPEG, and `?original=1` downloads the file as uploaded. With no `images` binding there
is nothing to convert it, and it stays broken outside Safari. A HEIC uploaded
before 1.9.3 was stored as `application/octet-stream`; upload it again.

SVG is the one type with no magic bytes, so it is recognised by its *root
element* — the prologue is walked past a BOM, an XML declaration, a DOCTYPE and
any number of comments, and what follows must be `<svg`. An HTML document
carrying an inline `<svg>` therefore does not match, which is the whole point:
that file would otherwise be stored under an image content type and served back
on the site's own origin.

It renders inline, and what makes that safe is that `/folio/asset/:key` sends
`Content-Security-Policy: default-src 'none'; sandbox` and
`X-Content-Type-Options: nosniff` on **every** response, whatever the branch. A
sandbox without `allow-scripts` forbids script, forms and origin-privileged
execution outright, which is how GitHub and GitLab serve user-uploaded SVG. SVG
also never reaches the Images binding: a resize on a vector is meaningless, and
that binding has no business parsing untrusted XML.

**Alt text and the focal point are stored per usage, not per file.** The library
row holds a default that is copied in when you pick something, and after that the
two are independent — the same photograph is a portrait in one place and a
background texture in another, and it needs different alt text in each.

The focal point is normalised 0..1 from the top-left, so it survives any resize.
A block gets it two ways:

```tsx
render: ({ file }) => (
  <img
    src={file.srcFor({ width: 1440, fit: 'cover' })}
    width={file.width}                          // known, so the page reserves space
    height={file.height}
    alt={file.alt}
    style={{ objectPosition: file.objectPosition }}
  />
)
```

Dimensions are read out of the file header on upload (PNG, JPEG, GIF, WebP, AVIF, HEIC), so
they are recorded whether or not an Images binding is configured.

### Resizing

`srcFor()` builds a URL against Folio's own `/folio/asset/:key` route, which does
the transform with the **`IMAGES` binding**. That route is the only place that
knows how resizing is done, so a stored value never names a resizing service and
a document written against a `workers.dev` preview renders identically on a zone.

`/cdn-cgi/image/` was the other candidate and is zone-gated, but note that the
`fetch(url, { cf: { image } })` form is *not*: it works on `workers.dev` and is
mocked by `wrangler dev`. It was passed over only because it requires the Worker
to fetch its own asset URL, which needs a `Via: image-resizing` loop guard, while
the binding takes the R2 stream directly.

With no `images` binding, assets serve at their original size. A transform that
fails, or that returns an empty body, also falls back to the original — a broken
image is a worse outcome than an unoptimised one.

### Folders, tags and bulk edits

The library is a flat grid of everything, newest first, narrowed by a **folder**
tree in the sidebar, by **tag** chips, by type and by a search box. Folders nest
without limit; tags are free-form, created by editors, and several of them
compose as AND. Filtering by a folder includes its descendants.

**Filing a file never moves an object.** A folder is a nullable column on the
library row and nothing else — not a key prefix, not a path, not a URL. This is
the load-bearing decision of the whole feature, because `/folio/asset/:key` is
a stable URL and **it is baked into every published page's HTML**: an asset's key
is minted once at upload, and moving the object would mean rewriting every
document and every draft that names the old one, purging every page that
rendered it, and widening the one regex that keeps the public read narrow. So
moving four hundred photographs into `Clients › Acme › 2026` writes four hundred
integers and touches R2 not at all, and nothing anybody has published changes by
a byte.

Renaming or moving a *folder* rewrites its subtree's paths in one statement and
leaves every asset's `folder_id` alone. Deleting one is deliberately not
destructive: its children re-parent to its own parent and its files land back in
*Unfiled*. Deleting a tag drops the taggings and no file. Filing has to be cheap
to undo, or nobody files.

Everything on the screen can be done to a selection — tag, untag, move, delete —
including a *select all* that never materialises a list of ids: it captures the
filter and the count you were shown, and the server refuses if the count has
moved. A bulk delete's confirmation says how many of the selected files are used
on published pages before it acts, and then it proceeds anyway if you say so: a
broken image is visible and fixable, and a delete that refuses leaves an editor
unable to remove a file at all.

### Who may download a file

On a deployment whose `gate` has `allowsAsset` (see "Visitor access", "Gating files"), a file
and a folder carry an **access value**, in the gate field's own vocabulary: the options of
a `select` gate, any text for a text gate, a number or a boolean for those kinds. The
library draws the control only on such a deployment; elsewhere nothing about it exists
and the routes answer `unsupported` to a body naming `access`.

- **A file's value is its own, or it inherits.** *Inherit* (stored as `null`) means "take
  my folder's value", and a file with no value anywhere is public. The detail panel shows
  which it is. The value Folio checks when the file is requested is the **effective**
  value, kept on the file and on the folder and always recomputed from the own values, so
  the asset route reads one column and never walks a tree.
- **A folder's value reaches everything in it**, the folders beneath it and the files
  filed directly in any of them, until something nearer says otherwise. Gating a folder
  gates its contents in one statement.
- **Moving changes the value; deleting a folder does not.** A file moved out of
  *Member downloads* into *Press* takes Press's value, which may be public, and the move
  confirmation says how many files change from gated to public (and the reverse) before
  you commit. Deleting a folder is tidying, not a decision about access, so before its
  children re-parent every file filed directly in it, and every child folder, that
  inherited takes its inherited value as its own. Every effective value is unchanged by
  the delete and no file opens. Re-creating the folder later leaves those files with an
  explicit value rather than *Inherit*, which an editor can reset.
- **An upload made while a folder is open is filed in it**, and takes its value in the
  same insert, so the file is gated from its first byte served. Without that, a file
  uploaded "into" *Member downloads* and linked from a gated page would be public until
  somebody filed it. The inspector's upload has no folder in view and stays unfiled, so
  a script, or an editor uploading from a field, sets the value explicitly.
- **A selection can be gated in one action**: *Set access* in the bulk bar, over a
  selection or a select-all, with no *Inherit* choice (inheriting is a decision made one
  file or one folder at a time). The list filters to gated files with `?gated=1`.

The same value is set through the APIs: `access` on `PATCH {base}/api/assets/:id`
and on a folder, `?access=` (and, on the admin route, `?folderId=`) on an upload,
`access` on the Content API's `PATCH /api/v1/assets/:id` and `?access=` on its upload,
and `access` on the MCP tools `upload_asset`, `create_upload` and `update_asset`. Absent leaves it alone,
`null` inherits (a file or a folder, not an upload), and a value the gate field does not
accept is refused before any byte is read.

**Metadata stays public.** A gated file's filename, alt text, description, dimensions and
tags are answered by every list, by `folio.query` and by `collection` exactly as before;
only the bytes behind `{base}/asset/:key` are gated. Rows gain `access` and
`effectiveAccess` on a deployment that gates files.

**Gating a file that was public queues a purge**, because its copies are already at the
edge. A write that changes access answers `purge: { pending }`, and the library shows
"N files may still be served from the edge cache; Folio is retrying" while any are owed.
An administrator also has *Clear cached files*, which flushes every cached file
(`POST {base}/api/assets/purge-all`). How the purge works, and what makes it
trustworthy, is under "Caching".

### Machine-written alt text

Folio can fill in alt text, a description and tags for uploaded images by calling
a model. **It holds no API key, chooses no provider and makes no request of its
own** — you supply one function, and Folio decides only when to call it and what
it is allowed to store:

```ts
import { anthropicDescriber, createFolio } from 'folio/server'

export default createFolio<Env>({
  // …
  describe: {
    fn: anthropicDescriber({ apiKey: env.ANTHROPIC_API_KEY }),
    onUpload: true, // the default: describe a new upload in the background
    concurrency: 4, // in-flight model calls per batch; 1–8
  },
})
```

`fn` is the whole seam. It is handed a lazy `inline()` that answers the image as
`{ media, bytes }`, the asset's `url` as a fact about it, and every tag that
exists; it answers `{ alt?, description?, tags? }`. Write your own with any provider; `anthropicDescriber` is
a convenience over that seam and not a second one, so deleting it costs you
twenty lines and no capability. It takes `model` and `prompt` if you want either.

**Its tests stub `fetch`, but the request has been checked against the real
endpoint once.** No test here spends money — a suite that did would be a suite
nobody runs — so every automated test of the adapter stubs the wire. Separately,
on 2026-09-06, two calls were made by hand against the Messages API with a
throwaway key: the request `anthropicDescriber` builds was accepted with the
default model, the inline-base64 image path worked, and the answer parsed. The
vocabulary constraint held in both directions — offered a fitting tag it chose
that one and nothing else, and offered only unfitting ones it answered an empty
list rather than inventing a near-synonym.

What that does **not** cover: rate limits, or behaviour at any scale beyond one
image. Still start on one asset from the detail panel rather than on forty
thousand.

Three things to know before you turn it on:

- **It needs `media` (R2), and it wants `images`.** With the Images binding the
  model is sent a 512px WebP, which is an order of magnitude fewer tokens than a
  20MB original; without it the original goes, and it works and costs more. The
  admin's run panel says which of the two you are paying for.

  **An image the binding itself refuses fails, rather than falling back to the
  original** — which is the opposite of what Resizing above does, deliberately.
  The binding's `.input()` takes 20MB and a provider's inline ceiling is a
  quarter of that, so a file too large to resize is several times too large to
  send: standing the original in only replaces *this file could not be resized*
  with a complaint about size from the provider. The row records the resize
  error, and an explicit run over failed assets is what retries it once the file
  is replaced with a smaller one. Note the asset route still serves such a file
  at full size, so a page that renders it is unaffected; `/cdn-cgi/image/` is a
  separate path with a higher input limit and resizes it fine.
- **Folio uploads the bytes; the provider never fetches your site.**
  `anthropicDescriber` used to hand over the URL and let the model API fetch it,
  and that breaks on Cloudflare by default: AI-crawler blocking is user-agent
  based, `Claude-User` is on the list, and the result is a paid call refused by
  your own WAF and reported as `400 Unable to download the file`. So
  `input.inline()` reads the image and the adapter sends it, which also makes
  `wrangler dev` and a preview behind Access work unchanged. **If you write your
  own `fn`, call `inline()` — do not hand `input.url` to a provider, and do not
  fetch it yourself either**: a Worker fetching its own asset route needs an
  `image-resizing` loop guard (see Resizing above), and when that self-fetch
  fails the only thing left to send is the full-size original, which is silent
  on every asset small enough to get away with it. `inline()` transforms from the
  R2 stream instead, and an image over the API's 5MB ceiling is refused with a
  message saying so rather than spending the call.
- **The model may only choose tags that already exist.** Anything it invents is
  dropped and counted, so a prompt that keeps proposing `product-shot` shows up
  as a number rather than as a taxonomy full of near-synonyms.

**A human edit is never clobbered, and a run cannot touch a published page.**
Machine text is written to its own columns, `alt` and `description` stay the
editor's, and readers take the human one when it is non-empty. Since the library
row is only ever a *default* — copied into a field value when somebody picks the
file, independent from then on — describing three thousand images changes not one
byte of any published document, any draft or any rendered page. Nothing is
purged and nothing is republished.

Uploads are described in the background, so nothing about an upload gets slower
or newly able to fail. Everything else is a run you start: one asset from its
detail panel, or a batch from the grid, reported batch by batch with a *Stop*
that costs nothing because there is no job record to reconcile. That run is the
one route in Folio that spends your money against somebody else's API, so it is
**admin-only** while every other library action is editor-level.

*Not described* is a filter on the grid, so the backlog is somewhere you can
look rather than only a checkbox on a run. A failure is recorded rather than
retried: the reason goes in a column, the asset is stamped as attempted, and it
therefore **leaves** that backlog — which is what stops one permanently failing
file being paid for on every pass forever. The cost is that there is no *failed*
filter to run over yet, so re-describing one today is its detail panel's
*Describe* button, or a bulk run over a hand-ticked selection.

With no `describe` in config none of this exists: no column is written, no
control is drawn, and the routes answer `unsupported`.

## Richtext

`richtext` stores a TipTap (ProseMirror) document as the field's JSON value, and
**the renderer never imports TipTap**. The editor is an admin-bundle concern; a
published page walks the JSON on the server and still ships no JavaScript. That
separation is easy to undo by accident, which is why the build is checked for it.

A whole tree is one field value, so two people editing the same richtext field is
last-write-wins — exactly what a `text` field already does. Storyblok behaves the
same way. Decomposing prose into the blok graph would give finer-grained merging
but means translating ProseMirror transactions into mutations, which is
`y-prosemirror` rewritten from scratch. The cost worth knowing: a `set` carries
the whole tree, so a ~1000-word article logs about 12 kB per keystroke.

Like a `blocks` field, richtext **arrives already rendered**, so there is no way
to reach the page without going through sanitising and link resolution:

```tsx
fields: { body: richtext({ headingLevels: [2, 3] }) },
render: ({ body }) => <div className="prose">{body}</div>
```

Richtext you hold *outside* a block (a reference's `data.body`, a `references()`
entry's `data`, a collection item) is a stored value, not rendered HTML. Render it
with `RenderRichtext` from `folio/render`, the component a block's own `richtext`
field goes through:

```tsx
import { RenderRichtext } from 'folio/render'

<RenderRichtext value={author.data.bio} field={authorBlock.fields.bio} resolution={resolution} />
```

`value` is the stored value (a richtext document, or a legacy plain string).
`field` is the richtext field it belongs to, and its `marks`, `nodes` and
`headingLevels` limits are applied; omit it and only the unconditional
unsafe-`href` stripping applies, so pass it when the limits matter. `resolution`
turns internal link marks (`attrs.link`, which carry no `href`) into hrefs; a link
whose target is not in the resolution renders as `<a href="#" data-broken="true">`.
`resolve()` loads the link targets found in referenced documents and globals, so a
reference's own links resolve.

### Constraining a field

`marks` and `nodes` narrow what a field permits, and both the editor and the
renderer enforce it:

```tsx
quote: richtext({ marks: ['bold', 'italic', 'link'], nodes: ['paragraph'] })
```

The toolbar shrinks to match. More usefully, the editor's ProseMirror schema is
built from the same list, and ProseMirror will not hold a node its schema does not
define — so **pasting formatted HTML is cleaned up on the way in** rather than
afterwards. The renderer sanitises again, because content can also arrive from an
importer or straight over the API, and a caption that renders an `<h1>` because
something bypassed the editor is exactly the sort of quiet breakage worth
preventing.

Dropping a node unwraps it rather than deleting it, so the words survive: a pasted
heading becomes a paragraph instead of a hole.

Links inside prose store a `LinkValue`, the same shape a `multilink` field uses,
so an internal link in the middle of a sentence survives the page it points at
being renamed. TipTap's own Link extension stores a bare `href`, which is the
failure this whole design avoids — so Folio replaces it.

A plain string is accepted as a value and split into paragraphs on blank lines,
which keeps content written against the old `textarea` placeholder rendering.

## References

`reference` points at another story and resolves its content at render time.

```tsx
fields: { source: reference({ label: 'Page to embed' }) },
render: ({ source }) =>
  source ? <div>{source.content}</div> : null   // or read source.data yourself
```

Storyblok needs `resolve_relations: 'Form Selection.form'` passed at the fetch
call, which is a thing you can forget. Folio derives the id set from the schema,
so a page with no references costs no extra reads and one with references needs no
per-call configuration.

**Preview resolves drafts; a live page resolves published content.** An editor
previewing a page that embeds a form sees the form as they just edited it, while
the public page never shows another story's unpublished work. A target with
nothing published resolves to nothing, and the block renders its own empty state.

Resolution is two hops deep: the page's own references, and the documents
those reference, so a referenced record's own `reference` and `references`
fields resolve inside its `content` and a record that shows related records
needs no second fetch from the host. Nothing past the second hop is loaded, so
a field naming a third hop resolves to nothing (`resolveReference` returns
null, `references` drops it). `resolution.docs` therefore holds second-hop
documents too, not only what the page itself points at.

`content` nests **exactly one level**. A reference met inside a `content`
render still resolves as data (`id`, `title`, `data`, `url`) but carries
`content: null`, and so does a document already being rendered above it, which
is what stops a story that references itself, or two that reference each other,
from rendering until the stack runs out. A block that wants a nested record's
own card draws it from `data`. Second-hop loading has three bounds of its own:
the page itself is never loaded as one of its own references, at most 50
second-hop documents are loaded per resolve (ids past the cap resolve to
nothing, though their story rows still load), and a second-hop document that is
a gated page is dropped, because `resolve()` has no visitor to ask. A *first*-hop
reference to a gated page is the documented gap in
[`docs/specs/platform/visitor-access.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/platform/visitor-access.md).

In the admin, the editor's preview is given the **server's** resolution
(`GET {base}/api/story/:id/resolution`, which runs the same `resolve()` a preview
page does over the draft). It is fetched when the *set* of linked and referenced
ids, forms, collection queries, locale or path changes, after a 300ms settle,
never per keystroke, because the preview re-renders on every keystroke with no
network in the loop. Until it arrives the preview keeps the resolution it booted
with, so a structure change no longer flashes the page. A newly picked link or
reference resolves after one round trip; field edits on the open document reach
the preview at once through the mutation stream.

## Data documents

Some content is not a page and is not a block: a person, an office, a product
specification, a partner logo with a link and an alt text. It has fields, it is
edited by editors, it is referenced from many places, and it has **no layout of its
own**.

A `kind: 'record'` type (see *Document types* above) makes such a thing storable —
no route, out of the page tree. Two things make it usable.

### `render` is optional, and `defineRecord` says so

```tsx
export const officeRecord = defineRecord({
  name: 'officeRecord',
  label: 'Office',
  summary: 'city',
  fields: {
    city:    text({ required: true, indexed: true }),
    address: text(),
    phone:   text({ indexed: true }),
  },
  // No `render`. There is no layout for an office; every page shows one
  // differently.
})
```

`defineRecord` is `defineBlock` with a name that says what the definition is for —
`render` is optional on every `BlockDef` now, so there is no second definition kind
and no fork in the schema pipeline. A record root still flows through
`toSchemaIndex`, `blankBlok`, the manifest and the inspector unchanged.

A block with no renderer draws **nothing at all** on a published page and a neutral
`folio-unrendered` placeholder in the editor, naming the type. That is the same
posture as an unknown block type, and the same reason: an editor must be able to
see that something is there and not renderable, and a published page must never
show scaffolding.

A record **may** still have a renderer, and then it is what `reference.content`
renders. A "Person card" is genuinely useful — a block referencing a person drops
`{person.content}` and gets a consistent card wherever a person appears. A record
without one gives `content: null`, and blocks read `data`:

```tsx
render: ({ office }) =>
  office ? (
    <section>
      {office.content ?? <h3>{String(office.data.city)}</h3>}
    </section>
  ) : null
```

`content` is **literally null**, not an element that renders nothing, so that `??`
means what it looks like it means.

`data` holds raw stored values, so an asset field on a referenced document
(`office.data.photo`) is not yet a URL. `render` takes the page's `Resolution` as
a second argument for exactly this, and `resolveAsset` turns the value into a
`src`:

```tsx
import { resolveAsset } from 'folio/core'

render: ({ office }, resolution) => {
  const photo = office && resolveAsset(office.data.photo, resolution)
  return photo ? <img src={photo.src} alt={photo.alt} /> : null
}
```

It is an argument and not a prop so it stays out of the type you read your fields
from; a one-argument `render` is unaffected.

### `references()` — a hand-picked, ordered list

```tsx
fields: { team: references({ types: ['person'], min: 1, max: 6 }) },
render: ({ team }) => <ul>{team.map((p) => <li key={p.id}>{p.content}</li>)}</ul>
```

Stored as an array of story ids in the editor's chosen order. Resolves to
`ResolvedReference[]` — the same shape `reference` hands back, one per entry — so a
block author who can render a reference can render a list of them.

**An unresolvable entry is dropped, not left as a hole.** A person since deleted
should not render an empty card, and `team.map(…)` should need no per-item guard.
The editor's input shows that entry as "missing (deleted)" with a remove action, so
the list does not silently get shorter with nobody able to say why. Renderer hides
the damage; editor surfaces it — the same split `multilink`'s `broken` flag makes.

`types` narrows the picker and is re-checked at resolution, exactly like
`reference`'s. `max` is enforced by the input; `min` only warns, because `required`
is declared-and-ignored across the whole field system and this field should not
invent its own enforcement ahead of the rest. A reorder is one `set` of the whole
array, so it is one undo step.

Why not a collection with a manual filter: **order**. A query cannot express "these
three, in this order", and `ord` on the records themselves is one global order, not
a per-usage one — a leadership section and an "authors in this issue" section want
different orders over the same people.

### The Data section

The admin's left rail gains a Data tab listing every non-page type with a count.
Selecting one opens a **table**: the type's title, its root block's `indexed`
fields, its draft state and when it was last touched. Sortable, searchable and
paged by the server (`GET {base}/api/documents`). The search box's term is cut to
fit D1's 50-byte `LIKE` pattern (wildcards, escapes and UTF-8 bytes all count), so
a long term matches on its prefix rather than erroring, and `%`, `_` and `\` in
it match themselves.

It lists **documents, not published content**, so a person nobody has published yet
is in it with a `draft` badge. The *columns* are draft-or-published: published
values come from `content_index`, written at publish, and a person who may read
drafts sees the draft's value instead where a story has one, in italics where it
differs from the published copy. The draft's values are a JSON mirror of the root
block's scalars in `stories.draft_data` (migration `0015`), written by the story's
Durable Object two seconds after an edit and when it is created with content, and
backfilled once with `POST {base}/api/reindex?drafts=1`. Anyone who may not read
drafts, a `content:read` token included, sees published values only, and a field
the draft has cleared is blank rather than borrowed from the published copy.

Every column header sorts. Title and last edited sort on the story; an indexed
column sorts by the value its cells show, numbers numerically, dates by instant,
booleans false first, text without regard to case, rows with no value last in either
direction, and ties by id. That sort pages by offset over an unindexed expression,
which is fine into the low thousands of documents per type; the other two keep a
keyset.

Selecting a record opens the editor in one of three ways, decided by its type.

**With `previewRoot`**, the editor shows a block of yours beside the form, with no page
behind it. Name any block that has a `render` (a slim layout block that exists only to
frame previews is the usual choice):

```ts
{ name: 'person', label: 'Person', kind: 'record', root: 'personRecord', previewRoot: 'personFrame' }
```

Folio builds a blank instance of that block per request (each field at its `default`,
every `blocks` slot empty, and not its `default` preset, which is an editor's starting
content) and draws it with `resolution.record` set to the record's id, the record's
**draft** at `resolution.docs[id]`, and every configured global above it. The block is
never stored, so there is no page to hide from the new-document menu, to keep out of
the content list, to guard against publishing, or to recreate on every deployment.
Edits update the frame on every keystroke with no round trip. The block reads the
record exactly as the `previewPath` page below does:

```tsx
import { defineBlock, resolveReference, text } from 'folio/core'

export const personFrame = defineBlock({
  name: 'personFrame',
  label: 'Person preview',
  fields: { heading: text({ default: 'Team' }) },
  render: ({ heading }, resolution) => {
    const person = resolveReference(resolution.record, resolution, ['person'])
    return (
      <main>
        <h1>{heading}</h1>
        {person ? <PersonCard name={String(person.data.fullName)} /> : null}
      </main>
    )
  },
})
```

The block must be one of the **record's brand's** blocks and must have a `render`; a
`defineRecord` block draws nothing, so naming one throws at construction, as does
`previewRoot` on a `page`. (A singleton may declare one too since v1.8.1; see Globals.) Two record types may share one frame. The
frame has no data of its own (a `{ block, data }` form was rejected: it would be a
second content store, in code, that an editor cannot change), so a host that wants an
editable heading or promo strip around the record uses `previewPath` below. When a type
declares both, `previewRoot` wins and the path is never read, which is the ordinary
state while a host migrates.

The preview loads `/?_folio=preview&record=<id>` at the site root, so that request has
to reach `folio.handle()` before your own routes, as it does in the documented
integration; the path itself is ignored. It renders in the source locale. Every refusal
below applies, and `_folio_id` is refused too, since it would name a page to draw and
there is none.

**With `previewPath`**, the editor shows a host page of yours beside the form. The
page is rendered with `resolution.record` set to the record's id and the record's
**draft** at `resolution.docs[id]`, and edits to the record update it on every
keystroke with no round trip. The page's own content (its links, collections,
globals and forms) is untouched by any edit, and the record's own links,
references and forms resolve too. A block on that page draws the record:

```tsx
import { defineBlock, resolveReference, text } from 'folio/core'

export const authorPage = defineBlock({
  name: 'authorPage',
  label: 'Author page',
  fields: { heading: text() },
  render: ({ heading }, resolution) => {
    // Set only by the editor's record preview. On a live page it is undefined,
    // so the block renders as usual from its own data path.
    const author = resolveReference(resolution.record, resolution, ['author'])
    return (
      <main>
        <h1>{heading}</h1>
        {author ? <AuthorCard name={String(author.data.name)} /> : null}
      </main>
    )
  },
})
```

`resolveReference` answers `{ id, title, url, data, doc }` for the record's draft.
The page renders without edit markers, so clicking it selects nothing: the form is
the editing surface. If no story lives at `previewPath`, the record falls back to
form mode. The preview is **editor-only**: there is no share link for a record,
and `?_folio=preview&record=<id>` is handed back to the host for a `draft` render,
beside `as=`, for an id that is not a `record` of the site's brand, and for a
record outside the site's chain. On a deployment with `sites` the host page must
be on the site being previewed and the record in that site's chain. There is no
per-record path: giving a record a URL of its own makes it a page and brings back
the tree this type kind exists to leave.

**With neither**, the record opens in **form mode**: full width, no preview
iframe and no viewport switcher. There is no page to draw it on, and
previewing it inside whichever page references it is ambiguous the moment two pages
reference it differently. A singleton is previewed through its own `previewPath`
or `previewRoot` with `&as=` (Globals, above), and its own block renders it, so it
never sets `resolution.record`.
A record that has a preview pane gets the same form with the **Form view** button
(top bar, beside the preview widths), which is remembered per record type; a record with no
preview is already a form, so the button is not drawn.
Publish, History, undo, presence and multiplayer are unchanged either way; none of
them ever depended on there being a preview. A record whose root has a `blocks` field still
shows the block tree, so "a person with a list of accreditations" works exactly
like a page's body.

**"View live" and "Open preview" for a record.** A record has no Folio path, so it has no
`url`, and unlike a page's, the editor shows no "View live" for it unless the host asks.
Two items in the top bar's **Preview ▾** menu fill the gap, in form mode and with a preview pane alike:

- **View live** appears when the `createFolio` config has a `liveUrls` entry for its type, a function of the
  record's **published** fields that answers a same-site path, or null for none:

  ```ts
  createFolio({
    // ...
    liveUrls: {
      post: ({ slug, date }) => `/posts/${String(date).slice(0, 4)}/${slug}`,
    },
  })
  ```

  It runs on the server (`GET {base}/api/story/:id/live-url`), because a function is not
  in the manifest and it is config, not part of the block (a block definition is bundled into the public preview script, so a function on one would be public), and it reads the published document, never the draft, so a slug edited
  but not yet published does not produce a dead link. The link is absent while the record
  is unpublished or has never been published, and it follows a publish or an unpublish. A
  function that throws, or answers anything but a plain path (an absolute URL, `//host`,
  `javascript:`, a path with a backslash, whitespace or a `.`/`..` segment), is treated as no link. The path
  is used as written, so the host's trailing-slash choice stands. On a deployment with
  `sites` there is no link, because the function is not told which site's domain a
  record is on. `liveUrls` does not give the record a path: `story.url` stays absent, so
  the sitemap, cache purge, query `url` and link checks never treat it as a page.
- **Open preview** appears when the record has a working editor preview (`previewRoot`, or
  a `previewPath` page that exists), whether or not it has ever been published. It opens
  the pane's own request, the **draft** preview, in a new tab. That is the same
  session-gated request the pane makes, so it adds no way in: a browser with no editor
  session gets the host's ordinary public page, and the URL carries only the record's id,
  never a token. It is not a share link, and there is still none for a record.

### Reading a record by a unique field

A record has no path, so a host route like `/illustrator/:slug` cannot use `reader.page()`.
Mark the field the URL carries `unique` and look the record up by it:

```ts
// the type's root block
slug: text({ indexed: true, unique: true }),

// the host's route
const page = await reader.recordBy('illustrator', 'slug', params.slug)
if (!page) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
return render(page, { headers: page.headers })
```

`reader.recordBy(type, field, value, opts?)` answers a `FolioPage` exactly as `reader.page()`
does: the same access decision, redaction, resolve and `headers`, from one shared tail, so the
cache rule exists once. A miss is `null`. It **throws** for a programming error, as
`folio.reader(env)` with no site does: a `type` that is not a `record` of the reader's brand, or
a `field` that is not a `unique` indexed field of that type's root.

**`unique` is `text` only**, and construction refuses it without `indexed`, on any other kind,
or on a block that is no document type's root. No two *published* records of one type, in one
owning scope and locale, may hold the same value. It is **enforced at publish only**, on every
path that publishes: the admin, `POST {base}/api/v1/documents/:id/publish`, bulk publish and the
scheduler. A publish that would duplicate another published record's value is refused
`409 conflict` before anything is written, naming the field, the value and the other record's
title and id. Bulk reports it against the item, and the scheduler records a failed attempt and
leaves the story unpublished. Republishing a record is not a conflict with itself, and an empty
value is not a duplicate (it has no index row). Drafts can hold duplicates, because a draft is a
Durable Object the Worker never sees change; the check is made at the moment a value would go
live.

**The check is not atomic.** Two publishes of one value in the same instant can both pass.
`GET {base}/api/audit` reports the result as `unique-duplicate`, one finding per record in a
group, naming the others. It is computed by one group-by over `content_index` on the first call
of a walk, for the fields now declared `unique`: it cannot list duplicates for a field you have
not yet declared, so deploy the flag and run the audit, and expect the first publish of any
record in a duplicate group to be refused until one of them changes.

**Authority.**
- A visitor reads the published record; an unpublished one is a miss.
- **A draft is the editor's alone.** With the draft cookie and a session that may read drafts
  (on a multi-site deployment, the preview origin and `mayPreviewDrafts`), the lookup matches
  the **draft's** value, so an unpublished record, or one whose slug was changed in its draft,
  is found, and the published slug of a record whose draft moved off it is a miss.
- **A share link never admits a record**, because a record is looked up by a value anyone can
  guess and a share covers one story. A request a share admitted to a draft site answers `null`.
- The lookup is fenced to the reader's chain and brand like every read, and runs on the
  reader's D1 session.

**The draft lookup reads `stories.draft_data`** (migration `0015`), so apply `0015` before a
Worker that calls `recordBy` in draft mode is deployed. The published half reads `content_index`
and needs nothing new. The mirror cuts a string at 512 characters, so a longer value is matched
on its prefix and each candidate is confirmed against the draft document. One limit remains: a
root block whose scalars overrun the mirror's whole 32 KB budget before the field is reached
drops it, and an editor cannot then find that record by its draft value until it is published.

**Answer a `recordBy` miss `no-store`.** A record's publish purges `story:<id>` and `type:<t>`,
so a cached hit is purged by its own publish and unpublish, but it emits no `path:` tag. The
headers from `reader.miss()` carry `path:` and `site:` tags on a multi-site deployment, so a
record-URL 404 cached with them would keep being served after the record is published. Only a
hit carries cache headers (`page.headers`). On a multi-site deployment a hit also carries the
type's tag scoped to every scope in the chain, because a publish of that type in a nearer scope
can change which record the URL answers.

**A slug change writes no redirect.** The old URL 404s once the new slug is published. A host
that needs a redirect keeps its own map; Folio does not generate one for a record.

### Deleting one

```
GET /folio/documents/:id/usage
→ { published: [{ id, title, path, url, kind }], total, links, references }
```

The delete confirmation reads "Used on 4 published documents", lists them, and
**proceeds**. It warns; it does not block. Maintaining referential integrity across
draft documents nobody can see would be a large feature, and the failure it would
prevent already degrades safely: a broken reference resolves to nothing and the
block renders its own empty state.

The count comes from `content_refs`, which is written inside the publish batch, so
it is **published references only** — and the dialog says so, because a draft
pointing at the record is genuinely not counted. `total` is distinct documents; a
page that both links to and references the same target is two rows and one
document.

Everything else about a record is ordinary. It has a Durable Object, so drafts,
multiplayer, undo and the activity trail work. It publishes into `published_doc`
with a retained version, which is why a live page referencing it renders published
values while a preview renders the draft. It is indexed by the query API, so it is
queryable. It carries per-locale values for free. The only thing it does not have
is a URL, and that is the point.

### A record that points at the host's data

A record type (a product, a person) often needs to name something in the host's own database. Give
it a sourced `select` (see "A document field that takes its options from a source" under Forms) and
the record stores the host's id. For several, which a sourced select cannot hold, use a block list: a
`blocks` slot that allows one block whose only field is the sourced select. The slot keeps the
editor's order and the block carries no other data.

## Collections

An insights index, a news list, a team grid, a paginated archive and a sitemap are
all the same missing primitive: **list the documents matching a query**. Folio has
one, and it starts by declaring which fields are worth querying.

```tsx
export const insightPage = defineBlock({
  name: 'insightPage',
  fields: {
    title:     text({ required: true, translatable: true, indexed: true }),
    topic:     select({ options: TOPICS, indexed: true }),
    published: text({ label: 'Publish date', indexed: true }),   // ISO 8601
    body:      blocks({ allow: [...] }),
  },
  render: …,
})
```

`indexed: true` projects the field into `content_index` **inside the batch that
publishes the document**, so a query can never return something that is not live,
and a failed publish leaves neither. Only the five scalar kinds accept it —
`richtext({ indexed: true })` does not compile, because the table exists to filter
and sort, not to render. Only a **root** block is projected: the index is a fixed
projection of a document, so which rows it holds must not depend on which blocks
happen to be inside one. `GET /folio/audit` reports an `indexed` flag that can
never take effect, either way round.

One row per field **per locale**, holding the value that locale renders — the
translation where there is one, the fallback where there is not. So a French index
page filtering a French topic matches, and so does the English page filtering the
English one, on the same story.

### The `collection` field

```tsx
fields: {
  list: collection({
    type: 'insight',
    filterable: ['topic'],                        // what the editor may narrow by
    maxPerPage: 12,
    defaultOrder: { field: 'published', dir: 'desc' },
  }),
}

render: ({ list }) => (
  <ul>{list.items.map((i) => <li key={i.id}><a href={i.url}>{i.title}</a></li>)}</ul>
)
```

The whole list is one field. The field declares the shape of the query; the stored
value is only the editor's choices within it, and both are enforced on the way in
*and* on the way out — the same double enforcement `richtext`'s `marks` has,
because a value can also arrive from an importer or over the API.

Items are `ReferenceTarget`s minus the document, the shape `reference` already
resolves to, so a block author who can render a reference can render a collection
item with no new knowledge. An empty result is an empty page, never null, so
`list.items.map(…)` needs no guard.

**`item.data` is the root block's fields — `title`, `description`, the card
image — and it is what a card renders from.** It is on every item, always.

**`item.doc` is the whole published document and you have to ask for it**, with
`collection({ withDoc: true })` (or `withDoc: true` on a `folio.query`). It was
unconditional until 2026-09-06, and the reason it is not is measured rather than
theoretical: an eleven-item guides rail on the first host to run one put 250 kB
of prose — every paragraph of every guide, none of it rendered — into the SSR
payload of every page that showed the rail. That was 68% of the response and 92%
of the payload once gzipped. A card does not need a body, so it no longer pays
for one.

Ask for it when a block genuinely inlines the documents it lists, and render it
yourself: the renderer builds `content` for a `reference` and **not** for a
collection item, so `<FolioDoc doc={item.doc} …>` is the call. If the field does
not declare `withDoc`, `item.doc` is `undefined` — the type says so.

**Neither half is gated.** A `collection` field and `folio.query` never redact
and never gate (see "Visitor access"): if a members-only insight is in the
result set, its indexed fields are in `item.data`, and its full body is in
`item.doc` on a field that asked. Filter one out with `where` on the field your
gate reads — `where: [{ field: 'access', op: 'eq', value: 'public' }]` — and
render a lock icon from `item.data.<field>` for anything you narrow by hand
instead. Never serialise an item wholesale to a client that has not earned the
document itself.

`list.total`, `list.page` and `list.pages` are there because a design will ask for
"page 4 of 9". Pagination is the **host's**: read `?page=` and pass it in, and it
offsets every collection in the document.

```tsx
const page = Number(url.searchParams.get('page') ?? '1')
const resolution = await folio.resolve(env, doc, { locale, page })
```

A page with no collection field runs no query at all. Two blocks with the same
configuration cost one query between them: the queries a document contains are
collected, deduplicated by a canonical key, run once each, and their answers pushed
onto the `Resolution` — the same treatment `reference` gets, one level up. So the
preview still re-renders per keystroke against data it already holds.

**A preview lists published content, and says so.** Querying drafts would mean
opening every candidate Durable Object on every keystroke, so the list is marked
`stale` in the editor and a block can say "shows published items". The one
exception is the document being previewed: if it is a member of its own list, its
draft values are patched in, because that draft is already in hand.

### Querying from your own code

```ts
const { items, total, pages } = await folio.query(env, {
  type: 'insight',
  where: [{ field: 'topic', op: 'eq', value: 'policy' }],
  order: { field: 'published', dir: 'desc' },
  perPage: 6,
  page: 2,
})
```

Two D1 statements: a `count(*)` and the page with its documents. `GET
/folio/content?type=insight&where=topic:eq:policy&order=published:desc&perPage=6`
is the same thing over HTTP.

Operators: `eq`, `ne`, `in`, `contains`, `startsWith`, and `gt`/`gte`/`lt`/`lte`. A
`contains` or `startsWith` term is cut to fit D1's 50-byte `LIKE` pattern, so a very
long one matches on its prefix, and `%` and `_` in it match themselves. A
numeric bound compares the numeric column; a string bound compares the text one,
and an ISO date is stored in both, so either spelling of "since March" works. `ne`
is a `NOT EXISTS`, so "topic is not ai" is true of a document with no topic —
which is what it means in English. An `in` list cannot be split across statements, and D1
binds at most 100 parameters per statement, so a query whose filters, type list,
scope chain, search and paging together would bind more than 100 values is a
`400 bad_request` naming the count. Anything that fits is accepted. `contains` is a scan and is refused unless
something else can narrow first; full-text search is FTS5's job and spec 30's
([`docs/specs/content-model/full-text-search.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/content-model/full-text-search.md)) — see "Search" below.

**Skip the count with `querySlice`** when you do not read `total` or `pages` (a home-page rail, the
"older" and "newer" neighbours of a post):

```ts
const { items, hasMore } = await folio.querySlice(env, {
  type: 'post',
  order: { field: 'date', dir: 'desc' },
  perPage: 12,
})
```

It takes the same query as `query`, reads one row past the page for `hasMore` and answers a `ContentSlice`
(`total` and `pages` are `null`). It is for `folio.querySlice` and `reader.querySlice` only: a `collection`
field and the HTTP content API keep counting. **Ordering by an `indexed` field reads about a page of rows, not
the whole type**: Folio walks the field's index in sort order, in one statement that returns what the old one
did row for row, and a `where` on the sort field narrows that walk, most cheaply with a number rather than a
string (`Date.parse(date)` for a date field; both are stored). The index is not per type, so a field shared
with a much larger type, or a selective filter, can exhaust the (capped) walk, and the old statement answers
instead at about its old cost. Orders by `ord`, `publishedAt` and `title` are unchanged.

**A `where` or `order` on a field nobody marked `indexed` is a 400 naming the
field**, and listing the ones that work. Never a silent empty result: that is the
failure mode that costs an afternoon.

Every value is bound. The only names a caller supplies — a type, a field, a locale
— are *values* in this schema rather than column names, so there is no string a
client can send that reaches SQL as SQL.

### Rebuilding the index

Publish writes these rows, so the only case left is a schema change that marks an
*existing* field `indexed`, where nothing republishes:

```
POST /folio/reindex     # or folio.reindex(env, { batch: 50 })
```

Batched and resumable — re-call with the previous answer's `continueFrom` until it
is null — and idempotent, so racing a publish is harmless.

### What resolution loads

`folio.resolve(env, doc)` used to load **every story in the site**, on every page
render. It now loads the ids the document needs: the targets of its `multilink`
fields *and of the link marks inside its richtext* (a story link in prose stores an
id and has no href — the href is derived here), the targets of its `reference`
fields, the same two sets again for each document it pulls in, and the ancestors of
`opts.story` when you pass one.

For the full map — a navigation built from the whole tree — ask for it:

```ts
await folio.resolve(env, doc, { stories: 'all' })
```

A sitemap should use `folio.stories(env, { page, perPage })` or `folio.query`
instead.

`content_refs` is written in the same publish batch and records the outbound edges
of every published document, which is what "used by N documents" will read before
letting you delete something.

## Search

`content_index` filters the scalars you marked `indexed`; it cannot reach prose,
because `richtext` cannot be `indexed`. Full-text search is the other half, over
every `text`, `textarea` and `richtext` value in a document's whole blok graph — not
just the root — written by FTS5 rows inside the **same publish batch** as
`content_index` ([`docs/specs/content-model/full-text-search.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/content-model/full-text-search.md)). One write path, one
query compiler: `search` is a term of `ContentQuery`, so `folio.query`,
`GET {base}/api/content`, `GET /api/v1/documents` and MCP's `query_documents` all
rank and snippet the same way.

```ts
const { items } = await folio.query(env, { search: 'harbour sunset', type: 'insight' })

items[0].score    // bm25, negated so a higher number is always the better match
items[0].snippet  // [{ text: '…the ', match: false }, { text: 'harbour', match: true }, …]
```

`order` defaults to `relevance` whenever `search` is set (`publishedAt` otherwise),
and every item on a searched page carries `score` and `snippet: SnippetPart[]` —
`{ text, match }` pairs, never a `<mark>…</mark>` string to trust as HTML:

```tsx
{item.snippet?.map((part, i) =>
  part.match ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
)}
```

Asking for `order: 'relevance'` with no `search` term is a 400 naming `relevance`; a
stray character in a search box — a bare `"`, a dangling `(`, an emoji — is never an
error, just an honest empty page.

**`searchable` is opt-out, default `true`** — the opposite of `indexed`, because "full-text
search finds my prose" is what a host expects with no schema edit:

```tsx
embed: textarea({ label: 'Embed code', searchable: false })   // raw iframe HTML, not prose
```

Only the three prose kinds accept it; `select({ searchable: true })` does not
compile, any more than `richtext({ indexed: true })` does. Labels, numbers, booleans,
asset filenames and referenced titles are out of the index — each is additive later,
and a referenced title carries a staleness the write path cannot see.

A search page is a page holding a `collection` block, nothing more:

```tsx
list: collection({ type: 'insight', searchable: true, maxPerPage: 10 })
```

```ts
await folio.resolve(env, doc, { search: url.searchParams.get('q') })
```

The render-time term wins over whatever an editor typed into the field's own Search
input — the same trade `page` already makes — and without `searchable: true` on the
field both are dropped silently, the same double enforcement `filterable` has.

Published only, like every collection: a draft is invisible to `search` until it goes
live, and the palette and the pickers stay on the existing substring
`GET {base}/api/search` — they have to reach drafts, and the FTS index is written at
publish. On a [gated](#visitor-access) deployment, an unfiltered `search` is scoped to
the gate's public value automatically — a snippet is a marked extract of exactly the
prose a denial withholds, so search is the one list Folio narrows for you without
being asked. Filter the gate field yourself (`where: [{ field: 'access', op: 'eq',
value: 'public' }]`) to build a members' search over members' content instead.

## Layout

The tree below is the repository's, which is what the contributor links in this document point at. The installed package carries `dist/` instead of `src/`; the lines marked `(ships)` are in `node_modules/folio`.

```
src/core/        document model, mutations, field builders, schema  (isomorphic)
src/server/      createFolio, StoryDO, SSR
src/preview/     renderer + the client that hydrates a previewed page
src/admin/       the editor SPA (prebuilt, schema-driven)
src/vite/        the plugin
migrations/      the D1 schema, as ordered migrations
bin/folio.mjs    the CLI: `folio init`, `agents`, `doctor`, `upgrade`, `add block`
bin/lib/         the CLI's modules, plain ESM with no dependencies
upgrade-ledger.json  UPGRADING.md's ledger as data, for `folio upgrade`  (ships)
examples/starter a minimal consuming project — what `folio init` copies  (ships)
examples/demo/   a consuming project with everything switched on  (not shipped)
docs/            reference and specs  (the consumer-facing ones ship; specs do not)
scripts/         gates, end-to-end scripts, release  (not shipped)
```

The package is the repository root: `package.json` sits beside `src/`, which is
what makes `github:brendanmckenzie/folio#vX.Y.Z` installable. `files` ships
`dist` (every export subpath is built there, with sourcemaps that embed their source), `migrations`, `bin`, `examples/starter`, `upgrade-ledger.json`, and
the consumer-facing documents — `README.md`, `AGENTS.md`, `UPGRADING.md`, and `docs/`'s
`configuration.md`, `handbook.md`, `api.md` and `mcp.md`.

## Running it

```bash
pnpm install
cd examples/demo
pnpm db:local    # wrangler d1 migrations apply folio --local
pnpm db:seed     # a root story and one nested page, so the editor has somewhere to open
pnpm dev
```

Two steps, because the schema and the content are not the same thing.
`migrations/` is the schema, and a consuming project points
`migrations_dir` at it (see the demo's `wrangler.jsonc`) so it shares one
migration history with the package. `wrangler d1 migrations apply` records what
it ran, so it is re-runnable and never drops a table. Deploying is the same
command with `--remote`: `pnpm db:remote`.

`seed.sql` is local-dev convenience only, with fixed ids and no `on conflict`, so
run it once and never against a real deployment. `node scripts/seed-demo.mjs`
adds the field-type showcase through the running dev server's API afterwards, and
is safe to rerun because it creates its own stories.

`migrations/` holds nine files: `0001_init.sql`, which is the whole base schema,
and `0002`–`0010` on top of it. (`0009` is a deliberate gap — it is a claim by a
spec still in draft.) The ten migrations that preceded `0001_init.sql` were
collapsed into it back when nothing was deployed; what each of them added is
still recorded, in its own spec's *Wire & schema changes* section and in the
table in [`docs/specs/README.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/README.md).

`0001_init.sql` is a plain `create table` file, so applying it over a database
that already has those tables **fails loudly** rather than adopting it. That is
deliberate: a silent adoption would leave an older schema in place. If your
local database predates the collapse, delete `.wrangler/state` and start from
`pnpm db:local`.

Upgrading a database that already has content — which migrations to apply and in
what order, and what else an upgrade needs — is [`UPGRADING.md`](../UPGRADING.md).

- `/folio/edit` the editor (redirects to the root story)
- `/` the root story's published page — 404 until you hit Publish
- `/about/team` a nested page, same rule: published only after you publish it

Open the editor in two windows to see multiplayer.

R2 and Images need no setup locally: `wrangler dev` simulates the bucket, and
without an Images binding assets simply serve at their original size.

Before deploying, run `wrangler d1 create folio` and put the real id in
`wrangler.jsonc`, then `pnpm db:remote` to apply the migrations against it, and
`wrangler r2 bucket create folio-media` for uploads. Note that
the backend of an already-deployed Durable Object class cannot be changed.
Declare both classes with **`new_sqlite_classes`**: `StoryDO` needs it, and
`SpaceDO` holds no storage at all so either backend works for it, but Cloudflare
no longer creates new KV-backed namespaces (and Workers Free never has). Each
class gets its own migration tag:

```jsonc
"durable_objects": { "bindings": [
  { "name": "STORY", "class_name": "StoryDO" },
  { "name": "SPACE", "class_name": "SpaceDO" }
]},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["StoryDO"] },
  { "tag": "v2", "new_sqlite_classes": ["SpaceDO"] }
]
```

## The command line

`bin/folio.mjs` is plain ESM with no dependencies, and ships in the package, so a
host has it as `npx folio` once Folio is installed. Two commands scaffold
(`init`, `agents`); three keep a project healthy, and every one of those answers
one JSON value with `--json`, for the agent you already use.

**`npx folio` runs the installed copy.** In a directory without Folio installed,
npx would fetch the npm registry's `folio`, which is an unrelated package. Before
the install, or to run a specific release's CLI, spell it
`npx github:brendanmckenzie/folio#vX.Y.Z <command>`.

| Command | What it does | Writes |
| --- | --- | --- |
| `folio init [dir]` | Scaffolds `examples/starter`, pinned to this CLI's tag | the new project |
| `folio agents [file]` | Writes or refreshes the `<!-- folio:begin -->` block in `AGENTS.md` or `CLAUDE.md` | that file |
| `folio doctor [dir]` | Checks the project and names a fix for every finding | nothing in the project (see below) |
| `folio upgrade [dir]` | Plans the upgrade to this CLI's release; `--apply` runs its local half | only with `--apply` |
| `folio add block <name>` | Scaffolds a block beside the blocks module, lists it, and with `--into` makes it insertable | the block file and up to two edits |
| `folio preview block <name>` | Renders one block through a running server and saves the PNG or HTML | a scratch draft, deleted afterwards |

**Exit codes are the whole verdict:** `0` success (for `doctor`, no `fail`;
warnings allowed), `1` the command ran and found or hit a failure, `2` a usage
error (an unknown flag, a bad name, an unreadable project root). Gate on them, not
on the output.

**Under `--json`, stdout is one JSON value and nothing else**; progress notes go to
stderr. Every answer starts with a `schema` string: `folio.doctor/1`,
`folio.upgrade/1`, `folio.add-block/1`, `folio.preview-block/1`. Adding a check id,
a fix kind or an optional field keeps the number; removing or renaming a field, or
changing what one means, bumps it, and the bump is listed under Breaking changes in
`CHANGELOG.md` even in a minor release. Check `schema` before you read the rest.
A refusal has the same `schema`, with `ok: false` and `error: { message, fix }`, and
so do a usage error (exit 2, `error.kind: "usage"`) and an unexpected failure (exit 1,
`error.kind: "internal"`). Anything else that would reach stdout during the run (the
host's Vite config logging as it loads, a child process) goes to stderr instead.

### Fixes, and the `local` rule

A finding that is not a pass carries `fix`, an ordered list of steps, each one of:

- `{ "kind": "run", "argv": [...], "cwd": "...", "local": true | false }`: run
  `argv` as written, with no shell, in `cwd`.
- `{ "kind": "edit", "file": "...", "snippet": "...", "text": "..." }`: make that
  literal change by hand; `text` says where.
- `{ "kind": "manual", "text": "...", "docs": "..." }`: prose, with an anchor into
  the shipped docs where there is one.

**`local: true` touches only this machine** and is undone by a reset
(`rm -rf .wrangler/state`, `git checkout`): applying migrations to the local
database, reinstalling. **`local: false` reaches Cloudflare**: a remote migration,
which ahead of the wrong deploy can make a roll-forward-only release irreversible.
An agent runs a `local: true` step on its own judgement and a `local: false` step
only when it is asked to.

### `folio doctor`

Read-only and offline by default. It reads the host's `package.json`, the Folio
in `node_modules` (not the copy the CLI runs from; in an npm or yarn workspace, the
copy hoisted to the workspace root, found the way Node finds it), and the wrangler and Vite
configs through the host's own `wrangler` and `vite`. It reads local D1 with
`wrangler d1 execute --local --json` and a `select`, and only when the local state
directory already exists, because wrangler creates an empty database on first
touch. It never starts a server. Two writes are outside its control and change
nothing you would commit: wrangler keeps its own debug log under your home
directory, and a `select` can touch the local database's `-wal` and `-shm` files.
The Vite config is loaded with Vite's module-runner loader, which writes no temp
file (a config it cannot load falls back to the bundling loader, which writes one
under `node_modules/.vite-temp` and removes it). The state-directory guard is per
directory, not per database: with `--env`, an environment whose local database has
never been created gets an empty one from the `select` when the directory already
exists for another.

| Flag | |
| --- | --- |
| `[dir]` | The project root (default the current directory) |
| `--json` | One `folio.doctor/1` value on stdout |
| `--env <name>` | Read that wrangler environment's bindings and database |
| `--config <path>` | The wrangler config, if not `wrangler.jsonc`, `.json` or `.toml` in the root |
| `--persist-to <dir>` | Where local D1 state lives, if not `.wrangler/state` |
| `--remote` | Also read the deployed database; needs `wrangler login` or `CLOUDFLARE_API_TOKEN` |
| `--url <origin>` | Also check a server you started (`http://localhost:5173`, or a staging origin) |
| `--base <path>` | Folio's base path, when the Vite plugin cannot say |
| `--site <id>` | The site whose schema to read, on a multi-site deployment |
| `--check <id>` | Run only this check (repeatable); its prerequisites run unreported |
| `FOLIO_TOKEN` | A token with `content:read`, for `server.schema`. Read from the environment, never a flag, so it stays out of shell history |

The checks, in run order. A check whose prerequisite did not pass answers `skip`
and names it.

| id | Fails when | Warns when | Skips when |
| --- | --- | --- | --- |
| `node.version` | Node does not satisfy the installed package's `engines.node` | the range uses syntax outside `>= > <= < =`, bare versions and `\|\|` | Folio is not installed |
| `package.pin` | no `folio` dependency, or it names a branch, a short SHA, `#semver:`, no ref, a path or a registry range | a full SHA, `git+file:` or `workspace:` | never |
| `package.installed` | `node_modules/folio` is absent, has no `dist/server.js` (the `prepare` trap), or differs from a tag pin | it predates 1.0.0 | never |
| `wrangler.config` | the host's wrangler cannot be resolved, there is no config, or wrangler cannot read it | | never |
| `wrangler.d1` | no D1 entry's `migrations_dir` is the installed package's `migrations/` (including a copy of it) | more than one is | `wrangler.config` did not pass |
| `wrangler.story` | no Durable Object binding has `class_name: "StoryDO"` | | `wrangler.config` did not pass |
| `wrangler.space` | | no `SpaceDO` binding (Folio degrades) | `wrangler.config` did not pass |
| `wrangler.do-backend` | `StoryDO` is created by no migrations tag or is KV-backed; `SpaceDO` is bound and created by none | | `wrangler.config` did not pass |
| `wrangler.crons` | | no `triggers.crons` in the resolved environment | `wrangler.config` did not pass |
| `vite.plugin` | the Vite config does not load, or has no plugin named `folio` | the installed plugin predates its `api` property | no `vite.config.*` |
| `blocks.module` | a blocks module the plugin names does not exist | it is an alias the CLI cannot follow | `vite.plugin` gave no options |
| `d1.local` | no local state yet; migrations pending; or the database records migrations the package does not ship (a newer Folio migrated it), or wrangler cannot read it | | `wrangler.d1` did not pass |
| `d1.remote` | as `d1.local`, against the deployed database; or wrangler cannot authenticate | | without `--remote` |
| `server.mounted` | `{base}/mcp` `server/discover` and `GET {base}/login` both fail; the first `folio: …` line of the answer is quoted | exactly one of them fails (with `mcp: false`, discover does) | without `--url` |
| `server.schema` | `GET {base}[/~<site>]/api/v1/schema` is not 200 (`site_required` names `--site`) | | without `--url` or `FOLIO_TOKEN` |

Folio's bindings are found by what they are, never by name: the D1 entry whose
`migrations_dir` resolves to the same real path as `node_modules/folio/migrations`,
and the Durable Object bindings whose `class_name` is `StoryDO` or `SpaceDO`. A
host can call them anything. With `--env`, every check reads that environment,
including which database the `d1.*` checks query.

`d1.local` with pending files names the release each came from and links its
`UPGRADING.md` headings. A database that records a migration the installed package
does not ship was migrated by a newer release; the check names it from the ledger,
says so when that release is roll-forward only, and offers that release's
`upgrade`.

### `folio upgrade`

The plan for vX.Y.Z comes from vX.Y.Z's own `upgrade-ledger.json`, so the command
to upgrade to it is that release's CLI:

```bash
npx github:brendanmckenzie/folio#vX.Y.Z upgrade          # the plan; changes nothing
npx github:brendanmckenzie/folio#vX.Y.Z upgrade --apply  # the local half
```

| Flag | |
| --- | --- |
| `[dir]` | The project root |
| `--to vX.Y.Z` | Stop at an earlier release in this CLI's ledger. A newer one is refused with the `npx` command that would plan it |
| `--apply` | Run the first hop's local steps |
| `--allow-dirty` | Apply over uncommitted changes to `package.json` or the lockfile |
| `--env <name>` | The local database and the printed remote steps for one environment only |
| `--url <origin>` | A deployment whose reported version can clear a `requiresDeployed` gate |
| `--config <path>` | The wrangler config |
| `--json` | One `folio.upgrade/1` value on stdout |

A plan is one or more hops. Each lists its releases, whether any is roll-forward
only (`rollForwardOnly`), the migrations it brings and whether each is applied
before the deploy or with it, the `UPGRADING.md` headings to read (with links at
that release's tag), and its steps in three phases:

- **`local`**: set the pin to `github:brendanmckenzie/folio#vX.Y.Z` (only that
  string changes, so the file's formatting survives), `rm -rf node_modules/folio`,
  the package manager's install, `wrangler d1 migrations apply <db> --local`,
  `folio agents` when `AGENTS.md` or `CLAUDE.md` carries the markers, the
  `typecheck` script if there is one, and a closing `doctor` over the package and
  local-D1 checks. This is all `--apply` runs.
- **`deploy`**: one `wrangler d1 migrations apply <db> --remote [--env <e>]` per
  Folio database across the top level and every named environment, then the
  deploy. A database is identified by its `database_id` (its name only when there is
  no id), so two environments that reuse a name for different databases get a step
  each, and two that bind one database share a step. The order is named
  environments first, then the top level, then environments named like
  `production`: staging proves a release before production takes it. A migration
  applied with the deploy (`0011`) pairs each remote apply with an immediate deploy
  of that environment instead. A hop that brings migrations is refused when an
  environment (or the `--env` named) has no Folio database, because the plan could
  not say where they go.
- **`post-deploy`**: a reindex where a migration needs one (`?drafts=1` for
  `0015`), and any manual step a migration records.

**Steps in the `deploy` and `post-deploy` phases are printed and never run, under
any flag.** The deploy is not the CLI's: one host deploys from CI on a branch push,
another from a laptop, and a remote migration applied ahead of a roll-forward-only
release is the step that cannot be undone.

`--apply` refuses to start when `package.json` or the lockfile has uncommitted
changes, or the project is not in git, because `git checkout` of those two files
and a reinstall is the rollback, and the rollback has to exist first. It stops at
the first failed step; each step's `status` becomes `done` or `failed` (with
`exitCode` and the last 40 lines of output). Every step is idempotent, and a rerun
after an interruption picks up what is left: when `node_modules/folio` is missing,
unbuilt or not the version the pin names, the plan starts from the pin committed
at `HEAD` rather than from the already-rewritten one, and `--apply` accepts its own
uncommitted pin edit (and nothing else) without `--allow-dirty`. When the committed
pin already names the target, the plan is a `repair` hop: the local half again, and
a deploy step that says to run `doctor --remote` first, because the release the
upgrade started from is no longer known.

A release can declare that another must be **deployed** first
(`requiresDeployed`). What a deployment runs is not something this machine knows:
the installed copy says what is installed here, never what any deployment runs, so
it is never used as the proof. The plan stops before such a release and carries a
`stop` saying to deploy and verify the earlier release, then rerun. Rerun with
`--url <a deployment>` and the plan continues past the gate only when that server
reports a version at or above the one required (MCP `server/discover`'s serverInfo,
which carries the package version from v1.4.0; an earlier server reports `0.0.0` and
never clears a gate). A plan stopped before it reaches
any release answers `ok: false` and exits 1, so it never reads as "nothing to do".

It refuses a target below the installed version (a downgrade is
[Rolling back](../UPGRADING.md#rolling-back)), an installed version below 1.0.0, and
a release the ledger does not list. Installed equal to the target answers
`hops: []` and exits 0.

### `folio add block` and `folio preview block`

```bash
npx folio add block quote --into page.body
```

writes `quote.tsx` beside the blocks module the Vite plugin names (a `defineBlock`
with one required `text` field and a render), imports it after the module's last
top-level import, appends it to `export const blocks = [ … ]`, and, with `--into
<block>.<field>`, appends `"quote"` to that field's `blocks({ allow: [...] })` in the
file that declares `name: "<block>"`. Listing it in `blocks` is also its preview
registration: the preview bundle is generated from the same module. Quote style,
semicolons and indentation follow the file being edited.

| Flag | |
| --- | --- |
| `--into <block>.<field>` | Make it insertable in that root field |
| `--label <text>` | The editor's label (default: the name split at capitals, `travelCard` is "Travel card") |
| `--brand <id>` | Which brand's blocks module, when the plugin's `blocks` is a record of several |
| `--blocks <path>` | The blocks module, when the plugin cannot say |
| `--dry-run` | The diffs, with nothing written (`written: false`) |
| `--preview` | Then preview it, taking the flags below |
| `--json` | One `folio.add-block/1` value on stdout, with a diff per edited file |

A name must match `^[a-z][A-Za-z0-9]*$` and not be a reserved word; a name already
taken (a file, an import, another block's `name`) is a usage error. **Every edit is
computed before anything is written.** If any of them does not match exactly once
(a `blocks` built with a spread, a `blocks` that is not an array literal, an
`--into` field that is not `blocks()`), nothing is written, the command exits 1, and
`error.fix` carries the edits to make by hand.

`folio preview block <name>` needs `--url` (never defaulted) and `FOLIO_TOKEN`, a
token with `content:read`, `content:read:draft` and `content:write`. It waits up to
60 seconds for the block to appear in the served schema (the dev server reloads the
Worker after the file changes), finds a page type whose root has a `blocks` field
allowing it, and writes one instance into an unpublished top-level page with slug
`folio-scratch-<name>` (replacing the content of one a previous run kept, which it
recognises as a never-published top-level page titled `Scratch: …`; anything else at
that path is refused, never overwritten or deleted). It calls
MCP `preview_document` on it, saves the PNG (with a `browser` binding) or the
rendered HTML (without one, which is always the case locally) under the OS temp
directory, and deletes the draft with `?redirect=false` unless `--keep`, also on
a failure and on Ctrl-C or SIGTERM mid-render. When the delete fails, the answer
says `kept: true` with `cleanup: { deleted: false, status }`, because `kept` reports
what is true rather than what was asked for. Its flags
are `--url`, `--site`, `--base`, `--into`, `--fields <json>` (the block's values;
the default fills each `text` and `textarea` field with its label), `--viewport
<w>x<h>`, `--keep` and `--json`. The scratch draft appears briefly in an open
editor's tree and in the activity trail under the token's name; it is never
published, so it never reaches a live page, a cache or the search index.

## History

The **History** tab lists versions and recent activity.

A **version** is coarse and meaningful: every publish writes one, and editors can
name a checkpoint at any time. They live in D1, so listing them is a cheap query
that does not touch the Durable Object.

**Unpublish is publish's pair, not delete's.** It clears `published_doc` and
`published_at` — the entire liveness switch — and leaves the draft, the version
history and the Durable Object untouched, so taking a page down costs nothing
you cannot get back with one more click of Publish. There is no cascade: paths
are independent, so `/about/team` keeps serving whether or not `/about` does,
and the confirmation names the descendants that stay live rather than
surprising anyone. It is idempotent, because taking a page down is exactly the
kind of action someone double-clicks. `folio.status(env, path)` (see "Mount it
in your Worker" above) lets a host tell a page taken down on purpose apart from
one that never existed, and answer `410 Gone` instead of guessing at `404`.

**Activity** is the fine-grained trail, read from the DO's mutation log and
summarised ("Changed Hero · Heading +2 more"). Useful for finding who changed
something; not useful for restoring, which is why the two are separate. The log
is per-transaction, so a few minutes of typing is hundreds of entries.

**Versions can be previewed read-only** before restoring. Choosing *View* pushes
that version's document into the preview iframe without touching the store; live
edits stop being forwarded so they cannot corrupt what is on screen, the inspector
goes read-only, and Publish is disabled. The banner reports how the version
differs from the current draft. Restore is only reachable from that banner, so a
version is always seen before it is applied.

**Restore does not overwrite the document.** The admin asks the server, which diffs
the draft against the version (migrated on read) and commits the result through the
mutation log as one ordinary transaction:

```
POST {base}/api/story/:id/restore { versionId } -> diff(draft, target) -> commit
```

It is the same implementation (`restoreVersion`, `server/write.ts`) as
`POST /api/v1/documents/:id/restore`; the admin calls the unversioned twin so it
does not depend on the public contract. A restore reaches other editors through the
socket and lands in the activity trail, but because the server commits it, it is
not in the restorer's own undo stack: Cmd+Z does not undo it. Instead, before
applying, it saves the current draft as a `checkpoint` labelled "before restore"
(skipped when the draft already equals the newest version), so restoring that row
is the undo. The snapshot is part of the restore, so whoever may restore creates it:
an editor, or a token with `content:write`, writes a checkpoint row and fires the
`checkpointed` hook without holding `publish`. The admin first waits for its own
unacknowledged edits to reach the server, so they are in the snapshot, and sends an
`Idempotency-Key` so a retried restore does not save a second one. Reverting a title change plus one added block
produces exactly two mutations.

**Restore re-roots the version onto the live draft.** A version copied in from
another environment carries that environment's root block uid, and `diff` refuses
two documents with different roots. The restore rewrites the version's root uid (and
its direct children's `parent`) to the live root before diffing, so a restore works
across environments. A version whose root block is a different document type from
the live one is refused with a 409: the object does not know schemas, and would
otherwise accept one type's fields onto another's root.

## Draft mode

An editor browsing the real site as it *would* look, and a reviewer sent a share
link seeing the host's own page rather than Folio's approximation of it. One call,
in the host's miss branch, before `published`:

```tsx
const r = folio.reader(env, req)
const draft = await r.draftAt(path, locale)
const doc = draft ?? (await r.published(path, locale))
if (!doc) { /* r.miss(path), exactly as before */ }

const resolution = await r.resolve(doc, {
  locale,
  // A drafted page resolves its targets from their drafts too, or it links to
  // published copies of everything else and is internally inconsistent.
  ...(draft ? { draft: true } : {}),
})
return html(<Page doc={doc} resolution={resolution} draft={draft !== null} />, {
  // Never cacheHeaders on a draft. The two look interchangeable and one of them
  // caches unpublished content at the edge under the page's real URL.
  ...(draft ? folio.noStore() : folio.cacheHeaders(resolution, { story: story?.id ?? null })),
})
```

Plus `draftMode: true` in `createFolio`, which is the promise that this branch
exists. With it a share link lands on the page's own URL; without it, on
`?_folio=draft`, which Folio answers itself. Folio cannot infer the branch, so an
unwired host keeps working exactly as before and a wired one gets the real page.

**Two credentials satisfy `draftAt`, and neither implies the other.** An *editor*
holding a session whose role reaches `READ_DRAFT` and who has entered draft mode at
`{base}/draft/enter?next=/some/path` — that sets a `folio_draft` cookie and drafts
every page until `{base}/draft/exit`. Or a *reviewer* holding a share link's
cookie, which drafts exactly the story that link granted and no other. The flag and
the authority are separate on purpose: an editor is signed in all day and should
not see drafts of every page they visit until they ask.

An editor with publish rights makes a share link from **Share a preview** in the editor's
**Preview ▾** menu, beside Publish in the top bar: a note, a lifetime of 1 to 90 days (7 by default),
and the link shown once with a copy button. The same dialog lists the page's live
links with how often each was opened, and revokes them. A record or singleton has no
page, so the menu item is disabled there.

`READ_DRAFT` is a **viewer**-level gate, so every signed-in account can enter draft
mode. That matches the admin, where a viewer can already open any draft in preview.

**A request with none of those cookies costs no database read.** The test is a
string check on the `Cookie` header and `draftAt` returns null before touching a
binding, so calling it on every page render is affordable. `folio.inDraftMode(req)`
reads the same cookie for drawing a banner — it has consulted no role and no grant,
so never use it to decide what to render.

`{base}/draft/exit` is deliberately ungated: a reviewer whose grant has expired
must still be able to get out, and clearing a flag that grants nothing is safe for
anyone to do.

## Scheduled publish and unpublish

A document can be set to publish, or to come down, at a future time. At most one of each is
pending per document, so a publish on Tuesday and an unpublish on Friday is a campaign
window, and setting the same action again replaces its time. A publish takes the draft **as
it stands when the schedule fires**, so edits made in between go live, and a manual publish
does not cancel a pending schedule. The cron sweep (`folio.runSchedules` in your
`scheduled()` handler) fires it on the first minute at or after the time: never early, up
to a minute late.

**In the editor**, the `▾` menu beside **Publish** holds **Schedule publish…** and
**Schedule unpublish…** (they read **Reschedule** while one is pending). The picker takes a
date and time in your own timezone and repeats the moment beneath it with the zone name, so
"9:00 am" is never ambiguous. A time in the past, or more than ten years ahead, is refused
under the field with the dialog still open. A pending schedule shows as a line under the top
bar ("Publishes Tue 9:00 am") with **Cancel**. One that is retrying shows amber, and one that
failed three times, or that the sweep never attempted, shows red with the server's error and
**Dismiss**; the last case usually means the Worker has no cron calling `folio.runSchedules`.
The editor re-reads the list when a schedule falls due and when you return to the tab, and only
says the sweep is not running after a read taken well past the due time still shows it waiting.
A schedule does not outlive the credential that set it: if the token was revoked or expired, or
the person was removed or lost the publisher role, the sweep does not run it and marks it failed
at once with that reason.
Scheduling and cancelling need the **publisher** role (the same as publishing); anyone who can
read sees the line. The site-wide list is the Schedules screen.

**Over the API and MCP**, `POST {base}/api/v1/documents/:id/schedule` takes
`{ action, at }`, where `at` is epoch milliseconds or an ISO-8601 string **that includes its
offset** (`2026-12-08T09:00:00+11:00`); a string with no offset is refused rather than read as
UTC. `DELETE …/schedule?action=` cancels one action and `GET …/schedules` lists the
document's. The MCP tools `schedule_document`, `cancel_schedule` and `list_schedules` are
those routes: the first two need the `publish` scope, the last `content:read`.

## Redirects

**Internal links never need a redirect.** A link stores the story's `id`, not its
path, so renaming or moving the page it points at is fixed for every link the
moment `resolve` runs — there is nothing to redirect *to*, because nothing broke.
Redirects exist for the links Folio does not own: bookmarks, a search index, a
newsletter that already went out, a partner site linking to `/services/strategy`.

`updateStory` already computes every old path and its replacement in one batch, at
the exact moment the change is true, so capturing a redirect there is nearly free.
Renaming or moving a page writes a `301` for every path it vacates; deleting one
offers a redirect to its parent, checked by default in the confirmation. Chains are
collapsed at write time — renaming `a` to `b` and then `b` to `c` repoints the `a`
row straight at `c` — so a lookup is always one indexed read and a loop is
unrepresentable. Editors can also add a redirect by hand, for a URL that never
existed in Folio at all (a print campaign, a legacy CMS); the **Redirects** tab
lists both kinds, filterable by source, with add and delete.

Folio never intercepts a redirect inside `handle()` — that would shadow a host
route that legitimately lives at the same path now. Instead the host asks, once
`published` has already answered null, so a live page always wins (creating a
story at a redirected path deletes the row anyway).

`reader.miss(path)` is the whole of a 404 branch and the call to reach for:
`{ kind: 'redirect', to, status }`, `{ kind: 'gone' }` (taken down on purpose,
answer 410) or `{ kind: 'not-found' }`. It asks the redirect table and the
story's published state **in one batch**, because they are independent lookups
and a 404 is the path a crawler spends its whole budget on. `folio.redirect(env,
path)` and `folio.status(env, path)` are still there for a caller that wants one
of the two on its own.

`to` is only ever a path or an absolute URL that has passed `isSafeHref` — safe
to hand straight to a `Location` header. Reattaching `url.search` is the host's
job; only the host knows what it did with the rest of the URL.

**Each arm also carries `headers`**: a `Cache-Control` from the same policy as
`cacheHeaders` and a `Cache-Tag` that a later publish at the path purges. On a
multi-site deployment the tags are `path:<site>:<path>` and `site:<site>`; on a
single-site one, `site` and `type:*`, the tags a single-site publish purges. A host
answers a cached 404, 410 or redirect with them as given and never spells a tag, so
a host that used to hand-write a set of miss headers (and a purge hook to go with
it) can drop both.

## Forms

A page can ask a question and Folio has somewhere to put the answer. An editor
builds a form in the admin, picks it into a block on a page, and the host renders
it from a typed descriptor; a visitor submits it with an ordinary browser and no
JavaScript at all. Responses land in a table with a streamed CSV export, and one
hook forwards each of them wherever the host already sends things.

**A form is a row, not a document.** It has no URL, no draft, no version history,
no place in the page tree and no entry in the content or search index — it is
closer to a redirect than to a page, and saving the builder changes the live form
at once. What it does carry is a `version`, bumped whenever anything the server
*enforces* changes (a question added, removed, renamed, retyped, made required or
conditional, its option values, length limits, pattern, accepted file type or size
changed, or a section given a condition) and deliberately not when a label, a help
text, a translation, a layout key or a prefill is edited. Every response stores the version it was validated against, which is what
makes a two-year-old response readable after the form has moved on.

### Embedding one

```tsx
import { defineBlock, form, formLayout, text } from 'folio/core'

export const contactForm = defineBlock({
  name: 'contactForm',
  label: 'Form',
  fields: {
    heading: text({ label: 'Heading', translatable: true }),
    form: form({ label: 'Form' }),
  },
  render: ({ heading, form }) => {
    if (!form) return null
    if (!form.open) return <p>{form.closedMessage}</p>
    const view = formLayout(form)
    return (
      <form method={form.method} action={form.action} encType={form.enctype}>
        {form.hidden.map((h) => (
          <input key={h.name} type="hidden" name={h.name} value={h.value} />
        ))}
        <input type="text" name={form.honeypot} tabIndex={-1} autoComplete="off" aria-hidden className="offscreen" />
        {/* `hidden`-kind questions: layout-transparent, so `formLayout` hands
            them back separately — render them anywhere in the form. */}
        {view.inputs.map((f) => (
          <input key={f.name} type="hidden" name={f.name} value={f.value ?? ''} />
        ))}
        {view.sections.map(({ section, rows }, i) => {
          const body = rows.map((row) => (
            <div key={row.key} className="row" style={{ '--cols': row.cells.map((c) => `${c.grow}fr`).join(' ') }}>
              {row.cells.map((c) => (c.shown ? <Question key={c.field.name} {...c.field} /> : <div key={c.field.name} aria-hidden />))}
            </div>
          ))
          return section ? <fieldset key={section.name}><legend>{section.label}</legend>{body}</fieldset> : <div key={i}>{body}</div>
        })}
        <button>{form.submitLabel}</button>
      </form>
    )
  },
})
```

The stored value is the form's **id**, and the inspector draws a picker over the
Forms screen's own rows for it — a label, its slug, how many questions it asks and
whether it is open — so nobody copies a `frm_…` between screens. `resolve()` reads
the form, compiles the descriptor in the render's locale and puts it on the
resolution, so a block receives a `ResolvedForm` rather than an id — or `null` if
the form has since been deleted, in which case the page renders nothing where it
was, the same posture a `reference` to a deleted document takes. The read joins the
same `Promise.all` as everything else a page needs, so embedding a form costs no
extra round trip.

The editor's preview resolves a form exactly as a published page does. It gets
there differently: the admin assembles its own `Resolution` for the frames it
pushes into the iframe, and fetches the descriptors it needs from `GET
{base}/api/forms/resolved?ids=…` — one request, and only when the *set* of forms
a document embeds changes.

Every string on the descriptor is already resolved through the locale chain, so a
host writes no locale code: `label`, `help`, `placeholder` and option labels come
back in the language the page is being rendered in, falling back to the source
rather than leaving a hole. `enctype` is on the descriptor rather than left to the
host to work out, because getting it wrong for a form with a file question
produces a submission whose file is the string `[object File]` and no error
anywhere.

**Folio ships no markup for a form**: no `<FolioForm>`, no CSS, no component to
override. A form is the one place a design system has strong opinions, and the
descriptor exists so a host can satisfy them without reimplementing the action
URL, the locale fallback, the hidden inputs or the honeypot.

### Layout: rows

An editor can sit one question beside the one before it — `[First name][Last
name]`, `[City][State][Postcode]` — and give each a relative width share (1 to 4;
1 is the default). `form.fields` stays the flat array it always was, in the
form's own order: layout is two optional keys on a question (`beside`, `grow`),
not a second tree, so a host that never calls `formLayout` still gets every
question, stacked, exactly as it did before this existed.

`formLayout(form)` is the one function that turns those keys into what a render
draws — group it once and reuse the shape everywhere:

```tsx
import { formLayout } from 'folio/core'

const view = formLayout(form)
// view.inputs   — `hidden`-kind questions: position-free, render anywhere
// view.sections — [{ section: null | { name, label, help?, showIf? }, rows: [{ key, cells: [{ field, grow, shown, required }] }] }]
```

A row is the first question plus every following question with `beside`. Its `key`
is that first question's name, even while a condition hides that question, so a host
can pass it to React as `key` without a hidden cell remounting the row's other inputs
and losing what the visitor typed. A
`statement` and the start of the form always break a row, whatever the next
question's own `beside` says, and a `hidden` question is layout-transparent —
it neither joins nor breaks one, which is why `formLayout` hands it back
separately in `view.inputs` rather than leaving a stray cell in `view.sections`.
At most four questions share a row; a fifth `beside` narrows into a row of its
own instead of a fifth column nobody asked for. `sections` is always the one
`section: null` group for questions outside any [section](#sections), and a real
`ResolvedFormSection` for the ones inside one. `shown` is `false` only for a `hold`ing
question that is not currently asked, and only when `formLayout` was given answers
([conditional questions](#conditional-questions), below).

Render each row as a CSS grid track list built from each cell's `grow`, and let
the host's own breakpoint collapse it — Folio stores proportions, never
breakpoints, so **a row is a suggestion for a wide container and stacking it is
always correct**:

```css
.form { container: form / inline-size; }
.row { display: grid; grid-template-columns: var(--cols, 1fr); gap: 1rem; }
@container form (max-width: 36rem) { .row { grid-template-columns: 1fr; } }
```

A cell that is not `shown` (a `hold`ing question that is not currently asked)
renders an empty `aria-hidden` slot, never a `visibility: hidden` input — that still posts
a value in a native submission, where an absent element does not. DOM order is
`form.fields`' own order, so tab order, reading order and visual order agree
without the host doing anything to make that true.

Layout keys are presentational: `beside`/`grow` never touch `shapeOf`, so
changing them alone never bumps `version` and never fires `formChanged` — but
saving one still purges the form's cached pages, [below](#two-things-about-the-cache).

### Conditional questions

A question can carry a `showIf` (asked only while it holds) and a `requireIf`
(required whenever asked, and only while it holds), both the same `FieldCondition`
block fields already use: `eq`, `ne`, `in`, `isSet`, the combinators `all`, `any` and
`not`, and `includes`, which is how a `checkboxes` answer is asked about (`eq` and
`in` compare the whole value, so neither can say "this box is among the ticked ones").

**One engine decides, and the server runs it.** `formState(form, answers)` in
`folio/core` answers which questions are asked, which are required and which sections
are shown. It is pure and React-free, so the same function runs on the submit route,
inside `formLayout` and in your own client code, and a browser is never the
enforcement. Pass it the compiled `ResolvedForm` you were handed; `answersFrom(form,
formData)` turns a `FormData` into the answers it wants.

**Evaluation is ordered.** Questions are walked in the form's order. A `showIf` may
name only questions *above* it, and sees only the answers of questions that were
themselves asked (a question that was not asked reads as absent, so `ne` against one
is true: "show B if A is not `x`" shows B when A was itself hidden). A `requireIf` is
evaluated afterwards against every asked question, so it may name any other question:
`email.requireIf = { field: 'phone', isSet: false }` and the reverse is "at least one
of the two", with no cycle. The builder offers exactly the operators a question's kind
can answer: `select` and `radio` take `eq`, `ne`, `in` and `isSet` over their options;
`checkboxes` take `includes` and `isSet`; a `checkbox` takes `eq` true or false; a
`number` takes the four over numbers; the text kinds over short strings. A `file` or a
`statement` cannot be the source of a rule.

**The no-JavaScript contract.** `formLayout(form)` with no answers shows every
question and section, every cell `shown`, and `cell.required` is the descriptor's
`required`, which is **"required unconditionally"** (a question that is only
conditionally asked or required compiles to `required: false` plus a `requireIf`). So
a host that renders `required={field.required}` with no script never blocks a visitor
on a question they could not reveal, and the server works out which questions applied
from what was posted.

**What the server does.** A required question that was not asked never blocks the
submission. An answer posted for a question that was not asked is dropped, not
stored, and so is a file uploaded for it (it is never written to the bucket, and one
over its size cap does not refuse the submission). The response records the names of
the questions it was never asked as `unasked` (also on the `submitted` hook's
`response`), which the responses table shows as `not asked` and the CSV as `(not
asked)`. That is a third state beside an answer and `—`, which means "no answer
recorded": a blank optional answer still stores no key.

**A hydrating host** renders `formLayout(form)` on the server and on its first
client render, then switches to `formLayout(form, answers)` after mount with the
answers it collects on every change. Folio ships no binding for that yet.

**Accessibility.** Revealing one question after an answer works well for screen
reader users. GOV.UK's research found that revealing several loose questions tests
poorly, which is what [sections](#sections) are for: reveal the group, not each
question.

### Sections

A section is a heading (`label`, optional `help`) over a run of consecutive questions,
optionally with its own `showIf`. One condition hides the whole group: the questions
inside are not asked, not required and not stored, and all of them are listed in
`unasked`. Sections live in the form's `layout` (`forms.layout`, at most 20) and a
question joins one with `section`. Members are contiguous, so `form.fields` is still the
one flat array in the form's order and the CSV, `folio_invalid` and the validator never
learn that sections exist. A section boundary breaks a row.

`formLayout` groups rows under each section (`view.sections[n].section` is the
`ResolvedFormSection`); render it as a `<fieldset>` with a `<legend>`. A section's
`showIf` may name only questions above its first member. With answers, a section whose
condition fails, or that has no rows left, is removed.

A question's `hold` keeps its place as `shown: false` when it is not asked, so its
row-mates do not widen. It is layout, like `beside` and `grow`.

### Steps

A step is a page of a long form. Steps live in the same `forms.layout` as sections
(`layout.steps`, at most 20), each with a `name`, a `label`, an optional `help` and an
optional `showIf`, and a question joins one with `step`. **When a form has steps, every
question is on one**: a save that leaves a question without a step is refused. Members
are contiguous and the steps follow the order of `form.fields`, so the flat array, the
CSV, `folio_invalid` and the validator never learn that steps exist. A section cannot
span two steps, a step cannot hold only `hidden` questions, and the first step cannot
have a `showIf`.

A step's `showIf` is evaluated against the answers on earlier steps, and may name only
a question above its first member. When it fails, the whole step is unreachable: every
question on it is not asked, not required and not stored, and all of them are listed in
`unasked`. A required question on a conditional step therefore compiles as not
unconditionally required (`required: false` in the descriptor), exactly like a question
under a conditional section. A `requireIf` on a stepped form may name only a question on
the same step or an earlier one.

`ResolvedForm.steps` and `ResolvedFormField.step` appear only on a stepped form, and
`formLayout(form, answers)` returns `view.steps`: one `{ step, sections }` per rendered
step, or a single `{ step: null, sections }` for a form without steps, so a host can
always iterate it. With answers, a step that is unreachable, or that has no asked
question left, is removed. `view.sections` is still every section, flat.

**Without JavaScript a stepped form is one page, and there is no POST per step.** The
server holds no half-finished submission: one native POST carries every answer, the
server re-evaluates the conditions, and a refusal comes back as one redirect naming the
fields. That keeps the thank-you and refusal pages cacheable and puts nothing personal in
a URL. Steps are a presentation the hook adds after hydration (below); a host that
ignores them renders a stepped form as one long page, which works. GOV.UK's guidance is
one thing per page, so split by topic rather than by length, and keep a step to a
handful of questions.

The builder splits a form at any question (**Start a step here**), merges two steps,
reorders them with the arrows and removes one. A save is refused if it would make the
form invalid where it was valid before, for example a required action input mapped onto
a question on a conditional step.

### Prefill

A question can opt in to the page's query string with `prefill: 'query'`:
`/contact?area=safari` seeds the `area` question. Only opted-in questions are read,
so a link cannot put words into any text box on the site's own form.

```tsx
import { prefillAnswers } from 'folio/core'

const seed = prefillAnswers(form, { query: url.search, values: { email: member.email } })
// { area: 'safari', email: 'member@example.com' }
```

A value that is not a declared option, not a number, or not a real day is dropped.
`values` is your own map (a signed-in member's email), wins over the query, and applies
to any question because you chose it. `file` and `statement` are never prefilled.
Seed each input's default value from the result; do not pass prefill to `formLayout`
on a no-JavaScript render. A prefilled page is its own cache entry per query string
(`cacheKeyFor`). **`prefillAnswers` never seeds from a parameter `cacheKeyFor` strips**
(`utm_*` and the click identifiers such as `gclid`): a render seeded from one would be
cached under a key that ignores it, and the next visitor would get the first one's
value. Read those on the client. The `values` map is not affected, because you chose it.

### The `folio/form` hook

`useFolioForm` (`folio/form`) is optional, headless and React-only. It owns the state a
form needs in the browser, and gives you prop-getters to spread onto your own markup.
Folio still ships no component and no CSS. The form must stay a plain `<form>` posting
to `form.action`: with the hook absent or failing, a native POST works and the server
decides.

```tsx
import { useFolioForm } from 'folio/form'

function Enquiry({ form }: { form: ResolvedForm }) {
  const f = useFolioForm(form, { search: location.search })
  return (
    <form {...f.formProps()}>
      {f.hidden.map((h) => <input key={h.name} type="hidden" {...h} />)}
      <input className="decoy" {...f.honeypotProps()} />

      {f.problems.length > 0 && (
        <div {...f.summaryProps()}>
          <h2 {...f.summaryTitleProps()}>There is a problem</h2>
          <ul>
            {f.problems.map((p) => (
              <li key={p.name}><a {...f.problemLinkProps(p)}>{p.message}</a></li>
            ))}
          </ul>
        </div>
      )}
      {f.status && <p {...f.statusProps()}>{f.status.message}</p>}

      {f.layout.steps.map((group, i) => (
        <div key={group.step?.name ?? i} {...f.stepProps(group)}>
          {group.step && <h2 {...f.stepLabelProps(group)}>{group.step.label}</h2>}
          {group.sections.flatMap((s) => s.rows).flatMap((r) => r.cells).map(({ field }) => (
            <div key={field.name}>
              <label {...f.labelProps(field)}>{field.label}</label>
              <input {...f.controlProps(field)} />
              {f.errorFor(field.name) && (
                <p {...f.errorProps(field)}>{f.errorFor(field.name)?.message}</p>
              )}
            </div>
          ))}
        </div>
      ))}

      <button {...f.backProps()}>Back</button>
      <button {...f.nextProps()}>Next</button>
      <button {...f.submitProps()}>{form.submitLabel}</button>
    </form>
  )
}
```

A real form switches on `field.kind` (a `select` takes its options, a `radio` or
`checkboxes` question uses `groupProps` and one `controlProps(field, option)` per
option, a `statement` has no control and `hidden` questions arrive in `f.layout.inputs`);
the demo's `contact.tsx` is a complete one.

**Inputs are uncontrolled.** The hook reads the DOM form through a `FormData` and the
same `answersFrom` the server runs, so what it holds is what a native POST would send.
`controlProps` gives the id, `name`, `required`, `aria-invalid` and `aria-describedby`,
and the prefilled `defaultValue`, from the query string and your `values` map.

**Hydration.** Until mount the hook renders exactly what a server render does: no
answers, every step visible, no `noValidate`. After mount it switches to the evaluated
layout, so a hydrated stepped form shows one step and the others disappear. That costs a
flash from one long page to one step. Do not hide steps with CSS before `f.stepped` is
true: without JavaScript that would hide the questions with no way to reach them.
`stepProps` hides the steps that are not current, and only once the hook has mounted.

**Merge your own `style` with `stepProps`.** A hidden step comes back with `hidden` and
`style: { display: 'none' }`; spreading it after your own `style` replaces yours, so
merge them (`style={{ ...mine, ...sp.style }}`) when you set one.

**The error summary, the status and the step heading follow the GOV.UK error-summary
pattern.** A refusal moves focus to the summary (`role="alert"`, labelled by its title),
each entry links to its control and, on a stepped form, first returns to the step that
holds it. The status container (`role="status"`, or `alert` for a failure) takes focus
after a round trip that is not a field refusal. After a step change, focus moves to the
new step's heading.

**Transport.** The default is `fetch`: the hook posts the form itself, a `422` becomes
the summary with every answer kept, and `onSubmitted` receives the response id. Choose
`transport: 'native'` when you want the browser's own POST and the 303 (a cached
thank-you page, a host that handles the redirect): the hook validates on the client
first and lets a valid form go. Under `fetch` the `pending` flag disables `submitProps`.

**Turnstile.** The hook counts requests in `f.attempt`. A Turnstile token is single use,
so remount the widget with `key={f.attempt}`, and reset any "captcha passed" gate the host
holds on the same change.

**Messages.** `messages` replaces the hook's default text per status (`invalid`,
`closed`, `rate`, `verify`, `error`, `refused`) and per field refusal
(`fields: { required: '…' }`). It replaces a host's own map; the defaults are
`DEFAULT_STATUS_MESSAGES`, which the submit route's texts now come from too. For a
`refused` result the text is the form's `refusals[reason]` first, then the action's
`error` text, then `messages.refused`. For every other status a `messages` entry wins
over the server's reply text, which is only Folio's default sentence.

**Degradation.** Every engine call sits in one `try`. A descriptor the engine cannot
read, or any throw, makes the hook log to the console, set `f.degraded` and fall back to
the server render, so the form is still a working native `<form>`.

**Navigation.** `f.steps` lists every step with `reachable`, `complete`, `available` and
`current`; `next()`, `back()` and `goTo(name)` move between them. Going forward is
refused (and the summary focused) unless every earlier available step is complete;
backward is always allowed. Which steps are shown is recomputed on every change, so
answering `kind: company` can add a step ahead of the visitor.

**Migrating from a hand-written form.** A hand-written form usually parses
`folio_status` and `folio_invalid` from the URL, keeps its own map of status texts,
calls `formLayout(form)` with no answers, and marks invalid inputs by hand:

```tsx
// before
const p = new URLSearchParams(location.search)
const bad = (p.get('folio_invalid') ?? '').split(',')
return (
  <form method="post" action={form.action}>
    {form.fields.map((q) => <Q key={q.name} q={q} invalid={bad.includes(q.name)} />)}
    {p.get('folio_status') === 'rate' && <p>{MESSAGES.rate}</p>}
  </form>
)

// after
const f = useFolioForm(form, { search: location.search })
return (
  <form {...f.formProps()}>
    {f.layout.sections.map(/* rows and cells as before, with controlProps */)}
    {f.status && <p {...f.statusProps()}>{f.status.message}</p>}
  </form>
)
```

Drop the URL parsing, the message map and the invalid bookkeeping, spread the
prop-getters onto your own components, and keep your markup and class names. The
conditions are evaluated in the browser from then on, so a question that does not apply
disappears as the visitor types, and the server still decides.

### Options from a source

A `select`, `radio` or `checkboxes` question can take its choices from a list instead of
typing them. An editor picks the source in the form builder: **Published documents** (the
built-in `content` source) or a host source you registered under `forms.sources`
([configuration](configuration.md#forms-folioformsenv)).

**Published documents.** The editor names one `page` or `record` type and may narrow it
with `where` filters on the type's indexed fields and an `order`. The list is the
published documents of that type in the form's site chain, labelled by the type's title
field. A visitor's choice is stored as the **story id**, so `?trip=<id>` seeds the question
through `prefill: 'query'` like any option value, and an id that is not in the list is
dropped. Nothing is loaded or cached for it: it is resolved on the pass a `collection` field
already uses, and the page carries a `type:<name>` tag, so publishing, retitling or
unpublishing a document purges every page showing it. A question whose list is empty and has
no typed options is not asked (the response lists it in `unasked`).

**Typed options still work beside a source.** They come after the sourced entries and win a
value collision, so `Any trip` can sit under the list.

**Labels.** A story id is no use to whoever reads the enquiry, so the response stores the
label the visitor read, in `optionLabels`. Responses show the label with the raw value
muted beneath it, and the CSV puts the label in the question's column and the stored
value in a following `<name>:value` column. A response taken before the feature has
`optionLabels: {}` and shows the raw value. A `submitted` hook gets `optionLabels` too.

**Two registries, and what each exposes.** A form question names a source under
`forms.sources`. A document field (`select({ optionsFrom })`, below) names one under
`optionSources`, or under `forms.sources` too: `optionSources` is for fields only, and **no
form can list it, preview it or publish it**. That is the reason there are two keys.
`forms.sources` is listed to every signed-in reader by `GET {base}/api/forms/registry`,
previewed with settings an editor chose by the form builder, and rendered to anonymous
visitors on a published form; a source you register under `optionSources` appears in none of
those and runs only with the settings your schema declares. A source also under
`forms.sources` keeps that exposure whether or not a field names it, and an id in both keys
makes `createFolio` throw (one `option_lists` row per source id). Both registries accept
`lookup(values, input, env)`, which labels values no longer in the list for the admin
(next section).

**Host sources.** Folio calls your `load` for you, never while rendering. A page reads the
last good list from `option_lists`. Editors see your sources through a signed-in route
and the builder previews the list, with its status and any failure category.

**An outage.** The rule is in one sentence: *a submission is checked against the last list
that loaded, and is refused only if the list has never loaded.* A vendor that is down
leaves the last good copy in place; a never-loaded list compiles as `unavailable` (the
typed extras only), the page is not edge-cached (`reader.page()` answers `no-store`;
check `hasUnavailableOptions(resolution)` if you build headers yourself), and a submission
that answers or requires that question gets `503 source_unavailable`. Anything else on the
form still submits. Editors see the failure category on the question, never the vendor's
message.

**The purge-entrypoint caveat.** A list that changes (or loads for the first time) purges
the `source:<id>` tag, twice, the second 25 seconds later. A purge is scoped to the
entrypoint that issued it, so the background refresh and the cron must run through the
entrypoint you cache on, as for `runSchedules`. Without
`folio.refreshOptionSources(env, { waitUntil })` in `scheduled()`, a list refreshes only
on saves and submissions, so a list nobody saves or submits to goes stale on the page.

### A document field that takes its options from a source

`select({ optionsFrom: { source: 'products', settings: { collection: 'tees' } } })` makes a
field's choices the host's own list, so an editor picks "Classic tee" and never pastes an
id, and an agent writing the same page cannot store a product the shop does not have.

```ts
const productPage = defineBlock({
  name: 'productPage', label: 'Product page',
  fields: {
    title: text({ indexed: true }),
    // The stored value is the source's `value`, the shop's own id.
    product: select({ label: 'Product', optionsFrom: { source: 'products' }, indexed: true }),
  },
  render: ({ product }) => <ProductHero id={product} />,   // `product` is "prod_8812"
})

createFolio<Env>({
  …,
  optionSources: {
    products: {
      label: 'Products',
      load: async ({ settings, signal }, env) => (await shop(env).products({ signal })).map((p) => ({ value: p.id, label: p.name })),
      // Optional, admin only: a label for a stored id the list no longer offers.
      lookup: async (ids, _input, env) => (await shop(env).byIds(ids)).map((p) => ({ value: p.id, label: p.name })),
    },
  },
})
```

- **Stored: the host's id**, exactly what a static select stores, so `content_index`,
  `fieldValue`, `dataOf`, the v1 nested shape and migrations are unchanged. With
  `indexed: true` the id is queryable: `folio.query({ type: 'product-page', where: [{ field: 'product',
  op: 'eq', value: id }] })` finds the editorial page for a product. Ordering by the field orders
  by id, not by label.
- **Rendered: the id only.** `resolveValue` is unchanged and a block's `render` receives
  `"prod_8812"`. Rendering the product is yours, because you own the data; a render that read
  labels from `option_lists` would add a read and a cache tag per page for something you
  already have. So a changed list never purges a page.
- **The type is `string`.** A sourced select defaults to empty, never to its first typed
  option. `options` beside `optionsFrom` are typed extras: they come after the sourced list and
  win a value collision. `translatable` is refused.
- **Checked at construction**: a source in neither registry, `content` (use `reference({ types })`),
  a setting the source does not declare or of the wrong kind, a `select` setting outside its
  options, `translatable`, a default that is not a typed extra, `optionsFrom` on another kind,
  and a sourced select as the `gate` field.
- **The list is the cached `option_lists` list**, with spec 37's TTL, lease and last-good rule:
  the cron (`folio.refreshOptionSources`, keep it in `scheduled()`), the admin and a content API
  write refresh it, and it is never pruned while a schema names it. The cap of 500 options stays;
  narrow a larger catalogue with settings, for example one field per collection.
- **The admin** offers the list in the inspector. A stored value the list no longer has is kept
  and shown (as its `lookup` label, else the raw id) with "No longer offered by Products", and a
  list that never loaded is a disabled control with the failure category and a Retry. Past 20
  options a filter box narrows the list. `lookup` is asked only about values the open document
  already stores, at most 20 per open, and is never cached, so make it answer only what a viewer
  of the document may see.
- **Writes are checked** (`PATCH /documents/:id/fields`, `PUT /documents/:id/content`, `POST /documents`,
  so `patch_fields`, `write_content` and `create_document`): a value in the last good list (fresh or
  stale) or a typed extra or `""` passes, anything else is `400 bad_request`, and a list that has never
  loaded is refreshed (up to 10 seconds) and then `503 unavailable`, because failing open would let a
  token store any string. Only values a write *changes* are checked, so a merge payload that hands back
  a stored retired id is not refused. The admin's keystrokes and publish are not checked: the picker
  offers only listed values, a product archived after a page was written must not block an unrelated
  publish, and `check_document` reports the drift (`option-not-offered`, `option-list-unavailable`).
  `GET /api/v1/options/:block/:field` and the MCP tool `list_field_options` answer what a field offers.

`reference` is deliberately not extended: it means "a Folio story" and writes `content_refs`, is
fenced to the chain and resolved two hops deep, none of which an external id has. Several products in
order is a block list: a `blocks` slot allowing one block whose only field is the sourced select keeps
the editor's order.

### The two hidden inputs, which nothing else will tell you about

`form.hidden` is a list of `{ name, value }` and **a host emits it verbatim**. Two
names appear in it, both in Folio's reserved `_` namespace:

| Input | What it carries | When it is there |
| --- | --- | --- |
| `_folio_page` | The path this render was served at, through the host's own `route`. It is what the 303 comes back to and what is stored as the response's `page` — host-supplied rather than sniffed from `Referer`, which is stripped and forged often enough to be a lie. | Whenever the render knows its page. |
| `_folio_locale` | The locale this page was rendered in, recorded on the response. | Only on a localised render — a source-locale submission stores `''`, the convention `content_index` already uses. |

Neither is ever stored as an answer. **`_` is Folio's namespace**: the builder
refuses a question whose slug starts with it, so a submitted key can never collide
with one of these. Everything else a real browser sends that the form did not
declare — the submit button's `name`, whatever a password manager injected, a
captcha widget's own input — is **dropped silently**: not stored, not counted, not
an error. A host that wants to pass its own value (a campaign id, a source)
declares a `hidden` question for it, and it is then validated, stored and exported
like any other answer.

### The honeypot

`form.honeypot` names one decoy input. Render it, and keep it off-screen with
`position: absolute; left: -9999px` rather than `display: none` — a bot that reads
the stylesheet skips a hidden input and fills a visible one. `tabindex="-1"`,
`autocomplete="off"` and `aria-hidden` keep it away from people.

The name is minted deterministically from the form's id out of a fixed pool of
plausible-looking names (`company_website`, `fax`, `middle_name`, …), never
something like `_hp` that a competent bot would skip. It is stable per form, so a
page cached for a week and the live route always agree on which input is the
decoy, and the builder refuses a question whose slug collides with it. A
submission that fills it is answered **exactly like a successful one** — a minted
id and a `folio_status=ok` — and stored nowhere.

### Submitting

```
POST {base}/f/frm_<12 hex>
```

The action names the form's **id**, never its slug: it is baked into HTML that is
cached for a week, so renaming a form must not break it. The route is on the bare
mount beside `{base}/asset/:key`, not under `{base}/api`, because a browser
navigates to it.

| Request | Success | Refusal |
| --- | --- | --- |
| `content-type: application/json`, or an `accept` that prefers it | `200 { ok: true, id }` | `422` (or `409`/`429`/`403`) `{ error: { code, message }, fields: { email: 'required' } }` |
| anything else — a real `<form>` | `303` to the target below | `303` with `folio_status=` |

The 303 goes to the form's `redirectTo` when it sets one and the submission
succeeded, otherwise back to the page it came from (`_folio_page`, then
`Referer`, both through the same same-origin check that stops a redirect
parameter becoming an open redirect). It is a **303** rather than a 302 so the
follow-up is a GET whatever the browser would otherwise have done, and a refresh
on the thank-you page does not re-post.

It carries at most four parameters: `folio_status` (`ok` | `invalid` | `closed` |
`rate` | `verify` | `refused` | `error`), `folio_form` (the form's slug, so a page carrying two
forms can tell which one answered), `folio_invalid` (a comma-separated list of
field names, never their values) and, with `refused`, `folio_reason` (an
`<action>.<code>` identifier from code, rendered by lookup in `form.refusals`; see
[Form actions](#form-actions)). **No submitted value, no response id and no
visitor identifier ever reaches a URL** — a URL is a cache key, a `Referer`, a
history entry and a log line at once. The good half of that rule is that
`?folio_status=ok` names nothing personal and is therefore an ordinary cacheable
page: the host renders `successMessage` from the descriptor, the edge caches it,
and the next person to submit gets a hit.

The round trip's vocabulary is shared code: `readSubmitStatus(form, search)` and the
`SubmitStatus` type from `folio/core` read the parameters above (and refuse a
`folio_invalid` that names a question the form does not have), and `statusLocation` writes
them. A host that does not use the `folio/form` hook can still read the status with one
call rather than parsing the URL.

### Abuse controls

```ts
const folio = createFolio<Env>({
  // …
  forms: {
    // Receives the raw body, before undeclared keys are dropped, because the
    // token's name belongs to your widget and Folio does not know it.
    async verify({ req, body, form }, env) {
      return await turnstile(env, body['cf-turnstile-response'] ?? '')
    },
    // Per IP-hash per hour. Default 10, valid 1–100, and 0 disables it.
    ratePerHour: 10,
  },
})
```

Three controls, and each is chosen for surviving a page that has been cached for a
week. The **honeypot** above. **`verify`**, a host function: Folio holds no key,
calls no third party, keeps no vendor list and has no timeout policy for anybody to
disagree with. It **fails closed, including when it throws** — the opposite posture
to a hook, because a hook runs after a write and must never undo one, while
`verify` runs before and its whole job is to refuse traffic nobody can vouch for. A
captcha that opens on error is decorative. Omitting the key entirely is the whole
of "this site does not verify anybody".

A signed nonce with a minimum fill time is the standard answer and cannot work
here: a cached page hands every visitor the same token issued at the same moment,
so "was this filled in under two seconds" is a question about when the page was
*rendered*, and any TTL on the token rejects genuine submissions from the cache's
own lifetime. An idempotency key in the descriptor fails identically.

The **rate limit** counts `sha256(ip : form_id : hour)` over a rolling window. The
raw address is never stored; including the form id makes the same visitor
unlinkable across two forms on one site, and including the hour bucket means the
value stops being computable from an address as soon as that hour passes — it
expires by construction rather than by a sweep. Like the sign-in limiter it is a
partial answer and says so: it bounds a script, not a botnet.

### Files

A `file` question needs the `media` binding. Without it the builder refuses to add
one and the submit route answers `unsupported` naming the binding, the same legible
refusal `media`, `images` and `browser` already give elsewhere.

Uploads go into that same bucket under a **`sub_` prefix** and no `assets` row is
written, so a stranger's attachment never appears in the media library — and
`{base}/asset/:key` *physically cannot* serve one, because its parameter is
anchored to `^ast_[0-9a-f]{12}-…` and a `sub_` key is refused by the validator
before a handler runs. Reading one back is
`GET {base}/api/forms/:id/responses/:rid/file/:name`, behind the responses gate,
always `application/octet-stream` and always an attachment however the bytes
sniffed: these came from a stranger, and there is no case for rendering them in a
browser tab.

Two narrowings worth knowing before you promise a client something. An `images`
question accepts JPEG, PNG, WebP and GIF and **refuses AVIF and SVG**. And a file
whose bytes match nothing recognised is **refused rather than stored** — the check
is on the leading bytes, never on what the part claimed, so a PDF renamed `.txt` is
accepted and a bespoke binary with a `.pdf` name is not. Per question you get an
`accept` from a fixed menu (`documents` | `images` | `both`) and a `maxBytes`
clamped to 20MB; the whole form's cap is the sum of its questions' caps plus a
fixed text allowance, and that is what the request body is read against.

### Reading them back

Building a form is `editor`. Reading responses is `publisher` (plus a `forms:read`
scope for a token). Exporting and deleting are `admin`: a table on a screen is one
publisher reading enquiries, a file is a copy of every stranger's answers leaving
the building.

```
GET {base}/api/forms/:id/responses.csv
```

Streamed, honouring the same filter the table is showing, and **five metadata
columns come before the answers**. They are Folio's names, not the form's:

| Column | What it is |
| --- | --- |
| `_submitted_at` | When it arrived, ISO 8601 in UTC |
| `_response_id` | `res_<12 hex>` |
| `_version` | The form version this response was validated against |
| `_locale` | The locale it was submitted in; `''` on a single-locale site |
| `_page` | The path `_folio_page` carried |

They are in the reserved namespace for the same reason the hidden inputs are: a
friendlier header (`Submitted at`) would have relied on nobody ever naming a
question that, and `_` makes the collision unrepresentable.

After them comes the exact union of every key ever submitted — the form's current
questions first, in the form's order, then retired keys, sorted. A current question
a given response never answered renders `—` rather than an empty cell, because
"this did not exist yet" and "they left it blank" are different facts. **Every cell
beginning `=`, `+`, `-` or `@` is prefixed with an apostrophe** — and so is one
beginning with a tab or a carriage return, which Excel skips over before it looks
for a formula — because CSV formula injection is not hypothetical for a surface
whose entire input is strangers, and the file leads with a byte order mark so Excel on Windows reads it
as UTF-8 rather than as the machine's code page.

**Retention is manual, and nothing will remind anyone.** There is no
`retentionDays`, no sweep and no host obligation: a response goes when somebody
deletes it — singly, in bulk over a selection, or with the form. What Folio adds
itself expires anyway (the IP hash stops being computable after an hour), so what
accumulates is what the visitor typed, which is what they meant to send. The
responses screen shows the age of the oldest row so the surface that would display
the symptom does. Adding a retention window later is one column, one statement and
one call.

### Forwarding a response

```ts
hooks: {
  submitted({ form, response, files, env, waitUntil }) {
    waitUntil(sendToCrm(env, form.name, response.data))
  },
}
```

For anything that needs a delivery log, retries or a visitor-facing refusal, use
[Form actions](#form-actions) instead; `submitted` is the unlogged, unretried hook.

**This is the entire programmatic surface for responses**: there is no `/api/v1`
route, no MCP tool and no in-process reader, deliberately. It fires after the row
has committed and only for a row that was actually written — a submission that
filled the honeypot fires nothing, and a double-click that collapsed into the
identical submission from thirty seconds ago fires once, which is what stops a CRM
seeing the same lead twice. `actor` is always `null`, unlike every other hook: the
route is unauthenticated and the answer is a stranger's, so attributing it to
whichever editor happened to be signed in in that browser would be a lie.

### Form actions

`hooks.submitted` forwards a response and forgets it. When a submission has to reach a
CRM, a booking system or a mailbox, and somebody has to know when it did not, register
an **action** instead. A host writes it once; a publisher attaches it to a form.

**For the developer.** Register actions per brand under `forms.actions` (the
[configuration reference](configuration.md#forms-folioformsenv) has the full example)
and write each with `formAction`. An action declares:

- `inputs`: what it needs, by kind (`text`, `email`, `number`, `boolean`, `list`,
  `file`), each required or optional;
- `settings`: what a publisher fills in per form, drawn with the same controls as block
  fields;
- `codes`: the reasons a `check` may refuse with; and
- a `check`, a `deliver`, or both.

A `check` runs before the response is stored, is a read with no side effects, and can
refuse the visitor with a code. If it throws or runs out of time it refuses the visitor
with the action's `error` code: it fails closed. A `deliver` runs after the response
has committed, never changes what the visitor is told, and is attempted again with
backoff, up to eight times, by the `folio.runSchedules` call in your `scheduled()`
handler. It receives `ctx.key`, an idempotency key stable across retries, so use it
against a vendor that accepts one.

A refused attempt counts against `ratePerHour`, and a check's verdict is visible to
anyone who can post, so a code that reveals something about a person (`duplicate`)
belongs behind `verify`. To skip a delivery off production, compare `ctx.host` and
return `{ skipped: 'Not a production host' }`.

**For the publisher.** In the form builder, **Actions** lists what the host provides.
Attaching one asks for three things:

1. **Mapping.** Each input the action needs is mapped to one of the form's questions.
   Folio will not save an action whose required input has no question, and it will not
   let you delete, retype, make optional or make conditional a question an action reads.
   Renaming a question moves the mapping with it.
2. **Settings.** Whatever the developer exposed. They are visible to anyone who can read
   the form, so they are not the place for a key.
3. **Messages.** For each code a check can refuse with, the text the visitor reads, per
   language. Left empty, the developer's default is used. The implicit "Could not
   process" code covers a check that failed.

Changing where responses go needs **publisher** access, not editor.

**Reading deliveries.** Responses shows each action's outcome against the response:
*Delivered*, *Skipped* with the action's own reason, *Failed*, *Queued* or
*Retrying (3 of 8)* while attempts remain, or *Cancelled* (the action was removed from
the form). A failure shows a category, such
as "The action threw an error. Details are in the Worker's logs." The text of a thrown
error is never shown to an editor, since a vendor URL can carry a key; it goes to the
Worker's log with the response id. **Retry** sends a failed, skipped or waiting delivery
again now, with the form's current settings and the mapping as it stood when the visitor
submitted, and shows the result. A delivered row cannot be retried, because resending a
lead the other system already holds makes a duplicate, and a response submitted before
the current mapping cannot be retried either.

**Needs attention** is the badge on a form in the Forms list, and the banner above its
responses, when an attached action has a problem: its code is no longer registered, its
mapping is incomplete, or deliveries have failed. A banner also says when retries are
not running, which means your Worker has no cron calling `folio.runSchedules`. The
problem never locks the form; a checking action with a broken mapping refuses visitors
until a publisher remaps it, and the banner says so.

Attachment is forward-only. A response is delivered only to the actions attached when it
was submitted, and deleting a response deletes its deliveries.

### Two things about the cache

A structural save fires `formChanged`, and Folio's own internal hook purges
`form:<id>` — every cached page that rendered this form. That is what makes the
live-edit model fair: without it, a page cached for a week would go on handing
visitors markup for the old shape, and if the form gained a required field every
one of them would submit something the live form refuses and see an error they
could not possibly fix. With it, the window is the purge latency rather than the
TTL.

**Any other save purges the same tag, without becoming that event.** A label, a
help text or a layout share (`beside`/`grow`) changes nothing `shapeOf` counts, so
none of them bump `version` or fire `formChanged` — but a cached page still shows
the old label or the old row, so the save purges `form:<id>` anyway, straight
from the route rather than through the event. A host listening for `formChanged`
never hears about one of these: that event's payload promises "the version this
save bumped to", and a save that bumped nothing is not what it exists to
announce.

**It inherits the cross-entrypoint trap** described under [Caching](#caching): a
purge issued from one `WorkerEntrypoint` does not touch what another one cached. A
host that serves pages from one entrypoint and takes its admin writes on another
purges an empty namespace and goes on serving stale markup for the form's whole
TTL, silently. Route the writes through the entrypoint that does the caching.

The submission itself is never a cache concern: the first rule of the cache
verdict is that anything other than `GET` or `HEAD` bypasses, so a form POST is
never stored and never served from a cache.

## Hooks

Folio needs no webhooks. Payload, Strapi, Contentful and Storyblok all give a host
an HTTP callback for "something changed" — a shared secret, a retry queue, a
delivery log — because the host and the CMS are different processes. Here they are
the same Worker, so a hook is a typed function call, not a round trip to yourself:

```ts
const folio = createFolio<Env>({
  blocks, types: [{ name: 'page', label: 'Page', kind: 'page', root: 'page' }],
  // `space` is optional; without it the editor loses cross-story presence and
  // live tree updates and nothing else. See "Live collaboration" below.
  bindings: (env) => ({ db: env.DB, story: env.STORY, space: env.SPACE }),
  hooks: {
    published({ story, env, waitUntil }) {
      waitUntil(notifySlack(env, `Published: ${story.path || '/'}`))
    },
    async unpublished({ story, env }) {
      await notifySlack(env, `Unpublished: ${story.path || '/'}`)
    },
  },
})
```

**A cache purge is the obvious first hook, and it is deliberately not the example** —
because Folio does it for you now. See [Caching](#caching): the purge set is derived
from Folio's own internals, so it is an *internal* hook rather than something every
host reimplements. What a host must never write here is `caches.default.delete()`
keyed on `story.path`: that delete is per-colo, so the hook's own data centre stops
serving the old page and every other one carries on until its TTL. It reads as
invalidation without being it.

Thirteen events, each after its write has already committed: `published`,
`unpublished`, `pathsChanged` (a rename or move — the only one that knows both the
old and the new path), `created`, `deleted`, `checkpointed`, `updated` (a row's
title, slug, parent or position — a **title-only** patch changes every page that
links to this one and fires no `pathsChanged`, by design), `migrated`, `reindexed`,
`redirectsChanged`, and the two a form adds: `formChanged` (a structural save,
which is also what purges the pages rendering it) and `submitted` (see
[Forms](#forms)). The thirteenth, `siteChanged`, fires only on a deployment with
`sites`, when a site or group is created, edited or deleted. Every payload carries
`site` (the owning scope, `default` without `sites`) and, when the event purged
anything, `purge` (exactly what Folio asked Workers Cache for), which a headless
host forwards to its front end; see [Headless front ends](#headless-front-ends).
There is no `before` hook and no way to
veto or rewrite a publish: a hook that could reject one would have to run inside the
atomic batch, which is exactly the failure that batch exists to prevent. A throwing
hook is caught and logged with the event name — a broken integration never stops an
editor from publishing — and every hook rides `waitUntil` by default, so it never
delays the response; a cache purge that must land before the next read opts in with
`await: ['published']`. Not delivery-guaranteed: at most once, no retries, no
ordering between hooks. A host that needs that writes one line to a Cloudflare Queue
inside the hook, which is the right tool for it.

## Extending the admin

A host that runs a shop (or a booking system, or a members' directory) on the same Worker as
Folio needs screens of its own: orders, stock, discounts. Folio does not run host code inside
its admin bundle, and it does not host-define field kinds. It has four narrow extension
points instead: `folio.editor()` ("Your own routes behind Folio's sign-in", under Auth),
**host pages**, **sourced selects** ("Options from a source", under Forms) and **linked-data
panels**. This chapter is the first and the last of those; each is additive and a host that
declares none of them is unchanged.

### Host pages

`admin.pages` lists screens your own Worker serves. Folio puts each in its sidebar and shows it
inside the admin's chrome, in a same-origin `<iframe>` of your route, so an operator moves from
a product page to its stock without a second login, a second tab or a second look.

```ts
createFolio<Env>({
  …,
  admin: {
    pages: [
      { id: 'orders', label: 'Orders', path: '/admin/orders', role: 'editor', group: 'Shop', icon: 'receipt' },
      { id: 'discounts', label: 'Discounts', path: '/admin/discounts', role: 'publisher', group: 'Shop', icon: 'percent' },
    ],
  },
})
```

| Key | Meaning |
| --- | --- |
| `id` | `/^[a-z][a-z0-9-]{0,31}$/`, unique. The admin route is `{mount}/host/<id>`. |
| `label` | The sidebar label and the first crumb. 1 to 40 characters. |
| `path` | Your route, on the admin's origin: starts with `/`, not `//`, no `?` or `#`, no trailing `/`, not `{basePath}` or under it, and no page's path a prefix of another's. |
| `icon` | `window` (default), `receipt`, `box`, `tag`, `stack`, `percent`, `people` or `chart`. |
| `role` | The minimum role. Default `viewer`. |
| `group` | A sidebar heading, in first-appearance order. Pages with none sit together after the groups. |
| `scope` | `deployment` (default): the data belongs to no site and the role is the `*` grant. `site`: the data is per site, the frame gets `folio_scope` and the role is the effective role on it. Needs `sites`. |
| `brands` | With `brands`, on a `site` page only: shown and admitted only under a scope of these brands. |

At most 20 pages. `createFolio` throws, naming the key, for a bad or duplicate id, a path that
breaks a rule above, nested paths (a frame's location has to map to exactly one page), an unknown
icon or role, `scope: 'site'` without `sites`, `brands` without `brands` or on a `deployment` page
(it would be drawn in the sidebar and enforced nowhere), and **any page under `auth: 'open'`**,
where `editor()` answers `null` and every page would refuse everyone.

**The sidebar is an affordance; your route is the authority.** Gate every request the page
makes, including `POST`s and the JSON endpoints it calls:

```ts
const gate = await folio.requireEditor(req, env, { page: 'orders' })
if (gate instanceof Response) return gate
const { editor, headers } = gate
return new Response(html, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } })
```

`{ page }` enforces what the page declares: the role, and for a `site` page the scope (read from
the `folio_scope` query parameter, else the `x-folio-scope` header, and checked against the
registry before any role is computed) and its `brands`. An unknown id throws. **Send the
`headers` you are handed.** They are `frame-ancestors 'self'`, `private, no-store`, `nosniff` and
`same-origin` referrer policy, and a route that discards them is framable by a same-site sibling
(`www.example.com` framing `cms.example.com`), because `SameSite=Lax` still sends the cookie there.
Serve the page on the admin origin: with `sites` that is `sites.admin`, and a live host or a
preview origin never admits an editor.

**Deep links and Back.** The page `orders` at `/admin/orders` is `{base}/host/orders`, and
`{base}/host/orders/1042?tab=items` frames `/admin/orders/1042?tab=items`: paste it to a
colleague and they land on the order inside the admin. Browsers keep one joint session history,
so a link followed inside the frame adds an entry Back will traverse. The admin therefore
**mirrors, and never pushes**: after each load it `replaceState`s its own URL to match the
frame's, and only its own navigations (a sidebar click, a crumb) add entries. A frame location
under no declared page (a link to `/`, to a Folio document) is promoted to the top window, but
only an `http(s)` URL on the admin's origin: `about:blank`, `blob:` and `data:` are ignored, and
a frame that navigated cross-origin is replaced by a notice rather than followed, so host
content cannot make the admin an open redirect. A frame that lands on `{base}/login` (an expired
session meeting `requireEditor`) is promoted to it with `next` set to the page inside the chrome.

**With `sites`, a page is a `deployment` page or a `site` page.** A `deployment` page is a screen
at the bare mount and under every scoped one; the bare-mount sidebar draws Sites and the
`deployment` pages the caller may open. A `site` page is a screen only under `{base}/~<scope>`;
at the bare mount its deep link renders "Open Orders in which site?" and choosing one goes to
`{base}/~<scope>/host/<id>/…`. Only the frame's first URL is built by Folio, so three layers keep
the scope on every request a `site` page makes: `requireEditor` reads `folio_scope` or
`x-folio-scope`; `folio/host` adds `folio_scope` to every same-origin link and form and
`x-folio-scope` to a `scoped()` fetch; and the admin replaces a frame that loaded a `site` page
with no scope by one with it appended (one extra load, no history entry).

**Title and breadcrumbs.** With no host code the admin reads the frame's `document.title` on each
load and draws `Shop / Orders / <title>`. A page that wants more tells the admin with
`folio/host` (browser only, no dependencies, no React):

```ts
import { announce, connectHostPage, notice, scoped } from 'folio/host'

connectHostPage({ page: { id: 'orders', scope: 'site', path: '/admin/orders' }, frame: true })
announce({ title: 'Order #1042', crumbs: [{ text: 'Open orders', href: '/admin/orders?state=open' }] })
notice('Saved')                                  // the admin's toast
await fetch('/admin/api/orders', scoped({ method: 'POST' }))   // x-folio-scope when a scope is held
```

`announce` and `notice` are no-ops outside the frame. `connectHostPage` holds the scope in
`sessionStorage` per page id (per tab: two tabs on two sites never share it), announces the title
now and on `popstate`, and with `frame: true` sends a top-level visit to `/admin/orders/1042`
into the admin (`{base}/host/orders/1042`, or `{base}/~<scope>/host/…` when the tab holds a
scope). A router calls `announce({ path })` from its own navigation hook; Folio does not patch
`history`. Pass `page.path` when you use `frame: true`: the helper has no config to read, and the
path is what turns the location into the admin URL's remainder.

The messages are a public, versioned protocol, separate from `PROTOCOL_VERSION` (which guards a
stale admin tab and is cheap to bump): `{ folio: 'host-page', v: 1, type: 'announce', title?,
crumbs?, path? }` and `{ …, type: 'notice', message, tone? }`. The admin accepts one only from its
own frame on its own origin, caps every string (title 120, crumbs 4 of 60, notice 200), drops a
crumb `href` that is not under a declared page, renders everything as text, and ignores an unknown
`v` with one `console.warn`. A `v: 2` would be accepted beside `v: 1`, never instead of it.

**Look.** `/folio-host.css` (emitted by the Vite plugin; `folio/host.css` for a bundler) carries
Folio's semantic tokens under a `--folio-` prefix, in light and in dark (`prefers-color-scheme` and
`[data-theme]`): `--folio-bg-app`, `-bg-panel`, `-bg-inset`, `-bg-hover`, `-fg`, `-fg-muted`,
`-fg-subtle`, `-fg-accent`, `-border`, `-border-strong`, `-ring`, `-state-{ok,warn,danger,accent}-{bg,border,fg}`,
`-text-{xs,sm,base,lg,xl}`, `-space-{0..6}`, `-radius-{sm,md,lg,full}`, `-font-ui`, `-font-mono`. The
scale tier is not published. An opt-in element layer styles the page when its body has
`class="folio-host"`: the body, headings, links, `table`, `button` and
`.folio-button[data-variant="primary|subtle|danger"]`, `input`, `select`, `textarea`,
`.folio-badge[data-tone="ok|warn|danger|accent"]` and `.folio-muted`. Nothing outside `body.folio-host`
but the tokens on `:root`; a page that wants its own styling reads the tokens or ignores both.

**Troubleshooting.**

| What you see | What it is |
| --- | --- |
| "This page refused to be shown inside Folio" | The route sends `X-Frame-Options: DENY` or a `frame-ancestors` that excludes the admin. Send `HOST_PAGE_HEADERS` (they carry `frame-ancestors 'self'`) and remove the conflicting header. |
| The page is a 403 in the frame and "Open this page from the admin, inside a site." | A `site` page was opened with no `folio_scope`. Open it from the admin, or use `connectHostPage` so links and forms carry it. |
| The page is a 302 to sign-in for an editor who is signed in | The route is on a live host or a preview origin of a deployment with `sites`, where `editor()` answers `null`. Serve it on `sites.admin`. |
| The item is not in the sidebar | The caller's `*` grant (or, for a `site` page, their role and the scope's brand) does not reach the page's `role`. The route would refuse them too. |
| Back needs two presses | The host patches `history` and also announces, or the page redirects in a loop. Navigate with ordinary links and let the admin mirror. |

### Linked-data panels

A panel shows the host's own facts about a document, read-only, on the document's root block in the
inspector: "6 variants · from $28.50 · 3 editions left" beside a Product record's fields, with a link to the
screen that edits them. `panels` is keyed by document type name, per brand with `brands`.

```ts
createFolio<Env>({
  …,
  panels: {
    product: {
      label: 'Shop',                  // the card's heading, 1 to 40 characters
      role: 'viewer',                 // the minimum role on the document's scope; default viewer
      timeoutMs: 3000,                // 500 to 10000, default 3000
      async load({ data, editor, locale, signal }, env) {
        const p = await shop(env).product(String(data.product), { signal })
        if (!p) return null           // nothing linked: the card is not drawn
        return {
          items: [
            { label: 'Variants', value: String(p.variants) },
            { label: 'From', value: p.from },
            { label: 'Editions left', value: String(p.left), tone: p.left < 5 ? 'warn' : 'neutral' },
          ],
          note: p.note,
          link: { label: 'Open in Products', href: `/admin/products/${p.id}` },
        }
      },
    },
  },
})
```

`load` receives `story`, `data` (the draft root block's data in the source locale, read through the
document's Durable Object, so it is what the editor sees now and not the two-second `draft_data` mirror),
`locale`, `scope`, `brand`, `editor` (the signed-in person projected exactly as `folio.editor()` does, from the
actor the route already resolved, so no second credential read; `null` under `auth: 'open'`) and a `signal`
that aborts at `timeoutMs`.

- **JSON, rendered by Folio.** `items` at most 8 (`label` 1 to 40 characters, `value` 1 to 80, `tone` one of
  `neutral`, `ok`, `warn`, `danger`), `note` at most 280, `link` with a `label` of 1 to 40. Every string is cut
  at its cap with an ellipsis and drawn as React text in the admin's own tokens, in light and dark. An item that
  fails is dropped, never the card; a `link` is dropped unless its `href` is a same-origin path (rewritten to
  the admin's URL when it is under a declared host page, so it opens inside the chrome) or an `https:` URL
  (opened in a new tab with `rel="noopener noreferrer"`); an answer with no usable item and no note is
  `malformed`. HTML from the host would need a sanitiser or a second iframe, and a host that needs more than a
  summary links to a host page.
- **The route** is `GET {base}/api/stories/:id/panel?locale=`: internal and scoped, fenced to the story's chain,
  `READ` plus the panel's role. A person needs the role or above as their effective role on the scope; a token
  needs `content:read:draft` (the panel is computed from the draft) and **only when the panel's role is
  `viewer`**, because a role has no token equivalent. Either refusal is `403`. It answers `{ status: 'ok',
  summary, at }`, `{ status: 'none' }` or `{ status: 'error', reason: 'timeout' | 'threw' | 'malformed' }`. A
  thrown value is logged as `folio: panel <type> failed (<reason>)` and the editor sees the category, never the
  message. Panels are not in `/api/v1` or MCP on purpose: the summary is the host's data, and the host owns its
  own API for it.
- **Nothing is cached on the server**, because `load` receives the editor and a shared cache would leak one
  editor's view to another; cache inside `load` if your own data is expensive. The admin keeps the last answer for
  the open document, refetches (debounced three seconds) when a root scalar of the draft changes, on Refresh and
  on re-open, and never polls.
- **The manifest** carries `panels: { [type]: { label, role } }` when a brand declares any, and nothing otherwise,
  so a host without panels has a byte-identical manifest. A panel on a page type works as it does on a record.

## Reads and replicas

D1 puts your database in exactly one place. Every query is a network round trip
to that place, so if your readers are not beside it, that round trip is the
whole cost of a page: on the first host to run this in production the primary
was in London and the visitors were in Melbourne, which made each query ~280ms
and a page render ~900ms — against `sql_duration_ms` of 0.17. The database was
doing nothing. The distance was doing everything.

[Read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)
fixes that, and it has one requirement: a query only reaches a replica if it is
issued on a **session**. Without the Sessions API every query goes to the
primary, wherever that is.

**Folio issues every read on a session.** You do not have to do anything for
that to be true, and it costs nothing while replication is off — a session
against an unreplicated database is an ordinary connection to the primary.

**Turn replication on** per database, in the dashboard under your D1 database's
**Settings → Enable Read Replication**, or over the REST API with
`read_replication.mode: auto`. Cloudflare maintains a replica in every D1 region
(ENAM, WNAM, WEUR, EEUR, APAC, OC) at no extra cost — you are billed on
`rows_read`/`rows_written` either way.

**Use one reader per request.**

```ts
const r = folio.reader(env, req)
const page = await r.page(path)
```

`folio.published(env, …)` and the other top-level reads still work and are the
right shape for a one-shot call from a cron or a deploy script. They each open
their own session. A page render should not: three reads on three sessions can
be answered by three replicas at three different versions, and a document
resolved against references older than itself renders a card that has since been
retitled. One reader is one session, and a session is
[sequentially consistent](https://developers.cloudflare.com/d1/best-practices/read-replication/#replica-lag-and-consistency-model).

**Pass the `Request`.** It is what makes `reader.draftAt()` work at all, and it
carries the bookmark an editor's browser picked up from their last write, so a
signed-in editor never reads a replica that is behind something they just
published. A caller with no request in hand (a sitemap build, a warm-up) omits
it and reads published content only — which is also the safe default, since a
reader with no request cannot accidentally pull a draft into something
cacheable.

**Read-your-writes inside the admin is handled.** Folio writes a short-lived
`folio_bookmark` cookie on any write by a signed-in editor, and starts their
next session from it. Nothing is written for a GET or for an anonymous request,
so `{base}/asset/:key` responses stay free of `Set-Cookie` and therefore stay
cacheable.

**Durable Objects deliberately stay off sessions.** `StoryDO` reads what it just
wrote, and not using the Sessions API is what keeps it on the primary by
construction rather than by argument.

### One page, one call

`reader.page(path)` answers a `FolioPage`: `{ doc, story, resolution, draft,
access, headers }`. It replaces `published` + `storyAt` + `resolve`, and it
exists for two reasons beyond brevity.

**It reads the row once.** `published(path)` and `storyAt(path)` select from the
same row by the same indexed column. A host that sets cache tags needs both,
because a page never appears in its own `Resolution` — `resolve()` loads what a
document points *at* — so `story:<id>` is the one tag it cannot derive. That was
a whole round trip for a value already in hand.

**Its headers cannot be half-configured.** Two mistakes were the host's to make
and are now nobody's: answering a draft with `cacheHeaders` puts unpublished
content on the edge under the page's real URL, and answering a published page
with `Cache-Control` and no `Cache-Tag` caches it for a week with no purge path.
`page.headers` is already the right one of the two.

Spread it and you are done:

```tsx
return html(<Page doc={page.doc} resolution={page.resolution} />, page.headers)
```

`access` is `'public'` on every page of a host with no `gate` configured, so
that line is genuinely all there is unless "Visitor access" applies to you —
add `paywall={page.access === 'denied'}` and nothing else changes.

The individual reads are still there for anything that is not a page — a
sitemap wants `stories()`, a search result page has no document of its own and
calls `resolve()` with none.

### Render parameters instead of a context

A page often depends on something that is not in its content: the `?tag=` a listing is
filtered by, the `?q=` a search renders, a pagination cursor. A host used to thread that through
a React context of its own, which a block's `render` cannot reach through Folio's renderer.
Pass it to the reader and every block reads it from the resolution:

```tsx
const page = await reader.page(path, {
  params: { tag: url.searchParams.get('tag') ?? '' },
  search: url.searchParams.get('q') ?? undefined,
  cacheable: true, // only because both come from the URL; see below
})

// in a block
render: ({ heading }, resolution) => {
  const tag = resolution.params?.tag
  /* ... */
}
```

`params` is a `Record<string, Json>`. It reaches `resolution.params` on `reader.page()`,
`reader.recordBy()` and `folio.resolve(doc, { params })`, and **Folio never reads it and never
puts it in a cache tag**. `search` is the full-text term every `searchable` `collection` field runs
against; the host reads `?q=` and `reader.page()` can now pass it. A block is therefore a pure
function of its own fields and the resolution, and must not read the request, cookies or time.

**Passing `params` answers `Cache-Control: no-store` with no `Cache-Tag`**, because a page
that depends on something Folio cannot see is not safe in a shared cache under its URL. If
the params are a pure function of the request URL (the cache key), add `cacheable: true` and
the page gets the normal `cacheHeaders`. **Never** pass `cacheable: true` with anything not
derived from the URL (a cookie, a random value, geography): it stores one visitor's render under
a URL everyone shares. A draft and a gated page are `no-store` whatever `cacheable` says, and
`cacheable` does nothing without `params`.

**Previewing a block that needs them.** `defineBlock({ previewParams: { tag: 'jazz' } })` gives the
editor's preview, `?_folio=preview`, `?_folio=draft` and the MCP screenshot that representative
state as `resolution.params`, so a "related posts" block shows posts instead of its empty
state. Only previews read it; a live page gets the host's own. When several blocks declare
them they are merged **root block first, then depth first in slot order** (slots in the
block's field declaration order, children in sibling order), and **the first declaration of a
key wins**. In a record preview the page's declarations come first, then the record's. The audit
reports `preview-params-conflict` when two block types declare one key with different values,
because which one wins then depends on document order.

### What a render actually costs

A published page is **two round trips**: the row (document *and* story together),
then the story map and the documents it references — those last two are
independent, so they go together. `reader.miss()` is **one**, batching the
redirect lookup and the published state that a 404 branch needs. A draft render
is sequential, because there the "does this story still exist" filter is
load-bearing: asking a deleted story for its draft would create a Durable Object
for it.

## Caching

A publish purges the pages that rendered it — globally, from inside the Worker,
with no webhook, no API token, no zone and no paid plan.

`page.headers` already carries the two headers that make it work, so the render
side is done. What is left is telling Cloudflare which requests may be cached at
all, and that is the part with a sharp edge.

### Workers Caching, and why the entrypoint split is not optional

Use [Workers Caching](https://developers.cloudflare.com/workers/cache/), not the
Cache API. They are separate stores — "operations on one do not affect the
other" — and `cache.purge()`, which is what Folio's publish hook calls, only
reaches Workers Caching. A response you put in `caches.default` yourself can
never be purged by a publish.

**Workers Caching is opt-out.** With it enabled, a `200` carrying no
`Cache-Control` is stored under RFC 9111 heuristic freshness for **two hours**.
On a Worker that also serves the admin, that is the admin's JSON in a shared
cache — authenticated by a *cookie*, which is not a bypass condition; only
`Set-Cookie` on the response is. So caching goes on **one entrypoint**, not on
the Worker, and the gateway decides what reaches it.

```jsonc
// wrangler.jsonc
"compatibility_flags": ["enable_ctx_exports"],
"cache": { "enabled": true },
"exports": {
  "default":     { "type": "worker", "cache": { "enabled": false } },
  "CachedPages": { "type": "worker", "cache": { "enabled": true } }
}
```

```ts
import { WorkerEntrypoint } from 'cloudflare:workers'

/** The pipeline, unchanged — Folio first, then your router. */
const pipeline = (req: Request, env: Env, ctx: ExecutionContext) => …

/** Cached. Only what the gateway forwards ever reaches it. */
export class CachedPages extends WorkerEntrypoint<Env> {
  fetch(req: Request) { return pipeline(req, this.env, this.ctx) }
}

export default class extends WorkerEntrypoint<Env> {
  async fetch(req: Request) {
    // Folio answers for its own paths; `null` means this one is yours to judge.
    const verdict = folio.cacheVerdict(req) ?? myOwnPublicPageRule(req)
    if (verdict !== 'cache') return pipeline(req, this.env, this.ctx)
    return this.ctx.exports.CachedPages.fetch(req, {
      cf: { cacheKey: folio.cacheKey(req.url) },
    })
  }
}
```

**`folio.cacheVerdict(req)`** answers `'cache'` for `{base}/asset/:key` — public,
high volume, and the one Folio surface that must be cached — `'bypass'` for
every other Folio path *and* for any request carrying a session, draft or share
cookie, and `null` for a path Folio does not own. The bypass rules are the
security-critical ones and they are Folio's because the knowledge is Folio's:
that `{base}/asset/:key` is public while `{base}/api/assets` is the admin's
gated list, and which three cookie names mean "this render may be a draft".

**A purge is scoped to the entrypoint that issues it**, and this is the trap in
the pattern above. Cloudflare: "a purge from `PublicAPI` does not affect cached
responses stored by `AdminAPI`, even if they share tag names or path prefixes."
Folio's publish hook purges from whichever entrypoint handled the request that
triggered the publish — so if writes go to the gateway and pages are cached by
`CachedPages`, every purge lands in an empty namespace and the real entry sits
there until its week-long TTL expires. Nothing errors. Measured on the first
host to run this: `story: purge lands — still HIT after 15000ms`.

**So route writes through the cached entrypoint too**, as the gateway above
does with its `mutating` check. Only GET and HEAD are ever stored, so a POST
through `CachedPages` caches nothing; it only puts the purge on the right side
of the boundary.

**The same rule applies to a scheduled publish**, and it is satisfiable the same
way. `folio.runSchedules(env)` is called by the *host*, so the host chooses the
context it runs in — and a `scheduled()` handler that calls it directly issues
its purges from the default entrypoint, which is the wrong namespace again.
Route it through the cached entrypoint instead:

```ts
export default class extends WorkerEntrypoint<Env> {
  async scheduled() {
    // POST, not GET: only GET and HEAD are ever stored, so this cannot cache
    // itself, and the purges land where the pages are.
    await this.ctx.exports.CachedPages.fetch(
      new Request('https://internal/run-schedules', { method: 'POST' }),
    )
  }
}
```

The one thing genuinely out of reach is a purge from inside a Durable Object,
which is not an entrypoint. Folio issues none: `StoryDO`'s only alarm is a
debounced watermark write that publishes nothing.

**Verify it, do not assume it.** None of this is observable locally, none of it
errors when wrong, and the failure — a purge into an empty namespace — looks
exactly like a purge that worked. [`scripts/cache-probe.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/cache-probe.mjs) `<url> --token …` is
the only thing that will tell you, and it is worth running against a deployment
after any change to how requests reach your entrypoints.
On a deployment with `sites`, name the admin origin, the site and its preview
origin as well (`--admin https://cms.example --site alpha --preview
https://preview.alpha.example`): the writes then go through
`<admin>/folio/~alpha/api/v1`, and it also checks that the preview origin is its own
entry and that one publish purges both.

**`folio.cacheKey(url)`** strips click identifiers — `utm_*`, `gclid`, `fbclid`,
`msclkid` and the rest — and sorts what survives. This is not cosmetic:
`fbclid` and `gclid` are unique *per click*, so left in the key every paid and
social visitor misses the cache and writes an entry nobody will ever read again.
A cache key cannot be changed on an inbound request — a hit is answered before
the Worker runs — which is the whole reason the gateway exists. Anything not on
the list stays in the key, because a query parameter is part of a URL's identity
by default and the safe way to be wrong is a miss, not a wrong answer.

Workers Caching also gives you `stale-while-revalidate` and request collapsing
for free; both had to be hand-rolled over the Cache API, and neither is worth
keeping.

`page.headers` on a published response is:

```
cache-control: public, max-age=0, s-maxage=604800, must-revalidate
cache-tag:     site,global:header,story:sty_about,story:sty_home,type:insight
```

### Files: the asset tags and the purge queue

A file has the opposite problem to a page. `{base}/asset/:key` is the one Folio surface
that is cached on purpose (a year, `immutable`), so when an editor gates a file that was
public, every copy already at the edge has to go, on every host, and the guarantee has
to survive a purge that fails.

- **The tag.** On a deployment whose `gate` has `allowsAsset`, every public response from
  the asset route carries `Cache-Tag: asset:<id>,asset:*`. The id is the first sixteen
  characters of the key, so no read is needed to build it. Gating a file purges
  `asset:<id>`, which Cloudflare applies to every host, preview surface and `cf.cacheKey`
  variant that stored the file; `asset:*` is the coarse tag for clearing every file
  without flushing pages. A deployment without `allowsAsset` emits no tag, and a gated
  response is never stored, so it has nothing to tag. A published page that renders a
  gated file also carries `asset:<id>`, so the purge that clears the file refreshes the
  lock the page drew for it.
- **The queue.** A purge cannot join the database transaction that gates the file, it
  can fail, and it shares Workers Caching's five-a-minute budget with every publish. So
  gating a public file writes a row to `asset_purges` **in the same batch as the change**,
  and a gated file without an owed purge cannot be committed. A drain reads up to 101
  rows and issues exactly one purge call, `asset:<id>` per row, or `asset:*` when there are
  more than 100, so a folder of 600 files costs one call. On success it stamps the rows;
  on failure it records the attempt and leaves them.
- **The settling window.** The asset route reads on a D1 session that may be a replica,
  so a request racing the gating can read the old public value, answer `immutable` and be
  stored just after the purge succeeded. A row is therefore retired only by a purge that
  succeeds **after** its `settle_at`, ten minutes after it was queued. D1 publishes no
  bound on replica lag, and ten minutes is Folio's own; a copy that a replica lagging
  beyond that lets in is not reached.
- **Who drains.** The write that queued the rows, after it commits (the response says what
  is still owed); the same write again 25 seconds later; every later asset write; and
  **`folio.runSchedules`**, which is the only thing that purges a second time once the
  window has passed if nobody writes another asset. A host that never calls
  `runSchedules` from a cron has no settling guarantee. The report's `assetPurges`
  (`{ issued, pending }`) says what a run did.
- **It says when it is behind.** Every write that changes access answers
  `purge: { pending }`, the files whose purge is not yet confirmed after their window,
  and the library shows a notice while that count is not zero. `GET {base}/api/assets/purges`
  is the count. The `assetAccessChanged` hook fires after each such write with the files
  changed (`id`, `key`, `scope`, `from`, `to`) and `pending`.
- **Best effort.** Pages that link a newly gated file, and pages that drew a lock for a
  file whose value changed, are purged by `story:` and `asset:` tags in the same call
  when the budget allows. A page that missed it shows its stale lock until its next
  purge; the file itself is gated at the route either way.

**The entrypoint rule applies to files, twice over.** A purge is scoped to the entrypoint
that issued it, so an asset write routed to the default entrypoint (and the cron
that retries) drains into an empty namespace and reports success. Route every
write, `PATCH` and `POST` alike, and `runSchedules`, through the cached entrypoint as
above; the cron is the retry mechanism, so one that skips it leaves the queue to a
write that may never come. On a gateway, `{base}/asset/:key` with a `sig` parameter, and
any request carrying a Folio cookie, is `bypass`, so a signed or an editor's request is
never stored.

**Adopting it.** A copy cached before `allowsAsset` was turned on carries no tag, and no
tag purge reaches it. Turning it on is a deploy, and the Worker version is part of the
cache key, so the new version never serves an entry an older one stored. Two cases are not
covered by that, and `UPGRADING.md` names both: a host sharing the cache across versions
runs `POST {base}/api/assets/purge-all` once after the deploy (it issues the one
`purgeEverything` that reaches an untagged entry, and is the library's *Clear cached
files* for an administrator), and a gradual rollout must reach 100% of traffic before any
file is gated, because the older version still answers some requests from its own
untagged copies. The same applies to turning `allowsAsset` off and on again. **This is why
v1.6.0 is roll-forward only**: redeploying an older version brings back the cache entries
it stored, every one of them a public copy from before a file was gated.

**Verify it.** `scripts/cache-probe.mjs <url> --asset <key> --token …` gates a public file
and asserts that every warmed copy (the original and a `?w=320` variant, on each site
host, the admin origin and the preview origin) stops being served and is denied, again
after the settling window, and that a member and a stranger arriving together at one cold
URL never share a response. It restores the file whatever happens. Run it against a
staging deployment before tagging a release that touches the asset route.

### Why the tags are computed at render

The tempting design is a reverse index: `content_refs` already records which
documents point at which, so purge by walking it backwards. It cannot work, and this
is worth knowing before you try it. A global comes from config, not from a field, so
it writes no edge at all. Collection membership is a query run at render, so it
writes no edge either. A title-only patch changes `StoryRef.title` on every page that
links to the renamed document and touches no index. Ancestors are loaded by path for
breadcrumbs and are never an edge. And `content_refs` truncates at 400 rows per
document by construction. Five ways to be silently incomplete.

So it is inverted. A `Resolution` already **is** the dependency set of the page that
was just rendered — that is what `resolve()` builds — so the tags are emitted from it
at render time and the purge is `purge({ tags: ['story:sty_about'] })` with no lookup
anywhere. Nothing is stored, no table is added, and four of those five problems stop
being lookups.

Three prefixes plus one constant:

| Tag | Emitted for | Purged by |
| --- | --- | --- |
| `story:<id>` | every id the render loaded — links, references, ancestors, collection items, and the page's own | publishing, unpublishing, deleting, renaming or retitling that document |
| `global:<name>` | every global on the resolution | publishing that global |
| `type:<name>` | the document type of every collection query on the page | publishing, unpublishing or deleting **any** document of that type |
| `site` | every page | a reindex, or a migration too large to purge precisely |

`type:` is what makes an index page work with no membership table: publishing an
insight purges every page listing insights, and nothing had to know which pages those
are.

### `max-age` is 0 on purpose

Do not raise it. **A purge reaches the edge and cannot reach a browser cache.** A
visitor who loaded the page under `max-age=300` keeps their stale copy for five
minutes after you publish and nothing can evict it — you see the new page, they do
not. `s-maxage` governs only the shared cache, which is exactly the part `purge()`
can clear, so the edge TTL is a week: with invalidation measured under 165 ms there
is no reason for the edge copy to expire on a timer. The TTL is the fallback for a
purge that never arrives, not the mechanism. `cacheHeaders(resolution, { story,
maxAge })` overrides the browser number if you really want one; `s-maxage` is not
overridable, because a host that wants a short edge TTL wants a different design.

### Traps

- **A gated page is uncacheable at the edge, forever** — `granted` and `denied`
  alike, not only the drafted case above. "Visitor access" is the only feature
  that makes `reader.page()` answer something other than `public`, and once it
  does, `page.headers` is `private, no-store` for both outcomes, on purpose: the
  same URL cannot mean two different things to a shared cache, and a cached
  teaser would be served to a member who signed in a second after it was
  stored. On a mostly-members site that is the whole of the cache hit rate —
  stated here so nobody discovers it in production.
- **`Set-Cookie` means no caching at all.** Workers Cache never stores a response
  carrying one, silently and with no error. If your published path rolls a session
  cookie, you get zero cache hits and nothing tells you. Folio's own published path
  sets none.
- **Do not cache `?_folio=`** — either mode. `preview` is the editor's iframe and
  `draft` is the same draft rendered as a page (what a share link lands on); Folio
  answers both with `Cache-Control: private, no-store` and no `Cache-Tag`, and so
  does the editor shell. But a `Cookie` header neither bypasses Workers Cache nor
  forms part of its key, so if your own middleware caches that request, an editor's
  draft and a visitor's page collide on one entry — in the direction that serves an
  unpublished draft to the public. `draft` is the worse of the two to get wrong,
  because it looks exactly like the published page. Belt and braces.
- **`Vary` is a cache variant.** Check what your stack adds. Vite's dev and preview
  servers add `Vary: Origin`; a deployed Worker does not, and nothing in Folio sets
  one.
- **Both headers or neither.** `Cache-Control` without `Cache-Tag` is a page cached
  for a week with no purge path — it fails silently, and it is worse than no caching.
  Forgetting both is harmless and is exactly today's behaviour, which is why
  `cacheHeaders` returns them together and there is no way to ask for one.
- **A deploy invalidates everything**, because the Worker version is part of the
  cache key. That is right for a CMS: a renderer change should not serve pre-change
  HTML.
- **A gated file is never in the edge cache, and a public one is for a year.** The
  difference between them is one write, so gating a file that was public is effective
  from the edge inward and takes a purge to finish (see "Files: the asset tags and the
  purge queue"). A copy already in a visitor's browser or a proxy is beyond any purge.
- **Turning caching off does not purge.** Disabling is not an invalidation; a stale
  entry can still be served for a while after you redeploy with `enabled: false`.
  Purge first, then disable.

### What a host can still hook

`redirectsChanged` fires when a manual redirect is added or removed. Folio's own
purge ignores it, deliberately — its tags describe rendered pages, not paths, so
there is no right tag to purge. If you cache your own 404s, purge them yourself:

```ts
hooks: {
  async redirectsChanged({ from }) {
    const { cache } = await import('cloudflare:workers')
    // Resolved here, inside the hook: the export is request-scoped, and a
    // reference held at module scope has no `purge` at all.
    if (typeof cache?.purge === 'function') {
      await cache.purge({ pathPrefixes: from.map((p) => `https://example.com/${p}`) })
    }
  },
}
```

### What is not testable, and why

Workers Cache is not simulated by miniflare, so no test in this repo — unit, workers,
or `scripts/*-test.mjs` against `wrangler dev` — can observe a hit or a purge. Every
computation is therefore a pure function with tests behind it, and
[`scripts/cache-probe.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/cache-probe.mjs) covers the rest against a real
deployment: it asserts MISS→HIT, triggers a purge for each tag prefix and reports
time-to-fresh, and with `--asset <key>` gates a file and checks that no copy of it survives. It needs a deployed Worker, so it is a tool rather than a test and CI
never runs it. Run it after changing the purge hook or the tag vocabulary. It cannot
tell you whether a purge propagated to any colo other than the one answering it —
that is not observable from one client.

## Auth

`auth` is a **required** key on `createFolio`. Either it names sign-in providers,
or it says `auth: 'open'` — one line, deliberately — and construction throws if
it says neither. Folio is a library, and a host that simply forgot the key used
to get a publicly editable CMS silently, whose failure mode is a defaced site. So
the mistake is not representable.

```ts
import { createFolio, magicLink, oidc } from 'folio/server'

const folio = createFolio<Env>({
  blocks, types,
  bindings: (env) => ({ db: env.DB, story: env.STORY, media: env.MEDIA }),
  auth: {
    providers: [
      // Folio renders the URL and stores the challenge; the host sends the mail,
      // because only the host has the binding and the from-address. In local dev,
      // `send` can simply log the link — which is what examples/demo does.
      magicLink({
        send: (env, { email, url, expiresAt }) => sendEmail(env, email, url, expiresAt),
      }),
      // OIDC with PKCE, driven by the discovery document, so one shape covers
      // Entra ID, Google and Okta. A verified email matching no user row is
      // refused by default: access is a list someone maintains, not a
      // consequence of holding an account at the provider.
      oidc({
        issuer: 'https://login.microsoftonline.com/<tenant>/v2.0',
        clientId: (env) => env.OIDC_CLIENT_ID,
        clientSecret: (env) => env.OIDC_CLIENT_SECRET,
        provision: 'refuse',
      }),
    ],
    sessionDays: 30,
  },
})
```

**`linksPerHour` defaults to 5**, per address, and further requests are dropped quietly. A script
that signs in to the admin repeatedly in local dev (an end-to-end run, a test harness) hits it on
the sixth login and sees no link arrive, with no error to say why. Raise it in the dev
config only, for example `linksPerHour: 1000`, and leave production at the default.

**Sessions are rows in D1 behind an opaque cookie.** 32 bytes from
`crypto.getRandomValues`, handed out once, stored only as a SHA-256. There is no
HMAC secret to configure, rotate or leak; revocation is a `delete` rather than a
blocklist; and a dumped database yields no usable cookies. A signed or JWT cookie
would be stateless and could not be revoked, which is the wrong trade for a CMS
where "remove that person's access now" is the whole point. The cookie is
`HttpOnly`, `SameSite=Lax`, `Path=/`, and named `__Host-folio_session` over HTTPS
or plain `folio_session` otherwise — both are read on the way in, so moving
between `wrangler dev` on localhost and a deployed worker never leaves you
holding a cookie the server will not accept.

**Roles are grants**, held in `site_roles` and not on the user row. On a deployment
with no `sites` (everything in this chapter) every person has one grant, on `*`,
which is what "a global role" always meant; with `sites` a grant belongs to a scope
(see [Many sites in one deployment](#many-sites-in-one-deployment)). Each route
declares its own minimum:

| | read drafts | edit | create | publish / checkpoint | delete / move | manage access |
| --- | --- | --- | --- | --- | --- | --- |
| `viewer` | yes | no | no | no | no | no |
| `editor` | yes | yes | yes | no | no | no |
| `publisher` | yes | yes | yes | yes | yes | no |
| `admin` | yes | yes | yes | yes | yes | yes |

Delete, move and rename are `publisher` rather than `editor` because each changes
or withdraws a URL the site already serves, which is a publishing act even when
nothing is published in the same breath.

**Creating is not**, and sits at `editor`. A new document is an unpublished draft
at a path nothing links to yet, so starting one serves nothing and breaks nothing —
and "may write a page but not start one" is a strange line to hold. Duplicating
follows creating for the same reason. The token scopes are unchanged either way:
both are `content:write`, so this is a distinction between *people*, not between
scripts.

A `viewer` **does** get the sync socket, read-only: watching live changes is the
point of read access, and the object answers their `tx` frames with the ordinary
`reject` envelope, so a read-only editor degrades into a read-only editor rather
than a broken one. `GET /folio/asset/:key` is public unless the host gates files
(`gate.allowsAsset`, see "Visitor access"): published pages point `<img>` tags at it, so
by default it is exactly as public as the page that embeds it, and a file given an access
value is answered to a visitor the host admits.

**Editor identity is server-supplied.** The Worker validates the session before
the WebSocket upgrade and hands the verified identity to the Durable Object as a
request header. That header is trustworthy for one specific reason: a Durable
Object namespace is not publicly addressable, so the only way to reach the object
is through the Worker that set it. `hello`'s `actor`, `name` and `colour` are
still accepted and are now ignored — an old tab keeps working, it just cannot lie
— so the activity trail, the version list and the presence dots all name a real
person. `versions.actor` stores `usr_<id>`, or `token:<name>` for a script, or
null under `auth: 'open'`, where there is genuinely nobody to attribute a change
to.

**A revoked session closes an open socket within a bounded window.** The
session's expiry rides in the socket attachment and is checked on every frame,
which costs nothing; an explicit revocation is picked up by a D1 re-check that
runs at most once a minute per socket. A query per frame would put a database
read in the keystroke path. A socket refused for any reason is *accepted and then
closed* with an application code — 4003 for no session, 4004 for a credential
that may not hold an editing session — because a failed HTTP upgrade is
indistinguishable on the wire from a dropped connection, and the client would
reconnect on a backoff forever. The admin's queue of unsent edits survives a
4003 by design, and the notice says so.

**API tokens** carry scopes rather than a role, because a token is not a person:
`content:read`, `content:read:draft`, `content:write`, `publish`, `assets:write`,
`admin`. Presented as `Authorization: Bearer folio_<hex>`, stored as a hash, and
`POST /folio/tokens` is the only response in the server that ever contains the
raw value. A token cannot open the sync socket (4004): a script is not a person
with a cursor. **Revoking keeps the row** (so "which token was that" stays
answerable); a revoked token can then be **deleted** from the Access screen, which
removes the row for good, and an active token cannot be deleted without revoking it first.

**CSRF is handled by three overlapping defences and no token plumbing.** Every
mutating route is a JSON `POST`/`PATCH`/`DELETE`, the cookie is `SameSite=Lax`,
and the middleware additionally refuses a mutating request whose `Origin` is not
the worker's own — narrowed to cookie-authenticated requests, since a cookie is
the only credential a browser attaches ambiently, and allowing an absent `Origin`,
since that is a script rather than a page that can borrow anyone's cookie.

`GET /folio/login` is server-rendered and ships **no JavaScript**: a login page
that cannot work without a client bundle is a worse failure than an ugly one.

**Bootstrapping the first admin is a deploy step, not a route.** An endpoint that
creates the first admin is an endpoint that creates an admin, and no check it
could make would be worth more than:

```sh
wrangler d1 execute folio --remote --command \
  "insert into users (id, email, name, created_at)
   values ('usr_first', 'you@example.com', 'You', unixepoch() * 1000);
   insert into site_roles (user_id, scope_id, role, created_at)
   values ('usr_first', '*', 'admin', unixepoch() * 1000)"
```

The role is a grant in `site_roles`, not a column on the user, and `*` is every
scope. `users.role` is left unnamed on purpose: nothing reads it, and `0012` drops
it.

After that, an `admin` manages editors and tokens from the **Access** rail in the
editor. Adding an editor sends no mail: the row *is* the invitation, and they
sign in through whichever provider the site configured.

**A provider is one of four kinds** — `mail`, `redirect`, `trusted`, `passkey` —
and `resolveAuth` validates each against exactly the functions its kind
carries, rather than sniffing which optional functions a bag happens to have.
`magicLink()` is `mail`, `oidc()` is `redirect`, and `trusted()` /
`cloudflareAccess()` are `trusted`.

**Trusted identity is for a host that already knows who this is** — behind
Cloudflare Access, behind a proxy that sets a header, behind its own membership
system. `trusted({ resolve })` hands Folio one function: given a request,
answer a verified identity, `null` for "nobody here", or throw for a
credential that is present but does not verify. Folio calls it on
`GET /folio/login` when no session cookie resolves to an actor, mints an
ordinary session through the same `completeSignIn` every other kind goes
through, and redirects onward — so a host sitting entirely behind Access sees
two redirects and never Folio's own login form. `resolve` is the whole trust
boundary: whatever it returns is signed in, with no second check anywhere,
which is why `cloudflareAccess()` verifies a signature over the assertion
rather than trusting the header on its face.

**`cloudflareAccess({ teamDomain, aud })` is a trusted provider, and that is a
different shape from putting Access in front of an `auth: 'open'` deployment.**
The first carries a per-user role into the editor, because `completeSignIn`
runs for it like any other sign-in; the second is a whole-route gate with no
per-user role at all — everyone who gets through is the same anonymous editor.
Access in front of Folio always authenticates the *route*; listing
`cloudflareAccess()` as a provider is what turns that into a *role*.

**`roleFromClaim({ claim, map, default? })`** covers the common shape of
`roleFrom` — read one claim (`'groups'`, or a dotted path like
`custom.groups`), look each value up in `map`, and let the highest-ranking
match win when someone sits in several mapped groups. `roleFrom` itself stays a
plain function, `(identity) => Role | null`, because Entra's `roles` claim, a
group-overage claim that points at a directory API, and an Access JWT's flat
`custom` claims are not one shape a declarative option could cover.

**A role set by an identity provider cannot be edited in the admin.**
`PATCH /folio/api/users/:id { role }` answers `409`, naming the provider, once
that user's role came from `roleFrom` — the fix is a group change at the IdP,
not a click on the Access screen. Allowing the edit and letting the next
sign-in silently overwrite it is exactly the "it quietly changed" failure this
codebase refuses everywhere else.

**`domains` on a provider claims an email domain as that provider's only
door.** `oidc({ domains: ['client.com'] })` means every `@client.com` address —
a fresh magic-link request, a second SSO provider, a trusted header, a passkey
— refuses unless it arrives through that provider. The point is that the
client's own IdP controls revocation, and any other door would go around it.
`POST /folio/login/email` consults the compiled domain map before any D1 read,
so an address at an enforced domain gets the same redirect to its provider
whether or not a user row exists — non-enumerating, the same property `SENT`
already protects.

**`folio.sweepAuth(env)` is a host obligation with no signal when it is
forgotten.** Nothing calls it for you: a deployment that never wires it into
`scheduled()` accumulates `auth_events` rows forever, never reaps an expired
session, and never clears a stale sign-in challenge. Nothing breaks — an
expired session already fails on read — so this is unbounded growth rather
than a security hole, but a table with a documented 90-day retention that is
silently not being kept is worth a line: `GET /folio/api/auth-events` answers
`oldestAt`, the age of its oldest row, so the surface that would show the
symptom actually shows it.

### Passkeys

`passkeys()` is a fifth provider, opt-in per deployment — listing it in
`auth.providers` is the whole of turning it on. It renders a hidden button and
one inert inline script on the login page, mounts `/folio/login/passkey/*` and
`/folio/api/me/passkeys*`, and adds a row to Settings' provider list. It cannot
be the *only* provider: enrolling one needs a session, and the first sign-in is
always another door, so `resolveAuth` throws at construction if nothing else is
listed.

```ts
import { createFolio, magicLink, passkeys } from 'folio/server'

const folio = createFolio<Env>({
  // ...
  auth: {
    providers: [magicLink({ send }), passkeys()],
    sessionDays: 30,
  },
})
```

**Enrolling one is something a signed-in person does to their own account,
never a public form.** There is no self-registration. It happens on **Your
account** — reached from the user menu — which also lists that person's own
passkeys (name, added, last used, a "synced" badge) with rename and remove per
row, their open sessions with a "this browser" badge and a
sign-out-the-others action, and their last twenty sign-in events.

**The login page still posts without JavaScript.** The passkey button ships
`hidden` until an inline script proves the browser supports WebAuthn, and the
email form's `action` and `method` are unchanged either way — a browser with
scripting off, or a host that never lists `passkeys()`, sees exactly today's
page: a mail form and a button per redirect provider, nothing else.
`LOGIN_PASSKEY_SCRIPT_HASH`, exported from `folio/server`, is the `sha256-…` of
that one inline script; a host applying a Content-Security-Policy to
`/folio/login` puts it in `script-src` to allow it. It is computed from the
literal itself, so a one-character edit to the script cannot silently break a
host's CSP without anyone noticing at build time.

**A passkey is bound to the host it was enrolled on, and that binding is not
configurable.** `rpId` — the relying-party id a passkey is scoped to — is
always the request host; there is no `passkeys({ rpId })`. A passkey enrolled
on `localhost` under `wrangler dev`, or on a `workers.dev` preview, does
**not** work on the production domain, and never will. The failure a person
sees is the browser's own "this passkey does not work here", with nothing to
debug on the server — WebAuthn refuses the assertion before Folio's code ever
runs. This is the trap most likely to be hit first, and the only thing that
hints at it is the account screen's default passkey name, `Passkey · <host>`,
which at least says which host a given credential is good for.

**User verification is `required` at both enrolment and sign-in**, so a bare
security key with no PIN or biometric cannot enrol at all — a passkey is the
only factor in this sign-in, and the local check is what makes it two factors
by construction. That failure, too, is the browser's to report, not Folio's.

**An admin can remove one of somebody's passkeys or all of them.** Both are on
that person's page in the Access screen (open it from the Editors table), beside
the ordinary "Remove" action, for a lost or stolen device; the way back in
afterwards is magic link or SSO, whichever the deployment also lists — removing
passkeys is never the only door left standing.

**The per-person page is where an editor is edited.** `{base}/access/users/:id`
holds their name and sign-in address (one Save), their access (a role, or a role
per site on a multi-site deployment), their passkeys, and the removal. The
Editors table is a list: its name cell opens the page. **Changing an address
signs the person out everywhere** and is refused when it would take an address
another account holds (case-insensitively, as sign-in compares them), when either
address is on a domain an identity provider owns, when a provider placed their
role, and for your own account, which another admin must do. Passkeys survive an
address change because they belong to the account, not to the address.

Out of scope, deliberately: **site-visitor auth** — who may *read* a published
page. That is a different problem, and reading a published page still needs no
account at all. See "Visitor access" below: a host predicate `reader.page()`
consults, never Folio accounts.

### Your own routes behind Folio's sign-in

A host that runs its own admin screens on the same Worker (orders, stock, discounts) has
no reason to build a second login. `folio.editor()` asks Folio, in-process, who is
signed in, through whichever door the site uses (magic link, OIDC, a trusted proxy,
Cloudflare Access, a passkey): every provider ends in one ordinary session, so there is one
credential to read.

```ts
// A route of yours, under any framework.
const gate = await folio.requireEditor(req, env, { role: 'publisher' })
if (gate instanceof Response) return gate        // 302 to sign-in, 401, or 403
const { editor, headers } = gate                 // headers: send them on your response
return new Response(render(editor), { headers: { ...headers, 'content-type': 'text/html' } })
```

`folio.editor(req, env, opts?)` is the data: `{ kind: 'user', user, role, grants, scope,
brand, session }`, or `{ kind: 'token', … }`, or `null`. `requireEditor` is the gate:

| Situation | Answer |
| --- | --- |
| no editor, `GET` or `HEAD` | `302` to `folio.signInUrl(req)`, which is `{base}/login?next=<path and query>` |
| no editor, any other method | `401`, `Sign in to Folio first.` |
| `role` given and the editor's role is below it, or none | `403` naming the role |
| admitted | `{ editor, headers }`, `headers` being `HOST_PAGE_HEADERS` |

Every refusal is `private, no-store`. A few things are decided for you, and each fails closed:

- **No credential costs nothing.** With no session cookie (and no bearer header when you pass
  `tokens: true`) `editor()` answers `null` before it touches `bindings`, so an anonymous
  request through a route that calls it reads no database. With a cookie it reads once, on a D1
  session, and memoises the answer on the `Request` object: **pass the original request**, not a
  clone, or a loader and an action each pay for a read. Revocation is immediate because the
  session row is read every time.
- **`role` is the effective role on a scope.** With no `scope` it is the deployment-wide `*`
  grant (`grants['*']`), and a person whose grants are all on sites has `role: null` there.
  On a deployment with `sites`, pass `{ scope: 'alpha' }` to get the role on that site, group
  or `shared`. A scope Folio does not serve (a typo, a deleted site, a site of no configured
  brand) answers `role: null` even for a platform admin, and does not throw: it usually comes
  from a URL parameter. Read `role === null` as refused. `grants` lists every grant by scope id.
- **The scope is a selection, never an authority.** Folio checks it against the registry and
  computes the role; a request cannot claim a role by naming a scope.
- **On a deployment with `sites`, only the admin origin answers.** `editor()` is `null` for a
  request on a live host or a preview origin, because cookies ignore ports and a session cookie
  leaks from the admin's port to a live host's in development. Serve your admin screens on
  `sites.admin`.
- **A token is not an editor unless you say so.** `tokens: true` accepts `Authorization: Bearer
  folio_…` and answers `{ kind: 'token', scopes, site }` with `role: null`; a gate that asks for a
  `role` refuses a token, because a role has no token equivalent.
- **Under `auth: 'open'` it answers `null`.** There are no users to resolve, and a synthetic admin
  would make your screens public on a deployment that forgot `auth`.
- **CSRF is checked inside it.** For a method other than `GET`, `HEAD` and `OPTIONS`, `editor()`
  answers `null` when the request's `Origin` is another site's. The session cookie is
  `SameSite=Lax` as well, so a cross-site form `POST` carries no cookie. `folio.originAllowed(req)`
  is the same check on its own, for a route that does not read the editor.

`HOST_PAGE_HEADERS` is `content-security-policy: frame-ancestors 'self'`, `cache-control: private,
no-store`, `x-content-type-options: nosniff` and `referrer-policy: same-origin`. A page that
discards them is framable by a same-site sibling (`www.example.com` framing `cms.example.com`),
because `SameSite=Lax` still sends the cookie there. A host that sets its own CSP merges the
directive.

The projection omits the session hash, the person's colour and where their role came from. It is
the smallest object that cannot leak later; `GET {base}/api/me` redacts the same way.

## Visitor access

A site whose membership lives outside Folio — the host's own accounts, Auth0,
Memberstack — has pages only members may read, or only members with a certain
privilege. Folio never learns who a visitor is: the host answers that, through
one config key.

```ts
import { createFolio } from 'folio/server'

const folio = createFolio<Env>({
  blocks, types, bindings, auth,
  gate: {
    field: 'access',                          // a root-block field, indexed, never translatable
    public: 'public',                          // the one stored value that means "no gate"
    visitor: (req, env) => getMember(req, env), // who is asking — runs at most once per reader
    allows: (visitor, value, ctx) => visitor?.plan === value, // may they read this value
  },
})
```

`field` names an `indexed`, untranslatable `text`/`textarea`/`number`/`boolean`/
`select` field on a `page`-kind root; `public` is the one stored value that means
"ungated". Construction throws, naming the type and the field, if no `page` root
declares it, if it is `translatable`, if it lacks `indexed: true`, or if `public`
is the wrong primitive or not one of a `select`'s options.

**Folio decides "ungated" itself, before calling anything.** One strict
comparison — `root.data[field] === gate.public` — against a value Folio already
has in hand. That is the whole design: a public page (the overwhelming majority
of one) costs no host call and stays in the edge cache. `visitor` runs at most
once per reader, memoised, so a page resolving several gated `collection` items
does not ask twice; a reader built with no `Request` (a sitemap build, a
warm-up) never calls it and hands `allows` a `null` visitor.

`reader.page()` answers one more field, `access: 'public' | 'granted' |
'denied'`, and never `null` for a gated page:

```tsx
const page = await reader.page(path, { locale })
if (!page) { /* miss, as always */ }
return html(
  <Page doc={page.doc} resolution={page.resolution}
        paywall={page.access === 'denied'} />,
  page.headers,        // already right: no-store for granted and denied
)
```

**A denial hands back a redacted document, not `null`.** The root blok survives
— every scalar, asset, link and reference on it, which is page metadata by the
sanctioned model below and the same set a `collection` card renders from — every
child blok is dropped, and every `richtext` the root itself declares is nulled in
`data` and in every `i18n` locale. `<Page doc={page.doc}>` renders unchanged: an
empty `blocks` slot draws nothing, so the host's only job is to put a paywall
where the body was. Answering `null` would turn the host's ordinary miss branch
into a 404 for a page that exists, and would lose the title, standfirst and hero
a teaser needs.

An editor in draft mode, or a reviewer holding this story's share grant, is never
gated — they are not a member of the host's site, and gating them would make the
draft they are about to publish unreadable to the person publishing it. A
`visitor` or `allows` that throws is caught, logged, and treated as `denied`:
the host's route answers a paywall rather than a 500.

**Two traps this design leaves open, because a host cannot infer either:**

- **Every gated page is uncacheable at the edge, forever** — `granted` and
  `denied` alike. `cacheVerdictFor` has no opinion on a host's own route, so
  `page.headers` (`private, no-store` whenever `access !== 'public'`) is the
  *only* thing keeping members-only content out of a shared cache under its
  real URL. A cached teaser looks safe and is not: Workers Caching cannot
  answer it to a stranger and not to the member who signed in a second later.
  On a mostly-members site that is the whole of the cache hit rate, and every
  view costs one `visitor` call. A host that wants a cached teaser serves it
  from a URL of its own, where it owns both halves of the decision.
- **Lists hand back published content ungated.** `item.data` on every
  `collection` and `folio.query` item is the gated document's root fields, and
  `item.doc` is its entire body on a field that declares `withDoc` (see
  Collections) — a `folio.query` never redacts and never filters on the gate
  field for you. Filter with `where: [{ field: 'access', op: 'eq', value:
  'public' }]`, render a lock from `item.data.<field>` for anything you narrow
  by hand instead, and never serialise an item wholesale. Leaving `withDoc` off
  narrows this to the root block's fields and is the reason to leave it off on a
  gated deployment, but it is not the fix: `item.data` still carries whatever a
  root block holds. Full-text search (spec 30) is the one exception: it scopes an
  unfiltered search to the public value itself, because a snippet would otherwise
  render the exact prose a denial withholds.

No admin change: there is no lock glyph in the content tree, and the inspector
already edits any root-block field under "Page settings" — the same place an
editor already goes to change `title` or `noindex`.

### Gating files

Pages are only half of what a members-only site publishes. `GET /folio/asset/:key`
serves every file in the library to anyone holding its URL, and a PDF linked from a
members-only page is public bytes in a shared cache under a stable URL. The key is
random, which makes it hard to guess and does nothing about a forwarded link.

Gating files is **its own opt-in**: a second method on the same `gate`, beside `allows`.

```ts
gate: {
  field: 'access',
  public: 'public',
  visitor: (req, env) => getMember(req, env),
  allows: (visitor, value, ctx) => visitor?.plan === value,
  // May this visitor download a file whose access value is `value`?
  allowsAsset: (visitor, value, ctx) => visitor?.plan === value,
},
```

**`allowsAsset` being present is the whole of "this deployment gates files".** Absent,
the asset route runs the code it always ran and reads no row, and nothing below applies.
An asset, and a media-library folder, carries a value in the gate field's own vocabulary
(`public`, `members`, `premium` for the `select` above), set in the library or through
the APIs (see Assets). `ctx` is the file (`id`, `key`, `filename`, `contentType`,
`size`, `folderId`), the scope that owns it, the site whose host served the request, and
`inherited`, true when the value came from a folder.

**The route decides, cheapest question first, and stops at the first yes.** It reads the
file's row (no row is a `404`, because an orphaned object must never go out
`public, immutable`). A file with no value, or the public one, is served as it always was,
with no host call, so a library that is mostly public keeps its caching. A gated file is
then admitted by, in order: a valid signature on the URL; a Folio credential that may
read the file's scope; a share cookie whose page uses the file; and last your `visitor`
and `allowsAsset`. `allowsAsset` is never called for a public file, a Folio credential or
a valid signature. `visitor` or `allowsAsset` throwing is logged and is a denial, as it is for a page.
A stored value that cannot be read reaches `allowsAsset` as `undefined` and the file is
treated as gated.

**A granted response is `private, no-store`, originals and variants alike.** Workers
Caching stores neither, so a gated file never enters the edge cache. A resized variant
keeps its own copy in the Cache API under a separate key, behind the same check, so a
members-only photo gallery does not pay for an Images transformation on every view.

**A denial is a bare `403`**: empty body, `private, no-store`. A `403` and not a `404`,
because a gated file's existence is not a secret this protects (the page that links it,
its filename and its metadata are public). `gate.assetDenied` turns the denial into a
sign-in or purchase page. Folio rebuilds whatever it returns with `private, no-store`
forced, because the answer varies by visitor, and `null` (or a throw, which is logged)
is the bare `403`:

```ts
assetDenied: (req, env, ctx) => {
  // An <img>, <video> or fetch() cannot render an HTML page, so only a navigation is
  // redirected. A browser sends Sec-Fetch-Dest on every request; one that omits it
  // is treated as a navigation.
  const dest = req.headers.get('sec-fetch-dest')
  if (dest !== null && dest !== 'document' && dest !== 'iframe') return null
  const next = encodeURIComponent(new URL(req.url).pathname)
  // ctx.value is the value that refused this visitor: send a "premium" file to the
  // purchase page and a "members" file to sign-in.
  return Response.redirect(new URL(`/sign-in?next=${next}&need=${ctx.value}`, req.url), 302)
},
```

`assetDenied` without `allowsAsset` throws at construction, because it would never be
called.

**Folio credentials see a gated file the way they see a gated page.** An editor's
session reads any file in a scope where they hold a role, which is what lets the admin's
thumbnails and the preview iframe draw gated images (a file has no draft to choose
between, so the draft cookie is not needed). A token reads a file when its scopes reach
`content:read` in the file's scope. A preview-origin grant reads a file in its site's
chain. Under `auth: 'open'` the draft cookie admits. A reviewer with a share link reads
only the files their page's draft uses, in a scope the page's chain holds.

**Signed URLs are an opt-in credential, minted by the host for a visitor it has itself
admitted.** A download manager, an emailed "your purchase" link or an external PDF
viewer re-fetches a URL without the visitor's cookie; a signature on the URL is what
admits it.

```ts
createFolio({
  assetSigning: { keys: (env) => [env.ASSET_KEY_2026_11, env.ASSET_KEY_2026_05] },
})

// A host route that has made its own entitlement decision (checked the purchase),
// then redirects to a link valid for five minutes:
return Response.redirect(await folio.signAsset(env, asset.src), 302)

// Inside a render, for a file the page itself has admitted this visitor to:
<a href={await page.signAsset(file)}>Download</a>
```

`folio.signAsset(env, src, { expiresIn })` signs unconditionally, so the route calling
it owns the entitlement decision. `page.signAsset(asset, { expiresIn })` signs only when
the page admitted this visitor to this file's own value (an editor's draft, or a
`granted` page where `allowsAsset` says yes for the file), and answers the plain URL on
a `public` or `denied` page, whatever that page's headers are. **Never sign in a page
that is cached**: a signature baked into a shared page authorises every visitor who
receives it and expires in minutes while the page lives for a week. `expiresIn` defaults
to 300 seconds and is capped at 86 400. A signature covers the key and the expiry and not
the transform, so one serves every variant. The first key signs and all verify, which is
rotation: add the new key first, wait out the longest expiry, then drop the old one. Each
key must be at least 32 characters. **Use a different key in staging and production**: the
signature names no deployment, so a shared key lets a staging link open a production file.
A signed request is never edge-cached, and its response sends `Referrer-Policy:
no-referrer`. A host on another origin implements the same HMAC:
`base64url(HMAC-SHA256(key, "folio-asset\n" + assetKey + "\n" + exp))`, with `exp` in Unix
seconds and no padding on the encoding. `assetSigning` is deployment-level, not per brand,
and applies to a gated file only (a signed link to a public file is harmless).

**A page can show a lock without knowing who is looking.** `resolveAsset(value,
resolution)` and an asset link answer `access`, the file's stored value, only for a gated
file. It is the same for every visitor, so the page stays cacheable, and Folio never
renders whether *this* visitor may open it. A host that wants "Download" for members and
"Buy" for everyone else renders a gated page and calls its own check there, or links to
the file and lets `assetDenied` send the rest to the purchase page.

**What it does not protect.** Search, lists and metadata stay public: a gated file's
filename, alt text, description, dimensions and tags are answered by `folio.query`,
`collection` and the APIs exactly as before, which is this feature's position for pages
too. The gate protects the bytes. And a copy already in a browser's cache or an
intermediary proxy, fetched while the file was public, is out of reach of any purge:
gating a file that was public is effective from the edge inward.

**A gated image embedded on a public page is a broken image for most visitors.**
`check_document` reports `gated-asset-embedded` (a warning) and the inspector says so
under the image. A gated file in a link or a download field is the legitimate case and
is not warned about.

A brand whose gate has no `allowsAsset` serves its files as it always did: that is the
sanctioned way to switch the feature off for one brand. A gated file whose scope resolves
to no brand (a brand removed from config) is a bare `403`, never served. Read
`UPGRADING.md`, "Visitor access for files (v1.6.0)", before the first deploy: it says in
what order to apply, deploy and gate, and why v1.6.0 cannot be rolled back once a file
is gated.

## Many sites in one deployment

One Worker, one D1, one R2 and one admin, holding many sites: each with its own
hostnames, its own pages and records, its own editors, and a **shared scope** above
them that carries what every site inherits, such as default pages, a catalogue of
shared records and the base layer of every global. Between the two sits an optional
**group**, so a region can carry content and settings of its own and an editor can
look after the region rather than one site.

**It is off unless you say so.** `createFolio({ sites })` turns it on. Without that
key a deployment is one implicit site called `default`, and no request, URL, cache
tag, role or stored document is different from what this handbook describes
everywhere else. Everything in this chapter is about a deployment that has the key.

**Every site in this chapter shares one design**: one block registry, one set of types.
Sites that do not are [brands](#many-brands-in-one-deployment), which also removes the
`shared` scope described here.

Turning it on is one key, and the host's `route` then receives the site:

```tsx
const folio = createFolio<Env>({
  …,
  sites: { admin: 'https://cms.example', settings: 'siteSettings' },
  route: (path, _locale, site) =>
    site?.hosts[0] ? `https://${site.hosts[0]}/${path}` : `/${path}`,
})
```

In summary: a site reads its **chain** (itself, its group if any, then `shared`) and
writes never flow up; overriding an inherited page is a **fork**; globals and site
settings layer field by field; roles are grants per scope; drafts are served only on a
site's preview origin; cache entries are keyed by site and surface. Without `sites`
nothing about a deployment changes. The host has a few changes to make (`route`,
readers built from a request, the cached loopback's props, a redirect for the admin path
on live hosts, and DNS): see [`AGENTS.md`](../AGENTS.md#a-multi-site-host).

**Turning it on is the point of no return** (`UPGRADING.md`): once a second site
exists, code with no site dimension would serve every site's rows as one. Read
[the 0011 section](../UPGRADING.md#0011-roles-move-to-site_roles-2026-09-29-v100) before
you do.

### Turning it on

```ts
const folio = createFolio<Env>({
  blocks,
  types: [
    { name: 'page', label: 'Page', kind: 'page', root: 'page' },
    { name: 'siteSettings', label: 'Site settings', kind: 'singleton', root: 'siteSettings' },
  ],
  globals: ['header', 'footer'],
  sites: {
    admin: 'https://cms.example',      // the one origin of the admin, sign-in and passkeys
    settings: 'siteSettings',          // optional: the singleton holding site-level fields
    // resolve: (req, registry) => id  // optional: replaces the host-to-site step only
  },
  // Required with `sites`. Given a site it answers an ABSOLUTE url on one of the
  // site's live hosts, because the admin is on another origin and a relative url
  // would resolve against it. Given none, it is the single-site relative path.
  route: (path, locale, site) => {
    const tail = path ? `/${path}` : '/'
    return site?.hosts[0] ? `https://${site.hosts[0]}${tail}` : tail
  },
})
```

`sites` says only what must exist before the first row. Sites and groups themselves
are **rows a platform admin creates in the admin**, not config: a site and every
status change would otherwise be a deploy. Routing a new hostname to the Worker is
still Cloudflare's act, and the registry then says which site owns it.

`createFolio` refuses (at construction) an `admin` that is not an origin, a
`settings` that is not a declared singleton, a missing `route`, a layered type name
too long to fit its layer id in 64 characters, and the provisioning rules under
[Signing in](#signing-in-directory-groups-to-grants).

### Three hostnames per site

Every site has up to three kinds of origin, and Folio answers a different set of
paths on each. Anything else is `null` from `folio.handle()`, so the host's own 404
answers.

| Origin | Whose | Folio answers |
| --- | --- | --- |
| **The admin origin** (`sites.admin`, e.g. `https://cms.example`) | one per deployment | the admin, its API, sign-in, OIDC callbacks, passkeys, the registry, `{base}/mcp`, the v1 API, `site/start`. `rpId` is always this host. |
| **A site's live hosts** (`alpha.example`) | the site | `{base}/asset/:key` and `POST {base}/f/:id`, nothing else. The published pages are the host's own routes. |
| **A site's preview origin** (`https://preview.alpha.example`) | the site | `{base}/asset/:key`, `{base}/f/:id`, `{base}/share`, `{base}/site/enter`, `{base}/draft/enter` and `exit`, the `?_folio=` branch, and `GET {base}/~<site>/api/v1/*` (reads). Drafts are served **only** here. |

Why the admin is on one origin: the session cookie is `__Host-`, which forbids a
`Domain` attribute, and fifty registrable domains cannot share a cookie. Why drafts
are only on the preview origin: a draft rendered on a live host is a draft in the
public's cache. The preview origin must route `{base}/*` and `_folio=` requests to
Folio, either in-process through `folio.handle()` or, for a separate front end,
through a service binding.

The admin origin comes first: a request on `sites.admin` is the admin's before any
registry row is considered, so no row, whatever slipped past validation, can take
sign-in offline. And **every hostname is unique** across live hosts, preview origins
and the admin origin: no host may be two of those.

### The registry

`sites` holds one row per site and per group, and `site_hosts` maps each live
hostname to one site. A platform admin manages both from the **Sites** screen, or
over `{base}/api/sites` (platform tier): `GET`/`POST /sites`, `PATCH`/`DELETE
/sites/:id`, `PUT /sites/:id/hosts`.

| Field | Rule |
| --- | --- |
| `id` | `^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$`, unique across sites and groups, immutable. `shared`, `default` and `*` are reserved. |
| `kind` | `site` or `group`. One level of groups, and a site is in at most one. |
| `status` | `draft`, `preview` or `live` (sites only) |
| hosts | lowercased, no port, unique across the deployment |
| `preview_origin` | stored as `new URL(x).origin`; `https:`, or `http:` on `localhost` and `*.localhost` |

The migration inserts the `default` site's row (`live`, no hosts, no preview origin),
so an existing deployment that turns `sites` on finds its content under a site it can
give hostnames to. It cannot be deleted. Deleting anything else is refused while it
still owns content (stories, assets, folders, tags, forms, redirects, form
responses) or, for a group, sites. Its grants, tokens, shares and preview grants go
in the same batch.

**Status is a gate on serving**, and it is Folio's, not the host's:

| Surface | `draft` | `preview` | `live` |
| --- | --- | --- | --- |
| a live host | no site | no site | the site |
| the preview origin | only `site/enter`, `draft/enter` and `exit`, `share`, `asset/:key`, a request whose grant verifies for this site, or a share that covers a story this site serves | the site | the site |

"No site" is never `default` or another site. `handle()` returns `null`, and a reader
answers as a site with no content, so **an unregistered hostname, a site's live hosts
before it is live, and a draft site's preview origin without a grant or share are
all the host's 404.** A share on a draft site is how a stakeholder sees a page
before launch: the share cookie admits the request, and the share still limits it to
its one story.

Status governs serving: `handle()`, the reader, `folio.cacheProps` and the
page-shaped v1 reads (`pages/{path}`, `documents/by-path/…`). It does not stop a
credentialed script reading a document by id, by query or by search, exactly as it
can read a draft today.

**The registry is cached** in each isolate for 10 seconds, refreshed by the first
request after that, read on a primary session so a lagging replica never hands out
one older than the last write. The isolate that writes drops its copy at once. A
registry edit therefore purges `site:<id>` twice, now and again 25 seconds later, so
a page a stale isolate rendered inside its window cannot stay cached. Every write
fires the `siteChanged` hook with the changed row (`null` once deleted).

`sites.resolve(req, registry)` replaces only the first step, choosing a candidate
site id from the request. Folio still gates whatever it answers: a group, `shared`
or a site whose status keeps it closed is no site.

### Scopes and chains

Every story, asset, folder, tag, form and redirect belongs to exactly one **scope**:
a site, a group, or the reserved `shared`. Reads walk a **chain**, nearest first:

| Scope | Chain |
| --- | --- |
| site `alpha` in group `north` | `alpha`, `north`, `shared` |
| site `bravo`, no group | `bravo`, `shared` |
| group `north` | `north`, `shared` |
| `shared` | `shared` |
| `default`, with no `sites` | `default` |

**References, links, collections, search, forms and assets resolve only within the
chain of the site being rendered**, and the admin's pickers offer only the chain. An
id outside it resolves exactly as a deleted one does. **Writes never flow up:** an
editor on `alpha` reads a shared page and cannot change it.

A site's blocks and document types are one set for the deployment. A shared page
renders on every site in its chain, so every site must be able to render every block
it holds; variation between sites belongs in the site's settings, not in a different
block registry.

### Fallback, forks and the root

A site serves each path by walking its chain, nearest first:

1. the scope's story at the path, if **live**: it serves;
2. if it was live and has been **unpublished**: `gone`. This is how a site suppresses
   an inherited page;
3. a **redirect** of the scope's at the path: it redirects;
4. otherwise the next scope.

Within one scope a redirect beats an unpublished row, as it always did on a single
site; across scopes the walk above holds. Collections, search, `reader.stories()` and
the sitemap dedupe by the same walk, so a sitemap never advertises a URL that
redirects on that site.

**Overriding an inherited page is a fork.** *Fork into Alpha* (`POST {base}/~alpha/api/stories/:id/fork`)
copies the page, as a draft, into the site at the same slug, taking the source's
published document with fresh uids and recording `forked_from`. Publishing the fork
shadows the source, unpublishing it suppresses the path, deleting it falls back to
the inherited page. A fork needs the parent path to be the site's own, or top level:
forking `info/parking` into a site that inherits `info` is refused with "fork Info
first". Creating a page by hand at an inherited path is the same override.

**Later edits to the shared page do not reach a fork.** That is the accepted cost of
not patching by block id, where a shared edit that deleted or retyped a block would
orphan every site's patch silently. A fork whose source has been published since
reads "the shared version has changed since you forked it", with a link.

A scope has at most one **root** (`path = ''`). A site gets one only by *Create home
page* or by forking an inherited root, and a scope's root can be deleted exactly when
a scope above it has one to take over.

Deleting a page that shadows an inherited one does not write an auto-redirect at its
path, so it falls back rather than redirecting away from the page that replaces it.
A *rename's* redirect is a different thing and outlives its fork.

### Layered globals and settings

Each singleton in `globals`, and the settings type, has one **layer document per
scope**: `sng_<type>:shared`, `sng_<type>:<group>`, `sng_<type>:<site>`, and plain
`sng_<type>` for `default`, so every existing singleton id is untouched. `resolve()`
merges the chain's layers, most general first, into `Resolution.globals[name]`.

The merge is **per field of the layer's root block**:

| In the more specific layer | Result |
| --- | --- |
| key absent (and, for a blocks field, no children in the slot) | inherited |
| `null` | removed |
| a `max: 1` blocks field whose child has the inherited child's type | one object, merged recursively |
| a `max: 1` blocks field whose child has a different type | replaced by that child |
| a blocks field with children | the array, replacing the inherited children |
| any other value | replaced |

Link and JSON values are replaced whole, never merged structurally; a link merged
over a link is a value nobody wrote. In a layer's `i18n`, an absent key inherits the
layer below for that locale, and `null` keeps its meaning (untranslated, fall back to
the merged source value); it never means removed.

Inheriting needs a way to delete a key, so the mutation log has `unset`
(`{ t: 'unset', uid, field, locale? }`), and an undo of a `set` on an absent key is an
`unset`. This is why `PROTOCOL_VERSION` is 5 and open tabs reload on the deploy.

**The editor labels every field** *Inherited from Shared*, *Overridden here* or
*Removed here*. *Override* writes the inherited value; for a `max: 1` blocks field it
inserts a child of the inherited child's type with empty `data`, so its fields stay
inherited one by one. *Reset to inherited* is `unset`. *Remove* is `set` to `null`.

**A site or group layer starts bare** (`data: {}`, no preset, no title): a root
seeded with defaults would override every inherited field. Only the `shared` layer,
the bottom of every chain, seeds with the host's declared defaults. On a multi-site
deployment `default` is an ordinary site, so its layer is bare too. **A preview never
writes a layer into existence:** a layer with no row reads as absent, and a row is
created only by an editor's first write.

**Site settings** are the same thing under a name. `sites.settings` names a
singleton type whose root block's fields are the site-level ones (a theme, feature
flags, a logo, contact details, navigation). It is always loaded as a global and
layers as every global does. A host reads the merged value with
`folio.settings(resolution)`, a plain nested object in the resolution's locale, or
`null` with no settings type; `resolution.site` carries the registry fields. The
Sites screen's *Settings* tab lists a link into the ordinary editor for each scope's
layer, which is a document with a draft, a preview, a publish and a history like any
other. `folio.audit` reports, per site, every `required` field with no value in the
merged settings; that is the only place `required` is read across layers, since one
layer alone is partial by design.

Records, and singletons not named in `globals`, do **not** layer. A store record
merged over a national retailer record is a `reference` the host's block reads both
ends of; folding it into Folio would put a second inheritance mechanism beside
references.

### Permissions: three tiers, stored as grants

A person's role is not a column on the user. `site_roles (user_id, scope_id, role,
role_from)` holds **grants**:

| `scope_id` | Tier | Gives |
| --- | --- | --- |
| a site id | site role | the role on the site's own content |
| a group id | site role, group-scoped | the role on the group's content and every site in it |
| `shared` | shared-content role | the role on shared content |
| `*` | platform | the role everywhere. **`*` with `admin` is a platform admin.** |

A person's effective role on a scope is the highest of their grants on it, on `*`,
and (for a site) on its group. **Reads flow up the chain and writes never do:** a
role on a site implies `viewer` on its chain, and nothing flows down.

**Platform-tier routes** are the registry, users, tokens, auth events, reindex,
migrate, audit and bulk describe. They need `*` with `admin`. A site's own admin
manages that site's content, forms and settings but not its registry row and not
who else has access. The permission constants say which is which: `ADMIN` is the
platform tier and `SCOPE_ADMIN` is admin on the request's scope, and `Access.tier`
is `'platform'` or `'scope'`.

With no `sites` every person has one grant, on `*`, and it means what it always did.

**Grants that do not reach the scope of a request are a `403` naming it**, and a
`404` for a row outside the fence. The one exception is `site/start`, which admits a
caller who may preview a site with no role on it. A grant naming a scope that no
longer exists is ignored and listed on the Access screen.

On the Access screen, and over the API, a person's grants are edited as a **whole
set**: `POST /users` and `PATCH /users/:id` take `grants` (a record of scope id to
role, e.g. `{ "alpha": "editor", "north": "publisher" }`) on a deployment with
`sites`, and refuse it without one. Naming both `role` and `grants` is a `400`, and
inviting someone on a multi-site deployment needs one or the other. A bare `role`
there means that role on every scope.

### Signing in: directory groups to grants

A `RoleMapper` may answer `Role | RoleGrants | null`, where `RoleGrants` is a record
of scope id (or `*`) to role. A bare role is `{ '*': role }`. `roleFromClaim`'s map
values become `Role | { scope, role } | array of those`, highest match **per scope**:

```ts
roleFrom: roleFromClaim({
  claim: 'groups',
  map: {
    'cms-platform': 'admin',                                   // '*'
    'cms-national': { scope: 'shared', role: 'publisher' },
    'cms-north': [{ scope: 'north', role: 'publisher' }, { scope: 'alpha', role: 'admin' }],
  },
}),
```

`completeSignIn` treats the mapper's answer as **the whole grant set**, replacing
what is stamped `role_from` this provider. A changed set revokes the person's other
sessions and preview grants and records one `role_changed` event with before and
after. `null` refuses the sign-in of a person who holds grants this provider placed.
Provider-set grants cannot be edited by hand (`409`). An entry naming a scope that
is not in the registry is dropped with a log line and an `auth_events` note, and if
nothing remains, the answer is `null`.

Two things are refused **at construction** on a deployment with `sites`, naming the
provider: `provision.role` (one role for every stranger is a role on every site), and
`roleFromClaim`'s bare `default` for the same reason. `provision.create` needs a
`roleFrom`, because only the mapper can say where a created person may work.

### The scope in the URL, and bound tokens

The scope is a path segment: `{base}/~alpha/edit/:id`, `{base}/~alpha/api/stories`,
`{base}/~shared/api/v1/documents`, `{base}/~north/mcp`,
`{base}/~alpha/api/space/socket`. `handle()` strips it and passes it on in an
internal header it first deletes from every inbound request, so one mechanism covers
the admin, a WebSocket, an MCP client, a v1 script and a pasted link.

A scoped route with no scope on a multi-site deployment is `400 site_required`.
Unscoped routes ignore the segment: sign-in, `/api/me`, passkeys and sessions, the
registry, users, tokens, auth events, reindex, migrate, audit, `/api/schema`, and v1
`sites` and `sites/resolve`. With no `sites` a `~` segment is a `404`. Changing scope
in the admin is a page load, which is also why a scope's open documents and sockets
never outlive it.

A **token** is bound to a scope or to none. `POST /tokens` takes `site` (`shared`, a
group or a site, never `*`). A token bound to `alpha` writes `alpha` and reads its
chain; bound to `north` it writes the group and every site in it; bound to `shared`
it upserts the shared catalogue. It supplies its scope when the URL has none, and
another scope is a `403` except a read up its chain. **A bound token can never hold
`admin`** and is refused by every platform route. A token bound to a scope that has
since been deleted is a `403` at use.

The story socket carries the effective role on the story's scope, so a site editor
on a shared page is a viewer. The space channel is per scope: `space` for `default`,
`space:<scope>` otherwise.

### Preview across origins, and the handoff

The admin and a site's preview origin share no cookie, and for fifty registrable
domains never could. A person signed in on the admin reaches drafts on a preview
origin through a **one-time, site-bound handoff**:

1. **Admin origin.** `GET {base}/~<site>/site/start?next=<path>`. The route checks
   the caller may preview the site, screens `next` (a path, never an origin), inserts
   a `site_grants` row with a 60-second code, and redirects to
   `<preview origin>{base}/site/enter?code=…&next=…`.
2. **Preview origin.** `site/enter` consumes the code in one statement, so two
   redemptions cannot both win. It sets `__Host-folio_grant` (`folio_grant` on
   `http:`), `Secure; HttpOnly; SameSite=None; Partitioned; Path=/`, expiring with the
   grant (the earlier of 24 hours and the session's own expiry), and redirects to
   itself with `check=1`.
3. **`check=1`.** If the cookie came back, redirect to `next`. If not, render "your
   browser refused the preview cookie" and, in an iframe, tell the admin
   (`grant-blocked`), which offers *Open preview in a new tab*.
4. **The page.** The grant authenticates reads on the preview origin and nothing
   else.

**Who may preview, and what they see.** A person may preview a site when their
grants give `READ_DRAFT` on **any scope in the site's chain** (the site, its group,
`shared` or `*`), and they then see the **whole chain's drafts**. So the national
team previewing a shared draft on `alpha` also sees `alpha`'s drafts; the page is the
site as it would look with everything published. **Preview is read-only:** a grant
confers no write, reaches no admin route and no socket, and is not a role on the
site.

**A grant is re-checked against current roles on every read.** One statement
requires the grant row, a live and unexpired session (or an unrevoked token), and a
current `site_roles` row for its holder that still gives `READ_DRAFT` on the chain.
Signing out, being removed, having a grant edited or losing one to an SSO change ends
every preview it admitted on the next request. There is no revocation step to
remember.

`partitioned` because the pane is a cross-site iframe: a `SameSite=Lax` cookie is
never sent there and Safari blocks unpartitioned ones. The cookie is keyed by the
top-level site too, so the pane's grant is visible only inside the admin, and a
top-level *Open preview* lands in the preview origin's own partition. It works in
current Chrome, Firefox and Safari 26.2 or later.

The pane previews a story `X` at path `P` as `P?_folio=preview&_folio_id=X`, so the
national team previews the shared page itself on a site that forked it, not the fork,
with a banner "Alpha overrides this page".

Every response Folio gives on a preview origin carries
`Content-Security-Policy: frame-ancestors <sites.admin>`, except the policy an asset
route sets for itself, which is never replaced. On a preview origin a host's own
`reader.page()` route answers the chain's drafts to any request whose grant, session or
token may preview the site, with no draft cookie, and answers them `no-store`; a share
still reads only its one story, and a live host never answers a draft. With `draftMode`,
`{base}/draft/enter` on a preview origin accepts a grant in place of a session (and with
neither redirects to `site/start` with `next` pointing back).

`auth: 'open'` admits every preview origin without a grant and logs a warning at
construction.

### Shares

A share is minted as `<preview origin>{base}/share?t=…`, targets the preview origin's
copy of the page, records the site it renders on (`shares.site_id`) and redeems only
there. Minting needs `PUBLISH` on the story's scope, and the render site names itself
with `?site=` (defaulting to the request's scope when that is a site), which must be
under the story's scope and have a preview origin, so the national team shares a
shared page on any site. A share on a draft site admits the request for its one story
only; the reader so admitted reads nothing else, though it still reads the site's
published globals so the page has its header.

### Caching: the key and the tags

The Workers Cache key is path, entrypoint, `ctx.props` and version. **It is not the
host.** So the site, and the **surface**, go into the props:

```ts
return this.ctx.exports
  .CachedPages({ props: await folio.cacheProps(req, this.env) })
  .fetch(req, { cf: { cacheKey: folio.cacheKey(req.url) } })
```

`folio.cacheProps(req, env)` answers `{ site, surface }` for a request a site serves,
and `{}` for no site, the admin origin or a deployment with no `sites`. The surface
is in the key so that headers a host sets only on its preview origin
(`X-Robots-Tag: noindex`, Folio's `frame-ancestors`) can never be served on the live
site, and a tag purge reaches every props variant. `cacheVerdict` treats the grant
cookie as a Folio credential, so no draft request reaches the cached entrypoint.

On a preview origin, `page.headers` from `reader.page()` also carries
`Content-Security-Policy: frame-ancestors <sites.admin>`, so a page your route renders can be
framed by the admin and by nothing else. It is never on a live host or a single-site
deployment, and a CSP you set yourself should include the same `frame-ancestors`.

With `sites`, a render on `alpha` (in group `north`) emits:

| Tag | Purged by |
| --- | --- |
| `site:alpha` | a registry edit touching `alpha`, twice; the degraded fallback |
| `story:<id>` | as on a single site |
| `global:<name>` | publishing the **shared** layer of the global or the settings type |
| `global:<name>@north`, `global:<name>@alpha` | publishing that layer. Emitted **whether or not the layer exists**, so the first publish of a layer reaches pages that rendered without it |
| `type:<name>@<scope>`, `type:*@<scope>` | a publish of that type (or any type) in that scope |
| `path:alpha:<path>` | a publish, unpublish, delete, path change or redirect change at that path in any scope whose sites include `alpha` |
| `form:<id>` | as on a single site |

Path values are URI-encoded like every tag, so `stores/a` is `path:alpha:stores%2Fa`.
`folio.cacheHeaders(resolution, { story })` still takes the resolution alone, because
`resolution.site` and `resolution.path` carry what the new tags need. Reindex and
migrate purge everything.

A publish in the shared scope purges the `path:` tag on every site under it, which is
how a shared page reaches fifty sites within a minute without a reverse index.

Everything in this section is unobservable locally. [`scripts/cache-probe.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/cache-probe.mjs) takes
the new arguments for exactly this: `--admin <origin> --site <id> --preview <origin>`
reports a MISS then a HIT on the live host, a MISS on the preview origin while the
live entry is warm (the entries are separate), and both purged by one publish.

### Headless front ends

A front end that serves every hostname from one Worker needs three things, all
under `{base}/api/v1` and so a promise:

- **`GET {base}/api/v1/sites/resolve?host=<host>`** answers the gate's result for a
  host as a first request would see it: `{ site: { id, name, group, status }, surface }`,
  or `404` for no site. For a draft site's preview origin it adds `grantRequired:
  true`, so the front end sends the visitor through `site/start` instead of treating
  the host as unknown. Unscoped, `READ`.
- **`GET {base}/api/v1/sites`** lists every `preview` and `live` site with its hosts
  and preview origin, for a front end that keeps its own host map. A bound token sees
  its scope's sites only. `siteChanged` payloads carry the changed row, so the map
  refreshes on the event and not on a timer.
- **`GET {base}/~<site>/api/v1/pages/{path}`** is `reader.page()` over HTTP:
  `{ story, document, resolution, draft, access }`, with the tags in a
  `folio-cache-tags` response header (absent for a draft and for a page the visitor
  gate did not call public). The caller names the surface it serves with `?surface=live|preview`
  (default `live`), and a site that surface would not serve is a `404`, unless the
  caller holds `READ_DRAFT` on the site's chain or a grant for it. `?status=draft`
  needs the same. A front end cannot see a draft by lying about the surface.
  `documents/by-path/…` applies the same gate. A headless front end forwards the
  visitor's `Cookie` on its service-binding call to the preview origin's
  `{base}/~<site>/api/v1/…?status=draft`, and the grant authenticates that read.
  A miss on `pages/{path}` or `documents/by-path/{path}` is still a `404` with the
  usual envelope, and now says why: `error.miss` is the same `FolioMiss` that
  `reader.miss()` answers (`redirect` with `to` and `status`, `gone`, or `not-found`,
  with `headers`), computed in one batch. A client that treats any 404 as a miss is
  unchanged, and one that wants to answer 301 or 410 needs no second request.

Fallback, shadowing and layering are Folio's rules; rebuilding them from document
reads would be a second implementation that drifts.

**Telling a front end what to purge.** A purge reaches only the entrypoint that
issues it. Every hook payload that triggers one (`published`, `unpublished`,
`pathsChanged`, `deleted`, `updated`, `migrated`, `reindexed`, `formChanged`,
`redirectsChanged`, `siteChanged`) carries `purge: { tags: string[] } | { everything:
true }`, exactly what Folio's own purger asked for, taken from the purger's return
value so it cannot drift from what was issued. A headless host's hook forwards it to
its front end's cached entrypoint. Every payload also gains `site`: the scope that
owns what changed (`default` on a single-site deployment, `null` for `migrated` and
`reindexed`, and the row's own id for `siteChanged`).

### Host admin pages

`admin.pages` (see "Extending the admin") on a deployment with `sites` lives on `sites.admin`: a host
page is the admin's own origin, framed, and `requireEditor` answers `null` anywhere else. A `deployment`
page needs no scope and is drawn at the bare mount; a `site` page is per site, gets `folio_scope`
under `{base}/~<scope>`, and renders a site chooser at the bare mount. `folio/host` and the admin
carry the scope on every request the page makes.

### What a host does

The host-side changes are short and are collected as a procedure in
[`UPGRADING.md`](../UPGRADING.md#turning-sites-on-what-the-host-changes-2026-09-29-v100) and as an
integration checklist in [`AGENTS.md`](../AGENTS.md#a-multi-site-host): a `route` that
answers absolute URLs, `folio.reader(env, req)` (or `{ site }`; with neither it
throws) everywhere a reader is built, `folio.cacheProps(req, env)` on the cached loopback, a redirect from
`{base}/*` on live hosts to the admin, and DNS and routes for the three kinds of
hostname.

## Many brands in one deployment

Many sites share a design by default: one block registry, one set of document types,
one preview, and variation as a per-site settings document. That is right for a
portfolio of sites that differ by theme, and wrong for two brands that share nothing but
an agency. Two brands may each have a block called `pageRoot` and a type called `page`
with incompatible fields, and one of them may import a global stylesheet that would
restyle the other's editor. A **brand** is the unit of design: a named registry (blocks,
types, globals, preview shell, forms policy, describer and content migrations) that a
site belongs to. One Worker, one D1, one R2 bucket, one admin origin and one sign-in
serve every brand.

```tsx
const folio = createFolio<Env>({
  …,
  brands: {
    atlas: { label: 'Atlas Guides', blocks: aaaBlocks, types: aaaTypes },
    harbour: { label: 'Harbour Travel', blocks: hbrBlocks, types: hbrTypes },
  },
  sites: { admin: 'https://cms.example' },
})
```

Every read goes through the scope's brand, a chain never crosses a brand and there is no
`shared` scope, the Vite plugin's `blocks` is a record with one preview bundle per brand,
and hook payloads and sign-in mails say which brand they are for. Without `brands`
nothing changes beyond a few additive fields (`brand: null` on hook payloads and `/me`
scopes).

**A new brand only when the component code differs; a new site is always data.** Colour,
type, spacing and logo belong in the site's settings document. A host's root loader
writes them into the server-rendered HTML as CSS custom properties, so every site
downloads the same stylesheet and uses all of it. The cached page carries its own site's
tokens, and a settings change is a `siteChanged` purge. A typeface a site chooses is a URL
in its settings, linked from the loader, not a bundled `@font-face` per site. Fifty sites
that share components are one brand. A site that needs a different *component*, not a
different value, is the point where a second brand pays for itself.

**It is off unless you say so**, and it supersedes the "every site renders every block it
holds" premise of the previous chapter only for a deployment that configures
`createFolio({ brands })`. Without that key nothing in this handbook changes.
[The configuration reference](configuration.md#many-brands-in-one-deployment) has every
key. Turning it on is the point of the checklist in
[`UPGRADING.md`](../UPGRADING.md#0013-and-turning-brands-on-2026-09-30-v100), and
[`AGENTS.md`](../AGENTS.md#a-multi-brand-host) is the host-side integration guide.

### A site belongs to one brand

`0013` adds a nullable `sites.brand`. The platform admin sets it when creating a site or
group (the Sites screen has a brand field), and it is fixed once the scope holds
content: a group and its sites share one brand, and a site cannot join a group of
another. A row with no brand, or a brand the config does not name, is **left out of the
registry**. It has no chain, its hosts are your router's 404 and every `~<scope>` answers
`404 No site or group`, the same fence as an unknown scope. `GET {base}/api/sites` still
lists it, with `brand: null`, so a platform admin can repair it.

**A chain never crosses a brand, and a branded deployment has no `shared` scope.** A
site's chain is itself and its group, a group's is itself, and `~shared` is a `404` with
nothing to write to. So every row a request can reach (through a reference, a
collection, a search, a form, an asset picker, a fork or a global layer) was written
against the registry that renders it. The layers seed accordingly: the bottom of a chain
is a group, or a site with no group, and a brand's declared defaults are what its sites
start from.

### Every read goes through the scope's brand

A request's scope decides its brand once, in `withScope`, and every route reads its
schema, types, globals, forms policy and describer from that brand. Creating a `guide`
under a scope whose brand declares no such type is `Unknown document type`. Off a
request each entry point finds its brand from what it holds:

| Entry point | Its brand |
| --- | --- |
| `folio.reader(env, req)`, the `?_folio=` preview branch | The gated site's |
| `folio.render`, `folio.renderGlobal`, `folio.settings` | `resolution.site.brand`; without a resolution that names a site, `render` throws |
| `folio.runSchedules`, `folio.draft`, `folio.write` | The story's own scope's, because a cron tick or an id carries no request |
| `folio.migrate`, `folio.reindex`, `folio.audit` | Each brand in turn |

`folio.registry` throws on a branded deployment. `folio.registryFor(brand)` answers a
brand's block registry, and `(await folio.reader(env, req).site())?.brand` is how a host
learns the brand of a request. **That one lookup is the only place a host should decide
a brand**: nothing else should read a hostname to guess.

The sweeps walk the brands. `continueFrom` on a branded deployment is
`<brand>/<inner>`, each call covers one brand in `brands` order, and in a migrate report
`complete` means every brand's backlog, so a loop that reads the last report ends
correctly. A brand's migrations run over that brand's scopes only, and ids carry the
brand (`harbour/0001-…`) because `schema_migrations` is one table keyed by id. The
routes (`POST /migrate`, `/reindex`, `GET /audit`, `/migrations`) are unscoped, so on a
branded deployment they are `400 site_required`; under `~<scope>` each covers that
scope's brand and reports `brand`.

**Indexed fields, singletons and search need nothing new.** Indexed names are checked
per brand, `content_index` is keyed by story and a query binds the chain, so a field
name both brands index is two disjoint row sets. Two brands declaring one singleton name
get distinct rows per scope.

### One preview bundle per brand

The Vite plugin's `blocks` option is a record, and each key becomes its own client entry
(`folio-preview-<brand>.js` and `.css`) that mounts only that brand's blocks module. The
server's preview page for a scope links its brand's bundle and stylesheets, wraps with
its brand's `previewWrap` and draws only its brand's globals. Folio's shell writes
`<html data-folio-brand="<id>">`, so a brand's stylesheet can be authored under
`[data-folio-brand="<id>"]` and hold on Folio's shell and on your own layout, which sets
the same attribute. **A record cannot be built with `cssCodeSplit: false`**: one
stylesheet would carry both brands' CSS into both previews.

The one mistake per-brand bundles make likely is a plugin key pointing at the wrong
brand's module. The preview's bootstrap carries a digest of the server's blocks
(`name(field:kind,…)`, sorted), and `mountPreview` compares it with the registry it was
handed. On a mismatch in edit mode it draws a notice above the page naming the blocks
that are missing, extra or changed, and renders on: a preview with one stale block is
still useful. No protocol version changes, because the digest is bootstrap data.

### What an author sees

The admin fetches its manifest from the scope's own base, so the "New" menu, the
Content screen's chips, the sidebar and the pickers list that brand's types and no admin
code knows what a brand is. With no scope the manifest is neutral (no types, blocks or
globals), which is all the bare shell needs before it redirects to the caller's first
scope. The scope switcher lists each site or group by name under an optgroup for its brand, the tab
title is `<crumb> · <site name> · Folio` on any multi-site deployment, and the Sites
screen shows and sets each row's brand. The admin is not themed per brand.

`/me` carries a `brand` per scope and, on a branded deployment, a `brands` list (so the
Sites screen can offer a brand with no site yet). Its `sites.settings` is null, because
each brand has its own settings type; the Sites screen's Settings tab lives under a scope
(`~<scope>/sites`) and lists that brand's scopes. The settings singleton also appears in
every scope's Globals group.

### Agents and scripts

`GET {base}/~<site>/api/v1/schema` answers the brand's manifest plus `scope: { id, name,
kind, brand }`, and without a scope on a branded deployment is `400 site_required`,
naming the `~<site>` form: a script that asked without a scope has to be told which
brand it meant. A scoped MCP session's `instructions` gain a sentence, "This session is
scoped to site '<name>' (`<id>`) of brand '<label>'; documents, types and blocks of
other brands are not visible, and get_schema describes this brand only.", and every tool
description lists that brand's types and blocks. A token bound to a site (`POST /tokens`
with `site`) carries its brand with it, so a token for one brand cannot write another's
even at an unscoped URL. An unscoped route that picks a brand from a `~<scope>` in the
URL checks the caller reaches that scope first, and answers `403` otherwise.

### Host pages and brands

`admin.pages` is deployment-wide, because the admin is one origin and one sidebar. A `site` page
narrows itself with `brands: ['atlas']`: it is drawn and admitted only under a scope of those
brands, and `requireEditor({ page })` refuses a brand-B editor passing a brand-B `folio_scope` to a
brand-A page with `This page is not part of <brand label>.` `brands` on a `deployment` page throws,
because it has no scope to take a brand from.

### What a hook or a mail is told

Every hook payload carries `brand`: the brand of its `site`, `null` on a deployment with
no `brands`. `hooks` stays deployment-wide because the runner, `await` and every purge
are deployment-level, so a handler tells brands apart by the field. `submitted` is the
usual case, one brand forwarding to its own CRM. `MagicLinkMail.scope` is `{ id, name,
brand }`, parsed from the sign-in's same-origin `next`, so one sender on the brand-neutral
admin origin can write "Sign in to Harbour Travel". `forms.verify` and `ratePerHour` are the
brand's, chosen by the site a submission arrives on.

### What it costs, and what it leaves out

- **One deploy carries every brand's code**, including its routes. Federation (a Worker
  per brand over a shared D1) would keep each brand's code apart and cost a new mode
  that forwards HTTP and WebSocket requests between Workers, an exact-build lockstep
  and two cached entrypoints, permanent surface for one topology. It is not built.
- **The host's public bundle is the host's to split.** Folio's preview bundles are per
  brand, but React Router splits by route module and matches by path, not host. A route
  tree that serves both brands' pages from one module (`/`, a CMS splat, any colliding
  path) links both brands' CSS and JS on every page. Brand-scoped CSS keeps that from
  rendering wrong, but not from being downloaded: on the first two-brand host each page
  carried the other brand's stylesheets (17 KB gzip one way, 7 KB the other) and an
  identical set of script preloads. The fix is one React Router build per brand behind
  the one Worker, picked by the gateway from the host's brand. Lazy-loading a brand's
  component inside a shared route is not a fix: its CSS misses the server-rendered head
  and the page flashes unstyled.
- **The admin origin belongs to no brand**, and passkeys bind to it, so it is chosen once.
- **A brand's id is permanent once rows carry it**, and its content migrations cannot be
  converted from unprefixed ids. Both are in `UPGRADING.md`.
- **There is no per-type site allowlist.** It is the right tool the first time one brand's
  own sites need different type sets, and until then it is a second partition beside the
  brand.
- **Auth, `hooks`, `locales` and `route` are per deployment**, and so is admin theming.
- **A brand change is refused while the scope holds content**, and is safe only on a
  scope nobody is editing: another Worker isolate answers the old brand for up to ten
  seconds.

## Content migrations

Block schemas are code and documents are data, and nothing reconciles the two on
its own. Rename `heading` to `title` in a block's `fields` and every stored
document keeps writing to `heading`, which no longer renders: the old value is
still in `blok.data`, invisible, and the field the admin now draws is empty.
Rename a *block type* and every existing instance renders "Unknown block type" in
the editor and nothing at all on the live page. Both failures are quiet by
construction, because `RenderBlok` iterates `def.fields` and reads
`blok.data[name]` — so a key the schema no longer declares is never read again.

A migration is a **pure function from a document to a list of mutations**:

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

```ts
const folio = createFolio<Env>({ blocks, types, bindings, auth, migrations })
```

That one shape is what lets the same function reach all three copies of a
document, which live in three unrelated places:

| Target | How the mutations are applied |
| --- | --- |
| A story's live draft | `StoryDO.commit` — the real log path, so it syncs to open editors, lands in the activity trail, and Cmd+Z undoes it |
| `stories.published_doc` | `applyAll` and one D1 write, batched with the watermark |
| `versions.doc` | `applyAll` **at read time**, never written back |

The alternative — rewrite the DO's `doc` row, rewrite `published_doc` and hope
the draft catches up — bypasses the mutation log, which means no sync, no
activity trail, no undo, and an open editor whose document has silently diverged
from the object's.

**Idempotence is the correctness mechanism, not a nicety.** A migration applied
to an already-migrated document produces *zero* mutations. That makes the runner
re-runnable after a partial failure, makes the ledger an optimisation rather than
a guarantee, and makes "did that actually work" answerable by running it again
and seeing nothing happen. It is implemented once, in the helpers, rather than in
every migration you write:

```ts
field.rename(blok, 'heading', 'title')            // set new, clear old — [] once done
field.remove(blok, 'legacyFlag')
field.default(blok, 'align', 'left')              // only where the key is absent
field.map(blok, 'topic', (v) => String(v).toLowerCase())
field.split(blok, 'name', { firstName, lastName })
block.retype(blok, 'quote', { size: 'large' })    // retype + seed the new fields
block.wrap(doc, blok, 'container', 'body')        // insert a parent, move the blok in
```

`ctx.each(type, fn)` walks the document's bloks of a type in uid order and
flattens what `fn` returns. Anything the helpers do not cover is written by hand
against `Blok` and `Mutation` — which is what `folio/engine` exists for, and what
its own doc comment already promised: *"host-side tooling that legitimately needs
to manipulate documents — bulk-import scripts, content migrations"*. A migration
gets no network and no clock: one that depends on either is not re-runnable, and
re-runnability is the mechanism.

Two details worth knowing. `field.rename` **clears** the old key by setting it to
`null`, because the mutation vocabulary has no delete-key — and null is already
what `resolveValue` renders as empty and what `diff` treats as equal to an absent
key. And `field.default` fills only a key that is *absent*, never one holding
`''`, `false`, `0` or an explicit `null`: those are values an editor could have
chosen, and this is a tool for filling holes rather than for overwriting
decisions. (It is the retroactive half of a field's own `default`, which is read
at creation only, so that a schema edit never changes what an already-published
page says.)

**`Mutation` gained `retype`, and the wire went to v2.** It is the one edit the
vocabulary could not express: `insert` refuses a duplicate uid and `remove`
cascades over the subtree, so "remove and re-insert under the same uid" is not a
transaction that can be written at all. A retype keeps the uid, the position and
the children, and touches no field data — a retype that needs fields added emits
`set`s alongside it. The Durable Object does **not** check that the new type
exists, deliberately: an unknown type renders as "Unknown block type" and is
fixable by another migration, whereas an object that had to hold the block
registry and keep it in step is a far worse coupling than a bad type name.
Retyping a document's *root* is refused, because a root's type is its **document**
type and changing that needs a `stories.type` update in the same breath.

**The runner is explicit, never automatic on boot.** A migration that runs itself
on the first request after a deploy runs inside a request whose CPU limit it can
exceed, on a cold Worker, with nobody watching. So it is a call:

```ts
const report = await folio.migrate(env, { dryRun: true })
// { pending: ['0001-hero-heading-to-title'], stories: 142, changed: 139,
//   unchanged: 3, mutations: 388, oversized: [{ storyId, mutations: 450,
//   transactions: 3 }], failed: [], continueFrom: 'sty_…', complete: false }
```

or `POST /folio/migrate` (`admin`), which the **Model** rail in the editor drives
with a Preview and a Run button. One call sweeps a batch of documents in `id`
order and answers a `continueFrom` cursor; the caller re-calls until it is null.
Batched rather than streamed, because a stream would have to hold a response open
across exactly the CPU limit this design exists to stay under.

A document over `MAX_TX_MUTATIONS` is **chunked, not refused**: several
transactions, and therefore several undo steps. That is the honest trade — the
alternative is refusing to migrate documents over a size, and a CMS that cannot
migrate its biggest pages is not much use — and the dry run names them, so it is
never a surprise. A chunk the object refuses is recorded per story, the story's
watermark is left alone, and the run carries on; re-running picks it up.

Two ledgers, doing different jobs. `schema_migrations` records a *completed*
sweep — a row means "this migration reached every document" — and is the audit
trail. `stories.schema_id` is the per-document watermark, which is what makes a
partial run resumable and what the editor's banner reads: a document created
today is stamped with the latest migration, because `blankSubtree` seeded it from
the current schema and it is therefore already correct. `versions.schema_id`
records the shape of the bytes in that row, so `getVersion` can apply what a
version is missing on the way out. History is never rewritten: that keeps the
record of what was actually published, and it is what makes a restore across a
migration correct, since `diff(live, target)` has to be computed between two
documents in the same shape.

**A drifted database shows a banner; it does not lock the editor.** Refusing to
serve the admin until somebody runs a migration would turn a schema drift into an
outage. An editor opening a page that is behind gets "This page has not been
updated for the latest content model", with the pending descriptions, and carries
on editing.

### The drift audit

```
GET /folio/audit   (admin)
```

A read-only report over every *published* document — one D1 query, no Durable
Objects, because it reports on what the site is actually serving:

- **orphan keys**: a key the schema no longer declares, still holding a value.
  (A `null` orphan is not reported: clearing a field *is* setting it to null, so
  counting those would mean every completed rename left permanent drift behind
  it.)
- **unknown types**: a blok whose type nothing declares any more.
- **missing fields**: a declared field a document has no key for — what
  `field.default` fills.

Plus two checks over the *schema* alone, which are code mistakes with no runtime
symptom: a `showIf` naming a field the block does not declare (`matches` is total,
so the input is simply never drawn and nothing says why), and a `summary` naming
a hidden field (the tree labels every row with a value the inspector never
shows).

And one check over a whole *document* rather than a blok or a declaration:
**document size**, which names any published document past 75% of the 8 MB
`MAX_DOC_BYTES` cap, heaviest first, with its serialised bytes and what each
locale's translations weigh inside that total. It measures with `docBytes`
(`folio/engine`), the same function the write path caps against, so the report
and the door count the same bytes. 75% because the cap has no soft landing — the
transaction that crosses it is refused whole and the edit that did it is lost —
so the warning has to arrive while there is still room to split the page or
retire a locale. It reads the published copy, so it under-states a page that has
grown since it last went live.

It is deliberately not part of the migrate path: an audit that runs as a side
effect of a write is an audit nobody reads. Adding a check is one entry in
`DOCUMENT_CHECKS`, `STORY_CHECKS` or `SCHEMA_CHECKS` ([`src/server/audit.ts`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/src/server/audit.ts)) —
every finding carries its own `check` name and travels in the report's `content`
/ `stories` / `schema` arrays, so no route, response shape or admin screen
changes.

## Content API

Everything above assumes a person in a browser. `/folio/api/v1` is the same
content for a script: token-authenticated, versioned, documented in
[`api.md`](api.md), and — the part that matters — **writing through the
same mutation log the editor writes through**.

```sh
TOKEN=folio_…
curl -H "authorization: Bearer $TOKEN" \
     http://localhost:5199/folio/api/v1/documents/by-path/about
```

```jsonc
{
  "id": "sty_9f3c1a02",
  "type": "page",
  "title": "About us",
  "path": "about",
  "url": "/about",
  "state": "live",
  "source": "published",
  "content": {
    "uid": "9f3c1a02bb47de10",
    "type": "page",
    "fields": {
      "title": "About us",
      "body": [
        {
          "uid": "1a2b3c4d5e6f7081",
          "type": "hero",
          "fields": { "heading": "Hello", "align": "center" },
          "i18n": { "fr": { "heading": "Bonjour" } },
          "actions": []
        }
      ]
    }
  }
}
```

A stored document is normalised — a flat map keyed by uid, each blok holding its
own `parent`, `slot` and fractional `order`. That is the right shape for a mutation
log and the wrong one to ask somebody's import script to construct, so the API
speaks trees: **a `blocks` field becomes an array in `fields`**, which is the shape
a block author already sees in `render`. `toNested` and `fromNested`
(`folio/engine`) are the conversion, and they are public because an importer needs
them too.

### Files

`GET /api/v1/assets` lists the library, `POST /api/v1/assets?filename=…` uploads a file
and answers `{ asset, value }`, and `PATCH /api/v1/assets/:id` edits `alt`,
`description` and, on a deployment that gates files, `access`. A body naming `folderId` or
`tags` is a `400` rather than ignored: folders and tags have no versioned routes.

On a deployment whose `gate` has `allowsAsset`, rows carry `access` (the file's own value,
`null` for inherit) and `effectiveAccess` (what the asset route enforces, `null` for
public), an upload takes `?access=`, and a `PATCH` takes `access` (`null` inherits the
folder's value, absent leaves it alone). Each answers `purge: { pending }`. A script
that loads protected files **sets `?access=` on the upload itself**, so the file is gated from
its first byte served and never exists as a public one. Elsewhere `access` is refused with
`unsupported`. A token that reads a gated file's bytes needs only `content:read`, so a
script can verify an upload it just made. See "Visitor access", "Gating files".

### Fields that take their options from a source

`GET /folio/api/v1/options/:block/:field?locale=` answers `{ source, label, status, loadedAt,
failure?, options }` for a sourced select (`404` for an unknown block or field, `400` for a field with
no `optionsFrom`). Read it before writing the field: `PATCH /fields`, `PUT /content` and `POST
/documents` refuse a value the list does not offer (`400`), and answer `503` with the code
`unavailable` when the list has never loaded. See "A document field that takes its options from a
source" under Forms.

### A write is read, diff, commit

```
PUT /api/v1/documents/sty_9f3c1a02/content
  → current  = the story's live draft, from its Durable Object
  → target   = fromNested(body.content, schema, current)
  → mutations = diff(current, target)
  → StoryDO.commit(chunk, actor) per MAX_TX_MUTATIONS
  → 200 { "changed": 1, "transactions": 1, "syncId": 42 }
```

Nothing about that is a special path, which is the whole point:

- an editor with the page open **receives the delta and re-renders**, through the
  per-keystroke machinery, with no reload;
- the activity trail says `token:import-script`;
- **Cmd+Z undoes it**, because it is an ordinary transaction;
- an unchanged payload produces zero mutations and writes nothing, so a nightly
  sync of 400 products of which 3 changed is three writes;
- the document caps refuse an oversized write at the door, with the reason.

The alternative — writing `published_doc`, or the Durable Object's `doc` row —
would have been quicker to build and would have broken all five silently, visible
only to whoever happened to have the page open at the time.

### uids, and why they are in the payload

`uid` is **optional on the way in**. Present means "this blok, updated in place";
absent means "a new one, placed between its neighbours". So a read-modify-write
preserves identity, and version diffs stay minimal, presence stays attached to the
right block, and undo stays granular. A shape without uids would make every write
a wholesale replace.

Order is **positional**: send the array in the order you want. `fromNested` keeps
the longest run of existing sibling keys it can and mints keys only for the gaps,
so inserting an item at the front of a list of fifty is one insert and zero moves.

### `merge` is the default

`PUT /content` merges unless told otherwise. An absent field, an absent `i18n` and
an absent slot all leave what is stored alone, so a partial payload is safe:

```sh
curl -X PUT -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content":{"uid":"9f3c1a02bb47de10","fields":{"title":"About"}}}' \
  http://localhost:5199/folio/api/v1/documents/sty_9f3c1a02/content
```

A slot that *is* present is authoritative for that slot, which is how a block is
removed through `PUT` at all. `mode: 'replace'` is opt-in, and is the only mode
that can discard content it was not told about — so a replace omitting `i18n` on a
blok that holds translations is **refused**, with the locales named, rather than
diffing them away. `"i18n": {}` is how you clear them deliberately.

`PATCH /fields` is the narrower tool, and skips the diff entirely:

```json
{ "fields": { "title": "New title" },
  "bloks": [ { "uid": "1a2b3c4d5e6f7081", "fields": { "heading": "Changed" } } ],
  "locale": "fr" }
```

`fields` addresses the root blok (where a document's own metadata lives), `bloks`
addresses any other by uid, and `locale` scopes every write in the request to one
language. It becomes one `set` per field and touches no structure — which is what
a bulk price update wants.

### Idempotency

`Idempotency-Key: <anything>` is hashed to a txId and handed to the log, whose
`log_tx_id` unique index already answers a resend with the delta it produced the
first time. So a retry gets `"replayed": true` with the original `syncId`, and the
log holds one transaction. Scoped **per document**, because the log is: a batch
across documents needs a key each, and the per-document results make a retry after
a partial failure precise.

Reusing a key with a *different* body is answered by the first write. That is the
contract, not a bug: the key is the identity of the write, and `replayed: true` is
how a caller notices.

### Reading a locale

`?locale=fr` reads every field through the fallback chain and drops `i18n`, because
the values are already resolved. That payload is for **reading**; writing it back
would put French into the source locale. Its `locale` field is the flag that says
so. Omit the parameter and you get the authoring shape, which round-trips.

### From the host's own Worker

A host Worker already holds the bindings and should not make an HTTP request to
itself:

```ts
const doc = await folio.draft(env, id)
const target = fromNested({ uid: doc.root, fields }, toSchemaIndex(folio.registry), doc)
await folio.write(env, id, diff(doc, target), { actor: 'sync-job', txId: 'nightly-1' })
```

Same `commit`, same chunking, same guarantees — see `POST /dev/sync` in
[`examples/demo/src/index.tsx`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/examples/demo/src/index.tsx), which is that call and a JSON body.

### Globals are ordinary documents

A singleton's id is derived (`sng_settings`), and it is addressable through every
route here: read it, write it, publish it. Reading one that nothing has opened yet
creates its row, exactly as the admin's own document list does. Creating a second
one is refused (there is no other id it could have) and so is deleting it.

### Scopes

`content:read`, `content:read:draft`, `content:write`, `publish`, `assets:write`,
`admin` — the implications are in the auth section above. Notably `content:read`
alone cannot read a draft, and `assets:write` implies nothing about content.

A **session cookie works on these routes too**, at the equivalent role, so the
admin could use them and there is one enforcement point rather than two. What
Folio does *not* do is declare its own admin routes public: those ship inside the
library and change with it, and `/api/v1` is a contract with somebody's script.
Two surfaces over one set of services.

## An MCP server, for assistants

`{base}/mcp` is the same content again, for Claude or any other MCP client: twenty-three
tools, twenty-one of them a v1 route above dispatched internally, so there is no second
implementation of the access gate, the validation or the document shape. **Connecting one
is documented in [`mcp.md`](mcp.md)** — mint a token on the admin's Access
screen, then one `claude mcp add` command.

```sh
claude mcp add --transport http folio https://your-site.example/folio/mcp \
  --header "authorization: Bearer $TOKEN"
```

Three things about it are worth knowing here, because they are design rather than detail:

- **The tool list is filtered by the token's scopes.** A tool the token cannot call is
  never offered, rather than offered and refused: the list is the only place an agent
  learns what it may do, so a list that overstates the grant is a lie told at the moment
  it decides what to attempt. A `content:read` token sees no write tools at all.
- **An agent's edit is an ordinary edit.** It goes through the mutation log like a
  keystroke, so it appears live in an open editor, reads as `token:<name>` in the activity
  trail, and comes back under Cmd+Z.
- **An agent with a shell uploads with `create_upload`, not base64.** It returns a ten-minute, single-use URL
  and a `curl` command, so the file's bytes never pass through the model (`assets:write`; see
  [`mcp.md`](mcp.md#7-uploading-files)). `upload_asset` keeps `data`, capped at 256 KB, and takes a `url` the
  Worker fetches. All three take `access`.
- **`upload_asset`, `create_upload` and `update_asset` set who may download a file.** Both take an optional
  `access`, from the site's gate field: `get_schema` answers the vocabulary as
  `assetAccess`, and a site that does not gate files refuses the argument. `update_asset`
  (the eighteenth tool, `assets:write`) also edits `alt` and `description`, and takes
  `null` to inherit the folder's value. An agent loading protected material passes
  `access` on the upload, so the file is never public. Changing a public file's access
  queues the cache purge, and the answer reports `purge.pending`.
- **`list_field_options` is how an agent learns what a sourced field accepts** (`content:read`,
  the v1 options route). `patch_fields` and `write_content` refuse a value the list does not
  offer (`invalid params`, naming the field, the source and this tool) and a list that has never
  loaded is a server condition (`unavailable`).
- **`preview_document` returns an image**, so an assistant can see whether a page looks
  right rather than infer it from markup. That one needs a Cloudflare Browser Rendering
  binding; without it the tool answers the draft URL and the rendered HTML and says why.
  It cannot work against a local dev server, because Cloudflare's browser is remote.

On by default; `createFolio({ mcp: false })` turns it off.

## Verified

[`scripts/sync-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/sync-test.mjs) (17 checks) exercises the engine against both `vite dev`
and the production build: bootstrap, cross-client delta, self-ack, presence,
draft persistence, watermark catchup, that a client-side `cloneSubtree` duplicate
arrives at another connected client as one transaction and both converge, publish,
and that a published page contains no `<script>`.

[`scripts/history-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/history-test.mjs) (19 checks) covers versioning: checkpoints, publish
writing a version, list ordering, that the list omits document payloads, that a
restore diff is minimal, that restoring leaves the published page untouched until
re-published, diff round-tripping, and the activity trail.

[`scripts/fields-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/fields-test.mjs) (75 checks) covers the richer field types: link
resolution for every kind, upload and header dimension sniffing, serving and
resizing, focal points, per-usage alt text, richtext rendering and per-field
constraints, reference resolution in both draft and published modes, tolerance of
values written before these fields existed, and that nested field objects diff
correctly. Two are load-bearing:

- renaming a page updates every link pointing at it — including links inside
  richtext — while leaving the linking documents byte-for-byte unchanged, and
- a story that references itself renders once rather than forever.

[`scripts/migrate-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/migrate-test.mjs) (38 checks) covers content migrations against the
demo's own two ([`examples/demo/src/migrations.ts`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/examples/demo/src/migrations.ts)): the seeded rows, which
genuinely predate them, reaching all three copies of a document — a connected
editor receiving the change as a delta with no reload, the published page
rendering the new field, and an old version previewing correctly because it is
migrated on read while its stored bytes stay untouched. Plus the two properties
everything else leans on: a dry run that writes nothing at all, and a second run
that reports zero changes.

[`scripts/auth-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/auth-test.mjs) (42 checks) covers identity and access against the demo's
own `magicLink` provider: the editor redirecting when signed out and the API
answering 401, an unauthenticated socket upgrading and then closing 4003, an
unknown address answered byte-identically to a known one with no link sent, a
sign-in link that works exactly once, a transaction and a publish attributed to
the session rather than to what `hello` and `x-folio-actor` claimed, an editor
refused a publish and a create, a viewer given a read-only socket whose `tx` comes
back as a `reject`, a read-only token refused a write and refused a socket
entirely, a cross-origin mutation refused, and — after signing out — the editor and
the socket both refused while the published page carries on serving to anyone.

[`scripts/collections-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/collections-test.mjs) (45 checks) covers collections against the demo's
`insight` type and its `insightList` block: twenty-five insights, one left
unpublished, filtered and sorted and paged over HTTP; `total` counting every match
rather than the page; a filter on an unindexed field answering 400 with the field
named; a French query matching a translated title while an untranslated field falls
back; an index page rendering the right six in the right order with no `<script>`;
`?page=2` continuing where page one stopped; a preview saying it lists published
items while the document being previewed shows its own draft title in a list it
belongs to; delete and unpublish each dropping the rows and the total; the host's
own `/archive` route querying with no block involved; and `POST /folio/reindex`
sweeping every document and then changing nothing. One is a regression guard rather
than a feature test: **a story id reachable only from a richtext link mark still
resolves to a real `href`**, because a link mark stores an id and no href, so a
resolution narrowed to link *fields* would render every internal prose link as
plain text with nothing failing.

[`scripts/space-test.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/space-test.mjs) (26 checks) covers the space channel with three clients —
two story sockets on two different documents plus a space socket, which is the
minimum that can show what it is for. Cross-story presence, as the signed-in
identity rather than what the client asserted, and with no session id or expiry
anywhere on a presence frame; each editor seeing which document the other is in;
neither appearing in the other's per-block presence, because they are in different
documents; the selection arriving on *both* channels, since that duplication is
deliberate; a rename through the HTTP API arriving as `story.updated` naming every
path in the moved subtree and attributed, so the client that caused it can ignore
its own echo; both editors converging on the reloaded tree with the server's own
URLs; a publish and a delete each reaching every open editor; an unversioned frame
refused and closed 4001; and a departure announced so an avatar disappears rather
than lingering. One is a regression guard rather than a feature test: **per-block
presence on a story socket still works and now names a field**, because the space
channel duplicates the selection and must not have replaced anything.

Every script runs against a live dev server (and the engine tests
against the production build via `vite preview`). [`scripts/e2e.sh`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/e2e.sh) starts it on a free
port with its own state directory and passes the origin as `FOLIO_E2E_BASE`; run by hand
against `pnpm dev`, the scripts fall back to port 5199. They sign in first, through
[`scripts/lib/auth.mjs`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/scripts/lib/auth.mjs): the demo's `send` logs the link and stashes it at a
localhost-only `/dev/last-signin`, which is the stand-in for a mailbox that lets
these run with no mail credentials at all.

## The exported surface

Every name Folio ships, what it is for, and — from `v1.0.0` — a semver promise
about it. Removing or narrowing anything below is a major bump, which is the whole
reason this section exists: it was written by walking the barrels against the docs
and finding **103 names that appeared nowhere a consumer could read**, at the one
moment when un-exporting was still free. Thirty-seven of them were internals that
had leaked through an `index` re-export and are gone; the rest are here.

The subpaths and asset exports in `package.json`, and who each is for:

| Subpath | For |
| --- | --- |
| `folio/core` | Defining blocks and rendering a `Resolution`. The whole contract for a host that does not mutate documents. |
| `folio/engine` | Document *tooling*: bulk imports and content migrations. `apply` outside a transaction bypasses sync, undo and multiplayer, so ordinary host code has no business here. |
| `folio/server` | `createFolio` and everything a host's Worker wires up. |
| `folio/vite` | The build plugin. |
| `folio/form` | `useFolioForm`, the optional headless hook that binds a form descriptor to a host's own inputs. React, client-side. |
| `folio/render` | `FolioDoc`, the component that renders a resolved document, and `RenderRichtext`, which renders a richtext value you hold outside a block. Both live consumers import `FolioDoc`. |
| `folio/preview` | The preview bundle's own entry. Folio's, not a host's. |
| `folio/host` | The browser helper for a host page shown in the admin's frame: `framed`, `announce`, `notice`, `connectHostPage`, `scope`, `scoped`. No dependencies. |
| `folio/host.css` | `folio-host.css`: Folio's semantic tokens as `--folio-*` and an opt-in element layer under `body.folio-host`. A CSS asset, also served at `/folio-host.css`. |
| `folio/admin-entry` | The prebuilt admin bundle (`dist/admin/folio-admin.js`), which the Vite plugin emits and serves. Folio's, not a host's. |

`folio/server` also exports `HOST_PAGE_HEADERS`, `HOST_PAGE_ICONS`, the types `FolioEditor`,
`FolioEditorUser`, `FolioEditorToken`, `FolioEditorOptions`, `FolioAdminConfig` and `HostPage`, and
the `Folio` methods `editor`, `requireEditor`, `signInUrl` and `originAllowed`.

**What is deliberately *not* exported**, because each has been asked for and
refused: `ShareGrant` (what a live share link authorises — a second gate built out
of it would not be the gate `handle()` runs), the socket's server-side frames and
the admin↔preview `postMessage` protocol (Folio's private wire between its own
admin and its own Durable Object; `PROTOCOL_VERSION` guards a stale tab and is not
a compatibility surface), and the writer internals behind `folio.write`.

### `folio/core`

**Registries.** `toRegistry(blocks)` turns the array of `defineBlock` results you
naturally write into the name-keyed `Registry` object that `createFolio({ blocks })`
and the schema helpers read. It also accepts an object that is already keyed. It
throws on a repeated block name, or on an object key that is not its block's
`name`, because a last-wins registry would drop a block with nothing to say so. A
host that builds a registry itself, to share one between its Worker and its render
code, calls it once and passes the result to both.

**Caching.** `cacheHeaders(resolution, opts)` and `cacheTags(resolution, opts)`
take `CacheHeaderOptions` and `CacheTagOptions`; both answer the matching
`CacheHeaders` / `CacheTags`. `cacheControl(maxAge = 0)` is the `Cache-Control`
half of `cacheHeaders` on its own, for a host assembling the headers itself: a
shared-cache `s-maxage` of a week, `must-revalidate`, and a browser `max-age` of
`maxAge` seconds (0 unless you pass a positive number, on purpose, since a purge
cannot reach a browser's copy). Pair it with a `Cache-Tag` from `cacheTags`, never
alone: a response with `Cache-Control` and no tag is cached for a week with no way
to purge it. `SITE_TAG` (`"site"`) is on every tagged response, so a page over the
tag budget is still reachable by a whole-site purge, and `ANY_TYPE_TAG`
(`"type:*"`) is on a page whose collection query has no `type` filter and so
cannot name the types it lists. A host purging by tag by hand purges both of them
alongside the `storyTag` / `typeTag` it computed. See [Caching](#caching).

**Assets.** `AssetTransform` is the width/height/fit/format/quality set
`ResolvedAsset` carries, and `FocalPoint` is the `{ x, y }` an `asset` field
records per *use* rather than per file. `asAssets` and `resolveAssets` are the
plural readers a `multiasset()` field needs, beside the documented singulars.
`asAsset(value)` is the tolerant reader for one stored asset value: it answers an
`AssetValue`, or `null` when the value is absent or has no usable location. It
accepts the URL string an older `asset()` field stored as well as the object
form, and it refuses a `url` that fails the link allow-list, which is what makes
it safe to put the result straight into an `src` or `href`. Read a raw field
through it rather than casting `fieldValue(...)`.
`EMPTY_RESOLUTION` is the correct `Resolution` for resolving a bare asset value
that has no references to resolve — a card image, a favicon — rather than a
convenient one: `resolveAsset` reads only `assetBase` from it. See
[Assets](#assets).

**Richtext.** `RichtextDoc` is the document; `RichtextNode` and `RichtextMark` are
its nodes and marks, with `RichtextNodeName` and `RichtextMarkName` the name
unions a `richtext()` field's `allow` lists are drawn from. `RichtextLimits` is
what `sanitiseRichtext(doc, limits)` enforces — and that function is the second
line of defence rather than decoration, because content also arrives from an
import or straight over the Content API, where the editor's own ProseMirror schema
never saw it. `isRichtextEmpty` is the "render nothing" test a block wants before
emitting a wrapper, and `fromPlainText` builds a document from a string, blank
lines separating paragraphs. See [Richtext](#richtext).

**Links.** `LinkKind` is the union `multilink({ allow })` narrows over.
`isLinkEmpty` asks whether a link has enough filled in to be worth rendering. See
[Links](#links).

**Collections.** `ContentWhere` is one clause of a `ContentQuery` — a `TextOp`
against a string or list, or a `RangeOp` (`gt`/`gte`/`lt`/`lte`) against a number
or date. See [Collections](#collections).

**Localisation.** `translationStatus(doc, schema, locale)` answers a
`TranslationStatus`, whose gaps are `TranslationGap` — a uid, a block type, a
field and its label, so a report can say "hero → heading" without holding the
schema. See [Localisation](#localisation).

**Forms.** A block that renders a form receives a `ResolvedForm` whose `fields` are
`ResolvedFormField`: the question already resolved through the locale chain (so a
host writes no locale code), with `name`, `kind`, `label`, `required`, the
optional `help`, `placeholder`, limits and `options`, and two fields that are
always present, `row` and `grow`, so a host can lay questions out on a grid
without calling `formLayout`. Import the type when a field component takes one as
a prop. Steps add `ResolvedFormStep`, `LayoutStep`, `FormStep` and `MAX_FORM_STEPS`; the
round trip adds `readSubmitStatus`, `statusLocation`, `SUBMIT_STATUSES`,
`DEFAULT_STATUS_MESSAGES` and the types `SubmitStatus` and `SubmitStatusRead`; and the
answer validator the submit route runs is public as `checkSubmission` and `stepStatus`,
with `AnswerRefusal`, `SubmissionCheck` and `StepStatus`. See [Forms](#forms).

**The publish projection.** `indexRowsFor(...)` answers `IndexRow[]` — a locale, a
field, and the text or number written into `content_index`. A host importer that
writes `published_doc` directly has to write the same rows a publish would, which
is the only reason it is public. See [Collections](#collections).

**Document types.** `typeByName` is the manifest lookup; `isRouted` is true for
the one kind that lives in the page tree and owns a URL; `titleFieldOf` names the
field a type titles itself by. All three exist so a host's own code can make sense
of a `StoryMeta` or a `DocumentType` it was handed. See
[Document types](#document-types).

### `folio/engine`

**Identifiers.** `newUid()` is the uid Folio allocates for a new blok: 16 hex
characters (64 bits) from `crypto.getRandomValues`. An importer that builds
bloks by hand rather than through `fromNested` should use it, so its uids have the
same entropy as the editor's. Nothing parses a uid and everything compares one, so
older, shorter uids stay valid.

**The nested document shape**, which is what a bulk import builds rather than
allocating uids and fractional orders by hand. `NestedInput` is one node on the
way *in* — an absent `uid` means a new blok, an absent `type` inherits the stored
one — and `NestedValue` is what a field holds inside it. `fromNested` and
`toNested` take `FromNestedOptions` and `ToNestedOptions`. `NestedError` is the
class `fromNested` throws, carrying the path it refused at, so an importer can
report *which* node was wrong. See [Content API](#content-api).

**The clipboard**, shared with the admin's copy-and-paste: `parseClipboard(text,
schema)` validates untrusted text and answers a `ParsedClipboard` — the bloks, and
where they came from — or an error, refusing rather than throwing.

**The socket's client half.** `parseClientFrame` answers a `ClientFrame`, which is
a `ClientMsg` plus the wire version; `HelloIdentity` is the actor, name and colour
a client announces itself with. Exported for a test harness standing in for the
admin. The *server* frames are not exported: nothing public produces one.

### `folio/form`

`useFolioForm(form: ResolvedForm, options?: FolioFormOptions): FolioForm`, and the types
`FolioForm` and `FolioFormOptions`. Nothing else is exported; the framework-free pieces it
uses are in `folio/core` (`formLayout`, `formState`, `prefillAnswers`, `checkSubmission`,
`stepStatus`, `readSubmitStatus`). `react` is a peer dependency, and the bundle imports
nothing but `react` and Folio's core chunks. Options are `search`, `values`, `messages`,
`transport` (`'fetch'` default, or `'native'`), `idPrefix` and `onSubmitted`. See
[The `folio/form` hook](#the-folioform-hook).

### `folio/server`

**Hooks.** Each event's payload is a type: `PublishedHookPayload`,
`UnpublishedHookPayload`, `CreatedHookPayload`, `PathsChangedHookPayload`,
`CheckpointedHookPayload` and the rest, all reachable through `FolioHooks`. A
typed `published` hook wants its payload named whether or not prose does.
`StoryChange` is what an `updated` payload lists: `title`, `slug`, `parent` or
`ord`. See [Hooks](#hooks).

**Auth providers.** The options each shipped provider takes: `PasskeyOptions`,
`TrustedOptions`, `CloudflareAccessOptions` and `RoleFromClaimOptions`. See
[Auth](#auth).

**Access.** `TokenActor` is the token arm of `Actor`; `TokenRow` is an API token as
a screen or a report draws it — scopes, who minted it, when it was last used,
whether it is revoked. Its sibling `UserRow` is the editor equivalent. See
[Auth](#auth).

**Migrations, audit and reindex.** `folio.migrate(env, opts)` takes
`MigrateOptions` and answers a `MigrateReport`, whose `oversized` entries are
`MigrateOversized` — a document whose migration produced more mutations than one
transaction may carry, and the transactions it was split into. `MigrationStatus` is
what `GET {base}/api/migrations` answers, for a host typing that fetch or writing
its own drift check. `folio.audit(env, opts)` takes `AuditOptions` and answers an
`AuditReport` of `ContentFinding`, `StoryFinding` and `SchemaFinding`;
`DocumentSizeFinding` narrows a `StoryFinding` with the published byte size and
what each locale weighs inside it. `folio.reindex(env, opts)` takes
`ReindexOptions`. See [Content migrations](#content-migrations).

**The Content API.** `ApiDocument` and `ApiDocumentMeta` are the shapes
`{base}/api/v1/documents` answers, and `ErrorEnvelope` is the `{ error: { code,
message } }` every refusal carries. Both exist so a host calling its own API in
TypeScript does not have to keep a second copy of the shape. See
[`api.md`](api.md).

**Reads.** `ContentWhere` is re-exported from core so a host holding a `folio`
object needs one import. `documentUsage(db, id)` answers a `DocumentUsage` of
`UsageRef` — what points at a document, for the warning before deleting it.
`VersionKind` distinguishes a `publish` from a `checkpoint` in a `VersionMeta`.
`TranslationStatus` is core's, re-exported for the same reason.

**Caching.** `CacheHeaderOptions` and `CacheTagOptions`, as in core, plus
the tag vocabulary a host purging by hand needs next to `storyTag`, `typeTag` and
`globalTag`: `SITE_TAG` and `ANY_TYPE_TAG`, the same constants `folio/core`
exports, described there. And `CacheVerdict` — `'cache'`, `'bypass'` or `null`, the decision
`cacheVerdictFor` reaches for one request. Its `'bypass'` rules are the
load-bearing half: caching is per-*entrypoint* and never Worker-wide, because a
request cookie is not a bypass condition and a Worker-wide rule would put admin
JSON in a shared cache. See [Caching](#caching).

**The Durable Object.** `createStoryDO(config)` takes a `StoryDOConfig`, which is
how a host whose D1 binding is not named `DB` builds its own `StoryDO`.

**The describe seam.** `anthropicDescriber(options)` takes
`AnthropicDescriberOptions`. It is the only place in this library that names a
vendor, and it holds no privileged access to anything: it returns a `describe.fn`,
so deleting it would cost a host twenty lines and no capability. See
[Assets](#assets).

## Not built yet

Custom field types defined by a host project (the **sourced select** covers "pick from the host's
data", and a **plural** external pick, a multi-value select with a source, is not built: use a block
list of one-field blocks, see "Data documents"). An **admin surface for outbound
webhooks** — the publish hooks fire and a host's own code can act on them, but a
*configured* webhook with a delivery log is what a client asks for on day one.

Within localisation: translated slugs (a French URL contains English words), and
per-locale publishing. Both are deliberate and both are additive later — see the
section above.

Within auth, **spec 28 has landed**
([`docs/specs/foundation/auth-providers.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/foundation/auth-providers.md)) — see "Auth" above: a
trusted-identity provider kind with a Cloudflare Access helper, SSO role
mapping through `roleFromClaim`, per-domain enforced providers and an
`auth_events` table with a `sweepAuth` retention sweep. **Passkeys have
landed too**, as spec 29 ([`docs/specs/foundation/passkeys.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/foundation/passkeys.md)) — see
"Passkeys" above. One thing that spec's own gate does not yet cover: the
hand-rolled WebAuthn verifier is proven against a synthetic authenticator,
not against real devices — `test/fixtures/webauthn/` is still empty, and a
`todo` in `pnpm test` names the gap rather than hiding it. **Site-visitor
access control has landed**, as spec 31 ([`docs/specs/platform/visitor-access.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/platform/visitor-access.md)) —
see "Visitor access" above. Still deliberately out: per-story editor
permissions, passwords and TOTP. **Multi-site is built**, as spec 23 — see
"Many sites in one deployment" above — **and so are many brands**, as spec 34: see
"Many brands in one deployment" above. Sign-in link
rate limiting is per address only; the IP dimension wants a Cloudflare
rate-limiting rule at the zone.

Within collections: **full-text search has landed**, as spec 30
([`docs/specs/content-model/full-text-search.md`](https://github.com/brendanmckenzie/folio/blob/v1.5.0/docs/specs/content-model/full-text-search.md)) — see "Search" above. Still unbuilt: a
`collection` on a nested block's field (only a root block is projected, so the index
stays a fixed projection of a document), **faceted counts** ("Policy (12), AI (8)" —
one `group by` over the same predicate, genuinely easy and deliberately unbuilt
until a design asks), per-field pagination on a page with two independently paged
lists (`?page` is one number), and **filtering a query by draft state**. That last one
wants care, because half of it exists now: `GET {base}/api/v1/search` finds a draft by
title, path, type or state, so *reaching* one is no longer the gap it was. What
`content_index` cannot do is filter or sort a draft on an `indexed` field, and it
cannot in principle — those rows are written inside the publish batch, so an
unpublished document has none.

Within content migrations: no `down`, and no automated migration of a document
from one *document type* to another (it needs a root retype plus a `stories.type`
update in the same breath, with no atomicity available across the two stores;
expressible by hand). No per-block schema versioning with lazy up-conversion on
read, deliberately — a document whose shape depends on when it was last read
makes the diff, the audit and any query index ambiguous.

Within live collaboration: **collaborative richtext (a CRDT)**, which means
translating ProseMirror transactions into mutations against the blok graph and is
`y-prosemirror` rewritten — the deferred-update rule in "Live collaboration" makes
last-write-wins bearable instead, and does not pretend to merge. Also no cursors or
text selections *inside* a richtext field (they need ProseMirror decorations fed
from presence, and are only worth it alongside a CRDT), no comments or mentions on
blocks (a real want, a separate spec, and it needs persistence the space object
deliberately has none of), no continuous follow-mode, no presence on the published
site ("3 people viewing" is not a CMS feature), and no sharding of the space
object — one instance is right for a CMS's tens of editors, and sharding by
story-prefix is named as the escape hatch rather than built. One smaller gap: a
pure sibling **reorder** broadcasts nothing, because no path changes, so a peer's
tree keeps the old order until its next load. Live propagation of a *draft* edit
inside a global into another page's open preview is also unbuilt; publishing one
does reach every editor.

Within the field types: no tables in richtext, no text colour mark, and no
embedded bloks inside richtext. Host projects cannot override how a richtext node
renders, which is fine while the output is semantic HTML that CSS can style, and
will need revisiting when it is not.

Note also that `vite preview` does not proxy the browser's WebSocket upgrade, so
the admin only connects under `vite dev` or a real deploy. The test scripts use a
Node client and pass against both.

## Versioning and installing

Folio follows [semver](https://semver.org/) from `1.0.0`. A release is an annotated
git tag, `vX.Y.Z`, on a commit that has merged to `main`:

```
npm install github:brendanmckenzie/folio#v1.4.0
```

There is no npm package: `folio` is taken on the registry by an unrelated project,
and Folio installs from git. `package.json` is `private`, which stops
`npm publish` and does nothing to a git install.

What the version number promises:

- **Major**: removes or narrows the `exports` surface or a `createFolio()` config
  key: anything a host's own code can import or configure.
- **Minor**: adds to either. D1 migrations arrive in minors and are listed in
  [`UPGRADING.md`](../UPGRADING.md).
- **Patch**: fixes only.

Stored documents and the mutation log are not part of the contract, and a release
tag is never moved or deleted once pushed.

**Pin an exact tag, never a range.** `github:brendanmckenzie/folio#semver:^1.0.0`
is valid npm syntax and is deliberately unsupported: it resolves against whatever
tags exist at install time, which turns an upgrade into something that happens to
you on the next fresh install, and here every upgrade is a decision. Pin
`#v1.4.0` (or the current tag), and move it by editing the tag. Never pin a branch
or a short SHA either; both resolve differently later.

**Your lockfile still pins a commit.** npm resolves the tag to a SHA and records
it in `package-lock.json`, so `npm ci` installs byte-identical code whatever
happens to the tag later. The tag is what you read and bump; the lockfile is what
guarantees it.

[`UPGRADING.md`](../UPGRADING.md) is the procedure, including the one step that
bites everybody: `rm -rf node_modules/folio` before reinstalling, or npm skips
the package's build and leaves you with no `dist/`.

## Status

Two sites run on Folio in production, each with a staging deployment, pinned to
a release tag, with real editors and real content. Both are the author's own
client work, so read "production" as that rather than "battle-tested by
strangers". The release history is in [`CHANGELOG.md`](../CHANGELOG.md).

Breaking changes are made when a design turns out to be wrong, and from 1.0.0 they
are a major version bump rather than a deprecation cycle: no `1.x` branch is
maintained and no shim keeps a removed name alive.

MIT licensed.
