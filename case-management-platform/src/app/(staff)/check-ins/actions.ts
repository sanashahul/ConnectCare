"use server";

import { and, asc, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireSupervisor, requireUser } from "@/lib/auth";
import { canCompleteAction, readCheckInForm } from "@/lib/check-ins";
import { decryptString, encryptJson, encryptString } from "@/lib/crypto";
import { changedFields, type NoteSnapshot } from "@/lib/note-history";

export type CheckInState = { error?: string; ok?: boolean; savedAt?: number } | undefined;

const UUID = /^[0-9a-f-]{36}$/i;

/** Both places a note can show up: the Notes tab, and (for a check-in) the coordinator's pages. */
function refresh(memberId: string | null) {
  revalidatePath("/notes");
  if (memberId === null) return;
  revalidatePath(`/team/${memberId}`);
  revalidatePath("/dashboard");
}

/** Saves a check-in with a case manager (memberId) or a supervisor-only note (null). */
async function saveNote(memberId: string | null, form: FormData): Promise<CheckInState> {
  const user = await requireSupervisor();
  if (memberId !== null) {
    if (!UUID.test(memberId)) return { error: "This team member could not be found." };
    const member = await db.query.users.findFirst({ where: eq(schema.users.id, memberId) });
    if (!member || member.role !== "case_manager" || !member.active) return { error: "Pick a care coordinator from the list." };
  }
  const parsed = readCheckInForm(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.checkIns)
      .values({
        memberId,
        authorId: user.id,
        checkInDate: d.checkInDate,
        topicEnc: d.topic ? encryptString(d.topic) : null,
        notesEnc: encryptString(d.notes),
      })
      .returning({ id: schema.checkIns.id });
    if (d.actions.length) {
      await tx.insert(schema.checkInActions).values(
        d.actions.map((a) => ({ checkInId: row.id, memberId, textEnc: encryptString(a.text), dueDate: a.dueDate })),
      );
    }
  });
  await audit({
    userId: user.id,
    action: memberId === null ? "supervisor_note.created" : "check_in.created",
    detail: memberId === null ? { actions: d.actions.length } : { memberId, actions: d.actions.length },
  });
  refresh(memberId);
  return { ok: true, savedAt: Date.now() };
}

/** A supervisor records a check-in from a case manager's Team page. */
export async function addCheckIn(memberId: string, _: CheckInState, form: FormData): Promise<CheckInState> {
  return saveNote(memberId, form);
}

/**
 * A note from the Notes tab. With a care coordinator picked it is a check-in with them
 * (they see it on their Home); without, only supervisors see it.
 */
export async function addSupervisorNote(_: CheckInState, form: FormData): Promise<CheckInState> {
  const memberId = String(form.get("memberId") ?? "").trim();
  return saveNote(memberId || null, form);
}

/**
 * The author edits a saved check-in or note: date, topic, notes and action items.
 * Saved items keep their done status; an item whose text is cleared or that was removed
 * is deleted; rows without an id are added. From the Notes tab (a memberId field is
 * sent) the care coordinator can be changed too, which changes who can see it.
 */
