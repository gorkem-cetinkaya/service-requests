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

const put = (field, text) => form.run((field, text) => void (document.getElementById(field).value = text), field, text);
const savedNumbers = () => form.run(() => [...document.querySelectorAll(".saved .request-id")].map((cell) => cell.textContent));

test("the same request keeps its key until it is confirmed, another one gets its own", async () => {
  const requests = await form.answer(API, 500, {});
  for (const text of ["Kurgusal bir istek.", "Kurgusal bir istek.", " Kurgusal bir istek. ", "Başka bir istek.", "Kurgusal bir istek."]) {
    await put("description", text);
    await form.save();
  }

  const [first, again, withSpaces, other, afterTheOther] = form.keys(requests);
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.deepEqual([again, withSpaces, afterTheOther], [first, first, first]);
  assert.notEqual(other, first);
});

for (const [what, status, headers, warning] of [
  ["a 429", 429, { "Retry-After": "60" }, "Kısa sürede çok fazla talep gönderildi, bu gönderim işlenmedi. Lütfen yaklaşık 60 saniye bekleyin. Sayfayı yenilemeden aynı bilgilerle tekrar deneyin."],
  ["a 429 that doesn't say how long", 429, {}, "Kısa sürede çok fazla talep gönderildi, bu gönderim işlenmedi. Lütfen biraz bekleyin. Sayfayı yenilemeden aynı bilgilerle tekrar deneyin."],
  ["a 413", 413, {}, "Bu gönderim boyut sınırını aştı. Açıklamayı kısaltırsanız yeni bir talep göndermiş olursunuz."],
]) {
  test(`${what} after an unclear answer: the page speaks of this try only and keeps the key`, async () => {
    const unclear = await form.answer(API, 500, {});
    await form.save();
    await form.answer(API, status, {}, headers);
    await form.save();
    assert.equal(await form.warning(), warning);

    const later = await form.answer(API, 500, {});
    await form.save();
    assert.deepEqual(form.keys(later), form.keys(unclear));
  });
}

test("no answer in time: the next try has the same key", async () => {
  // The page waits 30 seconds, the test doesn't.
  await form.run(() => {
    const wait = window.setTimeout;
    window.setTimeout = (end, ms) => wait(end, ms === 30_000 ? 300 : ms);
  });
  const requests = await form.neverAnswer(API);
  await form.save();
  assert.match(await form.warning(), /^Sunucudan 30 saniye içinde yanıt alınamadı.+ yeniden gönderirseniz ikinci bir kayıt oluşmaz\.$/);
  await form.save();
  const [first, again] = form.keys(requests);
  assert.equal(again, first);
});

test("once it is saved, the same text is a new request", async () => {
  const requests = await form.answer(API, 201, { requestId: "6f1d1c8e-0c55-4f0e-9d0b-2f6b1f0f6a11", createdAt: "2026-12-27T14:00:00Z" });
  await form.save();
  await form.fillIn();
  await form.click(CHOOSE_THIS);
  await form.save();

  const [first, second] = form.keys(requests);
  assert.equal(requests[0].postData, requests[1].postData);
  assert.notEqual(second, first);
});

test("with the real server: another request is saved in between, and the lost one still gets its first number", async () => {
  const lost = await form.loseTheNextAnswer(API);
  await form.save();
  await put("email", "deniz.baska@example.com");
  await form.save();

  await form.fillIn();
  await form.click(CHOOSE_THIS);
  await form.save();
  const [other, again] = await savedNumbers();
  assert.equal(again, lost[0].requestId);
  assert.notEqual(other, again);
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
