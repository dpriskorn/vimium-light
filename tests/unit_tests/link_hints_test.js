import "./test_helper.js";
import "../../lib/rect.js";
import "../../lib/dom_utils.js";
import "../../content_scripts/link_hints.js";

context("AlphabetHints", () => {
  should("generate unique, fixed-length hints", () => {
    const matcher = new globalThis.AlphabetHints();
    for (const count of [1, 2, 10, 20, 21, 100]) {
      const hints = matcher.hintStrings(count);
      assert.equal(hints.length, count);
      assert.equal(new Set(hints).size, count);
    }
  });

  should("match hints by typed prefix", () => {
    const matcher = new globalThis.AlphabetHints();
    const markers = ["sa", "sd", "fa"].map((hintString) => ({ hintString }));
    matcher.pushKeyChar("s");
    const { linksMatched } = matcher.getMatchingHints(markers);
    assert.equal(linksMatched.length, 2);
  });
});
