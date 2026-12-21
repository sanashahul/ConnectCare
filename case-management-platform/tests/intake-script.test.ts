import assert from "node:assert/strict";
import { test } from "node:test";
import { stripIdentifying } from "../src/lib/box";
import { readFileSync } from "node:fs";
import { CONSENT_TEXT } from "../src/lib/intake";
import {
  ALL_FIELDS,
  answersFromClient,
  applyAnswers,
  BOX_ONLY_KEYS,
  buildBoxText,
  ANSWER_KEYS,
  buildCaseNote,
  cleanAnswers,
  emptyAnswers,
  formatDob,
  SCRIPT_CONSENT_TEXT,
  SCRIPT_STEPS,
  ScriptAnswersSchema,
} from "../src/lib/intake-script";

test("every answer has exactly one question in the script", () => {
  assert.deepEqual([...ALL_FIELDS.map((f) => f.key)].sort(), [...ANSWER_KEYS].sort());
});

test("the case note contains only what was entered", () => {
  const note = buildCaseNote({
    firstName: "Test",
    lastName: "Person",
    dateOfBirth: "1980-02-03",
    mailingAddress: "Example Shelter",
    idCaliforniaId: "Not sure",
  });
  assert.equal(
    note,
    [
      "Intake script",
      "Name and pronouns\n- First name: Test\n- Last name: Person",
      "Date of birth\n- Date of birth: 02/03/1980",
      "Mailing address\n- Mailing address: Example Shelter",
      "ID documents\n- California ID or driver's license: Not sure",
    ].join("\n\n"),
  );
  // Skipped questions leave no trace: no headings, labels, or placeholders.
  for (const word of ["Emergency", "Insurance", "Pharmacy", "Medications", "Other case manager", "Unknown", "N/A"]) {
    assert.ok(!note.includes(word), `note should not mention ${word}`);
  }
});

test("an empty script says so instead of inventing anything", () => {
  assert.equal(buildCaseNote(emptyAnswers()), "Intake script: no questions answered.");
  assert.equal(buildCaseNote({ mailingAddress: "   " }), "Intake script: no questions answered.");
});

test("the coordinator's own notes are added under their own heading", () => {
  assert.equal(buildCaseNote({}, "  Prefers mornings.  "), "Intake script\n\nCoordinator notes\nPrefers mornings.");
});

test("other case manager details are dropped when the client has none", () => {
  const a = cleanAnswers({ hasOtherCaseManager: "No", otherCaseManagerName: "Leftover" });
  assert.equal(a.otherCaseManagerName, "");
  assert.ok(!buildCaseNote(a).includes("Leftover"));
  assert.ok(buildCaseNote({ hasOtherCaseManager: "Yes", otherCaseManagerName: "Sam" }).includes("- Name: Sam"));
});

test("choice answers outside the list are ignored", () => {
  assert.equal(cleanAnswers({ insurance: "Made up plan", pcpRoi: "Maybe" }).insurance, "");
  assert.equal(cleanAnswers({ pcpRoi: "Maybe" }).pcpRoi, "");
});

test("the server rejects bad dates and over-long answers", () => {
  assert.equal(ScriptAnswersSchema.safeParse({ dateOfBirth: "2999-01-01" }).success, false);
  assert.equal(ScriptAnswersSchema.safeParse({ dateOfBirth: "1980-02-30" }).success, false);
  assert.equal(ScriptAnswersSchema.safeParse({ emergencyName: "x".repeat(201) }).success, false);
  const ok = ScriptAnswersSchema.safeParse({ dateOfBirth: "1980-02-03", emergencyName: " A " });
  assert.ok(ok.success && ok.data.emergencyName === "A");
});

test("date of birth is shown without time zone shifts", () => {
  assert.equal(formatDob("2000-01-01"), "01/01/2000");
});

test("Box mode drops the intake script answers from the profile", () => {
  const stripped = stripIdentifying({
    firstName: "Test",
    intakeScript: { answers: { pharmacyName: "Example Pharmacy" }, completedAt: "2026-12-21T00:00:00Z", completedBy: "Staff" },
  });
  assert.equal(stripped.intakeScript, undefined);
});

