import assert from "node:assert/strict";
import { test } from "node:test";
import { stripIdentifying } from "../src/lib/box";
import {
  ALL_FIELDS,
  ANSWER_KEYS,
  buildCaseNote,
  cleanAnswers,
  emptyAnswers,
  formatDob,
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
    pharmacyName: "Example Pharmacy",
    pharmacyRoi: "Not sure",
  });
  assert.equal(
    note,
    [
      "Intake script",
      "Name\n- First name: Test\n- Last name: Person",
      "Date of birth\n- Date of birth: 02/03/1980",
      "Pharmacy\n- Pharmacy name: Example Pharmacy\n- Release of information (ROI) on file for pharmacy: Not sure",
    ].join("\n\n"),
  );
  // Skipped questions leave no trace: no headings, labels, or placeholders.
  for (const word of ["Mailing", "Emergency", "Insurance", "Medications", "ID documents", "Unknown", "N/A"]) {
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
  assert.equal(ScriptAnswersSchema.safeParse({ pharmacyName: "x".repeat(201) }).success, false);
  const ok = ScriptAnswersSchema.safeParse({ dateOfBirth: "1980-02-03", pharmacyName: " A " });
  assert.ok(ok.success && ok.data.pharmacyName === "A");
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
