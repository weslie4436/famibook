import * as api from "./api.js?v=8";
import { createDesk } from "./desk.js?v=9";
import { createReader, firstPageUrls } from "./reader.js?v=8";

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
    try { const lib = await api.get("/v2/library"); desk.refresh(lib); paintTrashCount(lib.trash || 0); } catch (e) {}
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
    text.textContent = "點一下要併在一起的那本";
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
