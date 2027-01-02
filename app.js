/* The screens. Data comes from Store (store.js) as spreadsheet cells, Core turns it into figures, this file draws them.
   One screen: what is left this month, what is really earned, what is on each card, and a button to log a purchase. The purchases,
   the plan and the choices that rarely change open on a tap. Everything else, and every explanation, stays in the spreadsheet. */
{
"use strict";
const C = Core, $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = n => (Math.round(n) < 0 ? "−$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-CA");
const exact = n => (n < 0 ? "−$" : "$") + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mon = m => Number(m.slice(5, 7)) + " 月";
const md = k => Number(k.slice(5, 7)) + "/" + Number(k.slice(8));
const today = () => C.dayKey();
const whose = () => [["我", "算我的"], ["AA÷2", "两人平分"], ["AA÷3", "三人平分"], ...(S?.who || []).map(w => [w, w + "的"]), ["排除", "帮别人付"]];
const keep = { get(k) { try { return localStorage.getItem("budget." + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem("budget." + k, v); } catch { /* a private window keeps nothing */ } } };

let G = null, CFG = {}, Q = [], ST = { s: "busy" }, S = null;
let form = null, panel = "", pick = "", move = null, drawn = {}, timer = 0, lastDay = today(); // pick: the card with its page, or the month of the wages, that is open; move: the day whose accounts are open in the plan
const wide = () => matchMedia("(min-width:700px)").matches;

/* ---------- the one screen ---------- */
// how wide a figure is, in its own type size, so that it can fill the screen from edge to edge
const span = t => [...t].reduce((n, c) => n + (c === "," ? .25 : c === "—" ? .8 : .585), 0).toFixed(2);
const figure = (n, over) => `<p class="big${over ? " over" : ""}" style="--w:${span(n)}">${n}</p>`;
const ERR = { page: "那个月的页还没建好", layout: "表头变了，先没写", full: "那一页写满了", refused: "表格没收下", ask: "要你点一下允许" };
function trouble() {
  const t = { allow: ["还没允许读你的表格。", "允许"], reconnect: ["Google 表格的连接断了，去 Claude 的设置里重新连一下。", "再试"], none: ["这台设备连不上表格，记的账先存着。", ""],
    key: ["钥匙换过了，要重新连一次。", "重新连"], down: ["现在连不上表格，会自己再试。", "再试"], page: ["表格里还没有这个月的页。", "再试"], write: ["还没允许写进表格，记的账先存着。", "允许"] }[ST.why];
  return !t || ST.s === "ok" ? "" : `<p class="note" role="status">${t[0]}${t[1] ? ` <button type="button" data-act="fix">${t[1]}</button>` : ""}</p>`;
}
// a bill that the owner pays by hand, from three days before until a week after
function near() {
  return S.debts.filter(d => d.due && !d.when && !d.auto).map(d => [d, C.between(today(), d.due)]).filter(([, n]) => n < 4 && n > -8).slice(0, 2)
    .map(([d, n]) => {
      const name = esc(d.name.replace(/\s*((\d+|上|本)\s*月)?账单$/, "") || d.name);
      return `<p class="due"><span>${d.unsure ? `看看 ${name} 还了没` : `${n < 0 ? `过了 ${-n} 天` : ["今天要还", "明天要还", "后天要还", "3 天后要还"][n]} ${name}`}</span><b class="n">${usd(d.pay)}</b></p>`;
    }).join("");
}
// what is really earned, by month, and every card that was used, with the day its statement closes
function sums() {
  const c = S.cur, line = (act, id, name, small, n) => `<li><button type="button" data-act="${act}" data-id="${esc(id)}"><span>${esc(name)}${small}</span><b class="n">${usd(n)}</b></button></li>`;
  const li = [...c.wages.map(w => line("wage", w.month, mon(w.month) + "赚了", "", w.amt)), ...c.by.map(x => line("card", x.card + x.page, x.card, ` <small>${md(x.closes)} 出账${x.page === S.month ? "" : "，算 " + mon(x.page)}</small>`, x.amt))];
  return `<ul class="sums">${li.join("")}</ul>${c.upTo ? `<p class="as${C.between(c.upTo, today()) > 7 ? " old" : ""}">更新到 ${md(c.upTo)}</p>` : ""}`;
}
function home() {
  const c = S?.cur, quiet = { off: "离线", wait: Q.length + " 笔等同步" }[ST.s], pill = quiet || Store.steps?.() ? `<button type="button" class="pill" data-act="${quiet ? "sync" : "install"}">${quiet || "装成 app"}</button>` : "";
  if (!c) return `${pill}<div class="top"><p class="lab">还能刷</p>${figure("$—")}${ST.s === "bad" ? "" : '<p class="sub">正在读你的表格</p>'}${trouble()}</div>`;
  const over = c.left < 0;
  return `${pill}<div class="top"><p class="lab">${mon(c.month)}${over ? "超了" : "还能刷"}</p>${figure(usd(Math.abs(c.left)), over)}
<p class="sub">${over ? `到 ${md(c.end)} 先别刷了` : c.days > 1 ? `到 ${md(c.end)}，每天约 ${usd(c.perDay)}` : "今天是这一期最后一天"}</p>
${near()}${S.late ? `<p class="note">${mon(S.now.month)}的页还没建好，先看 ${mon(S.month)}的。</p>` : ""}${trouble()}</div><div>${sums()}</div>`;
}

/* ---------- what opens on a tap ---------- */
const DOWN = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="m6 9 6 6 6-6"/></svg>';
const out = (url, t) => (/^https:\/\//.test(url || "") ? `<a class="btn soft" href="${esc(url)}" target="_blank" rel="noopener">${t}</a>` : "");
const panels = {
  list() {
    let day = "";
    const one = S?.cur?.by.find(x => x.card + x.page === pick), all = (S?.recent || []).filter(r => (one ? r.card === one.card && r.page === one.page : r.page === S.month || r.tag)), li = all.map(r => {
      const small = r.waiting ? ERR[r.err] || "等同步" : r.page !== S.month && !one ? "算 " + mon(r.page) : "", d = r.date === day ? "" : md(day = r.date);
      const inner = `<time>${d}</time><span><b>${esc(C.bare(r.name || "") || "没写商户")}</b>${small ? `<small>${small}</small>` : ""}</span><span class="n">${exact(r.amt)}</span>`, c = `item log${r.who === "排除" ? " not" : ""}${r.waiting ? " wait" : ""}`;
      return `<li>${r.tag ? `<button type="button" class="${c}" data-act="row" data-id="${esc(r.tag)}">${inner}</button>` : `<div class="${c}">${inner}</div>`}</li>`;
    }).join("");
    return [one ? `${esc(one.card)} 刷了 ${usd(one.amt)}` : S?.cur ? `${mon(S.month)}刷了 ${usd(S.cur.spent)}` : "这个月的账", (one ? `<p class="hint">${md(one.from)} 到 ${md(one.to)} 刷的，${md(one.closes)} 出账${one.page === S.month ? "" : `，算 ${mon(one.page)}的额度`}。</p>` : "") + (li ? `<ul class="rows">${li}</ul>` : '<p class="none">还没有记账。</p>'), out(CFG.url, "打开表格") + (Store.settings?.() ? '<button type="button" class="btn soft" data-act="device">这台设备</button>' : "")];
  },
  wage() {
    const w = S?.cur?.wages.find(x => x.month === pick), li = (w?.jobs || []).filter(x => x.amt).map(x => `<li class="item job"><span><b>${esc(x.name)}</b><small>${x.paid ? "已到账" : (x.tax ? x.tax + "，" : "") + "还没到账"}</small></span><span class="n">${exact(x.amt)}</span></li>`).join("");
    return [w ? `${mon(w.month)}赚了 ${usd(w.amt)}` : "工资", li ? `<p class="hint">只算已经上过的班。</p><ul class="rows">${li}</ul>` : '<p class="none">只算已经上过的班，这个月还没有。</p>', out(CFG.url, "打开表格")];
  },
  plan() {
    const P = S?.plan, t = today(), runs = [];
    if (!P) return ["每月计划", '<p class="none">还没读到计划。</p>', ""];
    for (const o of P.months.filter(o => o.m >= S.now.month)) { const r = runs.at(-1); if (r?.spend === o.spend) r.to = o.m; else runs.push({ from: o.m, to: o.m, spend: o.spend }); }
    const todo = P.moves.filter(m => m.on >= t), open = move ?? todo[0]?.on, name = x => esc(x.acct || x.goal) + (x.acct ? "" : "，账户没定");
    const li = todo.map(m => {
      const on = open === m.on;
      return `<li><button type="button" class="item" data-act="move" data-on="${m.on}" aria-expanded="${on}"><time>${md(m.on)}</time><span class="n">${usd(m.items.reduce((a, x) => a + x.amt, 0))}</span>${DOWN}</button>${on ? `<dl>${m.items.map(x => `<div><dt>${name(x)}</dt><dd class="n">${usd(x.amt)}</dd></div>`).join("")}</dl>` : ""}</li>`;
    }).join("");
    return ["每月计划", (runs.length ? `<h3>每月能花</h3><ul class="rows">${runs.map(r => `<li class="item"><b>${r.from === r.to ? mon(r.from) : `${Number(r.from.slice(5))} 到 ${mon(r.to)}`}</b><span class="n">${usd(r.spend)}</span></li>`).join("")}</ul>` : "")
      + (li ? `<h3>每月 5 号左右存</h3><ul class="rows">${li}</ul>` : ""), (CFG.links || []).map(l => out(l.url, "改计划")).join("")];
  },
  device: () => ["这台设备", Store.settings?.() || "", ""],
  install: () => ["装成 app", Store.steps?.() || "", ""],
};
function show(which) { panel = which; move = null; drawn.info = null; fill(); if (!$("info").open) $("info").showModal(); }
function fill() {
  const [title, body, foot] = panels[panel]();
  put("info", `<div class="dtop"><h2 id="infoT" tabindex="-1" autofocus>${title}</h2><button type="button" class="x" data-act="close" aria-label="关掉"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path class="s" d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="scr">${body}</div>${foot ? `<div class="foot">${foot}</div>` : ""}`);
}

/* ---------- drawing ---------- */
function put(id, html) {
  if (drawn[id] === html) return;
  const box = $(id), a = document.activeElement, k = box.contains(a) && a.dataset ? { ...a.dataset } : null, y = box.querySelector(".scr")?.scrollTop || 0;
  drawn[id] = html; box.innerHTML = html;
  if (y) box.querySelector(".scr").scrollTop = y;
  if (k?.act) [...box.querySelectorAll(`[data-act="${k.act}"]`)].find(e => ["id", "on"].every(x => e.dataset[x] === k[x]))?.focus({ preventScroll: true });
}
function draw() {
  timer = 0;
  const setup = ST.s === "setup";
  $("app").hidden = setup; $("empty").hidden = !setup;
  if (setup) { for (const d of document.querySelectorAll("dialog[open]")) d.close(); put("empty", Store.setup?.(ST) || ""); return; }
  S = G ? C.build(G, CFG, Q, today()) : null;
  put("now", home());
  $("app").dataset.sync = ST.s;
  if (panel && $("info").open) fill();
  if (form) how();
  const strip = document.querySelector("meta[name=theme-color]");
  if (strip) strip.content = getComputedStyle(document.body).backgroundColor;
}
const soon = () => { if (!timer) timer = setTimeout(draw, 0); };
let gone = 0;
function toast(text, undo) {
  const p = document.createElement("p"), s = document.createElement("span");
  s.textContent = text; p.append(s);
  if (undo) { const b = document.createElement("button"); b.type = "button"; b.textContent = "撤销"; b.onclick = () => { $("toast").replaceChildren(); undo(); }; p.append(b); }
  $("toast").replaceChildren(p); clearTimeout(gone); gone = setTimeout(() => $("toast").replaceChildren(), undo ? 9000 : 3500);
}

/* ---------- log a purchase ---------- */
const lastCard = () => keep.get("used") || S?.recent.find(r => S.cards.includes(r.card))?.card || S?.cards[0] || "";
const memoOf = r => (r.waiting ? r.memo : (r.note || "").replace(/[；;]?\s*手机记 \d+\/\d+ \d+:\d+ #[a-z0-9]{5}/, "").trim()) || "";
function openForm(old) {
  if (!S) { toast("等表格读好再记"); return; }
  const t = today();
  form = old?.tag ? { old, amt: String(old.amt), name: old.name === "没写商户" ? "" : old.name, cat: old.cat, card: old.card, date: old.date, who: old.who, fix: old.fix || "浮动", memo: memoOf(old), picked: true }
    : old || { amt: "", name: "", cat: "", card: lastCard(), date: t, now: true, who: "我", fix: "浮动", memo: "" };
  $("addT").textContent = form.old ? "改这一笔" : "记一笔"; $("f-go").textContent = form.old ? "改好了" : "记下来";
  $("f-del").hidden = !form.old; $("f-del").textContent = "删掉"; delete $("f-del").dataset.sure;
  $("f-amt").value = form.amt; $("f-name").value = form.name; $("f-memo").value = form.memo; $("f-date").value = form.date; $("f-date").max = t; $("f-date").hidden = C.between(form.date, t) <= 2;
  // places seen before, newest first, each with the category it had
  const seen = new Map();
  for (const r of S.recent) { const n = C.bare(r.name || ""); if (n && !r.waiting && !/^(对账|截至|没写|刷卡)/.test(n) && n.length < 26 && !seen.has(n)) seen.set(n, r); }
  $("f-seen").innerHTML = [...seen.keys()].slice(0, 8).map(n => `<button type="button" data-f="seen" data-v="${esc(n)}">${esc(n)}</button>`).join("");
  form.seen = seen; more(false); chips();
  if (!$("add").open) $("add").showModal();
  $("f-amt").focus({ preventScroll: true });
}
function more(on) { $("f-more").hidden = !on; $("f-how").setAttribute("aria-expanded", on); $("add").classList.toggle("more", on); }
function chips() {
  const set = (id, f, list) => { $(id).innerHTML = list.map(([v, t]) => `<button type="button" data-f="${f}" data-v="${esc(v)}" aria-pressed="${form[f] === v}">${esc(t)}</button>`).join(""); };
  const t = today(), days = [[t, "今天"], [C.addDays(t, -1), "昨天"], [C.addDays(t, -2), "前天"]], other = !days.some(d => d[0] === form.date);
  set("f-cat", "cat", (S.cats.length ? S.cats : ["其他"]).map(c => [c, c]));
  set("f-card", "card", [...S.cards.map(c => [c, c]), ...S.off.map(c => [c, "现金、转账"])]);
  set("f-day", "date", [...days, other ? [form.date, md(form.date)] : ["pick", "别的日子"]]);
  set("f-who", "who", whose());
  how();
}
// what will be written along with the amount, in a few words
function how() {
  if (!form || !S) return;
  const n = C.between(form.date, today()), page = C.pageFor(form.date, form.card, CFG.rules);
  const t = [S.off.includes(form.card) ? "现金、转账" : form.card || "没选卡", ["今天", "昨天", "前天"][n] || md(form.date), form.cat, form.who === "我" ? "" : whose().find(w => w[0] === form.who)?.[1] || form.who, page === S.month ? "" : "算 " + mon(page)].filter(Boolean).join("，");
  $("f-how").innerHTML = `<span>${esc(t)}</span><i>改</i>`;
  $("f-go").disabled = !(C.money(form.amt) > 0);
}
function typed(v) {
  v = v.replace(/[^\d.]/g, "").replace(/^0+(?=\d)/, "").replace(/(\..*)\./g, "$1");
  const [a, b] = v.split("."); v = a.slice(0, 5) + (b === undefined ? "" : "." + b.slice(0, 2));
  form.amt = v; $("f-amt").value = v; how();
}
function press(k) { const v = form.amt; typed(k === "del" ? v.slice(0, -1) : k === "." && !v ? "0." : v + k); }
$("f-keys").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"].map(k => `<button type="button" tabindex="-1" data-k="${k}">${k === "del" ? '<svg width="28" height="28" viewBox="0 0 24 24"><path class="s" d="M9 5.5h11v13H9L3.5 12 9 5.5ZM12 9.5l5 5M17 9.5l-5 5"/></svg>' : k}</button>`).join("");
$("f-amt").addEventListener("input", e => typed(e.target.value));
$("f-amt").addEventListener("focus", () => more(false));
$("f-name").addEventListener("input", e => { form.name = e.target.value; const r = form.seen.get(form.name.trim()); if (r && !form.picked) { form.cat = r.cat; chips(); } });
$("f-memo").addEventListener("input", e => { form.memo = e.target.value; });
$("f-date").addEventListener("change", e => { if (C.isDay(e.target.value)) { form.date = e.target.value > today() ? today() : e.target.value; form.now = false; chips(); } });
function save() {
  const amt = C.money(form.amt);
  if (!(amt > 0)) return;
  if (form.now) form.date = today();
  const f = form, e = { tag: f.old?.tag || C.newTag(), date: f.date, card: f.card, name: f.name.trim().slice(0, 80) || "没写商户", amt: C.cents(amt), who: f.who, cat: f.cat || "其他", fix: f.fix, memo: f.memo.trim().slice(0, 200), at: Date.now(), page: C.pageFor(f.date, f.card, CFG.rules) };
  if (f.old) e.mark = f.old.mark || C.markIn(f.old.note || C.noteOf(f.old));
  keep.set("used", e.card); form = null; $("add").close();
  f.old ? Store.edit(f.old, e) : Store.add(e);
  draw();
  toast(f.old ? "改好了" : S?.cur && e.page === S.month ? (S.cur.left < 0 ? `记好了，超了 ${usd(-S.cur.left)}` : `记好了，还能刷 ${usd(S.cur.left)}`) : `记好了，算 ${mon(e.page)}`, f.old ? null : () => { Store.undo(e); toast("撤销了"); });
}

/* ---------- taps and keys ---------- */
const acts = {
  add: () => openForm(), close: b => b.closest("dialog").close(), save, how: () => more($("f-more").hidden), sync: () => Store.refresh(true), fix: () => Store.fix(ST.why),
  list: () => { pick = ""; show("list"); }, card: b => { pick = b.dataset.id; show("list"); }, wage: b => { pick = b.dataset.id; show("wage"); }, plan: () => show("plan"), device: () => show("device"), install: () => show("install"),
  move: b => { move = b.getAttribute("aria-expanded") === "true" ? "" : b.dataset.on; fill(); },
  row: b => { const r = S.recent.find(x => x.tag === b.dataset.id); if (r) { $("info").close(); openForm(r); } },
  del: b => { if (b.dataset.sure) { const r = form.old; $("add").close(); Store.undo(r); draw(); toast("删掉了"); } else { b.dataset.sure = 1; b.textContent = "真的删掉"; } },
  store: b => Store.do?.(b.dataset.do, b),
};
document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-act]");
  if (!b) { if (e.target.matches?.("dialog")) e.target.close(); return; }
  if (b.dataset.k) press(b.dataset.k);
  else if (b.dataset.f) {
    const { f, v } = b.dataset;
    if (f === "seen") { const r = form.seen.get(v); form.name = v; $("f-name").value = v; if (r) { form.cat = r.cat; if ([...S.cards, ...S.off].includes(r.card)) form.card = r.card; } chips(); }
    else if (v === "pick") { $("f-date").hidden = false; $("f-date").focus(); try { $("f-date").showPicker(); } catch { /* the field itself still works */ } }
    else { form[f] = f === "cat" && form.cat === v ? "" : v; if (f === "cat") form.picked = true; if (f === "date") { $("f-date").value = v; form.now = v === today(); } const x = $("f-" + { cat: "cat", card: "card", date: "day", who: "who" }[f]), s = x.scrollLeft; chips(); x.scrollLeft = s; [...x.children].find(c => c.dataset.v === v)?.focus({ preventScroll: true }); }
  }
  else if (b.dataset.act) acts[b.dataset.act]?.(b);
});
document.addEventListener("submit", e => { e.preventDefault(); Store.submit?.(e.target); });
document.addEventListener("keydown", e => {
  if ($("add").open) { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); if (wide() || e.target.id === "f-amt") save(); else e.target.blur(); } return; }
  if ((e.key === "n" || e.key === "N") && !e.metaKey && !e.ctrlKey && !e.altKey && !document.querySelector("dialog[open]") && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); openForm(); }
});
$("add").addEventListener("close", () => { form = null; });
$("info").addEventListener("close", () => { panel = ""; });

/* ---------- start ---------- */
document.addEventListener("visibilitychange", () => { if (!document.hidden) { soon(); Store.refresh(); } });
setInterval(() => { if (!document.hidden) { if (today() !== lastDay) { lastDay = today(); Store.refresh(); } soon(); } }, 6e4);
function start(st) {
  $("app").hidden = false; draw();
  Store.start({
    config: c => { CFG = c || {}; soon(); },
    grids: g => { G = g; soon(); if (st?.form) { const f = st.form; st = null; setTimeout(() => { if (S) openForm(f); }, 50); } else if (location.hash === "#add") { history.replaceState(null, "", location.pathname + location.search); setTimeout(() => S && openForm(), 50); } },
    queue: q => { Q = q; soon(); },
    state: s => { ST = s; soon(); },
    open: show,
  });
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ form: form && !form.old ? { ...form, seen: undefined } : null }));
hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
}
