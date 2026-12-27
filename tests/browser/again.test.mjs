// The visitor saves again because the answer didn't come. The page sends the same key with
// it, and the server answers with the row that is already there.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { CHOOSE_THIS, openForm } from "./form.mjs";

const API = "*/api/requests";

let form;
before(async () => {
  form = await openForm();
  await form.block(); // nothing is lost by itself here
});
after(() => form?.close());
beforeEach(async () => {
  await form.reload();
  await form.fillIn();
  await form.click(CHOOSE_THIS);
});

const describe = (text) => form.run((text) => void (document.getElementById("description").value = text), text);
const keys = (requests) => requests.map(({ headers }) => headers["Idempotency-Key"]);
const savedNumbers = () => form.run(() => [...document.querySelectorAll(".saved .request-id")].map((cell) => cell.textContent));

test("the same request keeps its key until it is confirmed, another one gets its own", async () => {
  const requests = await form.answer(API, 500, {});
  for (const text of ["Kurgusal bir istek.", "Kurgusal bir istek.", " Kurgusal bir istek. ", "Başka bir istek.", "Kurgusal bir istek."]) {
    await describe(text);
    await form.save();
  }

  const [first, again, withSpaces, other, afterTheOther] = keys(requests);
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.deepEqual([again, withSpaces, afterTheOther], [first, first, first]);
  assert.notEqual(other, first);
});

test("too many requests in between: the first try may have been saved, so the page doesn't deny it and keeps the key", async () => {
  const unclear = await form.answer(API, 500, {});
  await form.save();
  await form.answer(API, 429, {});
  await form.save();
  const warning = await form.warning();
  assert.match(warning, /^Kısa sürede çok fazla talep gönderildi, bu gönderim işlenmedi\./);
  assert.doesNotMatch(warning, /kaydedilmedi/);

  const later = await form.answer(API, 500, {});
  await form.save();
  assert.deepEqual(keys(later), keys(unclear));
});

test("once it is saved, the same text is a new request", async () => {
  const requests = await form.answer(API, 201, { requestId: "6f1d1c8e-0c55-4f0e-9d0b-2f6b1f0f6a11", createdAt: "2026-12-27T14:00:00Z" });
  await form.save();
  await form.fillIn();
  await form.click(CHOOSE_THIS);
  await form.save();

  const [first, second] = keys(requests);
  assert.equal(requests[0].postData, requests[1].postData);
  assert.notEqual(second, first);
});

test("with the real server: the answer gets lost, and saving again shows the number of the first try", async () => {
  const lost = await form.loseTheNextAnswer(API);
  await form.save();
  assert.match(await form.warning(), /^Sunucuya ulaşılamadı veya yanıt alınamadı.+ yeniden gönderirseniz ikinci bir kayıt oluşmaz\.$/);
  assert.deepEqual(await savedNumbers(), []);

  await form.save();
  assert.equal(lost.length, 1);
  assert.deepEqual(await savedNumbers(), [lost[0].requestId]);
});
