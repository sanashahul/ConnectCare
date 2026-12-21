import { z } from "zod";
import { CONTACT_TYPES, INSURANCE } from "./options";

// The standardized intake script care coordinators read with a new client.
// Pure: no database or server imports, so the interactive script page can use it in the browser
// to show the case note it will save. The note is built only from what the coordinator typed or
// picked; questions left blank never appear in it.

export const ROI_ANSWERS = ["Yes, on file", "No", "Not sure"] as const;
export const HAS_DOC_ANSWERS = ["Has it", "Doesn't have it", "Not sure"] as const;
export const YES_NO_UNSURE = ["Yes", "No", "Not sure"] as const;

type Choice = readonly string[];

export type ScriptField = {
  key: AnswerKey;
  label: string;
  type: "text" | "textarea" | "date" | "tel" | "choice";
  choices?: Choice;
  /** Only ask this field when another answer has one of these values. */
  showIf?: { key: AnswerKey; notIn: readonly string[] };
};

export type ScriptStep = {
  key: string;
  title: string;
  /** What the coordinator says out loud. */
  say: string;
  /** Short tip for the coordinator, not read aloud. */
  tip?: string;
  fields: ScriptField[];
};

const answerShape = {
  firstName: z.string(),
  lastName: z.string(),
  dateOfBirth: z.string(),
  mailingAddress: z.string(),
  emergencyName: z.string(),
  emergencyRelationship: z.string(),
  emergencyPhone: z.string(),
  insurance: z.string(),
  insuranceMemberId: z.string(),
  primaryCare: z.string(),
  pcpRoi: z.string(),
  pharmacyName: z.string(),
  pharmacyPhone: z.string(),
  pharmacyLocation: z.string(),
  pharmacyAddressOnFile: z.string(),
  pharmacyRoi: z.string(),
  hasOtherCaseManager: z.string(),
  otherCaseManagerName: z.string(),
  otherCaseManagerAgency: z.string(),
  otherCaseManagerPhone: z.string(),
  otherCaseManagerRoi: z.string(),
  medications: z.string(),
  allergies: z.string(),
  idCaliforniaId: z.string(),
  idSocialSecurityCard: z.string(),
  idBirthCertificate: z.string(),
};
export type AnswerKey = keyof typeof answerShape;
export type ScriptAnswers = Record<AnswerKey, string>;
export const ANSWER_KEYS = Object.keys(answerShape) as AnswerKey[];

export const emptyAnswers = (): ScriptAnswers =>
  Object.fromEntries(ANSWER_KEYS.map((k) => [k, ""])) as ScriptAnswers;

const NO_OTHER_CM = { key: "hasOtherCaseManager", notIn: ["No"] } as const;

export const SCRIPT_STEPS: ScriptStep[] = [
  {
    key: "name",
    title: "Name",
    say: "I'm going to ask you some questions so our team can coordinate your care. You can skip any question. First, what is your first and last name?",
    fields: [
      { key: "firstName", label: "First name", type: "text" },
      { key: "lastName", label: "Last name", type: "text" },
    ],
  },
  {
    key: "dob",
    title: "Date of birth",
    say: "What is your date of birth?",
    fields: [{ key: "dateOfBirth", label: "Date of birth", type: "date" }],
  },
  {
    key: "mail",
    title: "Mailing address",
    say: "Where can you get mail right now?",
    tip: "This can be a shelter, a P.O. box, a friend's address, or general delivery.",
    fields: [{ key: "mailingAddress", label: "Mailing address", type: "textarea" }],
  },
  {
    key: "emergency",
    title: "Emergency contact",
    say: "Is there someone we can contact in an emergency? What is their name, how do you know them, and what is their phone number?",
    fields: [
      { key: "emergencyName", label: "Name", type: "text" },
      { key: "emergencyRelationship", label: "Relationship", type: "text" },
      { key: "emergencyPhone", label: "Phone", type: "tel" },
    ],
  },
  {
    key: "insurance",
    title: "Insurance",
    say: "Do you have health insurance? If you have your card, can I see your member ID?",
    fields: [
      { key: "insurance", label: "Insurance", type: "choice", choices: INSURANCE },
      { key: "insuranceMemberId", label: "Member ID", type: "text" },
    ],
  },
  {
    key: "pcp",
    title: "Primary care provider",
    say: "Do you have a regular doctor or clinic? Who is it?",
    fields: [
      { key: "primaryCare", label: "Primary care provider (PCP) and clinic", type: "textarea" },
      { key: "pcpRoi", label: "Release of information (ROI) on file for PCP?", type: "choice", choices: ROI_ANSWERS },
    ],
  },
  {
    key: "pharmacy",
    title: "Pharmacy",
    say: "Which pharmacy do you use to pick up medications? Do you know its phone number or where it is? What address does the pharmacy have on file for you?",
    tip: "An old address on file can hold up refills and mail.",
    fields: [
      { key: "pharmacyName", label: "Pharmacy name", type: "text" },
      { key: "pharmacyPhone", label: "Pharmacy phone", type: "tel" },
      { key: "pharmacyLocation", label: "Pharmacy location (its street address)", type: "text" },
      { key: "pharmacyAddressOnFile", label: "Client's address on record at the pharmacy", type: "textarea" },
      { key: "pharmacyRoi", label: "Release of information (ROI) on file for pharmacy?", type: "choice", choices: ROI_ANSWERS },
    ],
  },
  {
    key: "otherCm",
    title: "Other case manager",
    say: "Do you have another case manager, for example through the county, a shelter, or your health plan? What is their name, where do they work, and how do we reach them?",
    fields: [
      { key: "hasOtherCaseManager", label: "Has another case manager?", type: "choice", choices: YES_NO_UNSURE },
      { key: "otherCaseManagerName", label: "Name", type: "text", showIf: NO_OTHER_CM },
      { key: "otherCaseManagerAgency", label: "Agency", type: "text", showIf: NO_OTHER_CM },
      { key: "otherCaseManagerPhone", label: "Phone", type: "tel", showIf: NO_OTHER_CM },
      {
        key: "otherCaseManagerRoi",
        label: "Release of information (ROI) on file for this case manager?",
        type: "choice",
        choices: ROI_ANSWERS,
        showIf: NO_OTHER_CM,
      },
    ],
  },
  {
    key: "meds",
    title: "Medications and allergies",
    say: "What medications are you taking right now? Are you allergic to any medications or anything else?",
    fields: [
      { key: "medications", label: "Current medications", type: "textarea" },
      { key: "allergies", label: "Allergies", type: "textarea" },
    ],
  },
  {
    key: "ids",
    title: "ID documents",
    say: "Do you have a California ID or driver's license? A Social Security card? A birth certificate?",
    fields: [
      { key: "idCaliforniaId", label: "California ID or driver's license", type: "choice", choices: HAS_DOC_ANSWERS },
      { key: "idSocialSecurityCard", label: "Social Security card", type: "choice", choices: HAS_DOC_ANSWERS },
      { key: "idBirthCertificate", label: "Birth certificate", type: "choice", choices: HAS_DOC_ANSWERS },
    ],
  },
];

