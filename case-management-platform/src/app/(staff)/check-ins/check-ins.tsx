import { EmptyState, formatDate } from "@/components/ui";
import { openActions, type CheckIn, type CheckInAction } from "@/lib/check-ins";
import { deleteCheckIn, updateCheckIn } from "./actions";
import { ActionCheckbox, EditNote } from "./forms";
import { NoteHistory } from "./history";
import { formatDateTime } from "@/lib/note-history";

type Kind = "check-in" | "note";

function ActionLine({ a, today, from, withName, kind = "check-in" }: {
  a: CheckInAction;
  today: string;
  from?: string;
  withName?: string | null;
  kind?: Kind;
}) {
  const overdue = !a.doneAt && a.dueDate && a.dueDate < today;
  return (
    <li className="flex items-start gap-2 text-sm">
      <ActionCheckbox id={a.id} done={!!a.doneAt} label={`Done: ${a.text}`} />
      <span className={a.doneAt ? "text-stone-500 line-through" : "text-stone-900"}>
        {a.text}
        {a.dueDate && (
          <span className={`ml-2 text-xs ${overdue ? "font-semibold text-red-700" : "text-stone-500"}`}>
            {overdue ? "Overdue: " : "Due "}{formatDate(a.dueDate)}
          </span>
        )}
        {from && <span className="ml-2 text-xs text-stone-500">from {formatDate(from)} {kind}{withName ? ` with ${withName}` : ""}</span>}
        {a.doneAt && a.doneBy && <span className="ml-2 text-xs no-underline">done by {a.doneBy}</span>}
      </span>
    </li>
  );
}

/** Open action items from every check-in (or supervisor note), soonest due first. showWith names the coordinator. */
export function OpenActionItems({ checkIns, today, kind = "check-in", showWith = false }: {
  checkIns: CheckIn[];
  today: string;
  kind?: Kind;
  showWith?: boolean;
}) {
  const open = openActions(checkIns);
  if (open.length === 0) return <p className="text-sm text-stone-600">No open action items.</p>;
  return (
    <ul className="space-y-2">
      {open.map((a) => <ActionLine key={a.id} a={a} today={today} from={a.checkInDate} withName={showWith ? a.memberName : null} kind={kind} />)}
    </ul>
  );
}

/** A saved note's text and its action items. */
function NoteBody({ c, today }: { c: CheckIn; today: string }) {
  return (
    <>
      <p className="mt-2 whitespace-pre-wrap text-sm text-stone-800">{c.notes}</p>
      {c.actions.length > 0 && (
        <>
          <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-stone-500">Next action items</h4>
          <ul className="mt-1 space-y-2">{c.actions.map((a) => <ActionLine key={a.id} a={a} today={today} />)}</ul>
        </>
      )}
    </>
  );
}

/** Past check-ins (or supervisor notes), newest first. The author can delete their own. */
export function CheckInHistory({ checkIns, today, viewerId, limit, kind = "check-in", showWith = false, members, firstName }: {
  checkIns: CheckIn[];
  today: string;
  viewerId: string;
  limit?: number;
  kind?: Kind;
  /** On the Notes tab: say which coordinator each note is with, or that it's supervisors only. */
  showWith?: boolean;
  /** Notes tab: coordinators the author can move a note to when editing. */
  members?: { id: string; name: string }[];
  /** Team page: the coordinator's first name, for the edit form's wording. */
  firstName?: string;
}) {
  const plural = kind === "note" ? "notes" : "check-ins";
  if (checkIns.length === 0) return <EmptyState>No {plural} recorded yet.</EmptyState>;
  const shown = limit ? checkIns.slice(0, limit) : checkIns;
  return (
    <ol className="divide-y divide-stone-200">
      {shown.map((c, i) => (
        <li key={c.id} className="py-3 first:pt-0">
          <details open={i === 0}>
            <summary className="cursor-pointer text-sm">
              <span className="font-semibold text-stone-900">{formatDate(c.checkInDate)}</span>
              {c.topic && <span className="font-semibold text-stone-900">: {c.topic}</span>}
              {showWith && (
                <span className={c.memberName ? "text-brand-800" : "text-stone-500"}>
                  {" · "}{c.memberName ? `with ${c.memberName}` : "supervisors only"}
                </span>
              )}
              <span className="text-stone-500"> · by {c.authorName}</span>
              {c.editedAt && <span className="text-stone-500"> · edited {formatDateTime(c.editedAt)}</span>}
              {c.actions.length > 0 && (
                <span className="text-stone-500"> · {c.actions.filter((a) => a.doneAt).length} of {c.actions.length} action items done</span>
              )}
            </summary>
            {c.authorId === viewerId ? (
              <EditNote
                action={updateCheckIn.bind(null, c.id)}
                members={members}
                firstName={firstName}
                initial={{
                  checkInDate: c.checkInDate,
                  topic: c.topic,
                  notes: c.notes,
                  memberId: c.memberId,
                  actions: c.actions.map((a) => ({ id: a.id, text: a.text, dueDate: a.dueDate, done: !!a.doneAt })),
                }}
              >
                <NoteBody c={c} today={today} />
              </EditNote>
            ) : (
              <NoteBody c={c} today={today} />
            )}
            <NoteHistory c={c} />
            {c.authorId === viewerId && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-red-700">Delete</summary>
                <form action={deleteCheckIn} className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-2">
                  <input type="hidden" name="checkInId" value={c.id} />
                  <span className="text-red-900">Delete this {kind} and its action items for good? This can&apos;t be undone.</span>
                  <button className="rounded bg-red-700 px-2 py-1 font-medium text-white hover:bg-red-800">Delete {kind}</button>
                </form>
              </details>
            )}
          </details>
        </li>
      ))}
      {limit && checkIns.length > limit && (
        <li className="py-2 text-xs text-stone-500">{checkIns.length - limit} earlier {checkIns.length - limit === 1 ? kind : plural} not shown.</li>
      )}
    </ol>
  );
}
