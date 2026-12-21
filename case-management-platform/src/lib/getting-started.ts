import { and, inArray } from "drizzle-orm";
import { db, schema } from "@/db";

// A short checklist for each newly assigned client, so a new case manager knows where to start.

export const GETTING_STARTED_STEPS = [
  // The intake script covers first contact and confirming needs.
  { key: "intake", label: "Do the intake script" },
  { key: "plan", label: "Add 1 to 3 plan steps" },
  { key: "printed", label: "Print their resource sheet" },
] as const;
export type GettingStartedKey = (typeof GETTING_STARTED_STEPS)[number]["key"];

/** Audit actions that mean the intake script was done: saved here, or copied into Box (Box mode). */
export const INTAKE_DONE_ACTIONS = ["client.intake_script_completed", "client.intake_script_copied_to_box"];

/** Shown for this long after a client is assigned; older clients don't get the checklist. */
export const GETTING_STARTED_DAYS = 30;

export type GettingStarted = { done: Record<GettingStartedKey, boolean>; count: number; next?: GettingStartedKey };

export function summarize(done: Record<GettingStartedKey, boolean>): GettingStarted {
  const count = GETTING_STARTED_STEPS.filter((s) => done[s.key]).length;
  return { done, count, next: GETTING_STARTED_STEPS.find((s) => !done[s.key])?.key };
}

/** Whether a client should show the checklist: recently assigned and not finished. */
export function showGettingStarted(client: { assignedAt: Date | null }, g: GettingStarted | undefined, now = new Date()): boolean {
  if (!g || g.count === GETTING_STARTED_STEPS.length || !client.assignedAt) return false;
  return now.getTime() - client.assignedAt.getTime() < GETTING_STARTED_DAYS * 86_400_000;
}

export async function gettingStartedFor(clients: { id: string }[]): Promise<Map<string, GettingStarted>> {
  const out = new Map<string, GettingStarted>();
  if (clients.length === 0) return out;
  const ids = clients.map((c) => c.id);
  const auditFor = (actions: string[]) =>
    db
      .selectDistinct({ id: schema.auditLog.clientId })
      .from(schema.auditLog)
      .where(and(inArray(schema.auditLog.clientId, ids), inArray(schema.auditLog.action, actions)));
  const [intake, plan, printed] = await Promise.all([
    auditFor(INTAKE_DONE_ACTIONS),
    db.selectDistinct({ id: schema.planItems.clientId }).from(schema.planItems).where(inArray(schema.planItems.clientId, ids)),
    auditFor(["client.printed"]),
  ]);
  const has = (rows: { id: string | null }[]) => new Set(rows.map((r) => r.id));
  const [intakeSet, planSet, printedSet] = [has(intake), has(plan), has(printed)];
  for (const c of clients) {
    out.set(c.id, summarize({ intake: intakeSet.has(c.id), plan: planSet.has(c.id), printed: printedSet.has(c.id) }));
  }
  return out;
}
