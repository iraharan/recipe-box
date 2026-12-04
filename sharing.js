/*
 * Family sharing on the iPhone: recipes, cooking notes, favourites, dish photos, the shopping list and the week
 * plan, shared with every family phone through family-shared.enc.json (locked with the family passphrase).
 * The rules for combining changes are in shared.js, the same as the Android app's. An iPhone with its own
 * GitHub token sends and receives; without one it only receives.
 */
(function (root) {
  "use strict";
  const RB = root.RB;
  const S = RB.Shared;
  const FILE = "family-shared.enc.json";
  const ITERATIONS = 600000;
  const DEFAULT_REPO = "iraharan/recipe-box";

  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null || v === "" ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };

  const Sharing = {
    get passphrase() { return ls.get("familyPass") || ""; },
    get token() { return ls.get("githubToken") || ""; },
    set token(v) { ls.set("githubToken", (v || "").trim()); },
    get repository() { return ls.get("githubRepo") || DEFAULT_REPO; },
    set repository(v) { ls.set("githubRepo", (v || "").trim().replace(/^https:\/\/github\.com\//, "").replace(/^\/+|\/+$/g, "")); },
    get ready() { return !!this.passphrase; },
    get canSend() { return this.ready && !!this.token; },
    get lastError() { return ls.get("shareError") || ""; },
    get sharedAt() { return +(ls.get("sharedAt") || 0); },
    share, soon,
  };

  // ------------------------------------------------------------------ this phone

  const isFamily = (r) => !!r.author && r.author.startsWith("Aayi");
  const list = (s) => (s ? String(s).split(",").map((x) => x.trim()).filter(Boolean) : []);
  const num = (v) => (v === "" || v == null || !isFinite(+v) ? undefined : +v);

  /** One recipe in the collection format, as both apps share it (no notes or favourite: those travel apart). */
  function recipeJson(r) {
    const o = { title: r.title };
    if (r.author) o.source = r.author;
    if (num(r.servings) !== undefined) o.servings = num(r.servings);
    if (num(r.prepMinutes) !== undefined) o.prep_minutes = num(r.prepMinutes);
    if (num(r.cookMinutes) !== undefined) o.cook_minutes = num(r.cookMinutes);
    o.cuisine = list(r.cuisine); o.meal = list(r.meal); o.occasion = list(r.occasion);
    if (r.notes) o.notes = r.notes;
    o.ingredients = (r.ingredients || []).map((i) => i.raw);
    o.steps = (r.steps || []).map((s) => s.text);
    return o;
  }

  /** A short fingerprint of a text (only compared on this phone). */
  function fingerprint(text) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0") + ":" + text.length;
  }

  async function gather(base) {
    const all = (await RB.Store.all()).filter((r) => r.status === RB.STATUS.SAVED);
    const byKey = new Map();
    for (const r of all) { const k = S.keyOf(r.title); if (k && !byKey.has(k)) byKey.set(k, r); }
    const recipes = {};
    for (const [k, r] of byKey) {
      // Aayi's recipes are on every phone already: one is only sent once it has been edited.
      const json = S.stable(recipeJson(r));
      recipes[k] = {
        recipe: JSON.parse(json), hash: fingerprint(json), family: isFamily(r), fav: !!r.favorite,
        notes: (r.journal || []).filter(Boolean), coverHash: r.cover ? "c" + (r.coverStamp || r.cover.size) : null,
      };
    }
    const keyById = new Map([...byKey].map(([k, r]) => [String(r.id), k]));
    const plan = new Set();
    for (const line of RB.Settings.plan) {
      const [day, id] = line.split("|");
      if (keyById.has(id)) plan.add(day + "|" + keyById.get(id));
    }
    // Planned dishes this phone doesn't have stay planned for the others.
    for (const [k, m] of Object.entries(base?.plan || {})) if (!m.gone && !byKey.has(k.slice(k.indexOf("|") + 1))) plan.add(k);
    const shopping = RB.Settings.shopping.map((i) => ({ text: i.text, done: !!i.done }));
    return { local: { recipes, shopping, plan: [...plan] }, byKey };
  }

  /** A dish photo as a small JPEG data URL (about 640 px), to keep the shared file light. */
  async function picture(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close?.();
      return c.toDataURL("image/jpeg", 0.78);
    } catch { return null; }
  }

  /** Applies what came from the other phones. Returns {created, changed}. */
  async function apply(out, here, missing) {
    let created = 0;
    const put = [];
    const byKey = new Map(here.byKey);
    for (const [k, o] of Object.entries(out.recipes)) {
      let r = byKey.get(k), touched = false;
      if (o.body) {
        const [d] = RB.parseCollection({ format: "recipebox-collection", version: 1, recipes: [o.body] });
        if (!d) continue;
        if (!r) { r = RB.newRecipe({}); created++; byKey.set(k, r); }
        RB.applyDraft(r, d, RB.STATUS.SAVED, null);
        touched = true;
      }
      if (!r) continue;
      if (!!r.favorite !== o.fav) { r.favorite = o.fav; touched = true; }
      if (!S.same(r.journal || [], o.notes)) { r.journal = o.notes; touched = true; }
      if ("cover" in o) {
        if (o.cover == null) { if (r.cover) { delete r.cover; delete r.coverStamp; touched = true; } }
        else {
          const blob = await photoBlob(o.cover);
          if (blob) { r.cover = blob; r.coverStamp = Date.now(); touched = true; } else missing.add(k);
        }
      }
      if (touched) put.push(r);
    }
    if (put.length) await RB.Store.putMany(put);
    const ids = new Map();
    if (created) { for (const r of await RB.Store.all()) if (r.status === RB.STATUS.SAVED && !ids.has(S.keyOf(r.title))) ids.set(S.keyOf(r.title), r.id); }
    else for (const [k, r] of byKey) ids.set(k, r.id);
    const shopping = out.shopping.map((i) => ({ text: i.text, done: !!i.done }));
    const before = RB.Settings.shopping;
    const shopChanged = !S.same(shopping, before.map((i) => ({ text: i.text, done: !!i.done })));
    if (shopChanged) RB.Settings.shopping = shopping;
    const plan = out.plan.map((k) => { const i = k.indexOf("|"); const id = ids.get(k.slice(i + 1)); return id == null ? null : k.slice(0, i) + "|" + id; }).filter(Boolean);
    const planChanged = !S.same([...plan].sort(), [...RB.Settings.plan].sort());
    if (planChanged) RB.Settings.plan = plan;
    return { created, changed: put.length > 0 || shopChanged || planChanged };
  }

  // ------------------------------------------------------------------ the shared file and the photo files

  const keys = new Map(); // derived keys by passphrase + salt
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toB64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };

  async function keyFor(salt, iterations) {
    const id = Sharing.passphrase + "|" + toB64(salt) + "|" + iterations;
    if (!keys.has(id)) {
      const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(Sharing.passphrase.trim()), "PBKDF2", false, ["deriveKey"]);
      keys.set(id, await crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
        material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
    }
    return keys.get(id);
  }

  /** Opens a locked file: {plain, salt, iterations}. */
  async function unlock(text) {
    const enc = JSON.parse(text);
    const salt = b64(enc.salt);
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(enc.iv) }, await keyFor(salt, enc.iterations), b64(enc.data)); }
    catch { throw new Error("The family passphrase doesn't open the shared file. Check it matches the other phones."); }
    return { plain: new TextDecoder().decode(plain), salt, iterations: enc.iterations };
  }

  async function lock(plain, salt, iterations) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(salt, iterations), new TextEncoder().encode(plain)));
    return JSON.stringify({ v: 1, kdf: "PBKDF2-SHA256", iterations, salt: toB64(salt), iv: toB64(iv), data: toB64(data) });
  }

  const api = (path, init = {}) => fetch(`https://api.github.com/repos/${Sharing.repository}${path ? "/" + path : ""}`, {
    cache: "no-store", ...init,
    headers: { Authorization: "Bearer " + Sharing.token, Accept: "application/vnd.github+json", ...(init.headers || {}) },
  });

  /** A file from the repository and its version ({text, sha}), or null if it isn't there. */
  async function fetchFile(path) {
    if (!Sharing.canSend) {
      // Without a token: the copy next to the app (GitHub may take a few minutes to show the newest one).
      const res = await fetch(path, { cache: "no-cache" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("Couldn't fetch the shared file (" + res.status + ")");
      return { text: await res.text(), sha: null };
    }
    const res = await api("contents/" + path);
    if (res.status === 404) {
      const repo = await api("");
      if (!repo.ok) throw new Error(`Couldn't find ${Sharing.repository} on GitHub. Check the name, and that the token includes it.`);
      return null;
    }
    if (res.status === 401 || res.status === 403) throw new Error(`GitHub didn't accept the token (check it can write to ${Sharing.repository})`);
    if (!res.ok) throw new Error("GitHub said " + res.status);
    const meta = await res.json();
    if (meta.encoding === "base64" && meta.content) return { text: atob(meta.content.replace(/\n/g, "")), sha: meta.sha };
    const raw = await api("git/blobs/" + meta.sha, { headers: { Accept: "application/vnd.github.raw" } });
    if (!raw.ok) throw new Error("GitHub said " + raw.status);
    return { text: await raw.text(), sha: meta.sha };
  }

  async function download() {
    const file = await fetchFile(FILE);
    if (!file) return { doc: null, iterations: ITERATIONS };
    const { plain, salt, iterations } = await unlock(file.text);
    const doc = JSON.parse(plain);
    if (doc.format !== "recipebox-shared") throw new Error("That isn't a Recipe Pot shared file");
    return { doc, sha: file.sha, salt, iterations };
  }

  /** Writes a file to the repository; returns GitHub's answer code. */
  async function put(path, content, sha, message) {
    const res = await api("contents/" + path, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, content: btoa(content), ...(sha ? { sha } : {}) }),
    });
    return res.status;
  }

  function failed(status) {
    if ([401, 403, 404].includes(status)) throw new Error(`GitHub didn't let this token change ${Sharing.repository} (it needs Contents: Read and write)`);
    throw new Error("GitHub said " + status);
  }

  /** Replaces the shared file. Returns false when another phone changed it meanwhile. */
  async function upload(plain, remote, salt) {
    const status = await put(FILE, await lock(plain, salt, remote.iterations || ITERATIONS), remote.sha, "Recipe Pot: family sharing");
    if (status === 200 || status === 201) return true;
    if (status === 409 || status === 422) return false;
    failed(status);
  }

  /** Sends new photos, each in its own locked file, once (one already there is left as it is). */
  async function sendPhotos(outbox, salt, iterations) {
    for (const [id, data] of [...outbox]) {
      const status = await put(`photos/${id}.enc.json`, await lock(data, salt, iterations || ITERATIONS), null, "Recipe Pot: dish photo");
      if (![200, 201, 422].includes(status)) failed(status);
      outbox.delete(id);
    }
  }

  /** The picture behind a shared photo reference, as a Blob, or null if it can't be fetched yet. */
  async function photoBlob(ref) {
    try {
      let data = ref;
      if (!ref.startsWith("data:")) {
        const id = ref.replace(/^photo:/, "");
        if (!/^[0-9a-f]{32}$/.test(id)) return null;
        const file = await fetchFile(`photos/${id}.enc.json`);
        if (!file) return null;
        data = (await unlock(file.text)).plain;
      }
      return await (await fetch(data)).blob();
    } catch { return null; }
  }

  async function sha256hex(text) {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
    return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ------------------------------------------------------------------ sharing

  let running = null, lastLook = 0;
  const repoKey = (name) => "share:" + Sharing.repository + ":" + name;

  /** Shares this phone's changes and takes in everyone else's. With quick, only goes online when there is something to send. */
  function share(quick = false) {
    if (!Sharing.ready) return Promise.reject(new Error("Load the family recipes with the passphrase first"));
    running = (running || Promise.resolve()).catch(() => {}).then(() => shareNow(quick)).then(
      (r) => { ls.set("shareError", ""); return r; },
      (e) => { ls.set("shareError", e.message || "Couldn't share"); throw e; });
    return running;
  }

  async function shareNow(quick) {
    const now = Date.now();
    const today = new Date(now - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    let base = null, seen = {};
    try { base = JSON.parse(ls.get(repoKey("base")) || "null"); } catch {}
    try { seen = JSON.parse(ls.get(repoKey("seen")) || "{}") || {}; } catch {}
    const here = await gather(base);
    const mine = S.changes(base, seen, here.local, now);
    // A changed dish photo goes in its own locked file, sent once; the shared file only holds "photo:<id>".
    const outbox = new Map();
    for (const [k, m] of Object.entries(mine.recipes)) {
      if (!m.cover || m.cover.data !== undefined) continue;
      if (!Sharing.canSend) { m.cover.data = "photo:local"; continue; } // a phone that only receives never sends photos
      const data = await picture(here.byKey.get(k).cover);
      if (!data) { m.cover.data = null; continue; }
      const id = (await sha256hex(data)).slice(0, 32);
      outbox.set(id, data);
      m.cover.data = "photo:" + id;
    }
    const nothing = !Object.keys(mine.recipes).length && !Object.keys(mine.shopping).length && !Object.keys(mine.plan).length;
    if (quick && (nothing || !Sharing.canSend) && now - lastLook < 15 * 60000) return { message: "Nothing new" };

    let remote = await download();
    let merged = S.prune(S.merge(remote.doc, mine), now, today);
    let sent = false, tries = 0;
    const newSalt = crypto.getRandomValues(new Uint8Array(16));
    while (Sharing.canSend && !S.same(merged, remote.doc)) {
      const salt = remote.salt || newSalt;
      await sendPhotos(outbox, salt, remote.iterations); // first, so no phone sees a photo that isn't there yet
      if (await upload(S.stable(merged), remote, salt)) { sent = true; break; }
      // Another phone shared at the same moment: take its changes in and try again.
      if (++tries >= 4) throw new Error("Another phone was sharing at the same moment. Try again in a minute.");
      remote = await download();
      merged = S.prune(S.merge(remote.doc, mine), now, today);
    }
    lastLook = now;

    const out = S.outcome(merged, mine, here.local, seen);
    const missing = new Set();
    const got = await apply(out, here, missing);
    const after = await gather(base);
    const hashes = Object.fromEntries(Object.entries(after.local.recipes).map(([k, r]) => [k, { hash: r.hash, coverHash: r.coverHash }]));
    const next = S.nextSeen(merged, mine, seen, hashes, Sharing.canSend);
    for (const k of missing) if (next[k]) delete next[k].coverAt; // a photo that couldn't be fetched yet is tried again
    ls.set(repoKey("seen"), JSON.stringify(next));
    ls.set(repoKey("base"), JSON.stringify(S.withoutPictures(Sharing.canSend ? merged : S.prune(remote.doc || S.empty(), now, today))));
    ls.set("sharedAt", String(now));
    const parts = [sent && "Shared your changes", got.created && `brought in ${got.created} new recipe${got.created === 1 ? "" : "s"}`].filter(Boolean);
    const message = parts.length ? parts.join(" and ").replace(/^./, (c) => c.toUpperCase()) : got.changed ? "Brought in the family's changes" : "Up to date";
    return { message, created: got.created, changed: got.changed };
  }

  /** After a change on this phone: share it a little later (several quick changes go together). */
  let timer = 0;
  function soon(onDone) {
    if (!Sharing.canSend) return;
    clearTimeout(timer);
    timer = setTimeout(() => share(true).then(onDone, () => {}), 20000);
  }

  RB.Sharing = Sharing;
  RB.Sharing.recipeJson = recipeJson;
  RB.Sharing.picture = picture;
})(globalThis);
