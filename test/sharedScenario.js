/*
 * A family-sharing scenario: two or three phones change things and sync through a pretend server.
 * Used by shared.test.js, and written to the Android tests (shared-scenario.json) so both apps are checked
 * against exactly the same steps and results.
 */
const S = require("../shared.js");

const DAL = { title: "Aayi's Dal", source: "Aayi", ingredients: ["1 cup toor dal"], steps: ["Boil."] };

/** The steps. "write: false" is an iPhone without a GitHub token: it receives but doesn't send. */
const steps = [
  { d: "A", op: "addRecipe", key: "aayi's dal", family: true, recipe: DAL },
  { d: "B", op: "addRecipe", key: "aayi's dal", family: true, recipe: DAL },
  { d: "C", op: "addRecipe", key: "aayi's dal", family: true, recipe: DAL },
  { d: "A", op: "addRecipe", key: "banana bread", recipe: { title: "Banana Bread", ingredients: ["3 bananas"], steps: ["Bake."] } },
  { d: "A", op: "addShop", text: "2 onions" },
  { d: "B", op: "addShop", text: "Milk" },
  { d: "A", op: "addNote", key: "aayi's dal", line: "2026-12-01\tLess chilli" },
  { d: "A", op: "cover", key: "banana bread", data: "data:image/jpeg;base64,AAAA" },
  { d: "A", op: "plan", key: "2026-12-05|banana bread", add: true },
  { d: "A", op: "sync", now: 1000, today: "2026-12-03", write: true },
  { d: "B", op: "sync", now: 2000, today: "2026-12-03", write: true },
  { d: "A", op: "sync", now: 3000, today: "2026-12-03", write: true },
  // B ticks milk, removes the onions, favourites the dal and deletes A's note; A edits the bread meanwhile.
  { d: "B", op: "setDone", text: "Milk", done: true },
  { d: "B", op: "removeShop", text: "2 onions" },
  { d: "B", op: "fav", key: "aayi's dal", v: true },
  { d: "B", op: "removeNote", key: "aayi's dal", line: "2026-12-01\tLess chilli" },
  { d: "A", op: "editRecipe", key: "banana bread", recipe: { title: "Banana Bread", ingredients: ["4 bananas"], steps: ["Bake 1 hr."] } },
  { d: "B", op: "sync", now: 4000, today: "2026-12-03", write: true },
  { d: "A", op: "sync", now: 5000, today: "2026-12-03", write: true },
  { d: "B", op: "sync", now: 6000, today: "2026-12-03", write: true },
  // B corrects Aayi's dal: the correction is shared (unedited Aayi recipes never are).
  { d: "B", op: "editRecipe", key: "aayi's dal", recipe: { ...DAL, ingredients: ["1 cup toor dal", "1 tsp turmeric"] } },
  // C has no token: its own changes stay on C and survive later syncs, and it still receives.
  { d: "C", op: "addShop", text: "Curry leaves" },
  { d: "C", op: "sync", now: 7000, today: "2026-12-03", write: false },
  { d: "A", op: "cover", key: "banana bread", data: null },
  { d: "A", op: "addShop", text: "Jaggery" },
  { d: "A", op: "plan", key: "2026-12-05|banana bread", add: false },
  { d: "A", op: "sync", now: 8000, today: "2026-12-03", write: true },
  { d: "C", op: "sync", now: 9000, today: "2026-12-03", write: false },
  { d: "B", op: "sync", now: 10000, today: "2026-12-03", write: true },
  // Nothing changed: no phone should need to upload. B deletes the bread: it stays gone on B only.
  { d: "A", op: "sync", now: 11000, today: "2026-12-03", write: true },
  { d: "B", op: "deleteRecipe", key: "banana bread" },
  { d: "B", op: "sync", now: 12000, today: "2026-12-03", write: true },
  { d: "B", op: "sync", now: 13000, today: "2026-12-03", write: true },
  // Two weeks later the past plan days and, after two months, the removal markers are tidied away.
  { d: "A", op: "sync", now: 11000 + 61 * 864e5, today: "2027-02-02", write: true },
];

