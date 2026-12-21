"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { db, schema } from "@/db";
import { aiEnabled, draftPlanWithAi, type AiProfile, type AiResult } from "@/lib/ai";
import { audit } from "@/lib/audit";
import { parseFrom, withFrom } from "@/lib/back-link";
import { requireSupervisor, requireUser } from "@/lib/auth";
import { parseBoxUrl, phiInBox } from "@/lib/box";
import { displayName, encryptProfile, getClientForUser, insertClient, matchingNeeds } from "@/lib/clients";
import { encryptString } from "@/lib/crypto";
import { intakeErrorSummary, intakeFieldErrors, readIntakeForm, toClientColumns } from "@/lib/intake";
import { CONTACT_TYPES, NEED_KEYS, NEEDS, NOTE_KINDS, PLAN_STATUSES, type NoteKind } from "@/lib/options";
import { encryptPlanBody, decryptPlanBody, type AiSuggestion, type CustomResource } from "@/lib/plan";
import { rateLimit } from "@/lib/rate-limit";
import { redactIdentifiers } from "@/lib/redact";
import { matchResources } from "@/lib/resource-match";
import { getActiveResources, getResource, insertDirectoryResource } from "@/lib/resources";

export type ActionState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean } | undefined;

async function clientOr404(id: string) {
  const user = await requireUser();
  const client = await getClientForUser(user, id);
  if (!client) notFound();
  return { user, client };
}

async function touch(clientId: string) {
  await db.update(schema.clients).set({ updatedAt: new Date() }).where(eq(schema.clients.id, clientId));
}

const dateOrNull = z
  .string()
  .optional()
  .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null));

// ---------- Clients ----------

export async function createClient(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (form.get("consent") !== "on") return { error: "Confirm that the client agreed before saving." };
  const parsed = readIntakeForm(form, { nameRequired: !phiInBox() });
  if (!parsed.success) {
    const fieldErrors = intakeFieldErrors(parsed.error.issues);
    return { error: intakeErrorSummary(fieldErrors), fieldErrors };
  }
  const cols = toClientColumns({ ...parsed.data, filledOutBy: "staff" });
  // Case managers own the clients they add. Supervisors' new clients go to the intake queue.
  const assignToSelf = user.role === "case_manager";
  const row = await insertClient({
    source: "staff",
    status: assignToSelf ? "active" : "new",
    assignedToId: assignToSelf ? user.id : null,
    assignedAt: assignToSelf ? new Date() : null,
    // Staff entered the needs themselves, so there is nothing to confirm.
    needsConfirmedAt: new Date(),
    county: cols.county,
    city: cols.city,
    needs: cols.needs,
    urgent: cols.urgent,
    profileEnc: encryptProfile({ ...cols.profile, consentAt: new Date().toISOString() }),
  });
  await audit({ userId: user.id, action: "client.created", clientId: row.id, detail: { consent: true } });
  redirect(`/clients/${row.id}`);
}

