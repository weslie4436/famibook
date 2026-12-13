import * as api from "./api.js?v=10";
import { createDesk } from "./desk.js?v=11";
import { createReader, firstPageUrls } from "./reader.js?v=10";

const G = api.gate;
const SKIN = api.NS + ".desk.skin";
const SKINS = [
  { id: "oak", name: "橡木", color: "#b98a5a" },
  { id: "walnut", name: "胡桃", color: "#5b3d28" },
  { id: "felt", name: "絨布", color: "#2f6b4f" },
  { id: "slate", name: "石板", color: "#4a4f57" },
  { id: "paper", name: "白紙", color: "#efeae0" },
];

const wait = document.getElementById("deskWait");
const waitText = document.getElementById("deskWaitText");
const bar = document.getElementById("deskBar");
const faceBtn = document.getElementById("faceBtn");
const faceImg = document.getElementById("faceImg");
const menuMask = document.getElementById("menuMask");
const toastEl = document.getElementById("toast");

let toastTimer = 0;
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, Math.max(1600, text.length * 130));
}

function applySkin(id) {
  const skin = SKINS.find((s) => s.id === id) || SKINS[0];
  document.body.dataset.skin = skin.id;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = skin.color;
  document.querySelectorAll("#deskSkins .swatch").forEach((b) => b.classList.toggle("is-on", b.dataset.id === skin.id));
}

let reader = null;
let me = null; // who is at the desk; only the owner may tidy the shelves
const canManage = () => !api.DEMO && !!(me && me.gm);
const desk = createDesk({
  canHold: canManage,
  onHold(item) { openBookSheet(item); },
  onPress(bookId) { api.prefetchBook(bookId, firstPageUrls); },
  onOpen(bookId, fromEl) {
    const drop = desk.lift(fromEl);
    reader.show(bookId, drop);
  },
});
reader = createReader({
  toast: toast,
  async onClose() {
    if (api.DEMO) return;
    try {
      const lib = await api.get("/v2/library");
      desk.refresh(lib);
      paintTrashCount(lib.trash || 0);
      if (typeof lib.restock === "number") paintRestock(lib.restock);
    } catch (e) {}
  },
});

/* ---------- 整理書櫃（館主）：長按一本書 ---------- */

const REFUSED = {
  owner_only: "只有館主可以整理書櫃",
  busy: "這本書正在被翻閱，等一下再試",
  exists: "原本的位置已經有同名的書，救不回來",
  fixed: "這一套是整個資料夾放在一起的，不能這樣併或拆",
  same: "它們已經是同一套了",
  not_found: "找不到這本書，可能已經被移走",
  gone: "這本已經不在回收區",
  bad_meta: "這本書的資料檔讀不出來，先不動它",
};

/** A bottom sheet made on the spot, so a shell cached on a phone needs no new markup. */
function sheet(id, title) {
  let mask = document.getElementById(id);
  if (!mask) {
    mask = document.createElement("div");
    mask.className = "batch-tag-mask";
    mask.id = id;
    mask.hidden = true;
    mask.innerHTML = '<div class="batch-tag-sheet"><div class="batch-tag-head"><p></p>' +
      '<button type="button" class="batch-tag-close" aria-label="關閉">×</button></div><div class="sheet-body"></div></div>';
    document.body.appendChild(mask);
    // The sheet opens under a finger that is still down. Only a press that began on the sheet counts,
    // so letting go of the long press can neither close it nor trigger a button.
    mask.addEventListener("pointerdown", (e) => { mask.dataset.armed = "1"; mask.dataset.onMask = e.target === mask ? "1" : ""; }, true);
    mask.addEventListener("click", (e) => { if (e.target === mask && mask.dataset.onMask) mask.hidden = true; });
    mask.querySelector(".batch-tag-close").addEventListener("click", () => { mask.hidden = true; });
  }
  mask.dataset.armed = "";
  mask.dataset.onMask = "";
  mask.querySelector(".batch-tag-head p").textContent = title;
  const body = mask.querySelector(".sheet-body");
  body.textContent = "";
  mask.hidden = false;
  return { mask: mask, body: body, close() { mask.hidden = true; } };
}

function sheetButton(s, label, fn, danger) {
  const b = document.createElement("button");
  b.type = "button";
  // Throwing away is never the loud button: it sits below, plain, in red.
  b.className = danger ? "sheet-plain danger" : "tag-apply sheet-wide";
  const face = document.createElement("span");
  face.className = danger ? "" : "tag-apply-face";
  face.textContent = label;
  b.appendChild(face);
  b.addEventListener("click", (e) => {
    if (!s.mask.dataset.armed && e.detail !== 0) return; // the tail of the long press, not a tap
    s.close();
    fn();
  });
  s.body.appendChild(b);
  return b;
}

