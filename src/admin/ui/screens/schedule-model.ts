import type { Schedule, ScheduleAction } from "../../../core/story";
import type { BadgeTone } from "../Badge";
import {
  actionLabel,
  MAX_ATTEMPTS,
  outcomeOf,
  outcomeTone,
  relativeLabel,
  whenLabel,
} from "./schedules-model";

/**
 * Scheduling from the editor, as pure functions
 * (`docs/specs/platform/scheduled-publishing.md`, "The editor's own surface").
 *
 * The site-wide Schedules screen (`schedules-model.ts`) lists and cancels; this is the
 * half that *creates*, plus the one-line "what is pending on this document" the editor
 * shows beside the publish status. It reuses that file's `outcomeOf` rather than
 * restating what overdue and stuck mean, so the two screens cannot disagree about a row.
 *
 * `test/unit/admin/schedule-model.test.ts` runs all of it in Node with no DOM.
 */

/** The hour a new schedule's picker opens on: the start of a working day, tomorrow. */
const DEFAULT_HOUR = 9;

/**
 * The string an `<input type="datetime-local">` takes for an instant, in the **browser's
 * own timezone**: `2026-12-08T09:00`. The input has no timezone of its own, so a value
 * is always local wall-clock time, which is exactly what an editor means by "9am".
 */
export function localInputValue(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * The instant a `datetime-local` value names, or null while it is empty or unreadable.
 *
 * `Date.parse` reads a date-time with no offset as local time (ECMA-262's date-time
 * string format), which is the input's own contract, so no timezone arithmetic happens
 * here. The wire carries epoch milliseconds and the server stores no timezone.
 */
export function parseLocalInput(value: string): number | null {
  if (value === "") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** Tomorrow at 09:00 local, which is always in the future and is what most
 * "schedule this" requests mean. If the document already has this action pending, its
 * own time is the better start (`initialTime`). */
export function defaultScheduleTime(now: number): number {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(DEFAULT_HOUR, 0, 0, 0);
  return d.getTime();
}

/** Where the picker opens: the pending time being edited, else tomorrow morning. */
export function initialTime(
  rows: readonly Schedule[],
  action: ScheduleAction,
  now: number,
): string {
  const existing = rows.find((row) => row.action === action && row.status === "pending");
  return localInputValue(existing ? existing.at : defaultScheduleTime(now));
}

/**
 * The instant, written out in full with its timezone: "Tuesday, 8 December 2026 at
 * 9:00 am AEDT". **This is the line that makes the picker safe**: a `datetime-local`
 * input shows a bare clock with no zone, and a schedule is a promise about a moment,
 * so the dialog repeats it with the zone name and a relative form beneath the input.
 */
export function longWhenLabel(at: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(at));
}

/** The line under the picker, or null until there is a readable time. */
export function previewLine(
  action: ScheduleAction,
  at: number | null,
  now: number,
  locale?: string,
): string | null {
  if (at === null) return null;
  const verb = action === "publish" ? "Publishes" : "Unpublishes";
  return `${verb} ${longWhenLabel(at, locale)} (${relativeLabel(at, now, locale)})`;
}

/** The dialog's title and its one-line explanation of what firing does. */
export function dialogCopy(
  action: ScheduleAction,
  replacing: boolean,
): { title: string; description: string; confirm: string } {
  const verb = replacing ? "Reschedule" : "Schedule";
  return action === "publish"
    ? {
        title: `${verb} publish`,
        description:
          "The draft is published as it stands when the time arrives, so edits made until then go live too.",
        confirm: replacing ? "Reschedule" : "Schedule publish",
      }
    : {
        title: `${verb} unpublish`,
        description: "The page stops being served at that time. The draft is kept.",
        confirm: replacing ? "Reschedule" : "Schedule unpublish",
      };
}

/** A menu item's label: reschedule when this action already has a time. */
export function menuLabel(action: ScheduleAction, rows: readonly Schedule[]): string {
  const has = rows.some((row) => row.action === action);
  return `${has ? "Reschedule" : "Schedule"} ${action}…`;
}

/** One line in the editor: what is going to happen, or what went wrong. */
export interface PendingNote {
  action: ScheduleAction;
  tone: BadgeTone;
  /** "Publishes Tue 9:00 am". */
  text: string;
  /** The server's `lastError`, or the sweep diagnosis, for a row in trouble. */
  detail: string | null;
  /** The sweep has given up, or never ran: needs a person, not time. */
  attention: boolean;
}

/**
 * What the editor says about this document's schedules, soonest first.
 *
 * The same four outcomes as the site-wide screen (`outcomeOf`): a waiting row is a
 * plain sentence, and the three the server cannot show on its own are worded as
 * failures. **A failed schedule is shown here as well as there** because the editor who
 * set it is the person who will not look at the Schedules screen, and a publish that
 * silently never happened is the failure the whole feature must not have.
 */
export function pendingNotes(
  rows: readonly Schedule[],
  now: number,
  locale?: string,
): PendingNote[] {
  return [...rows].sort((a, b) => a.at - b.at).map((row) => noteOf(row, now, locale));
}

function noteOf(row: Schedule, now: number, locale?: string): PendingNote {
  const outcome = outcomeOf(row, now);
  const tone = outcomeTone(outcome);
  const when = whenLabel(row.at, locale);
  const label = actionLabel(row.action).toLowerCase();
  const verb = row.action === "publish" ? "Publishes" : "Unpublishes";
  const note = { action: row.action, tone };
  switch (outcome) {
    case "waiting":
      return { ...note, text: `${verb} ${when}`, detail: null, attention: false };
    case "retrying":
      return {
        ...note,
        text: `Scheduled ${label} for ${when} failed, retrying (${row.attempts} of ${MAX_ATTEMPTS})`,
        detail: row.lastError,
        attention: false,
      };
    case "overdue":
      return {
        ...note,
        text: `Scheduled ${label} for ${when} has not run`,
        detail: "Nothing is running the schedule sweep. Check the Worker's cron trigger.",
        attention: true,
      };
    case "stuck":
      return {
        ...note,
        text: `Scheduled ${label} for ${when} failed ${MAX_ATTEMPTS} times and will not run`,
        detail: row.lastError,
        attention: true,
      };
  }
}
