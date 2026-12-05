# Feature: Scheduling from the editor and from MCP

> **Group:** editing
> **Build order:** 49, per docs/specs/README.md
> **Size:** S ≈ a day
> **Status:** done
> **Wire version:** none
> **Migration:** none
> **Last updated:** 2026-12-05

## Summary

Scheduled publish and unpublish shipped as a server feature (spec 19) with a site-wide
Schedules screen that lists and cancels, but nothing that creates a schedule: an editor
cannot set one from the document they are editing, and an MCP client cannot set one at
all. `scheduled-publishing.md`'s "Out of scope" deferred the admin UI, and its note on the
Schedules screen says the editor's own top bar "is still owed". This closes both gaps.

## Ground truth

Verified against the tree at `6ef67fc` (2026-12-05).

**server (`src/server/`):**
- `routes/schedules.ts` has `POST /story/:id/schedule` (`{ action, at }`, `PUBLISH`),
  `DELETE /story/:id/schedule?action=` and `GET /schedules?story=`. `checkScheduleTime`
  (`schedules.ts`) refuses a time in the past or over ten years ahead. One pending row per
  document per action (`schedules_story_action`).
- `mcp/tools.ts` is a table of v1 routes ("a verb that is not a v1 route cannot be a
  tool"). No `/api/v1` schedule route existed, because `scheduled-publishing.md` kept the
  surface internal until something outside the admin needed it.

**admin (`src/admin/`):**
- `ui/screens/EditorShell.tsx`'s top bar already holds a primary **Publish** button, a
  **Share a preview** button and a `Menu` ("More publishing actions", `▾`) whose only item
  is **Unpublish…**.
- `ui/screens/Schedules.tsx` and `schedules-model.ts` own `outcomeOf` (waiting, retrying,
  overdue, stuck), which is how a row's health is read.

## Architecture decisions

### 1. Scheduling goes in the existing Publish menu, not a new bar control

The bar is full (rail toggle, path, state, status, site picker, language, viewport, Undo,
Redo, View live, Publish, Share, the menu, inspector toggle). **Schedule publish…** and
**Schedule unpublish…** are items in the `▾` menu beside **Unpublish…**, which is already
"the publish menu". The bar gains no control; it gets no leaner either, because the
menu was already one control. A split button was rejected as a second control sharing
Publish's box for the same effect.

### 2. A pending or failed schedule is a line under the bar, with its own cancel

One in-flow line per action (the `.banner` pattern), "Publishes Tue 9:00 am" with a
**Cancel** button, never a bar slot. It reads the same four outcomes as the Schedules screen
(`outcomeOf`), so a retrying row is amber and a row that will not run, or that the sweep
never attempted, is red with the server's `lastError` and a **Dismiss** button (the same
`DELETE`). The editor who set a schedule is the person least likely to open the Schedules
screen, so a failure is shown where they already are.

### 3. The server owns the time rules; the picker states the time and relays refusals

