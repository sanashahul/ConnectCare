import { formatDate } from "@/components/ui";
import { actionChanges, buildHistory, formatDateTime, wordDiff, type NoteSnapshot } from "@/lib/note-history";
import { snapshotOf, type CheckIn } from "@/lib/check-ins";

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <p className="whitespace-pre-wrap rounded border border-stone-200 bg-white p-2 text-sm text-stone-800">
      {wordDiff(before, after).map((p, i) =>
        p.type === "same" ? (
          <span key={i}>{p.text}</span>
        ) : p.type === "add" ? (
          <ins key={i} className="bg-emerald-100 text-emerald-900 no-underline" title="Added">{p.text}</ins>
        ) : (
          <del key={i} className="bg-red-100 text-red-900" title="Removed">{p.text}</del>
        ),
      )}
    </p>
  );
}

const actionLabel = (a: { text: string; dueDate: string | null }) => `${a.text}${a.dueDate ? ` (due ${formatDate(a.dueDate)})` : ""}`;
const who = (s: NoteSnapshot) => s.memberName ?? "Supervisors only";

/** The original note and every edit since, with what each edit changed. Supervisors only. */
export function NoteHistory({ c }: { c: CheckIn }) {
  const entries = buildHistory(c.versions, snapshotOf(c), c.createdAt, c.authorName);
  if (entries.length === 0) return null;
  const edits = entries.length - 1;
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer font-medium text-stone-600">
        Edit history ({edits} edit{edits === 1 ? "" : "s"})
      </summary>
      <ol className="mt-2 space-y-3 border-l-2 border-stone-200 pl-3">
        {entries.map((e, i) =>
          e.kind === "original" ? (
            <li key={i}>
              <p className="font-semibold text-stone-800">Original · written {formatDateTime(e.at)} by {e.by}</p>
              <p className="mt-1 text-stone-600">
                {formatDate(e.snapshot.checkInDate)}
                {e.snapshot.topic ? `: ${e.snapshot.topic}` : ""} · {who(e.snapshot)}
              </p>
              <p className="mt-1 whitespace-pre-wrap rounded border border-stone-200 bg-white p-2 text-sm text-stone-800">{e.snapshot.notes}</p>
              {e.snapshot.actions.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-stone-700">{e.snapshot.actions.map((a, k) => (
                  <li key={k}>
                    {actionLabel(a)}
                    {(a.subItems ?? []).length > 0 && (
                      <ul className="list-[circle] pl-5">{(a.subItems ?? []).map((x, j) => <li key={j}>{actionLabel(x)}</li>)}</ul>
                    )}
                  </li>
                ))}</ul>
              )}
            </li>
          ) : (
            <li key={i}>
              <p className="font-semibold text-stone-800">Edited {formatDateTime(e.at)} by {e.by}</p>
              <p className="text-stone-600">Changed: {e.changed.join(", ")}</p>
              <dl className="mt-1 space-y-1 text-stone-700">
                {e.changed.includes("Date") && (
                  <div><dt className="inline font-medium">Date: </dt><dd className="inline"><del className="text-red-800">{formatDate(e.before.checkInDate)}</del> → <ins className="text-emerald-800 no-underline">{formatDate(e.after.checkInDate)}</ins></dd></div>
                )}
                {e.changed.includes("Care coordinator") && (
                  <div><dt className="inline font-medium">Care coordinator: </dt><dd className="inline"><del className="text-red-800">{who(e.before)}</del> → <ins className="text-emerald-800 no-underline">{who(e.after)}</ins></dd></div>
                )}
                {e.changed.includes("Topic") && (
                  <div><dt className="inline font-medium">Topic: </dt><dd className="inline"><del className="text-red-800">{e.before.topic || "none"}</del> → <ins className="text-emerald-800 no-underline">{e.after.topic || "none"}</ins></dd></div>
                )}
                {e.changed.includes("Notes") && (
                  <div><dt className="font-medium">Notes:</dt><dd><Diff before={e.before.notes} after={e.after.notes} /></dd></div>
                )}
                {e.changed.includes("Action items") && (() => {
                  const { removed, added } = actionChanges(e.before, e.after);
                  return (
                    <div>
                      <dt className="font-medium">Action items:</dt>
                      <dd>
                        <ul className="pl-1">
                          {removed.map((a, k) => <li key={`r${k}`}><span className="text-red-800">− </span><del className="text-red-800">{actionLabel(a)}</del></li>)}
                          {added.map((a, k) => <li key={`a${k}`}><span className="text-emerald-800">+ </span><ins className="text-emerald-800 no-underline">{actionLabel(a)}</ins></li>)}
                          {removed.length === 0 && added.length === 0 && <li>Reordered</li>}
                        </ul>
                      </dd>
                    </div>
                  );
                })()}
              </dl>
            </li>
          ),
        )}
      </ol>
    </details>
  );
}