export const ALL_FIELDS: ScriptField[] = SCRIPT_STEPS.flatMap((s) => s.fields);

/** Whether a field applies, given the other answers (e.g. no other case manager → skip their details). */
export function fieldApplies(f: ScriptField, a: ScriptAnswers): boolean {
  return !f.showIf || !f.showIf.notIn.includes(a[f.showIf.key]);
}

/** Answers with blanks trimmed away and fields that don't apply cleared. */
export function cleanAnswers(a: Partial<ScriptAnswers>): ScriptAnswers {
  const out = emptyAnswers();
  for (const k of ANSWER_KEYS) out[k] = (a[k] ?? "").trim();
  for (const f of ALL_FIELDS) {
    if (f.choices && out[f.key] && !f.choices.includes(out[f.key])) out[f.key] = "";
    if (!fieldApplies(f, out)) out[f.key] = "";
  }
  return out;
}

export function answeredCount(step: ScriptStep, a: ScriptAnswers): number {
  return step.fields.filter((f) => fieldApplies(f, a) && a[f.key].trim()).length;
}

function validIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && d.getTime() <= Date.now() && v >= "1900-01-01";
}

const LIMITS: Partial<Record<AnswerKey, number>> = {
  mailingAddress: 500,
  primaryCare: 1000,
  pharmacyAddressOnFile: 500,
  medications: 3000,
  allergies: 1000,
};

/** Server-side check of submitted answers. */
export const ScriptAnswersSchema = z
  .object(
    Object.fromEntries(
      ANSWER_KEYS.map((k) => [k, z.string().max(LIMITS[k] ?? 200, `${labelFor(k)} is too long.`).optional()]),
    ) as Record<AnswerKey, z.ZodOptional<z.ZodString>>,
  )
  .transform((a) => cleanAnswers(a))
  .refine((a) => !a.dateOfBirth || validIsoDate(a.dateOfBirth), {
    message: "Date of birth: enter a real date in the past.",
    path: ["dateOfBirth"],
  });

export function labelFor(k: AnswerKey): string {
  return ALL_FIELDS.find((f) => f.key === k)?.label ?? k;
}

/** Contact details for the case note the script turns into. */
export const ScriptNoteSchema = z.object({
  contactDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date of this conversation."),
  contactType: z.enum(CONTACT_TYPES.map((c) => c.key) as [string, ...string[]], { message: "Pick how you talked with them." }),
  where: z.string().trim().max(300).optional().transform((v) => v || undefined),
  extra: z.string().trim().max(5000).optional().transform((v) => v || undefined),
  followUpDate: z
    .string()
    .optional()
    .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)),
});

/** "1980-02-03" → "02/03/1980". Plain string work, so no time zone can shift the day. */
export function formatDob(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : iso;
}

/**
 * The case note text. Contains only the coordinator's answers, grouped by step, plus the
 * coordinator's own extra notes if they wrote any. Steps with no answers are left out.
 */
export function buildCaseNote(answers: Partial<ScriptAnswers>, extra?: string): string {
  const a = cleanAnswers(answers);
  const sections: string[] = [];
  for (const step of SCRIPT_STEPS) {
    const lines = step.fields
      .filter((f) => fieldApplies(f, a) && a[f.key])
      .map((f) => `- ${f.label.replace(/\?$/, "")}: ${f.key === "dateOfBirth" ? formatDob(a[f.key]) : a[f.key]}`);
    if (lines.length) sections.push(`${step.title}\n${lines.join("\n")}`);
  }
  const extraText = extra?.trim();
  if (extraText) sections.push(`Coordinator notes\n${extraText}`);
  if (sections.length === 0) return "Intake script: no questions answered.";
  return ["Intake script", ...sections].join("\n\n");
}
