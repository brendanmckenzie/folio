/**
 * The sweep that fires due schedules
 * (`../../docs/specs/platform/scheduled-publishing.md`).
 *
 * **A cron trigger on the host's Worker, not a Durable Object alarm per story.**
 * `ROADMAP.md` predicted the alarm and it is wrong, for a reason that is only
 * visible from `story-do.ts`: a Durable Object has exactly **one** alarm, and
 * `StoryDO` already spends it on the debounced draft watermark — 2s after the last
 * logged transaction, guarded by `getAlarm() === null` meaning "already scheduled"
 * (`story-do.ts`'s `applyTransaction`). The two uses cannot coexist:
 *
 *   - A publish alarm set for Tuesday makes `getAlarm()` non-null for days, so no
 *     watermark is ever written and the whole tree stops reporting unpublished
 *     changes.
 *   - Let the watermark win instead and any keystroke on Monday resets the alarm
 *     to `now + 2s`, at which point the handler has to decide which job it is —
 *     and the honest version of that is a due-time table inside every object,
 *     which is `where at <= ?` reimplemented per document in SQLite.
 *
 * A cron also answers a question an alarm structurally cannot: **"what is scheduled
 * across this site"** is one indexed D1 read here, and waking every Durable Object
 * there. A schedule nobody can list is a schedule nobody trusts.
 *
 * What is given up is exactness. Cloudflare cron granularity is a minute at best
 * and is best-effort within it, so a schedule fires on the first sweep *at or
 * after* its due time: lateness is bounded by the cron's period, earliness is
 * impossible, and "9:00" means "9:00, give or take the minute". For a CMS
 * publishing a press release that is the right trade; nothing here is a market
 * open.
 *
 * Shaped like `runMigrations` and `reindex` — batched, resumable, explicit, one
 * report — because it has their problem: it walks an unbounded set of documents
 * inside a Worker invocation that has a CPU limit. One call fires up to
 * `opts.batch` schedules and answers `continueFrom`; the caller re-calls until it
 * is null.
 *
 * Its dependency is `PublishDeps` and nothing else, which is the whole payoff of
 * `publish.ts` taking no Request: the sweep calls the same `publish()` an editor's
 * button calls, so it gets the retained version, the `content_index` write, the
 * `published` hook and Folio's own cache purge without restating any of them.
 */
import { DEFAULT_SITE, EMPTY_REGISTRY, type Registry } from "../core/sites";
import type { Schedule, ScheduleAction, ScheduleStatus, StoryMeta } from "../core/story";
import type { PurgeIssued } from "./cache-purge";
import type { HookRunnerCtx } from "./hooks";
import type { FolioRuntime } from "./runtime";
import { atLeast, effectiveRole, PUBLISH } from "./auth/roles";
import { grantMap, userById } from "./auth/users";
import { FolioError } from "./errors";
import { publish, type PublishDeps, type StorySelector, unpublish } from "./publish";
import { type FolioDb, retryRead } from "./db";
import type { DeliveryRunReport } from "./form-actions";
import {
  completeScheduleStatement,
  countDue,
  dueSchedules,
  failScheduleStatement,
} from "./schedules";
import { storyById } from "./stories";
import type { FolioLogger, ReadBindings } from "./types";

/**
 * The sweep on a deployment with `brands` (`multi-brand.md` decision 6): one
 * sweep over every due row, and each story published with **its scope's brand's**
 * deps — its titles, its projection, its layer seeds. `depsFor` answers null for a
 * story whose scope no configured brand serves, which is a failure rather than a
 * guess (a null brand serves nothing, decision 4).
 */
export interface BrandedScheduleDeps {
  db: FolioDb;
  logger?: FolioLogger;
  depsFor: (story: StoryMeta) => Promise<PublishDeps | null>;
  /** The registry, for the actor re-check; see `actorRefusal`. */
  registry?: () => Promise<Registry>;
}

