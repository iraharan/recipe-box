/* Recipe Pot — screens. Hash routes: #/ · #/r/ID · #/edit/ID · #/cook · #/text · #/settings */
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

  function toast(msg) {
    const t = h("div", { class: "toast", role: "status" }, msg);
    document.body.append(t);
    setTimeout(() => t.classList.add("show"), 10);
    setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 3500);
  }

  function topbar(title, { back, actions, sub } = {}) {
    return h("header", { class: "bar" },
      back ? h("button", { class: "iconbtn", "aria-label": "Back", onclick: () => (history.length > 1 ? history.back() : go("#/")) }, icon("back")) : null,
      h("div", { class: "titles" }, h("h1", {}, title), sub ? h("div", { class: "barsub" }, sub) : null),
      h("div", { class: "actions" }, actions || []));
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
    return [r.author && (r.author.startsWith("Aayi") || /book|types of/i.test(r.author) ? r.author : "by " + r.author),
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

  const homeState = { query: "", fav: false, quick: false, meal: null };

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
    const today = RB.recipeOfTheDay(saved, Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5));

    const list = h("div", { class: "list" });
    const daily = h("div");
    function draw() {
      const words = homeState.query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      const hay = (r) => [r.title, r.author, r.notes, r.cuisine, r.meal, r.diet, r.method,
        ...r.ingredients.map((i) => i.raw + " " + i.item), ...r.steps.map((s) => s.text)].join(" ").toLowerCase();
      const shown = saved.filter((r) => {
        if (homeState.fav && !r.favorite) return false;
        if (homeState.quick && !(total(r) && total(r) <= 30)) return false;
        if (homeState.meal && !tags(r.meal).includes(homeState.meal)) return false;
        if (homeState.occasion && !tags(r.occasion).includes(homeState.occasion)) return false;
        if (words.length) { const s = hay(r); return words.every((w) => new RegExp("(^|[^\\p{L}\\p{N}])" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u").test(s)); }
        return true;
      });
      const browsing = !words.length && !homeState.fav && !homeState.quick && !homeState.meal && !homeState.occasion;
      fill(daily, browsing && today ? dayCard(today) : null);
      fill(list, 
        pending.length ? [section("Needs review", pending.length), pending.map((r) => row(r, () => go("#/edit/" + r.id)))] : [],
        section(words.length ? "Results" : "My recipes", words.length ? shown.length : saved.length),
        shown.length ? shown.slice(0, 300).map((r) => row(r, () => go("#/r/" + r.id)))
          : h("p", { class: "muted pad" }, saved.length ? "Nothing matches." : "No recipes yet."),
        shown.length > 300 ? h("p", { class: "muted pad" }, `Showing 300 of ${shown.length}. Search to narrow down.`) : null,
      );
    }

    const chip = (label, on, click, emo) => h("button", { class: "chip tile" + (on ? " on" : ""), onclick: click, "aria-pressed": String(!!on) },
      h("span", { class: "emo", "aria-hidden": "true" }, emo), h("span", {}, label));
    // The main action on its own full-width button, then the filters in an even 3-column grid.
    const chips = h("div", { class: "filtergrid" });
    const mealChip = (m) => chip(sentence(m), homeState.meal === m, () => { homeState.meal = homeState.meal === m ? null : m; drawChips(); draw(); }, mealEmoji(m));
    function drawChips() {
      fill(chips,
        h("button", { class: "cookbtn", onclick: () => go("#/cook") }, h("span", { class: "emo" }, "🍽️"), "What can I cook?"),
        chip("Favourites", homeState.fav, () => { homeState.fav = !homeState.fav; drawChips(); draw(); }, "💚"),
        chip("Quick", homeState.quick, () => { homeState.quick = !homeState.quick; drawChips(); draw(); }, "⏱️"),
        used.has("drink") ? mealChip("drink") : h("span"),
        mainMeals.map(mealChip), mainMeals.length ? Array.from({ length: (3 - mainMeals.length) % 3 }, () => h("span")) : [],
        moreMeals.map(mealChip),
        moreMeals.length % 3 ? Array.from({ length: 3 - (moreMeals.length % 3) }, () => h("span")) : [],
        occasions.map((o) => chip(RB.titleCase(o), homeState.occasion === o, () => { homeState.occasion = homeState.occasion === o ? null : o; drawChips(); draw(); }, RB.occasionEmoji(o))),
        h("button", { class: "cookbtn", onclick: addSheet }, h("span", { class: "emo" }, "📝"), "Add recipe"), // just above the recipe lists
      );
    }
    drawChips(); draw();

    const search = h("input", { type: "search", class: "search", placeholder: "Search name or ingredient", value: homeState.query,
      oninput: (e) => { homeState.query = e.target.value; draw(); } });

    fill(main, 
      topbar("Recipe Pot", { sub: saved.length ? `🌿  ${saved.length} recipe${saved.length === 1 ? "" : "s"}` : null, actions: [
        h("button", { class: "iconbtn", "aria-label": "Shopping list", onclick: () => go("#/shop") }, h("span", { class: "emo" }, "🛒"),
          shopCount() ? h("b", { class: "badge" }, shopCount()) : null),
        h("button", { class: "iconbtn", "aria-label": "Settings", onclick: () => go("#/settings") }, icon("gear"))] }),
      h("div", { class: "pad" }, search), chips, daily,
      !all.length ? welcome() : null,
      list,
    );
  }

  const shopCount = () => Settings.shopping.filter((x) => !x.done).length;
  /** Picture for a recipe: your own photo, else the first scanned page; null means use the emoji. */
  const picture = (r) => r.cover || r.photos?.[0] || null;

  /** Featured card: same recipe all day, a different one tomorrow, favouring dishes not cooked lately. */
  function dayCard(r) {
    const pic = picture(r);
    return h("button", { class: "daycard", onclick: () => go("#/r/" + r.id) },
      h("div", { class: "thumb" }, pic ? h("img", { src: photoUrl(pic), alt: "" }) : h("span", { class: "emo" }, recipeEmoji(r))),
      h("div", { class: "rowtext" },
        h("div", { class: "eyebrow" }, "✨ RECIPE OF THE DAY"),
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
        h("div", { class: "rowtitle" }, r.title || "Untitled", r.favorite ? h("span", { class: "fav" }, " 💚") : null),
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

  /** Adds lines to the shopping list, skipping ones already on it. */
  function addToShopping(lines) {
    const list = Settings.shopping;
    const fresh = lines.filter((l) => !list.some((x) => x.text.toLowerCase() === l.toLowerCase()));
    Settings.shopping = [...list, ...fresh.map((text) => ({ text, done: false }))];
    return fresh.length;
  }

  // Cooking timers keep running while you move around the app.
  const timers = [];
  let timerLoop = 0, wakeLock = null;
  const timerBar = h("div", { class: "timerbar", hidden: true });
  document.body.append(timerBar);
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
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
    for (const t of [...timers]) if (t.endsAt <= now) { timers.splice(timers.indexOf(t), 1); beep(); toast("⏰ " + t.label + " is up"); }
    timerBar.hidden = !timers.length;
    fill(timerBar, timers.map((t) => h("div", { class: "timer" },
      h("span", {}, "⏱  " + t.label), h("b", {}, RB.clock(Math.ceil((t.endsAt - now) / 1000))),
      h("button", { class: "linkbtn", onclick: () => { timers.splice(timers.indexOf(t), 1); tickTimers(); } }, "Stop"))));
    if (!timers.length) { clearInterval(timerLoop); timerLoop = 0; wakeLock?.release?.(); wakeLock = null; }
  }
  async function startTimer(label, seconds) {
    timers.push({ label, endsAt: Date.now() + seconds * 1000 });
    if (!timerLoop) timerLoop = setInterval(tickTimers, 250);
    try { wakeLock = wakeLock || (await navigator.wakeLock?.request("screen")); } catch {}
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
    if (detailState.id !== r.id) Object.assign(detailState, { id: r.id, factor: 1 });
    const factor = detailState.factor;
    const fav = h("button", { class: "iconbtn", "aria-label": r.favorite ? "Remove from favourites" : "Add to favourites",
      onclick: async () => { r.favorite = !r.favorite; await Store.put(r); render(); } }, h("span", { class: "emo" }, r.favorite ? "💚" : "🤍"));
    const allTags = [...new Set([r.cuisine, r.meal, r.diet, r.method, r.occasion].flatMap(tags))];
    const pic = picture(r);
    const photoInput = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
      const f = photoInput.files[0]; if (!f) return;
      r.cover = await RB.toJpeg(f); await Store.put(r); toast("📷 Photo set"); render();
    } });
    const days = r.lastCooked ? Math.floor((Date.now() - r.lastCooked) / 864e5) : null;
    const tile = (emo, label, onclick) => h("button", { class: "chip tile", onclick }, h("span", { class: "emo" }, emo), h("span", {}, label));
    fill(main, 
      topbar("", { back: true, actions: [fav, h("button", { class: "iconbtn", "aria-label": "Edit", onclick: () => go("#/edit/" + r.id) }, icon("edit"))] }),
      h("div", { class: "hero" }, pic ? h("img", { src: photoUrl(pic), alt: "" }) : h("span", { class: "emo" }, recipeEmoji(r)),
        h("button", { class: "herobtn", onclick: () => photoInput.click() }, r.cover ? "📷  Change photo" : "📷  Add your photo"), photoInput),
      h("article", { class: "pad recipe" },
        h("h1", { class: "title" }, r.title),
        h("p", { class: "muted" }, [r.author && (r.author.startsWith("Aayi") || /book|types of/i.test(r.author) ? r.author : "by " + r.author),
          r.prepMinutes && `prep ${r.prepMinutes} min`, r.cookMinutes && `cook ${r.cookMinutes} min`,
          r.servings && `serves ${RB.formatAmount(+r.servings * factor)}`].filter(Boolean).join(" · ")),
        days != null ? h("p", { class: "gold" }, "🍳 Last cooked " + (days === 0 ? "today" : days === 1 ? "yesterday" : days + " days ago")) : null,
        allTags.length ? h("div", { class: "tags" }, allTags.map((t) => h("span", { class: "tag" }, RB.titleCase(t)))) : null,
        h("div", { class: "actiongrid" },
          tile("🍳", "I cooked this", async () => { r.lastCooked = Date.now(); await Store.put(r); toast("Enjoy! Marked as cooked today."); render(); }),
          tile("🛒", "Shopping list", () => {
            const have = Settings.pantry;
            const lines = r.ingredients.filter((i) => !RB.isStaple(i.item) && !have.some((x) => RB.haveMatches(x, i.item))).map((i) => RB.scaleLine(i.raw, factor));
            const n = addToShopping(lines); toast(`🛒 Added ${n} item${n === 1 ? "" : "s"}`);
          }),
          tile("📤", "Share card", () => shareCard(r, factor).catch((e) => toast("Couldn't make the card: " + e.message)))),
        photoStrip(r.photos || [], "small"),
        section2("Ingredients"),
        h("div", { class: "scalegrid" }, [0.5, 1, 2, 3].map((v) => h("button", { class: "chip" + (factor === v ? " on" : ""),
          onclick: () => { detailState.factor = v; detail(id); } }, v === 1 ? "Original" : RB.formatAmount(v) + "×"))),
        h("ul", { class: "ings" }, r.ingredients.map((i) => h("li", {}, RB.scaleLine(i.raw, factor) + (i.optional && !/optional/i.test(i.raw) ? " (optional)" : "")))),
        section2("Method"),
        h("ol", { class: "steps" }, r.steps.map((s, n) => h("li", {}, s.text,
          RB.durations(s.text).length ? h("div", { class: "timers" }, RB.durations(s.text).map((d) =>
            h("button", { class: "timerchip", onclick: () => startTimer(`Step ${n + 1} · ${d.label}`, d.seconds) }, "⏱ Start " + d.label))) : null))),
        r.notes ? [section2("Notes"), h("p", { class: "notes" }, r.notes)] : null,
        r.cover ? h("button", { class: "linkbtn", onclick: async () => { delete r.cover; await Store.put(r); render(); } }, "Remove my photo") : null));
  }
  /** Recipe-page heading with a gold hairline. */
  const section2 = (text) => h("h2", { class: "sect" }, h("span", {}, text), h("i", { "aria-hidden": "true" }));

  // ------------------------------------------------------------------ shopping list

  function shopping() {
    let list = Settings.shopping;
    const body = h("div");
    const save = (v) => { list = v; Settings.shopping = v; draw(); };
    const input = h("input", { type: "text", class: "search", placeholder: "Add an item, e.g. 1 kg onions", enterkeyhint: "done",
      onkeydown: (e) => { if (e.key === "Enter") add(); } });
    function add() {
      const fresh = input.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      input.value = "";
      if (fresh.length) save([...list, ...fresh.map((text) => ({ text, done: false }))]);
    }
    function draw() {
      const toBuy = list.filter((x) => !x.done), bought = list.filter((x) => x.done);
      fill(body,
        h("div", { class: "actiongrid two" },
          h("button", { class: "chip tile", disabled: !toBuy.length, onclick: async () => {
            const text = "🛒 Shopping list\n" + toBuy.map((x) => "• " + x.text).join("\n");
            if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e.name === "AbortError") return; } }
            await navigator.clipboard?.writeText(text); toast("Copied to clipboard");
          } }, h("span", { class: "emo" }, "📤"), h("span", {}, "Share list")),
          h("button", { class: "chip tile", disabled: !bought.length, onclick: () => save(toBuy) }, h("span", { class: "emo" }, "🧹"), h("span", {}, "Clear ticked"))),
        !list.length ? h("p", { class: "muted pad" }, "Your list is empty. On a recipe, tap 🛒 Shopping list to add what you don't have.") : null,
        h("ul", { class: "shoplist" }, [...toBuy, ...bought].map((x) => h("li", { class: x.done ? "done" : "" },
          h("label", {}, h("input", { type: "checkbox", checked: x.done, onchange: (e) => { x.done = e.target.checked; save(list); } }), h("span", {}, x.text)),
          h("button", { class: "iconbtn", "aria-label": "Remove " + x.text, onclick: () => save(list.filter((y) => y !== x)) }, icon("x"))))));
    }
    draw();
    fill(main, topbar("🛒 Shopping list", { back: true }),
      h("div", { class: "pad addline" }, input, h("button", { class: "btn", onclick: add }, "Add")), body);
  }

  // ------------------------------------------------------------------ review / edit

  async function edit(id) {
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
    actions.push(h("button", { class: "iconbtn", "aria-label": "Delete", onclick: async () => {
      if (await choose("Delete this recipe?", "The recipe and its photos will be removed from this phone.", [["Delete", true]])) { await Store.remove(r.id); go("#/"); }
    } }, icon("trash")));

    fill(main, 
      topbar(r.status === STATUS.SAVED ? "Edit recipe" : "Check recipe", { back: true, actions }),
      photoStrip(r.photos || [], "big"),
      body,
      r.status !== STATUS.PROCESSING ? h("div", { class: "savebar" }, h("button", { class: "btn wide", onclick: async () => {
        const fresh = await Store.get(r.id);
        if (!fresh) return go("#/");
        await Store.put(RB.applyDraft(fresh, d, STATUS.SAVED, null));
        history.replaceState(null, "", "#/r/" + r.id); render();
      } }, "Save recipe")) : null);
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
      const ranked = RB.rank(items, have, cookState.maxMissing);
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
      chipsEl, sugg, filters, results);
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
        h("p", {}, "Load or update the shared family collection. Only recipes you don't have yet are added."),
        h("button", { class: "btn", onclick: familyDialog }, "Load family recipes")),
      h("section", { class: "pad" },
        h("h2", {}, "Your collection"),
        h("p", {}, "Save every recipe as one file: a backup (to Files, iCloud Drive or Google Drive), or to load on the Android app or another phone with Import. Photos are not included."),
        h("div", { class: "row-btns" },
          h("button", { class: "btn", onclick: async () => {
            const data = await Collection.export();
            const file = new File([JSON.stringify(data)], `recipe-pot-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
            if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: "Recipe Pot backup" }); return; } catch (e) { if (e.name === "AbortError") return; } }
            const a = h("a", { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove();
          } }, "📤 Export all recipes"),
          h("button", { class: "btn ghost", onclick: importFile }, "Restore / import")),
        h("p", { class: "muted small" }, persisted ? "This phone keeps the recipes permanently ✓"
          : "Tip: add Recipe Pot to your Home Screen (Share → Add to Home Screen) so iPhone keeps your recipes permanently.")));
  }

  // ------------------------------------------------------------------ router

  let rendering = 0;
  async function render() {
    const ticket = ++rendering;
    urls.forEach(URL.revokeObjectURL); urls = [];
    const [, route, id] = (location.hash || "#/").match(/^#\/([a-z]*)\/?(\d*)/) || [];
    if (ticket !== rendering) return;
    window.scrollTo(0, 0);
    if (route === "r") return detail(id);
    if (route === "edit") return edit(id);
    if (route === "cook") return cook();
    if (route === "text") return textScreen();
    if (route === "settings") return settings();
    if (route === "shop") return shopping();
    return home();
  }
  window.addEventListener("hashchange", render);
  // Live updates while recipes are being read: refresh the home list, and the review screen when reading ends.
  Store.onChange(async () => {
    const route = (location.hash.match(/^#\/([a-z]*)/) || [])[1] || "";
    if (route === "") home();
    if (route === "edit") {
      const id = location.hash.split("/")[2];
      const r = await Store.get(id);
      const shownProcessing = !!main.querySelector(".card .spinner");
      if (r && shownProcessing !== (r.status === STATUS.PROCESSING)) render();
    }
  });

  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
  Store.tidyTitles?.().catch(() => {}); // older recipes get the same Title Case; the list refreshes itself
})();
