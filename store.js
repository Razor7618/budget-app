/* Storage for the version on the home screen. The spreadsheet is the one place where the figures live: a small script inside it
   (script/Code.gs) hands out cells and takes rows. This device keeps the key, the cells as last read, and purchases that are not
   in the spreadsheet yet, so the page opens at once and works without a network. */
globalThis.Store = (() => {
"use strict";
const C = globalThis.Core, MIN = 6e4, LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
const APPLE = "standalone" in navigator, HOME = navigator.standalone === true || matchMedia("(display-mode:standalone)").matches;
const SAFARI = /Version\/\S+ (Mobile\/\S+ )?Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent), HERE = location.pathname.replace(/[^/]*$/, ""), VERSION = "e7be2ac211";
const wait = ms => new Promise(r => setTimeout(r, ms));
const box = {
  get(k) { try { return JSON.parse(localStorage.getItem("budget." + k)); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem("budget." + k) : localStorage.setItem("budget." + k, JSON.stringify(v)); return true; } catch { return false; } },
  names(start) { try { return Object.keys(localStorage).filter(k => k.startsWith("budget." + start)).map(k => k.slice(7)); } catch { return []; } },
};

let on, pair = null, grids = { pages: {} }, cfg = {}, url = "", mark = "", at = 0, live = false, tried = 0; // mark: what the script calls the copy held here
let why = "", step = "", left = false, busy = false, asked = false, again = false, trouble = 0, prompt = null, saves = true, link = null;
const q = new Map(), missing = new Set(); // q: purchases not in the spreadsheet yet, by tag

/* ---------- the key ---------- */
// "k=…&u=…", alone or behind a link
function codeIn(text) {
  const m = String(text || "").match(/k=([\w-]{8,})&u=([\w-]{20,}|\/[\w/-]+)/);
  return m && (m[2][0] !== "/" || LOCAL) ? { k: m[1], u: m[2] } : null;
}
// enough to know a link again, not enough to use it
const trace = p => { let h = 2166136261; for (const c of p.k + p.u) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
const used = () => box.get("links") || [box.get("link")].filter(Boolean); // the links this device was connected with
const code = () => `k=${pair.k}&u=${pair.u}`;
const address = () => (pair.u[0] === "/" ? pair.u : `https://script.google.com/macros/s/${pair.u}/exec`);
// the settings are read afresh from the cells each time, so a newer page never works with what an older one made of them
function hold(c) { ({ grids, mark } = c); url = c.url || c.cfg?.url || ""; cfg = { ...C.readSettings(grids.set), url }; }
function forget() { grids = { pages: {} }; cfg = {}; url = mark = ""; at = 0; live = false; box.set("copy", null); box.set("at", null); on.config(cfg); on.grids(grids, 0, false); }
function connect(p) {
  if (!pair || pair.u !== p.u) forget();
  pair = p; saves = box.set("pair", p); why = ""; step = ""; trouble = 0; live = false;
  box.set("links", [...used().filter(t => t !== trace(p)), trace(p)].slice(-9)); stay(); pack();
}
const stay = () => navigator.storage?.persist?.().catch(() => {}); // so the phone does not tidy it away

/* ---------- the icon on an iPhone ---------- */
// An iPhone gives the icon on the home screen a storage of its own, empty at first and not certain to last. So the icon has to bring the key
// along. It does so in three ways, any one of which is enough: in the address of the page it is made from, in the start address of a manifest
// made here, and in a cookie, which Safari copies when the icon is made. The cookie belongs to an address that only the worker on this device
// answers (sw.js), so it is never sent anywhere.
const JAR = HERE + "key/";
function pack() {
  if (!APPLE) return;
  const at = location.origin + HERE, from = pair ? "#" + code() : "", pic = n => ({ src: `${at}icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" });
  history.replaceState(null, "", HERE + from);
  document.cookie = `budget=${pair ? code() : ""}; path=${JAR}; max-age=${pair ? 604800 : 0}; samesite=strict${location.protocol === "https:" ? "; secure" : ""}`;
  if (HOME) return;
  link ||= document.head.appendChild(Object.assign(document.createElement("link"), { rel: "manifest" }));
  link.href = "data:application/manifest+json;charset=utf-8," + encodeURIComponent(JSON.stringify({ name: "能花多少", short_name: "能花多少", lang: "zh-CN", id: at, start_url: at + from, scope: at, display: "standalone", background_color: "#ffd84a", theme_color: "#ffd84a", icons: [pic(192), pic(512)] }));
}
// What an iPhone shows between the tap and the page: the field and the mark, at the size of this screen. It is read when the icon is made.
// Some versions tell the height of the window instead of the screen's, so the common screens are listed by width and density.
const TALL = { "375@3": 812, "390@3": 844, "393@3": 852, "402@3": 874, "414@2": 896, "420@3": 912, "428@3": 926, "430@3": 932, "440@3": 956 };
function splash() {
  const r = devicePixelRatio, w = Math.min(screen.width, screen.height), h = Math.max(TALL[w + "@" + r] || 0, screen.width, screen.height), pic = new Image();
  pic.onload = () => {
    const c = document.createElement("canvas"), g = c.getContext("2d"), s = w * r * 0.45;
    c.width = w * r; c.height = h * r; g.fillStyle = "#ffd84a"; g.fillRect(0, 0, c.width, c.height); g.drawImage(pic, (c.width - s) / 2, (c.height - s) / 2, s, s);
    document.head.append(Object.assign(document.createElement("link"), { rel: "apple-touch-startup-image", href: c.toDataURL() }));
  };
  pic.src = "icon-512.png";
}
// The key out of that cookie, for an icon whose address came without one. While the worker is still starting, WebKit also asks the network
// for the page, cookie and all, so this waits until the worker is up.
async function handed() {
  const r = await Promise.race([navigator.serviceWorker?.ready, wait(8e3)]);
  for (let n = 0; r && r.active?.state !== "activated"; n++) { if (n > 60) return null; await wait(50); }
  if (!r) return null;
  const f = Object.assign(document.createElement("iframe"), { hidden: true, src: JAR }), done = new Promise(r => { f.onload = r; });
  document.body.append(f); await Promise.race([done, wait(4e3)]);
  let p = null; try { p = codeIn(f.contentDocument.cookie); } catch { /* another page answered */ }
  f.remove(); return p;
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
function start(to) {
  if (top !== self) return;
  on = to;
  const from = codeIn(location.hash), copy = box.get("copy");
  pair = box.get("pair"); saves = box.set("links", used()); box.set("link", null);
  if (copy?.grids) { hold(copy); at = box.get("at") || 0; }
  // an icon brings its link every time. With a key at hand only a new link counts, so that a newer key is not lost to the one in the icon
  if (from && (!pair || !used().includes(trace(from)))) connect(from);
  else if (pair) { pack(); if (HOME) stay(); }
  if (from && !APPLE) history.replaceState(null, "", location.pathname + location.search); // there the installed app shares this storage
  if (!pair && APPLE && HOME) handed().catch(() => null).then(p => { if (pair) return; if (p) use(p); else { step = "pair"; tell(); } });
  else if (!pair) step = "pair";
  load(); show(); tellQueue(); sync(); offer();
  if (pair && APPLE && !HOME) setTimeout(splash, 1200);
  for (const t of ["pointerdown", "keydown"]) addEventListener(t, () => { touched = Date.now(); }, { passive: true, capture: true });
  addEventListener("online", () => { trouble = 0; if (why === "down") why = ""; sync(true); }); addEventListener("offline", tell);
  addEventListener("storage", e => { // another window of this app
    if (!/^budget\.(q\.|pair|copy|at)/.test(e.key || "")) return;
    const c = box.get("copy"), t = box.get("at") || 0; pair = box.get("pair"); load(); if (e.key === "budget.pair") pack();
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
  const text = `${location.origin}${HERE}#${code()}`;
  try { await navigator.clipboard.writeText(text); if (b) b.textContent = "复制好了"; } catch { globalThis.prompt?.("", text); }
};
const acts = {
  copy: copyCode,
  paste: async () => { const p = codeIn(await navigator.clipboard?.readText?.().catch(() => "")); if (p) use(p); else said("剪贴板里没有连接码。先在表格的「连手机或电脑」里点「复制连接码」。"); },
  install: () => prompt?.prompt().then(r => { if (r?.outcome === "accepted") prompt = null; tell(); }).catch(() => {}),
  back: () => { step = ""; tell(); sync(true); },
  leave: b => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = q.size ? `还有 ${q.size} 笔没写进表格，真的断开` : "真的断开"; return; }
    for (const e of [...q.values()]) drop(e.tag);
    box.set("pair", null); box.set("tip", null); pair = null; why = ""; step = "pair"; left = true; pack(); forget(); tellQueue(); },
};
const said = t => { const p = document.getElementById("said"); if (p) p.textContent = t; };
function use(p) { connect(p); show(); sync(true); offer(); }
// the first time in a browser on an iPhone: how to make an app of it
const offer = () => { if (pair && APPLE && !HOME && !box.get("tip") && box.set("tip", 1)) on.open("install"); };
// an address that opens in Safari, also from another browser and from the home screen
const toSafari = t => `<a class="btn" href="x-safari-${location.origin}${HERE}${pair ? "#" + code() : ""}">${t}</a>`;
const PIC = { share: '<path class="s" d="M12 15V3.5M8 7.3l4-3.8 4 3.8M8 10H6.2a1.7 1.7 0 0 0-1.7 1.7v7a1.7 1.7 0 0 0 1.7 1.7h11.6a1.7 1.7 0 0 0 1.7-1.7v-7a1.7 1.7 0 0 0-1.7-1.7H16"/>', plus: '<rect class="s" x="4" y="4" width="16" height="16" rx="4"/><path class="s" d="M12 8.5v7M8.5 12h7"/>', on: '<rect x="1" y="6" width="22" height="13" rx="6.5" fill="#34c759"/><circle cx="16.5" cy="12.5" r="5" fill="#fff"/>' };
const one = (t, pic) => `<li><span>${t}</span><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">${PIC[pic]}</svg></li>`;
// the words as this phone shows them
const SAY = /^zh/i.test(navigator.language) ? ["共享", "添加到主屏幕", "作为网页 App 打开", "添加"] : ["Share", "Add to Home Screen", "Open as Web App", "Add"];
const steps = () => (!APPLE || HOME || !pair ? "" : SAFARI
  ? `<ol class="steps">${one(`点「${SAY[0]}」，没看到就先点「···」`, "share")}${one(`往下找，点「${SAY[1]}」`, "plus")}${(navigator.userAgent.match(/Version\/(\d+)/)[1] < 26 ? one(`点「${SAY[3]}」`, "plus") : one(`打开「${SAY[2]}」<br>再点「${SAY[3]}」`, "on"))}</ol><p class="hint">桌面上旧的图标删掉就行。这一页的网址里有钥匙，别发给别人。</p>`
  : `<p class="hint">要从 Safari 里装，点开才像 app 一样全屏。</p><div class="duo">${toSafari("去 Safari 里装")}<button type="button" class="btn soft" data-act="store" data-do="copy">复制网址</button></div>`);
const PASTE = `<button type="button" class="btn" data-act="store" data-do="paste">贴上连接码</button><form><input id="code" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="或者贴在这里" aria-label="连接码"><button class="btn soft" type="submit">连上</button></form><p id="said" class="red" role="status"></p>`;
const SCAN = "在电脑上打开你的 Google 表格，点菜单「能花多少」里的「连手机或电脑」，用手机相机扫那个码。";
const pages = {
  pair() {
    const icon = APPLE && HOME, bare = icon && !pair && !left, head = pair ? "重新连一次" : left ? "断开了" : icon ? "这个图标没带钥匙" : "连上你的表格";
    const text = bare ? "去 Safari 里重新装一次，以后点开就是数字。" : left && icon ? "主屏幕上的图标里还有钥匙，把图标也删掉。" : (left ? "要再连的话，" : "") + SCAN + (icon ? "扫完照那一页再装一次。" : "") + "也可以把连接码贴到这里。";
    return `<h1>${head}</h1><p>${text}</p>${bare ? toSafari("去 Safari 里装") + `<details><summary>或者贴上连接码</summary>${PASTE}</details>` : PASTE}${pair ? '<button type="button" class="btn soft" data-act="store" data-do="back">先不连</button>' : ""}<p class="as">${HOME ? "从图标打开" : "在浏览器里"}，${saves ? "能" : "不能"}存东西，版本 ${VERSION.slice(0, 5)}</p>`;
  },
};

return {
  kind: "script", start,
  refresh: byHand => { if (!on) return; if (byHand) { trouble = 0; if (why === "down") why = ""; } if (byHand || Date.now() - tried > 4e3) sync(byHand); },
  fix: what => { if (what === "key") { step = "pair"; tell(); } else { trouble = 0; why = ""; sync(true); } },
  add: e => want({ ...e, op: "add" }),
  edit: (old, e) => want({ ...e, op: q.get(e.tag)?.op === "add" ? "add" : "put", from: old.page }),
  undo: e => want({ ...e, op: "del", at: Date.now() }),
  lacks: p => missing.has(p),
  settings: () => `<div class="set">${saves ? "" : '<p class="red">这个浏览器不让存东西，关掉以后就要重新连。</p>'}<div class="duo">${prompt ? '<button type="button" class="btn" data-act="store" data-do="install">装成 app</button>' : steps() ? '<button type="button" class="btn" data-act="install">装成 app</button>' : ""}<button type="button" class="btn soft" data-act="store" data-do="copy">复制连接码</button><button type="button" class="btn warn" data-act="store" data-do="leave">断开这台设备</button></div></div>`,
  do: (name, b) => acts[name]?.(b), steps,
  setup: st => pages[st.why]?.() || "",
  submit: form => { const p = codeIn(form.querySelector("#code")?.value); if (p) use(p); else said("这不是连接码。它里面有 k= 和 u= 两段。"); },
};
})();
