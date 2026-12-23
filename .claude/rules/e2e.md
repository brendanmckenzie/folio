---
paths:
  - "scripts/**"
---

## End-to-end scripts

`scripts/*-test.mjs` drive a live dev server over plain `fetch`/`WebSocket` — no
browser. The server is on a **free port the run picks**, never a fixed 5199 (another
dev server may hold it, and the sweep needs a port per script); the scripts read the
origin from `FOLIO_E2E_BASE`, which `e2e.sh` sets, and fall back to
`http://localhost:5199` when run by hand against `pnpm dev`. Run them with:

```
./scripts/e2e.sh scripts/sync-test.mjs     # one script
./scripts/e2e-all.sh                       # all 28, one fresh database each, several at a time
./scripts/e2e-all.sh scripts/sync-test.mjs scripts/space-test.mjs   # a subset
FOLIO_E2E_JOBS=2 ./scripts/e2e-all.sh      # choose how many at once
```

**Both propagate the script's exit code**, so either can gate something. `e2e.sh` used
to discard it — `node "$SCRIPT" ... || true` with a trailing `pkill ... || true` as the
last statement — which meant the whole tier was decorative for as long as it existed.

**The sweep is parallel, and what makes that safe is that nothing is shared.** Each
script gets its own port, its own wrangler state directory (D1 **and** Durable Object
state, through `persistState` in `examples/demo/vite.config.ts` and `--persist-to` for
wrangler) and its own dev server, so "one fresh database each" is unchanged; only the
waiting is gone. `scripts/lib/e2e-sweep.mjs` is the pool: it runs `build:js` once,
migrates and seeds once into a template state directory that each script copies, hands
out ports itself, buffers each script's output and prints it whole when the script ends,
and on failure names the script's output file and dev-server log. Cold, 28 scripts take
about 35 seconds on a 10-core laptop, against about nine minutes serially before.

Knobs, all environment variables:

- `FOLIO_E2E_JOBS` — scripts at a time. Default half the CPUs, between 2 and 6. More
  is not faster: each is a vite process plus a workerd.
- `e2e.sh` alone: `FOLIO_E2E_PORT` (default a free port), `FOLIO_E2E_STATE` (default a
  fresh temp directory, removed on success and kept on failure — it never defaults to
  `examples/demo/.wrangler/state`, so a run cannot wipe the database of a dev server
  you are using), `FOLIO_E2E_TEMPLATE` (a migrated and seeded state to copy instead of
  running migrate and seed), `FOLIO_E2E_SKIP_BUILD`, `FOLIO_E2E_OUT`, `FOLIO_E2E_DEV_LOG`.

**`e2e.sh` only ever signals the server it started.** It used to `pkill -f
vite/bin/vite.js`, which would end every other run's server and any unrelated vite on
the machine; that line is why a parallel sweep was impossible. With a state directory set
the demo also starts without a Node inspector (`inspectorPort: false`), because several
servers race for 9229 and the loser dies on `EADDRINUSE`.

**Do not run the sweep alongside `pnpm test` on one machine.** The workers project
(real workerd) starves under that load and fails as `Timeout starting cloudflare-pool
runner`, which reads as a regression. CI keeps them on separate runners for that reason.

**Never run two scripts in one database.** They mutate content and are not idempotent,
so a stale database produces failures that look like real bugs. A new script needs
nothing for this: take the origin from `FOLIO_E2E_BASE` (and, for a CLI that reads the
local database, `FOLIO_E2E_STATE`) and never assume a port or a state path.

When writing a new one, follow two conventions that already exist:

- **Stamp the wire version on every frame, not just `hello`:**
  `send: (m) => ws.send(JSON.stringify({ ...m, v: PROTOCOL_VERSION }))`. The Durable
  Object refuses a frame that omits it, and a refused frame looks like a hang rather
  than an error. Import the constant from source so a version bump carries the script.
- **Sign in.** Every route needs a session. `scripts/lib/auth.mjs` exports
  `signInGlobally()`, which makes the process's `fetch` and `WebSocket` carry the
  cookie the way a browser does.
- `import './lib/ts-resolve.mjs'` first if you import library source; it resolves the
  extensionless relative specifiers the library uses.

`scripts/cache-probe.mjs` is **not** one of these and `e2e.sh` does not glob it: it
takes a deployment URL, because Workers Cache does not exist locally. A tool, not a
test, and it cannot gate a release. **There are deployments to point it at now** (each consumer site has a staging and a
production one), so the one thing no test in this repository can observe, a real cache
hit and a real purge, is finally checkable. Point it at a consumer's staging deployment.
