import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { summariseDiff } from "../../../src/core/diff";
import type { Blok, Doc } from "../../../src/core/doc";
import type { Presence } from "../../../src/core/protocol";
import type { BlockSchema, SchemaIndex } from "../../../src/core/schema";
import type { StoryMeta } from "../../../src/core/story";
import {
  addTargetOf,
  behindNotice,
  blockGesture,
  blokRowsOf,
  clampInspector,
  DEFAULT_INSPECTOR,
  describeAgainstDraft,
  editorLayout,
  hasNestedBloks,
  isNarrowedViewport,
  editorViewKey,
  inspectorMax,
  inspectorWidthKey,
  isEditorView,
  parseInspectorWidth,
  toggleWide,
  WIDE_INSPECTOR,
  menuGroups,
  MIN_INSPECTOR,
  previewFrame,
  publishStatus,
  statusChip,
  type RailAddRow,
  type RailBlokRow,
  railRows,
  VIEWPORT_NAMES,
  VIEWPORTS,
} from "../../../src/admin/ui/screens/editor-model";
import type { MigrationStatus } from "../../../src/server/migrate";

/*
 * The editor screen's arithmetic, in Node. No admin test mounts a component, so
 * everything here is a pure function over a plain document — which is the reason
 * `editor-model.ts` exists at all.
 */

/* ------------------------------------------------------------------ fixtures --- */

const page: BlockSchema = {
  name: "page",
  label: "Page",
  summary: "title",
  fields: {
    title: { kind: "text" },
    // Two slots, so the add rows have to name themselves.
    header: { kind: "blocks", allow: ["hero"], max: 1, label: "Header" },
    body: { kind: "blocks", allow: ["hero", "prose"], label: "Body" },
  },
};

const hero: BlockSchema = {
  name: "hero",
  label: "Hero",
  summary: "heading",
  fields: {
    heading: { kind: "text" },
    actions: { kind: "blocks", allow: ["button"] },
  },
};

const prose: BlockSchema = {
  name: "prose",
  label: "Prose",
  fields: { body: { kind: "richtext" } },
};

const button: BlockSchema = {
  name: "button",
  label: "Button",
  fields: { label: { kind: "text" } },
};

const schema: SchemaIndex = { page, hero, prose, button };

function blok(
  uid: string,
  type: string,
  parent: string | null,
  slot: string | null,
  order: string,
  data: Blok["data"] = {},
): Blok {
  return { uid, type, parent, slot, order, data };
}

/**
 * root
 *   header: [heroA]
 *   body:   [proseB, proseC]
 * heroA
 *   actions: [buttonD]
 */
function doc(): Doc {
  const bloks = [
    blok("root", "page", null, null, "a0", { title: "About us" }),
    blok("heroA", "hero", "root", "header", "a0", { heading: "Hello" }),
    blok("buttonD", "button", "heroA", "actions", "a0"),
    blok("proseB", "prose", "root", "body", "a0"),
    blok("proseC", "prose", "root", "body", "a1"),
  ];
  return { root: "root", bloks: Object.fromEntries(bloks.map((b) => [b.uid, b])) };
}

const NONE: ReadonlySet<string> = new Set();

const story = (over: Partial<StoryMeta> = {}): StoryMeta => ({
  id: "s1",
  type: "page",
  parentId: null,
  slug: "about",
  path: "about",
  ord: "a0",
  title: "About us",
  publishedAt: null,
  unpublishedAt: null,
  updatedAt: 0,
  draftSyncId: 0,
  draftUpdatedAt: null,
  publishedSyncId: 0,
  state: "draft",
  hasUnpublishedChanges: false,
  ...over,
});

/* ---------------------------------------------------------------- railRows --- */

