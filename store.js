/* Storage for the version on the home screen. The spreadsheet is the one place where the figures live: a small script inside it
   (script/Code.gs) hands out cells and takes rows. This device keeps the key, the cells as last read, and purchases that are not
   in the spreadsheet yet, so the page opens at once and works without a network. */
globalThis.Store = (() => {
"use strict";
const C = globalThis.Core, MIN = 6e4, LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
const APPLE = "standalone" in navigator, HOME = navigator.standalone === true || matchMedia("(display-mode:standalone)").matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
const box = {
  get(k) { try { return JSON.parse(localStorage.getItem("budget." + k)); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem("budget." + k) : localStorage.setItem("budget." + k, JSON.stringify(v)); return true; } catch { return false; } },
  names(start) { try { return Object.keys(localStorage).filter(k => k.startsWith("budget." + start)).map(k => k.slice(7)); } catch { return []; } },
};

let on, pair = null, grids = { pages: {} }, cfg = {}, url = "", mark = "", at = 0, live = false, tried = 0; // mark: what the script calls the copy held here
let why = "", step = "", left = false, busy = false, asked = false, again = false, trouble = 0, prompt = null, saves = true;
const q = new Map(), missing = new Set(); // q: purchases not in the spreadsheet yet, by tag

/* ---------- the key ---------- */
// "k=…&u=…", alone or behind a link
function codeIn(text) {
  const m = String(text || "").match(/k=([\w-]{8,})&u=([\w-]{20,}|\/[\w/-]+)/);
  return m && (m[2][0] !== "/" || LOCAL) ? { k: m[1], u: m[2] } : null;
}
// enough to know a link again, not enough to use it
const trace = p => { let h = 2166136261; for (const c of p.k + p.u) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
const code = () => `k=${pair.k}&u=${pair.u}`;
const address = () => (pair.u[0] === "/" ? pair.u : `https://script.google.com/macros/s/${pair.u}/exec`);
// the settings are read afresh from the cells each time, so a newer page never works with what an older one made of them
function hold(c) { ({ grids, mark } = c); url = c.url || c.cfg?.url || ""; cfg = { ...C.readSettings(grids.set), url }; }
function forget() { grids = { pages: {} }; cfg = {}; url = mark = ""; at = 0; live = false; box.set("copy", null); box.set("at", null); on.config(cfg); on.grids(grids, 0, false); }
function connect(p) {
  if (!pair || pair.u !== p.u) forget();
  pair = p; saves = box.set("pair", p); why = ""; step = ""; trouble = 0; live = false;
  navigator.storage?.persist?.().catch(() => {}); // so the phone does not tidy it away
}

/* ---------- what the screens are told ---------- */
const queue = () => [...q.values()].sort((a, b) => a.at - b.at);
let told = "";
function tell() {
  const n = q.size, s = step ? { s: "setup", why: step } : navigator.onLine === false ? { s: "off" } : why ? { s: "bad", why } : busy && (asked || !live) ? { s: "busy" } : n ? { s: "wait" } : live ? { s: "ok" } : { s: "busy" };
  const k = JSON.stringify(s) + n + !!prompt;
  if (k !== told) { told = k; on.state(s); }
}
const tellQueue = () => { on.queue(queue()); tell(); };
const show = () => { if (at) { on.config(cfg); on.grids(grids, at, live); } tell(); };

/* ---------- purchases on their way ---------- */
// each one has its own place, so two windows never overwrite each other's
function keep(e) { q.set(e.tag, e); saves = box.set("q." + e.tag, e) && saves; }
function drop(tag) { q.delete(tag); box.set("q." + tag, null); }
function load() { q.clear(); for (const k of box.names("q.")) { const e = box.get(k); if (e?.tag && e.page) q.set(e.tag, e); } }
function want(e) {
  const x = { ...e };
  for (const k of ["row", "mine", "waiting", "err", "tries", "next", "note", "seen"]) delete x[k];
  keep(x); tellQueue(); sync(true);
}
const row = (e, page, r, cells) => ({ page, row: r, tag: e.tag, cells });
// What is still to be written so that the spreadsheet holds this purchase once, or not at all: a list of rows,
// a word for what is in the way, or null while a page it needs has not been read
function todo(e, pages) {
  const look = m => (pages[m] ? C.readMonth(pages[m], m) : null), list = [];
  if (!pages[e.page]) return missing.has(e.page) ? "page" : null;
  const p = look(e.page), r = p?.rows.find(x => x.tag === e.tag);
  if (e.op === "del") { if (r) list.push(row(e, e.page, r.row, C.EMPTY)); }
  else if (!r || (e.op === "put" && !C.same(r, e))) {
    if (!p?.table) return "layout";
    if (!r && !p.next) return "full";
    list.push(row(e, e.page, r ? r.row : p.next.row, C.cellsOf(e, r ? r.id : p.next.id)));
  }
  if (e.op === "put" && e.from && e.from !== e.page) { // it moved to another month: take the old row out
    if (!pages[e.from] && !missing.has(e.from)) return null;
    const o = look(e.from)?.rows.find(x => x.tag === e.tag);
    if (o) list.push(row(e, e.from, o.row, C.EMPTY));
  }
  return list;
}
// the same rows, put into the copy held here, so that the next purchase finds the next free one
function pretend(pages, w, date) {
  const g = pages[w.page] = pages[w.page].slice(), old = g[w.row - 1] || [];
  while (g.length < w.row) g.push([]);
  g[w.row - 1] = [...w.cells.map((v, i) => (i === 6 ? old[6] ?? "" : i === 1 && v !== "" ? date : String(v).replace(/^'/, ""))), ...old.slice(10)];
}

/* ---------- talking to the spreadsheet ---------- */
const period = () => C.periodOf(C.dayKey(), cfg.rules).month;
const pagesNow = () => { const now = period(); return [...new Set([now, C.addMonths(now, -1), C.pageFor(C.dayKey(), "", cfg.rules)])]; };
const TABS = { plan: ["月度预算", 200, 17], debts: ["欠款分期", 120, 12], set: ["手机设置", 20, 2] };
async function ask(body) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 4e4);
  try {
    // sent as plain text: that needs no question beforehand, which the script could not answer
    const r = await fetch(address(), { method: "POST", body: JSON.stringify({ k: pair.k, ...body }), headers: { "Content-Type": "text/plain;charset=utf-8" }, credentials: "omit", cache: "no-store", signal: stop.signal });
    return JSON.parse(await r.text());
  } finally { clearTimeout(t); }
}
function took(r, pages) {
  if (r.cells) {
    const g = { pages: {} };
    for (const m of pages) { if (r.cells[m]) { g.pages[m] = r.cells[m]; missing.delete(m); } else missing.add(m); }
    for (const [k, [name]] of Object.entries(TABS)) g[k] = r.cells[name] || [];
    hold({ grids: g, url: r.url, mark: r.mark });
    box.set("copy", { mark, grids, url });
  }
  at = Date.now(); box.set("at", at); live = true; trouble = 0;
  why = pagesNow().some(m => grids.pages[m]) ? "" : "page";
}
// Reads, writes what is waiting, and reads again in one go. A purchase leaves the queue only when the cells that came back show it.
async function sync(byHand) {
  if (busy) { again = true; asked = asked || !!byHand; return; }
  if (!pair || step || navigator.onLine === false) return tell();
  busy = true; asked = !!byHand || queue().some(e => !e.err); tried = Date.now(); tell();
  const mine = pair, due = () => queue().filter(e => byHand || !e.next || e.next <= Date.now());
  try {
    for (let go = 0; go < 6; go++) {
      const now = due(), pages = [...new Set([...pagesNow(), ...now.flatMap(e => [e.page, e.from]).filter(Boolean)])].slice(0, 8), copy = { ...grids.pages }, writes = [];
      if (live) for (const e of now) { const list = todo(e, copy); if (Array.isArray(list)) for (const w of list) if (writes.length < 20) { writes.push(w); pretend(copy, w, e.date); } }
      const r = await ask({ have: mark, get: [...pages.map(m => [m, 444, 14]), ...Object.values(TABS)], do: writes });
      if (pair !== mine) return; // connected to another spreadsheet meanwhile
      if (r.err === "key") { why = "key"; return; }
      if (r.err === "busy") { await wait(700); continue; }
      if (!r.ok) throw new Error(r.why || r.err || "no answer");
      took(r, pages);
      let left = 0;
      for (const e of now) {
        if (q.get(e.tag) !== e) { left++; continue; } // changed or taken back meanwhile
        const list = todo(e, grids.pages);
        if (Array.isArray(list) && !list.length) drop(e.tag);
        else if (typeof list === "string") later(e, list);
        else { const no = writes.map((w, i) => (w.tag === e.tag ? r.done[i] : "")).find(x => ["refused", "layout", "page"].includes(x)); if (no) later(e, no); else left++; }
      }
      show(); on.queue(queue());
      if (!left) break;
    }
  } catch { if (++trouble > 1) why = "down"; else setTimeout(() => sync(byHand), 2500); }
  finally {
    busy = false; asked = false; tellQueue();
    if (again) { again = false; sync(true); }
  }
}
const later = (e, err) => keep({ ...e, err, tries: (e.tries || 0) + 1, next: Date.now() + Math.min(10 * MIN, 15e3 * 2 ** (e.tries || 0)) });

/* ---------- keeping up ---------- */
let touched = Date.now();
const stays = () => { try { return !!sessionStorage.getItem("budget.stay"); } catch { return false; } };
// Safari makes the icon from the address of the page, so the key has to be in it before the page loads
function toHome() { try { sessionStorage.removeItem("budget.stay"); } catch { /* nothing was kept */ } history.replaceState(null, "", location.pathname + "#" + code()); location.reload(); }
function start(to) {
  on = to;
  const link = codeIn(location.hash), last = box.get("link"), copy = box.get("copy");
  pair = box.get("pair");
  if (copy?.grids) { hold(copy); at = box.get("at") || 0; }
  // the icon carries the link it was made from, so a link counts only the first time
  if (link && trace(link) !== last) { connect(link); box.set("link", trace(link)); }
  if (link && (HOME || !APPLE)) history.replaceState(null, "", location.pathname + location.search);
  if (!pair) step = "pair";
  else if (APPLE && !HOME && !stays()) { if (!link) return toHome(); step = "home"; }
  load(); show(); tellQueue(); sync();
  for (const t of ["pointerdown", "keydown"]) addEventListener(t, () => { touched = Date.now(); }, { passive: true, capture: true });
  addEventListener("online", () => { trouble = 0; if (why === "down") why = ""; sync(true); }); addEventListener("offline", tell);
  addEventListener("storage", e => { // another window of this app
    if (!/^budget\.(q\.|pair|copy|at)/.test(e.key || "")) return;
    const c = box.get("copy"), t = box.get("at") || 0; pair = box.get("pair"); load();
    if (c && c.mark !== mark && t >= at) { hold(c); at = t; show(); }
    if (!pair) { step = "pair"; forget(); }
    tellQueue();
  });
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; tell(); }); addEventListener("appinstalled", () => { prompt = null; tell(); });
  // every 15 seconds while somebody is looking at it, less often when nobody touches it
  setInterval(() => { if (!document.hidden && !busy && Date.now() - tried > (Date.now() - touched < 3 * MIN ? 15e3 : 6e4)) sync(); }, 3e3);
  worker();
}
// the page itself is kept on the device; a newer one is fetched quietly and used at once if nobody has touched the app since
// it was opened, or else the next time it comes to the front
function worker() {
  if (!navigator.serviceWorker) return;
  let fresh = false, seen = Date.now(); const had = !!navigator.serviceWorker.controller, opened = touched;
  const turn = () => { if (!fresh || document.querySelector("dialog[open]")) return false; location.reload(); return true; };
  navigator.serviceWorker.register("sw.js").then(r => document.addEventListener("visibilitychange", () => {
    if (document.hidden || turn()) return;
    if (Date.now() - seen > 30 * MIN) { seen = Date.now(); r.update().catch(() => {}); }
  })).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => { fresh = had; if (touched === opened) turn(); });
}

/* ---------- what the screens may ask for ---------- */
const copyCode = async b => {
  const text = `${location.origin}${location.pathname}#${code()}`;
  try { await navigator.clipboard.writeText(text); if (b) b.textContent = "复制好了"; } catch { globalThis.prompt?.("", text); }
};
const acts = {
  copy: copyCode,
  stay: () => { try { sessionStorage.setItem("budget.stay", "1"); } catch { /* asked again next time */ } step = ""; history.replaceState(null, "", location.pathname + location.search); show(); sync(true); },
  home: toHome,
  paste: async () => { const p = codeIn(await navigator.clipboard?.readText?.().catch(() => "")); if (p) use(p); else said("剪贴板里没有连接码。先在表格的「连手机或电脑」里点「复制连接码」。"); },
  install: () => prompt?.prompt().then(r => { if (r?.outcome === "accepted") prompt = null; tell(); }).catch(() => {}),
  back: () => { step = ""; tell(); sync(true); },
  leave: b => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = q.size ? `还有 ${q.size} 笔没写进表格，真的断开` : "真的断开"; return; }
    for (const e of [...q.values()]) drop(e.tag);
    box.set("pair", null); pair = null; why = ""; step = "pair"; left = true; forget(); tellQueue(); },
};
const said = t => { const p = document.getElementById("said"); if (p) p.textContent = t; };
function use(p) { connect(p); show(); sync(true); }
const PASTE = `<button type="button" class="btn" data-act="store" data-do="paste">贴上连接码</button><form><input id="code" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="或者贴在这里" aria-label="连接码"><button class="btn soft" type="submit">连上</button></form><p id="said" class="red" role="status"></p>`;
const pages = {
  pair: () => `<h1>${pair ? "重新连一次" : left ? "断开了" : "连上你的表格"}</h1>${left && APPLE && HOME ? "<p>主屏幕上的图标里还有钥匙，把图标也删掉。</p>" : ""}<p>${left ? "要再连的话，" : ""}${HOME && APPLE ? "回到 Safari 里刚才那一页，点「复制连接码」，再回来点下面的按钮。" : "在电脑上打开你的 Google 表格，点菜单「能花多少」里的「连手机或电脑」，用手机相机扫那个码。也可以复制连接码，贴到这里。"}</p>${PASTE}${pair ? '<button type="button" class="btn soft" data-act="store" data-do="back">先不连</button>' : ""}`,
  home: () => `<h1>放到主屏幕</h1><ol><li>点 Safari 的「分享」。没看到的话，先点「···」。</li><li>往下找到「添加到主屏幕」，点「添加」。</li><li>从主屏幕打开「能花多少」。它要是问你要连接码，就回来点下面这个按钮，再到那边贴上。</li></ol><div class="duo"><button type="button" class="btn soft" data-act="store" data-do="copy">复制连接码</button><button type="button" class="btn soft" data-act="store" data-do="stay">先在 Safari 里用</button></div><p>这一页的网址里有你的钥匙，别发给别人。放好以后可以把这一页关掉。</p>`,
};

