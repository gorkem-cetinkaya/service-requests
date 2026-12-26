// Tests that the hand-filled rows on the page tell the truth: a cell marked as
// wrong must be one the form would really reject, and the others must pass.
// Run from the repository root: node --test tests/client/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../../src/ServiceRequests.Web/wwwroot/validation.js";

const html = readFileSync(new URL("../../src/ServiceRequests.Web/wwwroot/index.html", import.meta.url), "utf8");
const [, body] = html.match(/<tbody id="records"[^>]*>(.*?)<\/tbody>/s);

// Columns A to F: received, name, email, service, description, request id.
const rows = [...body.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(([, row]) =>
  [...row.matchAll(/<td([^>]*)>(.*?)<\/td>/gs)].map(([, attributes, content]) => ({
    isMarked: attributes.includes("flawed"),
    value: content.replace(/<span class="remark">.*?<\/span>/s, "").trim(),
  })),
);

const valid = { name: "Deniz Örnek", email: "deniz.ornek@example.com", service: "ai-triage", description: "Kurgusal açıklama." };

test("the page shows three hand-filled rows of six cells", () => {
  assert.deepEqual(rows.map((row) => row.length), [6, 6, 6]);
});

for (const [index, field] of [[1, "name"], [2, "email"], [4, "description"]]) {
  test(`${field}: marked cells are rejected, the others are accepted`, () => {
    for (const row of rows) {
      const { isMarked, value } = row[index];
      assert.equal(field in validate({ ...valid, [field]: value }), isMarked, `${field}: ${JSON.stringify(value)}`);
    }
  });
}

test("free text in the service column is never one of the codes", () => {
  for (const row of rows) assert.ok("service" in validate({ ...valid, service: row[3].value }));
});