/**
 * The deps one sweep runs on, for both of its doors: `folio.runSchedules` from a
 * cron and `POST {base}/api/schedules/run`. With no `brands`, the one brand's
 * `publishDeps`, exactly as before. With them, `BrandedScheduleDeps`: each story's
 * deps are its scope's brand's, built once per brand per sweep, with the registry
 * snapshot read once and only when something is due.
 */
export function scheduleDeps(
  rt: FolioRuntime,
  bindings: ReadBindings,
  hookCtx: HookRunnerCtx,
): (PublishDeps & { logger?: FolioLogger }) | BrandedScheduleDeps {
  const one = rt.brands.get(null);
  const sites = rt.sites;
  if (one) {
    const deps = one.publishDeps(bindings, hookCtx);
    return sites ? { ...deps, registry: () => sites.registry(hookCtx.env) } : deps;
  }
  if (!sites) throw new Error("folio: scheduleDeps needs either one brand or a site registry");
  let registry: Promise<Registry> | null = null;
  const built = new Map<string, PublishDeps>();
  return {
    db: bindings.db,
    logger: rt.logger,
    registry: () => (registry ??= sites.registry(hookCtx.env)),
    depsFor: async (story) => {
      registry ??= sites.registry(hookCtx.env);
      const brand = rt.forScope(await registry, story.site ?? DEFAULT_SITE);
      if (!brand?.brand) return null;
      let deps = built.get(brand.brand.id);
      if (!deps) {
        deps = brand.publishDeps(bindings, hookCtx);
        built.set(brand.brand.id, deps);
      }
      return deps;
    },
  };
}

/** How many schedules one call fires before handing back a cursor. */
export const DEFAULT_SCHEDULE_BATCH = 25;

/** Ceiling on `batch`, so a caller cannot ask for a run that outlives the request. */
export const MAX_SCHEDULE_BATCH = 200;

/**
 * How many times a schedule is retried before it is marked `failed` and left
 * alone.
 *
 * Bounded rather than infinite, and retried rather than failed on the first
 * stumble, because the two failure modes want opposite answers: a transiently
 * unreachable Durable Object is fixed by trying again a minute later, and a
 * document whose publish genuinely cannot succeed would otherwise be retried every
 * minute forever, filling a log with the same line and burning a batch slot that
 * other schedules need. Three attempts is roughly three minutes on a
 * once-a-minute cron, which is long enough to outlast a blip and short enough that
 * an editor watching for their page notices.
 */
export const MAX_SCHEDULE_ATTEMPTS = 3;

export interface ScheduleFailure {
  /** The schedule row, so a caller can cancel or reschedule it. */
  id: string;
  storyId: string;
  action: ScheduleAction;
  reason: string;
  attempts: number;
  /** True once `attempts` reached `MAX_SCHEDULE_ATTEMPTS`: this will not be
   * retried, and an editor has to reschedule it. */
  givenUp: boolean;
}

export interface ScheduleRunReport {
  /** Schedules that were due and examined in this call. */
  due: number;
  /** Story ids published by this call. */
  published: string[];
  /** Story ids unpublished by this call. */
  unpublished: string[];
  /**
   * Schedules dropped because the document they name no longer exists — not a
   * failure. An instruction to publish something that has been deleted is not an
   * instruction, so the row goes rather than being retried three times and
   * retained as a broken schedule for a document nothing can show.
   */
  dropped: string[];
  failed: ScheduleFailure[];
  dryRun: boolean;
  /** Pass back as `continueFrom` to sweep the next batch. Null when this call
   * reached the end of what was due. */
  continueFrom: string | null;
  /**
   * The form delivery pass (`form-actions.md` decision 12). Present only on
   * `folio.runSchedules`'s answer for a call whose own `continueFrom` came back null,
   * so a host looping on the cursor runs deliveries once per tick, after every due
   * schedule has been published. Never on `POST {base}/api/schedules/run`.
   */
  deliveries?: DeliveryRunReport;
  /** The delivery pass threw after the schedules were swept; the error is in the log. */
  deliveriesFailed?: true;
  /**
   * The asset purge pass (`asset-access.md` decision 10): the drain of the queued edge
   * purges, after deliveries, on the same terms (the call that finishes the sweep, and
   * only on a deployment whose gate has `allowsAsset`). `issued` is what was asked of
   * Workers Cache, null when nothing was due or there was no capability; `pending` is
   * every scope's rows not yet purged.
   */
  assetPurges?: { issued: PurgeIssued | null; pending: number };
  /** The drain's call failed (or the pass threw); the rows stay queued and the next tick retries. */
  assetPurgesFailed?: true;
  /**
   * How many schedules are still pending and due, asked directly after the run.
   *
   * **A diagnostic, never a loop condition.** Loop on `continueFrom`. A schedule
   * that failed transiently in this very call is still pending and still due, so
   * `while (remaining > 0)` spins on it — which is why there is no `complete` flag
   * here, unlike `MigrateReport`. That flag would be an invitation to write
   * exactly that loop.
   */
  remaining: number;
}