function sheetNote(s, text) {
  const p = document.createElement("p");
  p.className = "sheet-note";
  p.textContent = text;
  s.body.appendChild(p);
}

async function reloadDesk() {
  const lib = await api.get("/v2/library", { fresh: 1 });
  desk.refresh(lib);
  paintTrashCount(lib.trash || 0);
  if (typeof lib.restock === "number") paintRestock(lib.restock);
}

async function shelfChange(path, body, done) {
  try {
    const res = await api.post(path, body);
    desk.closeFan();
    await reloadDesk();
    toast(done(res));
  } catch (e) {
    toast(REFUSED[e && e.code] || "沒有成功，稍後再試");
  }
}

function openBookSheet(item) {
  if (!canManage()) return;
  try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
  const count = item.series ? item.vols.length : 1;
  const s = sheet("bookSheet", item.title || "這本書");
  const inNamedStack = !!(item.stack && item.stack.virt);
  const loose = item.series ? item.virt : !item.stack;
  if (inNamedStack) {
    sheetButton(s, "從這一套拿出來", () => shelfChange("/v2/group", { id: item.id, into: "" }, () => "已拿出來，單獨放在桌上"));
  }
  if (loose) {
    sheetButton(s, item.series ? "併入另一套" : "和另一本併成一套", () => startJoin(item));
  }
  sheetButton(s, item.series ? "整套丟掉（" + count + " 本）" : "丟掉這本", () => {
    shelfChange("/v2/trash", { id: item.id }, (res) => "已丟到回收區，" + (res.keep_days || 30) + " 天內可以救回");
  }, true);
  sheetNote(s, "丟掉的書先放在回收區（頭像選單裡），期限內都救得回來。");
}

let joinBar = null;
function startJoin(item) {
  if (!joinBar) {
    joinBar = document.createElement("div");
    joinBar.className = "desk-choose";
    const text = document.createElement("span");
    text.textContent = "點要併在一起的那本";
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "chip";
    stop.textContent = "取消";
    stop.addEventListener("click", () => { desk.choose(null); joinBar.hidden = true; });
    joinBar.appendChild(text);
    joinBar.appendChild(stop);
    document.body.appendChild(joinBar);
  }
  joinBar.hidden = false;
  desk.choose((target) => {
    joinBar.hidden = true;
    if (target.id === item.id) { toast("那是同一本"); return; }
    shelfChange("/v2/group", { id: item.id, into: target.id }, (res) => "併好了：" + (res.series || ""));
  });
}

let trashBtn = null;
function paintTrashCount(n) {
  if (trashBtn) trashBtn.querySelector(".tag-apply-face").textContent = "回收區" + (n ? "（" + n + "）" : "");
}

async function openTrash() {
  const s = sheet("trashSheet", "回收區");
  sheetNote(s, "讀取中…");
  let data = null;
  try {
    data = await api.get("/v2/trash");
  } catch (e) {
    s.body.textContent = "";
    sheetNote(s, REFUSED[e && e.code] || "讀不到回收區，稍後再試");
    return;
  }
  s.body.textContent = "";
  paintTrashCount(data.items.length);
  if (!data.items.length) { sheetNote(s, "回收區是空的。"); return; }
  const list = document.createElement("div");
  list.className = "trash-list";
  data.items.forEach((it) => {
    const row = document.createElement("div");
    row.className = "trash-row";
    const name = document.createElement("b");
    name.textContent = it.title + (it.books > 1 ? "（" + it.books + " 本）" : "");
    const left = document.createElement("small");
    left.textContent = "剩 " + it.days_left + " 天";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "chip";
    back.textContent = "救回";
    back.addEventListener("click", async () => {
      back.disabled = true;
      try {
        await api.post("/v2/trash/restore", { id: it.id });
        row.remove();
        await reloadDesk();
        toast("救回來了，放回桌上");
        if (!list.children.length) openTrash();
      } catch (e) {
        back.disabled = false;
        toast(REFUSED[e && e.code] || "沒有成功，稍後再試");
      }
    });
    row.appendChild(name);
    row.appendChild(left);
    row.appendChild(back);
    list.appendChild(row);
  });
  s.body.appendChild(list);
  sheetNote(s, "放滿 " + data.keep_days + " 天會真的刪掉。");
}

/* ---------- 進貨（館主，只有接了抓書電腦的書庫才有） ---------- */

let restockBtn = null;
let restockTimer = 0;
let lastDone = "";

