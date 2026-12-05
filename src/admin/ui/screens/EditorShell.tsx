import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Blok, Doc } from "../../../core/doc";
import type { LocaleConfig, LocaleContext } from "../../../core/locales";
import type { Presence } from "../../../core/protocol";
import type { Resolution } from "../../../core/resolve";
import { type DocumentType, type SchemaIndex, singletonId } from "../../../core/schema";
import { layerId } from "../../../core/sites";
import { isLive, type ScheduleAction, type StoryMeta } from "../../../core/story";
import type { Blocks } from "../../hooks/useBlocks";
import { atScope, canPublish, canShare, type Me, scopeName, whyNot } from "../../me";
import type { StoryStore } from "../../store";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { EmptyState } from "../EmptyState";
import { UNDO_ICON, REDO_ICON, DESKTOP_ICON, TABLET_ICON, PHONE_ICON, FORM_ICON } from "../icons";
import { useRememberedString } from "../remembered";
import { Menu, type MenuItem } from "../Menu";
import { BlockRail } from "./BlockRail";
import { stateTone } from "./content-rows";
import css from "./EditorShell.module.css";
import {
  type AddTarget,
  behindNotice,
  clampInspector,
  DEFAULT_INSPECTOR,
  describeAgainstDraft,
  editorLayout,
  hasNestedBloks,
  inheritNotices,
  noticeLink,
  noticeText,
  paneChoice,
  paneLabel,
  paneUnavailable,
  isNarrowedViewport,
  inspectorMax,
  inspectorWidthKey,
  editorViewKey,
  isEditorView,
  parseInspectorWidth,
  toggleWide,
  MIN_INSPECTOR,
  publishStatus,
  statusChip,
  type Viewport,
  VIEWPORT_NAMES,
  VIEWPORTS,
  SETTLED_TITLE,
} from "./editor-model";
import { historyWhen } from "./history-model";
import { bareMount } from "../route";
import { menuLabel, pendingNotes } from "./schedule-model";
import { ScheduleDialog } from "./ScheduleDialog";
import { useDocumentSchedules } from "./useDocumentSchedules";
import { shareRefusal } from "./share-model";
import { SharePreview } from "./SharePreview";
import { useEditor } from "./useEditor";
import {
  isLayerDocument,
  layerInfo,
  type LayerInfo,
  layerOf,
  scopesBelow,
} from "./inspector-model";
import { useLiveUrl } from "./useLiveUrl";
import { useForkStatus, useLayerDocs, useOverride } from "./useSiteContext";

/**
 * What the inspector — port phase 7b — is handed.
 *
 * A render prop rather than a `ReactNode`, and that is the whole seam: the store,
 * the selection and the block mutations are created *inside* this component by
 * `useEditor`, so a node built by the caller could not reach any of them. This
 * hands over exactly the set `admin/Inspector.tsx` plus `FolioContextValue` need
 * between them, which is what makes 7b a port of that component rather than a
 * redesign of its inputs.
 *
 * The same shape is what `history` receives, because the history slide-over (7c)
 * needs a strict subset of it — `versions`, `store` and the document.
 */
export interface EditorSlot {
  store: StoryStore;
  schema: SchemaIndex;
  types: readonly DocumentType[];
  globals: readonly string[];
  apiBase: string;
  /** The bare mount, for asset URLs and a global's preview page. */
  mount: string;
  locales: LocaleConfig | undefined;
  locale: string;
  localeCtx: LocaleContext | undefined;
  isSourceLocale: boolean;
  setLocale: (code: string) => void;
  resolution: Resolution;
  translation: ReturnType<typeof useEditor>["translation"];
  /** The blok to draw: out of the version being viewed, when one is on screen. */
  blok: Blok | null;
  /** What is on screen — the version being viewed, or the live draft. */
  doc: Doc | null;
  /** Viewing a past version, or a role that may not edit. */
  readOnly: boolean;
  blocks: Blocks;
  /** Per-story presence, off the document socket. The inspector's field rings read
   * `selection.field`; the history panel's `peerNames` reads `actor` → `name`. */
  peers: readonly Presence[];
  /** The whole store state, for the two things a pane may need that are not broken
   * out above: `connected` / `inflight` for a saving indicator, `focus` for which
   * field this client is in. */
  state: ReturnType<typeof useEditor>["state"];
  story: StoryMeta;
  /** The document has a URL of its own, so the root block's row also edits its
   * address (`PageAddress`). False for a record and for a global. */
  routed: boolean;
  /** The selection is the document root, and it is editable. */
  isRootBlok: boolean;
  /** A block inside a global was clicked while previewing something else. */
  globalHint: { name: string; label: string } | null;
  onEditGlobal: (name: string) => void;
  versions: ReturnType<typeof useEditor>["versions"];
  /** The version list's paged trail. See `useEditor`'s own comment for why it is a
   * second name rather than a second read. */
  versionTrail: ReturnType<typeof useEditor>["versionTrail"];
  onNotice: (message: string) => void;
  /**
   * There is no stage: this document is a form, so the inspector *is* the screen
   * and is rendered centred at a readable measure rather than in a 340px column.
   * The fields do not change; their measure does, which a richtext field wants to
   * know about.
   */
  form: boolean;
  /**
   * How this global's layer stands against the layers below it, on a deployment with
   * `sites` (`multi-site.md` decision 8); undefined for everything else, which is what
   * keeps a single-site inspector free of labels.
   */
  layers?: LayerInfo;

  /* ------------------------------------------------- port phase 7c's seams --- */

