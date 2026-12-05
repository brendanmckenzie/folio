import { describe, expect, it } from "vitest";
import type { Schedule } from "../../../src/core/story";
import {
  defaultScheduleTime,
  dialogCopy,
  initialTime,
  localInputValue,
  longWhenLabel,
  menuLabel,
  parseLocalInput,
  pendingNotes,
  previewLine,
} from "../../../src/admin/ui/screens/schedule-model";

/*
 * The editor's scheduling arithmetic, in Node. The judgement lives in `schedule-model.ts`
 * and is checked here; `render/schedule-editor.test.tsx` covers the wiring. Every date is built from
 * local fields, so the suite passes in any timezone the machine runs in.
 */

const NOW = new Date(2026, 11, 7, 15, 30).getTime(); // Mon 7 Dec 2026, 15:30 local

const row = (patch: Partial<Schedule> = {}): Schedule => ({
  id: "sch_1",
  storyId: "sty_1",
  action: "publish",
  at: new Date(2026, 11, 8, 9, 0).getTime(),
  status: "pending",
  actor: "user:1",
  createdAt: NOW,
  attempts: 0,
  lastError: null,
  ...patch,
});

describe("the picker's value", () => {
  it("round-trips an instant through the datetime-local string in local time", () => {
    const at = new Date(2026, 11, 8, 9, 5).getTime();
    expect(localInputValue(at)).toBe("2026-12-08T09:05");
    expect(parseLocalInput("2026-12-08T09:05")).toBe(at);
  });

  it("reads an empty or unreadable value as no time at all", () => {
    expect(parseLocalInput("")).toBeNull();
    expect(parseLocalInput("not a date")).toBeNull();
  });

  it("opens on tomorrow at nine, always in the future", () => {
    const at = defaultScheduleTime(NOW);
    expect(localInputValue(at)).toBe("2026-12-08T09:00");
    // Late in the evening it is still the next morning, never today.
    const late = new Date(2026, 11, 7, 23, 59).getTime();
    expect(localInputValue(defaultScheduleTime(late))).toBe("2026-12-08T09:00");
    expect(defaultScheduleTime(late)).toBeGreaterThan(late);
  });

  it("opens on the pending time when rescheduling, and on the default otherwise", () => {
    const pending = row({ at: new Date(2026, 11, 20, 17, 45).getTime() });
    expect(initialTime([pending], "publish", NOW)).toBe("2026-12-20T17:45");
    // The other action's time is not borrowed.
    expect(initialTime([pending], "unpublish", NOW)).toBe("2026-12-08T09:00");
    // A failed row is not a time to start from: it is the thing being replaced.
    expect(initialTime([row({ status: "failed" })], "publish", NOW)).toBe("2026-12-08T09:00");
  });
});

describe("saying the time back", () => {
  it("writes the instant out with a zone name, and how far away it is", () => {
    const at = new Date(2026, 11, 8, 9, 0).getTime();
    const line = previewLine("publish", at, NOW, "en-AU");
    expect(line).toMatch(/^Publishes /);
    expect(line).toContain("2026");
    expect(line).toMatch(/\(in 18 hours\)$/);
    // `timeZoneName: short` is the whole point: a bare clock is ambiguous.
    expect(longWhenLabel(at, "en-AU")).toMatch(/[A-Z]{3,5}|GMT|UTC/);
    expect(previewLine("unpublish", at, NOW, "en-AU")).toMatch(/^Unpublishes /);
  });

  it("says nothing until there is a time", () => {
    expect(previewLine("publish", null, NOW)).toBeNull();
  });

  it("states what firing does, and that a publish takes the draft as it then stands", () => {
    expect(dialogCopy("publish", false).description).toMatch(/as it stands when the time arrives/);
    expect(dialogCopy("unpublish", false).description).toMatch(/draft is kept/);
    expect(dialogCopy("publish", true).title).toBe("Reschedule publish");
    expect(dialogCopy("unpublish", false).confirm).toBe("Schedule unpublish");
  });

  it("labels the menu item for what it will do", () => {
    expect(menuLabel("publish", [])).toBe("Schedule publish…");
    expect(menuLabel("publish", [row()])).toBe("Reschedule publish…");
    expect(menuLabel("unpublish", [row()])).toBe("Schedule unpublish…");
  });
});

describe("pendingNotes", () => {
  it("says nothing for a document with no schedule", () => {
    expect(pendingNotes([], NOW)).toEqual([]);
  });

  it("words a waiting row as a plain sentence, soonest first", () => {
    const later = row({
      id: "b",
      action: "unpublish",
      at: new Date(2026, 11, 11, 17, 0).getTime(),
    });
    const notes = pendingNotes([later, row()], NOW, "en-AU");
    expect(notes.map((n) => n.action)).toEqual(["publish", "unpublish"]);
    expect(notes[0]?.text).toMatch(/^Publishes /);
    expect(notes[1]?.text).toMatch(/^Unpublishes /);
    expect(notes.every((n) => !n.attention && n.detail === null && n.tone === "neutral")).toBe(
      true,
    );
  });

  it("shows a retry with the attempt count and the server's reason, still not needing a person", () => {
    const [note] = pendingNotes([row({ attempts: 1, lastError: "D1 timed out" })], NOW);
    expect(note?.text).toMatch(/failed, retrying \(1 of 3\)/);
    expect(note?.detail).toBe("D1 timed out");
    expect(note).toMatchObject({ tone: "warn", attention: false });
  });

  it("shows a row out of attempts as a failure that needs a person", () => {
    const [note] = pendingNotes(
      [row({ status: "failed", attempts: 3, lastError: "Unknown document" })],
      NOW,
    );
    expect(note?.text).toMatch(/failed 3 times and will not run/);
    expect(note?.detail).toBe("Unknown document");
    expect(note).toMatchObject({ tone: "danger", attention: true });
  });

  it("diagnoses a row long past due and never attempted as the sweep not running", () => {
    const [note] = pendingNotes([row({ at: NOW - 60 * 60_000 })], NOW);
    expect(note?.text).toMatch(/has not run/);
    expect(note?.detail).toMatch(/cron/);
    expect(note).toMatchObject({ tone: "danger", attention: true });
  });
});
