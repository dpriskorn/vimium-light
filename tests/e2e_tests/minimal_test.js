import { assert, context, setup, should, teardown } from "../vendor/shoulda.js";
import * as e2e from "./harness.js";

context("minimal keys and status", () => {
  setup(e2e.setup);
  teardown(e2e.teardown);

  should("supports vertical and horizontal scrolling keys", async ({ tab }) => {
    await tab.load(
      `<div style="width: 5000px; height: 5000px">content</div>`,
    );

    await tab.keys("j");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) > 0);
    assert.equal((await tab.hud())?.text, "j — scroll down");

    await tab.keys("k");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) == 0);
    assert.equal((await tab.hud())?.text, "k — scroll up");

    await tab.keys("l");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollX)) > 0);
    assert.equal((await tab.hud())?.text, "l — scroll right");

    await tab.keys("h");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollX)) == 0);
    assert.equal((await tab.hud())?.text, "h — scroll left");

    await tab.keys("d");
    await tab.waitFor(async () => {
      const half = await tab.evaluate(() => innerHeight / 2);
      return (await tab.evaluate(() => scrollY)) >= half - 2;
    });
    assert.equal((await tab.hud())?.text, "d — half-page down");

    await tab.keys("u");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) == 0);
    assert.equal((await tab.hud())?.text, "u — half-page up");
  });

  should("supports gg and G", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);
    await tab.keys("G");
    await tab.waitFor(async () => {
      const max = await tab.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      return (await tab.evaluate(() => scrollY)) >= max - 1;
    });
    assert.equal((await tab.hud())?.text, "G — scroll to bottom");

    await tab.keys("gg");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) == 0);
    assert.equal((await tab.hud())?.text, "gg — scroll to top");
  });

  should("shows pending g feedback while waiting for the second g", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);
    await tab.keys("g");
    assert.equal((await tab.hud())?.text, "g … (gg: scroll to top)");
  });

  should("does not support count prefixes or other scrolling shortcuts", async ({ tab }) => {
    await tab.load(`<div style="width: 5000px; height: 5000px">content</div>`);
    await tab.keys("zH");
    await tab.keys("zL");
    await tab.keys("<c-e>");
    await tab.keys("<c-y>");
    assert.equal(await tab.evaluate(() => scrollY), 0);
    assert.equal(await tab.evaluate(() => scrollX), 0);
    assert.equal(await tab.hud(), null);

    await tab.keys("5j");
    await tab.waitFor(async () => (await tab.evaluate(() => scrollY)) > 0);
    // 5 is not a count prefix, so j only scrolls by a single step.
    assert.isTrue((await tab.evaluate(() => scrollY)) <= 61);
  });

  should(
    "auto-hides status after the timeout and resets the timer on repeated keys",
    async ({ tab }) => {
      await tab.load(`<div style="height: 5000px">content</div>`);
      await tab.keys("j");
      assert.equal((await tab.hud())?.text, "j — scroll down");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await tab.keys("k");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      assert.equal((await tab.hud())?.text, "k — scroll up");
      await tab.waitFor(async () => (await tab.hud()) == null, { timeoutMs: 2000 });
    },
  );

  should("ignores keys in editable elements", async ({ tab }) => {
    await tab.load(
      `<input id="input"><textarea id="textarea"></textarea>` +
        `<div id="editable" contenteditable="true"></div>` +
        `<div style="height: 5000px">content</div>`,
    );
    for (const selector of ["#input", "#textarea", "#editable"]) {
      await tab.evaluate((selector) => document.querySelector(selector).focus(), selector);
      await tab.keys("j");
      assert.equal(await tab.evaluate(() => scrollY), 0);
      assert.equal(await tab.hud(), null);
    }
  });

  should("ignores keys with ctrl, alt, or meta held", async ({ tab }) => {
    await tab.load(`<div style="height: 5000px">content</div>`);
    for (const sequence of ["<c-j>", "<a-j>", "<m-j>"]) {
      await tab.keys(sequence);
    }
    assert.equal(await tab.evaluate(() => scrollY), 0);
    assert.equal(await tab.hud(), null);
  });

  should("passes unhandled keys through to the page", async ({ tab }) => {
    await tab.load(
      `<script>globalThis.seen = [];` +
        `addEventListener("keydown", (e) => globalThis.seen.push(e.key));</script>` +
        `<div style="height: 5000px">content</div>`,
    );
    await tab.keys("x");
    await tab.keys("j");
    const seen = await tab.evaluate(() => globalThis.seen);
    assert.isTrue(seen.includes("x"));
    assert.isFalse(seen.includes("j"));
  });

  should("shows no links message and hides it", async ({ tab }) => {
    await tab.load(`<p>no links here</p>`);
    await tab.keys("f");
    await tab.waitFor(async () => (await tab.hud())?.text == "No links to select");
    await tab.waitFor(async () => (await tab.hud()) == null, { timeoutMs: 3000 });
  });

  should("keeps status visible while hint mode is active", async ({ tab }) => {
    await tab.load(`<a href="/fixtures/link_destination.html">target</a>`);
    await tab.keys("f");
    assert.isTrue((await tab.hintMarkers()).length > 0);
    await tab.waitFor(async () => (await tab.hud())?.text.includes("link hints"));
    await new Promise((resolve) => setTimeout(resolve, 2300));
    assert.isTrue((await tab.hud())?.text.includes("link hints"));
    assert.isTrue((await tab.hintMarkers()).length > 0);
    await tab.keys("<esc>");
    await tab.waitFor(async () => (await tab.hud()) == null);
  });

  should("cancels hint mode with Escape and removes markers", async ({ tab }) => {
    await tab.load(`<a href="/fixtures/link_destination.html">target</a>`);
    await tab.keys("f");
    assert.isTrue((await tab.hintMarkers()).length > 0);
    await tab.waitFor(async () => (await tab.hud())?.text.includes("link hints"));
    await tab.keys("<esc>");
    await tab.waitFor(async () => (await tab.hintMarkers()).length == 0);
    await tab.waitFor(async () => (await tab.hud()) == null);
    assert.isFalse(tab.url().endsWith("/fixtures/link_destination.html"));
  });

  should("shows Cancelled when cancelling hint mode with Backspace", async ({ tab }) => {
    await tab.load(`<a href="/fixtures/link_destination.html">target</a>`);
    await tab.keys("f");
    assert.isTrue((await tab.hintMarkers()).length > 0);
    await tab.keys("<backspace>");
    await tab.waitFor(async () => (await tab.hintMarkers()).length == 0);
    await tab.waitFor(async () => (await tab.hud())?.text == "Cancelled");
  });
});
