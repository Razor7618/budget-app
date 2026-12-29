/**
 * 能花多少：手机和电脑上的 app 通过这一段读写这份表格。
 *
 * 它只碰装着它的这一份表格。来问的人要带对钥匙，不然什么都拿不到。
 * 它只往月份页的「消费明细」里写，而且只写空行，或者 app 自己记的、带 # 编号的那一行，别的格子一概不动。
 *
 * @OnlyCurrentDoc
 */
const PAGE = "https://razor7618.github.io/budget-app/"; // app 的网址，建好以后填在这里

/* ---------- 菜单 ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu("能花多少").addItem("连手机或电脑", "connect").addItem("换一把钥匙", "changeKey").addToUi();
}

function connect() {
  if (ScriptApp.requireAllScopes) ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL); // 授权页上有方框没勾的话，在这里再问一次
  const props = PropertiesService.getScriptProperties(), ss = SpreadsheetApp.getActive();
  if (!props.getProperty("key")) props.setProperty("key", newKey_());
  props.setProperty("book", ss.getId());
  settingsTab_(ss);
  const html = HtmlService.createHtmlOutput(dialog_(props.getProperty("key"), props.getProperty("address") || "", PAGE)).setWidth(460).setHeight(610);
  SpreadsheetApp.getUi().showModalDialog(html, "连手机或电脑");
}

function changeKey() {
  const ui = SpreadsheetApp.getUi();
  if (ui.alert("换一把钥匙？", "换了以后，现在连着的手机和电脑都读不到表格了，要重新连一次。手机丢了就该换。", ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  PropertiesService.getScriptProperties().setProperty("key", newKey_());
  connect();
}

// 对话框里试通了以后，把网址记下来，下次不用再贴
function saveAddress(id) {
  if (/^[\w-]{20,}$/.test(id)) PropertiesService.getScriptProperties().setProperty("address", id);
}

const newKey_ = () => Utilities.getUuid().replace(/-/g, "");

// 几条规矩放在表格里，两边都看得到，也随时能改
function settingsTab_(ss) {
  if (ss.getSheetByName("手机设置")) return;
  const here = ss.getActiveSheet(), s = ss.insertSheet("手机设置", ss.getSheets().length);
  s.getRange(1, 1, 5, 3).setValues([
    ["手机 app 的设置", "值", "说明"],
    ["每期最后一天", 24, "这一天刷的已经算下一期。"],
    ["自己出账的卡", "", "出账日和别的卡不一样的，写成「卡名 日子」，几张用顿号隔开。那一天以前刷的算上一期。"],
    ["还能算给谁", "", "记一笔时，除了我和平分，还能算给谁。几个人用顿号隔开。"],
    ["改计划的网页", "", "「每月计划」里「改计划」打开的网页，可以不写。"],
  ]);
  s.setColumnWidths(1, 2, 160).setColumnWidth(3, 520);
  ss.setActiveSheet(here); // 人还留在原来那一页
}

/* ---------- app 来问 ---------- */
function doGet() {
  return ContentService.createTextOutput("通了。现在把这一页的网址贴回表格的对话框里。");
}

// 来的是 {k: 钥匙, get: [[页名, 范围], …], do: [要写的行, …], have: 手里那份的记号}
function doPost(req) {
  let q, out;
  try { q = JSON.parse(req.postData.contents); } catch (e) { q = null; }
  const props = PropertiesService.getScriptProperties(), key = props.getProperty("key");
  const why = e => String((e && e.message) || e).slice(0, 300);
  if (!q || !key || q.k !== key) out = { err: "key" };
  else {
    let ss = null;
    try { ss = SpreadsheetApp.getActive() || SpreadsheetApp.openById(props.getProperty("book")); } catch (e) { out = { err: "book", why: why(e) }; }
    if (ss) try { out = answer_(q, ss); } catch (e) { out = { err: "script", why: why(e) }; }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function answer_(q, ss) {
  const done = [], writes = Array.isArray(q.do) ? q.do.slice(0, 40) : [];
  if (writes.length) { // 一次只让一台设备写
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(12000)) return { err: "busy" };
    try { writes.forEach(w => { done.push(write_(ss, w)); SpreadsheetApp.flush(); }); } finally { lock.releaseLock(); }
  }
  const cells = {};
  (Array.isArray(q.get) ? q.get.slice(0, 12) : []).forEach(g => {
    const name = String(g[0]), s = ss.getSheetByName(name);
    cells[name] = s ? read_(s, Number(g[1]) || 200, Number(g[2]) || 17) : null;
  });
  const mark = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(cells), Utilities.Charset.UTF_8));
  const out = { ok: 1, v: 1, done: done, mark: mark, url: ss.getUrl() };
  if (mark !== q.have) out.cells = cells;
  return out;
}

