import { useCallback, useEffect, useRef, useState } from "react";
import type { Page } from "../../../core/pagination";
import type { Schedule, ScheduleAction } from "../../../core/story";
import { afterWrite, expectOk, send } from "../../api";
import { OVERDUE_GRACE_MS } from "./schedules-model";

/**
 * How long after a pending row's `at` the first re-read is made, then the second.
 * The cron is a minute at best, so most schedules fire inside the first 30 seconds
 * and the editor learns of it from the first or second read; the last one, just
 * past `OVERDUE_GRACE_MS`, is the read an "overdue" judgement is made on.
 */
const MAX_WAIT_MS = 6 * 60 * 60 * 1000;
const RECHECK_AFTER_MS = [5_000, 30_000, OVERDUE_GRACE_MS + 1_000];

/**
 * One document's pending and failed schedules, and the two writes the editor makes
 * on them. A document has at most one row per action (`schedules_story_action`), so
 * this is two rows at the outside and one request of ten covers it.
 *
 * **`schedule` and `cancel` throw the server's message and do not toast it.** The picker
 * dialog is the caller of `schedule` and shows a refusal ("A schedule must be in the
 * future", "…more than ten years ahead") beside the control that caused it, with the
 * dialog still open, which a toast over a closing dialog would not do. The server owns
 * those rules (`checkScheduleTime`); the client does not restate them.
 *
 * **The read is best-effort.** A failure leaves the last answer standing: the list is
 * a receipt for work already done, and an error banner over the whole editor for it
 * would be louder than the thing it reports on.
 *
 * **A fired schedule is deleted, not marked done, and nothing tells an open editor so**
 * (an unpublish emits no space event, and a published one's is ignored by the tab of
 * the person who scheduled it, who is the one watching). So the list is re-read on its
 * own: when `reloadKey` moves (the document changed state), at `at` plus a few seconds
 * for each pending row (see `RECHECK_AFTER_MS`), and when the tab regains focus. When
 * a row that was pending has gone, `onFired` is called so the caller re-reads the
 * document's own state too.
 *
 * **`readAt` is when the rows were last read, and a judgement about lateness must use
 * it rather than the clock.** A row is only "overdue" if a read taken well after `at`
 * still shows it pending; judged from the render clock against a read taken before
 * `at`, a schedule that had fired looked like a dead cron.
 *
 * A response is applied only if it is the newest request, so a slow answer for a
 * document the editor has since left cannot overwrite the current one's.
 */
export interface DocumentSchedules {
  rows: readonly Schedule[];
  /** Epoch ms of the last successful read of `rows`. */
  readAt: number;
  schedule: (action: ScheduleAction, at: number) => Promise<void>;
  cancel: (action: ScheduleAction) => Promise<void>;
}

export function useDocumentSchedules(
  apiBase: string,
  storyId: string,
  reloadKey: string,
  onFired?: () => void,
): DocumentSchedules {
  // Tagged with its document, so a story change never shows the last one's rows.
  const [held, setHeld] = useState<{
    storyId: string;
    rows: readonly Schedule[];
    readAt: number;
  }>({ storyId, rows: [], readAt: 0 });
  const rows = held.storyId === storyId ? held.rows : [];
  const readAt = held.storyId === storyId ? held.readAt : 0;

  // The newest request wins. Bumped by every read and by a document change.
  const newest = useRef(0);
  // When a read was last *tried*, so a failing read does not re-arm its own timer in a loop.
  const triedAt = useRef(0);
  const known = useRef<readonly Schedule[]>([]);
  const fired = useRef(onFired);
  fired.current = onFired;

  const load = useCallback(async () => {
    const mine = ++newest.current;
    triedAt.current = Date.now();
    const res = await fetch(`${apiBase}/schedules?story=${encodeURIComponent(storyId)}&limit=10`);
    if (!res.ok || mine !== newest.current) return;
    const next = ((await res.json()) as Page<Schedule>).rows;
    if (mine !== newest.current) return;
    const now = Date.now();
    const gone = known.current.some(
      (old) => old.status === "pending" && old.at <= now && !next.some((row) => row.id === old.id),
    );
    known.current = next;
    setHeld({ storyId, rows: next, readAt: now });
    if (gone) fired.current?.();
  }, [apiBase, storyId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reloadKey` is the trigger, not a value the body reads; naming it is the point
  useEffect(() => {
    known.current = [];
    void afterWrite(load());
    return () => {
      newest.current++;
    };
  }, [load, reloadKey]);

  // Re-read when the tab comes back: a timer in a background tab is throttled.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "hidden") void afterWrite(load());
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  // The next time a pending row could have changed under this tab: the first
  // checkpoint past its `at` that no read has yet covered.
  useEffect(() => {
    let next: number | null = null;
    for (const row of rows) {
      if (row.status !== "pending") continue;
      for (const after of RECHECK_AFTER_MS) {
        const due = row.at + after;
        if (due <= triedAt.current) continue;
        if (next === null || due < next) next = due;
        break;
      }
    }
    if (next === null) return;
    // Capped: a delay past ~24 days overflows `setTimeout` and fires at once, and a
    // schedule may be ten years out. Reading again is what re-arms it.
    const delay = Math.min(Math.max(next - Date.now(), 0), MAX_WAIT_MS);
    const timer = setTimeout(() => void afterWrite(load()), delay);
    return () => clearTimeout(timer);
  }, [rows, load]);

  const schedule = useCallback(
    async (action: ScheduleAction, at: number) => {
      await expectOk(
        await send(`${apiBase}/story/${encodeURIComponent(storyId)}/schedule`, "POST", {
          action,
          at,
        }),
      );
      await afterWrite(load());
    },
    [apiBase, storyId, load],
  );

  const cancel = useCallback(
    async (action: ScheduleAction) => {
      await expectOk(
        await fetch(`${apiBase}/story/${encodeURIComponent(storyId)}/schedule?action=${action}`, {
          method: "DELETE",
        }),
      );
      await afterWrite(load());
    },
    [apiBase, storyId, load],
  );

  return { rows, readAt, schedule, cancel };
}
