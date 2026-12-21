"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { buttonClass, ErrorText, inputClass, labelClass, secondaryButtonClass } from "@/components/ui";
import { CONTACT_TYPES } from "@/lib/options";
import {
  answeredCount,
  buildBoxText,
  buildCaseNote,
  fieldApplies,
  GROUP_LABELS,
  joinMulti,
  SCRIPT_STEPS,
  splitMulti,
  type ScriptAnswers,
  type ScriptField,
  withoutBoxOnly,
} from "@/lib/intake-script";
import type { ScriptActionState } from "./actions";

function todayLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

const REVIEW = SCRIPT_STEPS.length;

export function IntakeScript({ defaults, copyOnly, action, markCopied, boxFolderUrl }: {
  defaults: ScriptAnswers;
  copyOnly: boolean;
  action: (state: ScriptActionState, form: FormData) => Promise<ScriptActionState>;
  /** Box mode: records that the note was copied into Box (no answers are sent). */
  markCopied: () => Promise<void>;
  boxFolderUrl: string | null;
}) {
  const [answers, setAnswers] = useState<ScriptAnswers>(defaults);
  const [step, setStep] = useState(0);
  const [extra, setExtra] = useState("");
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [boxCopied, setBoxCopied] = useState(false);
  const [boxConfirmed, setBoxConfirmed] = useState(false);
  const [state, formAction, pending] = useActionState(action, undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Warn before leaving with answers that haven't been saved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => headingRef.current?.focus(), [step]);

  const set = (key: keyof ScriptAnswers, value: string) => {
    setAnswers((a) => ({ ...a, [key]: value }));
    setDirty(true);
  };
  const go = (n: number) => setStep(Math.max(0, Math.min(REVIEW, n)));
  // In Box mode the whole note goes into Box, so it can include the Box-only answers.
  const note = buildCaseNote(answers, extra, { includeBoxOnly: copyOnly });
  const boxText = copyOnly ? "" : buildBoxText(answers);
  const current = SCRIPT_STEPS[step];

  return (
    <div className="grid gap-5 md:grid-cols-[13rem_1fr]">
      <nav aria-label="Intake script steps" className="no-print">
        <ol className="space-y-1 text-sm">
          {[...SCRIPT_STEPS.map((s) => s.title), "Review & save"].map((title, i) => {
            const s = SCRIPT_STEPS[i];
            const n = s ? answeredCount(s, answers) : 0;
            const groupStart = s && (i === 0 || SCRIPT_STEPS[i - 1].group !== s.group);
            return (
              <li key={title}>
                {groupStart && (
                  <p className={`mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-stone-500 ${i === 0 ? "" : "mt-3"}`}>
                    {GROUP_LABELS[s.group]}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-current={i === step ? "step" : undefined}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${i === step ? "bg-brand-50 font-semibold text-brand-800" : "text-stone-700 hover:bg-stone-50"}`}
                >
                  <span
                    aria-hidden
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${s && n > 0 ? "bg-emerald-600 text-white" : "bg-white text-stone-600 ring-1 ring-stone-300"}`}
                  >
                    {s && n > 0 ? "✓" : i + 1}
                  </span>
                  {title}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section className="rounded-lg border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-stone-100" aria-hidden>
          <div className="h-full bg-brand-600 transition-all" style={{ width: `${(step / REVIEW) * 100}%` }} />
        </div>
        <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
          {current ? `Question ${step + 1} of ${SCRIPT_STEPS.length}` : "Review"}
        </p>
        <h2 ref={headingRef} tabIndex={-1} className="mt-1 text-lg font-semibold text-stone-900 focus:outline-none">
          {current ? current.title : copyOnly ? "Review & copy" : "Review & save as first case note"}
        </h2>

        {current ? (
          <div
            className="mt-3 space-y-4"
            onKeyDown={(e) => {
              // Enter in a one-line box moves on, like a paper form read top to bottom.
              if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "checkbox") {
                e.preventDefault();
                go(step + 1);
              }
            }}
          >
            <blockquote className="rounded-md border-l-4 border-brand-600 bg-brand-50 px-4 py-3 text-stone-900">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-brand-800">Say</span>
              “{current.say}”
            </blockquote>
            {current.tip && <p className="text-sm text-stone-600">{current.tip}</p>}
            {current.fields.filter((f) => fieldApplies(f, answers)).map((f) => (
              <Field key={f.key} field={f} value={answers[f.key]} onChange={(v) => set(f.key, v)} />
            ))}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button type="button" className={secondaryButtonClass} onClick={() => go(step - 1)} disabled={step === 0}>
                ← Back
              </button>
              <button type="button" className={buttonClass} onClick={() => go(step + 1)}>
                {step === REVIEW - 1 ? "Review" : "Next"} →
              </button>
              {answeredCount(current, answers) === 0 && (
                <span className="text-xs text-stone-500">Nothing entered: this question will be left out of the note.</span>
              )}
            </div>
          </div>
        ) : (
          <form action={formAction} className="mt-3 space-y-4" onSubmit={() => setDirty(false)}>
            {/* Box-only answers (member ID) are never sent to the server. */}
            <input type="hidden" name="answers" value={JSON.stringify(withoutBoxOnly(answers))} />
            <div>
              <p className={labelClass}>Case note</p>
              <p className="mb-1 text-xs text-stone-600">
                Built only from the answers above. Questions left blank aren&apos;t included. To change an answer, click its step.
              </p>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-stone-200 bg-stone-50 p-3 font-sans text-sm text-stone-900">
                {note}
              </pre>
            </div>
            {boxText && (
              <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
                <p className="font-semibold">For the client&apos;s Box folder (not saved in ConnectCare)</p>
                <pre className="mt-1 whitespace-pre-wrap font-sans">{boxText}</pre>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={async () => {
                      await navigator.clipboard.writeText(boxText);
                      setBoxCopied(true);
                    }}
                  >
                    Copy for Box
                  </button>
                  {boxFolderUrl ? (
                    <a href={boxFolderUrl} target="_blank" rel="noopener noreferrer" className="underline">Open their Box folder</a>
                  ) : (
                    <span className="text-xs">No Box folder linked yet: add it on the client page.</span>
                  )}
                  {boxCopied && <span className="text-emerald-700" role="status">Copied.</span>}
                </div>
                <p className="mt-2 text-xs">
                  Health information stays out of ConnectCare. This disappears when you leave the page, so paste it into their Box
                  folder before saving.
                </p>
                <label className="mt-2 flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={boxConfirmed} onChange={(e) => setBoxConfirmed(e.target.checked)} />
                  I put this in the client&apos;s Box folder
                </label>
              </div>
            )}
            <div>
              <label htmlFor="extra" className={labelClass}>Anything else from this conversation (optional)</label>
              <textarea
                id="extra"
                name="extra"
                rows={3}
                maxLength={5000}
                className={inputClass}
                value={extra}
                onChange={(e) => {
                  setExtra(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            {copyOnly ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  onClick={async () => {
                    await navigator.clipboard.writeText(note);
                    setCopied(true);
                  }}
                >
                  Copy note for Box
                </button>
                {copied && <span className="text-sm text-emerald-700" role="status">Copied. Paste it into the client&apos;s Box folder.</span>}
                {boxFolderUrl && <a href={boxFolderUrl} target="_blank" rel="noopener noreferrer" className="text-sm underline">Open their Box folder</a>}
                <button
                  type="button"
                  className={secondaryButtonClass}
                  disabled={!copied}
                  onClick={async () => {
                    setDirty(false);
                    await markCopied();
                  }}
                >
                  It&apos;s in Box: mark intake script done
                </button>
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="contactDate" className={labelClass}>Date of this conversation</label>
                    <input id="contactDate" name="contactDate" type="date" required defaultValue={todayLocal()} className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="contactType" className={labelClass}>How</label>
                    <select id="contactType" name="contactType" required defaultValue="" className={inputClass}>
                      <option value="" disabled>Choose…</option>
                      {CONTACT_TYPES.map((c) => (
                        <option key={c.key} value={c.key}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="where" className={labelClass}>Where you saw them (optional)</label>
                    <input id="where" name="where" maxLength={300} className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor="followUpDate" className={labelClass}>Follow-up date (optional)</label>
                    <input id="followUpDate" name="followUpDate" type="date" className={inputClass} />
                  </div>
                </div>
                <p className="text-xs text-stone-600">
                  Saving updates the client&apos;s profile with these answers (a blank answer never erases what&apos;s there) and adds
                  this note to the contact log as <strong>Met with guest</strong>.
                </p>
                {answers.consent !== "Yes, agrees" && (
                  <p className="text-sm text-amber-900">
                    To save, go to <button type="button" className="underline" onClick={() => go(SCRIPT_STEPS.findIndex((x) => x.key === "consent"))}>Consent</button>{" "}
                    and record that the client agrees.
                  </p>
                )}
                {boxText && !boxConfirmed && (
                  <p className="text-sm text-amber-900">To save, copy the health information above into Box and check the box.</p>
                )}
                {state?.error && <ErrorText>{state.error}</ErrorText>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => go(step - 1)}>← Back</button>
                  <button className={buttonClass} disabled={pending || answers.consent !== "Yes, agrees" || (!!boxText && !boxConfirmed)}>
                    {pending ? "Saving…" : "Save answers & create case note"}
                  </button>
                </div>
              </>
            )}
          </form>
        )}
      </section>
    </div>
  );
}

function Field({ field, value, onChange }: { field: ScriptField; value: string; onChange: (v: string) => void }) {
  const id = `q-${field.key}`;
  const boxNote = field.boxOnly && (
    <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-900">Box only: not saved in ConnectCare</span>
  );
  if (field.type === "multi") {
    const picked = new Set(splitMulti(value));
    return (
      <fieldset>
        <legend className={labelClass}>{field.label}{boxNote}</legend>
        <div className="mt-1 grid gap-1 sm:grid-cols-2">
          {field.choices!.map((c) => (
            <label key={c} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm text-stone-800 hover:bg-stone-50">
              <input
                type="checkbox"
                checked={picked.has(c)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(c);
                  else next.delete(c);
                  onChange(joinMulti(field.choices!.filter((x) => next.has(x))));
                }}
              />
              {c}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  if (field.type === "choice") {
    return (
      <fieldset>
        <legend className={labelClass}>{field.label}{boxNote}</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {field.choices!.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={value === c}
              onClick={() => onChange(value === c ? "" : c)}
              className={`rounded-full border px-3 py-1 text-sm ${value === c ? "border-brand-600 bg-brand-600 text-white" : "border-stone-300 bg-white text-stone-800 hover:bg-stone-50"}`}
            >
              {c}
            </button>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{field.label}{boxNote}</label>
      {field.type === "textarea" ? (
        <textarea id={id} rows={2} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          id={id}
          type={field.type}
          max={field.type === "date" ? todayLocal() : undefined}
          className={inputClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