const EMPTY = (dryRun: boolean): ScheduleRunReport => ({
  due: 0,
  published: [],
  unpublished: [],
  dropped: [],
  failed: [],
  dryRun,
  continueFrom: null,
  remaining: 0,
});

export interface ScheduleRunOptions {
  /**
   * The instant to compare against. Defaults to `Date.now()`.
   *
   * Injected rather than read, so a test — and `scripts/scheduled-test.mjs` — can
   * fire a schedule set for next Tuesday without waiting until Tuesday. Nothing in
   * production passes it, and it is deliberately not readable off the HTTP route:
   * see `routes/schedules.ts`.
   */
  now?: number;
  batch?: number;
  /** The previous call's `continueFrom`. An opaque `(at, id)` cursor, not an id. */
  continueFrom?: string | null;
  /** Reports what would fire and writes nothing — no publish, no row cleared. */
  dryRun?: boolean;
}

/**
 * One batch of the sweep.
 *
 * The order inside the loop is **publish, then clear the row**, and it is the one
 * ordering decision in this file that matters. Clearing first would be at-most-once:
 * a failure between the two loses the publish silently and forever, which is the
 * failure this feature cannot have. Publishing first is at-least-once — a crash
 * between them leaves the row pending and the next sweep publishes again, costing a
 * second `versions` row for byte-identical content. One redundant version beats one
 * page that never went live.
 *
 * Every schedule is attempted inside its own `try`. A sweep that died on one story
 * and skipped the rest is the bug to avoid, and it is the same discipline
 * `runMigrations` applies per document.
 */
