import { asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, schema } from "@/db";
import { decryptJson, decryptString } from "./crypto";
import type { NoteSnapshot, NoteVersion } from "./note-history";
import type { Actor } from "./access";
import { MAX_ACTIONS, MAX_SUB_ITEMS } from "./check-in-limits";

// Supervisor check-ins with a case manager: what was discussed and the next action items.
// The same records, with no case manager (memberId null), are supervisor notes: meetings
// or anything else not about one case manager. Only supervisors see those.

/** Supervisors see everything; a case manager sees only check-ins with them, never supervisor notes. */
export function canViewCheckIns(actor: Actor, memberId: string | null): boolean {
  if (actor.role === "supervisor") return true;
  return actor.role === "case_manager" && memberId !== null && actor.id === memberId;
}

/** Either side can tick an action item off (or back on). */
export const canCompleteAction = canViewCheckIns;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ItemSchema = z.object({
  // A saved item's id when editing; null for a new item.
  id: z.string().optional().transform((v) => (v && UUID.test(v) ? v : null)),
  text: z.string().trim().max(500, "An action item is too long (500 characters max)."),
  dueDate: z.string().optional().transform((v) => (v && isoDate.test(v) ? v : null)),
});

export const CheckInSchema = z.object({
  checkInDate: z.string().regex(isoDate, "Pick a date."),
  topic: z.string().trim().max(200, "The topic is too long (200 characters max).").transform((v) => v || null),
  notes: z.string().trim().min(1, "Write your notes.").max(10_000, "The notes are too long."),
  actions: z
    .array(
      ItemSchema.extend({
        subItems: z
          .array(ItemSchema)
          .max(MAX_SUB_ITEMS, `Up to ${MAX_SUB_ITEMS} sub-items per action item.`)
          .transform((rows) => rows.filter((r) => r.text.length > 0)),
      }),
    )
    .max(MAX_ACTIONS, `Up to ${MAX_ACTIONS} action items.`)
    .superRefine((rows, ctx) => {
      if (rows.some((r) => r.text.length === 0 && r.subItems.some((s) => s.text.trim().length > 0))) {
        ctx.addIssue({ code: "custom", message: "An action item with sub-items needs its own text." });
      }
    })
    // Rows left blank are ignored.
    .transform((rows) => rows.filter((r) => r.text.length > 0)),
});
export type CheckInInput = z.infer<typeof CheckInSchema>;

/**
 * Reads the form: notes plus one actionId / actionText / actionDue / actionLevel set per
 * row. Level "1" rows are sub-items of the closest action item above them.
 */
export function readCheckInForm(form: FormData) {
  const ids = form.getAll("actionId").map(String);
  const texts = form.getAll("actionText").map(String);
  const dues = form.getAll("actionDue").map(String);
  const levels = form.getAll("actionLevel").map(String);
  const actions: { id?: string; text: string; dueDate?: string; subItems: { id?: string; text: string; dueDate?: string }[] }[] = [];
  texts.forEach((text, i) => {
    const row = { id: ids[i], text, dueDate: dues[i] };
    const parent = actions[actions.length - 1];
    if (levels[i] === "1" && parent) parent.subItems.push(row);
    else actions.push({ ...row, subItems: [] });
  });
  return CheckInSchema.safeParse({
    checkInDate: form.get("checkInDate"),
    topic: form.get("topic") ?? "",
    notes: form.get("notes") ?? "",
    actions,
  });
}

export type CheckInSubItem = { id: string; text: string; dueDate: string | null; doneAt: Date | null; doneBy: string | null };
export type CheckInAction = CheckInSubItem & { subItems: CheckInSubItem[] };
export type CheckIn = {
  id: string;
  checkInDate: string;
  topic: string | null;
  notes: string;
  /** The care coordinator it's with, or null for a supervisor-only note. */
  memberId: string | null;
  memberName: string | null;
  authorId: string;
  authorName: string;
  createdAt: Date;
  editedAt: Date | null;
  actions: CheckInAction[];
  /** Earlier versions, oldest first. Only loaded for supervisors (withHistory). */
  versions: NoteVersion[];
};

/**
 * Check-ins and supervisor notes, newest first, with their action items.
 * A member id gives that case manager's check-ins; null gives the supervisor-only notes;
 * "all" gives both (the supervisor Notes tab). Callers check canViewCheckIns first
 * ("all" and null are for supervisors only).
 */
