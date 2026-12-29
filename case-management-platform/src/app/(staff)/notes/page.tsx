import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { Card, PageHeader } from "@/components/ui";
import { requireSupervisor } from "@/lib/auth";
import { loadCheckIns, type CheckIn } from "@/lib/check-ins";
import { todayIso } from "@/lib/followups";
import { addSupervisorNote } from "../check-ins/actions";
import { CheckInHistory, OpenActionItems } from "../check-ins/check-ins";
import { NewNote } from "../check-ins/forms";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Every supervisor note in one place: check-ins with a care coordinator (they see those
 * on their Home too) and supervisor-only notes. Supervisors only.
 */
export default async function SupervisorNotesPage({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const supervisor = await requireSupervisor();
  const today = todayIso();
  const [all, members] = await Promise.all([
    loadCheckIns("all", { withHistory: true }),
    db
      .select({ id: schema.users.id, name: schema.users.name })
      .from(schema.users)
      .where(and(eq(schema.users.role, "case_manager"), eq(schema.users.active, true)))
      .orderBy(asc(schema.users.name)),
  ]);

  // Filter: everything, supervisor-only notes, or one coordinator's check-ins.
  const asked = (await searchParams).who ?? "";
  const who = asked === "none" || (UUID.test(asked) && members.some((m) => m.id === asked)) ? asked : "";
  const shown: CheckIn[] = who === "" ? all : all.filter((c) => (who === "none" ? c.memberId === null : c.memberId === who));
  const whoName = members.find((m) => m.id === who)?.name;
  const count = (id: string | null) => all.filter((c) => c.memberId === id).length;

  const filters = [
    { value: "", label: `All (${all.length})` },
    { value: "none", label: `Supervisors only (${count(null)})` },
    ...members.map((m) => ({ value: m.id, label: `${m.name} (${count(m.id)})` })),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supervisor notes"
        subtitle="All your notes in one place: check-ins with a care coordinator (they see those on their Home) and notes only supervisors can see, like team meetings."
      />
      <nav aria-label="Show notes for" className="flex flex-wrap gap-2 text-sm">
        {filters.map((f) => (
          <Link
            key={f.value || "all"}
            href={f.value ? `/notes?who=${f.value}` : "/notes"}
            aria-current={who === f.value ? "page" : undefined}
            className={`rounded-full border px-3 py-1 ${who === f.value ? "border-brand-600 bg-brand-50 font-semibold text-brand-800" : "border-stone-300 text-stone-700 hover:bg-stone-100"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {/* The notes get the wide column, so reading and editing happen there. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={whoName ? `Notes with ${whoName}` : who === "none" ? "Supervisor-only notes" : "Notes"}>
            <div className="mb-5">
              {/* key: switching the filter starts a fresh form with that coordinator picked. */}
              <NewNote
                key={who}
                label="Write a note"
                savedText="Note saved."
                action={addSupervisorNote}
                members={members}
                defaultMemberId={UUID.test(who) ? who : ""}
              />
            </div>
            <CheckInHistory checkIns={shown} today={today} viewerId={supervisor.id} kind="note" showWith={!UUID.test(who)} members={members} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Open action items">
            <OpenActionItems checkIns={shown} today={today} kind="note" showWith={!UUID.test(who)} />
          </Card>
        </div>
      </div>
    </div>
  );
}
