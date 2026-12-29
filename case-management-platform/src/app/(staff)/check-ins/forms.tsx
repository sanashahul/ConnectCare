"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { buttonClass, ErrorText, inputClass, labelClass, smallButtonClass } from "@/components/ui";
import { MAX_ACTIONS } from "@/lib/check-in-limits";
import { setCheckInActionDone, type CheckInState } from "./actions";

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** An existing note being edited: its saved values. */
export type NoteInitial = {
  checkInDate: string;
  topic: string | null;
  notes: string;
  memberId: string | null;
  actions: { id: string; text: string; dueDate: string | null; done: boolean }[];
};

type Row = { key: number; id?: string; text?: string; dueDate?: string | null; done?: boolean };

/**
 * Supervisor's form: date, topic, what was discussed, and any number of next action items.
 * With firstName it's a check-in with that case manager (their Team page). Without, it's
 * the Notes tab: `members` lists the care coordinators the note can be with, or none.
 * With `initial` it edits a saved note instead of writing a new one.
 */
export function CheckInForm({ action, firstName, members, defaultMemberId = "", initial, onSaved, onCancel }: {
  action: (s: CheckInState, f: FormData) => Promise<CheckInState>;
  firstName?: string;
  members?: { id: string; name: string }[];
  defaultMemberId?: string;
  initial?: NoteInitial;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const editing = !!initial;
  const uid = useId();
  const isNote = !firstName;
  const startMember = initial ? (initial.memberId ?? "") : defaultMemberId;
  const [memberId, setMemberId] = useState(startMember);
  const withFirst = members?.find((m) => m.id === memberId)?.name.split(" ")[0];
  const sharedWith = firstName ?? withFirst;
  const [state, formAction, pending] = useActionState(action, undefined);
  const nextId = useRef(1);
  const freshRows = (): Row[] =>
    initial?.actions.length ? initial.actions.map((a) => ({ key: nextId.current++, ...a })) : [{ key: nextId.current++ }];
  const [rows, setRows] = useState<Row[]>(freshRows);
  const formRef = useRef<HTMLFormElement>(null);

  // After a save: a new note starts fresh; an edit closes.
  useEffect(() => {
    if (!state?.ok) return;
    if (editing) {
      onSaved?.();
      return;
    }
    formRef.current?.reset();
    setRows([{ key: nextId.current++ }]);
    setMemberId(defaultMemberId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.savedAt, state?.ok]);

  const noun = isNote ? "note" : "check-in";
  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <div className="max-w-xs">
        <label htmlFor={`${uid}-date`} className={labelClass}>{isNote ? "Date" : "Date of check-in"}</label>
        <input id={`${uid}-date`} name="checkInDate" type="date" required defaultValue={initial?.checkInDate ?? todayLocal()} className={inputClass} />
      </div>
      {members && (
        <div className="max-w-md">
          <label htmlFor={`${uid}-member`} className={labelClass}>Care coordinator</label>
          <select id={`${uid}-member`} name="memberId" value={memberId} onChange={(e) => setMemberId(e.target.value)} className={inputClass}>
            <option value="">None: only supervisors see this note</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <p className="mt-1 text-xs text-stone-600">
            {withFirst
              ? `A check-in with ${withFirst}: ${withFirst} will see this note and its action items on their Home.`
              : "Pick a care coordinator if this is about a check-in with them. They'll see it on their Home."}
          </p>
        </div>
      )}
      <div>
        <label htmlFor={`${uid}-topic`} className={labelClass}>Topic (optional)</label>
        <input
          id={`${uid}-topic`}
          name="topic"
          maxLength={200}
          defaultValue={initial?.topic ?? ""}
          placeholder={isNote ? "For example: team meeting" : "For example: weekly check-in"}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={`${uid}-notes`} className={labelClass}>{isNote ? "Notes" : "What you talked about"}</label>
        <textarea id={`${uid}-notes`} name="notes" rows={editing ? 6 : 4} required maxLength={10_000} defaultValue={initial?.notes ?? ""} className={inputClass} />
      </div>
      <fieldset>
        <legend className={labelClass}>Next action items</legend>
        <p className="mb-2 text-xs text-stone-600">
          {sharedWith ? `${sharedWith} sees these on their Home and can check them off.` : "Any supervisor can check these off."} Leave a row blank to skip it
          {editing ? " (clearing a saved item's text removes it)" : ""}.
        </p>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={r.key} className="flex flex-wrap items-center gap-2">
              {/* Each row sends all three fields, so they stay lined up. Empty id = a new item. */}
              <input type="hidden" name="actionId" value={r.id ?? ""} />
              <input
                name="actionText"
                aria-label={`Action item ${i + 1}`}
                defaultValue={r.text ?? ""}
                placeholder={isNote ? "For example: update the resource list" : "For example: call the shelter about Alex's bed"}
                maxLength={500}
                className={`${inputClass} min-w-0 flex-1 ${r.done ? "text-stone-500 line-through" : ""}`}
              />
              <label className="flex items-center gap-1 text-xs text-stone-600">
                Due
                <input name="actionDue" type="date" defaultValue={r.dueDate ?? ""} aria-label={`Due date for action item ${i + 1}`} className={`${inputClass} w-40`} />
              </label>
              {r.done && <span className="text-xs text-emerald-700">Done</span>}
              {rows.length > 1 && (
                <button type="button" className={smallButtonClass} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove action item ${i + 1}`}>
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        {rows.length < MAX_ACTIONS && (
          <button type="button" className={`${smallButtonClass} mt-2`} onClick={() => setRows((rs) => [...rs, { key: nextId.current++ }])}>
            + Add another action item
          </button>
        )}
      </fieldset>
      {state?.error && <ErrorText>{state.error}</ErrorText>}
      {state?.ok && !editing && <p className="text-sm text-emerald-700" role="status">{isNote ? "Note saved." : "Check-in saved."}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass} disabled={pending}>{pending ? "Saving…" : editing ? "Save changes" : `Save ${noun}`}</button>
        {onCancel && (
          <button type="button" className={smallButtonClass} onClick={onCancel} disabled={pending}>Cancel</button>
        )}
      </div>
    </form>
  );
}

/** "Edit" for the author of a saved check-in or note: swaps the note for a pre-filled form. */
export function EditNote({ action, initial, members, firstName, children }: {
  action: (s: CheckInState, f: FormData) => Promise<CheckInState>;
  initial: NoteInitial;
  members?: { id: string; name: string }[];
  firstName?: string;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  if (editing) {
    return (
      <div className="mt-2 rounded-md border border-stone-200 bg-stone-50 p-3">
        <CheckInForm
          action={action}
          initial={initial}
          members={members}
          firstName={firstName}
          onSaved={() => { setEditing(false); setSaved(true); }}
          onCancel={() => setEditing(false)}
        />
      </div>
    );
  }
  return (
    <>
      {children}
      <div className="mt-2 flex items-center gap-3 text-xs">
        <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => { setSaved(false); setEditing(true); }}>
          Edit
        </button>
        {saved && <span className="text-emerald-700" role="status">Changes saved.</span>}
      </div>
    </>
  );
}

/** A checkbox that ticks an action item off (or back on) right away. */
export function ActionCheckbox({ id, done, label }: { id: string; done: boolean; label: string }) {
  const [checked, setChecked] = useState(done);
  const [pending, start] = useTransition();
  useEffect(() => setChecked(done), [done]);
  return (
    <input
      type="checkbox"
      className="mt-0.5 h-4 w-4 shrink-0"
      checked={checked}
      disabled={pending}
      aria-label={label}
      onChange={(e) => {
        const next = e.target.checked;
        setChecked(next);
        start(async () => {
          const res = await setCheckInActionDone(id, next);
          if (!res.ok) setChecked(!next);
        });
      }}
    />
  );
}
