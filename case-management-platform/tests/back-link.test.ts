import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFrom, withFrom } from "../src/lib/back-link";

const ID = "0f8b6a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

test("only a well-formed user id is accepted as `from`", () => {
  assert.equal(parseFrom(ID), ID);
  for (const bad of [undefined, "", "abc", "../dashboard", `${ID}x`, "https://example.org", ["x"]]) {
    assert.equal(parseFrom(bad), null);
  }
});

test("`from` is added before the #fragment and after any query", () => {
  assert.equal(withFrom("/clients/1", ID), `/clients/1?from=${ID}`);
  assert.equal(withFrom("/clients/1#add-step", ID), `/clients/1?from=${ID}#add-step`);
  assert.equal(withFrom("/clients/1?log=1#log", ID), `/clients/1?log=1&from=${ID}#log`);
});

test("links are unchanged without `from`", () => {
  assert.equal(withFrom("/clients/1?log=1#log", null), "/clients/1?log=1#log");
  assert.equal(withFrom("/clients/1", undefined), "/clients/1");
});