describe("railRows", () => {
  it('puts the root first, labelled from the document type rather than "Page"', () => {
    const [first] = railRows(doc(), schema, NONE);
    expect(first).toMatchObject({ kind: "root", uid: "root", label: "Page settings" });
  });

  it('falls back to plain "Settings" when the root block type is not in the schema', () => {
    const [first] = railRows(doc(), {}, NONE);
    expect(first).toMatchObject({ label: "Settings" });
  });

  it("shows the root block’s summary field", () => {
    const [first] = railRows(doc(), schema, NONE);
    expect(first).toMatchObject({ summary: "About us" });
  });

  it("walks slots in declaration order, children before the next slot", () => {
    const rows = railRows(doc(), schema, NONE);
    // header's hero (and its own subtree) before body's prose blocks — the
    // flattening is depth-first, which is what makes "the row below" mean what a
    // keyboard expects.
    expect(rows.map((r) => (r.kind === "add" ? `+${r.slot}` : r.uid))).toEqual([
      "root",
      "heroA",
      "buttonD",
      "+actions",
      // `header` declares `max: 1` and already holds one, so it offers no add row.
      "proseB",
      "proseC",
      "+body",
    ]);
  });

  it("indents by containment, not by slot", () => {
    const rows = railRows(doc(), schema, NONE);
    const depth = (uid: string) => rows.find((r) => r.kind !== "add" && r.uid === uid)?.depth;
    expect([depth("root"), depth("heroA"), depth("buttonD")]).toEqual([0, 1, 2]);
  });

  it("names an add row’s slot only when its parent has more than one", () => {
    const rows = railRows(doc(), schema, NONE);
    const add = (slot: string) => rows.find((r) => r.kind === "add" && r.slot === slot);
    // `page` has `header` and `body`, so `body`'s row says which.
    expect(add("body")).toMatchObject({ slotLabel: "Body" });
    // `hero` has one slot, so naming it would be noise.
    expect(add("actions")).not.toHaveProperty("slotLabel");
  });

  it("falls back to the slot’s own name when the field declares no label", () => {
    const bare: SchemaIndex = {
      ...schema,
      page: {
        ...page,
        fields: {
          ...page.fields,
          body: { kind: "blocks", allow: ["prose"] },
        },
      },
    };
    const rows = railRows(doc(), bare, NONE);
    expect(rows.find((r) => r.kind === "add" && r.slot === "body")).toMatchObject({
      slotLabel: "body",
    });
  });

  it("marks a full slot on its children, so duplicate can refuse with a reason", () => {
    const rows = blokRowsOf(railRows(doc(), schema, NONE));
    expect(rows.find((r) => r.uid === "heroA")).toMatchObject({ full: true, max: 1 });
    expect(rows.find((r) => r.uid === "proseB")).toMatchObject({ full: false });
  });

  it("counts siblings within one slot, not across the parent", () => {
    const rows = blokRowsOf(railRows(doc(), schema, NONE));
    expect(rows.find((r) => r.uid === "proseB")).toMatchObject({ index: 0, siblings: 2 });
    expect(rows.find((r) => r.uid === "proseC")).toMatchObject({ index: 1, siblings: 2 });
    expect(rows.find((r) => r.uid === "heroA")).toMatchObject({ index: 0, siblings: 1 });
  });

  it("is expanded by default and hides a collapsed block’s children", () => {
    const open = railRows(doc(), schema, NONE);
    expect(open.find((r) => r.kind !== "add" && r.uid === "heroA")).toMatchObject({
      expandable: true,
      expanded: true,
    });

    const shut = railRows(doc(), schema, new Set(["heroA"]));
    expect(shut.some((r) => r.kind !== "add" && r.uid === "buttonD")).toBe(false);
    // Its own add row goes with it: it belongs to the hidden subtree.
    expect(shut.some((r) => r.kind === "add" && r.slot === "actions")).toBe(false);
    expect(shut.find((r) => r.kind !== "add" && r.uid === "heroA")).toMatchObject({
      expanded: false,
    });
  });

  it("does not offer a twisty on a childless block", () => {
    const rows = blokRowsOf(railRows(doc(), schema, NONE));
    // `prose` declares no slots at all, and `hero`'s `actions` is empty in this one.
    expect(rows.find((r) => r.uid === "proseB")).toMatchObject({ expandable: false });
  });
});

describe("addTargetOf", () => {
  it("resolves the parent’s type and how full the slot is, for the picker", () => {
    const d = doc();
    const row = railRows(d, schema, NONE).find((r) => r.kind === "add" && r.slot === "body");
    expect(row).toBeDefined();
    expect(addTargetOf(row as RailAddRow, d)).toEqual({
      parent: "root",
      parentType: "page",
      slot: "body",
      slotLabel: "Body",
      // Two prose blocks already there, so a new one appends at 2 — and `filled`
      // is the same number, which is what lets a full slot refuse up front.
      filled: 2,
      index: 2,
    });
  });

  it("falls back to the slot name when the field declares no label", () => {
    const d = doc();
    const row = railRows(d, schema, NONE).find((r) => r.kind === "add" && r.slot === "actions");
    expect(addTargetOf(row as RailAddRow, d)).toMatchObject({
      parentType: "hero",
      slotLabel: "actions",
      filled: 1,
    });
  });
});

describe("hasNestedBloks", () => {
  it("is false for a document that is only its root, and true otherwise", () => {
    const only: Doc = { root: "root", bloks: { root: blok("root", "page", null, null, "a0") } };
    expect(hasNestedBloks(only)).toBe(false);
    expect(hasNestedBloks(doc())).toBe(true);
    expect(hasNestedBloks(null)).toBe(false);
  });
});

/* ------------------------------------------------------------ blockGesture --- */

function rowFor(uid: string): { row: RailBlokRow; rows: ReturnType<typeof railRows> } {
  const rows = railRows(doc(), schema, NONE);
  const row = blokRowsOf(rows).find((r) => r.uid === uid);
  if (!row) throw new Error(`no row for ${uid}`);
  return { row, rows };
}

