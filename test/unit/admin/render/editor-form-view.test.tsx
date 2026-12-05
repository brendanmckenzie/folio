/**
 * The inspector's grip and the Form view as a person meets them: a double-click that
 * widens and narrows, a width and a view that survive a reload per document type, and a
 * layout where the fields take the column and the page steps aside.
 */
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorViewKey, inspectorWidthKey } from "../../../../src/admin/ui/screens/editor-model";
import { ADMIN, mountAt } from "./fixture";

const grip = () => screen.getByRole("separator", { name: "Resize inspector" });
const toggle = () => screen.getByRole("button", { name: "Form view" });

/** The runtime's own `localStorage` is not the browser's (Node ships a stub without
 * `clear`), so the storage these tests read and write is stubbed with a map. */
let store: Map<string, string>;
beforeEach(() => {
  window.innerWidth = 1500;
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the inspector grip", () => {
  it("is bounded by half the window, and says so", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(grip().getAttribute("aria-valuemin")).toBe("260");
    expect(grip().getAttribute("aria-valuemax")).toBe("750");
    expect(grip().getAttribute("aria-valuenow")).toBe("340");
  });

  it("widens on a double-click and goes back on the next, and remembers it per type", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    fireEvent.doubleClick(grip());
    expect(grip().getAttribute("aria-valuenow")).toBe("560");
    expect(localStorage.getItem(inspectorWidthKey("page"))).toBe("560");
    fireEvent.doubleClick(grip());
    expect(grip().getAttribute("aria-valuenow")).toBe("340");
    expect(localStorage.getItem(inspectorWidthKey("page"))).toBe("340");
  });

  it("keeps the keyboard inside the new bounds", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    fireEvent.keyDown(grip(), { key: "End" });
    expect(grip().getAttribute("aria-valuenow")).toBe("750");
    fireEvent.keyDown(grip(), { key: "ArrowLeft", shiftKey: true });
    expect(grip().getAttribute("aria-valuenow")).toBe("750");
    fireEvent.keyDown(grip(), { key: "Home" });
    expect(grip().getAttribute("aria-valuenow")).toBe("340");
  });

  it("opens at the remembered width, and re-clamps it when the window is smaller", async () => {
    store.set(inspectorWidthKey("page"), "700");
    const { unmount } = await mountAt("/folio/edit/sty_home", ADMIN);
    expect(grip().getAttribute("aria-valuenow")).toBe("700");
    fireEvent(window, new Event("resize"));
    window.innerWidth = 1200;
    fireEvent(window, new Event("resize"));
    expect(grip().getAttribute("aria-valuenow")).toBe("600");
    unmount();
  });

  it("falls back to the default for corrupt storage", async () => {
    store.set(inspectorWidthKey("page"), "wide");
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(grip().getAttribute("aria-valuenow")).toBe("340");
  });
});

describe("Form view", () => {
  it("is an icon button beside the widths with an accessible name and a tooltip", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toggle().title).toMatch(/^Form view/);
    expect(toggle().querySelector("svg")).not.toBeNull();
  });

  it("hides the page and the side panel, and gives the fields the column", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(document.querySelector("iframe")).not.toBeNull();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeTruthy();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();
    expect(screen.queryByRole("separator", { name: "Resize inspector" })).toBeNull();
    // The widths cannot do anything with no page, so they are disabled, not hidden.
    expect(screen.getByRole("button", { name: "Tablet" }).closest("fieldset")?.disabled).toBe(true);
    // Undo, Preview and Publish are untouched.
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Preview" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("restores the layout and the width on the way out", async () => {
    await mountAt("/folio/edit/sty_home", ADMIN);
    fireEvent.doubleClick(grip());
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(document.querySelector("iframe")).not.toBeNull();
    expect(grip().getAttribute("aria-valuenow")).toBe("560");
  });

  it("is remembered for that document type only", async () => {
    const first = await mountAt("/folio/edit/sty_home", ADMIN);
    fireEvent.click(toggle());
    expect(localStorage.getItem(editorViewKey("page"))).toBe("form");
    first.unmount();
    await mountAt("/folio/edit/sty_home", ADMIN);
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("iframe")).toBeNull();
    expect(localStorage.getItem(editorViewKey("record"))).toBeNull();
  });

  it("is not offered where the document is already a form", async () => {
    await mountAt("/folio/edit/sty_ada", ADMIN);
    expect(screen.queryByRole("button", { name: "Form view" })).toBeNull();
  });
});
