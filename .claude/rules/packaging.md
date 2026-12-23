---
paths:
  - "package.json"
  - "pnpm-lock.yaml"
  - "pnpm-workspace.yaml"
  - ".pnpmfile.mjs"
  - "tooling/**"
  - ".github/workflows/**"
---

## Root devDependencies, tooling and the pnpmfile checksum

**The root `devDependencies` are exactly what `prepare` runs; the rest live in `tooling/`.**
npm installs every devDependency of a git dependency before it runs `prepare`, so anything
at the root is downloaded by every npm consumer build (a cold npm install was 238 tarballs,
128 MB before this and 85, 31 MB after; most of the difference was workerd, biome, sharp and
lefthook). **pnpm needed its own fix:** it prepares a git dependency by running `pnpm install`
in the fetched tree, which reads `pnpm-workspace.yaml` and would install `tooling/` and
`examples/*` as well. `.pnpmfile.mjs` narrows that one install to the root project, keyed on
`npm_lifecycle_event === 'pnpm-install'` (pnpm's internal name for it), so a pnpm consumer
downloads the same root devDependencies an npm one does (a cold install's prepare went from
262 packages / 234 MB to 89 / 70 MB). A contributor's or CI's `pnpm install` never runs under
that event and stays recursive. Loading the file records a
`pnpmfileChecksum` in `pnpm-lock.yaml`, which Renovate's `--ignore-pnpmfile` lockfile
regeneration removes, so **every workflow's `pnpm install --frozen-lockfile` passes
`--ignore-pnpmfile`** (a new one must too, or the next Renovate PR fails it with
`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`) and a developer's plain `pnpm install` puts the line back.
**But the line must be there when a tag is cut**, because a consumer's pnpm prepares the
package with a frozen install that *does* read the pnpmfile: v1.5.2 was tagged from a
lockfile Renovate had stripped, and every pnpm host failed to install it. So `ci.yml`'s
`check` job has one deliberate exception, `lockfile carries the pnpmfile checksum`
(`pnpm install --frozen-lockfile --lockfile-only --ignore-scripts`, no `--ignore-pnpmfile`).
A Renovate PR that touches the lockfile goes red on it; fix it with `pnpm install
--lockfile-only` and push the lockfile to the Renovate branch. The checksum is of the file's bytes, so editing `.pnpmfile.mjs`, even a comment, needs a `pnpm install` and the lockfile committed. `release.mjs`'s pnpm smoke stage fails if the install covers
the workspace again, which is what a pnpm rename of the event would look like. **There is
deliberately no `prepack` script:** pnpm runs it after `prepare`, so it built twice. The root keeps `esbuild`,
`typescript`, `react`, `react-dom`, the tiptap packages, `@floating-ui/dom`, and the
type packages `tsc -p tsconfig.build.json` reads through `tsconfig.json`'s `types`
(`@types/node`, `@types/react`, `@types/react-dom`, `@cloudflare/workers-types`, `vite`).
Biome, vitest, `@cloudflare/vitest-plugin`, happy-dom, testing-library, commitlint and
lefthook are in the private `tooling/` workspace package. `publicHoistPattern` in
`pnpm-workspace.yaml` links them (and their bins) into the root `node_modules`, which is
why `./node_modules/.bin/biome`, `vitest.config.ts` and the tests work unchanged from the
root. **A new dev tool goes in `tooling/package.json` and, if a root script or config
imports it, in that hoist list. Adding to the root `devDependencies` re-bloats every
consumer install; only add what `prepare` needs.**
