/**
 * `useDocumentSchedules` against a fake clock and a fake `fetch`: a schedule that fires
 * under an open editor, the one rule for calling a schedule overdue, and a slow answer
 * for a document the editor has left. `schedule-model.test.ts` has the wording; this is
 * when the editor finds out.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule } from "../../../../src/core/story";
import { pendingNotes } from "../../../../src/admin/ui/screens/schedule-model";
import { OVERDUE_GRACE_MS } from "../../../../src/admin/ui/screens/schedules-model";
import { useDocumentSchedules } from "../../../../src/admin/ui/screens/useDocumentSchedules";

const T0 = new Date(2026, 11, 7, 16, 59, 0).getTime();
const AT = T0 + 60_000;

const unpublish = (patch: Partial<Schedule> = {}): Schedule => ({
  id: "sch_1",
  storyId: "sty_a",
  action: "unpublish",
  at: AT,
  status: "pending",
  actor: "usr_me",
  createdAt: T0,
  attempts: 0,
  lastError: null,
  ...patch,
});

/** What the next reads answer, by story; a function answers per call. */
let answers: Record<string, () => Promise<Schedule[]>>;
let reads: string[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  reads = [];
  answers = {};
  vi.stubGlobal("fetch", async (url: string) => {
    const story = new URL(url, "https://x.test").searchParams.get("story") as string;
    reads.push(story);
    const rows = await (answers[story]?.() ?? Promise.resolve([]));
    // Not a `Response`: reading its body takes real ticks, which a fake clock never gives.
    return { ok: true, json: async () => ({ rows, nextCursor: null }) };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * In one-second steps, each its own `act`: React applies a state update, and so re-arms
 * the hook's next timer, only when an `act` closes, so one big advance would never chain.
 */
const advance = async (ms: number) => {
  if (ms === 0) return act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  for (let left = ms; left > 0; left -= 1_000) {
    await act(async () => void (await vi.advanceTimersByTimeAsync(Math.min(left, 1_000))));
  }
};

describe("a schedule that fires under an open editor", () => {
  it("is re-read when it falls due, so the line clears and the document is re-read", async () => {
    answers.sty_a = async () => (Date.now() < AT + 10_000 ? [unpublish()] : []);
    const onFired = vi.fn();
    const { result } = renderHook(() =>
      useDocumentSchedules("/api", "sty_a", "live::null", onFired),
    );
    await advance(0);
    expect(result.current.rows).toHaveLength(1);
    expect(reads).toHaveLength(1);

    // Nothing is asked before it is due...
    await advance(59_000);
    expect(reads).toHaveLength(1);
    // ...the sweep ran inside the first checkpoint; the next read finds the row gone.
    await advance(5_000 + 1_000);
    expect(result.current.rows).toHaveLength(1);
    await advance(30_000);
    expect(result.current.rows).toEqual([]);
    expect(onFired).toHaveBeenCalledTimes(1);
  });

  it("clears the line at the first checkpoint when the sweep was prompt", async () => {
    answers.sty_a = async () => (Date.now() < AT + 2_000 ? [unpublish()] : []);
    const onFired = vi.fn();
    const { result } = renderHook(() =>
      useDocumentSchedules("/api", "sty_a", "live::null", onFired),
    );
    await advance(0);
    await advance(60_000 + 5_000);
    expect(result.current.rows).toEqual([]);
    expect(onFired).toHaveBeenCalledTimes(1);
  });
});

describe("overdue is only said after a fresh read", () => {
  it("never judges a list read before the schedule was due", async () => {
    answers.sty_a = async () => [unpublish()];
    const { result } = renderHook(() => useDocumentSchedules("/api", "sty_a", "live::null"));
    await advance(0);
    // Long after `at` by the render clock, but the read is from before it: not overdue.
    vi.setSystemTime(AT + OVERDUE_GRACE_MS + 60_000);
    const stale = pendingNotes(result.current.rows, Math.min(Date.now(), result.current.readAt));
    expect(stale[0]?.attention).toBe(false);
    expect(stale[0]?.text).not.toMatch(/has not run/);
  });

  it("says overdue when a read after the sweep window still shows it pending", async () => {
    answers.sty_a = async () => [unpublish()];
    const { result } = renderHook(() => useDocumentSchedules("/api", "sty_a", "live::null"));
    await advance(0);
    await advance(60_000 + OVERDUE_GRACE_MS + 1_500);
    const notes = pendingNotes(result.current.rows, Math.min(Date.now(), result.current.readAt));
    expect(notes[0]?.text).toMatch(/has not run/);
    expect(notes[0]?.attention).toBe(true);
    // Reads stop once the last checkpoint is covered: no polling forever.
    const before = reads.length;
    await advance(10 * 60_000);
    expect(reads).toHaveLength(before);
  });

  it("re-reads when the tab regains focus", async () => {
    answers.sty_a = async () => [];
    renderHook(() => useDocumentSchedules("/api", "sty_a", "live::null"));
    await advance(0);
    expect(reads).toHaveLength(1);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(reads).toHaveLength(2);
  });
});

describe("out-of-order answers", () => {
  it("keeps the new document's rows when the old document's answer lands last", async () => {
    let releaseA: (rows: Schedule[]) => void = () => {};
    answers.sty_a = () => new Promise((resolve) => (releaseA = resolve));
    answers.sty_b = async () => [unpublish({ id: "sch_b", storyId: "sty_b" })];
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useDocumentSchedules("/api", id, "live::null"),
      { initialProps: { id: "sty_a" } },
    );
    await advance(0);
    rerender({ id: "sty_b" });
    await advance(0);
    expect(result.current.rows.map((r) => r.id)).toEqual(["sch_b"]);

    await act(async () => releaseA([unpublish({ id: "sch_a", storyId: "sty_a" })]));
    await advance(0);
    expect(result.current.rows.map((r) => r.id)).toEqual(["sch_b"]);
  });
});
