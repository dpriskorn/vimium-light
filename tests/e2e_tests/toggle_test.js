import { assert, context, setup, should, teardown } from "../vendor/shoulda.js";
import * as e2e from "./harness.js";

async function markerCount(tab) {
  let count = 0;
  for (const frame of tab.page.frames()) {
    count += await frame.$$eval(".vimiumHintMarker", (els) => els.length).catch(() => 0);
  }
  return count;
}

context("per-tab toggle", () => {
  setup(e2e.setup);
  teardown(e2e.teardown);

  should("disables and re-enables Vimium with the toolbar action", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);

    assert.isTrue(await tab.toggleVimium());
    assert.equal(await tab.actionState(), {
      disabled: true,
      badgeText: "OFF",
      title: "Vimium light disabled on this tab — click to enable",
    });

    await tab.keys("j");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await tab.evaluate(() => scrollY), 0);
    assert.equal(await tab.hud(), null);

    assert.isFalse(await tab.toggleVimium());
    assert.equal(await tab.actionState(), {
      disabled: false,
      badgeText: "",
      title: "Vimium light — click to disable on this tab",
    });

    await tab.keys("j");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) > 0);
    assert.equal((await tab.hud())?.text, "j — scroll down");
  });

  should("passes keys through to the page while disabled", async ({ tab }) => {
    await tab.load(
      `<script>globalThis.seen = [];` +
        `addEventListener("keydown", (e) => globalThis.seen.push(e.key));</script>` +
        `<div style="height: 5000px">content</div>`,
    );
    await tab.toggleVimium();
    await tab.keys("j");
    assert.equal(await tab.evaluate(() => scrollY), 0);
    const seen = await tab.evaluate(() => globalThis.seen);
    assert.equal(seen.length, 1);
    assert.equal(seen[0], "j");
  });

  should("clears pending g feedback when disabled", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);
    await tab.keys("g");
    assert.equal((await tab.hud())?.text, "g … (gg: scroll to top)");
    await tab.toggleVimium();
    assert.equal(await tab.hud(), null);
  });

  should("cancels active hint mode in every frame when disabled", async ({ tab }) => {
    const frameSrc = tab.harness.server.addInlinePage(
      `<a href="/fixtures/link_destination.html" target="_top">in frame</a>`,
    );
    await tab.load(
      `<a href="/fixtures/link_destination.html">top</a><iframe src="${frameSrc}"></iframe>`,
    );
    await tab.keys("f");
    assert.equal(await markerCount(tab), 3);
    assert.isTrue((await tab.hud())?.text.includes("link hints"));

    assert.isTrue(await tab.toggleVimium());
    await tab.waitFor(async () => (await markerCount(tab)) == 0);
    await tab.waitFor(async () => (await tab.hud()) == null);

    await tab.keys("j");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await tab.evaluate(() => scrollY), 0);
  });

  should("persists the disabled state across reloads", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);
    assert.isTrue(await tab.toggleVimium());

    await tab.load(`<div style="height: 5000px">content</div>`);
    assert.equal((await tab.actionState()).badgeText, "OFF");
    await tab.keys("j");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await tab.evaluate(() => scrollY), 0);
    assert.equal(await tab.hud(), null);

    assert.isFalse(await tab.toggleVimium());
    await tab.keys("j");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) > 0);
    assert.equal((await tab.hud())?.text, "j — scroll down");
  });
});