// 照着屏幕上显示的样子读，去掉右边和下面的空格子
function read_(s, rows, cols) {
  const h = Math.min(rows, s.getLastRow()), w = Math.min(cols, s.getLastColumn());
  if (h < 1 || w < 1) return [];
  const g = s.getRange(1, 1, h, w).getDisplayValues().map(r => { let n = r.length; while (n && !r[n - 1]) n--; return r.slice(0, n); });
  while (g.length && !g[g.length - 1].length) g.pop();
  return g;
}

// 写一行。空行才写，或者那一行本来就带着这个编号；同一个编号在一页里只会有一行
function write_(ss, w) {
  const cells = w && w.cells;
  if (!/^\d{4}-\d{2}$/.test(w.page) || !/^[a-z0-9]{5}$/.test(w.tag) || !Array.isArray(cells) || cells.length !== 10) return "refused";
  const erase = cells.every((v, i) => i === 6 || v === "");
  // 除了商户和备注（前面带撇号，永远当文字），都不许是公式
  if (!erase && !(cells[1] > 40000 && cells[1] < 80000 && cells[4] > 0 && cells[4] < 1e6 && cells.every((v, i) => i === 6 || typeof v === "number" || (typeof v === "string" && v.length < 400 && (i === 3 || i === 9 ? v[0] === "'" : !/^[=+\-@']/.test(v)))))) return "refused";
  const s = ss.getSheetByName(w.page);
  if (!s) return "page";
  const n = Math.max(s.getLastRow(), w.row), g = n >= 1 && n <= 1000 ? s.getRange(1, 1, n, 10).getDisplayValues() : null;
  if (!g) return "refused";
  const head = g.findIndex(r => r[0].trim() === "ID") + 1, has = g.findIndex((r, i) => i >= head && new RegExp("#" + w.tag + "(?![a-z0-9])").test(r[9])) + 1;
  if (!head || !(w.row > head)) return "layout";
  if (erase && !has) return "";
  if (has ? has !== w.row : g[w.row - 1].some((v, i) => i !== 6 && v.trim())) return "taken"; // 手里那份旧了，app 会照新的再来一次
  // 第七格「我的金额」是公式，跳过去
  s.getRange(w.row, 1, 1, 6).setValues([cells.slice(0, 6)]);
  s.getRange(w.row, 8, 1, 3).setValues([cells.slice(7)]);
  if (erase) return "";
  SpreadsheetApp.flush();
  const now = s.getRange(w.row, 1, 1, 10).getDisplayValues()[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now[1])) s.getRange(w.row, 2).setNumberFormat("yyyy-mm-dd");
  [3, 9].forEach(i => { const text = cells[i].slice(1); if (now[i] !== text) s.getRange(w.row, i + 1).setNumberFormat("@").setValue(text); });
  return "";
}

/* ---------- 对话框 ---------- */
function dialog_(key, address, page) {
  const js = v => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!DOCTYPE html><meta charset="utf-8"><style>
body{font:15px/1.55 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;color:#101418;margin:4px 6px}
ol{padding-left:1.4em;margin:0 0 14px}li{margin:7px 0}p{margin:0 0 12px}small{color:#5b6670;font-size:13px}b{font-weight:700}
input{box-sizing:border-box;width:100%;font:inherit;padding:10px 12px;border:1px solid #cfd6dc;border-radius:10px}
button,a.b{font:inherit;font-weight:700;border:0;border-radius:10px;padding:10px 16px;background:#eef1f3;color:#101418;cursor:pointer;text-decoration:none;display:inline-block}
button.go,a.go{background:#ffd84a}.row{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}#say{min-height:1.5em;color:#b3261e;font-weight:600}
#qr{text-align:center;margin:0 0 8px}#qr svg{width:264px;height:264px}[hidden]{display:none!important}</style>
<div id="one"><ol><li>去 Apps Script，点右上角<b>部署</b>（Deploy），选<b>新部署</b>。</li><li>点齿轮，类型选<b>网页应用</b>（Web app）。</li><li><b>执行身份</b>（Execute as）选<b>我</b>，<b>谁可以访问</b>（Who has access）选<b>任何人</b>（Anyone），不是「拥有 Google 账号的任何人」。没有钥匙的人问什么都拿不到。</li><li>点<b>部署</b>。要授权的话，方框全部勾上。然后把给你的网址复制过来，贴在这里。</li></ol>
<input id="url" placeholder="https://script.google.com/macros/s/…/exec" aria-label="网址"><div class="row"><button class="go" id="try">试一下</button></div></div>
<div id="two" hidden><div id="qr"></div><p id="scan">用 iPhone 的相机扫一下，照打开的那一页放到主屏幕。</p>
<div class="row"><a class="b go" id="here" target="_blank" rel="noopener">在这台电脑上打开</a><button id="copy">复制连接码</button><button id="other">换网址</button></div>
<small>这个码就是钥匙，别发给别人。手机丢了，在菜单里点「换一把钥匙」，旧的就没用了。</small></div>
<p id="say" role="status"></p>
<script>
const KEY = ${js(key)}, PAGE = ${js(page)}, $ = id => document.getElementById(id), say = t => { $("say").textContent = t; };
const qr = ${qr_.toString().replace(/^\s*\/\/.*$/gm, "")};
function show(id) {
  const code = "k=" + KEY + "&u=" + id, link = PAGE ? PAGE + "#" + code : "";
  $("one").hidden = true; $("two").hidden = false; say("");
  $("qr").innerHTML = link ? qr(link) : ""; $("here").hidden = !link; if (link) $("here").href = link; else $("scan").textContent = "把连接码复制下来，贴到 app 里。";
  $("copy").onclick = async () => { try { await navigator.clipboard.writeText(link || code); } catch (e) { const t = document.createElement("textarea"); t.value = link || code; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); } $("copy").textContent = "复制好了"; };
}
async function test(id) {
  say("正在试…");
  try {
    const r = await fetch("https://script.google.com/macros/s/" + id + "/exec", { method: "POST", body: JSON.stringify({ k: KEY, get: [] }), credentials: "omit" }), a = JSON.parse(await r.text());
    if (a.ok) { google.script.run.saveAddress(id); show(id); }
    else say(a.err === "key" ? "通了，但是钥匙对不上：这个网址不是这份表格的。" : a.err === "book" ? "通了，但是它打不开表格。把代码最上面 @OnlyCurrentDoc 那一行删掉，保存，再点「部署」里的「管理部署」，编辑，版本选「新版本」，部署。然后回来再试。" : "通了，但是脚本出错了：" + (a.why || a.err));
  } catch (e) { say("没通。看看「谁可以访问」是不是选了「任何人」，网址是不是 /exec 结尾。"); }
}
$("try").onclick = () => { const m = $("url").value.match(/\\/s\\/([\\w-]{20,})/); m ? test(m[1]) : say("这不像部署给的网址，应该是 script.google.com 开头、/exec 结尾。"); };
$("other").onclick = () => { $("one").hidden = false; $("two").hidden = true; };
if (${js(address)}) test(${js(address)});
</script>`;
}

// 二维码：文字进，一张 SVG 出（按 ISO/IEC 18004，字节模式，纠错 M）。在这里自己画，钥匙不用交给别的网站
function qr_(text) {
  const bytes = Array.from(unescape(encodeURIComponent(text)), c => c.charCodeAt(0));
  const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24], BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10];
  const raw = v => { let n = (16 * v + 128) * v + 64; if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; if (v > 6) n -= 36; } return n >> 3; };
  let v = 1; while (v < 16 && raw(v) - EC[v] * BLOCKS[v] < bytes.length + (v < 10 ? 2 : 3)) v++;
  if (v > 15) throw new Error("too long");
  // 数据
  const bits = [], push = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); }, room = raw(v) - EC[v] * BLOCKS[v];
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => push(b, 8)); push(0, Math.min(4, room * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let p = 0xec; data.length < room; p ^= 0xec ^ 0x11) data.push(p);
  // 纠错
  const mul = (a, b) => { let r = 0; for (let i = 7; i >= 0; i--) { r = (r << 1) ^ ((r >> 7) * 0x11d); r ^= ((b >> i) & 1) * a; } return r; };
  const gen = Array(EC[v]).fill(0); gen[EC[v] - 1] = 1;
  for (let i = 0, root = 1; i < EC[v]; i++, root = mul(root, 2)) for (let j = 0; j < EC[v]; j++) { gen[j] = mul(gen[j], root); if (j + 1 < EC[v]) gen[j] ^= gen[j + 1]; }
  const check = d => { const r = Array(EC[v]).fill(0); d.forEach(b => { const f = b ^ r.shift(); r.push(0); gen.forEach((g, i) => { r[i] ^= mul(g, f); }); }); return r; };
  const nb = BLOCKS[v], small = nb - raw(v) % nb, len = Math.floor(raw(v) / nb) - EC[v], parts = []; let at = 0;
  for (let i = 0; i < nb; i++) { const d = data.slice(at, at += len + (i < small ? 0 : 1)); parts.push([d, check(d)]); }
  const out = []; for (let i = 0; i <= len; i++) parts.forEach(p => { if (i < p[0].length) out.push(p[0][i]); }); for (let i = 0; i < EC[v]; i++) parts.forEach(p => out.push(p[1][i]));
  // 图
  const n = v * 4 + 17, m = Array.from({ length: n }, () => Array(n).fill(0)), fixed = m.map(r => r.slice()), set = (x, y, d) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y][x] = d ? 1 : 0; fixed[y][x] = 1; } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  [[3, 3], [n - 4, 3], [3, n - 4]].forEach(c => { for (let y = -4; y < 5; y++) for (let x = -4; x < 5; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(c[0] + x, c[1] + y, d !== 2 && d !== 4); } });
  const pos = []; if (v > 1) { const a = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (a * 2 - 2)) * 2; pos.push(6); for (let p = n - 7; pos.length < a; p -= step) pos.splice(1, 0, p); }
  pos.forEach((y, i) => pos.forEach((x, j) => { if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) return; for (let b = -2; b < 3; b++) for (let a = -2; a < 3; a++) set(x + a, y + b, Math.max(Math.abs(a), Math.abs(b)) !== 1); }));
  const format = mask => { let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >> 9) * 0x537); const f = ((mask << 10) | r) ^ 0x5412, b = i => (f >> i) & 1; for (let i = 0; i < 6; i++) set(8, i, b(i)); set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, b(i)); for (let i = 0; i < 8; i++) set(n - 1 - i, 8, b(i)); for (let i = 8; i < 15; i++) set(8, n - 15 + i, b(i)); set(8, n - 8, 1); };
  format(0);
  if (v > 6) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25); const b = (v << 12) | r; for (let i = 0; i < 18; i++) { const x = n - 11 + i % 3, y = Math.floor(i / 3); set(x, y, (b >> i) & 1); set(y, x, (b >> i) & 1); } }
  let k = 0; for (let right = n - 1; right > 0; right -= 2) { if (right === 6) right = 5; for (let t = 0; t < n; t++) for (let j = 0; j < 2; j++) { const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - t : t; if (!fixed[y][x] && k < out.length * 8) { m[y][x] = (out[k >> 3] >> (7 - (k & 7))) & 1; k++; } } }
  const masks = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
  const flip = i => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && masks[i](x, y) === 0) m[y][x] ^= 1; };
  // 八种花样里挑最好认的
  const cost = () => { let c = 0, dark = 0; const line = f => { let run = 1, s = String(f(0)); for (let i = 1; i < n; i++) { s += f(i); if (f(i) === f(i - 1)) { run++; if (run === 5) c += 3; else if (run > 5) c++; } else run = 1; } for (const p of ["10111010000", "00001011101"]) for (let i = s.indexOf(p); i >= 0; i = s.indexOf(p, i + 1)) c += 40; }; for (let i = 0; i < n; i++) { line(j => m[i][j]); line(j => m[j][i]); } for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { dark += m[y][x]; if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) c += 3; } return c + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10; };
  let best = 0, low = Infinity; for (let i = 0; i < 8; i++) { flip(i); format(i); const c = cost(); if (c < low) { low = c; best = i; } flip(i); }
  flip(best); format(best);
  let d = ""; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z";
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (n + 8) + " " + (n + 8) + '" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h' + (n + 8) + "v" + (n + 8) + 'H0z"/><path fill="#101418" d="' + d + '"/></svg>';
}
