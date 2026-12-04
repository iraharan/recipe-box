/*
 * Family sharing — the rules both apps use to share recipes, notes, favourites, dish photos, the shopping
 * list and the week plan through one passphrase-locked file (family-shared.enc.json).
 * The Android app (FamilyShare.kt) follows exactly the same rules; test/shared.test.js and the Android
 * SharedRulesTest check both against the same cases. Pure functions: runs in the browser and in Node.
 *
 * Shared document:
 *   { format: "recipebox-shared", v: 1,
 *     recipes:  { titleKey: { body?: {at, recipe}, fav?: {at, v}, cover?: {at, data}, notes: { line: {at, gone?} } } },
 *     shopping: { itemKey: {text, done, at, gone?} },
 *     plan:     { "yyyy-mm-dd|titleKey": {at, gone?} } }
 * Every entry carries the time it last changed ("at", ms); when two phones changed the same thing, the later
 * change wins. Removing something leaves a "gone" marker so the removal reaches the other phones too.
 */
(function (root) {
  "use strict";
  const RB = root.RB || (root.RB = {});
  const DAY = 864e5;
  const KEEP_GONE = 60 * DAY; // removal markers are forgotten after two months

  const keyOf = (s) => String(s || "").replace(/^✓/, "").trim().toLowerCase().replace(/\s+/g, " ");
  const empty = () => ({ format: "recipebox-shared", v: 1, recipes: {}, shopping: {}, plan: {} });
  const keys = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].sort();

  /** The later of two versions of an entry; on a tie, a removal wins, then the first. */
  function later(a, b) {
    if (!a) return b;
    if (!b) return a;
    if (b.at > a.at) return b;
    if (b.at === a.at && b.gone && !a.gone) return b;
    return a;
  }

  /** Combines two shared documents, keeping the latest version of every entry. */
  function merge(a, b) {
    a = a || empty(); b = b || empty();
    const out = empty();
    for (const part of ["shopping", "plan"]) for (const k of keys(a[part], b[part])) out[part][k] = later(a[part]?.[k], b[part]?.[k]);
    for (const k of keys(a.recipes, b.recipes)) {
      const x = a.recipes?.[k] || {}, y = b.recipes?.[k] || {};
      const r = { notes: {} };
      for (const f of ["body", "fav", "cover"]) { const v = later(x[f], y[f]); if (v) r[f] = v; }
      for (const n of keys(x.notes, y.notes)) r.notes[n] = later(x.notes?.[n], y.notes?.[n]);
      out.recipes[k] = r;
    }
    return out;
  }

  /**
   * What changed on this phone since the last sync, as a partial shared document stamped [now].
   *   base:  the shared document as it was after the last sync (for notes, favourites, list and plan);
   *   seen:  { titleKey: {hash, coverHash} } — this phone's own fingerprints of each recipe and photo at the last sync;
   *   local: { recipes: { titleKey: {recipe|null, hash|null, family?, fav, notes: [line], coverHash|null} },
   *            shopping: [{text, done}], plan: ["yyyy-mm-dd|titleKey"] }
   * A changed photo is marked {at, data: undefined}; the caller fills in the picture.
   * Aayi's recipes (family: true) are on every phone already, so one is only sent once it has been edited here.
   */
  function changes(base, seen, local, now) {
    base = base || empty(); seen = seen || {};
    const mine = empty();
    const here = new Map();
    for (const i of local.shopping || []) if (keyOf(i.text)) here.set(keyOf(i.text), i);
    for (const [k, i] of here) {
      const b = base.shopping[k];
      if (!b || b.gone || b.done !== !!i.done || b.text !== i.text) mine.shopping[k] = { text: i.text, done: !!i.done, at: now };
    }
    for (const [k, b] of Object.entries(base.shopping)) if (!b.gone && !here.has(k)) mine.shopping[k] = { text: b.text, done: b.done, at: now, gone: true };

    const planned = new Set(local.plan || []);
    for (const k of planned) { const b = base.plan[k]; if (!b || b.gone) mine.plan[k] = { at: now }; }
    for (const [k, b] of Object.entries(base.plan)) if (!b.gone && !planned.has(k)) mine.plan[k] = { at: now, gone: true };

    for (const [k, r] of Object.entries(local.recipes || {})) {
      const b = base.recipes[k] || {}, s = seen[k] || {};
      const m = { notes: {} };
      let any = false;
      if (r.recipe && r.hash !== s.hash && !(r.family && !s.hash)) { m.body = { at: now, recipe: r.recipe }; any = true; }
      if (!!r.fav !== !!b.fav?.v) { m.fav = { at: now, v: !!r.fav }; any = true; }
      if ((r.coverHash || null) !== (s.coverHash || null)) { m.cover = { at: now, data: r.coverHash ? undefined : null }; any = true; }
      const lines = new Set(r.notes || []);
      for (const n of lines) { const x = b.notes?.[n]; if (!x || x.gone) { m.notes[n] = { at: now }; any = true; } }
      for (const [n, x] of Object.entries(b.notes || {})) if (!x.gone && !lines.has(n)) { m.notes[n] = { at: now, gone: true }; any = true; }
      if (any) mine.recipes[k] = m;
    }
    return mine;
  }

  /** Forgets old removal markers and past days of the plan. [today] is "yyyy-mm-dd". */
  function prune(doc, now, today) {
    const out = merge(doc, null);
    const old = (e) => e.gone && e.at < now - KEEP_GONE;
    for (const k of Object.keys(out.shopping)) if (old(out.shopping[k])) delete out.shopping[k];
    const weekAgo = new Date(Date.parse(today + "T00:00:00Z") - 7 * DAY).toISOString().slice(0, 10);
    for (const k of Object.keys(out.plan)) if (old(out.plan[k]) || k.slice(0, 10) < weekAgo) delete out.plan[k];
    for (const r of Object.values(out.recipes)) for (const n of Object.keys(r.notes)) if (old(r.notes[n])) delete r.notes[n];
    return out;
  }

  /** The document without picture data, kept on the phone as the "base" for the next sync. */
  function withoutPictures(doc) {
    const out = merge(doc, null);
    for (const r of Object.values(out.recipes)) {
      if (r.cover) r.cover = { at: r.cover.at, data: r.cover.data == null ? null : "" };
      if (r.body) r.body = { at: r.body.at, recipe: null };
    }
    return out;
  }

  /**
   * What this phone should now hold, after [merged] (= remote + [mine]):
   *   { shopping: [{text, done}] in this phone's order, new ones last; plan: [keys];
   *     recipes: { titleKey: {fav, notes: [newest first], body?: recipe to write, cover?: picture to write (null = remove)} } }
   * A recipe this phone doesn't have is only listed when there is a recipe to create. Aayi's recipes travel
   * without a body until someone edits one; the edited version then reaches every phone.
   */
  function outcome(merged, mine, local, seen) {
    seen = seen || {};
    const live = (e) => !!e && !e.gone;
    const shopping = [], placed = new Set();
    for (const i of local.shopping || []) {
      const k = keyOf(i.text), e = merged.shopping[k];
      if (!placed.has(k) && live(e)) { shopping.push({ text: e.text, done: !!e.done }); placed.add(k); }
    }
    Object.entries(merged.shopping).filter(([k, e]) => live(e) && !placed.has(k))
      .sort((a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1))
      .forEach(([, e]) => shopping.push({ text: e.text, done: !!e.done }));
    const plan = Object.keys(merged.plan).filter((k) => live(merged.plan[k])).sort();
    const recipes = {};
    for (const k of Object.keys(merged.recipes).sort()) {
      const r = merged.recipes[k], l = (local.recipes || {})[k], s = seen[k] || {}, m = mine.recipes[k] || {};
      const o = { fav: !!r.fav?.v, notes: Object.keys(r.notes).filter((n) => live(r.notes[n])).sort().reverse() };
      if (!l) {
        // A reference to a recipe this phone doesn't have, or one deleted here: deleting only affects this phone.
        if (!r.body?.recipe || k in seen) continue;
        o.body = r.body.recipe;
        if (r.cover?.data) o.cover = r.cover.data;
      } else {
        if (l.recipe && r.body?.recipe && !m.body && r.body.at !== s.bodyAt) o.body = r.body.recipe;
        if (r.cover && !m.cover && r.cover.at !== s.coverAt && r.cover.data !== "") o.cover = r.cover.data;
      }
      recipes[k] = o;
    }
    return { shopping, plan, recipes };
  }

  /**
   * This phone's fingerprints after a sync. [hashes] are its own fingerprints of each recipe and photo now
   * ({titleKey: {hash, coverHash}}). If the upload didn't happen, this phone's own changes stay unconfirmed, so
   * they are offered again next time. A recipe deleted on this phone is remembered as dropped, so it isn't
   * brought back from the shared file.
   */
  function nextSeen(merged, mine, seen, hashes, uploaded) {
    const out = {};
    for (const [k, h] of Object.entries(hashes)) {
      const r = merged.recipes[k] || {}, m = mine.recipes[k] || {}, s = (seen || {})[k] || {};
      const keepBody = !uploaded && m.body, keepCover = !uploaded && m.cover;
      out[k] = {
        hash: keepBody ? s.hash : h.hash, bodyAt: keepBody ? s.bodyAt : r.body?.at,
        coverHash: keepCover ? s.coverHash : h.coverHash, coverAt: keepCover ? s.coverAt : r.cover?.at,
      };
      for (const f of Object.keys(out[k])) if (out[k][f] === undefined || out[k][f] === null) delete out[k][f];
    }
    for (const k of Object.keys(seen || {})) if (!(k in hashes) && merged.recipes[k]) out[k] = { dropped: true };
    return out;
  }

  /** Stable text of a document, to tell whether anything changed. */
  function same(a, b) { return stable(a) === stable(b); }
  function stable(v) {
    if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
    return JSON.stringify(v);
  }

  RB.Shared = { keyOf, empty, later, merge, changes, prune, withoutPictures, outcome, nextSeen, same, stable };
  if (typeof module !== "undefined" && module.exports) module.exports = RB.Shared;
})(typeof globalThis !== "undefined" ? globalThis : this);
