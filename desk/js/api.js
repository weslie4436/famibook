const G = window.FamiGate || window.YRoomGate;

/** Each product that mounts the desk says where its shared files live and which name its saved state goes under. */
export const ROOT = window.DESK_ROOT || "../";
export const NS = window.DESK_NS || "famibook";
export const gate = G;
const qs = new URLSearchParams(location.search);

export const DEMO = parseInt(qs.get("demo") || "0", 10) || 0;
export const key = G.currentKey();

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
let devApi = "";
if (LOCAL) {
  devApi = qs.get("api") || sessionStorage.getItem(NS + ".devApi") || "";
  if (devApi) sessionStorage.setItem(NS + ".devApi", devApi);
}

export function origin() {
  return (devApi || String(window.VAULT_ORIGIN || "")).replace(/\/$/, "");
}

function url(path, params) {
  const q = new URLSearchParams(params || {});
  q.set("k", key);
  return origin() + path + "?" + q.toString();
}

async function call(path, params, init, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 20000);
  try {
    const res = await fetch(url(path, params), Object.assign({ signal: ctrl.signal, mode: "cors" }, init || {}));
    if (!res.ok) {
      const err = new Error("http " + res.status);
      err.status = res.status;
      try { err.code = String((await res.json()).error || ""); } catch (e) { err.code = ""; }
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export const get = (path, params, timeout) => call(path, params, null, timeout);

export function post(path, body, keepalive) {
  return call(path, null, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
    keepalive: !!keepalive,
  });
}

export const coverUrl = (id, rev, w) => url("/v2/img/cover", { id: id, r: rev || 0, w: w || 480 });
export const pageUrl = (id, n, rev) => url("/v2/img/page", { id: id, n: n, r: rev || 0 });
export const thumbUrl = (id, n, rev) => url("/v2/img/page", { id: id, n: n, r: rev || 0, t: 1 });
export const faceUrl = (rev) => url("/v2/img/face", { r: rev || 0 });

/** After a reboot the tunnel address changes; the door publishes the new one in config.js. */
export function reloadConfig() {
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = ROOT + "config.js?t=" + Date.now();
    s.onload = s.onerror = () => { s.remove(); resolve(); };
    document.head.appendChild(s);
  });
}

export function demoLibrary(n) {
  const names = ["灌籃高手", "死亡筆記本", "一拳超人", "烙印勇士", "原子習慣", "納瓦爾寶典", "底層邏輯", "膽大黨", "七龍珠", "盲點", "稻中桌球社", "黃金樹之路"];
  const lib = { me: { id: "demo", name: "試玩", gm: false, face_rev: 0, prefs: {} }, top: [], series: {}, books: {}, favorites: [], desk: null, desk_at: 0 };
  for (let i = 0; i < n; i++) {
    const title = names[i % names.length] + (i >= names.length ? " " + (Math.floor(i / names.length) + 1) : "");
    const id = "demo-" + i;
    lib.top.push(id);
    if (i % 3 !== 2) {
      const vols = [];
      const count = 3 + (i % 28);
      for (let v = 1; v <= count; v++) {
        const bid = id + "/" + v;
        lib.books[bid] = { t: title + " (" + v + ")", n: 180, v: v, rtl: 1, cr: 0 };
        if (v < 3) lib.books[bid].p = [179, 1, 0];
        if (v === 3) lib.books[bid].p = [60, 0, 0];
        vols.push(bid);
      }
      lib.series[id] = { t: title, vols: vols };
    } else {
      lib.books[id] = { t: title, n: 200, cr: 0 };
      if (i % 5 === 0) lib.books[id].p = [40, 0, 0];
    }
  }
  return lib;
}

/** A busy home line sometimes drops or stalls a picture; ask again a few times before giving up. */
export function loadImage(img, src) {
  let tries = 0;
  let kick = 0;
  const again = () => {
    tries += 1;
    img.src = src + "&try=" + tries;
    arm();
  };
  const arm = () => {
    clearTimeout(kick);
    kick = setTimeout(() => { if (!img.complete && img.isConnected && tries < 4) again(); }, 12000);
  };
  img.addEventListener("error", () => {
    clearTimeout(kick);
    if (tries >= 4 || !img.isConnected) return;
    setTimeout(() => { if (img.isConnected) again(); }, 600 * (tries + 1) * (tries + 1));
  });
  img.addEventListener("load", () => clearTimeout(kick));
  img.src = src;
  arm();
}

const bookAsk = new Map();

/** Ask for a book's page list. Asking again within a minute reuses the answer already on its way. */
export function book(id) {
  const had = bookAsk.get(id);
  if (had && Date.now() - had.at < 60000) return had.promise;
  const promise = get("/v2/book", { id: id }, 90000);
  bookAsk.set(id, { at: Date.now(), promise: promise });
  promise.catch(() => { bookAsk.delete(id); });
  return promise;
}

/** Finger is down on a book: fetch its page list and the page it will open on before the tap even ends. */
export function prefetchBook(id, makeFirstUrls) {
  if (DEMO || !id) return;
  const fresh = !bookAsk.has(id) || Date.now() - bookAsk.get(id).at >= 60000;
  const promise = book(id);
  if (!fresh) return;
  promise.then((m) => {
    for (const src of makeFirstUrls(m)) { const im = new Image(); im.fetchPriority = "high"; im.src = src; }
  }).catch(() => {});
}

export function forgetBook(id) { bookAsk.delete(id); }
