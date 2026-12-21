"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { phiInBox } from "@/lib/box";
import { encryptProfile, getClientForUser, type ClientProfile } from "@/lib/clients";
import { encryptString } from "@/lib/crypto";
import { ANSWER_KEYS, buildCaseNote, ScriptAnswersSchema, ScriptNoteSchema, type AnswerKey } from "@/lib/intake-script";

export type ScriptActionState = { error?: string } | undefined;

/** Answers that already have their own place in the client profile. */
const PROFILE_KEYS = ["firstName", "lastName", "dateOfBirth", "insurance", "primaryCare"] as const satisfies readonly AnswerKey[];

/**
 * Saves the intake script: answers go to the client's encrypted profile, and the script becomes a
 * "Met with guest" entry in the contact log. The note text is rebuilt here from the submitted answers
 * (never taken from the browser), so it holds exactly what was entered.
 */
export async function saveIntakeScript(clientId: string, _: ScriptActionState, form: FormData): Promise<ScriptActionState> {
  const user = await requireUser();
  const client = await getClientForUser(user, clientId);
  if (!client) notFound();
  if (phiInBox() || client.profile.healthInBox) {
    return { error: "This client's details are kept in Box. Copy the note into their Box folder instead of saving it here." };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("answers") ?? "{}"));
  } catch {
    return { error: "The answers could not be read. Try again." };
  }
  const answers = ScriptAnswersSchema.safeParse(raw);
  if (!answers.success) return { error: answers.error.issues[0]?.message ?? "Check the answers." };
  const note = ScriptNoteSchema.safeParse({
    contactDate: form.get("contactDate"),
    contactType: form.get("contactType"),
    where: form.get("where") ?? undefined,
    extra: form.get("extra") ?? undefined,
    followUpDate: form.get("followUpDate") ?? undefined,
  });
  if (!note.success) return { error: note.error.issues[0]?.message ?? "Check the contact details." };

  const a = answers.data;
  const profile: ClientProfile = { ...client.profile };
  // withProfile shows the client ID when no name is stored; don't save it back as a name.
  if (profile.firstName === client.clientCode && !profile.lastName) profile.firstName = "";
  // A blank answer keeps what the profile already had: skipping a question never erases anything.
  for (const k of PROFILE_KEYS) if (a[k]) profile[k] = a[k];
  const rest = Object.fromEntries(
    ANSWER_KEYS.filter((k) => !(PROFILE_KEYS as readonly string[]).includes(k) && a[k]).map((k) => [k, a[k]]),
  );
  profile.intakeScript = { answers: rest, completedAt: new Date().toISOString(), completedBy: user.name };

  await db
    .update(schema.clients)
    .set({ profileEnc: encryptProfile(profile), updatedAt: new Date() })
    .where(eq(schema.clients.id, clientId));

  await db.insert(schema.notes).values({
    clientId,
    authorId: user.id,
    kind: "met",
    contactDate: note.data.contactDate,
    contactType: note.data.contactType as (typeof schema.notes.$inferInsert)["contactType"],
    whereEnc: note.data.where ? encryptString(note.data.where) : null,
    needsAddressed: [],
    bodyEnc: encryptString(buildCaseNote(a, note.data.extra)),
    followUpDate: note.data.followUpDate,
  });
  // Meeting them means they're responding again: take them off the shift lists (as addNote does).
  await db
    .update(schema.clients)
    .set({ notRespondingSiteId: null, notRespondingAt: null, notRespondingById: null, notRespondingTipEnc: null })
    .where(eq(schema.clients.id, clientId));

  await audit({ userId: user.id, action: "client.intake_script_completed", clientId });
  await audit({ userId: user.id, action: "note.created", clientId, detail: { kind: "met", fromIntakeScript: true } });
  for (const path of [`/clients/${clientId}`, "/dashboard", "/clients"]) revalidatePath(path);
  redirect(`/clients/${clientId}?log=1#log`);
}