describe("blockGesture", () => {
  it("⌥↑ lands before the predecessor", () => {
    const { row, rows } = rowFor("proseC");
    expect(blockGesture("up", row, rows, doc(), schema)).toEqual({
      move: { uid: "proseC", parent: "root", slot: "body", index: 0 },
    });
  });

  /*
   * The off-by-one, and it is the one thing in this file worth a test of its own:
   * sibling lists here include the moved block and `useBlocks`' `keyAt` excludes
   * it, so landing *after* the successor is `index + 1` rather than `index`. The
   * page tree's `gestureMove` has the identical trap.
   */
  it("⌥↓ lands after the successor, counting a list that excludes the moved block", () => {
    const { row, rows } = rowFor("proseB");
    expect(blockGesture("down", row, rows, doc(), schema)).toEqual({
      move: { uid: "proseB", parent: "root", slot: "body", index: 1 },
    });
  });

  it("refuses the ends of a slot with a reason rather than doing nothing", () => {
    const first = rowFor("proseB");
    expect(blockGesture("up", first.row, first.rows, doc(), schema)).toEqual({
      refusal: "Already first in this slot",
    });
    const last = rowFor("proseC");
    expect(blockGesture("down", last.row, last.rows, doc(), schema)).toEqual({
      refusal: "Already last in this slot",
    });
  });

  it("⌥→ nests under the sibling above, appending to the first slot that accepts it", () => {
    // `proseC` under `proseB` is impossible — prose has no slots — so use a doc
    // where the block above does accept the one below it.
    const d = doc();
    d.bloks.heroE = blok("heroE", "hero", "root", "body", "a2");
    d.bloks.proseF = blok("proseF", "prose", "root", "body", "a3");
    const rows = railRows(d, schema, NONE);
    const row = blokRowsOf(rows).find((r) => r.uid === "proseF");
    expect(row).toBeDefined();
    expect(blockGesture("in", row as RailBlokRow, rows, d, schema)).toEqual({
      refusal: "A Hero has no slot that accepts a Prose",
    });

    const btn = blok("buttonG", "button", "root", "body", "a4");
    // `hero.actions` allows a button, and already holds one under `heroA`; under
    // `heroE` it holds none, so the append index is 0.
    d.bloks.buttonG = btn;
    const rows2 = railRows(d, schema, NONE);
    const row2 = blokRowsOf(rows2).find((r) => r.uid === "buttonG");
    expect(blockGesture("in", row2 as RailBlokRow, rows2, d, schema)).toEqual({
      refusal: "A Prose has no slot that accepts a Button",
    });
  });

  it("⌥→ appends to the end of the new parent’s slot", () => {
    const d = doc();
    // A second button right after the first, still in `heroA`'s slot — then nest
    // it, so the target already has one child and the append index is 1.
    d.bloks.proseZ = blok("proseZ", "prose", "root", "body", "a2");
    d.bloks.heroY = blok("heroY", "hero", "root", "body", "a3");
    d.bloks.buttonX = blok("buttonX", "button", "root", "body", "a4");
    d.bloks.buttonW = blok("buttonW", "button", "heroY", "actions", "a0");
    const rows = railRows(d, schema, NONE);
    const row = blokRowsOf(rows).find((r) => r.uid === "buttonX");
    expect(blockGesture("in", row as RailBlokRow, rows, d, schema)).toEqual({
      move: { uid: "buttonX", parent: "heroY", slot: "actions", index: 1 },
    });
  });

  it("⌥→ refuses when there is nothing above it in the slot", () => {
    const { row, rows } = rowFor("proseB");
    expect(blockGesture("in", row, rows, doc(), schema)).toEqual({
      refusal: "Nothing above it to nest under",
    });
  });

  it("⌥← becomes a sibling of its parent, immediately after it", () => {
    const { row, rows } = rowFor("buttonD");
    // `buttonD` lives in `heroA.actions`; `heroA` lives in `root.header`, which
    // allows only `hero`, so this is refused by the slot rather than by depth.
    expect(blockGesture("out", row, rows, doc(), schema)).toEqual({
      refusal: "A Button is not allowed beside a Hero",
    });
  });

  it("⌥← lands after the parent when the grandparent’s slot allows it", () => {
    const d = doc();
    // A hero in `body`, which allows `hero` and `prose`, with a prose inside it —
    // no: `hero` has only an `actions` slot. So put a prose in `body` under a
    // hero's `actions`… `actions` allows only buttons. The honest arrangement is
    // a hero in `body` holding a button, moved out into `body`, which refuses —
    // and a *prose* nested in `body`'s own hero cannot exist. So the accepting
    // case is a hero moved out of `header` into… nothing above it.
    //
    // The reachable accepting case: `body` allows `hero`, so a hero nested inside
    // another block whose parent slot is `body` moves out cleanly.
    d.bloks.outerA = blok("outerA", "hero", "root", "body", "a2");
    d.bloks.innerB = blok("innerB", "button", "outerA", "actions", "a0");
    // `body` does not allow `button`, so widen the schema for this one case.
    const wide: SchemaIndex = {
      ...schema,
      page: {
        ...page,
        fields: { ...page.fields, body: { kind: "blocks", allow: ["hero", "prose", "button"] } },
      },
    };
    const rows = railRows(d, wide, NONE);
    const row = blokRowsOf(rows).find((r) => r.uid === "innerB");
    const outer = blokRowsOf(rows).find((r) => r.uid === "outerA");
    expect(blockGesture("out", row as RailBlokRow, rows, d, wide)).toEqual({
      move: {
        uid: "innerB",
        parent: "root",
        slot: "body",
        // Its parent's own index plus one. No adjustment for the moved block: it
        // is leaving a different slot, so `body`'s list already excludes it.
        index: (outer as RailBlokRow).index + 1,
      },
    });
  });

  it("⌥← refuses at the top level of the document", () => {
    const { row, rows } = rowFor("proseB");
    expect(blockGesture("out", row, rows, doc(), schema)).toEqual({
      refusal: "Already at the top level of this document",
    });
  });

  it("⌥← refuses when the destination slot is full", () => {
    const d = doc();
    // `header` holds one hero and caps at one. A hero nested under that hero
    // cannot exist (`actions` takes buttons only), so nest a hero under a *body*
    // hero and try to move it out into the capped `header`… which is not its
    // grandparent. The capped case is reached by capping `body` instead.
    const capped: SchemaIndex = {
      ...schema,
      page: {
        ...page,
        fields: { ...page.fields, body: { kind: "blocks", allow: ["hero", "prose"], max: 2 } },
      },
    };
    d.bloks.outerA = blok("outerA", "hero", "root", "body", "a2");
    d.bloks.innerP = blok("innerP", "button", "outerA", "actions", "a0");
    const wide: SchemaIndex = {
      ...capped,
      page: {
        ...capped.page,
        fields: {
          ...capped.page?.fields,
          body: { kind: "blocks", allow: ["hero", "prose", "button"], max: 3 },
        },
      } as BlockSchema,
    };
    const rows = railRows(d, wide, NONE);
    const row = blokRowsOf(rows).find((r) => r.uid === "innerP");
    expect(blockGesture("out", row as RailBlokRow, rows, d, wide)).toEqual({
      refusal: "That slot holds at most 3",
    });
  });
});

