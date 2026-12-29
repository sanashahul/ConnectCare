import assert from "node:assert/strict";
import { test } from "node:test";
import { actionChanges, buildHistory, changedFields, formatDateTime, wordDiff, type NoteSnapshot } from "../src/lib/note-history";

const base: NoteSnapshot = {
  checkInDate: "2026-12-21",
  topic: null,
  notes: "Talked about Alex and the shelter bed.",
  memberId: null,
  memberName: null,
  actions: [{ text: "Call the shelter", dueDate: null }],
};

test("changedFields names only what differs", () => {
  assert.deepEqual(changedFields(base, base), []);
  assert.deepEqual(changedFields(base, { ...base, topic: "Weekly" }), ["Topic"]);
  assert.deepEqual(
    changedFields(base, { ...base, checkInDate: "2026-12-22", memberId: "m", memberName: "Test", notes: "x", actions: [] }),
    ["Date", "Care coordinator", "Notes", "Action items"],
  );
  // A changed due date counts as an action item change.
  assert.deepEqual(changedFields(base, { ...base, actions: [{ text: "Call the shelter", dueDate: "2027-01-02" }] }), ["Action items"]);
  // Blank and missing topic are the same.
  assert.deepEqual(changedFields({ ...base, topic: "" }, base), []);
});

test("actionChanges lists removed and added items; a reworded item is both", () => {
  const after = { ...base, actions: [{ text: "Call the shelter today", dueDate: null }, { text: "New", dueDate: "2027-01-05" }] };
  assert.deepEqual(actionChanges(base, after), {
    removed: [{ text: "Call the shelter", dueDate: null }],
    added: [{ text: "Call the shelter today", dueDate: null }, { text: "New", dueDate: "2027-01-05" }],
  });
  assert.deepEqual(actionChanges(base, base), { removed: [], added: [] });
});

test("wordDiff marks only the changed words and rebuilds both texts", () => {
  const a = "Talked about Alex and the shelter bed.";
  const b = "Talked about Alex and the winter shelter bed today.";
  const parts = wordDiff(a, b);
  assert.equal(parts.filter((p) => p.type !== "add").map((p) => p.text).join(""), a);
  assert.equal(parts.filter((p) => p.type !== "del").map((p) => p.text).join(""), b);
  assert.deepEqual(parts.filter((p) => p.type !== "same").map((p) => [p.type, p.text.trim()]), [["add", "winter"], ["del", "bed."], ["add", "bed today."]]);
  assert.deepEqual(wordDiff("same", "same"), [{ type: "same", text: "same" }]);
  assert.deepEqual(wordDiff("", "new"), [{ type: "add", text: "new" }]);
});

test("buildHistory: the first saved version is the original; each edit runs to the next version or the current note", () => {
  const v2 = { ...base, notes: "Second" };
  const current = { ...base, notes: "Third" };
  const created = new Date("2026-12-21T18:00:00Z");
  const h = buildHistory(
    [
      { editedAt: new Date("2026-12-23T18:00:00Z"), editedBy: "B", before: v2 },
      { editedAt: new Date("2026-12-22T18:00:00Z"), editedBy: "A", before: base },
    ],
    current,
    created,
    "Author",
  );
  assert.equal(h.length, 3);
  assert.equal(h[0].kind, "original");
  assert.equal(h[0].kind === "original" && h[0].snapshot.notes, base.notes);
  assert.equal(h[0].by, "Author");
  assert.ok(h[1].kind === "edit" && h[1].by === "A" && h[1].after.notes === "Second");
  assert.ok(h[2].kind === "edit" && h[2].by === "B" && h[2].before.notes === "Second" && h[2].after.notes === "Third");
  assert.deepEqual(buildHistory([], current, created, "Author"), []);
});

test("times are shown in Pacific time", () => {
  assert.equal(formatDateTime(new Date("2026-12-29T23:04:00Z")), "Dec 29, 2026, 3:04 PM PT");
});

test("sub-item changes count as action item changes and read 'Item › sub-item'", () => {
  const withSub = { ...base, actions: [{ text: "Call the shelter", dueDate: null, subItems: [{ text: "Ask about beds", dueDate: null }] }] };
  // Versions saved before sub-items existed have no subItems field.
  assert.deepEqual(changedFields(base, { ...base, actions: [{ text: "Call the shelter", dueDate: null, subItems: [] }] }), []);
  assert.deepEqual(changedFields(base, withSub), ["Action items"]);
  assert.deepEqual(actionChanges(base, withSub), { removed: [], added: [{ text: "Call the shelter › Ask about beds", dueDate: null }] });
});