export async function runSchedules(
  deps: ((PublishDeps & { logger?: FolioLogger }) | BrandedScheduleDeps) & {
    /**
     * Only the schedules whose story one of these scopes owns, and `remaining`
     * counted over them too: `POST {base}/~<scope>/api/schedules/run` on a
     * deployment with `brands`, which is authorised on one scope and fires only
     * its brand's (`multi-brand.md` decision 6). Absent is every schedule — the
     * cron's sweep, which covers every brand.
     */
    scopes?: readonly string[];
    /** The registry, for the actor re-check. Absent is a deployment with no `sites`. */
    registry?: () => Promise<Registry>;
  },
  opts: ScheduleRunOptions = {},
): Promise<ScheduleRunReport> {
  const logger = deps.logger ?? console;
  const now = opts.now ?? Date.now();
  const dryRun = opts.dryRun === true;
  const batch = Math.min(
    Math.max(Math.trunc(opts.batch ?? DEFAULT_SCHEDULE_BATCH), 1),
    MAX_SCHEDULE_BATCH,
  );

  const resuming = (opts.continueFrom ?? null) !== null;
  const { rows, next } = await retryRead(() =>
    dueSchedules(deps.db, now, opts.continueFrom ?? null, batch, deps.scopes),
  );
  if (rows.length === 0) {
    // **One read, and this branch is where that claim is paid.** The ordinary cron
    // tick on a site with nothing scheduled lands here, and `remaining` is 0 by
    // construction: an unresumed read of "pending and due" that finds nothing is
    // itself the answer, so asking `countDue` would be a second query for a fact
    // already in hand (`0003_schedules.sql`'s note on the partial index).
    //
    // A *resumed* call is different and has to ask. Empty then means "nothing due
    // after the cursor", and a row that failed transiently earlier in this run is
    // behind the cursor, still pending and still due.
    return {
      ...EMPTY(dryRun),
      remaining: resuming ? await retryRead(() => countDue(deps.db, now, deps.scopes)) : 0,
    };
  }

  const report: ScheduleRunReport = { ...EMPTY(dryRun), due: rows.length, continueFrom: next };

  for (const row of rows) {
    if (dryRun) {
      // Tallied as if it had worked: a dry run reports the *intent*, and asking
      // whether each publish would have succeeded means performing it.
      const bucket = row.action === "publish" ? report.published : report.unpublished;
      bucket.push(row.storyId);
      continue;
    }

    try {
      const [workflow, story] = await workflowFor(deps, row);
      const refusal = await actorRefusal(deps, row, story, now);
      if (refusal !== null) {
        // Not retried: a revoked token does not come back, and three sweeps would only
        // delay the red line the editor and the Schedules screen are waiting to show.
        report.failed.push(await recordFailure(deps.db, row, refusal, logger, true));
        continue;
      }
      if (row.action === "publish") {
        await publish(workflow, story, row.actor);
        report.published.push(row.storyId);
      } else if (row.action === "unpublish") {
        await unpublish(workflow, story, row.actor);
        report.unpublished.push(row.storyId);
      } else {
        // An action nothing declares. Reachable only from a hand-written row or a
        // future value written by a newer deploy: `schedules.action` carries no
        // CHECK constraint on purpose (`0003_schedules.sql`), so the guard is
        // here. Failed rather than dropped — the row is somebody's instruction and
        // deleting one this code does not understand is not this code's call.
        throw new FolioError("unsupported", `Unknown schedule action '${String(row.action)}'`);
      }
    } catch (err) {
      if (err instanceof FolioError && err.code === "not_found") {
        // The document has been deleted. `deleteStoryStatement` batches the
        // schedule cleanup so this is normally unreachable; it is still handled,
        // because a delete racing this sweep and a schedule written by a script for
        // an id that never existed both land here.
        await clearRow(deps.db, row, logger);
        report.dropped.push(row.id);
        continue;
      }
      report.failed.push(await recordFailure(deps.db, row, reasonOf(err), logger));
      continue;
    }

    // The publish has committed, so this row's work is done. See the at-least-once
    // note in this function's own doc comment for why the clear comes second.
    await clearRow(deps.db, row, logger);
  }

  report.remaining = await retryRead(() => countDue(deps.db, now, deps.scopes));
  return report;
}

/**
 * The deps a row's story is published with, and how `publish` is to find it. With
 * no `brands` that is the one set of deps and the id, exactly as before. With them
 * the row is read here, once, and handed to `publish` as the row, so the brand
 * lookup costs no second read: the story's own scope is the only scope a cron tick
 * has, and its brand is its chain's (decision 5). A story that is gone is
 * `not_found`, the same answer `publish` gives for it.
 */
async function workflowFor(
  deps: (PublishDeps & { logger?: FolioLogger }) | BrandedScheduleDeps,
  row: Schedule,
): Promise<[PublishDeps, StorySelector]> {
  if (!("depsFor" in deps)) return [deps, row.storyId];
  const story = await retryRead(() => storyById(deps.db, row.storyId));
  if (!story) throw new FolioError("not_found", "Unknown story");
  const branded = await deps.depsFor(story);
  if (!branded) {
    throw new FolioError(
      "bad_request",
      `No configured brand serves the scope '${story.site ?? "default"}' this story belongs to`,
    );
  }
  return [branded, story];
}