  /** Whether the history slide-over should be showing. `⌘H` is the shell's, not
   * this screen's, so it arrives as a prop and is passed straight through. */
  historyOpen: boolean;
  onCloseHistory: () => void;
  /**
   * The slot a block is being added to, or null. Set by `+ Add` in the rail and by
   * `⌘⇧A`; the picker reads it, and `onAddBlock` is what a pick calls — so the
   * picker never learns where in the slot the block lands.
   */
  adding: AddTarget | null;
  onRequestAdd: (target: AddTarget) => void;
  onCloseAdd: () => void;
  onAddBlock: (type: string, preset?: string) => void;
}

interface Props {
  /**
   * `StoryMeta`, not `StoryNode`: a record or a global is not in the tree and has
   * no children to speak of.
   */
  story: StoryMeta | undefined;
  /**
   * The iframe src for the **source locale**, or undefined when this document has
   * no page to be seen in. Computed by the caller because two of the three cases
   * need something the editor does not hold: a page carries its own `previewUrl`
   * from the host's `route` function, a global borrows a host page's and appends
   * `&as=`, and a record has none at all. `editor-model.ts`'s `previewFrame` adds
   * the third fact, which is this screen's own — the locale being edited.
   */
  preview: string | undefined;
  /**
   * The story row is not here yet.
   *
   * Includes the row's own fetch, not only the shell's boot: with `loading` false
   * and `story` undefined this screen says "no such document", so a caller that
   * passes only its boot flag makes that flash on every open.
   */
  loading: boolean;
  apiBase: string;
  /** The bare mount, for asset URLs and a global's preview page. */
  mount: string;
  schema: SchemaIndex;
  types: readonly DocumentType[];
  globals: readonly string[];
  /**
   * Record types with a `liveUrls` config entry (`Manifest.liveUrlTypes`), so
   * "View live" asks the server only for a record that can have one.
   */
  liveUrlTypes?: readonly string[];
  locales?: LocaleConfig;
  me: Me;
  onNotice: (message: string) => void;
  /** Opens another document — the "Edit ‹global› →" affordance, and nothing else
   * yet. Absent turns that offer off rather than making it fail. */
  onOpenDocument?: (id: string) => void;
  /** The caller's story row is stale after a publish. See `EditorOptions`. */
  onStoryChanged?: () => void;
  /** Collapsed by `⌘\` from the shell, so the state lives above this component. */
  railCollapsed: boolean;
  onToggleRail: () => void;
  inspectorCollapsed: boolean;
  onToggleInspector: () => void;
  /** Port phase 7b. Absent draws a placeholder rather than an empty column. */
  inspector?: (slot: EditorSlot) => ReactNode;
  /**
   * Port phase 7c: the history slide-over, over the inspector, full height. It
   * mounts itself against `slot.historyOpen`, so this is called on every render
   * rather than conditionally — `HistoryPanel` returns null when closed.
   */
  history?: (slot: EditorSlot) => ReactNode;
  /** `⌘H`, which belongs to the shell's shortcut map rather than to this screen. */
  historyOpen?: boolean;
  onCloseHistory?: () => void;
  /**
   * Port phase 7c: the block picker. Present, and the rail's `+ Add` opens it
   * instead of the grouped menu; absent, the menu stays and the rail is complete
   * without it.
   */
  picker?: (slot: EditorSlot) => ReactNode;
}

/**
 * The editor: rail, stage, inspector.
 *
 * `docs/ui-architecture.md` calls the surface this replaces the thing it serves
 * worst — a top bar, then `280px | preview | 300px`, with the 280px holding seven
 * tabs that mixed document concerns with site concerns and two of which could not
 * be clicked. Four things changed and every one of them is structural:
 *
 * 1. **The rail holds the block tree and nothing else.** Seven tabs become zero.
 *    History is a slide-over, and redirects, the content model and access are
 *    screens that landed in port phase 5.
 * 2. **The preview is edge to edge** — no card, no shadow, no radius, one
 *    hairline. It keeps the amber frame while a past version is on screen, which
 *    is the one time a coloured frame has something true to say.
 * 3. **A record has no preview**, so it is a single centred form at a readable
 *    measure with the rail out of the way (`editorLayout`).
 * 4. **`⌘\` and `⌘.`** collapse the rail and the inspector; both collapsed is the
 *    page alone, edge to edge.
 *
 * What did *not* change is everything underneath: the sync engine, presence, undo,
 * the preview bridge, versions, publish and the migration banner are the hooks
 * they always were, composed by `useEditor`. This file is the view.
 */
export function EditorShell(props: Props) {
  // The guard is out here so the hooks are not: `useEditor` opens a socket and a
  // store for a specific story, and running it for an id that resolves to nothing
  // would connect to a Durable Object that should not be woken. Splitting the
  // component is the standard shape for that and it is why `EditorBody` exists.
  if (props.loading) {
    return (
      <div className={css.booting} aria-hidden="true">
        <div className={css.bootRail} />
        <div className={css.bootStage} />
        <div className={css.bootInspector} />
      </div>
    );
  }
  if (!props.story) {
    return (
      <div className={css.missing}>
        <EmptyState
          title="No such document"
          body="It may have been deleted, or the id in this URL was never one."
        />
      </div>
    );
  }
  return <EditorBody {...props} story={props.story} />;
}

const VIEWPORT_ICONS: Record<Viewport, ReactNode> = {
  Desktop: DESKTOP_ICON,
  Tablet: TABLET_ICON,
  Phone: PHONE_ICON,
};

/** Which confirmation is open, or null. Three of them, and none is "open" as a
 * bare boolean: a dialog that outlives the reason it was opened for is the bug
 * `Editor.tsx` guarded against by storing the story it was confirming *for*. */
