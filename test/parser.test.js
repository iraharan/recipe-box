// Same cases as the Android unit tests. Run: node --test web/test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const RB = require("../parser.js");

test("canonical names", () => {
  assert.equal(RB.canonical("Tomatoes"), "tomato");
  assert.equal(RB.canonical("Brinjals"), "eggplant");
  assert.equal(RB.canonical("coriander leaves"), "coriander leaf");
  assert.equal(RB.canonical("Cilantro"), "coriander leaf");
  assert.equal(RB.canonical("curd"), "yogurt");
  assert.equal(RB.canonical("garbanzo beans"), "chickpea");
  assert.equal(RB.canonical("green chillies"), "green chili");
});

test("ranking ignores staples and optional", () => {
  const items = [
    { recipeId: 1, item: "chicken" }, { recipeId: 1, item: "rice" }, { recipeId: 1, item: "salt" }, { recipeId: 1, item: "cream" },
    { recipeId: 2, item: "chicken" }, { recipeId: 2, item: "yogurt" }, { recipeId: 2, item: "mint", optional: true },
    { recipeId: 3, item: "flour" }, { recipeId: 3, item: "butter" },
  ];
  const r = RB.rank(items, ["chicken", "rice", "curd"]);
  assert.deepEqual(r.map((x) => x.recipeId), [2, 1]);
  assert.deepEqual(r[1].missing, ["cream"]);
  assert.deepEqual(RB.rank(items, ["chicken", "rice", "curd"], 0).map((x) => x.recipeId), [2]);
});

test("ingredient lines", () => {
  let i = RB.parseIngredient("1 1/2 cups plain flour, sifted");
  assert.equal(i.qty, 1.5); assert.equal(i.unit, "cup"); assert.equal(i.item, "all-purpose flour"); assert.equal(i.prep, "sifted");
  i = RB.parseIngredient("200g sugar"); assert.equal(i.qty, 200); assert.equal(i.unit, "g"); assert.equal(i.item, "sugar");
  assert.equal(RB.parseIngredient("2 T butter").unit, "tbsp");
  assert.equal(RB.parseIngredient("2 t salt").unit, "tsp");
  i = RB.parseIngredient("a pinch of salt"); assert.equal(i.qty, 1); assert.equal(i.unit, "pinch"); assert.equal(i.item, "salt");
  i = RB.parseIngredient("2-3 green chillies (optional)"); assert.equal(i.qty, 2); assert.ok(i.optional); assert.equal(i.item, "green chili");
  assert.equal(RB.parseIngredient("1/2 tea spn fenugreek seeds").item, "fenugreek seed");
});

test("recipe card with headers", () => {
  const lines = [{ text: "Amma's Chicken Curry", height: 60 }, ...[
    "Serves 4", "Prep time: 20 min", "Cooking time 1 hr 15 mins", "Ingredients",
    "1 kg chicken, cut into pieces", "2 large onions, sliced", "4 cloves garlic", "1 1/2 tsp chilli powder",
    "Salt to taste", "Curry leaves", "Method", "1. Heat oil in a pan and fry the onions", "until golden.",
    "2. Add garlic and curry leaves.", "3. Add chicken and simmer for 40 minutes.",
  ].map((text) => ({ text, height: 30 }))];
  const d = RB.parseRecipe(lines);
  assert.equal(d.title, "Amma's Chicken Curry");
  assert.equal(d.author, "Amma");
  assert.equal(d.servings, "4"); assert.equal(d.prepMinutes, "20"); assert.equal(d.cookMinutes, "75");
  assert.deepEqual(d.ingredients.map((i) => i.item), ["chicken", "onion", "garlic", "chili powder", "salt", "curry leaf"]);
  assert.equal(d.steps.length, 3);
  assert.equal(d.steps[0].text, "Heat oil in a pan and fry the onions until golden.");
});

test("your collections parse", () => {
  for (const f of ["recipes.json", "recipes2.json"]) {
    const p = path.join(__dirname, "../../import", f);
    if (!fs.existsSync(p)) continue;
    const drafts = RB.parseCollection(JSON.parse(fs.readFileSync(p, "utf8")));
    assert.ok(drafts.length > 200, f);
    assert.ok(drafts.every((d) => d.title && (d.ingredients.length || d.steps.length)));
  }
});