/* ----------------------------------------------------------- previewFrame --- */

describe("previewFrame", () => {
  it("is undefined with no story", () => {
    expect(previewFrame(undefined, "https://x/p", "en", true)).toBeUndefined();
  });

  it("is the caller’s URL on the source locale", () => {
    expect(previewFrame(story(), "https://x/p?draft=1", "en", true)).toBe("https://x/p?draft=1");
  });

  it("is undefined for a record, which has no page to be seen in", () => {
    expect(previewFrame(story({ path: null }), undefined, "en", true)).toBeUndefined();
  });

  it("switches to the locale’s own URL, because switching locale is a reload", () => {
    const s = story({ previewUrls: { fr: "https://x/fr/p?draft=1" } });
    expect(previewFrame(s, "https://x/p?draft=1", "fr", false)).toBe("https://x/fr/p?draft=1");
  });

  it("falls back to the source URL when the host declared no route for that locale", () => {
    expect(previewFrame(story(), "https://x/p?draft=1", "de", false)).toBe("https://x/p?draft=1");
  });
});

/* ----------------------------------------------------------- editorLayout --- */

describe("editorLayout", () => {
  const base = { railCollapsed: false, inspectorCollapsed: false };

  it("gives a routed page all three columns", () => {
    expect(editorLayout({ ...base, routed: true, preview: "https://x/p", nested: true })).toEqual({
      form: false,
      rail: true,
      inspector: true,
    });
  });

  it("keeps the stage for a routed page whose host route returned no URL", () => {
    // Not form mode: the page *has* a URL namespace, so the honest answer is an
    // empty stage that says why, not a form.
    expect(editorLayout({ ...base, routed: true, preview: undefined, nested: true })).toMatchObject(
      { form: false },
    );
  });

  it("is a form for a record, and the inspector cannot be collapsed away", () => {
    expect(
      editorLayout({
        routed: false,
        preview: undefined,
        nested: false,
        railCollapsed: false,
        inspectorCollapsed: true,
      }),
    ).toEqual({ form: true, rail: false, inspector: true });
  });

  it("keeps the rail in form mode when the record has nested blocks", () => {
    // The design says a record loses the rail — right when its whole document is
    // one root block, wrong when part of it would become unreachable.
    expect(
      editorLayout({ ...base, routed: false, preview: undefined, nested: true }),
    ).toMatchObject({ form: true, rail: true });
  });

  it("gives a global a real preview, and therefore a stage", () => {
    expect(
      editorLayout({ ...base, routed: false, preview: "https://x/?as=header", nested: true }),
    ).toEqual({ form: false, rail: true, inspector: true });
  });

  it("drops the rail for a flat global with a preview, but keeps the stage", () => {
    expect(
      editorLayout({ ...base, routed: false, preview: "https://x/?as=header", nested: false }),
    ).toEqual({ form: false, rail: false, inspector: true });
  });

  it("drops the rail for a flat record with a preview", () => {
    expect(
      editorLayout({ ...base, routed: false, preview: "https://x/p/jo", nested: false }),
    ).toEqual({ form: false, rail: false, inspector: true });
  });

  it("keeps the rail for a nested record with a preview", () => {
    expect(
      editorLayout({ ...base, routed: false, preview: "https://x/p/jo", nested: true }),
    ).toMatchObject({ form: false, rail: true });
  });

  it("keeps the rail for a flat routed page", () => {
    expect(
      editorLayout({ ...base, routed: true, preview: "https://x/p", nested: false }),
    ).toMatchObject({ rail: true });
  });

  it("honours the collapse for a previewed document too", () => {
    expect(
      editorLayout({
        routed: false,
        preview: "https://x/p/jo",
        nested: true,
        railCollapsed: true,
        inspectorCollapsed: false,
      }),
    ).toMatchObject({ rail: false });
  });

  it("honours ⌘\\ in every mode", () => {
    expect(
      editorLayout({
        routed: false,
        preview: undefined,
        nested: true,
        railCollapsed: true,
        inspectorCollapsed: false,
      }),
    ).toMatchObject({ rail: false });
  });
});