type Confirm = "publish" | "unpublish" | "discard";

function EditorBody({ story, ...props }: Props & { story: StoryMeta }) {
  const [viewport, setViewport] = useState<Viewport>("Desktop");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [sharing, setSharing] = useState(false);
  /** Which schedule the picker is open for, or null. Its own state rather than a
   * `Confirm`: it is a form, and it carries which of the two actions it is for. */
  const [scheduling, setScheduling] = useState<ScheduleAction | null>(null);
  /**
   * Which slot the picker is open for. Held here rather than in the rail because
   * `⌘⇧A` can open it too and the rail may be collapsed at the time — the same
   * reason `railCollapsed` lives above this component.
   */
  const [adding, setAdding] = useState<AddTarget | null>(null);

  /**
   * A block was picked in the preview. There are no tabs to bring forward any
   * more, so the only thing left for this to mean is "reveal the rail if it is
   * hidden" — which is worth doing, because a click in the page is how most
   * selections happen and the tree is where you then see where you are.
   */
  const onPick = useCallback(() => {
    if (props.railCollapsed) props.onToggleRail();
  }, [props.railCollapsed, props.onToggleRail]);

  /**
   * **Multi-site only** (`multi-site.md` decision 13): which site the pane shows this
   * page in, and whether the browser refused the pane's cookie. Both are inert with no
   * `sites` — `paneChoice` answers `none`, and nothing ever calls `onGrantBlocked`.
   *
   * `previewIn` is the picker; `blocked` is per (story, site, locale) and cleared when
   * any of them changes, because a refusal is a fact about one frame. The callback is
   * stable, since the bridge's message listener is re-subscribed by its identity.
   */
  const [previewIn, setPreviewIn] = useState<string | null>(null);
  const pane = paneChoice(props.me, story, previewIn);
  const paneSiteId = pane.kind === "site" ? pane.site.id : null;
  const [blocked, setBlocked] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the three are the reset trigger, not values the body reads
  useEffect(() => setBlocked(false), [story.id, paneSiteId]);
  const onGrantBlocked = useCallback(() => setBlocked(true), []);
  const adminBase = bareMount(props.mount);

  const editor = useEditor({
    storyId: story.id,
    pane,
    adminBase,
    onGrantBlocked,
    story,
    apiBase: props.apiBase,
    base: props.mount,
    schema: props.schema,
    types: props.types,
    globals: props.globals,
    locales: props.locales,
    me: props.me,
    preview: props.preview,
    notify: props.onNotice,
    ...(props.onStoryChanged ? { onStoryChanged: props.onStoryChanged } : {}),
    historyOpen: props.historyOpen ?? false,
    onPick,
  });

  const routed = story.path !== null;
  const isRecord = props.types.find((t) => t.name === story.type)?.kind === "record";
  const layout = editorLayout({
    routed,
    preview: editor.src,
    nested: hasNestedBloks(editor.shownDoc),
    railCollapsed: props.railCollapsed,
    inspectorCollapsed: props.inspectorCollapsed,
  });

  const width = useInspectorWidth(story.type);
  // `Form`, remembered per document type so a site sets Posts to it once. Meaningless
  // where the layout is already a form (no preview to hide), so it is ignored there.
  const view = useRememberedString(editorViewKey(story.type), "split", isEditorView);
  const showForm = layout.form || view.value === "form";
  const viewing = editor.versions.viewing;
  const live = editor.versions.source.mode === "live";
  // Publishing is a role on the scope that **owns** the page, not the one being shown.
  const owner = story.site ? atScope(props.me, story.site) : props.me;
  const mayPublish = canPublish(owner);
  const mayShare = canShare(owner);
  // A schedule fires and is deleted, so the list is re-read whenever the document's own
  // publish state moves: a manual publish, an unpublish, or the sweep acting under this tab.
  const schedules = useDocumentSchedules(
    props.apiBase,
    story.id,
    `${story.state}:${story.publishedAt}:${story.unpublishedAt}`,
    props.onStoryChanged,
  );
  // Judged as of the last read, so a schedule is never called overdue off a list that
  // was read before it was due.
  const scheduleNotes = pendingNotes(schedules.rows, Math.min(Date.now(), schedules.readAt));
  const cancelSchedule = (action: ScheduleAction) => {
    schedules.cancel(action).catch((e: Error) => props.onNotice(e.message));
  };
  /*
   * **A live page whose draft is identical to it, still flagged `changed`.**
   *
   * `draftState` compares log positions rather than content, so an edit that
   * cancels itself out — a typo and its undo — advances the watermark and leaves
   * the row reading `changed` with nothing left to publish. A real deployment
   * drew `changed` and "Up to date" eight pixels apart with no compare button
   * between them, because there was genuinely nothing to compare.
   *
   * Three things follow, and the first two are what makes them agree:
   *
   * - The badge **keeps saying `changed`**, because the row does and the tree
   *   will too. Overriding it here was tried first and moves the confusion rather
   *   than resolving it: the editor would then disagree with every list this
   *   document appears in.
   * - The status line explains itself instead (`SETTLED_TITLE`), naming both the
   *   fact and the remedy — which is the half that was missing.
   * - Publish **stays enabled**, so `publishStatus` is deliberately handed the
   *   narrow `state === 'live'` and not `isLive`. Publishing is not a no-op in
   *   this state: it re-stamps `published_sync_id`, which is the only thing that
   *   clears the flag. Disabling it would leave the row amber with no way out.
   */
  const settled =
    story.state === "changed" &&
    editor.published.delta !== null &&
    editor.published.delta.total === 0;
  const status = publishStatus(
    editor.state.connected,
    editor.state.inflight,
    editor.published.version !== null,
    story.state === "live",
    editor.published.delta,
  );
  const chip = statusChip(story.state, status);
  const publishDisabled =
    editor.publish.publishing || !editor.liveDoc || !live || status.nothingToPublish || !mayPublish;
  const banner = behindNotice(editor.migrations.status);

  /**
   * The banners a deployment with `sites` adds over an open page (`inheritNotices`):
   * read-only here with *Fork*, "Alpha overrides this page", and "the shared version
   * has changed since you forked it". Each reads a route that exists only there, and
   * each is asked only when it could apply.
   */
  const multi = props.me.sites !== undefined;
  const override = useOverride(
    props.apiBase,
    story,
    multi && story.site !== undefined && story.site !== props.me.scope,
  );
  const fork = useForkStatus(props.apiBase, story, multi);
  // A record has no Folio path, so no `story.url`; its link comes from the host's
  // `liveUrls`, computed server-side from the published document (`record-live-url.md`).
  const liveUrl = useLiveUrl(
    props.apiBase,
    story,
    !multi && props.liveUrlTypes?.includes(story.type) === true,
  );
  const openTab = (href: string) => window.open(href, "_blank", "noopener,noreferrer");
  const liveHref = story.url && !layout.form ? story.url : liveUrl;
  const previewItems: MenuItem[] = [
    ...(isRecord && editor.src
      ? [
          {
            id: "open-preview",
            label: "Open preview",
            run: () => openTab(editor.src as string),
          },
        ]
      : []),
    ...(liveHref ? [{ id: "view-live", label: "View live", run: () => openTab(liveHref) }] : []),
    // Unrouted documents have no page to share.
    {
      id: "share",
      label: "Share a preview…",
      disabled: !mayShare || !routed,
      reason: shareRefusal(owner, story),
      run: () => setSharing(true),
    },
  ];
  const notices = inheritNotices(props.me, story, { override, fork });
  const [forking, setForking] = useState(false);
  const forkIntoScope = async () => {
    setForking(true);
    try {
      const res = await fetch(`${props.apiBase}/stories/${encodeURIComponent(story.id)}/fork`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body.error?.message ?? `Request failed (${res.status})`);
      }
      const made = (await res.json()) as { story: { id: string } };
      props.onOpenDocument?.(made.story.id);
    } catch (e) {
      props.onNotice((e as Error).message);
    } finally {
      setForking(false);
    }
  };

  /**
   * Publish, warning first when a locale is incomplete. A complete page — and
   * every page on a single-locale site — publishes on one click, exactly as
   * before: a confirmation that always appears is a confirmation nobody reads.
   */
  const requestPublish = () => {
    if (editor.gaps.length > 0) setConfirm("publish");
    else void editor.publish.publish();
  };

  /**
   * The layers below an open global, and how each of its fields stands against them
   * (`layerInfo`). Off unless this is a deployment with `sites` and the open document
   * is a layer with something under it (`isLayerDocument`), so a single-site editor
   * fetches nothing and labels nothing.
   */
  const layer = useMemo(() => layerOf(story.id), [story.id]);
  const ownChain = layer
    ? props.me.sites?.scopes.find((scope) => scope.id === layer.scope)?.chain
    : undefined;
  const layerIds = layer && isLayerDocument(story.id, ownChain) ? layer : null;
  const below = useMemo(
    () => (layerIds && ownChain ? scopesBelow(ownChain, layerIds.scope) : []),
    [layerIds, ownChain],
  );
  const layerDocs = useLayerDocs(props.apiBase, layerIds?.type ?? null, below);
  const shown = editor.shownDoc;
  const layers = useMemo(
    () =>
      layerIds && shown && !layerDocs.loading && layerDocs.docs.length === below.length
        ? layerInfo({
            doc: shown,
            docs: layerDocs.docs,
            below,
            own: layerIds.scope,
            schema: props.schema,
            nameOf: (scope) => scopeName(props.me, scope),
          })
        : undefined,
    [layerIds, shown, layerDocs.docs, layerDocs.loading, below, props.schema, props.me],
  );

  const slot: EditorSlot = {
    ...(layers ? { layers } : {}),
    store: editor.store,
    schema: props.schema,
    types: props.types,
    globals: props.globals,
    apiBase: props.apiBase,
    mount: props.mount,
    locales: props.locales,
    locale: editor.locale,
    localeCtx: editor.localeCtx,
    isSourceLocale: editor.isSourceLocale,
    setLocale: editor.setLocale,
    resolution: editor.resolution,
    translation: editor.translation,
    blok: editor.selected,
    doc: editor.shownDoc,
    readOnly: editor.readOnly,
    blocks: editor.blocks,
    peers: editor.state.peers,
    state: editor.state,
    story,
    routed,
    isRootBlok: Boolean(
      !editor.readOnly && editor.liveDoc && editor.state.selection === editor.liveDoc.root,
    ),
    globalHint: editor.globalHint
      ? {
          name: editor.globalHint,
          label:
            props.types.find((type) => type.name === editor.globalHint)?.label ?? editor.globalHint,
        }
      : null,
    // The scope's own layer, on a deployment with `sites`: `sng_<type>` is `default`'s.
    onEditGlobal: (name) =>
      props.onOpenDocument?.(
        props.me.sites && props.me.scope ? layerId(name, props.me.scope) : singletonId(name),
      ),
    versions: editor.versions,
    versionTrail: editor.versionTrail,
    onNotice: props.onNotice,
    form: showForm,
    historyOpen: props.historyOpen ?? false,
    onCloseHistory: () => props.onCloseHistory?.(),
    adding,
    onRequestAdd: setAdding,
    onCloseAdd: () => setAdding(null),
    onAddBlock: (type, preset) => {
      if (!adding) return;
      editor.blocks.add(adding.parent, adding.slot, type, adding.index, preset);
      // Closed by the pick rather than by the picker, so a picker that forgets to
      // close cannot leave a dialog over a block it has already inserted.
      setAdding(null);
    },
  };

  const inspectorNode = props.inspector ? (
    props.inspector(slot)
  ) : (
    <div className={css.pending}>
      <EmptyState
        title="Fields land with port phase 7b"
        body="The store, the selection and the block mutations are already here — this column is the seam they are handed through."
      />
    </div>
  );

  return (
    <div className={css.editor} style={{ "--inspector-w": `${width.value}px` } as CSSProperties}>
      {layout.rail ? (
        <BlockRail
          doc={editor.shownDoc}
          schema={props.schema}
          localeCtx={editor.localeCtx}
          selection={editor.state.selection}
          peers={editor.state.peers}
          readOnly={editor.readOnly}
          onSelect={(uid) => editor.store.select(uid)}
          onAdd={editor.blocks.add}
          onMove={(move) => editor.blocks.move(move.uid, move.parent, move.slot, move.index)}
          onDuplicate={editor.blocks.duplicate}
          onCopy={(uid) => void editor.blocks.copy(uid)}
          onNotice={props.onNotice}
          {...(props.picker ? { onRequestAdd: setAdding } : {})}
          onCollapse={props.onToggleRail}
        />
      ) : null}

      <div className={css.main}>
        {/* Editing tools left, the viewport in the middle, status and the two
            actions right. The title is not here: the breadcrumb above carries it, so
            the bar is named instead of a second copy of the title standing in for
            a label. It wraps rather than clips, so a narrow window grows a second
            line instead of losing Publish. */}
        <section className={css.bar} aria-label={`${story.title || story.type} editor toolbar`}>
          {props.railCollapsed ? (
            <Button
              size="sm"
              variant="subtle"
              onClick={props.onToggleRail}
              title="Show the rail (⌘\)"
            >
              »
            </Button>
          ) : null}

          <div className={css.group}>
            <Button
              size="sm"
              variant="subtle"
              aria-label="Undo"
              disabled={!editor.state.canUndo}
              reason="Nothing to undo"
              title="Undo (⌘Z)"
              onClick={() => editor.store.undo()}
            >
              {UNDO_ICON}
            </Button>
            <Button
              size="sm"
              variant="subtle"
              aria-label="Redo"
              disabled={!editor.state.canRedo}
              reason="Nothing to redo"
              title="Redo (⇧⌘Z)"
              onClick={() => editor.store.redo()}
            >
              {REDO_ICON}
            </Button>
          </div>

          {/* No viewport switcher for a document with no page of its own: it
              would be three controls that cannot do anything. */}
          {layout.form ? null : (
            <>
              <span className={css.divider} aria-hidden="true" />
              <fieldset className={css.viewports} disabled={showForm}>
                <legend className={css.srOnly}>Preview width</legend>
                {VIEWPORT_NAMES.map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`${css.segment} ${viewport === name ? css.segmentOn : ""}`}
                    aria-pressed={viewport === name}
                    aria-label={name}
                    title={`${name}${VIEWPORTS[name] === "100%" ? "" : ` (${VIEWPORTS[name]})`}`}
                    onClick={() => setViewport(name)}
                  >
                    {VIEWPORT_ICONS[name]}
                  </button>
                ))}
              </fieldset>
              {/* Beside the widths and not in their group: it is not a fourth width, it
                  is the other layout. On, the page is hidden and the fields take the
                  column, which is why the three are disabled while it is. */}
              <button
                type="button"
                className={`${css.formToggle} ${view.value === "form" ? css.segmentOn : ""}`}
                aria-pressed={view.value === "form"}
                aria-label="Form view"
                title="Form view: the fields at a reading width, with no preview"
                onClick={() => view.set(view.value === "form" ? "split" : "form")}
              >
                {FORM_ICON}
              </button>
            </>
          )}

          {/* Only where there is more than one language to switch between: a
              switcher offering one option is furniture. */}
          {props.locales && props.locales.available.length > 1 ? (
            <select
              className={css.locale}
              aria-label="Editing language"
              value={editor.locale}
              onChange={(e) => editor.setLocale(e.target.value)}
            >
              {props.locales.available.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                  {props.locales && l.code === props.locales.default ? " (source)" : ""}
                </option>
              ))}
            </select>
          ) : null}

          {/* Multi-site: which site the pane shows this page in. A picker where more
              than one can, a sentence where one does, and why-not where none can. */}
          {paneLabel(pane) !== null ? (
            pane.kind === "site" && pane.choices.length > 1 ? (
              <label className={css.previewIn}>
                <span>Preview in</span>
                <select
                  className={css.locale}
                  value={pane.site.id}
                  onChange={(e) => setPreviewIn(e.target.value)}
                >
                  {pane.choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className={css.statusFlat}>{paneLabel(pane)}</span>
            )
          ) : null}

          <span className={css.spacer} />

          {/* The one place the publish state and the socket's state are visible, in a
              sentence rather than a dot: "Draft · Saved", "Published · Saving…",
              "Published · 3 unpublished changes" -- and the last of those is the door
              into the comparison view. The tone is the publish state's, as the badge
              it replaces was. */}
          <Badge tone={stateTone(story.state)} {...(settled ? { title: SETTLED_TITLE } : {})} fit>
            <span>{chip.publish}</span>
            <span aria-hidden="true"> · </span>
            {chip.clickable && editor.published.version ? (
              <button
                type="button"
                className={css.chipAction}
                onClick={() => {
                  if (editor.published.version) void editor.versions.view(editor.published.version);
                }}
              >
                {chip.detail}
              </button>
            ) : (
              <span>{chip.detail}</span>
            )}
          </Badge>

          {/* Every way of seeing the document as a reader would, in one menu: the
              draft in its own tab for a record that has one (the pane's own source,
              so the same editor-only, session-gated request: opened top level, a
              signed-out browser gets the host's ordinary page, and there is no token
              in it to share, `record-live-url.md` decision 4), the live page, and a
              share link beside Publish because it is the same kind of act and the
              same gate (`platform/draft-sharing.md`). A page's own URL hides in form
              mode, where the page is not what is being edited; a record's link is the
              opposite (`record-live-url.md`). */}
          <Menu
            align="end"
            label="Preview"
            trigger="Preview ▾"
            triggerClass={css.previewTrigger}
            items={previewItems}
          />

          {/* Publish has no chord, deliberately (`design-system.md`, Resolved 3):
              it is reachable by click and from ⌘K, neither of which can be hit by
              muscle memory. The caret is attached to it and is the same blue while
              Publish can act; when Publish is refused it goes neutral with it, since
              the menu's own items are gated separately. */}
          <div className={css.split} data-idle={publishDisabled ? "" : undefined}>
            <Button
              size="sm"
              variant="primary"
              disabled={publishDisabled}
              reason={
                whyNot(owner, "publish") ??
                (!live
                  ? "Close the version preview first"
                  : status.nothingToPublish
                    ? "No changes to publish"
                    : "Publishing…")
              }
              onClick={requestPublish}
            >
              {editor.publish.publishing ? "Publishing…" : "Publish"}
            </Button>
            <Menu
              align="end"
              label="More publishing actions"
              trigger="▾"
              triggerClass={css.caret}
              items={[
                // Scheduling folds into this menu rather than taking a bar slot: the bar
                // is full, and a schedule is "publish, later", the same act and the same
                // gate (`PUBLISH`, as the server's routes). Not tied to `live`: a version
                // being previewed does not change what a schedule will publish.
                {
                  id: "schedule-publish",
                  label: menuLabel("publish", schedules.rows),
                  disabled: !mayPublish,
                  reason: whyNot(owner, "publish"),
                  run: () => setScheduling("publish"),
                },
                {
                  id: "schedule-unpublish",
                  label: menuLabel("unpublish", schedules.rows),
                  disabled: !mayPublish,
                  reason: whyNot(owner, "publish"),
                  run: () => setScheduling("unpublish"),
                },
                {
                  id: "unpublish",
                  label: "Unpublish…",
                  danger: true,
                  // `isLive`, not `state === 'live'`: a page with unpublished edits
                  // reads `changed` and is still serving the public, so this refused
                  // to take down the very pages most likely to need taking down.
                  disabled: !(isLive(story.state) && live && mayPublish),
                  reason: whyNot(owner, "publish") ?? "Only a live page can be unpublished",
                  run: () => setConfirm("unpublish"),
                },
              ]}
            />
          </div>

          {props.inspectorCollapsed && !showForm ? (
            <Button
              size="sm"
              variant="subtle"
              onClick={props.onToggleInspector}
              title="Show the inspector (⌘.)"
            >
              «
            </Button>
          ) : null}
        </section>

        {/* A banner, never a lock: refusing to serve the editor until somebody
            runs a migration would turn a schema drift into an outage, and an
            empty field that is explained is a different experience from an empty
            field that is mysterious. In flow, never an overlay — an explanation
            an editor reads once and carries on past is not an alert. */}
        {banner ? (
          <p className={css.banner} role="status">
            {banner}
          </p>
        ) : null}

        {/* A pending schedule, and a failed one, in flow under the bar rather than a
            slot in it. One line each, with its own cancel. `role="status"`, like the
            banners, so a change is announced. Cancelling is the `PUBLISH` gate again. */}
        {scheduleNotes.map((note) => (
          <p
            className={`${css.scheduled} ${
              note.tone === "danger"
                ? css.scheduledDanger
                : note.tone === "warn"
                  ? css.scheduledWarn
                  : ""
            }`}
            role="status"
            key={note.action}
          >
            <span>
              {note.text}
              {note.detail ? <span className={css.scheduledDetail}> {note.detail}</span> : null}
            </span>
            <Button
              size="sm"
              variant="subtle"
              disabled={!mayPublish}
              reason={whyNot(owner, "publish")}
              onClick={() => cancelSchedule(note.action)}
            >
              {note.attention ? "Dismiss" : "Cancel"}
              <span className={css.srOnly}> scheduled {note.action}</span>
            </Button>
          </p>
        ))}

        {notices.map((notice) => {
          const link = noticeLink(notice, props.mount);
          return (
            <p className={css.banner} role="status" key={notice.kind}>
              {noticeText(notice)} {link ? <a href={link.href}>{link.text}</a> : null}
              {notice.kind === "readonly" && notice.canFork ? (
                <Button
                  size="sm"
                  disabled={forking}
                  reason="Forking…"
                  onClick={() => void forkIntoScope()}
                >
                  Fork into {props.me.sites?.scopes.find((s) => s.id === props.me.scope)?.name}
                </Button>
              ) : null}
            </p>
          );
        })}

        {/* The browser refused the partitioned grant cookie (`site/enter?check=1`), so
            the pane would be showing the published page as though it were the draft.
            A top-level open keeps a first-party cookie (`multi-site.md`, edge cases). */}
        {blocked && editor.src ? (
          <p className={css.banner} role="alert">
            Your browser blocked the cookie the preview needs.{" "}
            <a href={editor.src} target="_blank" rel="noreferrer">
              Open preview in a new tab
            </a>
          </p>
        ) : null}

        {viewing ? (
          <div className={css.viewbar} role="status">
            <span className={css.viewdot} />
            <span className={css.viewtext}>
              Viewing{" "}
              <strong>
                {viewing.version.label ||
                  (viewing.version.kind === "publish" ? "a published version" : "a checkpoint")}
              </strong>{" "}
              {/* `historyWhen`, not the old admin's `formatWhen`: the two said the
                  same thing, one rounding and one flooring, and the slide-over
                  beside this banner already used this one. `formatWhen` went with
                  `History.tsx` rather than moving, since keeping both would have
                  been two clocks in one screen. */}
              from {historyWhen(viewing.version.createdAt)} ·{" "}
              {describeAgainstDraft(editor.versions.delta)}
            </span>
            <Button size="sm" variant="subtle" onClick={editor.versions.exit}>
              Close
            </Button>
            {editor.published.version?.id === viewing.version.id ? (
              <Button
                size="sm"
                variant="danger"
                disabled={editor.versions.busy || editor.versions.delta?.total === 0}
                reason="This version is identical to the draft"
                onClick={() => setConfirm("discard")}
              >
                Discard changes
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={editor.versions.busy || editor.versions.delta?.total === 0}
                reason="This version is identical to the draft"
                onClick={() => void editor.versions.restore(viewing.version)}
              >
                Restore this version
              </Button>
            )}
          </div>
        ) : null}

        {showForm ? (
          // No stage at all, and not a stage apologising for having nothing in it:
          // a record's fields *are* the screen, at a measure prose can be read at.
          <div className={css.form}>
            <div className={layout.form ? css.formInner : `${css.formInner} ${css.formInnerWide}`}>
              {inspectorNode}
            </div>
          </div>
        ) : (
          <div
            className={css.stage}
            data-narrow={isNarrowedViewport(viewport) ? "" : undefined}
            data-viewing={viewing ? "" : undefined}
          >
            {editor.src ? (
              <div className={css.frameWrap} style={{ width: VIEWPORTS[viewport] }}>
                <iframe
                  // Keyed on the story *and* the locale: switching language is a
                  // reload, because the host's own chrome and `<html lang>` change
                  // and no postMessage reaches those.
                  key={`${story.id}:${editor.locale}:${paneSiteId ?? ""}`}
                  ref={editor.frame}
                  className={css.frame}
                  title={`Preview of ${story.title || story.id}`}
                  src={editor.src}
                />
              </div>
            ) : (
              <div className={css.blank}>
                <EmptyState
                  title="No page to preview yet"
                  body={
                    paneUnavailable(pane) ??
                    `This ${labelOf(props.types, story.type)} is routed, but the host's own route function returned no URL for ${story.path === "" ? "/" : `/${story.path}`}.`
                  }
                />
              </div>
            )}
          </div>
        )}
      </div>

      {showForm || !layout.inspector ? null : (
        <>
          <InspectorGrip width={width} />
          <aside className={css.inspector} aria-label="Inspector">
            <div className={css.inspectorHead}>
              <span className={css.inspectorTitle}>
                {editor.selected
                  ? (props.schema[editor.selected.type]?.label ?? "Block")
                  : "Fields"}
              </span>
              <Button
                size="sm"
                variant="subtle"
                onClick={props.onToggleInspector}
                title="Hide the inspector (⌘.)"
              >
                »
              </Button>
            </div>
            <div className={css.inspectorBody}>{inspectorNode}</div>
          </aside>
        </>
      )}

      {props.history?.(slot)}
      {props.picker?.(slot)}

      {sharing ? (
        <SharePreview
          apiBase={props.apiBase}
          story={story}
          selfId={props.me.actor?.kind === "user" ? props.me.actor.id : null}
          onClose={() => setSharing(false)}
          onNotice={props.onNotice}
        />
      ) : null}

      {scheduling ? (
        <ScheduleDialog
          action={scheduling}
          rows={schedules.rows}
          onSchedule={schedules.schedule}
          onClose={() => setScheduling(null)}
        />
      ) : null}

      {confirm === "publish" ? (
        <Dialog
          title="Publish with an incomplete translation?"
          description="Publishing sends every locale, including the ones with gaps."
          onClose={() => setConfirm(null)}
          actions={
            <>
              <Button size="sm" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={editor.publish.publishing}
                reason="Publishing…"
                onClick={() => {
                  void editor.publish.publish().then(() => setConfirm(null));
                }}
              >
                Publish anyway
              </Button>
            </>
          }
        >
          <ul className={css.gaps}>
            {editor.gaps.map((gap) => (
              <li key={gap.locale}>
                <strong>{localeLabel(props.locales, gap.locale)}</strong> — {gap.missing.length}{" "}
                {gap.missing.length === 1 ? "field" : "fields"} untranslated
              </li>
            ))}
          </ul>
        </Dialog>
      ) : null}

      {confirm === "unpublish" ? (
        <Dialog
          title={`Unpublish ${story.title || "this page"}?`}
          description="The page stops being served. The draft is kept, and publishing again brings it back."
          danger
          onClose={() => setConfirm(null)}
          actions={
            <>
              <Button size="sm" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={editor.publish.unpublishing}
                reason="Unpublishing…"
                onClick={() => {
                  void editor.publish.unpublish().then(() => setConfirm(null));
                }}
              >
                Unpublish
              </Button>
            </>
          }
        />
      ) : null}

      {confirm === "discard" && viewing ? (
        <Dialog
          title="Discard the unpublished changes?"
          description={`${describeAgainstDraft(editor.versions.delta)} — all of it goes back to what is published.`}
          danger
          onClose={() => setConfirm(null)}
          actions={
            <>
              <Button size="sm" onClick={() => setConfirm(null)}>
                Keep editing
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={editor.versions.busy}
                reason="Discarding…"
                onClick={() => {
                  void editor.versions.restore(viewing.version).then(() => setConfirm(null));
                }}
              >
                Discard
              </Button>
            </>
          }
        >
          {/* The server commits it, so it is not in this editor's undo stack. */}
          <p className={css.note}>
            This lands as one edit for everyone in the document. <kbd>⌘Z</kbd> does not undo it, but
            the previous draft is saved to history.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ resize --- */

interface InspectorWidth {
  value: number;
  /** The widest it may be in this window, for the grip's `aria-valuemax`. */
  max: number;
  set: (next: number) => void;
  reset: () => void;
  /** Default to wide and back, remembering the width it came from. */
  toggleWide: () => void;
  begin: () => void;
}

/**
 * The inspector's width, dragged or typed, and remembered per document type.
 *
 * The listeners are on the window rather than on the grip, and that is the part
 * worth stating: the iframe swallows every pointer event the moment the cursor
 * crosses into it, which during a leftward drag is immediately. `user-select` and
 * `pointer-events` are suppressed on the body for the duration for the same
 * reason.
 *
 * What is held is the *preference*, and what is drawn is that preference clamped to
 * the window it is in (`inspectorMax`), re-derived on resize: a width chosen on a wide
 * monitor must not eat the stage on a laptop, and must come back when the window does.
 * A drag writes storage once, when it ends, rather than on every pointer move.
 */
function useInspectorWidth(type: string): InspectorWidth {
  const key = inspectorWidthKey(type);
  const [pref, setPref] = useState(() => readWidth(key));
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const dragging = useRef(false);
  const latest = useRef(pref);
  latest.current = pref;
  const before = useRef<number | null>(null);

  // The shell does not remount between documents, so a different type is a re-read.
  useEffect(() => {
    setPref(readWidth(key));
    before.current = null;
  }, [key]);

  const persist = useCallback(
    (width: number) => {
      try {
        localStorage.setItem(key, String(width));
      } catch {
        // It still resized; it just will not be that wide next time.
      }
    },
    [key],
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!dragging.current) return;
      // Measured from the right edge, because that is the edge the inspector is
      // pinned to: anything else drifts as the window resizes mid-drag.
      setPref(clampInspector(window.innerWidth - e.clientX, window.innerWidth));
    };
    const stop = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
      // The drag's own last `setPref` has been committed by now, and `latest` is
      // refreshed on that render; a pointerup is a separate task from it.
      persist(latest.current);
    };
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("resize", resize);
    };
  }, [persist]);

  const value = clampInspector(pref, viewport);
  const commit = (next: number) => {
    const width = clampInspector(next, viewport);
    setPref(width);
    persist(width);
  };

  return {
    value,
    max: inspectorMax(viewport),
    set: commit,
    reset: () => {
      before.current = null;
      commit(DEFAULT_INSPECTOR);
    },
    toggleWide: () => {
      const next = toggleWide(value, before.current, viewport);
      before.current = next.before;
      commit(next.width);
    },
    begin: () => {
      dragging.current = true;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
  };
}