The picker is a native `datetime-local` input in the editor's timezone. The dialog repeats
the instant with its zone name and a relative form ("Tuesday 8 December 2026 at 9:00 am
AEDT (in 18 hours)") in a live region, because the input has no zone of its own. The past
and ten-year rules are `checkScheduleTime`'s and are not restated in the client: its message is shown under the
control with the dialog still open and the typed time intact. The wire is epoch
milliseconds, as before.

### 4. MCP gets three tools over three new v1 routes, not a tool over an admin route

`schedule_document`, `cancel_schedule` and `list_schedules`, backed by
`POST /documents/:id/schedule`, `DELETE /documents/:id/schedule?action=` and
`GET /documents/:id/schedules`. They call the same `setScheduleStatements`,
`clearSchedule` and `listSchedules` as the admin routes, so there is one implementation.
`tools.test.ts` forces every v1 route to be a tool or a named exclusion, so the three
routes and the three tools arrive together. Rejected: pointing a tool at the admin's
`/story/:id/schedule`, which would break the rule that makes a tool unable to reach further
than the API does, and put a promise to scripts on a surface documented as internal.

The **read** is its own tool rather than a field on `get_document`: `get_document` is the
document's content in the nested shape (and is cached by clients as such), a schedule is
workflow state about it, and one tool per question is the existing design
(`list_versions` is the precedent).

### 5. `at` is an ISO-8601 string with an offset, or epoch milliseconds

The v1 route accepts epoch milliseconds exactly as the admin route does, or an ISO-8601
timestamp that carries its own offset (`2026-12-08T09:00:00+11:00`, `...Z`), converted
to the same epoch. **A string with no offset is a 400**, not read as UTC, because a model that
writes a local time without a zone and gets it published hours off is the failure to
prevent. A date that does not exist (`2030-02-31`) is refused rather than rolled to March.
The tool description states the offset requirement, that the time is the first sweep at or
after it (up to a minute late, never early), and that **a publish takes the draft as it
stands when the schedule fires**.

### 6. Permissions are the server's

Writes need `PUBLISH` (the menu items are disabled with the role's reason otherwise;
the tools are offered to `publish` and `admin` tokens only). The read is `READ`, like
`GET /schedules`. `schedule_document` and `cancel_schedule` are not `narrowed`: the route
refuses an under-scoped call itself.

**A schedule does not outlive the credential that set it.** The row stores its actor (a
user id, or `token:<name>`), and the sweep re-resolves it when the schedule falls due:
a token that is revoked or expired, a user who no longer exists, or one whose effective
role on the story's scope is below `publisher`, fails the schedule instead of running it.
It is a non-retrying failure (`attempts` goes straight to the cap), so it is red on the
first sweep. This keeps "revocation is immediate" true of work already queued, and it
matters most for tokens, which this spec makes the advertised way for agents to schedule.
A token is matched by name (the activity trail's own key), so a live token that shares the
name of a revoked one keeps its schedules alive; names are not unique, and token names for
agents should be.

## Wire & schema changes

### New routes

| Method | Path | Access | Request | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/documents/:id/schedules` | `content:read` | | `{ schedules: Schedule[] }` |
| `POST` | `/api/v1/documents/:id/schedule` | `publish` | `{ action: 'publish' \| 'unpublish', at: number \| string }` | `Schedule`, `201` |
| `DELETE` | `/api/v1/documents/:id/schedule?action=` | `publish` | | `{ deleted: number }` |

`400` for a bad action, a time with no offset, an impossible date, a past time or one over
ten years ahead; `404` for an unknown or out-of-scope document on the first two.

## Acceptance criteria

```
GIVEN a publisher with a document open in the editor
WHEN they choose Schedule publish… from the Publish menu, pick a time and confirm
THEN the dialog closes and a line "Publishes <day> <time>" with a Cancel button shows under the bar
AND the Publish menu item now reads "Reschedule publish…"
```

```
GIVEN the picker is open
WHEN the server refuses the time (past, or over ten years ahead)
THEN its message shows under the date field and the dialog stays open with the time kept
```

```
GIVEN a schedule has failed three times
THEN the editor shows a red line naming the failure and the server's error, with Dismiss
```

```
GIVEN a viewer or editor role
THEN the schedule items are disabled with the reason, and Cancel is disabled
```

```
GIVEN a token with the publish scope
WHEN an MCP client calls schedule_document with at "2026-12-08T09:00:00+11:00"
THEN one pending row exists at that instant, attributed to token:<name>
AND list_schedules shows it and cancel_schedule removes only the named action
```

## Implementation plan

1. `validate.ts` `ScheduleApiBody`; the three routes in `routes/api/documents.ts`.
2. Three rows in `mcp/tools.ts`.
3. `admin/ui/screens`: `schedule-model.ts`, `useDocumentSchedules.ts`, `ScheduleDialog.tsx`,
   and the menu items, the lines and the dialog in `EditorShell.tsx`.
4. Tests, docs, and the release bump (1.9.1, no migration).

## Edge cases

- **A manual publish while a schedule is pending** → the schedule survives
  (`scheduled-publishing.md` decision 5) and the line stays.
- **A schedule fires while the editor is open** → the sweep deletes the row and emits no
  event the scheduler's own tab acts on (an unpublish emits none at all, and a publish's
  is ignored by the tab of the person who set it). So the editor re-reads the list on its
  own: at the schedule's time plus 5 seconds, again at 30 seconds, again just past the
  90-second sweep window, and whenever the tab regains focus or visibility. When a row
  that was pending is gone, the document's own state is re-read too, so the state chip
  and the line change together.
- **Overdue is judged only from a fresh read** → "has not run, nothing is running the
  schedule sweep" is shown only when a read taken after the 90-second window still lists
  the row as pending with no attempt made. A list read before the time passed is never
  called overdue, however long ago that was by the clock.
- **Switching documents with a read in flight** → the newest request wins, so a slow
  answer for the document just left cannot replace the current one's rows.
- **The credential that set the schedule is revoked, expires, or loses publish before it
  fires** → the sweep does not run it. The row is marked `failed` on the first sweep
  with the reason ("The token 'agent' that set this schedule has been revoked or has
  expired", "The user who set this schedule no longer exists", "…no longer holds the
  publish role on this site"), without the usual retries. The editor line and the
  Schedules screen show it red, and `list_schedules` reports it in `lastError`.
- **Reschedule** → the same action replaces its row; the other action is untouched, so a
  campaign window is two lines.
- **A version being previewed** → scheduling is still allowed: it publishes the draft at
  fire time, not the version on screen.
- **A failed read of the schedules** → the last answer stands and no error is shown; the
  list is a receipt, and the write paths report their own failures.

## Testing requirements

**Unit (`test/unit/`):**
- `admin/schedule-model.test.ts`: local-input round trip, default time, reschedule start
  time, the zone-qualified line, each outcome's wording.
- `mcp/tools.test.ts` and `mcp/scopes.test.ts`: the three rows, their scopes and routes,
  and the offer list per scope.

**Workers (`test/workers/`, real workerd):**
- `schedules.test.ts`: the v1 routes (offset and epoch agree, no offset and impossible
  dates each with their own message, past, unknown document, per-action cancel), and the
  sweep's actor re-check (revoked token, expired token, deleted user, user without publish).
- `mcp.test.ts`: the tools end to end, attribution, and the refusals.
- `api-partition.test.ts` and `scope-partition.test.ts`: the routes are on the v1 surface
  and fenced by scope.

**Render (`test/unit/admin/render/`):**
- `schedule-editor.test.tsx`: the menu items and their role gating, the pending line and its
  Cancel, and the picker's refusal path. `dialogs.test.tsx` classifies `ScheduleDialog`.
- `use-document-schedules.test.tsx` (fake timers): a fired schedule clears the line and
  re-reads the document, overdue only after a fresh read, a refocus re-reads, and an
  out-of-order answer cannot replace the current document's rows.

## Dependencies

- Spec 19 (the routes, `checkScheduleTime`, the sweep), spec 15 (the content API) and spec 24 (MCP).

## Out of scope

- **A site-wide schedule tool.** The Schedules screen is the site-wide view, and an agent
  works per document.
- **Bulk scheduling.** `bulk-writes.md` has its own surface.
- **Scheduling from the command palette.** The menu items are data
  (`Menu`'s `MenuItem`), so adding them is a later, local change.
