// The marked tab is the section in view, on every screen and at the end of the page.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openForm } from "./form.mjs";

let form;
before(async () => {
  form = await openForm();
});
after(() => form?.close());

/** Scroll events come with the next picture, so wait for two of them. */
const marked = () =>
  form.run(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve([...document.querySelectorAll(".tabs [aria-current]")].map((tab) => tab.hash))));
  }));

for (const [width, height] of [[375, 667], [768, 1024], [1440, 900], [2560, 1440]]) {
  test(`${width} × ${height}: a tab is marked after a click on it`, async () => {
    await form.resize(width, height);
    await form.reload();
    assert.deepEqual(await marked(), ["#talepler"]);
    for (const hash of ["#hizmetler", "#kurallar", "#hizmetler", "#talepler"]) {
      await form.click(`.tabs a[href="${hash}"]`);
      assert.deepEqual(await marked(), [hash]);
    }
  });

  test(`${width} × ${height}: scrolling marks the first tab at the top and the last one at the end`, async () => {
    await form.resize(width, height);
    await form.reload();
    if (await form.run(() => document.documentElement.scrollHeight <= innerHeight)) return; // all of it is in view
    await form.run(() => scrollTo(0, document.documentElement.scrollHeight));
    assert.deepEqual(await marked(), ["#kurallar"]);
    await form.run(() => scrollTo(0, 0));
    assert.deepEqual(await marked(), ["#talepler"]);
  });
}
