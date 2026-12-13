import * as api from "./api.js?v=7";
import { createDesk } from "./desk.js?v=8";
import { createReader, firstPageUrls } from "./reader.js?v=7";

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
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 1600);
}

function applySkin(id) {
  const skin = SKINS.find((s) => s.id === id) || SKINS[0];
  document.body.dataset.skin = skin.id;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = skin.color;
  document.querySelectorAll("#deskSkins .swatch").forEach((b) => b.classList.toggle("is-on", b.dataset.id === skin.id));
}

let reader = null;
const desk = createDesk({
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
    try { desk.refresh(await api.get("/v2/library")); } catch (e) {}
  },
});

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
  buildMenu(lib);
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
