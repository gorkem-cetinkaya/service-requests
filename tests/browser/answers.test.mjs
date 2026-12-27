// Whatever the server answers, the page doesn't claim more than it can know.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { CHOOSE_THIS, openForm, SAVE } from "./form.mjs";

const SAFE_TO_SEND_AGAIN = "Sayfayı yenilemeden, aynı bilgilerle yeniden gönderirseniz ikinci bir kayıt oluşmaz.";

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
  ["a 500 of the app", 500, { title: "Talebinizin kaydedildiğini doğrulayamadık. Aynı Idempotency-Key ve aynı bilgilerle yeniden gönderirseniz ikinci bir kayıt oluşmaz." }],
  ["a 502 of something in front of it, with a title of its own", 502, { title: "Bad gateway" }],
  ["a 201 without a valid id", 201, { requestId: "17" }],
  ["a 201 that breaks off", 201, '{"requestId":"0b1d3c52-6f0e-4a7b-9d2c-5e8f7a6b4c3d","crea'],
]) {
  test(`${what}: the page can't tell whether it was stored, but it can be sent again`, async () => {
    const requests = await form.answer("*/api/requests", status, body);
    await form.click(SAVE);
    const warning = await form.warning();
    assert.match(warning, /kaydedilip kaydedilmediğini doğrulayamıyoruz/);
    assert.equal(warning.split(SAFE_TO_SEND_AGAIN).length, 2); // said once
    assert.equal(await form.run(() => document.getElementById("name").value), "Deniz Örnek");
    assert.equal(await form.run(() => document.querySelectorAll("tr.saved").length), 0);

    await form.save();
    const [first, again] = form.keys(requests);
    assert.equal(again, first);
  });
}

test("a 4xx: nothing was stored, so the page only gives the reason", async () => {
  const title = "İstek gövdesi JSON olmalıdır (Content-Type: application/json).";
  await form.answer("*/api/requests", 415, { title });
  await form.click(SAVE);
  assert.equal(await form.warning(), title);
});
