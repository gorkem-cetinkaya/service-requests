// The form in a real Chrome, for the tests in this folder.
// They need Chrome and the running page (docker compose up). One of them saves a
// made-up request, the others never reach the server.
// Run from the repository root: node --test tests/browser/*.test.mjs
import { openChrome, until } from "./chrome.mjs";

export const SAVE = "#submit-button";
export const CHOOSE_THIS = 'a[data-service="ai-triage"]'; // "Bunu seç" in the table of services

const url = process.env.PAGE_URL ?? "http://localhost:8080/";
if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("These tests are for a page on this computer.");

export async function openForm() {
  const answers = () => fetch(url).then((response) => response.ok, () => false);
  await until(answers, `the page at ${url}, which "docker compose up --build --detach --wait" starts`);
  const page = await openChrome();
  await page.block("*/api/*");

  return {
    ...page,

    reload: () => page.open(url),

    /** Fills in everything except the service, which nobody has chosen yet. */
    async fillIn() {
      for (const [field, text] of [["#name", "Deniz Örnek"], ["#email", "deniz.ornek@example.com"], ["#description", "Kurgusal bir açıklama."]]) {
        await page.click(field);
        await page.write(text);
      }
    },

    /** Presses the button and waits until the page has dealt with the answer. */
    async save() {
      await page.click(SAVE);
      await until(() => page.run(() => !document.getElementById("submit-button").disabled), "an answer");
    },

    /** The key each of these requests was sent with. */
    keys: (requests) => requests.map(({ headers }) => headers["Idempotency-Key"]),

    state: () =>
      page.run(() => ({
        warning: document.getElementById("form-alert").textContent,
        marked: [...document.querySelectorAll("#request-form [aria-invalid]")].map((field) => field.name),
        service: document.getElementById("service").value,
        focused: document.activeElement.id,
      })),

    /** The warning, as soon as there is one. */
    warning: () => until(() => page.run(() => document.getElementById("form-alert").textContent), "a warning"),
  };
}
