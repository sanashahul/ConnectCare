// Edit history for check-ins and supervisor notes. Pure: no database imports, so it's
// usable from tests and client components.

/** A check-in or note as it was at one point in time. */
export type NoteSnapshot = {
  checkInDate: string;
  topic: string | null;
  notes: string;
  memberId: string | null;
  memberName: string | null;
  // subItems: missing in versions saved before sub-items existed.
  actions: { text: string; dueDate: string | null; subItems?: { text: string; dueDate: string | null }[] }[];
};

type FlatItem = { text: string; dueDate: string | null };

/** Action items and sub-items as one list; a sub-item reads "Action item › sub-item". */
export function flattenActions(s: NoteSnapshot): FlatItem[] {
  return s.actions.flatMap((a) => [
    { text: a.text, dueDate: a.dueDate },
    ...(a.subItems ?? []).map((x) => ({ text: `${a.text} › ${x.text}`, dueDate: x.dueDate })),
  ]);
}

/** One saved edit: the note before it, plus who made the edit and when. */
export type NoteVersion = { editedAt: Date; editedBy: string; before: NoteSnapshot };

/** One step of the history, oldest first: the original, then each edit with what it changed. */
export type HistoryEntry =
  | { kind: "original"; at: Date; by: string; snapshot: NoteSnapshot }
  | { kind: "edit"; at: Date; by: string; before: NoteSnapshot; after: NoteSnapshot; changed: string[] };

const NOTE_TZ = "America/Los_Angeles";

/** "Dec 29, 2026, 3:04 PM PT": the program's time zone, so everyone sees the same time. */
export function formatDateTime(d: Date): string {
  const s = d.toLocaleString("en-US", {
    timeZone: NOTE_TZ,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${s} PT`;
}

const actionKey = (a: FlatItem) => `${a.text}\u0000${a.dueDate ?? ""}`;

/** Names of the parts that differ between two versions, in display order. */
export function changedFields(before: NoteSnapshot, after: NoteSnapshot): string[] {
  const out: string[] = [];
  if (before.checkInDate !== after.checkInDate) out.push("Date");
  if ((before.memberId ?? null) !== (after.memberId ?? null)) out.push("Care coordinator");
  if ((before.topic ?? "") !== (after.topic ?? "")) out.push("Topic");
  if (before.notes !== after.notes) out.push("Notes");
  if (flattenActions(before).map(actionKey).join("\u0001") !== flattenActions(after).map(actionKey).join("\u0001")) out.push("Action items");
  return out;
}

/** Action items that were removed or added by an edit (a reworded item shows as both). */
export function actionChanges(before: NoteSnapshot, after: NoteSnapshot) {
  const count = (list: FlatItem[]) => {
    const m = new Map<string, number>();
    for (const a of list) m.set(actionKey(a), (m.get(actionKey(a)) ?? 0) + 1);
    return m;
  };
  const beforeItems = flattenActions(before);
  const afterItems = flattenActions(after);
  const left = count(afterItems);
  const removed = beforeItems.filter((a) => {
    const n = left.get(actionKey(a)) ?? 0;
    if (n > 0) {
      left.set(actionKey(a), n - 1);
      return false;
    }
    return true;
  });
  const right = count(beforeItems);
  const added = afterItems.filter((a) => {
    const n = right.get(actionKey(a)) ?? 0;
    if (n > 0) {
      right.set(actionKey(a), n - 1);
      return false;
    }
    return true;
  });
  return { removed, added };
}

export type DiffPart = { type: "same" | "add" | "del"; text: string };

/**
 * Word-level diff of two texts (spaces and line breaks kept), for showing what an edit
 * changed. Very long texts that differ a lot fall back to "all removed, all added".
 */
export function wordDiff(a: string, b: string): DiffPart[] {
  if (a === b) return a ? [{ type: "same", text: a }] : [];
  const x = a.split(/(\s+)/).filter(Boolean);
  const y = b.split(/(\s+)/).filter(Boolean);
  // Trim the shared start and end first; most edits are small.
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endX = x.length;
  let endY = y.length;
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--;
    endY--;
  }
  const midX = x.slice(start, endX);
  const midY = y.slice(start, endY);
  const parts: DiffPart[] = [];
  const push = (type: DiffPart["type"], text: string) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.type === type) last.text += text;
    else parts.push({ type, text });
  };
  push("same", x.slice(0, start).join(""));
  const n = midX.length;
  const m = midY.length;
  if (n * m > 4_000_000) {
    push("del", midX.join(""));
    push("add", midY.join(""));
  } else {
    // Longest common subsequence table, filled from the end.
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = midX[i] === midY[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midX[i] === midY[j]) {
        push("same", midX[i]);
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        push("del", midX[i++]);
      } else {
        push("add", midY[j++]);
      }
    }
    while (i < n) push("del", midX[i++]);
    while (j < m) push("add", midY[j++]);
  }
  push("same", x.slice(endX).join(""));
  return parts;
}

/**
 * The full history, oldest first. `versions` are the saved edits (each holds the note as
 * it was before that edit), `current` is the note now, and the original was written at
 * createdAt by the author.
 */
export function buildHistory(
  versions: NoteVersion[],
  current: NoteSnapshot,
  createdAt: Date,
  authorName: string,
): HistoryEntry[] {
  if (versions.length === 0) return [];
  const sorted = [...versions].sort((p, q) => p.editedAt.getTime() - q.editedAt.getTime());
  const entries: HistoryEntry[] = [{ kind: "original", at: createdAt, by: authorName, snapshot: sorted[0].before }];
  sorted.forEach((v, k) => {
    const after = k + 1 < sorted.length ? sorted[k + 1].before : current;
    entries.push({ kind: "edit", at: v.editedAt, by: v.editedBy, before: v.before, after, changed: changedFields(v.before, after) });
  });
  return entries;
}
