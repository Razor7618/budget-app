/* Turns the spreadsheet's cells into what the screens need, and an entry into the row to write.
   Input is always the text the spreadsheet shows ("$1,234.50", "2030-01-31"), so both stores can feed it.
   Things are found by their label, never by row number, so rows may move. No names, accounts or amounts in here. */
(root => {
"use strict";

/* ---------- numbers and dates ---------- */
const pad = n => String(n).padStart(2, "0");
// "$1,234.50" 1234.5 · "-$12.30" -12.3 · "-" or "$ -" 0 · "" null
function money(v) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/[,\s]/g, "");
  if (!s) return null;
  if (/^\$?[-−–—]$/.test(s)) return 0;
  const m = s.match(/^([-−(]?)\$?([-−]?)(\d*\.?\d+)/);
  return m ? Number(m[3]) * (m[1] || m[2] ? -1 : 1) : null;
}
const cents = n => Math.round(n * 100) / 100;
const cut = k => k.split("-").map(Number);
const dayKey = (d = new Date()) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const isMonth = s => /^\d{4}-\d{2}$/.test(s || "");
const serial = k => { const [y, m, d] = cut(k); return Math.round(Date.UTC(y, m - 1, d) / 864e5) + 25569; }; // the spreadsheet's own day number
const between = (a, b) => serial(b) - serial(a);
const addDays = (k, n) => { const [y, m, d] = cut(k); return dayKey(new Date(y, m - 1, d + n)); };
const addMonths = (k, n) => { const [y, m] = cut(k); const t = y * 12 + m - 1 + n; return Math.floor(t / 12) + "-" + pad(t % 12 + 1); };

/* ---------- which month's page ---------- */
// rules.last: the last day of a month's budget (24), on which the cards' statements close too.
// rules.cards: {name: day}, cards whose statement closes on another day.
// What is bought on the closing day itself is posted a day later, so it goes on the next statement. A statement fills the page whose
// own last day is nearest: one that closes on the 5th the page of the month before, one of the 18th or the 25th the page of that month.
const RULES = { last: 24, cards: {} };
const flat = s => String(s || "").toLowerCase().replace(/\s+/g, "");
// a card's own closing day, or null; "Blue" is enough for "Bank Blue"
function ownDay(card, rules) {
  const c = flat(card), all = Object.entries(rules?.cards || {}), find = is => all.find(([k]) => is(flat(k)));
  const hit = c && (find(k => k === c) || find(k => c.includes(k)) || find(k => k.includes(c)));
  return hit && hit[1] !== (rules.last ?? RULES.last) ? hit[1] : null;
}
const onDay = (month, d) => { const [y, m] = cut(month); return month + "-" + pad(Math.min(d, new Date(y, m, 0).getDate())); };
const nearest = (d, last) => (d < last - 15 ? -1 : d > last + 15 ? 1 : 0); // from the month a statement closes in to the page it fills
function pageFor(date, card, rules) {
  const last = rules?.last ?? RULES.last, d = ownDay(card, rules) ?? last, month = date.slice(0, 7);
  return addMonths(month, (date >= onDay(month, d) ? 1 : 0) + nearest(d, last));
}
// the statement of this card that fills this page: its first and last day, and the day it closes
function statement(page, card, rules) {
  const last = rules?.last ?? RULES.last, d = ownDay(card, rules) ?? last, month = addMonths(page, -nearest(d, last)), closes = onDay(month, d);
  return { from: onDay(addMonths(month, -1), d), to: addDays(closes, -1), closes };
}
// wages go by the calendar, not by the budget's period: the months to show are this one and, while its pay may still be on the way, the last
const payMonths = today => { const m = today.slice(0, 7); return Number(today.slice(8)) <= 10 ? [addMonths(m, -1), m] : [m]; };
// the pages to read: this period, the one before, the months of the wages, and every page that a purchase made today would go to
function pagesFor(today, rules) {
  const now = periodOf(today, rules).month;
  return [...new Set([now, addMonths(now, -1), ...payMonths(today), ...["", ...Object.keys(rules?.cards || {})].map(c => pageFor(today, c, rules))])];
}
// the period today is in, and its first and last day
function periodOf(date, rules) {
  const last = rules?.last ?? RULES.last, month = Number(date.slice(8)) > last ? addMonths(date.slice(0, 7), 1) : date.slice(0, 7);
  return { month, ...spanOf(month, rules) };
}
function spanOf(month, rules) {
  const last = rules?.last ?? RULES.last;
  return { start: addMonths(month, -1) + "-" + pad(last + 1), end: month + "-" + pad(last) };
}

/* ---------- reading cells ---------- */
const at = (g, r, c) => String(g[r]?.[c] ?? "").trim();
const row = (g, test, from = 0) => { for (let r = from; r < g.length; r++) if (test(at(g, r, 0), r)) return r; return -1; };
const starts = t => s => s.startsWith(t);
const col = (g, r, test, from = 0) => { const n = g[r]?.length || 0; for (let c = from; c < n; c++) if (test(at(g, r, c))) return c; return -1; };
const bare = s => s.replace(/[（(][^（()）]*[)）]/g, "").trim(); // the name without what stands in brackets

const COLS = { id: "ID", date: "日期", card: "卡", name: "商户", amt: "金额", who: "归属", mine: "我的金额", cat: "类别", fix: "固定", note: "备注" };
const ORDER = Object.keys(COLS);
const MAX = 400; // the page's own sums stop 400 rows under the table's heading
// the rows of one block of a month's page, from its heading down to its total
function part(g, title) {
  const h = row(g, starts(title)), o = [];
  if (h < 0) return o;
  const c = col(g, h, starts("金额"), 1), n = col(g, h, starts("备注"), 1);
  for (let r = h + 1; r < g.length; r++) {
    const name = at(g, r, 0);
    if (!name || name === "合计") break;
    o.push({ name, amt: (c < 0 ? null : money(at(g, r, c))) ?? 0, note: n < 0 ? "" : at(g, r, n) });
  }
  return o;
}

// One month's page: the limit, what is spent, and every purchase
function readMonth(g, month) {
  if (!Array.isArray(g) || !g.length) return null;
  const box = row(g, starts("可刷卡额度"));
  const vc = box < 0 ? 4 : Math.max(1, col(g, box, s => s.startsWith("金额"), 1));
  const val = label => { const r = row(g, starts(label), Math.max(0, box + 1)); return r < 0 ? null : at(g, r, vc); };
  const out = {
    month, cap: money(val("刷卡上限")), spent: money(val("本期已刷")), left: money(val("还能刷")),
    start: val("账单期开始"), end: val("账单期结束"), upTo: val("数字更新到"), pay: part(g, "本期收入"), cards: [], on: {}, off: [], cats: [], rows: [], next: null, table: false,
  };
  for (const k of ["start", "end", "upTo"]) if (!isDay(out[k])) out[k] = null;
  // cards that use up the limit, with what is on each, and the ways of paying that do not
  for (const x of part(g, "本期账单")) { const s = bare(x.name); if (/^线下/.test(s)) out.off.push(s); else { out.cards.push(s); out.on[s] = x.amt; } }
  const inc = row(g, s => s === "总收入");
  out.income = inc < 0 ? null : money(at(g, inc, vc));
  // the table of purchases
  const head = row(g, s => s === COLS.id);
  if (head < 0) return out;
  const c = {};
  for (const [k, t] of Object.entries(COLS)) c[k] = col(g, head, s => k === "amt" || k === "card" ? s === t : s.startsWith(t));
  out.table = ORDER.every((k, i) => c[k] === i);
  const top = out.table ? c.note + 1 : Math.max(...Object.values(c)) + 1;
  const list = col(g, head, s => s === COLS.cat, top);
  if (list > 0) for (let r = head + 1; r < g.length; r++) {
    const s = at(g, r, list);
    if (!s || s === "合计") break;
    out.cats.push(s);
  }
  let big = 0, blank = -1;
  for (let r = head + 1; r <= head + MAX; r++) {
    const v = {};
    for (const k of ORDER) v[k] = c[k] < 0 ? "" : at(g, r, c[k]);
    if (!ORDER.some(k => k !== "mine" && v[k])) { if (blank < 0) blank = r; if (r >= g.length) break; continue; }
    const n = v.id.match(/-(\d+)$/);
    if (n) big = Math.max(big, Number(n[1]));
    out.rows.push({ row: r + 1, page: month, id: v.id, date: isDay(v.date) ? v.date : null, card: v.card, name: v.name, amt: money(v.amt) ?? 0,
      who: v.who, mine: money(v.mine) ?? 0, cat: v.cat, fix: v.fix, note: v.note, tag: tagIn(v.note) });
  }
  if (out.table && blank >= 0) out.next = { row: blank + 1, id: month.slice(2).replace("-", "") + "-" + String(big + 1).padStart(3, "0") };
  out.full = out.table && blank < 0;
  return out;
}

// The year's plan
function readPlan(g, into) {
  if (!Array.isArray(g)) return null;
  const head = row(g, s => s === "每月预算");
  if (head < 0) return null;
  const mc = [];
  for (let c = 1; c < g[head].length; c++) if (isMonth(at(g, head, c))) mc.push([c, at(g, head, c)]);
  if (!mc.length) return null;
  const find = (t, from = head) => row(g, typeof t === "string" ? starts(t) : t, from + 1);
  const line = r => mc.map(([c]) => (r < 0 ? 0 : money(at(g, r, c)) ?? 0));
  const dollars = r => r >= 0 && mc.some(([c]) => /\$/.test(at(g, r, c)));
  const part = (a, b) => { const o = []; for (let r = a + 1; r < b; r++) if (at(g, r, 0) && dollars(r)) o.push({ name: at(g, r, 0), v: line(r) }); return o; };
  const R = { inc: find("收入合计"), fixed: find("固定支出合计"), owe: find("分期合计"), save: find("存款合计"), spend: find("日常刷卡上限"),
    once: find("年度和一次性支出"), can: find("每月能存的钱"), rest: find("剩下的钱") };
  if (R.inc < 0 || R.spend < 0) return null;
  const incs = part(head, R.inc), fixed = part(R.inc, R.fixed), owe = part(R.fixed, R.owe), uses = part(R.save, R.spend);
  const acctCol = col(g, head, s => /账户/.test(s), 1);
  const split = [];
  for (let r = R.can + 1; R.can >= 0 && r < g.length; r++) {
    const m = at(g, r, 0).match(/^([①-⑨])\s*(.+)$/);
    if (!m) break;
    split.push({ n: m[1].charCodeAt(0), name: m[2], v: line(r), acct: acctCol > 0 ? at(g, r, acctCol) : "" });
  }
  split.sort((a, b) => a.n - b.n);

  // one-off costs, goals and dated payments stand in small tables further down
  const table = (test, cols) => {
    const h = row(g, (s, r) => test(s, r)), o = [];
    if (h < 0) return o;
    const c = Object.fromEntries(Object.entries(cols).map(([k, t]) => [k, t ? col(g, h, s => s.startsWith(t), 1) : 0]));
    for (let r = h + 1; r < g.length && at(g, r, 0); r++) {
      if ((g[r] || []).filter(x => String(x ?? "").trim()).length < 2) break; // a sentence under the table
      o.push(Object.fromEntries(Object.entries(c).map(([k, i]) => [k, i < 0 ? "" : at(g, r, i)])));
    }
    return o;
  };
  const once = table((s, r) => s.startsWith("年度和一次性支出") && at(g, r, 1) === "月份", { name: "", month: "月份", amt: "金额", note: "说明" })
    .map(x => ({ ...x, amt: money(x.amt) ?? 0 }));
  const goals = table((s, r) => /目标/.test(s) && at(g, r, 1) === "目标", { name: "", target: "目标", have: "现在有", need: "还差", when: "哪月存够", note: "说明", acct: "存进" })
    .map(x => ({ ...x, target: money(x.target) ?? 0, have: money(x.have) ?? 0, need: money(x.need) ?? 0 }));
  const dated = table((s, r) => /现金流/.test(s) && at(g, r, 1) === "日期", { name: "", date: "日期", out: "要付" });

  // "剩下的钱（先买…）": what is left over fills that goal first
  const then = R.rest < 0 ? null : (at(g, R.rest, 0).match(/先[买存](.+?)[)）]/) || [])[1], last = then && goals.find(x => x.name.includes(then));
  // a row named after its account rather than its goal feeds the one goal that no other row names
  const loose = goals.filter(x => x !== last && !split.some(s => s.name === x.name)), spare = loose.length === 1 ? loose[0].name : null;
  const where = s => ({ name: s.name, acct: s.acct || into?.[s.name]?.acct || s.name, goal: into?.[s.name]?.goal || (goals.some(x => x.name === s.name) ? s.name : spare || s.name) });
  for (const x of goals) if (!x.acct) x.acct = [...new Set(split.map(where).filter(w => w.goal === x.name).map(w => w.acct))].join("、");

  const months = mc.map(([, m], i) => {
    const pick = a => a.map(x => ({ name: x.name, amt: Math.round(x.v[i]) })).filter(x => x.amt);
    const o = { m, inc: pick(incs), fixed: pick(fixed), owe: pick(owe), once: once.filter(x => x.month === m && x.amt).map(x => ({ name: x.name, amt: Math.round(x.amt), note: x.note })),
      save: split.map(s => ({ ...where(s), amt: Math.round(s.v[i]) })).filter(x => x.amt > 0), uses: pick(uses),
      spend: Math.round(line(R.spend)[i]), rest: Math.max(0, Math.round(line(R.rest)[i])) };
    const sum = a => a.reduce((t, x) => t + x.amt, 0);
    // whole dollars that still add up: what is saved, or left over, takes the odd dollar
    const fix = (list, shown) => { if (list.length && Math.abs(sum(list) - shown) <= 2 && sum(list) !== shown) list.reduce((a, b) => (b.amt > a.amt ? b : a)).amt += shown - sum(list); };
    fix(o.once, Math.round(line(R.once)[i])); fix(o.owe, Math.round(line(R.owe)[i])); fix(o.fixed, Math.round(line(R.fixed)[i]));
    const free = sum(o.inc) - o.spend - sum(o.fixed) - sum(o.owe) - sum(o.once), odd = free - sum(o.save) - o.rest;
    if (Math.abs(odd) <= 3) { if (o.save.length) o.save.reduce((a, b) => (b.amt > a.amt ? b : a)).amt += odd; else o.rest = Math.max(0, o.rest + odd); }
    o.incT = sum(o.inc); o.payT = sum(o.fixed) + sum(o.owe) + sum(o.once); o.saveT = sum(o.save);
    o.short = Math.max(0, -Math.round(line(R.can)[i]));
    return o;
  });

  // what is left over fills the goal its row names
  if (last) { let need = last.need; for (const o of months) { const amt = Math.min(o.rest, need); if (amt <= 0) continue; o.save.push({ name: last.name, goal: last.name, acct: last.acct || "", amt }); o.rest -= amt; o.saveT += amt; need -= amt; } }

  // what is put aside is moved about the 5th of the next month, once the pay is in
  const moves = months.filter(o => o.saveT > 0).map(o => ({ on: addMonths(o.m, 1) + "-05", from: o.m, items: o.save.map(x => ({ ...x })) }));
  const known = new Set(split.map(s => s.name));
  const first = months[0].m;
  for (const d of dated) {
    const amt = money(d.out), t = d.date.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!known.has(d.name) || !amt || !t) continue;
    const mon = Number(t[1]), on = (mon === 12 ? Number(first.slice(0, 4)) - 1 : first.slice(0, 4)) + "-" + pad(mon) + "-" + pad(t[2]);
    if (moves.some(m => m.on.slice(0, 7) === on.slice(0, 7))) continue;
    moves.push({ on, from: addMonths(on.slice(0, 7), -1), items: [{ ...where({ name: d.name, acct: split.find(s => s.name === d.name).acct }), amt: Math.round(amt) }] });
  }
  moves.sort((a, b) => a.on.localeCompare(b.on));
  return { months, goals: goals.filter(x => x.target > 0), moves, once: once.filter(x => x.amt) };
}

