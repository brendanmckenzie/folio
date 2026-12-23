---
name: folio-release
description: Release Folio. Use when cutting, tagging, dry-running or smoke-testing a Folio release, or changing scripts/release.mjs or release.yml.
---

# Releasing Folio

**This repository is the package.** `package.json` is at the root, `src/`,
`test/` and `migrations/` beside it, and `docs/`, `examples/` and `scripts/` are
siblings that `files` does not ship. `github:brendanmckenzie/folio#vX.Y.Z` finds
the `package.json` where npm expects it, so **`git push` is the whole of
publishing** and `origin/main` is what consumers install.

**This replaced a `git subtree split` in August 2026**, and the history is worth
knowing only so nobody reintroduces it. The package used to live in
`packages/folio/`, npm cannot install from a subdirectory of a git dependency, so
a second repository held a split of that one directory with the package hoisted
to its root. Two unrelated histories, re-derived on every release, which had to
stay byte-identical or every pinned SHA was orphaned. All of that machinery was
paying for the subdirectory. The subdirectory is gone.

What survives from it, because it was never about the split:

- **The gates run twice.** `ci.yml` runs them on every pull request (`check` and `test`
  on separate runners) and `gate` is required to merge, and it fails if any job it
  needs failed or was cancelled; `release.mjs` runs them again, locally, before it
  publishes and again in `release.yml` for a tag. It refuses to publish if any fails.
- **A pinned tag or SHA keeps resolving** as long as it stays reachable from a
  pushed ref, so a release is additive for everyone who has not bumped. Consumers
  pin an exact `vX.Y.Z` tag from 1.0.0 (`#semver:` ranges are unsupported on purpose,
  see `UPGRADING.md`), and their lockfile records the commit it resolved to; today
  that is two private sites.
- **A tag is never moved or deleted.** A repository ruleset blocks update and
  delete of `v*` tags, which is the real protection, and `release.mjs` backs it up
  by refusing a tag whose remote copy points at a different commit than the one
  it is releasing (`--tag` locally, always in `--ci`, where it reads the remote's
  current answer rather than the ref the run started from). A mistake in a pushed
  tag is a new patch version, not a retag.
- **A non-fast-forward push is refused**, because it would orphan those pins.

Changes reach `main` only through a squash-merged pull request that passed `gate`.
A release is a tag on a commit that has merged:

1. Bump `package.json` `version` to `X.Y.Z` in a PR and merge it. The same PR bumps
   `FOLIO_VERSION` in `src/server/version.ts` (MCP serverInfo reports it, and
   `folio upgrade --url` trusts it), and gives `upgrade-ledger.json`'s entry for
   `X.Y.Z` its `date`, its migrations and the exact `###` headings naming `vX.Y.Z`;
   the version and ledger tests enforce all three, and `release.mjs --tag`/`--ci`
   refuses a tag whose version is not the ledger's newest release.
2. `git tag -a vX.Y.Z <sha-on-main> -m vX.Y.Z && git push origin vX.Y.Z` (annotated, so
   it is a permanent ref).
3. `release.yml` runs `node scripts/release.mjs --tag --ci` as five jobs at once, one
   `--stage` each (`verify`: tag matches `package.json`, sits on `main`, is not a moved
   tag; `tests`; `static`: biome and typecheck; `e2e`: the sweep; `smoke`: the consumer
   smoke test), then a `release` job that `needs` all five creates the GitHub Release,
   so any failed or cancelled stage means no Release. They are separate runners and not
   parallel processes because the workers tests and the sweep must not share a machine.
   Locally, with no `--stage`, the stages run in that order on one machine. Its notes are the
   `UPGRADING.md` `###` entries whose heading names the tag (for example
   `### Roles move (v1.0.0)`), then the generated commit list.

Dry run first with Actions > release > Run workflow, giving the tag; it runs the
same gates and creates nothing.

The local script still exists for a pre-flight:

```
node scripts/release.mjs           # gate, smoke-test, print the push command
node scripts/release.mjs --tag     # …and the end-to-end sweep
node scripts/release.mjs --smoke-only  # just the consumer smoke test, on the working tree
```

It refuses a dirty tree or a branch other than `main`, runs the three gates by
exit code, then **installs this repo the way a consumer does** — `git+file:`
against itself, so it runs before the push — and checks that every `exports`
subpath resolves, that the built entries still export the names a host cannot do
without (`anchors` in `smokeTest`: add to it when a name joins the contract), and that the consumer-facing documents are in the installed
package. It then runs a **consumer boots** stage: `folio init`, the starter's own
`npm install` against the commit under test, `folio doctor --json` before and after
`db:local` (failing only on `d1.local`, then passing), `folio add block` and the
host's typecheck, `folio upgrade --json` (which must answer `hops: []`), `vite dev`
(which must answer `/` and `/folio/login` with no CommonJS error and no 5xx, and pass
`doctor --url … --check server.mounted`), and `npm run build`. A consumer's
dev server takes `dist/` for `folio/server`, not the private `folio-source`-condition
source Folio's own demo resolves, so React's CommonJS entries reach workerd raw
there and nothing else in the gates sees it. That is the only check that exercises
the package's own `prepare` build and the package running: the three gates run
against the workspace, and nobody installs the workspace.

`--smoke-only` runs just the smoke test against the working tree, snapshotted to a
throwaway ref so uncommitted work can be installed. It cannot publish, so it skips
the clean-tree and branch refusals, and it refuses `--push`, `--tag`, `--ci` and
`--force`. It needs the network, for the starter's dependencies.

`--force` exists for exactly one act, the cutover from the old split history,
whose commits are unrelated to these by construction. It is not a way past a
conflict.

Before tagging a release that touches the asset route, the tags or the purge queue, run
`scripts/cache-probe.mjs --asset` on a consumer's staging deployment. It is the only check
that a purge reaches every copy.