function newPhone() { return { recipes: {}, shopping: [], plan: [], base: null, seen: {} }; }

/** Runs the steps; returns each sync's upload flag and the final phones and server. */
function run() {
  const phones = { A: newPhone(), B: newPhone(), C: newPhone() };
  const server = { doc: null };
  const log = [];
  for (const s of steps) {
    const p = phones[s.d];
    const k = S.keyOf;
    switch (s.op) {
      case "addRecipe": p.recipes[s.key] = { recipe: s.recipe, family: !!s.family, fav: false, notes: [], cover: null }; break;
      case "deleteRecipe": delete p.recipes[s.key]; break;
      case "editRecipe": p.recipes[s.key].recipe = s.recipe; break;
      case "addShop": p.shopping.push({ text: s.text, done: false }); break;
      case "setDone": p.shopping.find((i) => k(i.text) === k(s.text)).done = s.done; break;
      case "removeShop": p.shopping = p.shopping.filter((i) => k(i.text) !== k(s.text)); break;
      case "addNote": p.recipes[s.key].notes = [s.line, ...p.recipes[s.key].notes]; break;
      case "removeNote": p.recipes[s.key].notes = p.recipes[s.key].notes.filter((n) => n !== s.line); break;
      case "fav": p.recipes[s.key].fav = s.v; break;
      case "cover": p.recipes[s.key].cover = s.data; break;
      case "plan": p.plan = s.add ? [...new Set([...p.plan, s.key])] : p.plan.filter((x) => x !== s.key); break;
      case "sync": log.push({ d: s.d, now: s.now, uploaded: sync(p, server, s), sent: Object.keys(server.doc?.recipes || {}).filter((k) => server.doc.recipes[k].body).sort().join(",") }); break;
    }
  }
  return { log, phones, server: server.doc };
}

/** One sync, done the way both apps do it. Returns whether it uploaded. */
function sync(p, server, s) {
  const view = (q) => ({
    recipes: Object.fromEntries(Object.entries(q.recipes).map(([key, r]) => [key, {
      recipe: r.recipe, hash: r.recipe ? S.stable(r.recipe) : null, family: !!r.family, fav: r.fav, notes: r.notes, coverHash: r.cover || null,
    }])),
    shopping: q.shopping, plan: q.plan,
  });
  const local = view(p);
  const remote = server.doc;
  const mine = S.changes(p.base, p.seen, local, s.now);
  for (const [key, m] of Object.entries(mine.recipes)) if (m.cover && m.cover.data === undefined) m.cover.data = p.recipes[key].cover;
  const merged = S.prune(S.merge(remote, mine), s.now, s.today);
  const out = S.outcome(merged, mine, local, p.seen);
  p.shopping = out.shopping;
  p.plan = out.plan;
  for (const [key, o] of Object.entries(out.recipes)) {
    const r = p.recipes[key] || (p.recipes[key] = { recipe: null, family: false, fav: false, notes: [], cover: null });
    r.fav = o.fav; r.notes = o.notes;
    if (o.body) r.recipe = o.body;
    if ("cover" in o) r.cover = o.cover;
  }
  const changed = !S.same(merged, remote);
  const uploaded = s.write && changed;
  if (uploaded) server.doc = merged;
  const confirmed = s.write; // a phone that can write either uploaded or had nothing new
  const after = view(p);
  const hashes = Object.fromEntries(Object.entries(after.recipes).map(([key, r]) => [key, { hash: r.hash, coverHash: r.coverHash }]));
  p.seen = S.nextSeen(merged, mine, p.seen, hashes, confirmed);
  p.base = S.withoutPictures(confirmed ? merged : S.prune(remote || S.empty(), s.now, s.today));
  return uploaded;
}

module.exports = { steps, run };