export async function loadCheckIns(memberId: string | null | "all", { withHistory = false } = {}): Promise<CheckIn[]> {
  const member = alias(schema.users, "member");
  const base = db
    .select({ c: schema.checkIns, authorName: schema.users.name, memberName: member.name })
    .from(schema.checkIns)
    .innerJoin(schema.users, eq(schema.checkIns.authorId, schema.users.id))
    .leftJoin(member, eq(schema.checkIns.memberId, member.id));
  const filtered =
    memberId === "all"
      ? base
      : base.where(memberId === null ? isNull(schema.checkIns.memberId) : eq(schema.checkIns.memberId, memberId));
  const rows = await filtered.orderBy(desc(schema.checkIns.checkInDate), desc(schema.checkIns.createdAt));
  if (rows.length === 0) return [];
  const actionRows = await db
    .select({ a: schema.checkInActions, doneBy: schema.users.name })
    .from(schema.checkInActions)
    .leftJoin(schema.users, eq(schema.checkInActions.doneById, schema.users.id))
    .where(inArray(schema.checkInActions.checkInId, rows.map((r) => r.c.id)))
    .orderBy(asc(schema.checkInActions.position), asc(schema.checkInActions.createdAt));
  const byCheckIn = new Map<string, CheckInAction[]>();
  const byId = new Map<string, CheckInAction>();
  // Action items first, then their sub-items.
  for (const { a, doneBy } of [...actionRows].sort((x, y) => Number(!!x.a.parentId) - Number(!!y.a.parentId))) {
    const item = { id: a.id, text: decryptString(a.textEnc), dueDate: a.dueDate, doneAt: a.doneAt, doneBy };
    if (a.parentId) {
      byId.get(a.parentId)?.subItems.push(item);
      continue;
    }
    const full = { ...item, subItems: [] };
    byId.set(a.id, full);
    const list = byCheckIn.get(a.checkInId) ?? [];
    list.push(full);
    byCheckIn.set(a.checkInId, list);
  }
  // Edit history is for supervisors only: an earlier version may hold text that was
  // taken out before the note was shared with a coordinator.
  const byVersion = new Map<string, NoteVersion[]>();
  if (withHistory) {
    const editor = alias(schema.users, "editor");
    const versionRows = await db
      .select({ v: schema.checkInVersions, editedBy: editor.name })
      .from(schema.checkInVersions)
      .innerJoin(editor, eq(schema.checkInVersions.editedById, editor.id))
      .where(inArray(schema.checkInVersions.checkInId, rows.map((r) => r.c.id)))
      .orderBy(asc(schema.checkInVersions.editedAt));
    for (const { v, editedBy } of versionRows) {
      const list = byVersion.get(v.checkInId) ?? [];
      list.push({ editedAt: v.editedAt, editedBy, before: decryptJson<NoteSnapshot>(v.snapshotEnc) });
      byVersion.set(v.checkInId, list);
    }
  }
  return rows.map(({ c, authorName, memberName }) => ({
    id: c.id,
    checkInDate: c.checkInDate,
    topic: c.topicEnc ? decryptString(c.topicEnc) : null,
    notes: decryptString(c.notesEnc),
    authorId: c.authorId,
    authorName,
    memberId: c.memberId,
    memberName,
    createdAt: c.createdAt,
    editedAt: c.editedAt,
    actions: byCheckIn.get(c.id) ?? [],
    versions: byVersion.get(c.id) ?? [],
  }));
}

/** Action items not done yet, soonest due first (no due date last), with the date of the check-in they came from. */
export function openActions(checkIns: CheckIn[]): (CheckInAction & { checkInDate: string; memberName: string | null })[] {
  return checkIns
    .flatMap((c) => c.actions.filter((a) => !a.doneAt).map((a) => ({ ...a, checkInDate: c.checkInDate, memberName: c.memberName })))
    .sort((x, y) => (x.dueDate ?? "9999") .localeCompare(y.dueDate ?? "9999") || x.checkInDate.localeCompare(y.checkInDate));
}

/** A loaded check-in as a history snapshot (what's shown now). */
export function snapshotOf(c: CheckIn): NoteSnapshot {
  return {
    checkInDate: c.checkInDate,
    topic: c.topic,
    notes: c.notes,
    memberId: c.memberId,
    memberName: c.memberName,
    actions: c.actions.map((a) => ({
      text: a.text,
      dueDate: a.dueDate,
      subItems: a.subItems.map((s) => ({ text: s.text, dueDate: s.dueDate })),
    })),
  };
}