/**
 * Deletes a row whose work is finished, swallowing a failure to do so.
 *
 * Swallowed rather than thrown, and this is the second half of the at-least-once
 * choice. The publish has already committed by the time this runs, so a throw here
 * would abort the whole sweep and skip every schedule behind this one — the exact
 * bug the per-schedule `try` exists to prevent, arriving through the back door. The
 * row instead stays pending and the next sweep republishes: a redundant `versions`
 * row for byte-identical content, which is the cost the ordering already accepted.
 *
 * **Not** counted as a failure. `attempts` is deliberately left alone: the publish
 * worked, so incrementing it would march a perfectly healthy schedule toward
 * `status: 'failed'` three sweeps from now.
 */
async function clearRow(db: FolioDb, row: Schedule, logger: FolioLogger = console): Promise<void> {
  try {
    await completeScheduleStatement(db, row.id).run();
  } catch (err) {
    logger.error(
      `folio: fired the schedule for ${row.storyId} but could not clear it; the next sweep will repeat it`,
      err,
    );
  }
}

/** One failed attempt, written to the row and described for the report. */
async function recordFailure(
  db: FolioDb,
  row: Schedule,
  reason: string,
  logger: FolioLogger = console,
  final = false,
): Promise<ScheduleFailure> {
  const attempts = final ? MAX_SCHEDULE_ATTEMPTS : row.attempts + 1;
  const givenUp = attempts >= MAX_SCHEDULE_ATTEMPTS;
  const status: ScheduleStatus = givenUp ? "failed" : "pending";
  // Best-effort: a failure to record a failure must not abort the rest of the
  // sweep. The report still names it, and the row stays pending, so the next sweep
  // retries — with `attempts` unchanged, which is the safe direction to be wrong in
  // (a retry too many, never a schedule abandoned without a trace).
  try {
    await failScheduleStatement(db, row.id, attempts, status, reason).run();
  } catch (err) {
    logger.error(`folio: could not record a failed schedule for ${row.storyId}`, err);
  }
  return { id: row.id, storyId: row.storyId, action: row.action, reason, attempts, givenUp };
}

/**
 * **A schedule does not outlive the credential that set it**, so "revocation is
 * immediate" stays true for work already queued. `row.actor` is the string
 * `actorString` wrote: a `users.id`, or `token:<name>`. The sweep re-resolves it
 * the way a request would and answers why it may no longer publish, or null.
 *
 * - `token:<name>`: some token of that name is neither revoked nor expired. The row
 *   stores the name and not the id (the version trail's own convention), so two
 *   tokens sharing a name are one identity here, and either one keeps it alive.
 * - a user: the row exists and `PUBLISH`'s role holds on the story's scope
 *   (`effectiveRole`, the rule `withActor` applies to a request).
 * - no actor: a row from a script or an older build; it fires, as it always did.
 */
async function actorRefusal(
  deps: { db: FolioDb; registry?: () => Promise<Registry> },
  row: Schedule,
  story: StorySelector,
  now: number,
): Promise<string | null> {
  const actor = row.actor;
  if (actor === null) return null;
  if (actor.startsWith("token:")) {
    const name = actor.slice("token:".length);
    const live = await retryRead(() =>
      deps.db
        .prepare(
          "select 1 as n from api_tokens where name = ? and revoked_at is null and (expires_at is null or expires_at > ?) limit 1",
        )
        .bind(name, now)
        .first(),
    );
    return live
      ? null
      : `The token '${name}' that set this schedule has been revoked or has expired`;
  }
  const user = await retryRead(() => userById(deps.db, actor));
  if (!user) return "The user who set this schedule no longer exists";
  const registry = deps.registry ? await deps.registry() : EMPTY_REGISTRY;
  const meta = typeof story === "string" ? await retryRead(() => storyById(deps.db, story)) : story;
  const role = effectiveRole(grantMap(user.grants), registry, meta?.site ?? DEFAULT_SITE);
  return role !== null && atLeast(role, PUBLISH.role)
    ? null
    : "The user who set this schedule no longer holds the publish role on this site";
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
