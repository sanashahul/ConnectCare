"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { parseFrom, withFrom } from "@/lib/back-link";
import { requireUser } from "@/lib/auth";
import { phiInBox } from "@/lib/box";
import { encryptProfile, getClientForUser } from "@/lib/clients";
import { encryptString } from "@/lib/crypto";
import {
  ANSWER_KEYS,
  applyAnswers,
  buildCaseNote,
  PROFILE_ANSWER_KEYS,
  ScriptAnswersSchema,
  ScriptNoteSchema,
} from "@/lib/intake-script";

export type ScriptActionState = { error?: string } | undefined;

/**
 * Saves the intake script: answers go to the same client fields the request form fills in (the rest
 * to the encrypted profile), the needs count as confirmed, and the script becomes a
 * "Met with guest" entry in the contact log. The note text is rebuilt here from the submitted answers
 * (never taken from the browser), so it holds exactly what was entered.
 */
export async function saveIntakeScript(
  clientId: string,
  from: string | null,
  _: ScriptActionState,
  form: FormData,
): Promise<ScriptActionState> {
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
  if (a.consent !== "Yes, agrees") {
    return { error: "Consent: read the consent statement and record the client's answer. The script can only be saved if they agree." };
  }
  // withProfile shows the client ID when no name is stored; don't save it back as a name.
  const current = { ...client.profile };
  if (current.firstName === client.clientCode && !current.lastName) current.firstName = "";
  const next = applyAnswers({ city: client.city, county: client.county, needs: client.needs, urgent: client.urgent, profile: current }, a);
  const rest = Object.fromEntries(
    ANSWER_KEYS.filter((k) => !(PROFILE_ANSWER_KEYS as readonly string[]).includes(k) && a[k]).map((k) => [k, a[k]]),
  );
  next.profile.intakeScript = { answers: rest, completedAt: new Date().toISOString(), completedBy: user.name };

  await db
    .update(schema.clients)
    .set({
      profileEnc: encryptProfile(next.profile),
      city: next.city,
      county: next.county,
      needs: next.needs,
      urgent: next.urgent,
      // The script goes through the needs with the client ("Getting started" step 2).
      needsConfirmedAt: new Date(),
      updatedAt: new Date(),
    })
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
  redirect(withFrom(`/clients/${clientId}?log=1#log`, parseFrom(from)));
}

/**
 * Box mode, or this client's HIPAA information is in Box: nothing from the script is stored here.
 * The coordinator confirms they copied the note into Box, which ticks "Do the intake script" off
 * the Getting started checklist. Only the fact is recorded (audit log), never any answers.
 */
export async function markIntakeCopiedToBox(clientId: string, from: string | null): Promise<void> {
  const user = await requireUser();
  const client = await getClientForUser(user, clientId);
  if (!client) notFound();
  await audit({ userId: user.id, action: "client.intake_script_copied_to_box", clientId });
  for (const path of [`/clients/${clientId}`, "/dashboard"]) revalidatePath(path);
  redirect(withFrom(`/clients/${clientId}`, parseFrom(from)));
}
