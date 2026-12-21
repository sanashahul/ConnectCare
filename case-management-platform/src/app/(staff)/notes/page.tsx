import { Card, PageHeader } from "@/components/ui";
import { requireSupervisor } from "@/lib/auth";
import { loadCheckIns } from "@/lib/check-ins";
import { todayIso } from "@/lib/followups";
import { addSupervisorNote } from "../check-ins/actions";
import { CheckInHistory, OpenActionItems } from "../check-ins/check-ins";
import { CheckInForm } from "../check-ins/forms";

export const dynamic = "force-dynamic";

/** Supervisor notes not tied to one case manager: meetings, planning, reminders. Supervisors only. */
export default async function SupervisorNotesPage() {
  const supervisor = await requireSupervisor();
  const today = todayIso();
  const notes = await loadCheckIns(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supervisor notes"
        subtitle="Notes that aren't about one care coordinator, like team meetings or planning. Only supervisors can see these. For notes from a check-in with one coordinator, use Team → View their Home."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Write a note" className="lg:col-span-2">
          <CheckInForm action={addSupervisorNote} />
        </Card>
        <div className="space-y-6">
          <Card title="Open action items">
            <OpenActionItems checkIns={notes} today={today} kind="note" />
          </Card>
          <Card title="Notes">
            <CheckInHistory checkIns={notes} today={today} viewerId={supervisor.id} kind="note" />
          </Card>
        </div>
      </div>
    </div>
  );
}