test("title case", () => {
  assert.equal(RB.titleCase("CHICKEN DRY DISH"), "Chicken Dry Dish");
  assert.equal(RB.titleCase("rogan josh"), "Rogan Josh");
  assert.equal(RB.titleCase("Urad-moong dal dosa"), "Urad-Moong Dal Dosa");
  assert.equal(RB.titleCase("RICE WITH PEAS AND  CARROT"), "Rice with Peas and Carrot");
  assert.equal(RB.titleCase("Aayi's  sweet (2)"), "Aayi's Sweet (2)");
});

test("scaling amounts", () => {
  assert.equal(RB.scaleLine("1 1/2 cups rice", 2), "3 cups rice");
  assert.equal(RB.scaleLine("½ tsp turmeric", 0.5), "¼ tsp turmeric");
  assert.equal(RB.scaleLine("3/4 cup milk", 2), "1½ cup milk");
  assert.equal(RB.scaleLine("2-3 green chillies", 2), "4–6 green chillies");
  assert.equal(RB.scaleLine("Salt to taste", 3), "Salt to taste");
  assert.equal(RB.scaleLine("Rice - 2 cups", 3), "Rice - 6 cups");
  assert.equal(RB.formatAmount(4 / 3), "1⅓");
});

test("spoken shopping list", () => {
  assert.deepEqual(RB.splitSpoken("add onions, two tomatoes and milk."), ["Onions", "Two tomatoes", "Milk"]);
  assert.deepEqual(RB.splitSpoken("buy 1 kg rice"), ["1 kg rice"]);
  assert.deepEqual(RB.splitSpoken("  "), []);
});

test("cooking times", () => {
  assert.deepEqual(RB.durations("Simmer for 10 minutes, stirring.").map((d) => d.seconds), [600]);
  assert.deepEqual(RB.durations("Fry 5-7 mins until golden").map((d) => d.seconds), [300]);
  assert.deepEqual(RB.durations("Bake 1.5 hours").map((d) => d.seconds), [5400]);
  assert.equal(RB.timeLabel(5400), "1 hr 30 min");
  assert.equal(RB.durations("Add 2 cups of water").length, 0);
  assert.equal(RB.clock(299), "04:59");
});

test("recipe of the day", () => {
  const now = 100 * 864e5;
  const list = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: "R" + (i + 1) }));
  const today = RB.recipeOfTheDay(list, 20000, now);
  assert.equal(RB.recipeOfTheDay(list, 20000, now), today);
  assert.ok(new Set([0, 1, 2, 3, 4, 5, 6].map((d) => RB.recipeOfTheDay(list, 20000 + d, now).id)).size > 3);
  const cooked = list.map((r) => (r.id === today.id ? { ...r, lastCooked: now - 1000 } : r));
  assert.notEqual(RB.recipeOfTheDay(cooked, 20000, now).id, today.id);
});

test("metric conversion", () => {
  assert.equal(RB.toMetric("2 cups milk"), "480 ml milk");
  assert.equal(RB.toMetric("1 lb chicken"), "450 g chicken");
  assert.equal(RB.toMetric("3 lbs mutton"), "1.4 kg mutton");
  assert.equal(RB.toMetric("1/2-3/4 cup water"), "120–180 ml water");
  assert.equal(RB.toMetric("Bake at 350°F for 30 min"), "Bake at 180°C for 30 min");
  assert.equal(RB.toMetric("Heat to 400 degrees F"), "Heat to 200°C");
  assert.equal(RB.toMetric("a 9-inch pan"), "a 23 cm pan");
  assert.equal(RB.toMetric("2 lbs. chicken"), "910 g chicken");
  assert.equal(RB.toMetric("2″ ginger"), "5 cm ginger");
  assert.equal(RB.toMetric("1 cupful of joy"), "1 cupful of joy");
  assert.ok(RB.hasImperial("4 oz butter"));
  assert.ok(!RB.hasImperial("200 g flour"));
});

test("smart shopping list", () => {
  assert.deepEqual(RB.mergeShopping(["2 onions", "Milk"], ["1 onion", "milk", "Two tomatoes"]), { list: ["3 onions", "Milk", "Two tomatoes"], added: 1 });
  assert.deepEqual(RB.mergeShopping(["✓ Rice"], ["rice"]), { list: ["Rice"], added: 1 });
  assert.equal(RB.aisle("3 onions"), "Vegetables & fruit");
  assert.equal(RB.aisle("Green chillies"), "Vegetables & fruit");
  assert.equal(RB.aisle("Red chilli powder"), "Spices & masalas");
  assert.equal(RB.aisle("1 l milk"), "Dairy & eggs");
  assert.equal(RB.aisle("500 g chicken"), "Meat & fish");
  assert.equal(RB.aisle("Toor dal"), "Rice, dals & flours");
  assert.equal(RB.aisle("Jeera"), "Spices & masalas");
  assert.equal(RB.aisle("3-4 chilies & salt"), "Vegetables & fruit");
  assert.equal(RB.aisle("Black pepper"), "Spices & masalas");
  assert.equal(RB.aisle("Foil"), "Other");
});