function paintRestock(n) {
  if (restockBtn) restockBtn.querySelector(".tag-apply-face").textContent = "進貨" + (n ? "（" + n + "）" : "");
  faceBtn.classList.toggle("has-alert", !!n);
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function stamp(at) {
  const m = String(at || "").match(/^\d{4}-(\d\d)-(\d\d) (\d\d:\d\d)/);
  return m ? Number(m[1]) + "/" + Number(m[2]) + " " + m[3] : "還沒對過";
}

const RUN_TEXT = {
  checking: (r) => "對帳中" + (r.note ? "：" + r.note : "…"),
  capturing: (r) => "進貨中：" + (r.book || "") + (r.left > 1 ? "（還剩 " + r.left + " 本）" : ""),
  waiting: (r) => r.note || "等待中",
  signed_out: () => "BookWalker 登入過期了",
  error: (r) => "上次出了問題：" + (r.note || ""),
};

async function restockCall(body) {
  const data = body ? await api.post("/v2/restock", body) : await api.get("/v2/restock");
  const n = data.missing.filter((m) => !m.tossed).length + data.new.reduce((a, s) => a + s.items.length, 0);
  paintRestock(n);
  return data;
}

function renderRestock(s, data) {
  s.body.textContent = "";
  const run = data.running || { state: "idle" };
  const busy = run.state === "checking" || run.state === "capturing";
  const head = el("div", "rs-head");
  head.appendChild(el("span", "", busy ? RUN_TEXT[run.state](run) : "上次對帳 " + stamp(data.checked_at)));
  if (!busy) {
    const again = el("button", "chip", "現在對帳");
    again.type = "button";
    again.addEventListener("click", () => act(s, { action: "check" }, "開始對帳，約兩三分鐘"));
    head.appendChild(again);
  }
  s.body.appendChild(head);
  if (data.signed_in === false || run.state === "signed_out") {
    sheetNote(s, "BookWalker 登入過期了，要在電腦上重新登入一次才能對帳和進貨。");
  } else if (!busy && RUN_TEXT[run.state]) {
    sheetNote(s, RUN_TEXT[run.state](run));
  }

  const list = el("div", "rs-list");
  const missing = data.missing.filter((m) => !m.tossed);
  const tossed = data.missing.filter((m) => m.tossed);
  if (missing.length) {
    const sec = el("div", "rs-sec");
    sec.appendChild(el("b", "", "買了還沒進書庫（" + missing.length + "）"));
    const todo = missing.filter((m) => !m.ordered).map((m) => m.id);
    if (todo.length > 1) {
      const all = el("button", "chip", "全部進貨");
      all.type = "button";
      all.addEventListener("click", () => act(s, { action: "order", ids: todo }, "排進去了：" + todo.length + " 本"));
      sec.appendChild(all);
    }
    list.appendChild(sec);
    groupMissing(missing).forEach((g) => list.appendChild(bookRow(s, g)));
  }
  data.new.forEach((ser) => {
    const sec = el("div", "rs-sec");
    sec.appendChild(el("b", "", ser.series));
    const skip = el("button", "chip ghost", "不追了");
    skip.type = "button";
    skip.addEventListener("click", () => act(s, { action: "ignore", series_id: ser.series_id }, "不再提醒「" + ser.series + "」"));
    sec.appendChild(skip);
    list.appendChild(sec);
    const sub = "你有到第 " + ser.have_upto + " 集" + (ser.gaps.length ? "，中間缺 " + ser.gaps.join("、") : "");
    list.appendChild(el("p", "rs-sub", sub));
    ser.items.forEach((it) => {
      const row = el("div", "trash-row");
      row.appendChild(el("b", "", it.title));
      if (it.price != null) row.appendChild(el("small", "", it.price + " 元" + (it.list_price && it.list_price !== it.price ? "（原 " + it.list_price + "）" : "")));
      const buy = el("a", "chip", "去買");
      buy.href = it.url;
      buy.target = "_blank";
      buy.rel = "noopener";
      row.appendChild(buy);
      list.appendChild(row);
    });
  });
  const trouble = (data.results || []).filter((r) => r.state !== "done").slice(0, 5);
  if (trouble.length) {
    list.appendChild(el("div", "rs-sec")).appendChild(el("b", "", "沒進成的"));
    trouble.forEach((r) => {
      const row = el("div", "trash-row");
      row.appendChild(el("b", "", r.title || r.id));
      row.appendChild(el("small", "", r.state === "held" ? "抓到的頁數不對" : "抓書失敗"));
      const again = el("button", "chip", "再試");
      again.type = "button";
      again.addEventListener("click", () => act(s, { action: "order", ids: [r.id] }, "再排一次"));
      row.appendChild(again);
      list.appendChild(row);
    });
  }
  if (tossed.length) sheetNote(s, "另有 " + tossed.length + " 本你丟到回收區的書不算在內。");
  if (!missing.length && !data.new.length && !trouble.length) {
    list.appendChild(el("p", "sheet-note", data.checked_at ? "都齊了：買的書都在書庫，追的系列也沒有新集。" : "還沒對過帳，按「現在對帳」。"));
  }
  s.body.appendChild(list);
  if (data.store_note) sheetNote(s, data.store_note + "。");
  if (data.ignored) sheetNote(s, "有 " + data.ignored + " 套設成不追了。");

  clearTimeout(restockTimer);
  if (busy || data.orders) {
    restockTimer = setTimeout(async () => {
      if (s.mask.hidden) return;
      try { renderRestock(s, await restockCall()); } catch (e) {}
    }, 5000);
  }
  // A book just came in: put it on the desk without waiting for a reload.
  const latest = (data.results || []).find((r) => r.state === "done");
  const mark = latest ? latest.id + latest.at : "";
  if (mark && lastDone && mark !== lastDone) reloadDesk().catch(() => {});
  lastDone = mark || lastDone;
}

/** Volumes of one series become one row: 達爾文事變 第 1–9 集. */
function groupMissing(missing) {
  const groups = new Map();
  missing.forEach((m) => {
    const key = m.series_id || m.series || (m.volume != null ? m.title.replace(/\s*[(（]?\s*0*\d+\s*[)）]?\s*完?\s*$/, "") : "id:" + m.id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  });
  return [...groups.values()].map((items) => {
    if (items.length === 1) return { title: items[0].title, items: items };
    const vols = items.map((m) => m.volume).filter((v) => v != null).sort((a, b) => a - b);
    const name = items[0].series || items[0].title.replace(/\s*[(（]?\s*0*\d+\s*[)）]?\s*完?\s*$/, "");
    const span = vols.length ? (vols[0] === vols[vols.length - 1] ? vols[0] : vols[0] + "–" + vols[vols.length - 1]) : "";
    return { title: name + (span ? " 第 " + span + " 集" : ""), items: items };
  });
}

function bookRow(s, g) {
  const row = el("div", "trash-row");
  row.appendChild(el("b", "", g.title));
  const todo = g.items.filter((m) => !m.ordered).map((m) => m.id);
  if (!todo.length) {
    row.appendChild(el("small", "", "排隊中"));
  } else {
    if (todo.length < g.items.length) row.appendChild(el("small", "", (g.items.length - todo.length) + " 本排隊中"));
    const go = el("button", "chip", todo.length > 1 ? "進貨 " + todo.length + " 本" : "進貨");
    go.type = "button";
    go.addEventListener("click", () => act(s, { action: "order", ids: todo }, "排進去了：" + todo.length + " 本"));
    row.appendChild(go);
  }
  return row;
}

async function act(s, body, said) {
  try {
    renderRestock(s, await restockCall(body));
    toast(said);
  } catch (e) {
    toast(REFUSED[e && e.code] || "沒有成功，稍後再試");
  }
}

async function openRestock() {
  const s = sheet("restockSheet", "進貨");
  sheetNote(s, "讀取中…");
  try {
    lastDone = "";
    renderRestock(s, await restockCall());
  } catch (e) {
    s.body.textContent = "";
    sheetNote(s, REFUSED[e && e.code] || "讀不到進貨資料，稍後再試");
  }
}

function buildShelfTools(lib) {
  if (!canManage() || trashBtn) return;
  const host = document.getElementById("deskSkins").parentNode;
  trashBtn = document.createElement("button");
  trashBtn.type = "button";
  trashBtn.className = "tag-apply sheet-wide";
  trashBtn.id = "trashBtn";
  const face = document.createElement("span");
  face.className = "tag-apply-face";
  trashBtn.appendChild(face);
  trashBtn.addEventListener("click", () => { menuMask.hidden = true; openTrash(); });
  if (typeof lib.restock === "number" && !restockBtn) {
    restockBtn = document.createElement("button");
    restockBtn.type = "button";
    restockBtn.className = "tag-apply sheet-wide";
    restockBtn.id = "restockBtn";
    const rf = document.createElement("span");
    rf.className = "tag-apply-face";
    restockBtn.appendChild(rf);
    restockBtn.addEventListener("click", () => { menuMask.hidden = true; openRestock(); });
    host.appendChild(restockBtn);
    paintRestock(lib.restock);
  }
  host.appendChild(trashBtn);
  paintTrashCount(lib.trash || 0);
}

function renderRoomLinks() {
  // A room may declare extra pills (window.DESK_LINKS = [{href, label}]); rooms that do not stay unchanged.
  const links = Array.isArray(window.DESK_LINKS) ? window.DESK_LINKS : [];
  const findBox = bar.querySelector(".desk-find");
  links.forEach((l) => {
    if (!l || !l.href || !l.label) return;
    if (bar.querySelector('a[href="' + l.href + '"]')) return; // an older cached shell baked this one in
    const a = document.createElement("a");
    a.className = "desk-pill desk-link";
    a.href = l.href;
    a.textContent = l.label;
    bar.insertBefore(a, findBox);
  });
}

function buildMenu(lib) {
  document.getElementById("menuName").textContent = lib.me.name || "設定";
  const box = document.getElementById("deskSkins");
  box.textContent = "";
  SKINS.forEach((s) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.dataset.id = s.id;
    b.style.setProperty("--c", s.color);
    b.textContent = s.name;
    b.addEventListener("click", () => {
      applySkin(s.id);
      try { localStorage.setItem(SKIN, s.id); } catch (e) {}
      if (!api.DEMO) api.post("/v2/prefs", { prefs: { desk_skin: s.id } }).catch(() => {});
    });
    box.appendChild(b);
  });
  // Arranging and re-tossing are occasional: they live in this sheet, not on the desk bar.
  const acts = [document.getElementById("modeBtn"), document.getElementById("tossBtn")].filter(Boolean);
  if (acts.length && !document.getElementById("deskActs")) {
    const label = document.createElement("p");
    label.className = "sheet-label";
    label.textContent = "擺法";
    const row = document.createElement("div");
    row.className = "desk-acts";
    row.id = "deskActs";
    acts.forEach((b) => {
      row.appendChild(b);
      b.addEventListener("click", () => { menuMask.hidden = true; });
    });
    box.parentNode.appendChild(label);
    box.parentNode.appendChild(row);
  }
  faceBtn.addEventListener("click", () => { menuMask.hidden = false; });
  document.getElementById("menuClose").addEventListener("click", () => { menuMask.hidden = true; });
  menuMask.addEventListener("click", (e) => { if (e.target === menuMask) menuMask.hidden = true; });
  const oldShelf = document.getElementById("oldShelfBtn");
  if (!oldShelf) {
    // this product has no older shelf to go back to
  } else if (window.DESK_OLD_SHELF) {
    oldShelf.addEventListener("click", () => {
      location.href = window.DESK_OLD_SHELF + (api.key ? "?k=" + encodeURIComponent(api.key) + "#k=" + encodeURIComponent(api.key) : "");
    });
  } else {
    oldShelf.hidden = true;
  }
}

async function boot() {
  G.blockWebChrome();
  G.bindKeyboard();
  let localSkin = "";
  try { localSkin = localStorage.getItem(SKIN) || ""; } catch (e) {}
  applySkin(localSkin);
  if (api.key && !api.DEMO) { G.savePersonal(api.key); G.pinKey(api.key); }
  if (!api.key && !api.DEMO) {
    if (window.DESK_ON_DENIED) { window.DESK_ON_DENIED(); return; }
    waitText.textContent = "請用你的鑰匙網址打開";
    return;
  }
  let lib = null;
  while (!lib) {
    try {
      lib = api.DEMO ? api.demoLibrary(api.DEMO) : await api.get("/v2/library");
    } catch (e) {
      if (e && e.status === 401) {
        if (window.DESK_ON_DENIED) { window.DESK_ON_DENIED(); return; }
        waitText.textContent = "這把鑰匙打不開,請用你的鑰匙網址";
        return;
      }
      waitText.textContent = "維護中,稍後自動重試";
      await new Promise((r) => setTimeout(r, 12000));
      await api.reloadConfig();
    }
  }
  const prefs = (lib.me && lib.me.prefs) || {};
  if (!localSkin && prefs.desk_skin) applySkin(prefs.desk_skin);
  reader.adoptServerPrefs(prefs.reader);
  if (lib.me.face_rev && !api.DEMO) faceImg.src = api.faceUrl(lib.me.face_rev);
  me = lib.me || null;
  buildMenu(lib);
  buildShelfTools(lib);
  applySkin(document.body.dataset.skin);
  desk.load(lib);
  renderRoomLinks();
  wait.hidden = true;
  bar.hidden = false;
  faceBtn.hidden = false;
  if (!lib.top.length) {
    waitText.textContent = "書櫃還是空的";
    wait.hidden = false;
  }
}

window.__fami = { desk: desk, reader: reader };
boot();
