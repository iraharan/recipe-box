/* Recipe Pot — screens. Hash routes: #/ · #/r/ID · #/cookmode/ID · #/edit/ID · #/cook · #/plan · #/shop · #/guide · #/text · #/settings */
(function () {
  "use strict";
  const { Store, Settings, Gemini, Reader, Collection, STATUS } = RB;
  const LOW = 0.75; // lines below this confidence are highlighted for checking
  const main = document.getElementById("main");

  // ------------------------------------------------------------------ tiny DOM helper

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
    return el;
  }
  /** Like replaceChildren, but flattens nested lists and skips null/false (which replaceChildren would print). */
  function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)); return el; }
  const icon = (name) => h("span", { class: "icon", "aria-hidden": "true" }, ICONS[name] || "");
  const ICONS = { back: "‹", gear: "⚙", heart: "♥", heartOff: "♡", edit: "✎", trash: "🗑", again: "↻", up: "↑", down: "↓", x: "✕", plus: "+", search: "⌕" };
  const tags = (s) => (s || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const total = (r) => (r.prepMinutes || r.cookMinutes ? (+r.prepMinutes || 0) + (+r.cookMinutes || 0) : null);
  const go = (hash) => { location.hash = hash; };

  let urls = [];
  const photoUrl = (blob) => { const u = URL.createObjectURL(blob); urls.push(u); return u; };

  /** A short message at the bottom; with undo, an Undo button stays for a few seconds longer. */
  function toast(msg, undo) {
    document.querySelectorAll(".toast.undo").forEach((x) => x.remove()); // one undo at a time
    let gone = false;
    const hide = () => { if (gone) return; gone = true; t.classList.remove("show"); setTimeout(() => t.remove(), 300); };
    const t = h("div", { class: "toast" + (undo ? " undo" : ""), role: "status" }, h("span", {}, msg),
      undo ? h("button", { class: "undobtn", onclick: () => { hide(); undo(); } }, "Undo") : null);
    document.body.append(t);
    setTimeout(() => t.classList.add("show"), 10);
    setTimeout(hide, undo ? 7000 : 3500);
  }

  function topbar(title, { back, actions, sub } = {}) {
    return h("header", { class: "bar" },
      back ? h("button", { class: "iconbtn", "aria-label": "Back", onclick: () => (history.length > 1 ? history.back() : go("#/")) }, icon("back")) : null,
      h("div", { class: "titles" }, h("h1", {}, title), sub ? h("div", { class: "barsub" }, sub) : null),
      h("div", { class: "actions" }, actions || []));
  }

  /** Thin line icon (Material Symbols, icons.js), coloured by CSS: antique gold by default. */
  function sym(name, cls = "sym") {
    const NS = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 -960 960 960"); s.setAttribute("class", cls); s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS, "path"); p.setAttribute("d", (window.RB_ICONS || {})[name] || ""); s.append(p);
    return s;
  }
  const MEAL_ICON = { breakfast: "egg_alt", lunch: "bento", dinner: "dinner_dining", drink: "emoji_food_beverage", starter: "kebab_dining",
    appetizer: "tapas", soup: "soup_kitchen", salad: "eco", side: "rice_bowl", snack: "cookie", dessert: "cake" };
  const mealIcon = (m) => MEAL_ICON[m] || "restaurant";
  const tap = () => navigator.vibrate?.(8);

  /** Aayi's own recipes, and the cookbook chapter each recipe belongs to. */
  const isFamily = (r) => !!r.author && r.author.startsWith("Aayi");
  function chapterOf(r) {
    const a = (r.author || "").trim();
    if (!a) return "My recipes";
    if (isFamily(r)) {
      const part = a.split(/\s[–—\-\uFFFD]\s/).pop().trim();
      return part !== a ? RB.titleCase(part).replace(/ and /gi, " & ") : "Aayi's recipes";
    }
    return a;
  }

  // Cooking emoji: one per meal filter, and a stand-in picture for recipes without a photo.
  const MEAL_EMOJI = { breakfast: "🍳", lunch: "🍱", dinner: "🍛", snack: "🥟", side: "🥣", dessert: "🍮", drink: "🍹", soup: "🍲", appetizer: "🥗", starter: "🍢", salad: "🥗" };
  const mealEmoji = (m) => MEAL_EMOJI[m] || "🍴";
  const TITLE_EMOJI = [
    [/dosa|uttapam|pancake|polo|panpolo|appam|chilla/, "🥞"], [/rice|biryani|pulao|pilaf|khichdi/, "🍚"],
    [/chicken|mutton|lamb|beef|pork|meat|mince|keema/, "🍗"], [/fish|prawn|shrimp|crab|squid|bangda|surmai/, "🐟"],
    [/cake|cookie|biscuit|muffin|brownie|tart|pie/, "🍰"], [/ladoo|laddu|halwa|kheer|payasam|barfi|burfi|sweet|mithai|pudding/, "🍮"],
    [/soup|saar|rasam|broth/, "🍲"], [/salad|raita|koshimbir/, "🥗"], [/chutney|pickle|jam|sauce|dip/, "🫙"],
    [/juice|drink|lassi|tea|coffee|sherbet|wine|smoothie|milk/, "🍹"], [/bread|roti|chapati|paratha|puri|naan|bun|pav/, "🫓"],
    [/egg|omelette/, "🍳"], [/curry|gravy|masala|sambar|dal|dhal|kootu|usli|upkari|sukka/, "🍛"],
  ];
  function recipeEmoji(r) {
    const t = (r.title || "").toLowerCase();
    for (const [re, e] of TITLE_EMOJI) if (re.test(t)) return e;
    const m = tags(r.meal)[0];
    return m && MEAL_EMOJI[m] ? MEAL_EMOJI[m] : "🍽️";
  }

  function meta(r) {
    return [r.author && (isFamily(r) ? "Aayi · " + chapterOf(r) : /book|types of/i.test(r.author) ? r.author : "by " + r.author),
      total(r) && "⏱ " + total(r) + " min", r.servings && "serves " + r.servings, tags(r.cuisine)[0] && (RB.titleCase ? RB.titleCase(tags(r.cuisine)[0]) : tags(r.cuisine)[0])].filter(Boolean).join(" · ");
  }

  function photoViewer(blob) {
    const ov = h("div", { class: "overlay", onclick: () => ov.remove() },
      h("img", { src: photoUrl(blob), alt: "Recipe photo" }),
      h("button", { class: "iconbtn close", "aria-label": "Close" }, icon("x")));
    document.body.append(ov);
  }
  const photoStrip = (photos, size) => photos.length
    ? h("div", { class: "strip" }, photos.map((p, i) => h("img", { src: photoUrl(p), alt: `Page ${i + 1}`, class: size, onclick: () => photoViewer(p) })))
    : null;

  // ------------------------------------------------------------------ home

  const homeState = { query: "", fav: false, quick: false, meal: null, occasion: null, chapter: null, festival: null };

  /** Search: every word must match, and local names count ("jeera" finds cumin). */
  // Worked out once per recipe object (a saved recipe is a new object), not on every keystroke.
  const hayCache = new WeakMap(), dietCache = new WeakMap(), jainCache = new WeakMap();
  const cached = (map, r, make) => { if (!map.has(r)) map.set(r, make(r)); return map.get(r); };
  const hayOf = (r) => cached(hayCache, r, hayText);
  const hayText = (r) => [r.title, r.author, r.notes, r.cuisine, r.meal, r.diet, r.method,
    ...r.ingredients.map((i) => i.raw + " " + i.item), ...r.steps.map((s) => s.text)].join(" ").toLowerCase();
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function matches(r, words) {
    if (!words.length) return true;
    const s = hayOf(r);
    return words.every((w) => RB.alternatives(w).some((alt) => new RegExp("(^|[^\\p{L}\\p{N}])" + esc(alt), "u").test(s)));
  }

  /** "Vegan", "Veg" or "Non-veg", worked out from the ingredients. */
  const dietOf = (r) => cached(dietCache, r, (x) => RB.dietOf(x.title, x.ingredients.map((i) => i.item || i.raw)));
  /** Whether a recipe suits the diet switch (All shows everything). */
  const suitsDiet = (r) => !Settings.diet || dietOk(r, Settings.diet);
  const DIETS = [["", "All"], ["veg", "Veg"], ["vegan", "Vegan"], ["jain", "Jain"], ["nonveg", "Non-veg"]];
  /** All · Veg · Vegan · Jain · Non-veg: a slim switch that filters every screen, not one more category pill. */
  function dietSwitch(onChange) {
    const el = h("div", { class: "dietswitch", role: "radiogroup", "aria-label": "Diet" });
    const draw = () => fill(el, DIETS.map(([k, label]) => h("button", { role: "radio", "aria-checked": String(Settings.diet === k),
      class: Settings.diet === k ? "on" : "", onclick: () => { tap(); Settings.diet = k; draw(); onChange(); } }, label)));
    draw();
    return el;
  }
  const dietOk = (r, want) => {
    const k = dietOf(r);
    if (want === "jain") return cached(jainCache, r, (x) => RB.isJain(x.title, x.ingredients.map((i) => i.item || i.raw)));
    return want === "veg" ? k === "Veg" || k === "Vegan" : want === "vegan" ? k === "Vegan" : k === "Non-veg";
  };

  async function home() {
    const all = (await Store.all()).sort((a, b) => b.updatedAt - a.updatedAt);
    const pending = all.filter((r) => r.status !== STATUS.SAVED);
    const saved = all.filter((r) => r.status === STATUS.SAVED);
    // Filter grid rows: Favourites · Quick · Drink, then Breakfast · Lunch · Dinner together, then Snack · Side · Dessert.
    const used = new Set(saved.flatMap((r) => tags(r.meal)));
    const mainMeals = ["breakfast", "lunch", "dinner"].filter((m) => used.has(m));
    // Courses in the order you eat them: starters, soup, sides and snacks, then dessert.
    const courses = ["starter", "appetizer", "soup", "salad", "side", "snack", "dessert"];
    const known = ["breakfast", "lunch", "dinner", "drink", ...courses];
    const moreMeals = [...courses.filter((m) => used.has(m)), ...[...used].filter((m) => !known.includes(m)).sort()];
    const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const occCount = {};
    for (const r of saved) for (const o of tags(r.occasion)) occCount[o] = (occCount[o] || 0) + 1;
    const occasions = Object.entries(occCount).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([o]) => o);
    const today = RB.recipeOfTheDay(saved.filter(suitsDiet), Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5));
    const upcoming = RB.upcomingFestival(iso(new Date()));
    const festCount = upcoming ? saved.filter((r) => suitsDiet(r) && RB.suitsFestival(upcoming.festival, r.title, r.occasion)).length : 0;

    const list = h("div", { class: "list" });
    const daily = h("div");
    function draw() {
      const words = homeState.query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      const fest = RB.FESTIVALS.find((f) => f.name === homeState.festival);
      const shown = saved.filter((r) => {
        if (homeState.fav && !r.favorite) return false;
        if (homeState.quick && !(total(r) && total(r) <= 30)) return false;
        if (!suitsDiet(r)) return false;
        if (homeState.meal && !tags(r.meal).includes(homeState.meal)) return false;
        if (homeState.occasion && !tags(r.occasion).includes(homeState.occasion)) return false;
        if (homeState.chapter && chapterOf(r) !== homeState.chapter) return false;
        if (fest && !RB.suitsFestival(fest, r.title, r.occasion)) return false;
        return matches(r, words);
      });
      const browsing = !words.length && !homeState.fav && !homeState.quick && !homeState.meal && !homeState.occasion && !homeState.chapter && !fest;
      const toCheck = pending.filter((r) => r.status !== STATUS.PROCESSING);
      fill(daily,
        homeState.chapter ? h("button", { class: "chapterpill", onclick: () => { homeState.chapter = null; draw(); } },
          sym("menu_book"), "Chapter: " + homeState.chapter, h("span", { class: "x" }, "✕")) : null,
        homeState.chapter ? h("button", { class: "chapterpill ghostpill", onclick: () => go("#/book/" + encodeURIComponent(homeState.chapter)) },
          sym("print"), "Print as a cookbook") : null,
        fest ? h("button", { class: "chapterpill", onclick: () => { homeState.festival = null; draw(); } },
          fest.emoji + "  For " + fest.name, h("span", { class: "x" }, "✕")) : null,
        browsing && upcoming && festCount ? h("button", { class: "daycard festcard", onclick: () => { tap(); homeState.festival = upcoming.festival.name; draw(); } },
          h("span", { class: "festemo" }, upcoming.festival.emoji),
          h("div", { class: "rowtext" },
            h("div", { class: "eyebrow" }, `✦  ${upcoming.festival.name.toUpperCase()} ${RB.festivalWhen(upcoming.days).toUpperCase()}`),
            h("div", { class: "daytitle" }, plural(festCount, "recipe") + " to make")), h("span", { class: "chev" }, "›")) : null,
        browsing && today ? dayCard(today) : null,
        browsing ? backupBanner(saved) : null,
        // Recipes waiting to be checked: one tidy banner instead of a long list.
        toCheck.length ? h("div", { class: "banner" }, sym("edit"),
          h("div", { class: "rowtext" }, h("div", { class: "bannertitle" }, `${toCheck.length} to check`), h("div", { class: "rowsub" }, "A quick look at each new recipe")),
          h("button", { class: "btn tonal", onclick: () => { reviewSkipped.clear(); go("#/check/" + toCheck[0].id); } }, "Review")) : null);
      fill(list, 
        pending.filter((r) => r.status === STATUS.PROCESSING).map((r) => row(r, () => go("#/edit/" + r.id))),
        section(fest ? "For " + fest.name : homeState.chapter || (words.length ? "Results" : "My recipes"), shown.length),
        shown.length ? shown.slice(0, 300).map((r) => row(r, () => go("#/r/" + r.id)))
          : h("p", { class: "muted pad" }, saved.length ? "Nothing matches." : "No recipes yet."),
        shown.length > 300 ? h("p", { class: "muted pad" }, `Showing 300 of ${shown.length}. Search to narrow down.`) : null,
      );
    }

    const chip = (label, on, click, iconName) => h("button", { class: "chip pill" + (on ? " on" : ""), onclick: () => { tap(); click(); }, "aria-pressed": String(!!on) },
      sym(iconName), h("span", { class: label.length >= 9 ? "long" : "" }, label));
    // The main action on its own full-width button, then the filters in an even 3-column grid.
    const chips = h("div", { class: "filtergrid" });
    const mealChip = (m) => chip(sentence(m), homeState.meal === m, () => { homeState.meal = homeState.meal === m ? null : m; drawChips(); draw(); }, mealIcon(m));
    function drawChips() {
      fill(chips,
        h("button", { class: "cookbtn", onclick: () => go("#/cook") }, sym("restaurant"), "What can I cook?"),
        chip("Favourites", homeState.fav, () => { homeState.fav = !homeState.fav; drawChips(); draw(); }, "favorite"),
        chip("Quick", homeState.quick, () => { homeState.quick = !homeState.quick; drawChips(); draw(); }, "timer"),
        used.has("drink") ? mealChip("drink") : h("span"),
        mainMeals.map(mealChip), mainMeals.length ? Array.from({ length: (3 - mainMeals.length) % 3 }, () => h("span")) : [],
        moreMeals.map(mealChip),
        moreMeals.length % 3 ? Array.from({ length: 3 - (moreMeals.length % 3) }, () => h("span")) : [],
        occasions.map((o) => chip(RB.titleCase(o), homeState.occasion === o, () => { homeState.occasion = homeState.occasion === o ? null : o; drawChips(); draw(); }, "celebration")),
      );
    }
    drawChips(); draw();

    const search = h("input", { type: "search", class: "search", placeholder: "Search name or ingredient", value: homeState.query,
      oninput: (e) => { homeState.query = e.target.value; draw(); } });

    fill(main, 
      topbar("Recipe Pot", { sub: saved.length ? `${saved.length} RECIPE${saved.length === 1 ? "" : "S"}` : null, actions: [
        h("button", { class: "iconbtn round", "aria-label": "Contents", onclick: () => go("#/contents") }, sym("menu_book", "sym ink")),
        h("button", { class: "iconbtn round", "aria-label": "Week plan", onclick: () => go("#/plan") }, sym("calendar_month", "sym ink")),
        h("button", { class: "iconbtn round", "aria-label": "Shopping list", onclick: () => go("#/shop") }, sym("shopping_cart", "sym ink"),
          shopCount() ? h("b", { class: "badge" }, shopCount()) : null),
        h("button", { class: "iconbtn round", "aria-label": "Settings", onclick: () => go("#/settings") }, sym("settings", "sym ink"))] }),
      // On a computer the search and filters sit on the left and the recipes fill the rest as cards.
      h("div", { class: "homegrid" },
        h("aside", { class: "homeside" }, h("div", { class: "pad" }, search, dietSwitch(() => home())), chips, daily,
          !all.length ? welcome() : null),
        list),
      // Add recipe: a round gold button that is always in reach.
      h("button", { class: "fab", "aria-label": "Add recipe", onclick: () => { tap(); addSheet(); } }, sym("add", "sym")),
    );
  }

  const shopCount = () => Settings.shopping.filter((x) => !x.done).length;

  /** Saves every recipe as one file (share sheet on a phone, a download on a computer). True if it went. */
  async function exportAll() {
    const data = await Collection.export();
    const file = new File([JSON.stringify(data)], `recipe-pot-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Recipe Pot backup" }); }
      catch (e) { if (e.name === "AbortError") return false; throw e; }
    } else {
      const a = h("a", { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove();
    }
    Settings.lastBackup = Date.now(); Settings.backupSnooze = 0;
    toast("Backup saved ✓");
    return true;
  }
  /** Your own work since the last backup: new or changed recipes. Aayi's recipes as loaded don't count (they can be loaded again). */
  const unsaved = (saved) => { const since = Settings.lastBackup; return saved.filter((r) => r.updatedAt > since && !(isFamily(r) && r.updatedAt - r.createdAt < 6e4)).length; };
  /** A gentle nudge on the home page: after a month with changes, or sooner after lots of them. "Not now" waits a week. */
  function backupBanner(saved) {
    const n = unsaved(saved), days = (Date.now() - Settings.lastBackup) / 864e5;
    if (!n || Date.now() < Settings.backupSnooze || !(days >= 30 || n >= 25)) return null;
    const b = h("div", { class: "banner" }, sym("cloud_upload"),
      h("div", { class: "rowtext" }, h("div", { class: "bannertitle" }, "Back up your recipes"),
        h("div", { class: "rowsub" }, `${plural(n, "recipe")} new or changed since ${Settings.backedUp ? "your last backup" : "you started"}`)),
      h("button", { class: "btn tonal", onclick: () => exportAll().then((ok) => ok && b.remove()).catch((e) => toast("Couldn't save: " + e.message)) }, "Back up"),
      h("button", { class: "iconbtn", "aria-label": "Not now", onclick: () => { Settings.backupSnooze = Date.now() + 7 * 864e5; b.remove(); } }, icon("x")));
    return b;
  }
  /** Picture for a recipe: your own photo, else the first scanned page; null means use the emoji. */
  const picture = (r) => r.cover || r.photos?.[0] || null;

  /** Featured card: same recipe all day, a different one tomorrow, favouring dishes not cooked lately. */
  function dayCard(r) {
    const pic = picture(r);
    return h("button", { class: "daycard", onclick: () => go("#/r/" + r.id) },
      h("div", { class: "thumb" }, pic ? h("img", { src: photoUrl(pic), alt: "" }) : h("span", { class: "emo" }, recipeEmoji(r))),
      h("div", { class: "rowtext" },
        h("div", { class: "eyebrow" }, "✦  RECIPE OF THE DAY"),
        h("div", { class: "daytitle" }, r.title),
        meta(r) ? h("div", { class: "rowsub" }, meta(r)) : null));
  }

  /** Section heading with a gold hairline and a count. */
  const section = (text, count) => h("h2", { class: "sect" }, h("span", {}, text), h("i", { "aria-hidden": "true" }), h("b", {}, String(count)));

  function row(r, onclick) {
    const sub = r.status === STATUS.PROCESSING ? "Reading…"
      : r.status === STATUS.FAILED ? "Couldn't read: " + (r.error || "unknown error")
      : r.status === STATUS.REVIEW ? (r.error || "Ready to check against the photo") : meta(r);
    return h("button", { class: "row", onclick },
      h("div", { class: "thumb" }, picture(r) ? h("img", { src: photoUrl(picture(r)), alt: "" }) : h("span", { class: "emo" }, recipeEmoji(r))),
      h("div", { class: "rowtext" },
        h("div", { class: "rowtitle" }, r.title || "Untitled", r.favorite ? sym("favorite", "sym fav") : null),
        sub ? h("div", { class: "rowsub" + (r.status === STATUS.FAILED ? " err" : "") }, sub) : null),
      r.status === STATUS.PROCESSING ? h("div", { class: "spinner", "aria-label": "Reading" }) : null);
  }

  function welcome() {
    return h("div", { class: "card pad" },
      h("h3", {}, "Welcome!"),
      h("p", {}, "Load the family recipe collection, or add your own recipes with the Add recipe button."),
      h("button", { class: "btn", onclick: familyDialog }, "Load family recipes"));
  }

  // ------------------------------------------------------------------ add sheet

  function pick(accept, multiple) {
    return new Promise((res) => {
      const i = h("input", { type: "file", accept, multiple, style: "display:none", onchange: () => { res([...i.files]); i.remove(); } });
      document.body.append(i); i.click();
    });
  }

  function addSheet() {
    const close = () => sheet.remove();
    const opt = (title, sub, fn) => h("button", { class: "opt", onclick: () => { close(); fn(); } }, h("b", {}, title), h("span", {}, sub));
    const sheet = h("div", { class: "sheetbg", onclick: (e) => e.target === sheet && close() },
      h("div", { class: "sheet" },
        opt("Take or choose photos", "Recipe cards, notebook pages, cookbook pages", addPhotos),
        opt("Import a file", "PDF, Word (.docx / .doc), text, or a Recipe Pot collection (.json)", importFile),
        opt("Paste, type or dictate", "Text copied with Live Text, or read it aloud with the keyboard mic", () => go("#/text")),
        opt("Load family recipes", "The shared family collection (needs the passphrase)", familyDialog),
        h("button", { class: "btn ghost", onclick: close }, "Cancel")));
    document.body.append(sheet);
  }

  async function addPhotos() {
    const files = await pick("image/*", true);
    if (!files.length) return;
    try { await Reader.fromPhotos(files); toast("Reading your recipe… it will appear under Needs review."); }
    catch (e) { toast("Couldn't use those photos: " + e.message); }
  }

  async function importFile() {
    const [file] = await pick(".pdf,.docx,.doc,.txt,.json,application/pdf,application/json,text/plain", false);
    if (!file) return;
    const name = file.name.toLowerCase();
    try {
      if (name.endsWith(".json")) {
        const { added, skipped } = await Collection.importFile(file);
        toast(`Added ${added} recipes` + (skipped ? ` (${skipped} already here)` : ""));
      } else if (name.endsWith(".pdf")) {
        const pages = await Reader.pdfPageCount(file);
        const one = pages <= 1 ? false : await choose(`This PDF has ${pages} pages`,
          "Is it one recipe over several pages, or one recipe on each page?" + (pages > 8 ? " As one recipe, only the first 8 pages are used." : ""),
          [["One per page", true], ["One recipe", false]]);
        if (one == null) return;
        toast("Reading the PDF…");
        await Reader.fromPdf(file, one);
      } else {
        await Reader.fromDocument(file);
        toast("Reading… new recipes will appear under Needs review.");
      }
    } catch (e) { toast("Couldn't import: " + e.message); }
  }

  function choose(title, text, options) {
    return new Promise((res) => {
      const done = (v) => { dlg.remove(); res(v); };
      const dlg = h("div", { class: "sheetbg" }, h("div", { class: "dialog" },
        h("h3", {}, title), h("p", {}, text),
        h("div", { class: "row-btns" }, h("button", { class: "btn ghost", onclick: () => done(null) }, "Cancel"),
          options.map(([label, v]) => h("button", { class: "btn", onclick: () => done(v) }, label)))));
      document.body.append(dlg);
    });
  }

  function familyDialog() {
    const input = h("input", { type: "password", placeholder: "Passphrase", autocomplete: "off", value: localStorage.getItem("familyPass") || "" });
    const msg = h("p", { class: "muted" });
    const btn = h("button", { class: "btn" }, "Load");
    const dlg = h("div", { class: "sheetbg" }, h("div", { class: "dialog" },
      h("h3", {}, "Family recipes"),
      h("p", {}, "Enter the passphrase you were given. Recipes already on this phone are kept; only new ones are added."),
      input, msg,
      h("div", { class: "row-btns" }, h("button", { class: "btn ghost", onclick: () => dlg.remove() }, "Close"), btn)));
    btn.onclick = async () => {
      btn.disabled = true; msg.textContent = "Loading…";
      try {
        const { added, skipped } = await Collection.loadFamily(input.value);
        dlg.remove();
        toast(added ? `Added ${added} family recipes` : `You already have all ${skipped} family recipes`);
      } catch (e) { msg.textContent = e.message; btn.disabled = false; }
    };
    document.body.append(dlg);
    input.focus();
  }

  // ------------------------------------------------------------------ recipe view

  /** Adds lines to the shopping list: the same item and unit are added together, repeats dropped. Returns how many are new. */
  function addToShopping(lines) {
    const cur = Settings.shopping.map((x) => (x.done ? "✓" : "") + x.text);
    const { list, added } = RB.mergeShopping(cur, lines);
    Settings.shopping = list.map((l) => (l.startsWith("✓") ? { text: l.slice(1), done: true } : { text: l, done: false }));
    return added;
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  /** A small centred dialog. `body` is a list of nodes; returns a function that closes it. */
  function dialogBox(title, body, buttons) {
    const close = () => dlg.remove();
    const dlg = h("div", { class: "sheetbg", onclick: (e) => e.target === dlg && close() }, h("div", { class: "dialog" },
      h("h3", {}, title), body, h("div", { class: "row-btns" }, buttons(close))));
    document.body.append(dlg);
    return close;
  }

  // ------------------------------------------------------------------ week plan

  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const week = () => Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return iso(d); });
  function dayName(day) {
    const [t, tm] = week();
    if (day === t) return "Today";
    if (day === tm) return "Tomorrow";
    return new Date(day + "T12:00").toLocaleDateString("en-GB", { weekday: "long" });
  }
  const shortDate = (day) => new Date(day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const niceDate = (day) => new Date(day + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  /** The plan without days already past. */
  const currentPlan = () => Settings.plan.filter((l) => l.slice(0, 10) >= iso(new Date()));

  function pickDay(r) {
    dialogBox("Cook it on…", h("div", { class: "daylist" }, week().map((d) => h("button", { class: "opt", onclick: () => {
      Settings.plan = [...new Set([...currentPlan(), d + "|" + r.id])]; closeIt(); toast("📅 Planned for " + dayName(d));
    } }, h("b", {}, dayName(d)), h("span", {}, shortDate(d))))), (close) => { closeIt = close; return [h("button", { class: "btn ghost", onclick: close }, "Cancel")]; });
    var closeIt;
  }

  async function plan() {
    const saved = (await Store.all()).filter((r) => r.status === STATUS.SAVED);
    const byId = new Map(saved.map((r) => [String(r.id), r]));
    let lines = currentPlan(); Settings.plan = lines;
    const body = h("div", { class: "list" });
    const save = (v) => { lines = v; Settings.plan = v; draw(); };
    function picker(day) {
      const q = h("input", { type: "search", class: "search", placeholder: "Search" });
      const list = h("div", { class: "pickerlist" });
      const drawList = () => {
        const words = q.value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        const shown = saved.filter((r) => suitsDiet(r) && matches(r, words)).sort((a, b) => (b.favorite - a.favorite) || a.title.localeCompare(b.title)).slice(0, 80);
        fill(list, shown.map((r) => h("button", { class: "opt pick", onclick: () => { close(); save([...new Set([...lines, day + "|" + r.id])]); } },
          h("span", { class: "emo" }, recipeEmoji(r)), h("b", {}, r.title))));
      };
      q.oninput = drawList; drawList();
      const close = dialogBox("Cook on " + dayName(day), [q, list], (c) => [h("button", { class: "btn ghost", onclick: c }, "Close")]);
      q.focus();
    }
    function draw() {
      const entries = lines.map((l) => [l.slice(0, 10), l.slice(11), l]).filter(([, id]) => byId.has(id));
      fill(body, h("div", { class: "plandays" }, week().map((d) => h("div", { class: "planday" },
        h("h2", { class: "sect day" }, h("span", {}, dayName(d)), h("small", {}, shortDate(d)), h("i", { "aria-hidden": "true" }),
          h("button", { class: "linkbtn", onclick: () => picker(d) }, "+ Add")),
        entries.filter(([day]) => day === d).map(([, id, l]) => {
          const r = byId.get(id);
          return h("div", { class: "row planrow" },
            h("button", { class: "rowtext", onclick: () => go("#/r/" + r.id) }, h("span", { class: "emo" }, recipeEmoji(r)), h("span", { class: "rowtitle" }, r.title)),
            h("button", { class: "iconbtn", "aria-label": "Remove from plan", onclick: () => { save(lines.filter((x) => x !== l)); toast("Removed from the plan", () => save([...new Set([...lines, l])])); } }, icon("x")));
        })))),
        entries.length ? h("div", { class: "savebar" }, h("button", { class: "btn wide", onclick: () => {
          const have = Settings.pantry;
          const want = entries.flatMap(([, id]) => byId.get(id).ingredients
            .filter((i) => !i.optional && !RB.isStaple(i.item) && !have.some((x) => RB.haveMatches(x, i.item))).map((i) => (Settings.metric ? RB.toMetric(i.raw) : i.raw)));
          const n = addToShopping(want);
          toast(`🛒 ${plural(n, "new item")}, amounts added together`);
        } }, sym("shopping_cart", "sym ink"), "Shop for the week")) : null);
      const n = entries.length;
      main.querySelector(".barsub").textContent = `${n} MEAL${n === 1 ? "" : "S"} PLANNED`;
    }
    fill(main, topbar("This week", { back: true, sub: " " }), body);
    draw();
  }

  /** Hands-free: listens once and adds what you say ("onions, two tomatoes and milk") to the shopping list. */
  function addByVoice(after) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast("Voice isn't available here: tap the box and use your keyboard's microphone."); return false; }
    const rec = new SR();
    rec.lang = navigator.language || "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1;
    toast("🎤 Listening… say the items");
    rec.onresult = (e) => {
      const items = RB.splitSpoken(e.results[0][0].transcript);
      const n = addToShopping(items);
      toast(n ? `🛒 Added ${items.join(", ")}` : "Already on your list");
      after?.();
    };
    rec.onerror = (e) => toast(e.error === "not-allowed" || e.error === "service-not-allowed"
      ? "Allow the microphone to add items by voice" : e.error === "no-speech" ? "Didn't hear anything, try again" : "Couldn't listen: " + e.error);
    try { rec.start(); } catch (e) { toast("Couldn't listen: " + e.message); }
    return true;
  }

  // Cooking timers keep running while you move around the app.
  const timers = [];
  let timerLoop = 0, wakeLock = null, cooking = false;
  /** Keeps the screen on while cooking or a timer runs; the browser drops the lock when the app is hidden. */
  async function keepAwake(on) {
    if (on) { try { if (!wakeLock || wakeLock.released) wakeLock = await navigator.wakeLock?.request("screen"); } catch {} }
    else { try { await wakeLock?.release?.(); } catch {} wakeLock = null; }
  }
  // Back in the app: ring any timer that finished while it was hidden (an iPhone pauses web apps in the background).
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (timers.length) tickTimers();
    if (cooking || timers.length) keepAwake(true);
  });
  const timerBar = h("div", { class: "timerbar", hidden: true });
  document.body.append(timerBar);
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      setTimeout(() => ctx.close?.(), 2000);
      [0, 0.45, 0.9].forEach((t) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.3, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.35);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.4);
      });
    } catch {}
    navigator.vibrate?.([400, 200, 400, 200, 400]);
  }
  function tickTimers() {
    const now = Date.now();
    for (const t of [...timers]) if (t.endsAt <= now) {
      timers.splice(timers.indexOf(t), 1); beep();
      const late = Math.round((now - t.endsAt) / 60e3);
      toast("⏰ " + t.label + (late >= 1 ? ` finished ${plural(late, "minute")} ago` : " is up"));
    }
    timerBar.hidden = !timers.length;
    fill(timerBar, timers.map((t) => h("div", { class: "timer" },
      h("span", {}, "⏱  " + t.label), h("b", {}, RB.clock(Math.ceil((t.endsAt - now) / 1000))),
      h("button", { class: "linkbtn", onclick: () => { timers.splice(timers.indexOf(t), 1); tickTimers(); } }, "Stop"))));
    if (!timers.length) { clearInterval(timerLoop); timerLoop = 0; if (!cooking) keepAwake(false); }
  }
  async function startTimer(label, seconds) {
    timers.push({ label, endsAt: Date.now() + seconds * 1000 });
    // Once: an iPhone can't ring for a web app that is closed or locked, so say so.
    if (/iPhone|iPad/.test(navigator.userAgent) && !localStorage.getItem("timerHint")) {
      try { localStorage.setItem("timerHint", "1"); } catch {}
      toast("Keep Recipe Pot open for the timer to ring. The screen stays on until it's done.");
    }
    if (!timerLoop) timerLoop = setInterval(tickTimers, 1000);
    keepAwake(true);
    tickTimers();
  }

  /** Draws the recipe as a classy picture card and opens the share sheet (WhatsApp etc.). */
  async function shareCard(r, factor) {
    await document.fonts.ready;
    const W = 1080, PAD = 72, font = (w, s) => `${w} ${s}px Kalidoscope, sans-serif`;
    const c = document.createElement("canvas"), x = c.getContext("2d");
    function wrap(text, size, weight, width) {
      x.font = font(weight, size);
      const out = [];
      for (const para of String(text).split("\n")) {
        let line = "";
        for (const w of para.split(" ")) {
          const t = line ? line + " " + w : w;
          if (x.measureText(t).width > width && line) { out.push(line); line = w; } else line = t;
        }
        out.push(line);
      }
      return out;
    }
    const pic = picture(r);
    let img = null;
    if (pic) { try { img = await createImageBitmap(pic); } catch {} }
    const photoH = img ? 620 : 0, tw = W - 2 * PAD;
    const title = wrap(r.title, 74, 700, tw);
    const metaTxt = [total(r) && `⏱ ${total(r)} min`, r.servings && `🍽 serves ${RB.formatAmount(+r.servings * factor)}`].filter(Boolean).join("    ");
    const ings = r.ingredients.flatMap((i) => wrap("•  " + RB.scaleLine(i.raw, factor), 38, 400, tw));
    const steps = r.steps.flatMap((s, i) => [...wrap(`${i + 1}.  ${s.text}`, 36, 400, tw), ""]);
    const headH = PAD + title.length * 86 + (metaTxt ? 56 : 0) + PAD;
    const H = Math.min(photoH + headH + 90 + ings.length * 50 + 90 + steps.length * 46 + 140, 9000);
    c.width = W; c.height = H;
    x.fillStyle = "#f8f6f0"; x.fillRect(0, 0, W, H);
    let y = 0;
    if (img) {
      const s = Math.max(W / img.width, photoH / img.height), sw = W / s, sh = photoH / s;
      x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, W, photoH); y = photoH;
    }
    x.fillStyle = "#23432f"; x.fillRect(0, y, W, headH);
    x.fillStyle = "#9c7a3c"; x.fillRect(0, y + headH - 6, W, 6);
    x.fillStyle = "#f8f6f0"; x.font = font(700, 74); x.textBaseline = "top";
    y += PAD; for (const l of title) { x.fillText(l, PAD, y); y += 86; }
    if (metaTxt) { x.fillStyle = "#dce6d5"; x.font = font(400, 36); x.fillText(metaTxt, PAD, y + 6); y += 56; }
    y += PAD;
    function section(name) {
      y += 40; x.font = font(700, 46); x.fillStyle = "#23432f"; x.fillText(name, PAD, y);
      const end = PAD + x.measureText(name).width + 28;
      x.fillStyle = "#9c7a3c"; x.fillRect(end, y + 26, W - PAD - end, 2); y += 76;
    }
    section(factor === 1 ? "Ingredients" : `Ingredients  (×${RB.formatAmount(factor)})`);
    x.fillStyle = "#1c2620"; x.font = font(400, 38); for (const l of ings) { x.fillText(l, PAD, y); y += 50; }
    section("Method");
    x.fillStyle = "#1c2620"; x.font = font(400, 36); for (const l of steps) { x.fillText(l, PAD, y); y += 46; }
    x.fillStyle = "#edebe3"; x.fillRect(0, H - 96, W, 96);
    x.fillStyle = "#5f6f63"; x.font = font(400, 34); x.textAlign = "center"; x.fillText("🌿  Shared from Recipe Pot", W / 2, H - 64);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    const file = new File([blob], (r.title || "recipe").replace(/[^\w ]+/g, "") + ".png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: r.title }); return; } catch (e) { if (e.name === "AbortError") return; } }
    const a = h("a", { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove();
  }

  const detailState = { id: null, factor: 1 };
  async function detail(id) {
    const r = await Store.get(id);
    if (!r) return go("#/");
    if (detailState.id !== r.id) Object.assign(detailState, { id: r.id, factor: 1, askPhoto: false });
    const factor = detailState.factor;
    const metric = Settings.metric;
    const show = (line) => { const l = RB.scaleLine(line, factor); return metric ? RB.toMetric(l) : l; };
    const imperial = r.ingredients.some((i) => RB.hasImperial(i.raw)) || r.steps.some((x) => RB.hasImperial(x.text));
    const fav = h("button", { class: "iconbtn", "aria-label": r.favorite ? "Remove from favourites" : "Add to favourites",
      onclick: async () => { tap(); r.favorite = !r.favorite; await Store.put(r); render(); } }, sym("favorite", r.favorite ? "sym filled" : "sym ink"));
    const kind = dietOf(r);
    const allTags = [...new Set([r.cuisine, r.meal, r.method, r.occasion].flatMap(tags))];
    const pic = picture(r);
    const photoInput = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
      const f = photoInput.files[0]; if (!f) return;
      r.cover = await RB.toJpeg(f); r.coverStamp = Date.now(); await Store.put(r); detailState.askPhoto = false; toast("Photo set"); render();
    } });
    const days = r.lastCooked ? Math.floor((Date.now() - r.lastCooked) / 864e5) : null;
    const tile = (iconName, label, onclick) => h("button", { class: "chip tile", onclick }, sym(iconName), h("span", {}, label));
    fill(main, 
      topbar("", { back: true, actions: [
        h("button", { class: "iconbtn", "aria-label": "Add to shopping list by voice", onclick: () => addByVoice() }, sym("mic", "sym ink")),
        fav,
        h("button", { class: "iconbtn", "aria-label": "Print", onclick: () => window.print() }, sym("print", "sym ink")),
        h("button", { class: "iconbtn", "aria-label": "Edit", onclick: () => go("#/edit/" + r.id) }, sym("edit", "sym ink"))] }),
      h("div", { class: "hero" }, pic ? h("img", { src: photoUrl(pic), alt: "" }) : h("span", { class: "emo" }, recipeEmoji(r)),
        h("button", { class: "herobtn", onclick: () => photoInput.click() }, sym("photo_camera"), r.cover ? "Change photo" : "Add your photo"), photoInput),
      h("article", { class: "pad recipe" },
        h("div", { class: "printbrand" }, "RECIPE POT"),
        isFamily(r) ? h("div", { class: "ribbon" }, "✦  FROM AAYI'S KITCHEN  ·  " + chapterOf(r).toUpperCase()) : null,
        h("h1", { class: "title" }, r.title),
        h("p", { class: "muted" }, [r.author && !isFamily(r) && (/book|types of/i.test(r.author) ? r.author : "by " + r.author),
          r.prepMinutes && `prep ${r.prepMinutes} min`, r.cookMinutes && `cook ${r.cookMinutes} min`,
          r.servings && `serves ${RB.formatAmount(+r.servings * factor)}`].filter(Boolean).join(" · ")),
        days != null ? h("p", { class: "gold" }, sym("skillet"), "Last cooked " + (days === 0 ? "today" : days === 1 ? "yesterday" : days + " days ago")) : null,
        kind || allTags.length ? h("div", { class: "tags" },
          kind ? h("span", { class: "tag diet " + (kind === "Non-veg" ? "nonveg" : "veg") }, sym(kind === "Vegan" ? "eco" : kind === "Veg" ? "veg" : "nonveg"), kind) : null,
          RB.isJain(r.title, r.ingredients.map((i) => i.item || i.raw)) ? h("span", { class: "tag" }, "Jain") : null,
          allTags.map((t) => h("span", { class: "tag" }, RB.titleCase(t)))) : null,
        h("div", { class: "startrow" },
          h("button", { class: "btn startbtn", onclick: () => { tap(); go("#/cookmode/" + r.id); } }, sym("cooking", "sym ink"), "Start cooking"),
          h("button", { class: "chip tile slim", "aria-label": "Add to shopping list", onclick: () => {
            const have = Settings.pantry;
            const lines = r.ingredients.filter((i) => !RB.isStaple(i.item) && !have.some((x) => RB.haveMatches(x, i.item))).map((i) => show(i.raw));
            const n = addToShopping(lines);
            toast(n === lines.length ? `🛒 Added ${plural(n, "item")}` : `🛒 Added ${n}, updated ${lines.length - n} already on the list`);
          } }, sym("shopping_cart"))),
        h("div", { class: "actiongrid" },
          tile("skillet", "I cooked this", () => { tap(); cookedNote(r); }),
          tile("calendar_month", "Add to plan", () => pickDay(r)),
          tile("ios_share", "Share card", () => shareCard(r, factor).catch((e) => toast("Couldn't make the card: " + e.message)))),
        detailState.askPhoto ? h("div", { class: "banner" }, sym("photo_camera"),
          h("div", { class: "rowtext" }, h("div", { class: "bannertitle" }, "Enjoy!"), h("div", { class: "rowsub" }, "Add a photo of your dish?")),
          h("button", { class: "btn tonal", onclick: () => { detailState.askPhoto = false; photoInput.click(); } }, "Add photo"),
          h("button", { class: "iconbtn", "aria-label": "Not now", onclick: () => { detailState.askPhoto = false; render(); } }, icon("x"))) : null,
        // Ingredients beside the method on a computer; one after the other on a phone.
        h("div", { class: "cookcols" }, h("section", { class: "ingcol" },
        section2("Ingredients"),
        h("div", { class: "scalegrid" + (imperial || metric ? " five" : "") },
          imperial || metric ? h("button", { class: "chip metric" + (metric ? " on" : ""), onclick: () => { tap(); Settings.metric = !metric; detail(id); } }, "g / ml") : null,
          [0.5, 1, 2, 3].map((v) => h("button", { class: "chip" + (factor === v ? " on" : ""),
            onclick: () => { detailState.factor = v; detail(id); } }, v === 1 && !(imperial || metric) ? "Original" : RB.formatAmount(v) + "×"))),
        h("ul", { class: "ings" }, r.ingredients.map((i) => h("li", {}, show(i.raw) + (i.optional && !/optional/i.test(i.raw) ? " (optional)" : ""))))),
        h("section", { class: "methodcol" },
        section2("Method"),
        h("ol", { class: "steps" }, r.steps.map((s, n) => h("li", {}, metric ? RB.toMetric(s.text) : s.text,
          RB.durations(s.text).length ? h("div", { class: "timers" }, RB.durations(s.text).map((d) =>
            h("button", { class: "timerchip", onclick: () => startTimer(`Step ${n + 1} · ${d.label}`, d.seconds) }, sym("timer"), "Start " + d.label))) : null))))),
        r.journal?.length ? [section2("Your notes"), h("ul", { class: "journal" }, r.journal.map((line) => {
          const [d, note] = line.split("\t");
          return h("li", {}, h("div", {}, h("small", {}, niceDate(d)), h("p", {}, note)),
            h("button", { class: "iconbtn", "aria-label": "Delete note", onclick: async () => {
              const i = r.journal.indexOf(line);
              r.journal = r.journal.filter((x) => x !== line); await Store.put(r); render();
              toast("Note deleted", async () => { const now = await Store.get(r.id); if (!now) return; const j = [...(now.journal || [])]; j.splice(Math.min(i, j.length), 0, line); now.journal = j; await Store.put(now); render(); });
            } }, icon("x")));
        }))] : null,
        r.notes ? [section2("Notes"), h("p", { class: "notes" }, r.notes)] : null,
        // The original pages, kept like a keepsake.
        r.photos?.length ? [section2(isFamily(r) ? "Aayi's original page" : "Original page"), photoStrip(r.photos, "small")] : null,
        r.cover ? h("button", { class: "linkbtn", onclick: async () => { delete r.cover; delete r.coverStamp; await Store.put(r); render(); } }, "Remove my photo") : null));
  }
  /** "How did it go?" after cooking: marks it cooked, keeps a dated note, then offers a photo. */
  function cookedNote(r, after) {
    const ta = h("textarea", { rows: 3, placeholder: "e.g. Less chilli, doubled for guests" });
    const save = async (close) => {
      close();
      r.lastCooked = Date.now();
      const note = ta.value.trim().replace(/\s+/g, " "); // one line, no tabs (the date and note are tab-separated)
      if (note) r.journal = [iso(new Date()) + "\t" + note, ...(r.journal || [])];
      await Store.put(r);
      detailState.id = r.id; detailState.askPhoto = !r.cover; // a real photo of the dish makes the collection look its best
      if (r.cover) toast("Enjoy! Marked as cooked today.");
      if (after) after(); else render();
    };
    dialogBox("How did it go?", [h("p", { class: "muted" }, "A note for next time, kept with the recipe (optional)."), ta],
      (close) => [h("button", { class: "btn ghost", onclick: close }, "Cancel"), h("button", { class: "btn", onclick: () => save(close) }, "Save")]);
    ta.focus();
  }

  /** Recipe-page heading with a gold hairline. */
  const section2 = (text) => h("h2", { class: "sect" }, h("span", {}, text), h("i", { "aria-hidden": "true" }));

  // ------------------------------------------------------------------ cooking mode

  /** Stops cooking mode's voice when you leave the screen. */
  let leaveCookMode = null;

  /** Hands-free cooking: one step at a time in big letters, read aloud, moved on by voice. The screen stays on. */
  async function cookMode(id) {
    const r = await Store.get(id);
    if (!r) return go("#/");
    const conv = (t) => (Settings.metric ? RB.toMetric(t) : t);
    const ings = r.ingredients.map((i) => conv(i.raw)), steps = r.steps.map((x) => conv(x.text));
    const pages = 1 + steps.length;
    let page = 0, handsFree = false, rec = null, heard = "", gone = false;
    let speak = localStorage.getItem("readAloud") !== "0";
    cooking = true; keepAwake(true);
    const synth = window.speechSynthesis;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const pageText = () => (page === 0 ? "You will need: " + ings.join(", ") : `Step ${page}. ${steps[page - 1]}`);
    function say(t) {
      if (!synth || !speak) { listen(); return; }
      synth.cancel();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = "en-IN"; u.rate = 0.95;
      u.onend = () => listen();
      synth.speak(u);
    }
    let lastHeard = Date.now();
    function listen() {
      if (!handsFree || !SR || gone || synth?.speaking || document.hidden) return;
      // Save the battery: hands-free switches itself off after 15 minutes with no command.
      if (Date.now() - lastHeard > 15 * 60e3) { handsFree = false; draw(); toast("Hands-free turned off after 15 quiet minutes"); return; }
      try { rec?.abort(); } catch {}
      rec = new SR();
      rec.lang = navigator.language || "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onresult = (e) => { lastHeard = Date.now(); command(e.results[0][0].transcript); };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { handsFree = false; draw(); toast("Allow the microphone for hands-free"); }
      };
      rec.onend = () => setTimeout(() => { if (handsFree && !gone && !synth?.speaking) listen(); }, 350);
      try { rec.start(); } catch {}
    }
    function command(said) {
      const t = said.toLowerCase();
      heard = said;
      if (/\b(next|continue|done|forward)\b/.test(t)) { if (page < pages - 1) goTo(page + 1); else say("That was the last step. Enjoy!"); }
      else if (/\b(back|previous|before)\b/.test(t)) goTo(page - 1);
      else if (/\b(repeat|again|read)\b/.test(t)) say(pageText());
      else if (/\bingredients\b/.test(t)) goTo(0);
      else if (/\b(stop|cancel)\b/.test(t) && timers.length) { timers.splice(0); tickTimers(); say("Timers stopped"); }
      else if (/\b(timer|start)\b/.test(t)) {
        const d = RB.durations(steps[page - 1] || "")[0] || RB.durations(said)[0];
        if (d) { startTimer(`Step ${page} · ${d.label}`, d.seconds); say("Timer started for " + d.label); }
        else say("Say, for example, start timer 5 minutes");
      } else { draw(); listen(); }
    }
    function goTo(n) { if (n < 0 || n >= pages) return; page = n; tap(); draw(); say(pageText()); }
    const onVisible = () => { if (!document.hidden && !gone) listen(); };
    document.addEventListener("visibilitychange", onVisible);
    leaveCookMode = () => {
      gone = true; handsFree = false; try { rec?.abort(); } catch {} synth?.cancel(); leaveCookMode = null;
      document.removeEventListener("visibilitychange", onVisible);
      cooking = false; if (!timers.length) keepAwake(false);
    };

    const sub = h("div", { class: "barsub" });
    const speaker = h("button", { class: "iconbtn", "aria-label": "Read aloud", onclick: () => {
      speak = !speak; localStorage.setItem("readAloud", speak ? "1" : "0"); if (speak) say(pageText()); else synth?.cancel(); draw();
    } }, sym("volume_up", "sym"));
    const body = h("div", { class: "cookmode" });
    function draw() {
      sub.textContent = page === 0 ? "INGREDIENTS" : `STEP ${page} OF ${steps.length}`;
      speaker.classList.toggle("off", !speak);
      const last = page === pages - 1;
      const times = page ? RB.durations(steps[page - 1]) : [];
      fill(body,
        h("div", { class: "progress" }, h("div", { style: `width:${Math.round(((page + 1) / pages) * 100)}%` })),
        h("div", { class: "stepview" }, page === 0
          ? [h("h2", { class: "needtitle" }, "You will need"), h("ul", { class: "bigings" }, ings.map((x) => h("li", {}, x)))]
          : [h("p", { class: "bigstep" }, steps[page - 1]),
            times.length ? h("div", { class: "timers" }, times.map((d) => h("button", { class: "timerchip big", onclick: () => { tap(); startTimer(`Step ${page} · ${d.label}`, d.seconds); } }, sym("timer"), "Start " + d.label))) : null]),
        h("button", { class: "handsfree" + (handsFree ? " on" : ""), onclick: () => {
          if (!SR) { toast("Voice commands aren't available in this browser"); return; }
          handsFree = !handsFree; lastHeard = Date.now();
          if (handsFree) say("Hands free is on. Say next, back, repeat or start timer."); else { try { rec?.abort(); } catch {} }
          draw();
        } }, sym("mic", "sym"), h("div", {}, h("b", {}, handsFree ? "Hands-free is on" : "Hands-free: tap to turn on"),
          h("small", {}, handsFree && heard ? `Heard: “${heard}”` : "Say “next”, “back”, “repeat” or “start timer”"))),
        h("div", { class: "cooknav" },
          h("button", { class: "btn ghost big", disabled: page === 0, onclick: () => goTo(page - 1) }, sym("skip_previous", "sym ink"), "Back"),
          h("button", { class: "btn big", onclick: () => {
            if (!last) return goTo(page + 1);
            handsFree = false; try { rec?.abort(); } catch {} synth?.cancel();
            cookedNote(r, () => go("#/r/" + r.id));
          } }, last ? "Finished" : page === 0 ? "Start" : "Next", last ? null : sym("skip_next", "sym ink"))));
    }
    const bar = topbar(r.title, { back: true, actions: [speaker] });
    bar.querySelector(".titles").append(sub);
    fill(main, bar, body);
    draw();
    say(pageText());
  }

  // ------------------------------------------------------------------ tour and guide

  const TOUR = [
    [null, "Welcome to Recipe Pot", "Aayi's recipes and yours, together in one pot. Here is a quick look round — it takes a minute."],
    ["add", "Add a recipe", "Tap the round gold + to photograph a recipe card or notebook page, import a PDF or Word file, or paste text copied with Live Text."],
    ["search", "Find it again", "Search by name or ingredient — local names work too: jeera, tendli, kothimbir, bhindi. Tap the pills to show breakfasts, desserts, festival dishes and more, or open Contents to browse by chapter."],
    ["restaurant", "What can I cook?", "Tell it what's in your kitchen and it shows the dishes you can make now, and what's missing for the rest. Things you tick off on the shopping list are remembered as bought."],
    ["cooking", "Cook hands-free", "On a recipe, tap Start cooking: one step at a time in big letters, read aloud. Turn on Hands-free and just say “next”, “back”, “repeat” or “start timer”."],
    ["calendar_month", "Plan and shop", "Plan the week with the calendar button, then shop for the week in one tap. The list adds amounts together and sorts items by shop section. Tap the microphone to add things by voice."],
    ["skillet", "Make it yours", "After cooking, tap I cooked this to keep a note for next time and add a photo of your dish. Recipes added on the Android phone arrive here by themselves."],
  ];
  function showTour() {
    let i = 0;
    const done = () => { Settings.tourSeen = true; ov.remove(); };
    const cards = h("div", { class: "tourcards", onscroll: () => { clearTimeout(cards.t); cards.t = setTimeout(() => { const n = Math.round(cards.scrollLeft / cards.clientWidth); if (n !== i) { i = n; draw(); } }, 120); } },
      TOUR.map(([ic, title, text]) => h("div", { class: "tourcard" },
        h("div", { class: "tourcircle" }, ic ? sym(ic, "sym") : h("span", { class: "emo" }, "🍲")),
        h("h2", {}, title), h("p", {}, text))));
    const dots = h("div", { class: "dots" });
    const next = h("button", { class: "btn wide big", onclick: () => {
      if (i === TOUR.length - 1) return done();
      i += 1; draw(); const to = i * cards.clientWidth; cards.scrollTo({ left: to, behavior: "smooth" });
      setTimeout(() => { if (Math.abs(cards.scrollLeft - to) > 4) cards.scrollLeft = to; }, 600);
    } });
    function draw() {
      fill(dots, TOUR.map((_, n) => h("i", { class: n === i ? "on" : "" })));
      next.textContent = i === TOUR.length - 1 ? "Start cooking" : "Next";
    }
    const ov = h("div", { class: "tour", role: "dialog", "aria-label": "Tour" },
      h("button", { class: "linkbtn skip", onclick: done }, "Skip"), cards, dots, next);
    document.body.append(ov);
    draw();
  }

  const GUIDE = [
    ["add", "Adding recipes", [
      "Tap the round gold + and choose Take or choose photos for recipe cards, notebook or cookbook pages. Several pages make one recipe.",
      "Import a file reads PDFs, Word documents, text, and Recipe Pot collection files (.json).",
      "Paste, type or dictate: copy text from a photo with Live Text (press and hold the text in Photos) and paste it in.",
      "New recipes wait under “to check”. Tap Review to go through them one by one, fix anything misread, then Save & next.",
      "Handwriting reads best with a free Gemini key (Settings)."]],
    ["search", "Finding recipes", [
      "Search looks at names, ingredients and steps. Local names work: jeera finds cumin, tendli finds ivy gourd, kothimbir finds coriander leaves.",
      "The switch under the search box — All, Veg, Vegan, Jain (no onion, garlic or root vegetables) or Non-veg (eggs count as non-veg) — applies everywhere and is remembered.",
      "The pills show favourites, quick dishes (30 minutes or less), each meal and course, and occasions.",
      "Contents (the book button) lists every chapter: Aayi's books first, then cookbooks, then your own.",
      "Before a festival, a card on the home screen shows the dishes usually made for it."]],
    ["restaurant", "What can I cook?", [
      "Add what you have; recipes are ranked by how few things are missing. Salt, oil, sugar and water are always assumed.",
      "Ticking an item on the shopping list adds it to what you have."]],
    ["cooking", "Cooking mode", [
      "On a recipe, tap Start cooking. The ingredients come first, then one step per screen. The screen stays on.",
      "The speaker button reads each step aloud.",
      "Turn on Hands-free and say “next”, “back”, “repeat”, “ingredients”, “start timer” or “stop”. The first time, allow the microphone.",
      "Tap a time such as “Start 10 min” to set a timer; it rings when done."]],
    ["timer", "On a recipe", [
      "½×, 2× and 3× scale the amounts. g / ml (shown when a recipe uses cups, pounds or °F) changes them to metric.",
      "The cart adds what you don't already have to the shopping list. Add to plan puts it on a day this week.",
      "I cooked this keeps a dated note for next time (shown under Your notes) and offers to add a photo of your dish.",
      "Print and Share card make a neat page to print or send on WhatsApp."]],
    ["calendar_month", "Week plan", [
      "The calendar button shows today and the next six days. Tap + Add to choose a dish for a day.",
      "Shop for the week puts everything on the list in one go; the same items are added together."]],
    ["shopping_cart", "Shopping list", [
      "Items are sorted by shop section: vegetables, dairy, spices and so on.",
      "Tap the microphone and say “onions, two tomatoes and milk”. Amounts of the same thing are added together.",
      "Tick items in the shop; Clear ticked tidies up. Share list sends it on WhatsApp."]],
    ["cloud_upload", "Backup and the Android phone", [
      "Settings → Export all recipes saves everything, including your notes, as one file for Files or iCloud Drive. The home page reminds you when it's been a while.",
      "Deleted something by mistake? Tap Undo at the bottom of the screen straight away.",
      "Add Recipe Pot to your Home Screen so the iPhone keeps your recipes permanently.",
      "Recipes sent from the Android app (Settings → Send to iPhone there) arrive here by themselves when you open Recipe Pot."]],
    ["menu_book", "On a computer", [
      "Open the same web address in a computer browser: recipes show as cards, and a recipe shows the ingredients beside the method.",
      "When checking a recipe, the original page shows large beside the boxes. Click it to zoom in.",
      "Keys: / to search, Esc to close or go back, and in cooking mode the arrow keys or space bar for the next and previous step.",
      "Print a chapter as a cookbook: open Contents, pick a chapter, then Print as a cookbook. Choose Save as PDF to keep it or have it printed and bound."]],
  ];
  function guide() {
    fill(main, topbar("Guide", { back: true, sub: "HOW TO USE RECIPE POT" }),
      h("div", { class: "pad guide" },
        h("button", { class: "btn ghost wide", onclick: showTour }, "Take the tour again"),
        GUIDE.map(([ic, title, points]) => [
          h("h2", { class: "sect" }, sym(ic), h("span", {}, title), h("i", { "aria-hidden": "true" })),
          h("ul", { class: "ings" }, points.map((p) => h("li", {}, p)))])));
  }

  // ------------------------------------------------------------------ contents

  /** A chapter as a printed cookbook: cover, contents, then one recipe per page. Print, or Save as PDF from the print window. */
  async function book(name) {
    const list = (await Store.all()).filter((r) => r.status === STATUS.SAVED && chapterOf(r) === name)
      .sort((a, b) => a.title.localeCompare(b.title));
    if (!list.length) return go("#/contents");
    const family = isFamily(list[0]);
    const when = new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    const printBtn = () => h("button", { class: "btn", onclick: () => window.print() }, sym("print", "sym ink"), "Print or save as PDF");
    const page = (r, n) => h("article", { class: "bookrecipe", id: "b" + r.id },
      h("div", { class: "bookhead" },
        h("div", { class: "booknum" }, String(n + 1)),
        h("div", {}, h("h2", {}, r.title),
          h("p", { class: "muted" }, [r.prepMinutes && `prep ${r.prepMinutes} min`, r.cookMinutes && `cook ${r.cookMinutes} min`, r.servings && `serves ${r.servings}`].filter(Boolean).join(" · ")))),
      r.cover ? h("img", { class: "bookphoto", src: photoUrl(r.cover), alt: "" }) : null,
      h("div", { class: "bookcols" },
        h("section", {}, h("h3", {}, "Ingredients"), h("ul", { class: "ings" }, r.ingredients.map((i) => h("li", {}, i.raw)))),
        h("section", {}, h("h3", {}, "Method"), h("ol", { class: "steps" }, r.steps.map((x) => h("li", {}, x.text))))),
      r.notes ? h("p", { class: "notes" }, h("b", {}, "Notes: "), r.notes) : null,
      r.journal?.length ? h("div", { class: "booknotes" }, h("h3", {}, "From our kitchen"),
        r.journal.slice(0, 5).map((line) => { const [d, note] = line.split("\t"); return h("p", {}, h("small", {}, niceDate(d)), " ", note); })) : null);
    fill(main, topbar("Cookbook", { back: true, sub: `${plural(list.length, "RECIPE").toUpperCase()}` }),
      h("div", { class: "pad bookbar" },
        h("p", {}, "This is how the printed book will look: a cover, a contents page, then each recipe on its own page. In the print window you can choose ", h("b", {}, "Save as PDF"), " to keep it or send it to a print shop."),
        printBtn()),
      h("div", { class: "book" },
        h("section", { class: "bookcover" },
          h("div", { class: "bookbrand" }, "RECIPE POT"),
          family ? h("div", { class: "ribbon" }, "✦  FROM AAYI'S KITCHEN") : null,
          h("h1", {}, name),
          h("div", { class: "bookrule" }),
          h("p", {}, plural(list.length, "recipe") + " · " + when)),
        h("section", { class: "bookcontents" },
          h("h2", {}, "Contents"),
          h("ol", {}, list.map((r) => h("li", {}, h("a", { href: "#b" + r.id, onclick: (e) => { e.preventDefault(); document.getElementById("b" + r.id)?.scrollIntoView({ behavior: "smooth" }); } }, r.title))))),
        list.map(page)));
  }

  /** A cookbook-style contents page: Aayi's books first, then other sources, then your own recipes. */
  async function contents() {
    const saved = (await Store.all()).filter((r) => r.status === STATUS.SAVED);
    const groups = new Map();
    for (const r of saved) { const c = chapterOf(r); if (!groups.has(c)) groups.set(c, []); groups.get(c).push(r); }
    const rank = ([name, list]) => (isFamily(list[0]) ? 0 : name === "My recipes" ? 2 : 1);
    const chapters = [...groups].sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]));
    const heads = ["From Aayi's kitchen", "Cookbooks", "Your own"];
    let last = -1;
    fill(main, topbar("Contents", { back: true, sub: `${chapters.length} CHAPTERS` }),
      h("div", { class: "list" }, chapters.map(([name, list]) => {
        const g = rank([name, list]);
        const head = g !== last ? section2(heads[g]) : null; last = g;
        const cover = list.find((r) => r.cover)?.cover;
        return [head, h("button", { class: "row", onclick: () => { homeState.chapter = name; go("#/"); } },
          h("div", { class: "thumb" }, cover ? h("img", { src: photoUrl(cover), alt: "" }) : sym("menu_book")),
          h("div", { class: "rowtext" }, h("div", { class: "rowtitle" }, name), h("div", { class: "rowsub" }, `${list.length} recipe${list.length === 1 ? "" : "s"}`)),
          h("span", { class: "chev" }, "›"))];
      })));
  }

  // ------------------------------------------------------------------ shopping list

  function shopping() {
    let list = Settings.shopping;
    const body = h("div");
    const save = (v) => { list = v; Settings.shopping = v; draw(); };
    const input = h("input", { type: "text", class: "search", placeholder: "Add an item", enterkeyhint: "done",
      onkeydown: (e) => { if (e.key === "Enter") add(); } });
    function add() {
      const fresh = input.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      input.value = "";
      if (fresh.length) { addToShopping(fresh); list = Settings.shopping; draw(); }
    }
    function draw() {
      const toBuy = list.filter((x) => !x.done), bought = list.filter((x) => x.done);
      // Grouped the way the shop is laid out.
      const groups = RB.AISLES.map((a) => [a, toBuy.filter((x) => RB.aisle(x.text) === a)]).filter(([, xs]) => xs.length);
      const tick = (x, on) => {
        tap(); x.done = on; save(list);
        if (on) { // bought things count as in the pantry for "What can I cook?"
          const name = RB.canonical(RB.shopItem(x.text).name);
          if (name && !Settings.pantry.some((p) => RB.canonical(p) === name)) Settings.pantry = [...Settings.pantry, name];
        }
      };
      const item = (x) => h("li", { class: x.done ? "done" : "" },
        h("label", {}, h("input", { type: "checkbox", checked: x.done, onchange: (e) => tick(x, e.target.checked) }), h("span", {}, x.text)),
        h("button", { class: "iconbtn", "aria-label": "Remove " + x.text, onclick: () => {
          const i = list.indexOf(x);
          save(list.filter((y) => y !== x));
          toast("Removed " + x.text, () => { const now = [...Settings.shopping]; now.splice(Math.min(i, now.length), 0, x); save(now); });
        } }, icon("x")));
      fill(body,
        h("div", { class: "actiongrid two" },
          h("button", { class: "chip tile", disabled: !toBuy.length, onclick: async () => {
            const text = "🛒 Shopping list\n" + groups.map(([a, xs]) => "\n" + a + "\n" + xs.map((x) => "• " + x.text).join("\n")).join("\n");
            if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === "AbortError") return; } }
            await navigator.clipboard?.writeText(text); toast("Copied to clipboard");
          } }, sym("ios_share"), h("span", {}, "Share list")),
          h("button", { class: "chip tile", disabled: !bought.length, onclick: () => { const ticked = bought; save(toBuy); toast(plural(ticked.length, "ticked item") + " cleared", () => save([...Settings.shopping, ...ticked])); } }, sym("check_circle"), h("span", {}, "Clear ticked"))),
        !list.length ? h("p", { class: "muted pad" }, "Your list is empty. Tap the microphone and say what you need, or tap Shopping list on a recipe.") : null,
        h("div", { class: "aisles" }, [...groups, ...(bought.length ? [["In the basket", bought]] : [])].map(([a, xs]) =>
          h("div", { class: "aislegroup" }, h("div", { class: "aisle" }, a.toUpperCase()), h("ul", { class: "shoplist" }, xs.map(item))))));
    }
    draw();
    fill(main, topbar("Shopping list", { back: true }),
      h("div", { class: "pad addline" }, input,
        h("button", { class: "iconbtn round mic", "aria-label": "Add by voice", onclick: () => { if (!addByVoice(() => { list = Settings.shopping; draw(); })) input.focus(); } }, sym("mic", "sym")),
        h("button", { class: "btn", onclick: add }, "Add")), body);
  }

  // ------------------------------------------------------------------ review / edit

  /** Walks through recipes waiting to be checked, one after another. */
  const reviewSkipped = new Set();
  async function nextToCheck(after) {
    const next = (await Store.all()).filter((x) => (x.status === STATUS.REVIEW || x.status === STATUS.FAILED) && x.id !== after && !reviewSkipped.has(x.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!next) { reviewSkipped.clear(); toast("All checked ✓"); history.replaceState(null, "", "#/"); return render(); }
    history.replaceState(null, "", "#/check/" + next.id); render();
  }

  async function edit(id, queue = false) {
    const r = await Store.get(id);
    if (!r) return go("#/");
    const d = structuredClone({ ...r, photos: undefined });
    const body = h("div", { class: "pad" });
    const field = (label, key, opts = {}) => h("label", { class: "field" + (opts.half ? " half" : "") }, h("span", {}, label),
      h(opts.multi ? "textarea" : "input", { value: d[key] ?? "", inputmode: opts.num ? "decimal" : null, rows: opts.multi ? 3 : null,
        oninput: (e) => { d[key] = e.target.value; } }));

    function draw() {
      const unsure = (c) => (c ?? 1) < LOW;
      fill(body, 
        r.status === STATUS.PROCESSING ? h("div", { class: "card" }, h("div", { class: "spinner" }), " Reading the photo…") : null,
        r.status === STATUS.FAILED ? h("div", { class: "card err" }, h("b", {}, "Couldn't read this recipe. "), r.error || "", " You can type it in below.") : null,
        r.status !== STATUS.FAILED && r.error ? h("div", { class: "card err" }, r.error) : null,
        d.illegible?.length ? h("div", { class: "card warn" }, h("b", {}, "Hard to read: "), d.illegible.join(" · ")) : null,
        field("Title", "title"), field("Whose recipe / source", "author"),
        h("div", { class: "three" }, field("Serves", "servings", { num: 1 }), field("Prep min", "prepMinutes", { num: 1 }), field("Cook min", "cookMinutes", { num: 1 })),
        h("h2", {}, "Ingredients"),
        d.ingredients.map((ing, i) => h("div", { class: "editrow" + (unsure(ing.confidence) ? " unsure" : "") },
          h("div", { class: "grow" },
            h("input", { value: ing.raw, "aria-label": "Ingredient as written", oninput: (e) => { ing.raw = e.target.value; } }),
            h("input", { class: "small", value: ing.item, "aria-label": "Search as", placeholder: "search as, e.g. garlic", oninput: (e) => { ing.item = e.target.value; } }),
            unsure(ing.confidence) ? h("span", { class: "hint" }, "Check this against the photo") : null),
          h("div", { class: "col" },
            h("button", { class: "iconbtn", "aria-label": "Remove", onclick: () => { d.ingredients.splice(i, 1); draw(); } }, icon("x")),
            h("button", { class: "iconbtn", "aria-label": "Move to method", onclick: () => { d.ingredients.splice(i, 1); d.steps.push({ text: ing.raw, confidence: ing.confidence }); draw(); } }, icon("down"))))),
        h("button", { class: "btn ghost", onclick: () => { d.ingredients.push({ raw: "", item: "", confidence: 1 }); draw(); } }, "+ Add ingredient"),
        h("h2", {}, "Method"),
        d.steps.map((s, i) => h("div", { class: "editrow" + (unsure(s.confidence) ? " unsure" : "") },
          h("span", { class: "num" }, i + 1),
          h("div", { class: "grow" }, h("textarea", { rows: 2, value: s.text, oninput: (e) => { s.text = e.target.value; } }),
            unsure(s.confidence) ? h("span", { class: "hint" }, "Check this against the photo") : null),
          h("div", { class: "col" },
            h("button", { class: "iconbtn", "aria-label": "Remove", onclick: () => { d.steps.splice(i, 1); draw(); } }, icon("x")),
            h("button", { class: "iconbtn", "aria-label": "Move to ingredients", onclick: () => { d.steps.splice(i, 1); d.ingredients.push(RB.parseIngredient(s.text, s.confidence)); draw(); } }, icon("up"))))),
        h("button", { class: "btn ghost", onclick: () => { d.steps.push({ text: "", confidence: 1 }); draw(); } }, "+ Add step"),
        h("h2", {}, "Tags & notes"),
        field("Cuisine (comma separated)", "cuisine"), field("Meal: breakfast, dinner, dessert…", "meal"),
        field("Diet: vegetarian, vegan…", "diet"), field("Method: oven, stovetop…", "method"),
        field("Occasion: Diwali, guests, birthday…", "occasion"),
        field("Notes", "notes", { multi: 1 }),
      );
    }
    draw();

    const actions = [];
    if (r.photos?.length && r.status !== STATUS.PROCESSING)
      actions.push(h("button", { class: "iconbtn", "aria-label": "Read again", title: "Read again with the stronger model",
        onclick: async () => { await Reader.again(r.id); toast("Reading again with the stronger model…"); render(); } }, icon("again")));
    if (queue) actions.unshift(h("button", { class: "linkbtn", onclick: () => { reviewSkipped.add(r.id); nextToCheck(r.id); } }, "Skip"));
    actions.push(h("button", { class: "iconbtn", "aria-label": "Delete", onclick: async () => {
      if (await choose("Delete this recipe?", "The recipe and its photos will be removed from this phone.", [["Delete", true]])) {
        const gone = await Store.get(r.id); // the whole recipe, photos included, until the Undo goes
        await Store.remove(r.id); go("#/");
        if (gone) toast("Deleted " + (gone.title || "recipe"), async () => { await Store.put(gone); go(gone.status === STATUS.SAVED ? "#/r/" + gone.id : "#/"); });
      }
    } }, icon("trash")));

    fill(main, 
      topbar(r.status === STATUS.SAVED ? "Edit recipe" : "Check recipe", { back: true, actions,
        sub: queue ? `${(await Store.all()).filter((x) => x.status === STATUS.REVIEW || x.status === STATUS.FAILED).length} LEFT TO CHECK` : null }),
      // Phone: a strip of small pages above the boxes. Computer: the pages large on the left, the boxes beside them.
      r.photos?.length ? h("div", { class: "editgrid" },
        h("div", { class: "pagecol" }, photoStrip(r.photos, "big"),
          h("div", { class: "pages" }, r.photos.map((p, i) => h("img", { src: photoUrl(p), alt: `Page ${i + 1}`, onclick: () => photoViewer(p) })))),
        body) : body,
      r.status !== STATUS.PROCESSING ? h("div", { class: "savebar" }, h("button", { class: "btn wide", onclick: async () => {
        const fresh = await Store.get(r.id);
        if (!fresh) return go("#/");
        await Store.put(RB.applyDraft(fresh, d, STATUS.SAVED, null));
        if (queue) return nextToCheck(r.id);
        history.replaceState(null, "", "#/r/" + r.id); render();
      } }, queue ? "Save & next" : "Save recipe")) : null);
  }

  // ------------------------------------------------------------------ what can I cook?

  const cookState = { maxMissing: 2 };
  async function cook() {
    const saved = (await Store.all()).filter((r) => r.status === STATUS.SAVED);
    const byId = new Map(saved.map((r) => [r.id, r]));
    const items = saved.flatMap((r) => r.ingredients.map((i) => ({ recipeId: r.id, item: i.item, optional: i.optional })));
    let have = Settings.pantry;
    const results = h("div", { class: "list" });
    const chipsEl = h("div", { class: "chips wrap pad" });
    const sugg = h("div", { class: "chips wrap pad" });
    const filters = h("div", { class: "chips wrap pad" });

    function setHave(v) { have = v; Settings.pantry = v; draw(); }
    function add(text) {
      const fresh = text.split(",").map(RB.canonical).filter((x) => x && !have.includes(x));
      if (fresh.length) setHave([...have, ...fresh]);
    }
    function draw() {
      fill(chipsEl, have.map((x) => h("button", { class: "chip on", onclick: () => setHave(have.filter((y) => y !== x)) }, x, " ✕")));
      const counts = {};
      for (const it of items) { const c = RB.canonical(it.item); if (c && !RB.isStaple(c) && !have.includes(c)) counts[c] = (counts[c] || 0) + 1; }
      fill(sugg, h("span", { class: "muted small" }, "Common in your recipes:"),
        Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([c]) => h("button", { class: "chip", onclick: () => add(c) }, "+ " + c)));
      fill(filters, [[0, "Have everything"], [1, "Missing ≤ 1"], [2, "Missing ≤ 2"], [null, "Any"]].map(([v, label]) =>
        h("button", { class: "chip" + (cookState.maxMissing === v ? " on" : ""), onclick: () => { cookState.maxMissing = v; draw(); } }, label)));
      const ranked = RB.rank(items, have, cookState.maxMissing).filter((m) => byId.has(m.recipeId) && suitsDiet(byId.get(m.recipeId)));
      fill(results, 
        !have.length ? h("p", { class: "muted pad" }, "Add what's in your kitchen. Salt, oil, sugar, pepper and water are assumed.")
          : !ranked.length ? h("p", { class: "muted pad" }, "No recipes match yet. Try allowing more missing ingredients.") : null,
        ranked.slice(0, 200).map((m) => h("button", { class: "row match", onclick: () => go("#/r/" + m.recipeId) },
          h("div", { class: "rowtext" },
            h("div", { class: "rowtitle" }, byId.get(m.recipeId).title, h("span", { class: "score" }, ` ${m.have}/${m.needed}`)),
            h("div", { class: "meter" }, h("div", { style: `width:${Math.round(m.fraction * 100)}%` })),
            h("div", { class: "rowsub" }, m.missing.length ? "Missing: " + m.missing.join(", ") : "You have everything"),
            m.missing.length ? h("span", { class: "linkbtn", role: "button", onclick: (e) => { e.stopPropagation(); addToShopping(m.missing); toast(`🛒 Added ${m.missing.length} to your shopping list`); } }, "🛒 Add missing") : null))));
    }
    const input = h("input", { type: "text", placeholder: "e.g. rice, urad dal, coconut", enterkeyhint: "done",
      onkeydown: (e) => { if (e.key === "Enter") { add(input.value); input.value = ""; } } });
    draw();
    fill(main, 
      topbar("What can I cook?", { back: true, actions: [h("button", { class: "linkbtn", onclick: () => setHave([]) }, "Clear")] }),
      h("div", { class: "pad addline" }, input, h("button", { class: "btn", onclick: () => { add(input.value); input.value = ""; } }, "Add")),
      h("div", { class: "pad" }, dietSwitch(() => draw())), chipsEl, sugg, filters, results);
  }

  // ------------------------------------------------------------------ text

  function textScreen() {
    const ta = h("textarea", { class: "big", rows: 14, placeholder: "Title\nIngredients…\nMethod…" });
    const make = h("button", { class: "btn wide", onclick: async () => {
      if (!ta.value.trim()) return;
      make.disabled = true;
      const id = await Reader.fromText(ta.value);
      history.replaceState(null, "", "#/edit/" + id); render();
    } }, "Make recipe");
    fill(main, 
      topbar("Recipe from text", { back: true }),
      h("div", { class: "pad" },
        h("p", { class: "muted small" }, "On iPhone: open the photo in Photos, press and hold the text (Live Text), tap Select All → Copy, then paste here. Or tap the microphone on the keyboard and read the recipe aloud."),
        h("button", { class: "btn ghost", onclick: async () => {
          try { const t = await navigator.clipboard.readText(); if (t) ta.value = (ta.value ? ta.value + "\n" : "") + t; else toast("Nothing to paste."); }
          catch { toast("Press and hold in the box below and choose Paste."); }
        } }, "Paste"),
        ta,
        !Gemini.configured ? h("p", { class: "muted small" }, "Without a Gemini key, put the title on the first line and each ingredient and step on its own line.") : null),
      h("div", { class: "savebar" }, make));
  }

  // ------------------------------------------------------------------ settings

  async function settings() {
    const key = h("input", { type: "password", value: Settings.key, placeholder: "Paste your Gemini API key", autocomplete: "off" });
    const status = h("p", { class: "small" });
    const models = Settings.models;
    if (Settings.key && models) status.textContent = `Working ✓ Quick reading: ${models.lite}. Read again: ${models.flash}.`;
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;

    fill(main, 
      topbar("Settings", { back: true }),
      h("section", { class: "pad" }, h("div", { class: "row-btns" },
        h("button", { class: "btn", onclick: () => go("#/guide") }, "How to use Recipe Pot"),
        h("button", { class: "btn ghost", onclick: showTour }, "Take the tour"))),
      h("section", { class: "pad" },
        h("h2", {}, "Read handwriting with Gemini (free)"),
        h("p", {}, "The built-in reader works offline but can't really read handwriting. Google's Gemini can, and its free tier is plenty for a recipe collection. No credit card is needed."),
        h("ol", { class: "small" }, h("li", {}, "Open Google AI Studio and sign in with a Google account."), h("li", {}, "Tap “Create API key” and copy it."), h("li", {}, "Paste it below and tap Test key.")),
        h("a", { class: "btn ghost", href: "https://aistudio.google.com/apikey", target: "_blank", rel: "noopener" }, "Open Google AI Studio"),
        key,
        h("div", { class: "row-btns" },
          h("button", { class: "btn", onclick: async () => {
            Settings.key = key.value;
            if (!key.value.trim()) { status.textContent = "Key removed. The basic reader will be used."; return; }
            status.textContent = "Checking…";
            try { const m = await Gemini.detectModels(); status.textContent = `Working ✓ Quick reading: ${m.lite}. Read again: ${m.flash}.`; }
            catch (e) { status.textContent = "Didn't work: " + e.message; }
          } }, "Test key"),
          h("button", { class: "btn ghost", onclick: () => { Settings.key = ""; key.value = ""; status.textContent = "Key removed."; } }, "Remove")),
        status,
        h("p", { class: "muted small" }, "With a key set, photos and imported text are sent to Google to be read. On the free tier Google may use them to improve its products, so don't scan anything private. The key is stored only on this phone.")),
      h("section", { class: "pad" },
        h("h2", {}, "Family recipes"),
        h("p", {}, "Load or update the shared family collection. Only recipes you don't have yet are added. Recipes sent from the Android app arrive by themselves each time you open Recipe Pot."),
        h("div", { class: "row-btns" },
          h("button", { class: "btn", onclick: familyDialog }, "Load family recipes"),
          localStorage.getItem("familyPass") ? h("button", { class: "btn ghost", onclick: async () => {
            try { const n = await Collection.loadUpdates(true); toast(n ? `Added ${plural(n, "recipe")} from Android` : "You have everything from Android ✓"); }
            catch (e) { toast("Couldn't check: " + e.message); }
          } }, "Check for new recipes") : null)),
      sharingSection(),
      h("section", { class: "pad" },
        h("h2", {}, "Your collection"),
        h("p", {}, "Save every recipe as one file: a backup (to Files, iCloud Drive or Google Drive), or to load on the Android app or another phone with Import. Your dish photos are included (as smaller copies)."),
        h("div", { class: "row-btns" },
          h("button", { class: "btn", onclick: () => exportAll().then((ok) => ok && settings()).catch((e) => toast("Couldn't save: " + e.message)) }, "📤 Export all recipes"),
          h("button", { class: "btn ghost", onclick: importFile }, "Restore / import")),
        h("p", { class: "muted small" }, Settings.backedUp ? "Last backup: " + niceDate(iso(new Date(Settings.lastBackup))) + "." : "No backup made on this phone yet."),
        h("p", { class: "muted small" }, persisted ? "This phone keeps the recipes permanently ✓"
          : "Tip: add Recipe Pot to your Home Screen (Share → Add to Home Screen) so iPhone keeps your recipes permanently.")));
  }

  /** Settings → Family sharing: this iPhone's GitHub token (to send), Share now, and how it went. */
  function sharingSection() {
    const S = RB.Sharing;
    const token = h("input", { type: "password", value: S.token, placeholder: "GitHub token (only needed to send)", autocomplete: "off" });
    const repo = h("input", { type: "text", value: S.repository, placeholder: "Repository (owner/name)", autocomplete: "off", autocapitalize: "off" });
    const status = h("p", { class: "small" });
    const showStatus = () => {
      const err = S.lastError;
      status.className = "small" + (err ? " error" : "");
      status.textContent = !S.ready ? "First load the family recipes with the passphrase (above)."
        : err ? "Last sharing didn't work: " + err
        : S.sharedAt ? "Last shared " + new Date(S.sharedAt).toLocaleString() + (S.canSend ? "" : " · receiving only (no token)") : "";
    };
    showStatus();
    const store = () => { S.token = token.value; S.repository = repo.value; };
    return h("section", { class: "pad" },
      h("h2", {}, "Family sharing"),
      h("p", {}, "Share with every family phone, Android and iPhone: your own recipes, cooking notes, favourites, dish photos, the shopping list and the week plan. Everything is locked with the family passphrase. Corrections to Aayi's recipes are shared too. Deleting a recipe only removes it from this phone."),
      h("p", { class: "small" }, "To send as well as receive, this iPhone needs its own GitHub token (without one it only receives). On GitHub open Settings → Developer settings → Fine-grained tokens → Generate new token. Choose Only select repositories → recipe-box, and set Contents to Read and write. Paste it below. It stays only on this iPhone."),
      h("a", { class: "btn ghost", href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "Open GitHub tokens"),
      token, repo,
      h("div", { class: "row-btns" },
        h("button", { class: "btn", onclick: async (e) => {
          store();
          if (!S.ready) { showStatus(); return; }
          e.target.disabled = true; status.className = "small"; status.textContent = "Sharing… (the first time takes a few seconds)";
          try { const r = await S.share(); status.textContent = r.message + " ✓"; }
          catch (err) { status.className = "small error"; status.textContent = "Didn't work: " + err.message; }
          finally { e.target.disabled = false; }
        } }, "Share now"),
        h("button", { class: "btn ghost", onclick: () => { token.value = ""; store(); showStatus(); toast("Token removed from this iPhone"); } }, "Forget token")),
      status);
  }

  /** Shares quietly; when the family's changes arrive, the screen showing them is redrawn. */
  let lastAutoShare = 0;
  function autoShare(quick) {
    if (!RB.Sharing.ready) return;
    if (!quick) lastAutoShare = Date.now();
    RB.Sharing.share(quick).then(afterShare, () => {});
  }
  function afterShare(r) {
    if (!r?.changed) return;
    if (r.created) toast(`🌿 ${plural(r.created, "new recipe")} from the family`);
    const route = (location.hash.match(/^#\/([a-z]*)/) || [])[1] || "";
    if (route === "" || route === "shop" || route === "plan") render();
  }
  RB.localChanged = () => RB.Sharing.soon(afterShare);

  // ------------------------------------------------------------------ router

  let rendering = 0;
  async function render() {
    const ticket = ++rendering;
    leaveCookMode?.();
    urls.forEach(URL.revokeObjectURL); urls = [];
    const [, route, id] = (location.hash || "#/").match(/^#\/([a-z]*)\/?(\d*)/) || [];
    if (ticket !== rendering) return;
    window.scrollTo(0, 0);
    main.dataset.page = route || "home"; // wide screens lay some pages out in columns (style.css)
    if (route === "r") return detail(id);
    if (route === "cookmode") return cookMode(id);
    if (route === "plan") return plan();
    if (route === "guide") return guide();
    if (route === "edit") return edit(id);
    if (route === "check") return edit(id, true);
    if (route === "contents") return contents();
    if (route === "book") return book(decodeURIComponent(location.hash.slice("#/book/".length)));
    if (route === "cook") return cook();
    if (route === "text") return textScreen();
    if (route === "settings") return settings();
    if (route === "shop") return shopping();
    return home();
  }
  window.addEventListener("hashchange", render);

  // Keyboard, for computers: / to search, Esc to close or go back, arrows (or space) through the steps when cooking.
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const el = e.target, typing = el.matches?.("input, textarea, select, [contenteditable]");
    if (e.key === "Escape") {
      const tour = document.querySelector(".tour");
      const top = [...document.querySelectorAll(".overlay, .sheetbg")].pop();
      if (tour) return; // the tour has its own Skip button
      if (top) { e.preventDefault(); const cancel = top.querySelector(".row-btns .btn.ghost"); if (cancel) cancel.click(); else top.classList.contains("overlay") ? top.remove() : top.dispatchEvent(new MouseEvent("click", { bubbles: true })); return; }
      if (typing) { el.blur(); return; }
      const back = main.querySelector(".bar [aria-label=Back]");
      if (back) { e.preventDefault(); back.click(); }
      return;
    }
    if (typing || document.querySelector(".overlay, .sheetbg, .tour")) return;
    if (e.key === "/") {
      const search = main.querySelector("input.search");
      if (search) { e.preventDefault(); search.focus(); search.select(); }
      return;
    }
    if (main.dataset.page === "cookmode") {
      const [prev, next] = main.querySelectorAll(".cooknav .btn");
      const forward = e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !el.matches?.("button"));
      if (forward && next && !/Finished/.test(next.textContent)) { e.preventDefault(); next.click(); }
      else if ((e.key === "ArrowLeft" || e.key === "PageUp") && prev && !prev.disabled) { e.preventDefault(); prev.click(); }
    }
  });
  // Live updates while recipes are being read: refresh the home list, and the review screen when reading ends.
  Store.onChange(async () => {
    RB.localChanged();
    const route = (location.hash.match(/^#\/([a-z]*)/) || [])[1] || "";
    if (route === "") home();
    if (route === "edit" || route === "check") {
      const id = location.hash.split("/")[2];
      const r = await Store.get(id);
      const shownProcessing = !!main.querySelector(".card .spinner");
      if (r && shownProcessing !== (r.status === STATUS.PROCESSING)) render();
    }
  });

  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  render().finally(() => {
    setTimeout(() => document.getElementById("splash")?.classList.add("gone"), 500);
    if (!Settings.tourSeen) setTimeout(showTour, 700);
    // Recipes sent from the Android app (family-updates.enc.json), if this phone has the family passphrase.
    Collection.loadUpdates().then((n) => { if (n) { toast(`🌿 ${plural(n, "new recipe")} from Android`); if (!location.hash || location.hash === "#/") home(); } }).catch(() => {})
      .finally(() => autoShare(false)); // then the family's shared notes, list, plan, photos and recipes
  });
  // Coming back to the app takes in the family's changes (at most every 15 minutes); leaving shares this phone's.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastAutoShare > 15 * 60000) autoShare(false);
    if (document.visibilityState === "hidden" && RB.Sharing.canSend) autoShare(true);
  });
  Store.tidyTitles?.().catch(() => {}); // older recipes get the same Title Case; the list refreshes itself
})();