test("the script asks every Google Form question", () => {
  const code = readFileSync(new URL("../google-apps-script/Code.gs", import.meta.url), "utf8");
  const q = code.slice(code.indexOf("var Q = {"), code.indexOf("};", code.indexOf("var Q = {")));
  const formKeys = [...q.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
  // Form question key -> the script answers that cover it.
  const covered: Record<string, string[] | "n/a"> = {
    name: ["firstName", "lastName"],
    pronouns: ["pronouns"],
    dob: ["dateOfBirth"],
    email: ["email"],
    contact: ["findMe", "contactTime"], // older forms asked this as one question
    phone: ["phone"],
    findMe: ["findMe"],
    contactTime: ["contactTime"],
    volunteer: "n/a", // who helped fill out the form: the coordinator is the author of the note
    language: ["language"],
    urgentNeed: ["urgentNeed"],
    helpToday: ["helpToday"],
    needs: ["needs"],
    lgbtqCare: ["lgbtqCare"],
    disability: ["disability"],
    accessNeeds: ["accessNeeds"],
    pcp: ["primaryCare"],
    area: ["area"],
    otherInfo: ["otherInfo"],
    consent: ["consent"],
  };
  const scriptKeys = new Set(ALL_FIELDS.map((f) => f.key as string));
  for (const k of formKeys) {
    assert.ok(k in covered, `Google Form question "${k}" is not mapped to the intake script`);
    const c = covered[k];
    if (c !== "n/a") for (const key of c) assert.ok(scriptKeys.has(key), `script has no "${key}" field`);
  }
});

test("request form questions come first, in a group of their own", () => {
  const groups = SCRIPT_STEPS.map((s) => s.group);
  assert.equal(groups[0], "form");
  assert.ok(groups.includes("care"));
});

test("consent wording matches the request form", () => {
  assert.equal(SCRIPT_CONSENT_TEXT, CONSENT_TEXT);
});

const googleClient = {
  clientCode: "CC-TEST1",
  city: "San Jose",
  county: "Santa Clara",
  needs: ["food", "medical"],
  urgent: true,
  profile: {
    firstName: "Test",
    howToReach: "Near the library\nBest time to contact: Mornings",
    primaryCare: "Example Clinic",
    lgbtqCare: true,
    phone: "555-0100",
  },
};

test("the script starts from what the request form saved", () => {
  const a = answersFromClient(googleClient);
  assert.equal(a.firstName, "Test");
  assert.equal(a.findMe, "Near the library");
  assert.equal(a.contactTime, "Mornings");
  assert.equal(a.area, "San Jose");
  assert.equal(a.helpToday, "Yes");
  assert.equal(a.lgbtqCare, "Yes");
  assert.equal(a.needs, "Medical care\nFood"); // in the list's order
  assert.equal(a.consent, ""); // asked fresh every time
});

test("saving writes to the same fields the request form fills in", () => {
  const a = cleanAnswers({
    ...answersFromClient(googleClient),
    contactTime: "Afternoons",
    needs: "Shelter tonight",
    helpToday: "No",
    area: "Redwood City",
    lgbtqCare: "No", // Box only: not written to the profile
    email: "test@example.org",
  });
  const next = applyAnswers(googleClient, a);
  assert.equal(next.profile.howToReach, "Near the library\nBest time to contact: Afternoons");
  assert.deepEqual(next.needs, ["shelter"]);
  assert.equal(next.urgent, false);
  assert.equal(next.city, "Redwood City");
  assert.equal(next.county, "San Mateo");
  assert.equal(next.profile.lgbtqCare, true); // unchanged: Box-only answers are never saved here
  assert.equal(next.profile.email, "test@example.org");
  assert.equal(next.profile.phone, "555-0100");
});

test("skipping questions never erases what was saved", () => {
  const next = applyAnswers(googleClient, emptyAnswers());
  assert.deepEqual(next.profile, googleClient.profile);
  assert.deepEqual(next.needs, googleClient.needs);
  assert.equal(next.urgent, true);
  assert.equal(next.city, "San Jose");
});

test("needs are listed by name in the note", () => {
  assert.ok(buildCaseNote({ needs: "Food\nMedical care" }).includes("- Other needs: Medical care, Food"));
});

test("the server rejects a bad email", () => {
  assert.equal(ScriptAnswersSchema.safeParse({ email: "not-an-email" }).success, false);
});

const HEALTH = {
  urgentNeed: "Example urgent need",
  lgbtqCare: "Yes",
  disability: "Yes",
  accessNeeds: "Example accommodation",
  primaryCare: "Example Clinic",
  pcpRoi: "Yes, on file",
  insurance: "Medi-Cal",
  insuranceMemberId: "12345678A",
  pharmacyName: "Example Pharmacy",
  pharmacyPhone: "555-0101",
  pharmacyLocation: "1 Example St",
  pharmacyAddressOnFile: "2 Old St",
  pharmacyRoi: "No",
  medications: "Example medication",
  allergies: "Example allergy",
  otherInfo: "Example detail",
};

test("health information is Box only: never saved here, never in the case note", () => {
  // The fields the app's HIPAA guide (/help/hipaa) says belong in Box.
  assert.deepEqual([...BOX_ONLY_KEYS].sort(), Object.keys(HEALTH).sort());
  const parsed = ScriptAnswersSchema.safeParse({ ...HEALTH, firstName: "Test" });
  assert.ok(parsed.success);
  for (const k of BOX_ONLY_KEYS) assert.equal(parsed.data[k], "", `${k} should be dropped by the server`);
  assert.equal(parsed.data.firstName, "Test");
  const note = buildCaseNote({ ...HEALTH, firstName: "Test" });
  for (const v of Object.values(HEALTH)) if (v.length > 3) assert.ok(!note.includes(v), `note should not contain "${v}"`);
  const box = buildBoxText(HEALTH);
  for (const v of Object.values(HEALTH)) assert.ok(box.includes(v), `Box text should contain "${v}"`);
  assert.ok(box.startsWith("Intake script: health information"));
  assert.equal(buildBoxText({ firstName: "Test" }), "");
});

test("saving never changes health answers already in the profile", () => {
  const next = applyAnswers(googleClient, cleanAnswers({ ...HEALTH, primaryCare: "Different Clinic" }));
  assert.equal(next.profile.primaryCare, "Example Clinic");
});

test("health answers from the request form are shown, to confirm and copy into Box", () => {
  const a = answersFromClient(googleClient);
  assert.equal(a.primaryCare, "Example Clinic");
  assert.ok(buildBoxText(a).includes("Example Clinic"));
});

test("a member ID saved before it became Box only is not shown again", () => {
  const a = answersFromClient({
    ...googleClient,
    profile: { ...googleClient.profile, intakeScript: { answers: { insuranceMemberId: "OLD1" }, completedAt: "", completedBy: "" } },
  });
  assert.equal(a.insuranceMemberId, "");
});

test("in Box mode the copied note can include the member ID, since all of it goes into Box", () => {
  assert.ok(buildCaseNote({ insuranceMemberId: "12345678A" }, undefined, { includeBoxOnly: true }).includes("Member ID: 12345678A"));
});