/** `from`: the care coordinator's Home the client was opened from, kept so "back" still returns there. */
export async function updateClient(id: string, from: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { user, client } = await clientOr404(id);
  const parsed = readIntakeForm(form, { nameRequired: !phiInBox() });
  if (!parsed.success) {
    const fieldErrors = intakeFieldErrors(parsed.error.issues);
    return { error: intakeErrorSummary(fieldErrors), fieldErrors };
  }
  const cols = toClientColumns({ ...parsed.data, filledOutBy: client.profile.filledOutBy ?? "staff" });
  await db
    .update(schema.clients)
    .set({
      county: cols.county,
      city: cols.city,
      needs: cols.needs,
      urgent: cols.urgent,
      profileEnc: encryptProfile({
        ...cols.profile,
        consentAt: client.profile.consentAt,
        helperName: client.profile.helperName,
        // The form has no box for an "Other" language's name; keep what the client wrote.
        languageOther: cols.profile.language === "Other" ? client.profile.languageOther : undefined,
        healthInBox: client.profile.healthInBox,
        healthInBoxConfirmedAt: client.profile.healthInBoxConfirmedAt,
        healthInBoxConfirmedBy: client.profile.healthInBoxConfirmedBy,
        // The profile form doesn't show the intake script's answers; keep them.
        intakeScript: client.profile.intakeScript,
      }),
      needsConfirmedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(schema.clients.id, id));
  await audit({ userId: user.id, action: "client.updated", clientId: id });
  redirect(withFrom(`/clients/${id}`, parseFrom(from)));
}

/** Saves (or clears) the link to this client's Box folder. */
export async function setBoxFolder(clientId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { user, client } = await clientOr404(clientId);
  const raw = String(form.get("boxFolderUrl") ?? "").trim();
  const url = raw ? parseBoxUrl(raw) : null;
  if (raw && !url) {
    return { error: "That doesn't look like a Box folder link. Open the folder in Box, click Share, and copy the link (it starts with https:// and has box.com in it)." };
  }
  if (!url && client.profile.healthInBox) {
    return { error: "This client's HIPAA information is kept in Box, so the folder link can't be removed. You can replace it with a new link." };
  }
  await db.update(schema.clients).set({ boxFolderUrl: url, updatedAt: new Date() }).where(eq(schema.clients.id, clientId));
  await audit({ userId: user.id, action: url ? "client.box_folder_set" : "client.box_folder_removed", clientId });
  revalidatePath(`/clients/${clientId}`);
  return { ok: true };
}

/**
 * The case manager confirms they moved this client's HIPAA information into the Box folder
 * and deleted it from the app themselves. The app deletes and checks nothing here: it records
 * who confirmed and when.
 */
export async function confirmHealthInBox(_: ActionState, form: FormData): Promise<ActionState> {
  const id = String(form.get("clientId") ?? "");
  const { user, client } = await clientOr404(id);
  if (!client.boxFolderUrl) return { error: "Add the client's Box folder link first." };
  if (form.get("confirmed") !== "on") return { error: "Check the box to confirm." };
  const profile = {
    ...client.profile,
    healthInBox: true,
    healthInBoxConfirmedAt: new Date().toISOString(),
    healthInBoxConfirmedBy: user.name,
  };
  // withProfile shows the client ID when no name is stored; don't save it back as a name.
  if (profile.firstName === client.clientCode && !profile.lastName) profile.firstName = "";
  await db.update(schema.clients).set({ profileEnc: encryptProfile(profile), updatedAt: new Date() }).where(eq(schema.clients.id, id));
  await audit({ userId: user.id, action: "client.health_in_box_confirmed", clientId: id });
  revalidatePath(`/clients/${id}`);
  return { ok: true };
}

/** "Getting started" step 2: the case manager checked the need categories with the guest. */
export async function confirmNeeds(form: FormData) {
  const id = String(form.get("clientId") ?? "");
  const { user } = await clientOr404(id);
  await db.update(schema.clients).set({ needsConfirmedAt: new Date(), updatedAt: new Date() }).where(eq(schema.clients.id, id));
  await audit({ userId: user.id, action: "client.needs_confirmed", clientId: id });
  for (const path of [`/clients/${id}`, "/dashboard"]) revalidatePath(path);
}

export type AssignClientState = { ok?: boolean; error?: string; assigneeId?: string; assigneeName?: string } | undefined;

/** Supervisors assign (or reassign / unassign) a client. Returns a result so the form can confirm the save. */
export async function assignClient(_prev: AssignClientState, form: FormData): Promise<AssignClientState> {
  const user = await requireSupervisor();
  const clientId = String(form.get("clientId") ?? "");
  const assigneeId = String(form.get("assigneeId") ?? "");
  const fromQueue = form.get("from") === "queue";
  if (!z.string().uuid().safeParse(clientId).success) return { error: "This client could not be found. Refresh the page and try again." };
  const client = await getClientForUser(user, clientId);
  if (!client) return { error: "This client could not be found. They may have been deleted." };
  if (fromQueue && !assigneeId) return { error: "Choose a case manager first." };
  const assignee = assigneeId
    ? await db.query.users.findFirst({
        where: and(eq(schema.users.id, assigneeId), eq(schema.users.active, true), eq(schema.users.role, "case_manager")),
      })
    : null;
  if (assigneeId && !assignee) return { error: "That case manager's account is no longer active. Refresh the page and pick someone else." };

  if ((assignee?.id ?? null) !== client.assignedToId) {
    await db
      .update(schema.clients)
      .set({
        assignedToId: assignee?.id ?? null,
        assignedAt: assignee ? new Date() : null,
        status: assignee ? (client.status === "closed" ? "closed" : "active") : "new",
        updatedAt: new Date(),
      })
      .where(eq(schema.clients.id, clientId));
    await audit({ userId: user.id, action: "client.assigned", clientId, detail: { assigneeId: assignee?.id ?? null } });
  }
  for (const path of ["/intake-queue", `/clients/${clientId}`, "/clients", "/dashboard", "/team"]) revalidatePath(path);
  if (fromQueue) redirect(`/intake-queue?assigned=${clientId}`);
  return { ok: true, assigneeId: assignee?.id ?? "", assigneeName: assignee?.name };
}

export async function setClientStatus(form: FormData) {
  const id = String(form.get("clientId"));
  const status = String(form.get("status"));
  const { user, client } = await clientOr404(id);
  if (status !== "closed" && status !== "active") return;
  if (status === "active" && !client.assignedToId) return;
  await db
    .update(schema.clients)
    .set({ status, closedAt: status === "closed" ? new Date() : null, updatedAt: new Date() })
    .where(eq(schema.clients.id, id));
  await audit({ userId: user.id, action: status === "closed" ? "client.closed" : "client.reopened", clientId: id });
  revalidatePath(`/clients/${id}`);
}

/** Permanently deletes a client and all notes and plan items (e.g. at the client's request). */
export async function deleteClient(form: FormData) {
  const user = await requireSupervisor();
  const id = String(form.get("clientId"));
  if (String(form.get("confirm") ?? "").trim().toUpperCase() !== "DELETE") return;
  const client = await getClientForUser(user, id);
  if (!client) notFound();
  await db.delete(schema.clients).where(eq(schema.clients.id, id));
  await audit({ userId: user.id, action: "client.deleted", clientId: id });
  redirect("/clients");
}

// ---------- Contact log ----------

const NoteSchema = z
  .object({
    kind: z.enum(NOTE_KINDS.map((k) => k.key) as [NoteKind, ...NoteKind[]]),
    contactDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
    contactType: z.enum(CONTACT_TYPES.map((c) => c.key) as [string, ...string[]]),
    where: z.string().trim().max(300).optional().transform((v) => v || undefined),
    body: z.string().trim().max(10_000),
    needsAddressed: z.array(z.enum(NEED_KEYS as [string, ...string[]])),
    followUpDate: dateOrNull,
  })
  .refine((d) => d.kind === "not_found" || d.body.length > 0, { message: "Write a short note.", path: ["body"] });

function parseNote(form: FormData) {
  return NoteSchema.safeParse({
    kind: form.get("kind") ?? "met",
    contactDate: form.get("contactDate"),
    // An update is work done without the guest, so how it happened doesn't apply.
    contactType: form.get("kind") === "update" ? "other" : form.get("contactType"),
    where: form.get("kind") === "update" ? undefined : (form.get("where") ?? undefined),
    body: form.get("body") ?? "",
    needsAddressed: form.getAll("needsAddressed").map(String),
    followUpDate: form.get("followUpDate") ?? undefined,
  });
}

function noteColumns(d: z.infer<typeof NoteSchema>) {
  return {
    kind: d.kind,
    contactDate: d.contactDate,
    contactType: d.contactType as (typeof schema.notes.$inferInsert)["contactType"],
    whereEnc: d.where ? encryptString(d.where) : null,
    needsAddressed: d.needsAddressed,
    bodyEnc: encryptString(d.body),
    followUpDate: d.followUpDate,
  };
}

export async function addNote(clientId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { user } = await clientOr404(clientId);
  const parsed = parseNote(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  await db.insert(schema.notes).values({ clientId, authorId: user.id, ...noteColumns(parsed.data) });
  // Meeting them means they're responding again: take them off the shift lists.
  if (parsed.data.kind === "met") await db.update(schema.clients).set(NOT_RESPONDING_CLEARED).where(eq(schema.clients.id, clientId));
  await touch(clientId);
  await audit({ userId: user.id, action: "note.created", clientId, detail: { kind: parsed.data.kind } });
  for (const path of [`/clients/${clientId}`, "/dashboard", "/clients"]) revalidatePath(path);
  return { ok: true };
}

/** Authors can correct their own log entries. The entry then shows when it was last edited. */
export async function updateNote(noteId: string, _: ActionState, form: FormData): Promise<ActionState> {
  if (!/^[0-9a-f-]{36}$/i.test(noteId)) return { error: "This entry could not be found." };
  const note = await db.query.notes.findFirst({ where: eq(schema.notes.id, noteId) });
  if (!note) return { error: "This entry could not be found. It may have been deleted." };
  const { user } = await clientOr404(note.clientId);
  if (note.authorId !== user.id) return { error: "Only the person who wrote this entry can edit it." };
  const parsed = parseNote(form);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  await db
    .update(schema.notes)
    .set({ ...noteColumns(parsed.data), editedAt: new Date() })
    .where(eq(schema.notes.id, noteId));
  await audit({ userId: user.id, action: "note.updated", clientId: note.clientId, detail: { kind: parsed.data.kind } });
  for (const path of [`/clients/${note.clientId}`, "/dashboard"]) revalidatePath(path);
  return { ok: true };
}

// ---------- Don't respond ----------

const NOT_RESPONDING_CLEARED = { notRespondingSiteId: null, notRespondingAt: null, notRespondingById: null, notRespondingTipEnc: null };

const NotRespondingSchema = z.object({
  siteId: z.string().uuid("Pick the site where they were last seen."),
  tip: z.string().trim().max(500).optional().transform((v) => v || undefined),
});

/**
 * "Don't respond": the case manager can't reach this client, so the clinical manager on the next
 * shift at their site looks for them. The site comes from where they were last seen.
 */
export async function markNotResponding(clientId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { user, client } = await clientOr404(clientId);
  if (client.status === "closed") return { error: "This client's case is closed." };
  const parsed = NotRespondingSchema.safeParse({ siteId: form.get("siteId"), tip: form.get("tip") ?? undefined });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const site = await db.query.sites.findFirst({ where: eq(schema.sites.id, parsed.data.siteId) });
  if (!site) return { error: "Pick the site where they were last seen." };
  await db
    .update(schema.clients)
    .set({
      notRespondingSiteId: site.id,
      notRespondingAt: new Date(),
      notRespondingById: user.id,
      notRespondingTipEnc: parsed.data.tip ? encryptString(parsed.data.tip) : null,
      updatedAt: new Date(),
    })
    .where(eq(schema.clients.id, clientId));
  await audit({ userId: user.id, action: "client.not_responding", clientId, detail: { siteId: site.id } });
  for (const path of [`/clients/${clientId}`, "/dashboard", "/schedule"]) revalidatePath(path);
  return { ok: true };
}

export async function clearNotResponding(form: FormData) {
  const clientId = String(form.get("clientId"));
  if (!z.string().uuid().safeParse(clientId).success) return;
  const { user } = await clientOr404(clientId);
  await db.update(schema.clients).set({ ...NOT_RESPONDING_CLEARED, updatedAt: new Date() }).where(eq(schema.clients.id, clientId));
  await audit({ userId: user.id, action: "client.responding", clientId });
  for (const path of [`/clients/${clientId}`, "/dashboard", "/schedule"]) revalidatePath(path);
}

/**
 * Supervisors can delete a contact log entry (for example a test entry). If it was a clinical
 * manager's Found / Not here from a shift, that shift's mark for the client is cleared too.
 */
export async function deleteNote(form: FormData) {
  const user = await requireSupervisor();
  const noteId = String(form.get("noteId"));
  if (!z.string().uuid().safeParse(noteId).success) return;
  const note = await db.query.notes.findFirst({ where: eq(schema.notes.id, noteId) });
  if (!note) return;
  await db.delete(schema.notes).where(eq(schema.notes.id, noteId));
  if (note.contactType === "outreach_site" && (note.kind === "met" || note.kind === "not_found")) {
    const shiftsThatDay = await db
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(eq(schema.shifts.shiftDate, note.contactDate));
    if (shiftsThatDay.length) {
      await db
        .delete(schema.shiftChecks)
        .where(
          and(
            eq(schema.shiftChecks.clientId, note.clientId),
            eq(schema.shiftChecks.byId, note.authorId),
            inArray(schema.shiftChecks.shiftId, shiftsThatDay.map((s) => s.id)),
          ),
        );
    }
  }
  await audit({ userId: user.id, action: "note.deleted", clientId: note.clientId, detail: { kind: note.kind, authorId: note.authorId } });
  for (const path of [`/clients/${note.clientId}`, "/dashboard"]) revalidatePath(path);
}

// ---------- Care plan ----------

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => v || undefined);

const PlanSchema = z.object({
  need: z.enum(NEED_KEYS as [string, ...string[]]),
  title: optionalText(500),
  details: optionalText(2000),
  // "" = no resource, "__custom" = typed in below, anything else = a directory resource id
  resourceId: z.string().optional().transform((v) => v || null),
  dueDate: dateOrNull,
  customName: optionalText(200),
  customPhone: optionalText(100),
  customAddress: optionalText(300),
  customHours: optionalText(300),
  customNotes: optionalText(1000),
  addToDirectory: z.boolean(),
});

export async function addPlanItem(clientId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { user, client } = await clientOr404(clientId);
  const parsed = PlanSchema.safeParse({
    need: form.get("need"),
    title: form.get("title") ?? undefined,
    details: form.get("details") ?? undefined,
    resourceId: form.get("resourceId") ?? undefined,
    dueDate: form.get("dueDate") ?? undefined,
    customName: form.get("customName") ?? undefined,
    customPhone: form.get("customPhone") ?? undefined,
    customAddress: form.get("customAddress") ?? undefined,
    customHours: form.get("customHours") ?? undefined,
    customNotes: form.get("customNotes") ?? undefined,
    addToDirectory: form.get("addToDirectory") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;

  let resourceId: string | null = null;
  let resourceName: string | undefined;
  let custom: CustomResource | undefined;
  if (d.resourceId === "__custom") {
    if (!d.customName) return { error: "Type the resource's name." };
    if (d.addToDirectory) {
      // Save to the shared directory so the whole team can find it, and link this step to it.
      const categories = [...(NEEDS.find((n) => n.key === d.need)?.resourceCategories.slice(0, 1) ?? ["other"])];
      const city = client.city && !client.city.startsWith("Other") ? client.city : null;
      resourceId = await insertDirectoryResource(
        {
          name: d.customName,
          categories,
          description: d.customNotes ?? "",
          county: client.county ?? "Multi-county",
          city,
          address: d.customAddress ?? null,
          phones: d.customPhone ? [{ label: "Main", number: d.customPhone }] : [],
          web: null,
          hours: d.customHours ?? null,
          walkIn: null,
          cost: null,
          acceptsMediCal: null,
          languages: [],
          eligibility: null,
          isHotline: false,
          sources: [`Added by ${user.name}`],
          lastVerified: new Date().toISOString().slice(0, 10),
          conflicts: [],
          notes: null,
        },
        user.id,
      );
      await audit({ userId: user.id, action: "resource.created", detail: { resourceId, fromPlan: true } });
    } else {
      custom = {
        name: d.customName,
        phone: d.customPhone,
        address: d.customAddress,
        hours: d.customHours,
        notes: d.customNotes,
      };
    }
    resourceName = d.customName;
  } else if (d.resourceId) {
    const r = await getResource(d.resourceId);
    if (!r) return { error: "That resource no longer exists." };
    resourceId = r.id;
    resourceName = r.name;
  }

  const title = d.title ?? (resourceName ? `Connect with ${resourceName}` : undefined);
  if (!title) return { error: "Describe the step, or pick or type a resource." };
  await db.insert(schema.planItems).values({
    clientId,
    createdById: user.id,
    need: d.need,
    resourceId,
    bodyEnc: encryptPlanBody({ title, details: d.details, custom }),
    dueDate: d.dueDate,
  });
  await touch(clientId);
  await audit({ userId: user.id, action: "plan.created", clientId });
  revalidatePath(`/clients/${clientId}`);
  return { ok: true };
}

/** Adds a step drafted by the AI. Vetted-directory steps are verified; outside suggestions are not. */
export async function addAiPlanItem(
  clientId: string,
  item: { need: string; title: string; resourceId?: string | null; suggestion?: AiSuggestion },
): Promise<{ ok: boolean; error?: string }> {
  const { user } = await clientOr404(clientId);
  if (!NEED_KEYS.includes(item.need as (typeof NEED_KEYS)[number])) return { ok: false, error: "Unknown need." };
  const resourceId = item.resourceId && (await getResource(item.resourceId)) ? item.resourceId : null;
  const suggestion = item.suggestion
    ? {
        name: String(item.suggestion.name).slice(0, 200),
        offers: String(item.suggestion.offers).slice(0, 1000),
        contact: String(item.suggestion.contact).slice(0, 300),
        location: String(item.suggestion.location).slice(0, 300),
        sourceUrl: /^https?:\/\//.test(item.suggestion.sourceUrl ?? "") ? String(item.suggestion.sourceUrl).slice(0, 500) : undefined,
        why: String(item.suggestion.why).slice(0, 1000),
      }
    : undefined;
  await db.insert(schema.planItems).values({
    clientId,
    createdById: user.id,
    need: item.need,
    resourceId,
    bodyEnc: encryptPlanBody({ title: String(item.title).slice(0, 500), suggestion }),
    aiSuggested: true,
    verified: !suggestion,
  });
  await touch(clientId);
  await audit({ userId: user.id, action: "plan.created_from_ai", clientId, detail: { verified: !suggestion } });
  revalidatePath(`/clients/${clientId}`);
  revalidatePath(`/clients/${clientId}/plan`);
  return { ok: true };
}

export async function updatePlanItem(form: FormData) {
  const itemId = String(form.get("itemId"));
  const item = await db.query.planItems.findFirst({ where: eq(schema.planItems.id, itemId) });
  if (!item) notFound();
  const { user } = await clientOr404(item.clientId);
  const intent = String(form.get("intent"));
  if (intent === "status") {
    const status = String(form.get("status"));
    if (!PLAN_STATUSES.some((s) => s.key === status)) return;
    await db
      .update(schema.planItems)
      .set({ status: status as typeof item.status, statusChangedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.planItems.id, itemId));
  } else if (intent === "verify") {
    // Case manager confirms they checked an AI suggestion (called, visited the site, etc.).
    const body = decryptPlanBody(item.bodyEnc);
    const note = String(form.get("verifyNote") ?? "").trim().slice(0, 500);
    await db
      .update(schema.planItems)
      .set({
        verified: true,
        bodyEnc: encryptPlanBody({ ...body, details: [body.details, note && `Verified: ${note}`].filter(Boolean).join("\n") || undefined }),
        updatedAt: new Date(),
      })
      .where(eq(schema.planItems.id, itemId));
  } else if (intent === "delete") {
    await db.delete(schema.planItems).where(eq(schema.planItems.id, itemId));
  } else return;
  await touch(item.clientId);
  await audit({ userId: user.id, action: `plan.${intent}`, clientId: item.clientId });
  for (const path of [`/clients/${item.clientId}`, `/clients/${item.clientId}/plan`, "/dashboard"]) revalidatePath(path);
}

/** Saves the order the case manager arranged Up next in (first id = top). */
export async function reorderUpNext(clientId: string, ids: string[]): Promise<{ ok: boolean }> {
  const { user } = await clientOr404(clientId);
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((i) => typeof i === "string" && /^[0-9a-f-]{36}$/i.test(i))) return { ok: false };
  const steps = await db
    .select({ id: schema.planItems.id })
    .from(schema.planItems)
    .where(and(eq(schema.planItems.clientId, clientId), eq(schema.planItems.status, "todo")));
  const allowed = new Set(steps.map((s) => s.id));
  if (!ids.every((i) => allowed.has(i))) return { ok: false };
  await db.transaction(async (tx) => {
    for (const [position, id] of ids.entries()) {
      await tx.update(schema.planItems).set({ position }).where(eq(schema.planItems.id, id));
    }
  });
  await audit({ userId: user.id, action: "plan.reordered", clientId });
  for (const path of [`/clients/${clientId}`, "/dashboard"]) revalidatePath(path);
  return { ok: true };
}

/** "Reset order": back to the suggested order (due date first). */
export async function resetUpNextOrder(form: FormData) {
  const clientId = String(form.get("clientId") ?? "");
  const { user } = await clientOr404(clientId);
  await db.update(schema.planItems).set({ position: null }).where(eq(schema.planItems.clientId, clientId));
  await audit({ userId: user.id, action: "plan.reordered", clientId, detail: { reset: true } });
  for (const path of [`/clients/${clientId}`, "/dashboard"]) revalidatePath(path);
}

// ---------- AI ----------

export async function runAiPlanner(clientId: string, question: string): Promise<AiResult> {
  const { user, client } = await clientOr404(clientId);
  if (!aiEnabled()) return { ok: false, error: "The AI assistant is turned off for this site." };
  if (!(await rateLimit(`ai:${user.id}`, 20, 60 * 60_000))) return { ok: false, error: "AI limit reached for this hour." };
  if (matchingNeeds(client).length === 0) return { ok: false, error: "Add at least one need to the client profile first." };

  const p = client.profile;
  const profile: AiProfile = {
    county: client.county,
    needs: matchingNeeds(client),
    ageRange: p.ageRange ?? null,
    language: p.language ?? null,
    insurance: p.insurance ?? null,
    sleeping: p.sleeping ?? null,
    urgent: client.urgent,
    hasVehicle: !!p.hasVehicle,
    hasPets: !!p.hasPets,
    hasChildren: !!p.hasChildren,
  };
  const resources = await getActiveResources();
  const matches = matchResources(resources, { ...profile, city: client.city, ageRange: p.ageRange, language: p.language, insurance: p.insurance });
  const directory = resources.filter(
    (r) => !client.county || r.county === client.county || r.county === "Multi-county",
  );
  const cleanQuestion = redactIdentifiers(question.slice(0, 600), [p.firstName, p.lastName ?? "", displayName(p)]);

  // Audit what kind of data left the system, never the values themselves.
  await audit({
    userId: user.id,
    action: "ai.plan_requested",
    clientId,
    detail: { fields: Object.keys(profile), questionChars: cleanQuestion.length },
  });
  return draftPlanWithAi({ profile, matches, directory, question: cleanQuestion || undefined });
}
