"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireSupervisor, requireUser } from "@/lib/auth";
import { canCompleteAction, readCheckInForm } from "@/lib/check-ins";
import { encryptString } from "@/lib/crypto";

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