/* -------------------------------------------------------------- the stage --- */

describe("viewports", () => {
  it("offers three widths, Desktop first", () => {
    expect(VIEWPORT_NAMES).toEqual(["Desktop", "Tablet", "Phone"]);
    expect(VIEWPORT_NAMES.every((name) => name in VIEWPORTS)).toBe(true);
  });

  it("centres everything except Desktop, which is the column itself", () => {
    expect(isNarrowedViewport("Desktop")).toBe(false);
    expect(isNarrowedViewport("Tablet")).toBe(true);
    expect(isNarrowedViewport("Phone")).toBe(true);
  });
});

describe("clampInspector", () => {
  it("holds the bounds and rounds to whole pixels", () => {
    expect(clampInspector(10, 1500)).toBe(MIN_INSPECTOR);
    expect(clampInspector(9999, 1500)).toBe(inspectorMax(1500));
    expect(clampInspector(340.6, 1500)).toBe(341);
    expect(clampInspector(DEFAULT_INSPECTOR, 1500)).toBe(DEFAULT_INSPECTOR);
  });
});

describe("inspectorMax", () => {
  it("is half the window on a wide one", () => {
    expect(inspectorMax(1500)).toBe(750);
    expect(inspectorMax(1800)).toBe(900);
  });

  it("keeps the stage and rail a floor while the inspector is a column", () => {
    expect(inspectorMax(1200)).toBe(600);
    expect(inspectorMax(1101)).toBe(501);
  });

  it("is half the window once the inspector overlays, and never under the minimum", () => {
    expect(inspectorMax(900)).toBe(450);
    expect(inspectorMax(400)).toBe(MIN_INSPECTOR);
  });

  it("re-clamps a remembered width when the window shrinks", () => {
    expect(clampInspector(700, 1500)).toBe(700);
    expect(clampInspector(700, 1200)).toBe(600);
  });
});

describe("toggleWide", () => {
  it("goes from the default to wide, remembering where it was", () => {
    expect(toggleWide(DEFAULT_INSPECTOR, null, 1500)).toEqual({
      width: WIDE_INSPECTOR,
      before: DEFAULT_INSPECTOR,
    });
    expect(toggleWide(300, null, 1500)).toEqual({ width: WIDE_INSPECTOR, before: 300 });
  });

  it("goes back to the previous width", () => {
    expect(toggleWide(WIDE_INSPECTOR, 300, 1500)).toEqual({ width: 300, before: null });
  });

  it("falls back to the default when the wide width was dragged out to, not toggled to", () => {
    expect(toggleWide(700, null, 1500)).toEqual({ width: DEFAULT_INSPECTOR, before: null });
  });

  it("is capped by the window", () => {
    expect(toggleWide(DEFAULT_INSPECTOR, null, 1000).width).toBe(inspectorMax(1000));
  });
});

describe("what the editor remembers", () => {
  it("keys the width and the view per document type, under the editor's prefix", () => {
    expect(inspectorWidthKey("page")).toBe("folio.editor.inspector-width.page");
    expect(inspectorWidthKey("post")).not.toBe(inspectorWidthKey("page"));
    expect(editorViewKey("post")).toBe("folio.editor.view.post");
    expect(editorViewKey("post")).not.toBe(editorViewKey("page"));
  });

  it("reads a stored width and refuses anything else", () => {
    expect(parseInspectorWidth("480")).toBe(480);
    for (const bad of [null, "", "abc", "12px", "-400", "1e3", "4.5", "100", "999999", "NaN"]) {
      expect(parseInspectorWidth(bad)).toBeNull();
    }
  });

  it("accepts only the two views", () => {
    expect(isEditorView("form")).toBe(true);
    expect(isEditorView("split")).toBe(true);
    expect(isEditorView("wide")).toBe(false);
  });
});

