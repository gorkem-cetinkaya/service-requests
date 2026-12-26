// When the last marked field is fixed, the warning goes. There are two ways to choose
// a service, the list and "Bunu seç" in the table, and both have to do that.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { CHOOSE_THIS, openForm, SAVE } from "./form.mjs";

const FIX_THE_MARKED_FIELDS = "Lütfen işaretli alanları düzeltin.";

let form;
before(async () => {
  form = await openForm();
});
after(() => form?.close());
beforeEach(async () => {
  await form.reload();
  await form.fillIn();
});

test("“Bunu seç” fixes the last marked field: the warning goes", async () => {
  await form.click(SAVE);
  assert.deepEqual(await form.state(), { warning: FIX_THE_MARKED_FIELDS, marked: ["service"], service: "", focused: "service" });

  await form.click(CHOOSE_THIS);
  assert.deepEqual(await form.state(), { warning: "", marked: [], service: "ai-triage", focused: "service" });
});

test("the list fixes the last marked field: the warning goes", async () => {
  await form.click(SAVE);
  assert.equal((await form.state()).warning, FIX_THE_MARKED_FIELDS);

  await form.run(() => {
    const list = document.getElementById("service");
    list.value = "ai-triage";
    list.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.deepEqual(await form.state(), { warning: "", marked: [], service: "ai-triage", focused: "service" });
});

test("another field is still marked: the warning stays", async () => {
  await form.click("#email");
  await form.write("@"); // one too many
  await form.click(SAVE);
  await form.click(CHOOSE_THIS);
  assert.deepEqual(await form.state(), { warning: FIX_THE_MARKED_FIELDS, marked: ["email"], service: "ai-triage", focused: "service" });
});

test("the server couldn't be reached: “Bunu seç” doesn't hide that", async () => {
  await form.click(CHOOSE_THIS);
  await form.click(SAVE);
  const lost = await form.warning();
  assert.match(lost, /^Sunucuya ulaşılamadı/);

  await form.click(CHOOSE_THIS);
  assert.deepEqual(await form.state(), { warning: lost, marked: [], service: "ai-triage", focused: "service" });
});

test("with the keyboard “Bunu seç” leads to the chosen service", async () => {
  await form.run((link) => document.querySelector(link).focus(), CHOOSE_THIS);
  await form.pressEnter();
  assert.deepEqual(await form.state(), { warning: "", marked: [], service: "ai-triage", focused: "service" });
});