return {
  kind: "script", start,
  refresh: byHand => { if (!on) return; if (byHand) { trouble = 0; if (why === "down") why = ""; } if (byHand || Date.now() - tried > 4e3) sync(byHand); },
  fix: what => { if (what === "key") { step = "pair"; tell(); } else { trouble = 0; why = ""; sync(true); } },
  add: e => want({ ...e, op: "add" }),
  edit: (old, e) => want({ ...e, op: q.get(e.tag)?.op === "add" ? "add" : "put", from: old.page }),
  undo: e => want({ ...e, op: "del", at: Date.now() }),
  lacks: p => missing.has(p),
  settings: () => `<div class="set">${saves ? "" : '<p class="red">这个浏览器不让存东西，关掉以后就要重新连。</p>'}<div class="duo">${prompt ? '<button type="button" class="btn" data-act="store" data-do="install">装成 app</button>' : APPLE && !HOME ? '<button type="button" class="btn" data-act="store" data-do="home">放到主屏幕</button>' : ""}<button type="button" class="btn soft" data-act="store" data-do="copy">复制连接码</button><button type="button" class="btn warn" data-act="store" data-do="leave">断开这台设备</button></div></div>`,
  do: (name, b) => acts[name]?.(b),
  setup: st => pages[st.why]?.() || "",
  submit: form => { const p = codeIn(form.querySelector("#code")?.value); if (p) use(p); else said("这不是连接码。它里面有 k= 和 u= 两段。"); },
};
})();
