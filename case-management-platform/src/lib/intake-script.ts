import { z } from "zod";
import type { ClientProfile } from "./clients";
import { CITIES, CONTACT_TYPES, countyForCity, DISABILITY_ANSWERS, INSURANCE, INTAKE_NEEDS, LANGUAGES } from "./options";

// The standardized intake script care coordinators read with a new client.
// It asks every question on the guest request form (Google Form and /intake), in the same order
// and saving to the same profile fields, followed by care-coordination questions.
// Pure: no database or server imports, so the interactive script page can use it in the browser
// to show the case note it will save. The note is built only from what the coordinator typed or
// picked; questions left blank never appear in it.

export const ROI_ANSWERS = ["Yes, on file", "No", "Not sure"] as const;
export const HAS_DOC_ANSWERS = ["Has it", "Doesn't have it", "Not sure"] as const;
export const YES_NO_UNSURE = ["Yes", "No", "Not sure"] as const;
export const YES_NO = ["Yes", "No"] as const;
export const CONSENT_ANSWERS = ["Yes, agrees", "No"] as const;
export const AREA_CHOICES = CITIES.map((c) => c.city);
export const NEED_CHOICES = INTAKE_NEEDS.map((n) => n.label);

/** Same wording as CONSENT_TEXT in src/lib/intake.ts (checked by tests/intake-script.test.ts). */
export const SCRIPT_CONSENT_TEXT =
  "I agree that the outreach case management team may store this information securely and use it to contact me and connect me with services. Only the case management team can see it, and it is never sold. I can ask to see or delete my information at any time.";

/** Several choices picked at once are stored one per line. */
const MULTI_SEPARATOR = "\n";

type Choice = readonly string[];

export type ScriptField = {
  key: AnswerKey;
  label: string;
  type: "text" | "textarea" | "date" | "tel" | "email" | "choice" | "multi";
  choices?: Choice;
  /** Only ask this field when another answer is not one of these values. */
  showIf?: { key: AnswerKey; notIn: readonly string[] };
  /**
   * Health information that belongs in the client's Box folder: never sent to or saved in
   * ConnectCare and never in the case note. The script offers it to copy into Box instead.
   */
  boxOnly?: boolean;
};

export type ScriptStep = {
  key: string;
  title: string;
  /** What the coordinator says out loud. */
  say: string;
  /** Short tip for the coordinator, not read aloud. */
  tip?: string;
  /** "form": asked on the guest request form too. "care": care coordination, asked only here. "end": closing questions (on the request form too). */
  group: "form" | "care" | "end";
  fields: ScriptField[];
};

const ANSWER_KEY_LIST = [
  // Guest request form questions
  "language",
  "firstName",
  "lastName",
  "pronouns",
  "dateOfBirth",
  "phone",
  "email",
  "findMe",
  "contactTime",
  "urgentNeed",
  "helpToday",
  "needs",
  "lgbtqCare",
  "disability",
  "accessNeeds",
  "primaryCare",
  "pcpRoi",
  "area",
  // Care coordination
  "mailingAddress",
  "emergencyName",
  "emergencyRelationship",
  "emergencyPhone",
  "insurance",
  "insuranceMemberId",
  "pharmacyName",
  "pharmacyPhone",
  "pharmacyLocation",
  "pharmacyAddressOnFile",
  "pharmacyRoi",
  "hasOtherCaseManager",
  "otherCaseManagerName",
  "otherCaseManagerAgency",
  "otherCaseManagerPhone",
  "otherCaseManagerRoi",
  "medications",
  "allergies",
  "idCaliforniaId",
  "idSocialSecurityCard",
  "idBirthCertificate",
  // Last, as on the request form
  "otherInfo",
  "consent",
] as const;
export type AnswerKey = (typeof ANSWER_KEY_LIST)[number];
export type ScriptAnswers = Record<AnswerKey, string>;
export const ANSWER_KEYS: AnswerKey[] = [...ANSWER_KEY_LIST];

export const emptyAnswers = (): ScriptAnswers =>
  Object.fromEntries(ANSWER_KEYS.map((k) => [k, ""])) as ScriptAnswers;

const NO_OTHER_CM = { key: "hasOtherCaseManager", notIn: ["No"] } as const;

