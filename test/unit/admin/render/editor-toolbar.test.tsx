/**
 * The editor bar's grouping as a person meets it: icon tools on the left with names and
 * shortcuts, the viewport switch, one status chip, one Preview menu and a split Publish.
 * Each control's own gate is covered where it always was (`share-preview`,
 * `schedule-editor`, `roles`); this file is what sits where.
 */
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ADMIN, mountAt, VIEWER } from "./fixture";

const bar = () => screen.getByRole("region", { name: /editor toolbar/ });

describe("the editor bar", () => {
  it("is named for the document, and no longer repeats its title as text", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(bar().getAttribute("aria-label")).toBe("Home editor toolbar");
    expect(within(bar()).queryByText("Home")).toBeNull();
  });

  it("puts undo and redo first, as icon buttons that carry a name and the shortcut", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    const buttons = within(bar()).getAllByRole("button");
    const undo = within(bar()).getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    const redo = within(bar()).getByRole("button", { name: "Redo" }) as HTMLButtonElement;
    expect(buttons.indexOf(undo)).toBeLessThan(buttons.indexOf(redo));
    expect(undo.textContent).toBe("");
    expect(undo.querySelector("svg")).not.toBeNull();
    // Nothing to undo on a fresh document, so the tooltip is the reason instead.
    expect(undo.disabled).toBe(true);
    expect(undo.title).toBe("Nothing to undo");
    expect(redo.title).toBe("Nothing to redo");
  });

  it("switches width with three named icon buttons in a labelled group", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    const group = screen.getByRole("group", { name: "Preview width" });
    const names = within(group)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Desktop", "Tablet", "Phone"]);
    const tablet = within(group).getByRole("button", { name: "Tablet" });
    expect(tablet.title).toBe("Tablet (834px)");
    expect(tablet.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(tablet);
    expect(tablet.getAttribute("aria-pressed")).toBe("true");
    expect(
      within(group).getByRole("button", { name: "Desktop" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("has no width switch for a document with no page", async () => {
    await mountAt("/folio/edit/sty_ada", ADMIN);
    expect(screen.queryByRole("group", { name: "Preview width" })).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("merges the publish state and the save state into one chip", async () => {
    await mountAt("/folio/edit/sty_ada", ADMIN);
    expect(within(bar()).getByText("Draft")).toBeTruthy();
    expect(within(bar()).queryByText("Not published yet")).toBeNull();
    expect(within(bar()).queryByText("draft")).toBeNull();
  });

  it("orders the right side status, Preview, then Publish with its caret attached", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    const buttons = within(bar()).getAllByRole("button");
    const at = (name: string) =>
      buttons.findIndex((b) => b.getAttribute("aria-label") === name || b.textContent === name);
    const preview = buttons.indexOf(within(bar()).getByRole("button", { name: "Preview" }));
    const publish = at("Publish");
    const caret = buttons.indexOf(
      within(bar()).getByRole("button", { name: "More publishing actions" }),
    );
    expect(at("Undo")).toBeLessThan(at("Desktop"));
    expect(at("Desktop")).toBeLessThan(preview);
    expect(preview).toBeLessThan(publish);
    // The caret is Publish's next sibling button, inside the same split container.
    expect(caret).toBe(publish + 1);
    const split = buttons[publish]?.parentElement as HTMLElement;
    expect(split.contains(buttons[caret] as HTMLElement)).toBe(true);
    // Share and Open preview are no longer bar buttons of their own.
    expect(within(bar()).queryByRole("button", { name: "Share a preview" })).toBeNull();
  });
});

describe("the Preview menu", () => {
  it("holds View live and Share a preview for a page", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "View live",
      "Share a preview…",
    ]);
  });

  it("holds only Share a preview, refused with its reason, for a record with no page", async () => {
    await mountAt("/folio/edit/sty_ada", VIEWER);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const items = screen.getAllByRole("menuitem") as HTMLButtonElement[];
    expect(items.map((m) => m.textContent)).toEqual(["Share a preview…"]);
    expect(items[0]?.disabled).toBe(true);
  });
});
