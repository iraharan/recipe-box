/*
 * Recipe Box — recipe parsing and ingredient matching (port of the Android app's
 * Ingredients.kt, RecipeParser.kt, CollectionFormat.kt). Pure functions: runs in the browser and in Node tests.
 *
 * Draft shape: {isRecipe, title, author, servings, prepMinutes, cookMinutes, notes,
 *   cuisine, meal, diet, method (comma-separated strings), illegible: [string],
 *   ingredients: [{raw, item, qty, unit, prep, optional, confidence}], steps: [{text, confidence}]}
 */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ ingredient names

  const wordSynonyms = {
    chilli: "chili", chilly: "chili", chily: "chili", chile: "chili",
    leave: "leaf", // "leaves" singularises to "leave"
    yoghurt: "yogurt", aubergine: "eggplant", brinjal: "eggplant",
    courgette: "zucchini", prawn: "shrimp",
  };
  const synonyms = {
    cilantro: "coriander leaf", "fresh coriander": "coriander leaf", curd: "yogurt",
    capsicum: "bell pepper", maida: "all-purpose flour", "plain flour": "all-purpose flour",
    scallion: "spring onion", "green onion": "spring onion", garbanzo: "chickpea",
    "garbanzo bean": "chickpea", channa: "chickpea", "lady finger": "okra", bhindi: "okra",
    "double cream": "heavy cream", "whipping cream": "heavy cream", "caster sugar": "sugar",
    "granulated sugar": "sugar", "white sugar": "sugar", "corn flour": "cornstarch", cornflour: "cornstarch",
  };
  const staples = new Set(["salt", "water", "oil", "vegetable oil", "cooking oil", "sunflower oil",
    "sugar", "pepper", "black pepper", "ice"]);
  const singularExceptions = new Set(["molasses", "hummus", "couscous", "asparagus", "swiss",
    "lemongrass", "grass", "watercress", "cress"]);

  function singular(w) {
    if (singularExceptions.has(w)) return w;
    if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
    if (w.length > 4 && (w.endsWith("oes") || w.endsWith("ches") || w.endsWith("shes"))) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
    return w;
  }

  // Hindi, Marathi, Konkani and Kannada kitchen names (same table as the Android app's LocalNames.kt).
  const LOCAL_TABLE = `
coriander leaf|cilantro kothimbir kothambari
coriander|dhania dhaniya
cumin|jeera jira jeerige
turmeric|haldi arishina halad
mustard|rai mohari sasive
fenugreek|methi menthe
asafoetida|hing ingu
curry leaf|kadipatta karibevu kadhipatta
tamarind|imli chinch hunase
kokum|bhirand amsol
jaggery|gud gul bella godd
coconut|nariyal naral narl
ivy gourd|tendli tondli tindora tondekai
okra|bhindi bende
bitter gourd|karela karate
eggplant|brinjal aubergine baingan vaingan vangi badane
potato|aloo batata batate
onion|pyaz kanda piyav neerulli
garlic|lasun losun bellulli
ginger|adrak alle shunti
chili|chilli mirchi mirsang menasinakai
black pepper|miri menasu
yogurt|curd dahi mosaru
buttermilk|chaas majjige taak
ghee|tup tuppa
rice|chawal tandul akki
parboiled rice|ukde kusubalakki
poha|avalakki fov phovu
semolina|rava sooji suji
gram flour|besan
wheat flour|atta
chickpea|chana kadale
toor|tur togari arhar
moong|mung hesaru
urad|uddu udid
spinach|palak
cashew|kaju godambi
cardamom|elaichi elakki veldode
cinnamon|dalchini chakke
clove|lavang
jackfruit|phanas halasu ponsu
drumstick|shevga moringa nuggekai
colocasia|arbi taro kesu
bottle gourd|lauki dudhi sorekai
ridge gourd|turai dodka heerekai gosale
sesame|til ellu
peanut|shengdana kadlekai groundnut`;
  const LOCAL_GROUPS = LOCAL_TABLE.trim().split("\n").map((l) => { const [en, loc] = l.split("|"); return [en, ...loc.trim().split(" ")]; });
  const LOCAL_WORDS = Object.create(null);
  for (const g of LOCAL_GROUPS) for (const w of g.slice(1)) LOCAL_WORDS[w] = g[0];
  const LOCAL_PHRASES = { "kali mirch": "black pepper", "hari mirch": "chili", "lal mirch": "chili" };
  /** Every name for a search word: "jeera" -> [jeera, cumin, jira, jeerige]. */
  function alternatives(word) {
    const w = word.toLowerCase();
    const g = LOCAL_GROUPS.find((g) => g.includes(w) || (!g[0].includes(" ") && w.length >= 4 && g[0].startsWith(w)));
    return g ? [w, ...g.filter((x) => x !== w)] : [w];
  }

  function canonical(name) {
    const cleaned = String(name || "").toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, " ").trim()
      .split(/\s+/).filter(Boolean)
      .map((w) => { if (LOCAL_WORDS[w]) return LOCAL_WORDS[w]; const s = singular(w); return wordSynonyms[s] || LOCAL_WORDS[s] || s; })
      .join(" ");
    return synonyms[cleaned] || LOCAL_PHRASES[cleaned] || cleaned;
  }

  const isStaple = (item) => staples.has(canonical(item));

  /** "rice" matches "basmati rice"; word-level, not substring. */
  function haveMatches(have, item) {
    const h = canonical(have), i = canonical(item);
    if (!h || !i) return false;
    if (h === i) return true;
    const words = new Set(i.split(" "));
    return h.split(" ").every((w) => words.has(w));
  }

  /**
   * items: [{recipeId, item, optional}]. Returns [{recipeId, have, needed, missing, fraction}],
   * fewest missing first. Staples and optional ingredients are ignored.
   */
  function rank(items, have, maxMissing) {
    if (!have.length) return [];
    const byRecipe = new Map();
    for (const it of items) {
      if (!byRecipe.has(it.recipeId)) byRecipe.set(it.recipeId, []);
      byRecipe.get(it.recipeId).push(it);
    }
    const out = [];
    for (const [id, rows] of byRecipe) {
      const needed = [...new Set(rows.filter((r) => !r.optional && !isStaple(r.item)).map((r) => canonical(r.item)))]
        .filter(Boolean);
      if (!needed.length) continue;
      const got = needed.filter((n) => have.some((h) => haveMatches(h, n)));
      const missing = needed.filter((n) => !got.includes(n));
      if (!got.length) continue;
      if (maxMissing != null && missing.length > maxMissing) continue;
      out.push({ recipeId: id, have: got.length, needed: needed.length, missing, fraction: got.length / needed.length });
    }
    return out.sort((a, b) => a.missing.length - b.missing.length || b.fraction - a.fraction);
  }

  // ------------------------------------------------------------------ ingredient lines

  const fractions = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
  const wordNumbers = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, quarter: 0.25, dozen: 12 };
  const units = [
    ["cup", ["cups", "cup", "c", "cs"]],
    ["tbsp", ["tablespoons", "tablespoon", "tbsps", "tbsp", "tbs", "tbl", "tb", "T"]],
    ["tsp", ["teaspoons", "teaspoon", "tsps", "tsp", "ts", "t"]],
    ["kg", ["kilograms", "kilogram", "kilos", "kilo", "kgs", "kg"]],
    ["g", ["grams", "gram", "grammes", "gms", "gm", "gr", "g"]],
    ["ml", ["millilitres", "milliliters", "ml"]],
    ["l", ["litres", "liters", "litre", "liter", "ltr", "l"]],
    ["oz", ["ounces", "ounce", "oz"]],
    ["lb", ["pounds", "pound", "lbs", "lb"]],
    ["clove", ["cloves", "clove"]],
    ["pinch", ["pinches", "pinch"]],
    ["handful", ["handfuls", "handful"]],
    ["can", ["cans", "can", "tins", "tin"]],
    ["packet", ["packets", "packet", "pkt", "pack"]],
    ["piece", ["pieces", "piece", "pcs", "pc"]],
    ["stick", ["sticks", "stick"]],
    ["bunch", ["bunches", "bunch"]],
    ["slice", ["slices", "slice"]],
    ["sprig", ["sprigs", "sprig"]],
    ["drop", ["drops", "drop"]],
    ["dash", ["dashes", "dash"]],
    ["inch", ["inches", "inch", "in"]],
    ["bottle", ["bottles", "bottle"]],
  ];
  const prepWords = new Set(["chopped", "finely", "roughly", "minced", "diced", "sliced", "thinly", "grated",
    "crushed", "peeled", "fresh", "freshly", "beaten", "melted", "softened", "cubed", "shredded", "halved",
    "washed", "soaked", "boiled", "cooked", "large", "small", "medium", "big", "heaped", "level", "rounded",
    "about", "approx"]);
  const qtyRe = /^\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛]|[½¼¾⅓⅔⅛]|\d+(?:[.,]\d+)?(?:\s*(?:-|to)\s*\d+(?:[.,]\d+)?)?)\s*/i;
  const numberedStep = /^\s*\d{1,2}\s*[.)]\s/;
  const ambiguousUnits = new Set(["in", "can", "tin", "tins", "cans", "pack", "drop", "drops", "dash", "stick",
    "pc", "ts", "tb", "cs", "gr", "gm", "tbl"]);
  const unitWords = new Set(units.flatMap(([, s]) => s).filter((s) => s.length > 1 && !ambiguousUnits.has(s)).map((s) => s.toLowerCase()));
  const spoonSpellings = [
    [/\b(tea\s*sp(?:oo)?ns?|t\.?\s*spn|tsp\.)/gi, "tsp"],
    [/\b(table\s*sp(?:oo)?ns?|tbl\.?\s*sp(?:oo)?ns?|tbsp\.)/gi, "tbsp"],
  ];

  function hasUnit(t) {
    const words = t.toLowerCase().split(/[\s,]+/).map((w) => w.replace(/\.+$/, ""));
    return words.some((w) => unitWords.has(w)) || /\d\s*(g|kg|ml|l|oz|lb|c|t|tsp|tbsp)\b/i.test(t);
  }

  function startsWithQuantity(text) {
    const t = text.trim();
    if (numberedStep.test(t)) return false;
    if (qtyRe.test(t)) return true;
    if (!t.includes(" ")) return false;
    const first = t.split(" ")[0].toLowerCase();
    if (first === "a" || first === "an") return hasUnit(t.slice(t.indexOf(" ") + 1));
    return first in wordNumbers;
  }

  function parseQty(s) {
    const t = s.trim().replace(",", ".");
    let m;
    if ((m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
    if ((m = t.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
    if ((m = t.match(/^(\d+)\s*([½¼¾⅓⅔⅛])$/))) return +m[1] + fractions[m[2]];
    if (t.length === 1 && fractions[t] != null) return fractions[t];
    m = t.match(/^(\d+(?:\.\d+)?)/);
    return m ? +m[1] : null;
  }

  function parseIngredient(raw, confidence = 1) {
    let rest = String(raw).trim().replace(/^[-•*·]+/, "").trim();
    for (const [re, u] of spoonSpellings) rest = rest.replace(re, u);
    let qty = null, unit = null;
    const qm = numberedStep.test(rest) ? null : rest.match(qtyRe);
    if (qm) {
      qty = parseQty(qm[1]);
      if (!Number.isFinite(qty)) qty = null; // "1/0" is a typo, not infinity
      rest = rest.slice(qm[0].length);
    } else {
      const first = rest.split(" ")[0].toLowerCase();
      if (first in wordNumbers && rest.includes(" ")) { qty = wordNumbers[first]; rest = rest.slice(rest.indexOf(" ") + 1); }
    }
    rest = rest.trim();
    const nextWord = rest.split(" ")[0].replace(/[.,]+$/, "");
    const hit = units.find(([, syns]) => syns.some((s) => {
      if (s === "T" || s === "t") return qty != null && nextWord === s;
      if (s.length <= 2) return qty != null && s.toLowerCase() === nextWord.toLowerCase();
      return s.toLowerCase() === nextWord.toLowerCase();
    }));
    if (hit) { unit = hit[0]; rest = rest.includes(" ") ? rest.slice(rest.indexOf(" ") + 1).trim() : ""; }
    rest = rest.trim().replace(/^of\s+/i, "").trim();
    const optional = /\(?\boptional\b\)?/i.test(rest);
    rest = rest.replace(/\(?\boptional\b\)?/gi, "")
      .replace(/\bto taste\b|\bas needed\b|\bas required\b/gi, "")
      .replace(/\([^)]*\)/g, "");
    const prepParts = [];
    if (rest.includes(",")) { prepParts.push(rest.slice(rest.indexOf(",") + 1).trim()); rest = rest.slice(0, rest.indexOf(",")); }
    const words = rest.trim().split(/\s+/).filter(Boolean);
    const prepW = words.filter((w) => prepWords.has(w.toLowerCase().replace(/\.+$/, "")));
    const itemW = words.filter((w) => !prepWords.has(w.toLowerCase().replace(/\.+$/, "")));
    prepParts.unshift(...prepW);
    const itemText = itemW.join(" ") || words.join(" ");
    return {
      raw: String(raw).trim(), item: canonical(itemText), qty, unit,
      prep: prepParts.join(", ").trim() || null, optional, confidence,
    };
  }

  // ------------------------------------------------------------------ whole recipes from lines

  const ingredientsHeader = /^(ingredients?|ingred\.?|you( will|'ll)? need|what you need|for the [a-z ]+|shopping list)\s*:?$/i;
  const methodHeader = /^(method|directions?|instructions?|preparation|prep|steps?|procedure|to make|how to make( it)?|cooking|making|mode|recipe)\s*:?$/i;
  const notesHeader = /^(notes?|tips?|variations?|serving suggestions?|to serve)\s*:?$/i;
  const servesRe = /^(?:(?:serves|servings?|makes|yield)\s*:?\s*|for\s+(?=\d+\s*(?:-\s*\d+\s*)?(?:people|persons|pax|servings)))(\d+(?:[.,]\d+)?)/i;
  const prepRe = /^prep(?:aration)?(?:\s+time\s*:?|\s*:)\s*(.+)/i;
  const cookRe = /^(?:cook(?:ing)?|bak(?:e|ing)|total)\s+time\s*:?\s*(.+)/i;
  const authorRe = /^(?:from|by|recipe from|courtesy of)\s+(.{2,40})$/i;
  const possessiveTitleRe = /^([A-Z][\p{L} ]{1,25})['’]s\s+.+/u;
  const stepMarker = /^\s*(?:step\s*)?(\d{1,2})\s*[.):-]\s+|^\s*[•\-*·]\s*/i;

  function minutes(s) {
    const t = String(s).toLowerCase();
    let total = 0, found = false, m;
    const h = /(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hour|hours)\b/g;
    while ((m = h.exec(t))) { total += parseFloat(m[1].replace(",", ".")) * 60; found = true; }
    const mi = /(\d+)\s*(m|min|mins|minute|minutes)\b/g;
    while ((m = mi.exec(t))) { total += +m[1]; found = true; }
    if (!found && (m = t.match(/^\s*(\d{1,3})\s*$/))) { total = +m[1]; found = true; }
    return found && total > 0 ? Math.round(total) : null;
  }

  const isHeader = (t) => ingredientsHeader.test(t) || methodHeader.test(t) || notesHeader.test(t);

  function looksLikeIngredient(t) {
    const words = t.split(" ");
    if (startsWithQuantity(t) && words.length <= 9) return true;
    if (words.length <= 6 && hasUnit(t)) return true;
    if (/to taste/i.test(t) && words.length <= 6) return true;
    return words.length <= 3 && !t.trimEnd().endsWith(".") && !stepMarker.test(t);
  }

  const looksLikeStep = (t) =>
    (/^\s*(?:step\s*)?\d{1,2}\s*[.)]\s+\p{L}/iu.test(t) && t.split(" ").length > 4) || t.split(" ").length >= 8;

  function addStepLine(steps, t, confidence) {
    const m = t.match(stepMarker);
    const text = m ? t.slice(m[0].length).trim() : t;
    if (!text) return;
    const last = steps[steps.length - 1];
    const continues = !m && last &&
      ((!/[.!]$/.test(last.text.trimEnd())) || text[0] === text[0].toLowerCase() && text[0] !== text[0].toUpperCase());
    if (continues) { last.text += " " + text; last.confidence = Math.min(last.confidence, confidence); }
    else steps.push({ text, confidence });
  }

  const meatWords = new Set(["chicken", "beef", "pork", "lamb", "mutton", "goat", "bacon", "ham", "sausage", "turkey",
    "duck", "fish", "tuna", "salmon", "shrimp", "crab", "lobster", "squid", "cuttlefish", "anchovy", "sardine",
    "mince", "gelatin", "prawn", "mackerel", "cod", "beef stock", "chicken stock", "fish sauce", "maldive fish"]);
  const animalWords = new Set(["egg", "milk", "butter", "cream", "cheese", "yogurt", "ghee", "honey", "paneer",
    "curd", "condensed milk", "heavy cream"]);

  function guessDiet(items) {
    if (!items.length) return [];
    const words = new Set(items.flatMap((it) => [...it.split(" "), it]));
    if ([...words].some((w) => meatWords.has(w))) return [];
    return [...words].some((w) => animalWords.has(w)) ? ["vegetarian"] : ["vegetarian", "vegan"];
  }

  function guessMethod(text) {
    const out = [];
    if (/\b(bake|baking|oven|preheat|roast)\b/.test(text)) out.push("oven");
    if (/\b(pressure cooker|whistles?)\b/.test(text)) out.push("pressure cooker");
    if (/\b(fry|fried|saut[eé]|simmer|boil|pan|wok|stir)\b/.test(text)) out.push("stovetop");
    if (/\b(grill|grilled|barbecue|bbq)\b/.test(text)) out.push("grilled");
    return out;
  }

  function guessMeal(title) {
    if (/\b(cake|cookies?|biscuits?|pudding|dessert|pie|tart|brownies?|halwa|payasam|kheer|fudge|toffee|ice cream|muffins?)\b/.test(title)) return ["dessert"];
    if (/\b(juice|smoothie|tea|coffee|lassi|punch|cordial|drink)\b/.test(title)) return ["drink"];
    if (/\b(pancakes?|porridge|omelett?e|granola|hoppers?)\b/.test(title)) return ["breakfast"];
    if (/\b(chutney|sambol|sambal|pickle|sauce|dip|salad|raita)\b/.test(title)) return ["side"];
    if (/\b(curry|stew|biryani|roast|casserole|pasta|fried rice)\b/.test(title)) return ["dinner"];
    return [];
  }

  /** lines: [{text, confidence, height}] in reading order (OCR or pasted text). */
  function parseRecipe(lines) {
    const clean = lines
      .map((l) => ({ text: String(l.text).trim().replace(/\s+/g, " "), confidence: l.confidence ?? 1, height: l.height || 0 }))
      .filter((l) => l.text && /[\p{L}\p{N}]/u.test(l.text));
    const empty = { isRecipe: false, title: "Untitled recipe", author: "", servings: "", prepMinutes: "", cookMinutes: "",
      notes: "", cuisine: "", meal: "", diet: "", method: "", illegible: [], ingredients: [], steps: [] };
    if (!clean.length) return empty;

    let servings = "", prep = "", cook = "", author = "";
    const body = [];
    clean.forEach((l, i) => {
      const t = l.text;
      let m;
      if ((m = t.match(servesRe)) && t.split(" ").length <= 6) servings = m[1].replace(",", ".");
      else if ((m = t.match(prepRe)) && minutes(m[1]) != null) prep = String(minutes(m[1]));
      else if ((m = t.match(cookRe)) && minutes(m[1]) != null) cook = String(minutes(m[1]));
      else if (i < 5 && (m = t.match(authorRe))) author = m[1].trim();
      else body.push(l);
    });

    let headIdx = body.findIndex((l) => isHeader(l.text) || startsWithQuantity(l.text) || hasUnit(l.text));
    headIdx = headIdx < 0 ? Math.min(body.length, 3) : Math.min(headIdx, 3);
    let titleLine = null;
    for (const l of body.slice(0, headIdx)) if (!titleLine || l.height > titleLine.height) titleLine = l;
    if (!titleLine && body[0] && !isHeader(body[0].text)) titleLine = body[0];
    const title = titleLine ? titleLine.text.replace(/[:.]+$/, "") : "";
    if (!author) { const pm = title.match(possessiveTitleRe); if (pm) author = pm[1].trim(); }

    const ingredients = [], steps = [], notes = [];
    let section = "none";
    for (const l of body) {
      if (l === titleLine) continue;
      const t = l.text;
      if (ingredientsHeader.test(t)) { section = "ing"; continue; }
      if (methodHeader.test(t)) { section = "method"; continue; }
      if (notesHeader.test(t)) { section = "notes"; continue; }
      let kind = section;
      if (section === "ing") kind = looksLikeStep(t) && !looksLikeIngredient(t) ? "method" : "ing";
      if (section === "none") kind = looksLikeIngredient(t) ? "ing" : "method";
      if (kind === "ing") ingredients.push(parseIngredient(t, l.confidence));
      else if (kind === "notes") notes.push(t);
      else addStepLine(steps, t, l.confidence);
    }

    const allText = clean.map((l) => l.text).join(" ").toLowerCase();
    const avg = clean.reduce((a, l) => a + l.confidence, 0) / clean.length;
    const illegible = [];
    if (avg < 0.6) illegible.push("Much of this page was hard to read. Compare every line with the photo.");
    if (!ingredients.length) illegible.push("No ingredient list was found. Add the ingredients by hand.");
    if (!steps.length) illegible.push("No method was found. Add the steps by hand.");
    return {
      isRecipe: ingredients.length > 0 || steps.length > 0,
      title: title || "Untitled recipe", author, servings, prepMinutes: prep, cookMinutes: cook,
      notes: notes.join("\n"), cuisine: "",
      meal: guessMeal(title.toLowerCase()).join(", "),
      diet: guessDiet(ingredients.map((i) => i.item)).join(", "),
      method: guessMethod(allText).join(", "),
      illegible, ingredients, steps,
    };
  }

  // ------------------------------------------------------------------ collection files (.json)

  function isCollection(obj) { return obj && obj.format === "recipebox-collection" && Array.isArray(obj.recipes); }

  /** Collection (as made on the PC or exported by either app) -> drafts with their source as author. */
  function parseCollection(obj) {
    if (!isCollection(obj)) throw new Error("This isn't a Recipe Pot collection file");
    return obj.recipes.filter((r) => r && String(r.title || "").trim()).map((r) => {
      const ingredients = (r.ingredients || []).map((x) =>
        typeof x === "string" ? parseIngredient(x) : { ...parseIngredient(x.raw || x.item || ""), ...x });
      const steps = (r.steps || []).map((x) => (typeof x === "string" ? { text: x, confidence: 1 } : x));
      const list = (v) => (Array.isArray(v) ? v.join(", ") : v || "");
      const allText = [r.title, ...steps.map((s) => s.text)].join(" ").toLowerCase();
      const num = (v) => (v == null || v === "" ? "" : String(+v % 1 === 0 ? Math.round(+v) : +v));
      return {
        isRecipe: true, title: String(r.title).trim(),
        author: r.author || r.source || "",
        servings: num(r.servings), prepMinutes: num(r.prep_minutes ?? r.prepMinutes),
        cookMinutes: num(r.cook_minutes ?? r.cookMinutes), notes: r.notes || "",
        cuisine: list(r.cuisine), meal: list(r.meal), occasion: list(r.occasion),
        diet: r.diet ? list(r.diet) : guessDiet(ingredients.map((i) => i.item)).join(", "),
        method: r.method ? list(r.method) : guessMethod(allText).join(", "),
        illegible: [], ingredients, steps,
        journal: Array.isArray(r.journal) ? r.journal.filter((x) => typeof x === "string" && x.includes("\t")) : [],
        favorite: !!r.favorite,
        cover: typeof r.cover === "string" && r.cover.startsWith("data:image/") ? r.cover : null,
      };
    });
  }

  /** Best-effort text from an old binary Word .doc (bytes: Uint8Array). */
  function docText(bytes) {
    function runs(chars) {
      const out = []; let cur = "";
      const flush = () => { const s = cur.trim(); if (s.length >= 4 && [...s].filter((c) => /\p{L}/u.test(c)).length >= s.length / 3) out.push(s); cur = ""; };
      for (const c of chars) {
        if (c === "\r" || c === "\u000b" || c === "\n") flush();
        else if (c === "\t" || (c >= " " && c !== "\u007f" && !/[\u0000-\u001f\u0080-\u009f]/.test(c) && c.charCodeAt(0) < 0xfff0)) cur += c;
        else flush();
      }
      flush();
      return out;
    }
    const u16 = [], l1 = [];
    for (let i = 0; i + 1 < bytes.length; i += 2) u16.push(String.fromCharCode(bytes[i] | (bytes[i + 1] << 8)));
    for (const b of bytes) l1.push(b >= 0x80 && b <= 0x9f ? " " : String.fromCharCode(b));
    const a = runs(u16), b = runs(l1);
    const len = (x) => x.reduce((n, s) => n + s.length, 0);
    return (len(a) >= len(b) ? a : b)
      .filter((s) => !s.startsWith("Microsoft") && !s.includes("Normal.dot") && !/^[A-Z_\d ]+$/.test(s)).join("\n");
  }

  // Consistent Title Case for recipe titles: "CHICKEN DRY DISH" / "rogan josh" -> "Chicken Dry Dish" / "Rogan Josh".
  // Small joining words stay lowercase except at the start ("Rice with Peas").
  const SMALL_WORDS = new Set(["a", "an", "and", "or", "of", "the", "in", "on", "with", "for", "to", "n", "at", "by"]);
  function titleCase(t) {
    return String(t || "").trim().replace(/\s+/g, " ").split(" ").map((w, i) =>
      w.split(/([-\/])/).map((p, j) => {
        const lower = p.toLowerCase();
        if ((i > 0 || j > 0) && SMALL_WORDS.has(lower)) return lower;
        return lower.replace(/\p{L}/u, (c) => c.toUpperCase());
      }).join("")).join(" ");
  }

  // ------------------------------------------------------------------ kitchen helpers (same rules as Android's Kitchen.kt)
  const FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };
  const AMOUNT = /(\d+\s+\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛]|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])(\s*(?:-|–|to)\s*(\d+(?:[.,]\d+)?))?/;
  function amountValue(token) {
    const t = token.trim().replace(",", ".");
    if (t.length === 1 && FRACTIONS[t] != null) return FRACTIONS[t];
    const last = t[t.length - 1];
    if (FRACTIONS[last] != null) return +t.slice(0, -1) + FRACTIONS[last];
    if (/\s/.test(t)) { const [w, f] = t.split(/\s+/); return +w + amountValue(f); }
    if (t.includes("/")) { const [a, b] = t.split("/"); return +b ? +a / +b : null; }
    const n = parseFloat(t); return Number.isNaN(n) ? null : n;
  }
  /** Kitchen-friendly number: 0.5 -> "½", 1.25 -> "1¼", 2 -> "2", 2.4 -> "2.4". */
  function formatAmount(x) {
    if (x <= 0) return "0";
    const whole = Math.floor(x), frac = x - whole;
    const nice = [[0, ""], [0.125, "⅛"], [0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"], [1, "+"]]
      .reduce((a, b) => (Math.abs(b[0] - frac) < Math.abs(a[0] - frac) ? b : a));
    if (Math.abs(nice[0] - frac) < 0.04) {
      if (nice[1] === "+") return String(whole + 1);
      if (!nice[1]) return String(whole);
      return whole === 0 ? nice[1] : whole + nice[1];
    }
    const r = Math.round(x * 10) / 10;
    return String(r);
  }
  /** Scales the first amount in an ingredient line: scaleLine("1 1/2 cups rice", 2) === "3 cups rice". */
  function scaleLine(raw, factor) {
    if (factor === 1) return raw;
    const m = AMOUNT.exec(raw);
    if (!m) return raw;
    const a = amountValue(m[1]);
    if (a == null) return raw;
    const b = m[3] ? amountValue(m[3]) : null;
    return raw.slice(0, m.index) + formatAmount(a * factor) + (b != null ? "–" + formatAmount(b * factor) : "") + raw.slice(m.index + m[0].length);
  }
  const DURATION = /(\d+(?:[.,]\d+)?|½|¼|¾)(?:\s*(?:-|–|to)\s*(\d+(?:[.,]\d+)?))?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi;
  function timeLabel(s) {
    if (s % 3600 === 0) return s / 3600 + " hr";
    if (s >= 3600) return Math.floor(s / 3600) + " hr " + Math.floor((s % 3600) / 60) + " min";
    if (s % 60 === 0) return s / 60 + " min";
    if (s > 60) return Math.floor(s / 60) + " min " + (s % 60) + " s";
    return s + " s";
  }
  /** Cooking times in a step; a range gives the shorter time so you can check early. */
  function durations(step) {
    const out = [];
    for (const m of String(step).matchAll(DURATION)) {
      const n = amountValue(m[1]); if (n == null) continue;
      const u = m[3].toLowerCase();
      const s = Math.round(u.startsWith("h") ? n * 3600 : u.startsWith("m") ? n * 60 : n);
      if (s > 0 && s <= 86400 && !out.some((d) => d.seconds === s)) out.push({ seconds: s, label: timeLabel(s) });
    }
    return out;
  }
  function clock(sec) {
    const s = Math.max(0, sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    const p = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
  }
  /** Same recipe all day, a different one each day, favouring dishes not cooked in the last 30 days. */
  function recipeOfTheDay(recipes, epochDay, now = Date.now()) {
    if (!recipes.length) return null;
    const month = 30 * 864e5;
    let pool = recipes.filter((r) => !r.lastCooked || now - r.lastCooked > month);
    if (!pool.length) pool = recipes;
    pool = [...pool].sort((a, b) => a.id - b.id);
    const idx = Number((BigInt(epochDay) * 2654435761n >> 7n) % BigInt(pool.length));
    return pool[idx];
  }
  /** Turns a spoken list ("add onions, two tomatoes and milk") into separate shopping items. */
  function splitSpoken(text) {
    return String(text).split(/\s*(?:,|;|\n|\band\b|\balso\b|\bthen\b|\bplus\b)\s*/i)
      .map((s) => s.trim().replace(/^(?:please\s+)?(?:add|buy|get|some)\s+/i, "").trim().replace(/\.+$/, ""))
      .filter(Boolean).map((s) => s.charAt(0).toUpperCase() + s.slice(1));
  }

  function occasionEmoji(o) {
    o = o.toLowerCase();
    if (/diwali|deepavali/.test(o)) return "🪔";
    if (/ganesh|chaturthi/.test(o)) return "🌺";
    if (/christmas/.test(o)) return "🎄";
    if (/eid|ramzan|ramadan/.test(o)) return "🌙";
    if (/holi/.test(o)) return "🎨";
    if (/onam|pongal|sankranti/.test(o)) return "🌾";
    if (/navratri|dussehra|fast|vrat/.test(o)) return "🙏";
    if (/birthday/.test(o)) return "🎂";
    if (/guest|party/.test(o)) return "🥂";
    if (/picnic|travel/.test(o)) return "🧺";
    return "🎉";
  }


  // ------------------------------------------------------------------ metric (same rules as Units.kt)
  const NUM = String.raw`\d+\s+\d+\/\d+|\d+\s*[½¼¾⅓⅔⅛]|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛]`;
  const MEASURE = new RegExp(`(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?[\\s-]*(fl\\.?\\s*oz\\.?|fluid\\s+ounces?|lbs?\\.?|pounds?|oz\\.?|ounces?|cups?|quarts?|qts?\\.?|pints?|gallons?|inch(?:es)?|[″”"])(?!\\p{L})`, "giu");
  const TEMP = /(\d{2,3})\s*(?:°\s*F\b|[Dd]egrees?\s*(?:F\b|[Ff]ahrenheit)|F\b)/g;
  function unitFactor(u) {
    u = u.toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
    if (u.startsWith("fl")) return [29.57, "ml"];
    if (u.startsWith("lb") || u.startsWith("pound")) return [453.6, "g"];
    if (u === "oz" || u.startsWith("ounce")) return [28.35, "g"];
    if (u.startsWith("cup")) return [240, "ml"];
    if (u.startsWith("quart") || u.startsWith("qt")) return [946, "ml"];
    if (u.startsWith("pint")) return [473, "ml"];
    if (u.startsWith("gallon")) return [3785, "ml"];
    return [2.54, "cm"];
  }
  const roundNice = (x) => x >= 100 ? Math.round(x / 10) * 10 : x >= 20 ? Math.round(x / 5) * 5 : x >= 2 ? Math.round(x) : Math.round(x * 10) / 10;
  const numText = (x) => String(Math.round(x * 10) / 10);
  function showMetric(a, b, base) {
    const top = b ?? a;
    if (base !== "cm" && top >= 1000) {
      const f = (x) => numText(Math.round(x / 100) / 10);
      return f(a) + (b != null ? "–" + f(b) : "") + " " + (base === "g" ? "kg" : "l");
    }
    const r = (x) => (base === "cm" && x >= 2 ? Math.round(x) : roundNice(x));
    return numText(r(a)) + (b != null ? "–" + numText(r(b)) : "") + " " + base;
  }
  /** "2 cups milk" -> "480 ml milk", "350°F" -> "180°C". */
  function toMetric(line) {
    return String(line).replace(MEASURE, (all, x, y, u) => {
      const a = amountValue(x); if (a == null) return all;
      const b = y ? amountValue(y) : null;
      const [k, base] = unitFactor(u);
      return showMetric(a * k, b != null ? b * k : null, base);
    }).replace(TEMP, (all, f) => Math.round(((+f - 32) * 5 / 9) / 10) * 10 + "°C");
  }
  const hasImperial = (line) => { MEASURE.lastIndex = 0; TEMP.lastIndex = 0; const r = MEASURE.test(line) || TEMP.test(line); MEASURE.lastIndex = 0; TEMP.lastIndex = 0; return r; };

  // ------------------------------------------------------------------ smart shopping list (same rules as Shopping.kt)
  function shopItem(line) {
    const text = String(line).replace(/^✓/, "").trim();
    const d = parseIngredient(text);
    let name = text;
    if (d.qty != null) {
      name = text.replace(/^\s*[^\p{L}]*(?:a|an|one|two|three|four|five|six|half|quarter|dozen)?\s*/iu, "");
      if (d.unit) name = name.includes(" ") ? name.slice(name.indexOf(" ") + 1) : name;
      name = name.replace(/^of /, "").trim();
    }
    return { qty: d.qty, unit: d.unit, name: name || text, key: canonical(d.item || text) + "|" + (d.unit || "") };
  }
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  /** Adds lines to a shopping list, summing the same item and unit. Returns {list, added}. */
  // ---- Veg / vegan / non-veg, from the ingredients and title. As on Indian food labels, eggs count as non-veg.
  const dietWords = (w) => w.trim().split(/\s+/).join("|");
  const NON_VEG = new RegExp("\\b(?:" + dietWords(`chicken mutton lamb goat beef pork bacon ham sausage salami pepperoni turkey duck keema kheema mince meat meatball
    liver kidney trotters paya fish prawn shrimp crab lobster squid calamari cuttlefish octopus clam mussel oyster scallop
    anchovy sardine mackerel bangda bangdo pomfret surmai kingfish seer tuna salmon cod tilapia rohu hilsa bombil tisrya
    shinanio shinaneo kolambi sungta bangude kube xinaneo catfish ladyfish shellfish shark eel trout herring basa rawas ghol mandeli tarli lepo shetuk modso gelatin gelatine egg yolk`) + ")(?:s|es)?\\b", "i");
  const DAIRY = new RegExp("\\b(?:" + dietWords(`milk butter ghee cream cheese paneer yogurt yoghurt curd dahi buttermilk chaas khoa khoya mawa malai whey honey lassi
    custard mayonnaise mayo icecream`) + ")s?\\b|\\bice cream\\b", "i");
  const NOT_REALLY = new RegExp("\\b(?:eggless|egg[- ]free|no eggs?|without eggs?|egg (?:replacer|substitute)|flax eggs?|egg ?plants?|kidney beans?|" +
    "(?:coconut|almond|soy|soya|oat|cashew|rice|vegan|plant) (?:milk|cream|butter|cheese|yogurt|curd|mayo|mayonnaise)|" +
    "(?:peanut|almond|cashew|cocoa|nut|apple) butter|butter ?beans?|butternut|cream of tartar|" +
    "(?:chicken|meat|fish|egg|mutton) (?:masala|curry) powder|meat masala|dairy[- ]free|bombay duck)\\b", "gi");
  /** "Vegan", "Veg" or "Non-veg"; null when there are no ingredients to go on. */
  function dietOf(title, items) {
    if (!items || !items.length) return null;
    const all = [...items, title || ""].join(" \n ");
    if (/\bbombay duck\b/i.test(all) || NON_VEG.test(all.replace(NOT_REALLY, " "))) return "Non-veg";
    return DAIRY.test(items.join(" \n ").replace(NOT_REALLY, " ")) ? "Veg" : "Vegan";
  }
  // Things Jains avoid besides meat and eggs: onion, garlic, root vegetables, mushrooms and honey.
  const NOT_JAIN = new RegExp("\\b(?:" + dietWords(`onion pyaz kanda garlic lasun lehsun lahsun ginger adrak potato aloo alu batata carrot gajar beetroot beet radish mooli mula
    turnip shallot leek scallion yam suran jimikand colocasia arbi taro sweet tapioca cassava mushroom honey`) + ")(?:s|es)?\\b", "i");
  const JAIN_OK = /\b(?:dry ginger|ginger powder|sonth|saunth|onion seeds?|kalonji|nigella|sweet corn|sweetcorn|sweet lime|sweet dish|sweetened)\b/gi;
  /** Vegetarian and free of onion, garlic, root vegetables, mushrooms and honey. False without ingredients. */
  function isJain(title, items) {
    const kind = dietOf(title, items);
    if (!kind || kind === "Non-veg") return false;
    const text = [...items, title || ""].join(" \n ").replace(JAIN_OK, " ").replace(/\bsweet\b(?!\s+potato)/gi, " ");
    return !NOT_JAIN.test(text);
  }
  const COUNT_UNITS = new Set("cup clove can tin bunch packet piece pinch sprig stick slice handful glass bowl pod cube".split(" "));
  /** "3 cup" -> "3 cups": countable units take a plural above one. */
  function unitFor(unit, q) {
    if (!unit) return unit;
    const u = unit.toLowerCase();
    if (q <= 1 || !COUNT_UNITS.has(u)) return unit;
    return unit + (/(ch|sh)$/.test(u) ? "es" : "s");
  }
  function mergeShopping(existing, adding) {
    const list = [...existing]; let added = 0;
    for (const raw of adding.map((x) => String(x).trim()).filter(Boolean)) {
      const n = shopItem(raw);
      const at = list.findIndex((x) => shopItem(x).key === n.key);
      if (at < 0) { list.push(cap(raw)); added++; continue; }
      const old = shopItem(list[at]);
      const ticked = list[at].startsWith("✓");
      if (ticked) { list[at] = cap(raw); added++; }
      else if (old.qty != null && n.qty != null) { const q = old.qty + n.qty; list[at] = cap([formatAmount(q), unitFor(old.unit, q), old.name].filter(Boolean).join(" ")); }
    }
    return { list, added };
  }
  const AISLES = ["Vegetables & fruit", "Dairy & eggs", "Meat & fish", "Rice, dals & flours", "Spices & masalas", "Oils, sauces & tins", "Bakery & snacks", "Other"];
  const AISLE_WORDS = [
    ["Vegetables & fruit", "onion tomato potato garlic ginger chili leaf coriander mint curry carrot bean pea cabbage cauliflower spinach eggplant okra gourd cucumber capsicum bell pumpkin radish beet lemon lime banana apple mango orange grape berry fruit coconut drumstick yam colocasia mushroom corn lettuce celery spring jackfruit papaya pineapple raw tendli"],
    ["Spices & masalas", "masala spice powder cumin jeera mustard turmeric haldi chili pepper fenugreek methi asafoetida hing cardamom cinnamon clove bay leaf nutmeg mace saffron fennel ajwain carom coriander seed star anise peppercorn salt kokum tamarind"],
    ["Meat & fish", "chicken mutton lamb beef pork fish prawn shrimp crab mackerel bangda pomfret kingfish surmai sardine tuna salmon egg-free meat keema bacon ham sausage clam mussel squid"],
    ["Dairy & eggs", "milk yogurt curd butter ghee cheese paneer cream egg buttermilk khoa khoya condensed"],
    ["Rice, dals & flours", "rice dal lentil gram flour atta maida semolina rava sooji poha besan chickpea chana toor moong urad masoor rajma bean oat quinna vermicelli sevai sabudana millet ragi jowar bajra noodle pasta"],
    ["Oils, sauces & tins", "oil vinegar sauce ketchup soy tin can paste jam honey syrup sugar jaggery coconut milk stock"],
    ["Bakery & snacks", "bread bun pav biscuit cookie rusk cake chip papad nut cashew almond raisin walnut pistachio peanut chocolate cocoa yeast baking"],
  ].map(([a, w]) => [a, new Set(w.split(" "))]);
  function aisle(item) {
    const raw = String(item).toLowerCase();
    if (/powder|masala|seed/.test(raw)) return "Spices & masalas";
    if (raw.includes("coconut milk") || /\boil\b/.test(raw)) return "Oils, sauces & tins";
    if (/green|fresh|leaf|leaves/.test(raw)) return "Vegetables & fruit";
    const words = canonical(shopItem(item).name).split(" ");
    for (const [a, set] of AISLE_WORDS) if (words.some((w) => set.has(w))) return a;
    return "Other";
  }

  // ------------------------------------------------------------------ festivals (same list as Festivals.kt)
  const FESTIVALS = [
    ["Christmas", "🎄", "christmas", ["12-25"], "cake,kuswar,kulkul,kalkal,rose cookie,neureos,nevri,marzipan,plum,doce,bebinca"],
    ["Sankranti", "🌾", "sankranti", ["2027-01-15", "2028-01-15", "2029-01-14", "2030-01-14"], "til,ellu,pongal,sesame,chikki,gajak"],
    ["Holi", "🎨", "holi", ["2027-03-22", "2028-03-11", "2029-03-01", "2030-03-20"], "gujiya,thandai,puran poli,malpua,dahi vada"],
    ["Eid", "🌙", "eid", ["2027-03-10", "2027-05-17", "2028-02-27", "2028-05-05", "2029-02-15", "2029-04-24", "2030-02-05", "2030-04-14"], "biryani,sheer khurma,seviyan,sevai,kebab,haleem,phirni"],
    ["Gudi Padwa & Ugadi", "🌼", "gudi padwa", ["2027-04-07", "2028-03-27", "2029-03-16", "2030-04-03"], "puran poli,shrikhand,holige,obbattu,bevu bella,kheer"],
    ["Ganesh Chaturthi", "🌺", "ganesh", ["2027-09-04", "2028-08-23", "2029-09-11", "2030-09-01"], "modak,panchakajjaya,patoli,kheer,usli,sundal,karanji,ladoo"],
    ["Navratri & Dussehra", "🙏", "navratri", ["2027-10-09", "2028-09-27", "2029-10-16", "2030-10-06"], "kheer,sabudana,payasam,halwa,sheera,puri"],
    ["Diwali", "🪔", "diwali", ["2027-10-29", "2028-10-17", "2029-11-05", "2030-10-26"], "ladoo,laddu,chakli,karanji,shankarpali,chivda,barfi,burfi,halwa,kheer,poha,fov,anarsa,shev,mysore pak"],
  ].map(([name, emoji, tag, dates, dishes]) => ({ name, emoji, tag, dates, dishes: dishes.split(",") }));
  const dayNo = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
  /** The next festival within `days` days of `today` ("YYYY-MM-DD"): {festival, days} or null. */
  function upcomingFestival(today, days = 14) {
    const t = dayNo(today), y = +today.slice(0, 4);
    let best = null;
    for (const f of FESTIVALS) for (const d of f.dates.flatMap((d) => (d.length === 5 ? [y + "-" + d, y + 1 + "-" + d] : [d]))) {
      const n = dayNo(d) - t;
      if (n >= 0 && n <= days && (!best || n < best.days)) best = { festival: f, days: n };
    }
    return best;
  }
  function suitsFestival(f, title, occasion = "") {
    const o = String(occasion).toLowerCase();
    if (o.includes(f.tag) || (f.tag === "gudi padwa" && o.includes("ugadi")) || (f.tag === "navratri" && o.includes("dussehra"))) return true;
    const t = " " + String(title).toLowerCase().replace(/[^\p{L}]+/gu, " ") + " ";
    return f.dishes.some((d) => new RegExp("\\b" + d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(t));
  }
  const festivalWhen = (d) => (d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`);

  const api = {
    canonical, isStaple, haveMatches, rank, parseIngredient, startsWithQuantity, hasUnit,
    parseRecipe, minutes, looksLikeIngredient, guessDiet, guessMethod, isCollection, parseCollection, docText, titleCase,
    scaleLine, formatAmount, durations, timeLabel, clock, recipeOfTheDay, occasionEmoji, splitSpoken,
    alternatives, toMetric, hasImperial, shopItem, mergeShopping, AISLES, aisle, FESTIVALS, upcomingFestival, suitsFestival, festivalWhen, dietOf, isJain,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RB = Object.assign(root.RB || {}, api);
})(typeof globalThis !== "undefined" ? globalThis : this);