export const SCRIPT_STEPS: ScriptStep[] = [
  {
    key: "language",
    title: "Language",
    group: "form",
    say: "I'm going to ask you some questions so our team can help you and coordinate your care. You can skip any question. First, what language would you like us to use with you?",
    fields: [{ key: "language", label: "Preferred language", type: "choice", choices: LANGUAGES }],
  },
  {
    key: "name",
    title: "Name and pronouns",
    group: "form",
    say: "What is your name? And what are your pronouns?",
    fields: [
      { key: "firstName", label: "First name", type: "text" },
      { key: "lastName", label: "Last name", type: "text" },
      { key: "pronouns", label: "Pronouns", type: "text" },
    ],
  },
  {
    key: "dob",
    title: "Date of birth",
    group: "form",
    say: "What is your date of birth?",
    fields: [{ key: "dateOfBirth", label: "Date of birth", type: "date" }],
  },
  {
    key: "contact",
    title: "How to reach you",
    group: "form",
    say: "What is your phone number? Do you have an email? Where is the best place to find you? What time frame works best for a case manager to contact you?",
    fields: [
      { key: "phone", label: "Phone number", type: "tel" },
      { key: "email", label: "Email", type: "email" },
      { key: "findMe", label: "Best place to find them", type: "textarea" },
      { key: "contactTime", label: "Best time to contact", type: "text" },
    ],
  },
  {
    key: "needs",
    title: "Needs",
    group: "form",
    say: "What do you need most urgently? Do you need help today? What else can we help with?",
    tip: "Go through the list with them. Needs they chose on the request form are already selected; change any that aren't right.",
    fields: [
      { key: "urgentNeed", label: "Most urgent need", type: "textarea", boxOnly: true },
      { key: "helpToday", label: "Needs help today?", type: "choice", choices: YES_NO },
      { key: "needs", label: "Other needs", type: "multi", choices: NEED_CHOICES },
    ],
  },
  {
    key: "lgbtq",
    title: "LGBTQ+ affirming care",
    group: "form",
    say: "Would you like LGBTQ+ affirming care?",
    fields: [{ key: "lgbtqCare", label: "Would like LGBTQ+ affirming care?", type: "choice", choices: YES_NO, boxOnly: true }],
  },
  {
    key: "disability",
    title: "Disability and accommodations",
    group: "form",
    say: "Do you have a disability, or need any accommodations? If yes, what would help us support you?",
    fields: [
      { key: "disability", label: "Disability or accommodations?", type: "choice", choices: DISABILITY_ANSWERS, boxOnly: true },
      { key: "accessNeeds", label: "What would help us support them", type: "textarea", showIf: { key: "disability", notIn: ["No"] }, boxOnly: true },
    ],
  },
  {
    key: "pcp",
    title: "Primary care provider",
    group: "form",
    say: "If you have a primary care provider (PCP), what is their information?",
    fields: [
      { key: "primaryCare", label: "Primary care provider (PCP)", type: "textarea", boxOnly: true },
      { key: "pcpRoi", label: "Release of information (ROI) on file for PCP?", type: "choice", choices: ROI_ANSWERS, boxOnly: true },
    ],
  },
  {
    key: "area",
    title: "Area",
    group: "form",
    say: "Which area are you in?",
    fields: [{ key: "area", label: "Area", type: "choice", choices: AREA_CHOICES }],
  },
  {
    key: "mail",
    title: "Mailing address",
    group: "care",
    say: "Where can you get mail right now?",
    tip: "This can be a shelter, a P.O. box, a friend's address, or general delivery.",
    fields: [{ key: "mailingAddress", label: "Mailing address", type: "textarea" }],
  },
  {
    key: "emergency",
    title: "Emergency contact",
    group: "care",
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
    group: "care",
    say: "Do you have health insurance? If you have your card, can I see your member ID?",
    tip: "Insurance details and the member ID are health information: they go in the client's Box folder, not ConnectCare. You'll get them to copy at the end.",
    fields: [
      { key: "insurance", label: "Insurance", type: "choice", choices: INSURANCE, boxOnly: true },
      { key: "insuranceMemberId", label: "Member ID", type: "text", boxOnly: true },
    ],
  },
  {
    key: "pharmacy",
    title: "Pharmacy",
    group: "care",
    say: "Which pharmacy do you use to pick up medications? Do you know its phone number or where it is? What address does the pharmacy have on file for you?",
    tip: "An old address on file can hold up refills and mail.",
    fields: [
      { key: "pharmacyName", label: "Pharmacy name", type: "text", boxOnly: true },
      { key: "pharmacyPhone", label: "Pharmacy phone", type: "tel", boxOnly: true },
      { key: "pharmacyLocation", label: "Pharmacy location (its street address)", type: "text", boxOnly: true },
      { key: "pharmacyAddressOnFile", label: "Client's address on record at the pharmacy", type: "textarea", boxOnly: true },
      { key: "pharmacyRoi", label: "Release of information (ROI) on file for pharmacy?", type: "choice", choices: ROI_ANSWERS, boxOnly: true },
    ],
  },
  {
    key: "otherCm",
    title: "Other case manager",
    group: "care",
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
    group: "care",
    say: "What medications are you taking right now? Are you allergic to any medications or anything else?",
    fields: [
      { key: "medications", label: "Current medications", type: "textarea", boxOnly: true },
      { key: "allergies", label: "Allergies", type: "textarea", boxOnly: true },
    ],
  },
  {
    key: "ids",
    title: "ID documents",
    group: "care",
    say: "Do you have a California ID or driver's license? A Social Security card? A birth certificate?",
    fields: [
      { key: "idCaliforniaId", label: "California ID or driver's license", type: "choice", choices: HAS_DOC_ANSWERS },
      { key: "idSocialSecurityCard", label: "Social Security card", type: "choice", choices: HAS_DOC_ANSWERS },
      { key: "idBirthCertificate", label: "Birth certificate", type: "choice", choices: HAS_DOC_ANSWERS },
    ],
  },
  {
    key: "otherInfo",
    title: "Anything else",
    group: "end",
    say: "Is there anything else you'd like us to know?",
    fields: [{ key: "otherInfo", label: "Anything else they'd like us to know", type: "textarea", boxOnly: true }],
  },
  {
    key: "consent",
    title: "Consent",
    group: "end",
    say: `Before we finish, please listen and tell me if you agree: "${SCRIPT_CONSENT_TEXT}"`,
    tip: "Required to save, as on the request form.",
    fields: [{ key: "consent", label: "Consent", type: "choice", choices: CONSENT_ANSWERS }],
  },
];