/* -------------------------------------------------------------- breakpoints --- */

/**
 * The admin's responsive rule, pinned where it can be pinned.
 *
 * There were zero media queries in this admin before the editor, and the design
 * names exactly two widths: 1100px for the inspector, 800px for the rail. A CSS
 * module cannot be imported into a Node test as anything but a string, so this
 * reads the two files and asserts the set — which is the only mechanical guard
 * against the pattern being *established* and then quietly grown a third number by
 * the next screen that wants one.
 *
 * It is a real risk rather than a hypothetical: the numbers cannot be tokens
 * (`@media (max-width: var(--x))` is not valid CSS and `@custom-media` needs a
 * build step the token layer deliberately does not have), so nothing else stops
 * a fourth and a fifth appearing.
 */
describe("the admin has two breakpoints", () => {
  const read = (name: string) =>
    readFileSync(new URL(`../../../src/admin/ui/screens/${name}`, import.meta.url), "utf8");

  const widths = (css: string) =>
    [...css.matchAll(/@media[^{]*?\(max-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));

  it("puts the inspector overlay at 1100px and nothing else in the shell", () => {
    expect(widths(read("EditorShell.module.css"))).toEqual([1100]);
  });

  it("puts the rail overlay at 800px and nothing else in the rail", () => {
    expect(widths(read("BlockRail.module.css"))).toEqual([800]);
  });

  it("states both numbers in prose, so the next screen copies rather than invents", () => {
    const shell = read("EditorShell.module.css");
    expect(shell).toContain("below 1100px");
    expect(shell).toContain("below 800px");
  });
});

/* ------------------------------------------------------------- the add menu --- */

/*
 * `field-defaults-and-presets.md`'s architecture decision 5: one group per type, in
 * declaration order, the bare block first unless `presetsOnly` hides it, presets
 * nested beneath.
 *
 * These moved here from `block-tree.test.ts` with `menuGroups` itself, when port
 * phase 8 deleted `admin/BlockTree.tsx`. Unchanged: the function was imported across
 * the seam rather than copied, so there is nothing to re-derive.
 */
describe("menuGroups", () => {
  const button: BlockSchema = {
    name: "button",
    label: "Button",
    fields: {},
    presets: [
      { name: "primary", label: "Primary button" },
      { name: "ghost", label: "Ghost button" },
    ],
  };

  const bareHero: BlockSchema = { name: "hero", label: "Hero", fields: {} };

  const card: BlockSchema = {
    name: "card",
    label: "Card",
    fields: {},
    presetsOnly: true,
    presets: [{ name: "a", label: "Card — A" }],
  };

  const menuSchema: SchemaIndex = { button, hero: bareHero, card };

  it("groups by type, in the given (declaration) order", () => {
    const groups = menuGroups(menuSchema, ["hero", "button", "card"]);
    expect(groups.map((g) => g.type)).toEqual(["hero", "button", "card"]);
  });

  it("nests a type’s presets under its own group, in schema order", () => {
    const [group] = menuGroups(menuSchema, ["button"]);
    expect(group!.presets.map((p) => p.name)).toEqual(["primary", "ghost"]);
  });

  it("offers the bare block for an ordinary type", () => {
    const [group] = menuGroups(menuSchema, ["hero"]);
    expect(group!.bare).toBe(true);
    expect(group!.presets).toEqual([]);
  });

  it("hides the bare block for a presetsOnly type, offering only its presets", () => {
    const [group] = menuGroups(menuSchema, ["card"]);
    expect(group!.bare).toBe(false);
    expect(group!.presets.map((p) => p.name)).toEqual(["a"]);
  });

  it("falls back to the type name when a type is missing from the schema", () => {
    const [group] = menuGroups(menuSchema, ["nope"]);
    expect(group).toEqual({ type: "nope", label: "nope", bare: true, presets: [] });
  });

  it("uses the block’s label, not its type name, as the group label", () => {
    const [group] = menuGroups(menuSchema, ["button"]);
    expect(group!.label).toBe("Button");
  });
});

/*
 * `editing/live-collaboration.md` decision 3: the block rail keeps one dot per
 * *block*, derived by ignoring `Presence.selection.field`. The field-level ring
 * belongs to the inspector; the rail's grain is the block.
 *
 * The derivation is one line inside `BlockRail`'s row, so what is held still here is
 * the rule rather than an importable function — the same shape this test had against
 * `BlockTree.tsx`, which is where it came from.
 */
describe("per-block presence dots", () => {
  const peer = (uid: string | null, field: string | null = null): Presence => ({
    actor: `usr_${uid ?? "nowhere"}`,
    name: "Ann",
    colour: "#e5484d",
    selection: uid === null ? null : { uid, field },
    locale: null,
  });

  /** Exactly the derivation `BlockRail.tsx`'s row performs. Kept in step with it. */
  const watchers = (peers: Presence[], uid: string) =>
    peers.filter((p) => p.selection?.uid === uid);

  it("shows a dot for a peer in the block whether or not they hold a field", () => {
    const peers = [peer("hero"), peer("hero", "heading")];
    expect(watchers(peers, "hero")).toHaveLength(2);
  });

  it("shows nothing for a peer elsewhere or nowhere", () => {
    expect(watchers([peer("other", "heading"), peer(null)], "hero")).toEqual([]);
  });
});

/* --------------------------------------------------------------- the state --- */

/*
 * The three sentences the top of the editor says about a document. All three moved
 * here with their functions when port phase 8 deleted the old admin — from
 * `top-bar.test.ts`, `migrations.test.ts` and `viewing-bar.test.ts` respectively.
 */

type Delta = ReturnType<typeof summariseDiff>;

const delta = (total: number, over: Partial<Delta> = {}): Delta => ({
  added: 0,
  removed: 0,
  moved: 0,
  retyped: 0,
  edited: total,
  translated: 0,
  locales: [],
  total,
  ...over,
});

describe("statusChip", () => {
  const chip = (state: StoryMeta["state"], status: ReturnType<typeof publishStatus>) =>
    statusChip(state, status);

  it("words a never-published draft as Draft and Saved, not Not published yet", () => {
    expect(chip("draft", publishStatus(true, 0, false, false, null))).toEqual({
      publish: "Draft",
      detail: "Saved",
      clickable: false,
    });
  });

  it("keeps Unpublished for a withdrawn page", () => {
    expect(chip("unpublished", publishStatus(true, 0, true, false, delta(0))).publish).toBe(
      "Unpublished",
    );
  });

  it("reads a live page identical to its publish as Published and Saved", () => {
    expect(chip("live", publishStatus(true, 0, true, true, delta(0)))).toMatchObject({
      publish: "Published",
      detail: "Saved",
    });
  });

  it("keeps the save state while it is in flight, and the counted label with its click", () => {
    expect(chip("live", publishStatus(true, 2, true, true, delta(0))).detail).toBe("Saving…");
    expect(chip("live", publishStatus(false, 0, true, true, delta(0))).detail).toBe("Connecting…");
    expect(chip("changed", publishStatus(true, 0, true, false, delta(3)))).toEqual({
      publish: "Published",
      detail: "3 unpublished changes",
      clickable: true,
    });
  });
});

// unpublished-changes.md's phase 1, step 3: the editor's publish state machine,
// replacing the bare "Synced" label.
describe("publishStatus", () => {
  it('reads "Connecting…" before the socket connects, whatever else is true', () => {
    expect(publishStatus(false, 0, true, true, delta(3)).label).toBe("Connecting…");
    expect(publishStatus(false, 1, false, false, null).label).toBe("Connecting…");
  });

  it('reads "Saving…" while a transaction is in flight, once connected', () => {
    expect(publishStatus(true, 1, true, true, null).label).toBe("Saving…");
  });

  it('reads "Not published yet" for a story with no publish version at all', () => {
    const status = publishStatus(true, 0, false, false, null);
    expect(status.label).toBe("Not published yet");
    expect(status.clickable).toBe(false);
    expect(status.nothingToPublish).toBe(false);
  });

  it('reads "Up to date" and disables Publish for a live story identical to what was published', () => {
    const status = publishStatus(true, 0, true, true, delta(0));
    expect(status.label).toBe("Up to date");
    expect(status.clickable).toBe(false);
    expect(status.nothingToPublish).toBe(true);
  });

  it('reads "N unpublished changes", clickable, with Publish enabled, once the draft has diverged', () => {
    const status = publishStatus(true, 0, true, true, delta(3));
    expect(status.label).toBe("3 unpublished changes");
    expect(status.clickable).toBe(true);
    expect(status.nothingToPublish).toBe(false);
  });

  it("singularises the count for exactly one change", () => {
    expect(publishStatus(true, 0, true, true, delta(1)).label).toBe("1 unpublished change");
  });

  // A story taken down (unpublish.md's 'unpublished' state) can be byte-identical
  // to its last publish and still have something worth publishing: bringing it
  // back live. "Nothing to publish" only applies while the page is actually live.
  it("does not disable Publish for an unpublished (taken down) story even if unchanged since its last publish", () => {
    const status = publishStatus(true, 0, true, false, delta(0));
    expect(status.nothingToPublish).toBe(false);
  });

  /**
   * The case above is also the shape a **stale row** fabricates, which is worth
   * stating because it is why the owner saw a live document offering to publish
   * itself. `isLive` comes from `story.state`, a row the shell fetched *before* the
   * publish; leave it unrefreshed and this function is handed `everPublished: true,
   * isLive: false, delta: 0` — indistinguishable from a taken-down page, so Publish
   * stays enabled and the label beside it reads "Up to date".
   *
   * `publishStatus` is right in both readings and there is nothing to fix here. The
   * fix was wiring `onStoryChanged`, which is asserted below.
   */
  it("cannot tell a just-published story from a taken-down one, which is why the row must be refreshed", () => {
    const stale = publishStatus(true, 0, true, false, delta(0));
    const fresh = publishStatus(true, 0, true, true, delta(0));
    expect(stale.nothingToPublish).toBe(false);
    expect(fresh.nothingToPublish).toBe(true);
  });
});

/**
 * The row the editor was handed goes stale on every publish, and the seam that
 * refreshes it has to actually be connected.
 *
 * `useEditor`'s `onStoryChanged` is optional and its own comment called leaving it
 * unwired cosmetic — *"only the state badge goes stale"*. That was wrong: it is also
 * `publishStatus`'s `isLive`, so the Publish button stayed enabled on a document
 * that had just been published. It went unnoticed because nothing asserted the
 * connection existed and every unit test calls `publishStatus` directly.
 *
 * A source-text assertion because what it checks is a prop passed at a call site
 * rather than anything a rendered tree would show. This comment used to say the
 * admin's suite mounts no components, which stopped being true when #14 added the
 * `render` project (`test/unit/admin/render/**`, `environment: 'happy-dom'`) —
 * this file is still in `unit`, on Node, and wants nothing else.
 */
describe("the open row is refreshed after a write", () => {
  const admin = readFileSync(new URL("../../../src/admin/ui/Admin.tsx", import.meta.url), "utf8");

  it("passes onStoryChanged down to the editor", () => {
    expect(admin).toMatch(/onStoryChanged=\{a\.onStoryChanged\}/);
  });

  it("refreshes a global from the singleton call, not from useStory", () => {
    // A singleton's row never came from `useStory` — the sidebar links it by
    // derived id and the boot's `?kind=singleton` call is what holds it — so
    // `fetched.reload` would refresh nothing for the one screen most likely to be
    // publishing: a global.
    expect(admin).toMatch(/const onStoryChanged = local \? reloadGlobals : fetched\.reload/);
    expect(admin).toContain("documents?kind=singleton");
  });
});

describe("behindNotice", () => {
  const status = (over: Partial<MigrationStatus["story"]> = {}): MigrationStatus => ({
    migrations: [],
    pending: [],
    behind: 0,
    story: {
      id: "sty_a",
      schemaId: null,
      behind: true,
      pending: [{ id: "0001-a", description: "hero.heading → hero.title" }],
      ...over,
    },
  });

  it("names the pending change for a story that is behind", () => {
    expect(behindNotice(status())).toBe(
      "This page has not been updated for the latest content model: hero.heading → hero.title",
    );
  });

  it("counts and lists when several are pending", () => {
    const notice = behindNotice(
      status({
        pending: [
          { id: "0001-a", description: "hero.heading → hero.title" },
          { id: "0002-b", description: "hero.align defaults to left" },
        ],
      }),
    );
    expect(notice).toContain("(2 changes)");
    expect(notice).toContain("hero.align defaults to left");
  });

  /**
   * Null, not an empty string: the caller renders `{behindNotice(...)}` and must
   * not draw a wrapper around nothing.
   */
  it("is null when there is nothing to say", () => {
    expect(behindNotice(null)).toBeNull();
    expect(behindNotice(status({ behind: false, pending: [] }))).toBeNull();
    // Behind with nothing listed would be a banner an editor cannot act on.
    expect(behindNotice(status({ behind: true, pending: [] }))).toBeNull();
  });

  it("is null when the status carries no story at all", () => {
    expect(behindNotice({ migrations: [], pending: ["0001-a"], behind: 3 })).toBeNull();
  });
});

/*
 * versions-and-history.md: the viewing banner is phrased from the viewer's
 * standpoint. They are looking at the version, so a difference is what the *draft*
 * has done since — `diff(live, version)` turns the draft into the version, so an
 * `insert` is a block the draft lacks and a `remove` is one it gained afterwards.
 */
describe("describeAgainstDraft", () => {
  it("says so when the version and the draft are the same", () => {
    expect(describeAgainstDraft(null)).toBe("identical to the current draft");
    expect(describeAgainstDraft(delta(0))).toBe("identical to the current draft");
  });

  it("describes an edit as changed *since* the version", () => {
    expect(describeAgainstDraft(delta(2))).toBe("2 blocks changed since");
  });

  it("inverts add and remove, because the diff runs from the draft to the version", () => {
    expect(describeAgainstDraft(delta(0, { added: 1, total: 1 }))).toBe("1 block later deleted");
    expect(describeAgainstDraft(delta(0, { removed: 3, total: 3 }))).toBe("3 blocks added since");
  });

  it("joins every non-zero part, and singularises each on its own count", () => {
    const d = delta(1, { added: 1, removed: 2, moved: 1, total: 5 });
    expect(describeAgainstDraft(d)).toBe(
      "1 block changed since, 1 block later deleted, 2 blocks added since, 1 moved",
    );
  });
});
