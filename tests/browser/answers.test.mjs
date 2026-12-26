// Whatever the server answers, the page doesn't claim more than it can know.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { CHOOSE_THIS, openForm, SAVE } from "./form.mjs";

const MAY_BE_STORED_TWICE = "Yeniden gönderirseniz ikinci bir kayıt oluşabilir.";

let form;
before(async () => {
  form = await openForm();
  await form.block(); // answered below instead
});
after(() => form?.close());
beforeEach(async () => {
  await form.reload();
  await form.fillIn();
  await form.click(CHOOSE_THIS);
});

for (const [what, status, body] of [
  ["a 500 of the app", 500, { title: "Talebinizin kaydedildiğini doğrulayamadık. Yeniden gönderirseniz ikinci bir kayıt oluşabilir." }],
  ["a 502 of something in front of it, with a title of its own", 502, { title: "Bad gateway" }],
  ["a 201 without a valid id", 201, { requestId: "17" }],
]) {
  test(`${what}: the request may be stored, and the page says so`, async () => {
    await form.answer("*/api/requests", status, body);
    await form.click(SAVE);
    assert.equal((await form.warning()).split(MAY_BE_STORED_TWICE).length, 2); // said once
    assert.equal(await form.run(() => document.getElementById("name").value), "Deniz Örnek");
    assert.equal(await form.run(() => document.querySelectorAll("tr.saved").length), 0);
  });
}

test("a 4xx: nothing was stored, so the page only gives the reason", async () => {
  const title = "İstek gövdesi JSON olmalıdır (Content-Type: application/json).";
  await form.answer("*/api/requests", 415, { title });
  await form.click(SAVE);
  assert.equal(await form.warning(), title);
});
