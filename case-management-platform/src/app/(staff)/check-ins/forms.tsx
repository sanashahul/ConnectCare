"use client";

import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState, useTransition, type TextareaHTMLAttributes } from "react";
import { buttonClass, ErrorText, inputClass, labelClass, smallButtonClass } from "@/components/ui";
import { MAX_ACTIONS, MAX_SUB_ITEMS } from "@/lib/check-in-limits";
import { setCheckInActionDone, type CheckInState } from "./actions";

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * A text box that grows to fit what's typed, so long text wraps and stays readable
 * instead of being cut off or scrolling. singleLine: Enter doesn't add a line break.
 */
function AutoTextarea({ singleLine, className = "", onInput, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { singleLine?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`; // + top and bottom border
  };
  useLayoutEffect(() => {
    fit();
    // Wrapping changes when the window is resized.
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <textarea
      ref={ref}
      {...props}
      onInput={(e) => { fit(); onInput?.(e); }}
      onKeyDown={singleLine ? (e) => { if (e.key === "Enter") e.preventDefault(); } : undefined}
      className={`${className} resize-none overflow-hidden`}
    />
  );
}

/** The sub-item rows right after an action item's row. */
function subRowsOf(rows: Row[], key: number): Row[] {
  const i = rows.findIndex((x) => x.key === key);
  const out: Row[] = [];
  for (let j = i + 1; j < rows.length && rows[j].level === 1; j++) out.push(rows[j]);
  return out;
}

/** Adds an empty sub-item at the end of an action item's sub-items. */
function addSubRow(rows: Row[], parentKey: number, key: number): Row[] {
  const at = rows.findIndex((x) => x.key === parentKey) + 1 + subRowsOf(rows, parentKey).length;
  return [...rows.slice(0, at), { key, level: 1 }, ...rows.slice(at)];
}

/** Removes a row; removing an action item removes its sub-items too. */
function removeRow(rows: Row[], key: number): Row[] {
  const row = rows.find((x) => x.key === key);
  const drop = new Set([key, ...(row?.level === 0 ? subRowsOf(rows, key).map((x) => x.key) : [])]);
  const left = rows.filter((x) => !drop.has(x.key));
  // Keep one empty row (negative keys never clash with the counter's).
  return left.length ? left : [{ key: -key, level: 0 }];
}

/** An existing note being edited: its saved values. */
export type NoteInitial = {
  checkInDate: string;
  topic: string | null;
  notes: string;
  memberId: string | null;
  actions: { id: string; text: string; dueDate: string | null; done: boolean; subItems: { id: string; text: string; dueDate: string | null; done: boolean }[] }[];
};

/** One row of the form: an action item (level 0) or a sub-item of the item above it (level 1). */
type Row = { key: number; level: 0 | 1; id?: string; text?: string; dueDate?: string | null; done?: boolean };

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
    initial?.actions.length
      ? initial.actions.flatMap(({ subItems, ...a }) => [
          { key: nextId.current++, level: 0 as const, ...a },
          ...subItems.map((x) => ({ key: nextId.current++, level: 1 as const, ...x })),
        ])
      : [{ key: nextId.current++, level: 0 }];
  const [rows, setRows] = useState<Row[]>(freshRows);
  const formRef = useRef<HTMLFormElement>(null);

  // After a save: tell the parent (it closes the form); a new note also starts fresh.
  useEffect(() => {
    if (!state?.ok) return;
    onSaved?.();
    if (editing) return;
    formRef.current?.reset();
    setRows([{ key: nextId.current++, level: 0 }]);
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
        <AutoTextarea
          singleLine
          rows={1}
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
        <AutoTextarea id={`${uid}-notes`} name="notes" rows={5} required maxLength={10_000} defaultValue={initial?.notes ?? ""} className={`${inputClass} leading-relaxed`} />
      </div>
      <fieldset>
        <legend className={labelClass}>Next action items</legend>
        <p className="mb-2 text-xs text-stone-600">
          {sharedWith ? `${sharedWith} sees these on their Home and can check them off.` : "Any supervisor can check these off."} Leave a row blank to skip it
          {editing ? " (clearing a saved item's text removes it)" : ""}.
        </p>
        <div className="space-y-2">
          {rows.map((r, i) => {
            // Numbers for labels: "Action item 2", "Sub-item 2.1".
            const top = rows.slice(0, i + 1).filter((x) => x.level === 0).length;
            let parentAt = i;
            while (parentAt > 0 && rows[parentAt].level === 1) parentAt--;
            const subNo = i - parentAt;
            const label = r.level === 0 ? `Action item ${top}` : `Sub-item ${top}.${subNo}`;
            const subCount = r.level === 0 ? subRowsOf(rows, r.key).length : 0;
            // "+ Sub-item" goes after an action item's last sub-item (or the item itself if none).
            const lastOfGroup = i === rows.length - 1 || rows[i + 1].level === 0;
            const parentKey = rows[parentAt].key;
            const groupSubs = subRowsOf(rows, parentKey).length;
            return (
              <div key={r.key} className={r.level === 1 ? "ml-6 border-l-2 border-stone-200 pl-3" : ""}>
                <div className="flex flex-wrap items-start gap-2">
                  {/* Each row sends all four fields, so they stay lined up. Empty id = a new item. */}
                  <input type="hidden" name="actionId" value={r.id ?? ""} />
                  <input type="hidden" name="actionLevel" value={r.level} />
                  {r.level === 1 && <span aria-hidden className="pt-2 text-stone-400">↳</span>}
                  <AutoTextarea
                    singleLine
                    rows={1}
                    name="actionText"
                    aria-label={label}
                    defaultValue={r.text ?? ""}
                    placeholder={
                      r.level === 1
                        ? "Sub-item, for example: find the shelter's intake hours"
                        : isNote ? "For example: update the resource list" : "For example: call the shelter about Alex's bed"
                    }
                    maxLength={500}
                    className={`${inputClass} min-w-[12rem] flex-1 basis-64 ${r.done ? "text-stone-500 line-through" : ""}`}
                  />
                  <label className="flex items-center gap-1 pt-2 text-xs text-stone-600">
                    Due
                    <input name="actionDue" type="date" defaultValue={r.dueDate ?? ""} aria-label={`Due date for ${label.toLowerCase()}`} className={`${inputClass} w-40`} />
                  </label>
                  {r.done && <span className="pt-3 text-xs text-emerald-700">Done</span>}
                  {(rows.length > 1 || r.level === 1) && (
                    <button
                      type="button"
                      className={`${smallButtonClass} mt-1.5`}
                      onClick={() => setRows((rs) => removeRow(rs, r.key))}
                      aria-label={`Remove ${label.toLowerCase()}${subCount ? " and its sub-items" : ""}`}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {lastOfGroup && groupSubs < MAX_SUB_ITEMS && (
                  <button
                    type="button"
                    className={`mt-1 text-xs font-medium text-brand-700 hover:underline ${r.level === 1 ? "ml-5" : "ml-1"}`}
                    onClick={() => setRows((rs) => addSubRow(rs, parentKey, nextId.current++))}
                    aria-label={`Add a sub-item to action item ${top}`}
                  >
                    + Sub-item
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {rows.filter((x) => x.level === 0).length < MAX_ACTIONS && (
          <button type="button" className={`${smallButtonClass} mt-3`} onClick={() => setRows((rs) => [...rs, { key: nextId.current++, level: 0 }])}>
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
      <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
        <p className="mb-3 text-sm font-semibold text-stone-900">Editing</p>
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
  // Edit sits at the top of the note; Delete stays at the bottom, well away from it.
  return (
    <>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          className={smallButtonClass}
          onClick={() => { setSaved(false); setEditing(true); }}
        >
          Edit
        </button>
        {saved && <span className="text-xs text-emerald-700" role="status">Changes saved.</span>}
      </div>
      {children}
    </>
  );
}

/**
 * "Write a note" / "Record a check-in": a button that opens the form, so the page leads
 * with the notes themselves. Closes again after saving.
 */
export function NewNote(props: Omit<Parameters<typeof CheckInForm>[0], "initial" | "onSaved" | "onCancel"> & { label: string; savedText: string }) {
  const { label, savedText, ...formProps } = props;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonClass} onClick={() => { setSaved(false); setOpen(true); }}>+ {label}</button>
        {saved && <span className="text-sm text-emerald-700" role="status">{savedText}</span>}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-stone-200 p-4">
      <p className="mb-3 text-sm font-semibold text-stone-900">{label}</p>
      <CheckInForm {...formProps} onSaved={() => { setOpen(false); setSaved(true); }} onCancel={() => setOpen(false)} />
    </div>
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
