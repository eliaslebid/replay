const test = require("node:test");
const assert = require("node:assert");
const Icons = require("../assets/js/icons.js");

test("every icon is path data on the 20-unit grid", () => {
  const names = Object.keys(Icons.PATHS);
  assert.ok(names.length >= 30);
  for (const n of names) {
    assert.match(Icons.PATHS[n], /^M[\d.\s-]/, n);
    assert.doesNotMatch(Icons.PATHS[n], /[<>"]/, n);
  }
  for (const n of ["chev", "check", "x", "undo", "redo", "camera", "sliders", "sun", "moon", "keys", "eye", "lock", "trash", "cal", "left", "right", "plus", "settings", "warn", "eyeoff", "more"]) assert.ok(Icons.PATHS[n], n);
});

test("svg() wraps a known icon and returns nothing for an unknown one", () => {
  assert.strictEqual(Icons.svg("x"), '<svg class="ic" viewBox="0 0 20 20" aria-hidden="true"><path d="' + Icons.PATHS.x + '"/></svg>');
  assert.strictEqual(Icons.svg("nope"), "");
  assert.strictEqual(Icons.svg("constructor"), "");
});
