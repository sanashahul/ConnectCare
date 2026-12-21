import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { phiInBox } from "@/lib/box";
import { displayName, getClientForUser } from "@/lib/clients";
import { answersFromClient } from "@/lib/intake-script";
import { markIntakeCopiedToBox, saveIntakeScript } from "./actions";
import { IntakeScript } from "./script";
import { parseFrom, withFrom } from "@/lib/back-link";

export default async function IntakeScriptPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { id } = await params;
  const from = parseFrom((await searchParams).from);
  const user = await requireUser();
  const client = await getClientForUser(user, id);
  if (!client) notFound();
  const p = client.profile;
  // Box mode, or this client's HIPAA information was moved to Box: the script still guides the
  // conversation, but nothing is saved here. The coordinator copies the note into Box.
  const copyOnly = phiInBox() || !!p.healthInBox;

  // Start from what the app already knows, whichever channel the client came in through.
  const defaults = answersFromClient(client);

  return (
    <div className="max-w-4xl">
      <PageHeader
        title={`Intake script: ${displayName(p)}`}
        subtitle={
          p.intakeScript
            ? `Last completed ${formatDate(p.intakeScript.completedAt)} by ${p.intakeScript.completedBy}. Answers start from what is saved for this client.`
            : "Read each question aloud and type the answer. Skip anything the client doesn't want to answer."
        }
        back={{ href: withFrom(`/clients/${id}`, from), label: "Back to client" }}
      />
      {copyOnly && (
        <p className="mb-4 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
          {phiInBox()
            ? "Box mode is on, so this app doesn't keep names or health details."
            : "This client's HIPAA information is kept in their Box folder."}{" "}
          Use the script to guide the conversation, then copy the finished note into their Box folder. Nothing you type here is
          saved. <Link href="/help/hipaa" className="underline">What counts as HIPAA information?</Link>
        </p>
      )}
      <IntakeScript defaults={defaults} copyOnly={copyOnly} action={saveIntakeScript.bind(null, id, from)}
        markCopied={markIntakeCopiedToBox.bind(null, id, from)}
        boxFolderUrl={client.boxFolderUrl} />
    </div>
  );
}