test("local names", () => {
  assert.equal(RB.canonical("jeera powder"), "cumin powder");
  assert.equal(RB.canonical("Tendli"), "ivy gourd");
  assert.equal(RB.canonical("kali mirch"), "black pepper");
  assert.equal(RB.canonical("chaas"), "buttermilk");
  assert.ok(RB.haveMatches("jeera", "cumin seeds"));
  assert.ok(RB.alternatives("jeera").includes("cumin"));
  assert.deepEqual(RB.alternatives("pizza"), ["pizza"]);
});

test("festivals", () => {
  const u = RB.upcomingFestival("2026-12-20");
  assert.equal(u.festival.name, "Christmas"); assert.equal(u.days, 5);
  assert.equal(RB.upcomingFestival("2027-10-20").festival.name, "Diwali");
  assert.equal(RB.upcomingFestival("2027-06-20"), null);
  const diwali = RB.FESTIVALS.find((f) => f.name === "Diwali");
  assert.ok(RB.suitsFestival(diwali, "Besan Ladoo"));
  assert.ok(RB.suitsFestival(diwali, "Anything", "diwali, guests"));
  assert.ok(!RB.suitsFestival(diwali, "Fish curry"));
});

test("veg, vegan and non-veg", () => {
  assert.equal(RB.dietOf("Chicken Hyderabadi", ["yogurt", "ginger"]), "Non-veg");
  assert.equal(RB.dietOf("Cake", ["flour", "egg"]), "Non-veg");
  assert.equal(RB.dietOf("Sangali Randhai", ["cat fish filet", "coconut"]), "Non-veg");
  assert.equal(RB.dietOf("Paneer tikka", ["paneer", "curd"]), "Veg");
  assert.equal(RB.dietOf("Eggless cake", ["flour", "butter"]), "Veg");
  assert.equal(RB.dietOf("Egg Plant Bhartha", ["egg plant", "coconut"]), "Vegan");
  assert.equal(RB.dietOf("Rajma Kolmbo", ["red kidney bean"]), "Vegan");
  assert.equal(RB.dietOf("Curry", ["coconut milk", "potato"]), "Vegan");
  assert.equal(RB.dietOf("Satay", ["peanut butter"]), "Vegan");
  assert.equal(RB.dietOf("Soup", []), null);
});

test("mixed numbers with a space before the fraction", () => {
  assert.equal(RB.toMetric("1 ¼ cup rice"), "300 ml rice");
  assert.equal(RB.toMetric("2 ½ lbs mutton"), "1.1 kg mutton");
});

test("typos and odd input never crash or show Infinity", () => {
  const odd = ["", "   ", "/", "1/", "1/0 cup rice", "1 1/0 cup rice", "-1 cup", "99999999999999999999 cups flour", "½", "1 ¼", "to taste",
    "🍅🍅 2 tomatoes", "1.5.5 cups", "3 cups" + " ".repeat(5000) + "x", "2 lbs".repeat(2000), "a".repeat(20000), "1 cup\tmilk"];
  const started = Date.now();
  for (const l of odd) {
    const out = [RB.toMetric(l), RB.scaleLine(l, 2), RB.aisle(l), JSON.stringify(RB.durations(l)), RB.dietOf(l, [l]),
      JSON.stringify(RB.parseIngredient(l)), JSON.stringify(RB.mergeShopping([l, "1 cup milk"], [l, l]))].join("|");
    assert.ok(!/Infinity|NaN/.test(out), l.slice(0, 20));
  }
  assert.ok(Date.now() - started < 3000);
});

test("Jain: vegetarian without onion, garlic or root vegetables", () => {
  assert.equal(RB.isJain("Aloo Gobi", ["cauliflower"]), false);
  assert.equal(RB.isJain("Dal", ["toor dal", "ghee", "dry ginger"]), true);
  assert.equal(RB.isJain("Raita", ["curd", "onion"]), false);
  assert.equal(RB.isJain("Corn", ["sweet corn", "butter"]), true);
  assert.equal(RB.isJain("Shakarkand", ["sweet potato"]), false);
  assert.equal(RB.isJain("Chicken", ["chicken"]), false);
  assert.equal(RB.isJain("Soup", []), false);
});
