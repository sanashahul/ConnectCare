import assert from "node:assert/strict";
import { test } from "node:test";
import { canCompleteAction, canViewCheckIns, openActions, readCheckInForm, type CheckIn } from "../src/lib/check-ins";

const CM = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("supervisors see every case manager's check-ins; a case manager sees only their own", () => {
  assert.equal(canViewCheckIns({ id: OTHER, role: "supervisor" }, CM), true);
  assert.equal(canViewCheckIns({ id: CM, role: "case_manager" }, CM), true);
  assert.equal(canViewCheckIns({ id: OTHER, role: "case_manager" }, CM), false);
  assert.equal(canViewCheckIns({ id: CM, role: "clinical_manager" }, CM), false);
});

test("either side can tick off an action item, nobody else", () => {
  assert.equal(canCompleteAction({ id: CM, role: "case_manager" }, CM), true);
  assert.equal(canCompleteAction({ id: OTHER, role: "supervisor" }, CM), true);
  assert.equal(canCompleteAction({ id: OTHER, role: "case_manager" }, CM), false);
});

function form(fields: [string, string][]) {
  const f = new FormData();
  for (const [k, v] of fields) f.append(k, v);
  return f;
}

test("blank action rows are skipped and due dates stay with their row", () => {
  const parsed = readCheckInForm(
    form([
      ["checkInDate", "2026-12-21"],
      ["notes", "Talked about caseload."],
      ["actionText", "Call the shelter"],
      ["actionDue", "2026-12-28"],
      ["actionText", "   "],
      ["actionDue", "2026-12-30"],
      ["actionText", "Update care plans"],
      ["actionDue", ""],
    ]),
  );
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.actions, [
    { id: null, text: "Call the shelter", dueDate: "2026-12-28", subItems: [] },
    { id: null, text: "Update care plans", dueDate: null, subItems: [] },
  ]);
});

test("a check-in needs a date and notes", () => {
  assert.equal(readCheckInForm(form([["checkInDate", ""], ["notes", "x"]])).success, false);
  assert.equal(readCheckInForm(form([["checkInDate", "2026-12-21"], ["notes", "  "]])).success, false);
});

test("open action items: not done, soonest due first, undated last", () => {
  const base = { topic: null, memberId: CM, memberName: "C", editedAt: null, versions: [], notes: "", authorId: CM, authorName: "S", createdAt: new Date() };
  const checkIns: CheckIn[] = [
    {
      ...base,
      id: "a",
      checkInDate: "2026-12-21",
      actions: [
        { id: "1", text: "No date", dueDate: null, doneAt: null, doneBy: null, subItems: [] },
        { id: "2", text: "Done already", dueDate: "2026-12-01", doneAt: new Date(), doneBy: "S", subItems: [] },
        { id: "3", text: "Later", dueDate: "2027-01-10", doneAt: null, doneBy: null, subItems: [] },
      ],
    },
    { ...base, id: "b", checkInDate: "2026-12-14", actions: [{ id: "4", text: "Sooner", dueDate: "2026-12-24", doneAt: null, doneBy: null, subItems: [] }] },
  ];
  assert.deepEqual(openActions(checkIns).map((a) => a.text), ["Sooner", "Later", "No date"]);
  assert.equal(openActions(checkIns)[0].checkInDate, "2026-12-14");
});

test("supervisor notes (no case manager) are for supervisors only", () => {
  assert.equal(canViewCheckIns({ id: OTHER, role: "supervisor" }, null), true);
  assert.equal(canViewCheckIns({ id: CM, role: "case_manager" }, null), false);
  assert.equal(canCompleteAction({ id: CM, role: "case_manager" }, null), false);
  assert.equal(canCompleteAction({ id: OTHER, role: "supervisor" }, null), true);
});

test("the topic is optional and trimmed", () => {
  const blank = readCheckInForm(form([["checkInDate", "2026-12-21"], ["notes", "Team meeting notes"], ["topic", "  "]]));
  assert.ok(blank.success);
  assert.equal(blank.data.topic, null);
  const missing = readCheckInForm(form([["checkInDate", "2026-12-21"], ["notes", "x"]]));
  assert.ok(missing.success);
  assert.equal(missing.data.topic, null);
  const given = readCheckInForm(form([["checkInDate", "2026-12-21"], ["notes", "x"], ["topic", " Team meeting "]]));
  assert.ok(given.success);
  assert.equal(given.data.topic, "Team meeting");
});

test("editing: saved item ids stay with their row; junk ids count as new items", () => {
  const SAVED = "33333333-3333-4333-8333-333333333333";
  const parsed = readCheckInForm(
    form([
      ["checkInDate", "2026-12-21"],
      ["notes", "Edited notes"],
      ["actionId", SAVED],
      ["actionText", "Call the shelter (updated)"],
      ["actionDue", "2026-12-30"],
      ["actionId", ""],
      ["actionText", "A new item"],
      ["actionDue", ""],
      ["actionId", "not-a-uuid"],
      ["actionText", "Another new item"],
      ["actionDue", ""],
      ["actionId", SAVED.replace("3", "4")],
      ["actionText", "  "],
      ["actionDue", ""],
    ]),
  );
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.actions, [
    { id: SAVED, text: "Call the shelter (updated)", dueDate: "2026-12-30", subItems: [] },
    { id: null, text: "A new item", dueDate: null, subItems: [] },
    { id: null, text: "Another new item", dueDate: null, subItems: [] },
  ]);
});

test("sub-items: level 1 rows belong to the action item above; blank sub-items are skipped", () => {
  const parsed = readCheckInForm(
    form([
      ["checkInDate", "2026-12-21"],
      ["notes", "x"],
      ["actionId", ""], ["actionLevel", "0"], ["actionText", "Find Alex a bed"], ["actionDue", "2027-01-05"],
      ["actionId", ""], ["actionLevel", "1"], ["actionText", "Call Here4You"], ["actionDue", "2027-01-02"],
      ["actionId", ""], ["actionLevel", "1"], ["actionText", "  "], ["actionDue", ""],
      ["actionId", ""], ["actionLevel", "1"], ["actionText", "Ask about pets"], ["actionDue", ""],
      ["actionId", ""], ["actionLevel", "0"], ["actionText", "Update care plans"], ["actionDue", ""],
    ]),
  );
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.actions, [
    {
      id: null,
      text: "Find Alex a bed",
      dueDate: "2027-01-05",
      subItems: [
        { id: null, text: "Call Here4You", dueDate: "2027-01-02" },
        { id: null, text: "Ask about pets", dueDate: null },
      ],
    },
    { id: null, text: "Update care plans", dueDate: null, subItems: [] },
  ]);
});

test("sub-items need a named action item, and are capped per item", () => {
  const orphan = readCheckInForm(
    form([
      ["checkInDate", "2026-12-21"], ["notes", "x"],
      ["actionId", ""], ["actionLevel", "0"], ["actionText", " "], ["actionDue", ""],
      ["actionId", ""], ["actionLevel", "1"], ["actionText", "A sub-item"], ["actionDue", ""],
    ]),
  );
  assert.equal(orphan.success, false);
  const rows: [string, string][] = [["checkInDate", "2026-12-21"], ["notes", "x"], ["actionId", ""], ["actionLevel", "0"], ["actionText", "Item"], ["actionDue", ""]];
  for (let i = 0; i < 11; i++) rows.push(["actionId", ""], ["actionLevel", "1"], ["actionText", `Sub ${i}`], ["actionDue", ""]);
  assert.equal(readCheckInForm(form(rows)).success, false);
});
