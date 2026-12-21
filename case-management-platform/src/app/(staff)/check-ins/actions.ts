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

function refresh(memberId: string | null) {
  if (memberId === null) {
    revalidatePath("/notes");
    return;
  }
  revalidatePath(`/team/${memberId}`);
  revalidatePath("/dashboard");
}

/** A supervisor records a check-in with a case manager: notes plus next action items. */
export async function addCheckIn(memberId: string, _: CheckInState, form: FormData): Promise<CheckInState> {
  const user = await requireSupervisor();
  if (!UUID.test(memberId)) return { error: "This team member could not be found." };
  const member = await db.query.users.findFirst({ where: eq(schema.users.id, memberId) });
  if (!member || member.role !== "case_manager") return { error: "Check-ins are for case managers." };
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
  await audit({ userId: user.id, action: "check_in.created", detail: { memberId, actions: d.actions.length } });
  refresh(memberId);
  return { ok: true, savedAt: Date.now() };
}

/** A supervisor note not tied to one case manager (a meeting, a reminder, anything). Supervisors only. */
export async function addSupervisorNote(_: CheckInState, form: FormData): Promise<CheckInState> {
  const user = await requireSupervisor();
  const parsed = readCheckInForm(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.checkIns)
      .values({
        memberId: null,
        authorId: user.id,
        checkInDate: d.checkInDate,
        topicEnc: d.topic ? encryptString(d.topic) : null,
        notesEnc: encryptString(d.notes),
      })
      .returning({ id: schema.checkIns.id });
    if (d.actions.length) {
      await tx.insert(schema.checkInActions).values(
        d.actions.map((a) => ({ checkInId: row.id, memberId: null, textEnc: encryptString(a.text), dueDate: a.dueDate })),
      );
    }
  });
  await audit({ userId: user.id, action: "supervisor_note.created", detail: { actions: d.actions.length } });
  refresh(null);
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
