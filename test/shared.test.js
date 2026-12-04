const test = require("node:test");
const assert = require("node:assert");
const { run } = require("./sharedScenario.js");

const { log, phones, server } = run();
const at = (d, now) => log.find((l) => l.d === d && l.now === now);
const shop = (p) => p.shopping.map((i) => (i.done ? "✓" : "") + i.text);

test("shopping list: additions, ticks and removals reach every phone", () => {
  assert.deepEqual(shop(phones.A), ["✓Milk", "Jaggery"]);
  assert.deepEqual(shop(phones.B), ["✓Milk", "Jaggery"]);
  // C has no token: its own item stays on C, and it still gets everyone else's changes.
  assert.deepEqual(shop(phones.C), ["Curry leaves", "✓Milk", "Jaggery"]);
});

test("notes and favourites on Aayi's recipes travel both ways, removals too", () => {
  for (const p of [phones.A, phones.B, phones.C]) {
    assert.deepEqual(p.recipes["aayi's dal"].notes, []);
    assert.equal(p.recipes["aayi's dal"].fav, true);
  }
});

test("Aayi's recipes are only shared once edited, and then the correction reaches the others", () => {
  assert.equal(at("A", 1000).sent, "banana bread");
  assert.equal(at("B", 10000).sent, "aayi's dal,banana bread");
  for (const p of [phones.A, phones.B]) assert.deepEqual(p.recipes["aayi's dal"].recipe.ingredients, ["1 cup toor dal", "1 tsp turmeric"]);
});

test("a recipe and its edits reach the other phones; the photo and its removal too", () => {
  for (const p of [phones.A, phones.C]) {
    assert.deepEqual(p.recipes["banana bread"].recipe.ingredients, ["4 bananas"]);
    assert.equal(p.recipes["banana bread"].cover, null);
  }
});

test("the plan follows, and nothing is uploaded once all phones agree", () => {
  assert.deepEqual(phones.B.plan, []);
  assert.equal(at("A", 11000).uploaded, false);
  assert.equal(at("B", 12000).uploaded, false);
  assert.equal(at("B", 13000).uploaded, false);
  assert.equal(log.filter((l) => l.d === "C").some((l) => l.uploaded), false);
});

test("old removal markers are tidied away", () => {
  assert.equal(Object.values(server.shopping).some((e) => e.gone), false);
  assert.deepEqual(Object.keys(server.plan), []);
});

test("a recipe deleted on one phone stays deleted there, and stays on the others", () => {
  assert.equal(phones.B.recipes["banana bread"], undefined);
  assert.ok(phones.A.recipes["banana bread"].recipe);
});