function readWidth(key: string): number {
  try {
    return parseInspectorWidth(localStorage.getItem(key)) ?? DEFAULT_INSPECTOR;
  } catch {
    return DEFAULT_INSPECTOR;
  }
}

function InspectorGrip({ width }: { width: InspectorWidth }) {
  return (
    // A real separator with a role and a keyboard: the old editor's fixed 300px
    // column had no resize at all, and adding one as a bare `<div onMouseDown>`
    // would be the same a11y hole its tree rows were.
    //
    // The suppression has to sit here, before the element, rather than beside the
    // `role` it is about — a `//` comment inside a JSX attribute list does not
    // attach to the element's own diagnostic.
    //
    // biome-ignore lint/a11y/useSemanticElements: <hr> is the semantic separator and cannot be this one — a focusable grip carrying aria-valuenow is a widget, not a rule
    <div
      className={css.grip}
      role="separator"
      aria-label="Resize inspector"
      aria-orientation="vertical"
      aria-valuenow={width.value}
      aria-valuemin={MIN_INSPECTOR}
      aria-valuemax={width.max}
      title="Drag to resize, double-click to widen"
      tabIndex={0}
      onPointerDown={width.begin}
      onKeyDown={(e) => {
        // ← widens, because the inspector is on the right: the arrow points the
        // way the edge moves, not the way the value goes.
        const step = e.shiftKey ? 40 : 8;
        if (e.key === "ArrowLeft") width.set(width.value + step);
        else if (e.key === "ArrowRight") width.set(width.value - step);
        else if (e.key === "Home") width.reset();
        else if (e.key === "End") width.set(width.max);
        else return;
        e.preventDefault();
      }}
      onDoubleClick={width.toggleWide}
    />
  );
}

/* ------------------------------------------------------------------ labels --- */

/** A type's label, falling back to its name — which is what an orphaned document
 * of a type nobody declares any more has. */
function labelOf(types: readonly DocumentType[], name: string): string {
  return types.find((type) => type.name === name)?.label.toLowerCase() ?? name;
}

/** A locale's declared label, falling back to its code. */
function localeLabel(locales: LocaleConfig | undefined, code: string): string {
  return locales?.available.find((l) => l.code === code)?.label ?? code;
}
