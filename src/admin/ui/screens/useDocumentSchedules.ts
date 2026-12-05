import { useCallback, useEffect, useState } from "react";
import type { Page } from "../../../core/pagination";
import type { Schedule, ScheduleAction } from "../../../core/story";
import { afterWrite, expectOk, send } from "../../api";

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
 * would be louder than the thing it reports on. `reloadKey` re-reads when the document
 * changes state (a manual publish, or a schedule firing under an open editor, moves
 * `state` or `publishedAt`), since a fired schedule is deleted rather than marked done.
 */
export interface DocumentSchedules {
  rows: readonly Schedule[];
  schedule: (action: ScheduleAction, at: number) => Promise<void>;
  cancel: (action: ScheduleAction) => Promise<void>;
}

export function useDocumentSchedules(
  apiBase: string,
  storyId: string,
  reloadKey: string,
): DocumentSchedules {
  // Tagged with its document, so a story change never shows the last one's rows.
  const [held, setHeld] = useState<{ storyId: string; rows: readonly Schedule[] }>({
    storyId,
    rows: [],
  });
  const rows = held.storyId === storyId ? held.rows : [];

  const load = useCallback(async () => {
    const res = await fetch(`${apiBase}/schedules?story=${encodeURIComponent(storyId)}&limit=10`);
    if (!res.ok) return;
    setHeld({ storyId, rows: ((await res.json()) as Page<Schedule>).rows });
  }, [apiBase, storyId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `reloadKey` is the trigger, not a value the body reads; naming it is the point
  useEffect(() => {
    void afterWrite(load());
  }, [load, reloadKey]);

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

  return { rows, schedule, cancel };
}
