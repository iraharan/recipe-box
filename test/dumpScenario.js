/* Writes the sharing scenario and its expected results for the Android test: node test/dumpScenario.js <out.json> */
const fs = require("fs");
const S = require("../shared.js");
const { steps, run } = require("./sharedScenario.js");
const { log, phones, server } = run();
const view = (p) => ({
  shopping: p.shopping.map((i) => (i.done ? "✓" : "") + i.text),
  plan: p.plan,
  recipes: S.stable(Object.fromEntries(Object.entries(p.recipes).map(([k, { family, ...r }]) => [k, r]))),
});
const out = { steps, expected: { log, phones: Object.fromEntries(Object.entries(phones).map(([k, p]) => [k, view(p)])), server: S.stable(server) } };
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