// What has to be paid: balances, instalments and their dates
function readDebts(g) {
  if (!Array.isArray(g) || !g.length) return [];
  const h = row(g, s => s === "名称");
  if (h < 0) return [];
  const c = { name: 0, bal: "余额", pay: "下次还", due: "到期日", auto: "自动还", left: "剩几期", note: "说明" };
  for (const k in c) if (c[k]) c[k] = col(g, h, s => s.startsWith(c[k]), 1);
  const o = [];
  for (let r = h + 1; r < g.length; r++) {
    const v = k => (c[k] < 0 ? "" : at(g, r, c[k]));
    if (!v("name")) continue;
    const pay = money(v("pay")) ?? 0, bal = money(v("bal")) ?? 0, due = v("due"), early = due.match(/^(\d{4}-\d{2})\s*初/);
    if (pay <= 0 || bal <= 0) continue;
    o.push({ name: bare(v("name")), full: v("name"), bal, pay, due: isDay(due) ? due : early ? early[1] + "-03" : null,
      when: isDay(due) ? "" : early ? Number(early[1].slice(5)) + " 月初" : due, auto: v("auto") === "是", left: v("left"), note: v("note"),
      unsure: /待确认|待截图|待核对/.test(v("note")) });
  }
  return o.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
}

// The settings tab: a label, its value, and a word of explanation
function readSettings(g) {
  if (!Array.isArray(g) || !g.length) return {};
  const v = t => { const r = row(g, starts(t)); return r < 0 ? "" : at(g, r, 1); }, list = t => v(t).split(/[、,，;；\n]+/).map(x => x.trim()).filter(Boolean);
  const last = Number(v("每期最后一天")), cards = {};
  for (const x of list("自己出账的卡")) { const m = x.match(/^(.+?)\s*(\d{1,2})\s*[号日]?$/); if (m && m[2] > 0 && m[2] < 32) cards[m[1]] = Number(m[2]); }
  const url = v("改计划的网页");
  return { rules: { last: last > 0 && last < 29 ? last : RULES.last, cards }, who: list("还能算给谁"), wage: list("算工资的收入"), links: /^https:\/\//.test(url) ? [{ name: "每月能花多少", url }] : [] };
}

/* ---------- writing one purchase ---------- */
// The note carries a short tag, so a purchase is never written twice and can be found again.
const tagIn = s => (String(s || "").match(/#([a-z0-9]{5})(?![a-z0-9])/) || [])[1] || null;
const newTag = () => { let s; do s = Math.random().toString(36).slice(2, 7); while (s.length < 5 || !/[a-z]/.test(s)); return s; };
const markIn = s => (String(s || "").match(/手机记 \d+\/\d+ \d+:\d+/) || [])[0]; // when it was first logged, kept when the purchase is changed
function noteOf(e) {
  const d = new Date(e.at || Date.now());
  return [e.memo, `${e.mark || `手机记 ${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`} #${e.tag}`].filter(Boolean).join("；");
}
// null leaves the cell alone: "my share" is the page's own formula. The apostrophe keeps typed text as text ("=1+1", "12/25"); the spreadsheet drops it.
const cellsOf = (e, id) => [id, serial(e.date), e.card, "'" + e.name, e.amt, e.who, null, e.cat, e.fix, "'" + noteOf(e)];
const EMPTY = ["", "", "", "", "", "", null, "", "", ""];
// does this row of the spreadsheet already say what the purchase says?
const same = (r, e) => r.date === e.date && r.card === e.card && r.amt === e.amt && r.who === e.who && r.cat === e.cat && r.name === e.name && r.note === noteOf(e);
const WHOSE = ["我", "AA÷2", "AA÷3", "排除"];
const share = (amt, who) => (who === "我" ? amt : who === "AA÷2" ? cents(amt / 2) : who === "AA÷3" ? cents(amt / 3) : 0);

/* ---------- everything together ---------- */
// grids: {pages: {"2027-01": cells}, plan, debts}; waiting: purchases not in the spreadsheet yet
function build(grids, cfg = {}, waiting = [], today = dayKey()) {
  const pages = {};
  for (const [m, g] of Object.entries(grids.pages || {})) { const p = readMonth(g, m); if (p) pages[m] = p; }
  const now = periodOf(today, cfg.rules), have = Object.keys(pages).filter(m => pages[m].cap !== null).sort();
  const month = have.includes(now.month) ? now.month : have.filter(m => m < now.month).pop() || have[0] || null;
  const cur = month ? pages[month] : null;
  const plan = readPlan(grids.plan, cfg.into), debts = readDebts(grids.debts);
  // op "add": a new purchase; "put": it replaces its row; "del": its row goes. Until the spreadsheet has them, the figures move here.
  const written = new Map(Object.values(pages).flatMap(p => p.rows.filter(r => r.tag).map(r => [r.tag, r])));
  const wait = waiting.filter(e => e.op !== "del" && (e.op === "put" || !written.has(e.tag))), off = new Set(waiting.filter(e => e.op === "put" || e.op === "del").map(e => e.tag).filter(t => written.has(t)));
  const gone = [...off].map(t => written.get(t));
  const out = { month, late: !!month && month !== now.month, now, pages, plan, debts, wait, cards: cur?.cards || [], off: cur?.off || [], cats: cur?.cats || [] };
  if (cur) {
    const { start, end } = spanOf(month, cfg.rules), s = cur.start || start, e = cur.end || end;
    const sum = (a, page, on) => a.filter(x => x.page === page && on.includes(x.card) && x.who !== "排除").reduce((t, x) => t + x.amt, 0);
    const extra = (page, on) => sum(wait, page, on) - sum(gone, page, on);
    const spent = cents((cur.spent ?? 0) + extra(month, cur.cards)), left = cents((cur.cap ?? 0) - spent);
    // every card that was used: what it has on this page, which adds up to what the limit has lost, and then what is on its statement
    // of today where that one fills another month's page. So a purchase always shows on its card at once.
    const used = (card, page) => ({ card, page, ...statement(page, card, cfg.rules), amt: cents((pages[page]?.on[card] ?? 0) + extra(page, [card])) });
    const by = [...cur.cards.map(c => used(c, month)), ...cur.cards.map(c => used(c, pageFor(today, c, cfg.rules))).filter(x => x.page !== month)].filter(x => x.amt);
    // the wages: only what is really earned. A row whose note says 还是估计 is the budget's guess, for work not done yet, and counts as
    // nothing; a note that starts with 实收 means it has been paid. Last month's wages stay until all of them are.
    const wages = payMonths(today).map(m => {
      const jobs = (pages[m]?.pay || []).filter(x => cfg.wage?.some(w => x.name.startsWith(w))).map(x => ({ name: x.name, amt: x.note.includes("还是估计") ? 0 : x.amt, paid: x.note.startsWith("实收"), tax: (x.note.match(/税[前后]/) || [""])[0] }));
      return { month: m, jobs, amt: cents(jobs.reduce((t, x) => t + x.amt, 0)) };
    }).filter(w => w.jobs.length && (w.month === today.slice(0, 7) || w.jobs.some(x => x.amt && !x.paid)));
    // days left as the page counts them: from the day after the figures were last brought up to date, but never before today
    const y = addDays(today, -1), base = cur.upTo && cur.upTo > y ? cur.upTo : y, days = Math.max(0, between(base < s ? addDays(s, -1) : base, e));
    out.cur = { month, start: s, end: e, cap: cur.cap ?? 0, spent, left, days, perDay: days && left > 0 ? left / days : 0, upTo: cur.upTo, by, wages,
      gone: Math.min(1, Math.max(0, between(s, today) + 1) / (between(s, e) + 1)), income: cur.income };
  }
  const all = Object.values(pages).flatMap(p => p.rows).filter(r => r.date && !off.has(r.tag));
  // whose a purchase can be: the usual four, and the names the spreadsheet already uses
  out.who = [...new Set([...(cfg.who || []), ...all.map(r => r.who)])].filter(w => w && !WHOSE.includes(w));
  out.recent = [...wait.map(e => ({ ...e, mine: share(e.amt, e.who), waiting: true })), ...all]
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.waiting ? 1 : 0) - (a.waiting ? 1 : 0) || (b.page + b.id).localeCompare(a.page + a.id));
  return out;
}

const Core = { money, cents, dayKey, isDay, isMonth, serial, between, addDays, addMonths, ownDay, pageFor, pagesFor, statement, periodOf, spanOf, readMonth, readPlan, readDebts,
  readSettings, tagIn, newTag, markIn, noteOf, cellsOf, EMPTY, same, share, build, bare };
if (typeof module !== "undefined" && module.exports) module.exports = Core; else root.Core = Core;
})(globalThis);