export const GROUP_LABELS: Record<ScriptStep["group"], string> = {
  form: "Request form questions",
  care: "Care coordination",
  end: "Finishing up",
};

export const ALL_FIELDS: ScriptField[] = SCRIPT_STEPS.flatMap((s) => s.fields);

/** Answers that go in Box only (see ScriptField.boxOnly). */
export const BOX_ONLY_KEYS: AnswerKey[] = ALL_FIELDS.filter((f) => f.boxOnly).map((f) => f.key);

/** The answers without Box-only ones: what may be sent to and saved in ConnectCare. */
export function withoutBoxOnly(a: ScriptAnswers): ScriptAnswers {
  const out = { ...a };
  for (const k of BOX_ONLY_KEYS) out[k] = "";
  return out;
}

export const splitMulti = (v: string) => v.split(MULTI_SEPARATOR).map((s) => s.trim()).filter(Boolean);
export const joinMulti = (items: readonly string[]) => items.join(MULTI_SEPARATOR);

/** Whether a field applies, given the other answers (e.g. no other case manager → skip their details). */
export function fieldApplies(f: ScriptField, a: ScriptAnswers): boolean {
  return !f.showIf || !f.showIf.notIn.includes(a[f.showIf.key]);
}

/** Answers with blanks trimmed away, unknown choices dropped, and fields that don't apply cleared. */
export function cleanAnswers(a: Partial<ScriptAnswers>): ScriptAnswers {
  const out = emptyAnswers();
  for (const k of ANSWER_KEYS) out[k] = (a[k] ?? "").trim();
  for (const f of ALL_FIELDS) {
    if (f.type === "multi") {
      // Keep the list's order, so the same picks always read the same way.
      const picked = new Set(splitMulti(out[f.key]));
      out[f.key] = joinMulti(f.choices!.filter((c) => picked.has(c)));
    } else if (f.choices && out[f.key] && !f.choices.includes(out[f.key])) {
      out[f.key] = "";
    }
  }
  for (const f of ALL_FIELDS) if (!fieldApplies(f, out)) out[f.key] = "";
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

/** Same limits as the request form where the question is shared. */
const LIMITS: Partial<Record<AnswerKey, number>> = {
  firstName: 120,
  lastName: 120,
  pronouns: 40,
  phone: 40,
  email: 200,
  findMe: 600,
  urgentNeed: 2000,
  needs: 1000,
  accessNeeds: 1000,
  primaryCare: 1000,
  otherInfo: 1500,
  mailingAddress: 500,
  pharmacyAddressOnFile: 500,
  medications: 3000,
  allergies: 1000,
};

export function labelFor(k: AnswerKey): string {
  return ALL_FIELDS.find((f) => f.key === k)?.label ?? k;
}

/** Server-side check of submitted answers. */
export const ScriptAnswersSchema = z
  .object(
    Object.fromEntries(
      ANSWER_KEYS.map((k) => [k, z.string().max(LIMITS[k] ?? 200, `${labelFor(k)} is too long.`).optional()]),
    ) as Record<AnswerKey, z.ZodOptional<z.ZodString>>,
  )
  // Box-only answers are dropped even if a browser sends them: they are never stored here.
  .transform((a) => withoutBoxOnly(cleanAnswers(a)))
  .refine((a) => !a.dateOfBirth || validIsoDate(a.dateOfBirth), {
    message: "Date of birth: enter a real date in the past.",
    path: ["dateOfBirth"],
  })
  .refine((a) => !a.email || z.string().email().safeParse(a.email).success, {
    message: "That email doesn't look right.",
    path: ["email"],
  });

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

function display(f: ScriptField, v: string): string {
  if (f.type === "date") return formatDob(v);
  if (f.type === "multi") return splitMulti(v).join(", ");
  return v;
}

/**
 * The case note text. Contains only the coordinator's answers, grouped by step, plus the
 * coordinator's own extra notes if they wrote any. Steps with no answers are left out.
 */
export function buildCaseNote(
  answers: Partial<ScriptAnswers>,
  extra?: string,
  /** Only for a note that is itself going into Box (Box mode): include Box-only answers. */
  opts: { includeBoxOnly?: boolean } = {},
): string {
  const a = opts.includeBoxOnly ? cleanAnswers(answers) : withoutBoxOnly(cleanAnswers(answers));
  const sections: string[] = [];
  for (const step of SCRIPT_STEPS) {
    const lines = step.fields
      .filter((f) => fieldApplies(f, a) && a[f.key])
      .map((f) => `- ${f.label.replace(/\?$/, "")}: ${display(f, a[f.key])}`);
    if (lines.length) sections.push(`${step.title}\n${lines.join("\n")}`);
  }
  const extraText = extra?.trim();
  if (extraText) sections.push(`Coordinator notes\n${extraText}`);
  if (sections.length === 0) return "Intake script: no questions answered.";
  return ["Intake script", ...sections].join("\n\n");
}

/** Box-only answers, to copy into the client's Box folder. Empty when there are none. */
export function buildBoxText(answers: Partial<ScriptAnswers>): string {
  const a = cleanAnswers(answers);
  const sections: string[] = [];
  for (const step of SCRIPT_STEPS) {
    const lines = step.fields
      .filter((f) => f.boxOnly && fieldApplies(f, a) && a[f.key])
      .map((f) => `- ${f.label.replace(/\?$/, "")}: ${display(f, a[f.key])}`);
    if (lines.length) sections.push(`${step.title}\n${lines.join("\n")}`);
  }
  return sections.length ? ["Intake script: health information", ...sections].join("\n\n") : "";
}

// ---------- Mapping to and from the client record ----------

const BEST_TIME_PREFIX = "Best time to contact: ";

/** What the script starts from: the client's saved answers, whichever channel they came in through. */
export function answersFromClient(client: {
  clientCode: string;
  city: string | null;
  needs: string[];
  urgent: boolean;
  profile: ClientProfile;
}): ScriptAnswers {
  const p = client.profile;
  // The Google Form saves "where to find you" and "best time" together, as the script does below.
  const reachLines = (p.howToReach ?? "").split("\n");
  const timeLine = reachLines.find((l) => l.startsWith(BEST_TIME_PREFIX));
  // Old script answers may hold Box-only ones saved before they became Box only: never show those again.
  const stored = withoutBoxOnly(cleanAnswers((p.intakeScript?.answers ?? {}) as Partial<ScriptAnswers>));
  // Health answers already in the profile (from the request form) are shown so they can be confirmed and copied into Box.
  return cleanAnswers({
    ...Object.fromEntries(Object.entries(stored).filter(([, v]) => v)),
    language: p.language,
    firstName: p.firstName === client.clientCode ? "" : p.firstName,
    lastName: p.lastName,
    pronouns: p.pronouns,
    dateOfBirth: p.dateOfBirth,
    phone: p.phone,
    email: p.email,
    findMe: reachLines.filter((l) => l !== timeLine).join("\n"),
    contactTime: timeLine?.slice(BEST_TIME_PREFIX.length),
    urgentNeed: p.urgentDetails,
    // Only "Yes" is recorded by the request form; a non-urgent request may simply not have answered.
    helpToday: client.urgent ? "Yes" : "",
    needs: joinMulti(INTAKE_NEEDS.filter((n) => client.needs.includes(n.key)).map((n) => n.label)),
    lgbtqCare: p.lgbtqCare ? "Yes" : "",
    disability: p.disability,
    accessNeeds: p.accessNeeds,
    primaryCare: p.primaryCare,
    area: client.city ?? undefined,
    insurance: p.insurance,
    otherInfo: p.otherInfo,
    // Consent is asked fresh each time the script is done.
    consent: "",
  });
}

/** Script answers that are saved in a profile field of their own (shared with the request form). */
export const PROFILE_ANSWER_KEYS = [
  "language",
  "firstName",
  "lastName",
  "pronouns",
  "dateOfBirth",
  "phone",
  "email",
  "findMe",
  "contactTime",
  "urgentNeed",
  "helpToday",
  "needs",
  "lgbtqCare",
  "disability",
  "accessNeeds",
  "primaryCare",
  "area",
  "insurance",
  "otherInfo",
  "consent",
] as const satisfies readonly AnswerKey[];

/**
 * How saved answers change the client record. A blank answer keeps what was there, so skipping a
 * question never erases anything.
 */
export function applyAnswers(
  current: { city: string | null; county: string | null; needs: string[]; urgent: boolean; profile: ClientProfile },
  answers: ScriptAnswers,
) {
  // Health information never goes into ConnectCare, whatever the caller passes.
  const a = withoutBoxOnly(answers);
  const profile: ClientProfile = { ...current.profile };
  const setText = (key: keyof ClientProfile, v: string) => {
    if (v) (profile as Record<string, unknown>)[key] = v;
  };
  if (a.language) {
    profile.language = a.language;
    if (a.language !== "Other") profile.languageOther = undefined;
  }
  setText("firstName", a.firstName);
  setText("lastName", a.lastName);
  setText("pronouns", a.pronouns);
  setText("dateOfBirth", a.dateOfBirth);
  setText("phone", a.phone);
  setText("email", a.email);
  if (a.findMe || a.contactTime) {
    const before = answersFromClient({ clientCode: "", city: null, needs: [], urgent: false, profile: current.profile });
    const findMe = a.findMe || before.findMe;
    const time = a.contactTime || before.contactTime;
    profile.howToReach = [findMe, time && `${BEST_TIME_PREFIX}${time}`].filter(Boolean).join("\n");
  }
  setText("urgentDetails", a.urgentNeed);
  if (a.lgbtqCare) profile.lgbtqCare = a.lgbtqCare === "Yes";
  setText("disability", a.disability);
  setText("accessNeeds", a.accessNeeds);
  setText("primaryCare", a.primaryCare);
  setText("insurance", a.insurance);
  setText("otherInfo", a.otherInfo);

  const picked = splitMulti(a.needs);
  const needs = picked.length ? INTAKE_NEEDS.filter((n) => picked.includes(n.label)).map((n) => n.key as string) : current.needs;
  const city = a.area || current.city;
  return {
    profile,
    city,
    county: a.area ? countyForCity(a.area) : current.county,
    needs,
    urgent: a.helpToday ? a.helpToday === "Yes" : current.urgent,
  };
}
