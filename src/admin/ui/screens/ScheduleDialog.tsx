import { useMemo, useState } from "react";
import type { Schedule, ScheduleAction } from "../../../core/story";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Field, Input } from "../Field";
import css from "./ScheduleDialog.module.css";
import { dialogCopy, initialTime, parseLocalInput, previewLine } from "./schedule-model";

/**
 * The picker behind "Schedule publish…" and "Schedule unpublish…" on the editor's
 * Publish menu.
 *
 * A native `datetime-local` input, which gives a calendar and a clock for free and is
 * keyboard- and screen-reader-operable by construction; the thing it lacks is a time
 * zone, so the resolved instant is written out beneath it (`previewLine`) in a live
 * region. **A refusal from the server is shown inside the dialog, under the control**
 * (`error` on the `Field`, in a `role="alert"` so it is announced), and the
 * dialog stays open with the typed time intact. The past and ten-year rules are the
 * server's (`checkScheduleTime`) and are not restated here, so the two cannot disagree.
 */
export function ScheduleDialog({
  action,
  rows,
  onSchedule,
  onClose,
}: {
  action: ScheduleAction;
  rows: readonly Schedule[];
  /** Throws the server's message on a refusal. */
  onSchedule: (action: ScheduleAction, at: number) => Promise<void>;
  onClose: () => void;
}) {
  // Read once, on open: the dialog is mounted per use, and a clock that ticked under a
  // typed value would move the default out from beneath the person editing it.
  const opened = useMemo(() => Date.now(), []);
  const [value, setValue] = useState(() => initialTime(rows, action, opened));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const at = parseLocalInput(value);
  const copy = dialogCopy(
    action,
    rows.some((row) => row.action === action),
  );
  const preview = previewLine(action, at, Date.now());

  const submit = async () => {
    if (at === null) return;
    setPending(true);
    setError(null);
    try {
      await onSchedule(action, at);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      title={copy.title}
      description={copy.description}
      onClose={onClose}
      actions={
        <>
          <Button size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={pending || at === null}
            reason={pending ? "Scheduling…" : "Pick a date and time"}
            onClick={() => void submit()}
          >
            {copy.confirm}
          </Button>
        </>
      }
    >
      <Field
        label="Date and time"
        help="In your timezone."
        {...(error !== null ? { error: <span role="alert">{error}</span> } : {})}
      >
        {(id) => (
          <Input
            id={id}
            type="datetime-local"
            value={value}
            required
            aria-invalid={error !== null}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
          />
        )}
      </Field>
      {/* A live region, so the zone-qualified time is read out as the value changes. */}
      <p className={css.preview} role="status">
        {preview ?? "Pick a date and time."}
      </p>
    </Dialog>
  );
}