export async function updateCheckIn(checkInId: string, _: CheckInState, form: FormData): Promise<CheckInState> {
  const user = await requireSupervisor();
  if (!UUID.test(checkInId)) return { error: "This note could not be found." };
  const row = await db.query.checkIns.findFirst({ where: eq(schema.checkIns.id, checkInId) });
  if (!row) return { error: "This note could not be found. It may have been deleted." };
  if (row.authorId !== user.id) return { error: "Only the supervisor who wrote this can edit it." };

  let memberId = row.memberId;
  if (form.has("memberId")) {
    const picked = String(form.get("memberId") ?? "").trim();
    memberId = picked || null;
    if (memberId !== null && memberId !== row.memberId) {
      if (!UUID.test(memberId)) return { error: "Pick a care coordinator from the list." };
      const member = await db.query.users.findFirst({ where: eq(schema.users.id, memberId) });
      if (!member || member.role !== "case_manager" || !member.active) return { error: "Pick a care coordinator from the list." };
    }
  }
  const parsed = readCheckInForm(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;

  // The note as it is now, saved to the history before it's changed.
  const memberName = async (id: string | null) =>
    id ? ((await db.query.users.findFirst({ where: eq(schema.users.id, id) }))?.name ?? null) : null;
  const savedActions = await db
    .select()
    .from(schema.checkInActions)
    .where(eq(schema.checkInActions.checkInId, checkInId))
    .orderBy(asc(schema.checkInActions.createdAt));
  const before: NoteSnapshot = {
    checkInDate: row.checkInDate,
    topic: row.topicEnc ? decryptString(row.topicEnc) : null,
    notes: decryptString(row.notesEnc),
    memberId: row.memberId,
    memberName: await memberName(row.memberId),
    actions: savedActions.map((a) => ({ text: decryptString(a.textEnc), dueDate: a.dueDate })),
  };
  const after: NoteSnapshot = {
    checkInDate: d.checkInDate,
    topic: d.topic,
    notes: d.notes,
    memberId,
    memberName: memberId === row.memberId ? before.memberName : await memberName(memberId),
    actions: d.actions.map((a) => ({ text: a.text, dueDate: a.dueDate })),
  };
  const changed = changedFields(before, after);
  // Nothing changed: no new version, no "edited" mark.
  if (changed.length === 0) return { ok: true, savedAt: Date.now() };

  const counts = await db.transaction(async (tx) => {
    await tx.insert(schema.checkInVersions).values({ checkInId, editedById: user.id, snapshotEnc: encryptJson(before) });
    await tx
      .update(schema.checkIns)
      .set({
        memberId,
        checkInDate: d.checkInDate,
        topicEnc: d.topic ? encryptString(d.topic) : null,
        notesEnc: encryptString(d.notes),
        editedAt: new Date(),
      })
      .where(eq(schema.checkIns.id, checkInId));
    const existing = await tx
      .select({ id: schema.checkInActions.id })
      .from(schema.checkInActions)
      .where(eq(schema.checkInActions.checkInId, checkInId));
    const existingIds = new Set(existing.map((a) => a.id));
    // Only ids that really belong to this note count as saved items.
    const kept = d.actions.filter((a) => a.id && existingIds.has(a.id));
    const added = d.actions.filter((a) => !a.id || !existingIds.has(a.id));
    const keptIds = new Set(kept.map((a) => a.id!));
    const removed = [...existingIds].filter((id) => !keptIds.has(id));
    if (removed.length) await tx.delete(schema.checkInActions).where(inArray(schema.checkInActions.id, removed));
    for (const a of kept) {
      await tx
        .update(schema.checkInActions)
        .set({ textEnc: encryptString(a.text), dueDate: a.dueDate, memberId })
        .where(and(eq(schema.checkInActions.id, a.id!), eq(schema.checkInActions.checkInId, checkInId)));
    }
    if (added.length) {
      await tx.insert(schema.checkInActions).values(
        added.map((a) => ({ checkInId, memberId, textEnc: encryptString(a.text), dueDate: a.dueDate })),
      );
    }
    return { added: added.length, removed: removed.length };
  });

  await audit({
    userId: user.id,
    action: memberId === null ? "supervisor_note.edited" : "check_in.edited",
    detail: { memberId, previousMemberId: row.memberId !== memberId ? row.memberId : undefined, changed, ...counts },
  });
  refresh(row.memberId);
  if (memberId !== row.memberId) refresh(memberId);
  return { ok: true, savedAt: Date.now() };
}

/** Ticks an action item off, or back on. The supervisor or the case manager it belongs to can do this
 * (only supervisors, for a supervisor note). */
export async function setCheckInActionDone(actionId: string, done: boolean): Promise<{ ok: boolean }> {
  const user = await requireUser();
  if (!UUID.test(actionId)) return { ok: false };
  const action = await db.query.checkInActions.findFirst({ where: eq(schema.checkInActions.id, actionId) });
  if (!action || !canCompleteAction(user, action.memberId)) return { ok: false };
  await db
    .update(schema.checkInActions)
    .set(done ? { doneAt: new Date(), doneById: user.id } : { doneAt: null, doneById: null })
    .where(eq(schema.checkInActions.id, actionId));
  const kind = action.memberId === null ? "supervisor_note" : "check_in";
  await audit({ userId: user.id, action: `${kind}.${done ? "action_done" : "action_reopened"}`, detail: { memberId: action.memberId } });
  refresh(action.memberId);
  return { ok: true };
}

/** The supervisor who wrote a check-in or supervisor note can delete it (with its action items). */
export async function deleteCheckIn(form: FormData) {
  const user = await requireSupervisor();
  const id = String(form.get("checkInId") ?? "");
  if (!UUID.test(id)) return;
  const row = await db.query.checkIns.findFirst({ where: and(eq(schema.checkIns.id, id), eq(schema.checkIns.authorId, user.id)) });
  if (!row) return;
  await db.delete(schema.checkIns).where(eq(schema.checkIns.id, id));
  await audit({ userId: user.id, action: row.memberId === null ? "supervisor_note.deleted" : "check_in.deleted", detail: { memberId: row.memberId } });
  refresh(row.memberId);
}
