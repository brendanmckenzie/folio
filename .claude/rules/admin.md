---
paths:
  - "src/admin/**"
  - "scripts/build-admin.mjs"
---

## Admin invariants

- **One focus trap, in `admin/hooks/useFocusTrap.ts`.** All six admin dialogs use it:
  focus in on open, back to the opener on close, Tab cycle, Escape. Do not hand-roll a
  seventh — and note `autoFocus` fights it, because React applies it during commit,
  before the trap reads `activeElement` to remember the opener. The admin's toast is a
  permanently mounted `role="status"` live region; making it conditional again breaks
  announcement, which is why the unconditional render carries a comment.
- **`tokens.css`'s global layer is opt-in, and a subtree that forgets it looks like a
  padding bug.** Everything in that file outside `:root` is scoped under
  `.folio-ui` — deliberately, because the admin mounts into a *host's* document and
  must not restyle it. Apply it with `scoped()` from `admin/ui/scope.ts`, never a
  string literal. Without it a subtree silently loses `box-sizing: border-box`, so
  **every `width: 100%` control is its own padding-plus-border wider than its parent
  and is clipped at the parent's edge** — plus the one focus treatment, the UI font
  and the reduced-motion override.

  This shipped. For the whole eight-phase port the class was on `Kitchen.tsx` and
  nowhere else — the design system was reviewed on the kitchen-sink page, the one
  page that had it — so in the real admin every inspector input and every record
  field was 18px too wide. It was reported as "the right panel has no padding",
  three components away from the omission.

  **A portal must re-declare it**: `createPortal` moves a subtree to `document.body`,
  outside the shell, and CSS scoping does not follow. Four surfaces portal today and
  each carries it. `test/unit/admin/ui-scope.test.ts` asserts that, and that
  `color-scheme` is the only real property allowed outside the scope (the user agent
  reads it for the scrollbar; a subtree cannot reach that).
- **A hover-only control must not hold layout, and a `.ticked`-style edge must not be
  an inset `box-shadow`.** An inset shadow is clipped by the border radius, so a 2px
  left edge on a rounded row draws a curved bracket `(`, not a bar. `List.module.css`
- **The admin ships prebuilt, and what it imports is a devDependency.** `scripts/build-admin.mjs`
  (run by `prepare` and `pnpm build`) bundles `src/admin/main.tsx` with esbuild, React and
  tiptap inlined, into `dist/admin/`; the Vite plugin emits it at the build root (and serves it
  from `dist/` in dev), so a consumer compiles none of it.
  A package the admin imports belongs in `devDependencies`, never `dependencies`: a runtime
  dependency would put the editor back in every consumer's `node_modules`. The admin may
  code-split (`splitting`, ESM): chunks are `folio-admin-<hash>.js`, emitted beside the entry,
  and esbuild puts a chunk's CSS in the entry's `folio-admin.css`, which is the one file linked.
  The demo alone compiles from source (`adminFromSource`), which is why its `vite.config.ts`
  carries the tiptap `optimizeDeps`/`dedupe` block the plugin used to.
