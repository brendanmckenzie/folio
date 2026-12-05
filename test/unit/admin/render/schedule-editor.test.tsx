/**
 * Scheduling from the editor as a person meets it: the items in the Publish menu, the
 * line a pending schedule leaves under the bar, and the picker's refusal path. The
 * arithmetic is `schedule-model.test.ts`; this file is the wiring.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { act } from "react";
import { describe, expect, it } from "vitest";
import type { Me } from "../../../../src/admin/me";
import { ScheduleDialog } from "../../../../src/admin/ui/screens/ScheduleDialog";
import { ADMIN, mountAt, VIEWER } from "./fixture";

const EDITOR: Me = { ...ADMIN, actor: { ...ADMIN.actor, role: "editor" } as Me["actor"] };

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

/** The `▾` beside Publish. Its items are `menuitem`s once open. */
const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "More publishing actions" }));
  await flush();
};
const item = (name: RegExp) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

describe("the Publish menu", () => {
  it("holds the two schedule items beside Unpublish, and adds no button to the bar", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    // The bar's controls are the same as before: Publish, Share, and the one menu.
    expect(
      screen.getAllByRole("button", { name: /schedule/i }).every((b) => b.closest("[role=status]")),
    ).toBe(true);
    await openMenu();
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      // The fixture's pending row is a publish, so that one reads Reschedule.
      "Reschedule publish…",
      "Schedule unpublish…",
      "Unpublish…",
    ]);
    expect(item(/schedule publish/i).disabled).toBe(false);
  });

  it("is disabled for an editor, with the same reason Publish gives", async () => {
    await mountAt("/folio/edit/sty_home", EDITOR);
    await openMenu();
    expect(item(/schedule unpublish/i).disabled).toBe(true);
    expect(item(/schedule unpublish/i).title).toBe("Your role (editor) may not publish");
  });

  it("is disabled for a viewer", async () => {
    await mountAt("/folio/edit/sty_home", VIEWER);
    await openMenu();
    expect(item(/schedule unpublish/i).disabled).toBe(true);
  });
});

describe("a pending schedule", () => {
  it("shows as a line under the bar with a labelled Cancel that sends the DELETE", async () => {
    const { asked } = await mountAt("/folio/edit/sty_home", ADMIN);
    expect(asked.some((a) => a.includes("/schedules?story=sty_home"))).toBe(true);
    const line = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.startsWith("Publishes")) as HTMLElement;
    expect(line).toBeTruthy();
    const cancel = within(line).getByRole("button", { name: /cancel scheduled publish/i });
    fireEvent.click(cancel);
    await flush();
    expect(asked).toContain("DELETE /folio/api/story/sty_home/schedule?action=publish");
  });

  it("leaves Cancel disabled for an editor", async () => {
    await mountAt("/folio/edit/sty_home", EDITOR);
    const line = screen
      .getAllByRole("status")
      .find((el) => el.textContent?.startsWith("Publishes")) as HTMLElement;
    expect(
      (within(line).getByRole("button", { name: /cancel scheduled publish/i }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("the picker", () => {
  const field = () => screen.getByLabelText("Date and time") as HTMLInputElement;

  it("opens on a time, says it back with its zone, and sends epoch ms", async () => {
    const sent: unknown[] = [];
    render(
      <ScheduleDialog
        action="unpublish"
        rows={[]}
        onSchedule={async (action, at) => {
          sent.push({ action, at });
        }}
        onClose={() => {}}
      />,
    );
    expect(field().type).toBe("datetime-local");
    expect(field().value).toMatch(/^\d{4}-\d{2}-\d{2}T09:00$/);
    fireEvent.change(field(), { target: { value: "2031-03-04T10:15" } });
    expect(screen.getByRole("status").textContent).toMatch(/^Unpublishes .*2031/);
    fireEvent.click(screen.getByRole("button", { name: "Schedule unpublish" }));
    await flush();
    expect(sent).toEqual([{ action: "unpublish", at: new Date(2031, 2, 4, 10, 15).getTime() }]);
  });

  it("shows the server's refusal under the field, keeps the dialog open and the time", async () => {
    let closed = false;
    render(
      <ScheduleDialog
        action="publish"
        rows={[]}
        onSchedule={async () => {
          throw new Error("A schedule must be in the future. Publish now instead of scheduling.");
        }}
        onClose={() => {
          closed = true;
        }}
      />,
    );
    fireEvent.change(field(), { target: { value: "2020-01-01T09:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule publish" }));
    await flush();
    expect(screen.getByRole("alert").textContent).toMatch(/must be in the future/);
    expect(field().value).toBe("2020-01-01T09:00");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(closed).toBe(false);
  });

  it("cannot be confirmed with the time cleared", async () => {
    render(
      <ScheduleDialog action="publish" rows={[]} onSchedule={async () => {}} onClose={() => {}} />,
    );
    fireEvent.change(field(), { target: { value: "" } });
    expect(
      (screen.getByRole("button", { name: "Schedule publish" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
