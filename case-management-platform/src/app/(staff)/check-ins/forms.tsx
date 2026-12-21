"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { buttonClass, ErrorText, inputClass, labelClass, smallButtonClass } from "@/components/ui";
import { MAX_ACTIONS } from "@/lib/check-in-limits";
import { setCheckInActionDone, type CheckInState } from "./actions";

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * Supervisor's form: date, what was discussed, and any number of next action items.
 * With firstName it's a check-in with that case manager (their Team page). Without, it's
 * the Notes tab: `members` lists the care coordinators the note can be with, or none.
 */
export function CheckInForm({ action, firstName, members, defaultMemberId = "" }: {
  action: (s: CheckInState, f: FormData) => Promise<CheckInState>;
  firstName?: string;
  members?: { id: string; name: string }[];
  defaultMemberId?: string;
}) {
  const isNote = !firstName;
  const [memberId, setMemberId] = useState(defaultMemberId);
  const withFirst = members?.find((m) => m.id === memberId)?.name.split(" ")[0];
  const sharedWith = firstName ?? withFirst;
  const [state, formAction, pending] = useActionState(action, undefined);
  const [rows, setRows] = useState([0]);
  const nextId = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);

  // After a save, start a fresh check-in.
  useEffect(() => {
    if (state?.ok) {
      formRef.current?.reset();
      setRows([nextId.current++]);
      setMemberId(defaultMemberId);
    }
  }, [state?.savedAt, state?.ok, defaultMemberId]);

  return (
    <form ref={formRef} action={formAction} className="space-y-3">
      <div className="max-w-xs">
        <label htmlFor="checkInDate" className={labelClass}>{isNote ? "Date" : "Date of check-in"}</label>
        <input id="checkInDate" name="checkInDate" type="date" required defaultValue={todayLocal()} className={inputClass} />
      </div>
      {members && (
        <div className="max-w-md">
          <label htmlFor="memberId" className={labelClass}>Care coordinator</label>
          <select id="memberId" name="memberId" value={memberId} onChange={(e) => setMemberId(e.target.value)} className={inputClass}>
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
      {isNote && (
        <div>
          <label htmlFor="topic" className={labelClass}>Topic (optional)</label>
          <input id="topic" name="topic" maxLength={200} placeholder="For example: team meeting" className={inputClass} />
        </div>
      )}
      <div>
        <label htmlFor="notes" className={labelClass}>{isNote ? "Notes" : "What you talked about"}</label>
        <textarea id="notes" name="notes" rows={4} required maxLength={10_000} className={inputClass} />
      </div>
      <fieldset>
        <legend className={labelClass}>Next action items</legend>
        <p className="mb-2 text-xs text-stone-600">
          {sharedWith ? `${sharedWith} sees these on their Home and can check them off.` : "Any supervisor can check these off."} Leave a row blank to skip it.
        </p>
        <div className="space-y-2">
          {rows.map((id, i) => (
            <div key={id} className="flex flex-wrap items-center gap-2">
              <input
                name="actionText"
                aria-label={`Action item ${i + 1}`}
                placeholder={isNote ? "For example: update the resource list" : "For example: call the shelter about Alex's bed"}
                maxLength={500}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <label className="flex items-center gap-1 text-xs text-stone-600">
                Due
                <input name="actionDue" type="date" aria-label={`Due date for action item ${i + 1}`} className={`${inputClass} w-40`} />
              </label>
              {rows.length > 1 && (
                <button type="button" className={smallButtonClass} onClick={() => setRows((r) => r.filter((x) => x !== id))} aria-label={`Remove action item ${i + 1}`}>
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        {rows.length < MAX_ACTIONS && (
          <button type="button" className={`${smallButtonClass} mt-2`} onClick={() => setRows((r) => [...r, nextId.current++])}>
            + Add another action item
          </button>
        )}
      </fieldset>
      {state?.error && <ErrorText>{state.error}</ErrorText>}
      {state?.ok && <p className="text-sm text-emerald-700" role="status">{isNote ? "Note saved." : "Check-in saved."}</p>}
      <button className={buttonClass} disabled={pending}>{pending ? "Saving…" : isNote ? "Save note" : "Save check-in"}</button>
    </form>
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
