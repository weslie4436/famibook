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
  promise.then((m) => { const first = makeFirstUrls(m); pages.want(first, 1); }).catch(() => {});
}

/* ---------- 頁面下載（閱讀器專用） ----------
 * One place decides which page pictures come down the line, in what order, and how far each has got.
 * - The reader says which pages it wants, most urgent first; at most two download at once, so the
 *   next page finishes first instead of sharing the line with five others.
 * - Pages that drop out of the list stop downloading (a flipped-past page must not hog the line).
 * - A download that stops moving for STALL_MS is asked again; one that is merely slow is left alone.
 * - Finished pictures are kept as blob addresses while wanted, so a turn shows them at once.
 */
const PAGE_PARALLEL = 2;
const STALL_MS = 7000;
const PAGE_TRIES = 4;
const KEEP_EXTRA = 6;

function createPages() {
  const items = new Map();   // url -> item
  let order = [];
  let urgent = 0;            // the first `urgent` pages are on screen: nothing else starts until they are in
  let extra = [];            // finished but no longer wanted, newest last

  const item = (u) => {
    let it = items.get(u);
    if (!it) {
      it = { url: u, state: "idle", loaded: 0, total: 0, blob: "", tries: 0, ctrl: null, timer: 0, wait: 0, subs: new Set() };
      items.set(u, it);
    }
    return it;
  };

  const tell = (it) => { it.subs.forEach((fn) => { try { fn(it); } catch (e) {} }); };

  function stop(it) {
    clearTimeout(it.timer);
    clearTimeout(it.wait);
    if (it.ctrl) it.ctrl.abort();
    it.ctrl = null;
    if (it.state === "loading" || it.state === "retry") { it.state = "idle"; it.loaded = 0; }
  }

  function forget(it) {
    stop(it);
    if (it.blob) URL.revokeObjectURL(it.blob);
    items.delete(it.url);
  }

  async function run(it) {
    it.state = "loading";
    it.loaded = 0;
    const ctrl = (it.ctrl = new AbortController());
    const arm = () => {
      clearTimeout(it.timer);
      it.timer = setTimeout(() => ctrl.abort("stall"), STALL_MS);
    };
    arm();
    try {
      const near = order.indexOf(it.url) < Math.max(1, urgent);
      const res = await fetch(it.url + (it.tries ? "&try=" + it.tries : ""), { mode: "cors", signal: ctrl.signal, priority: near ? "high" : "low" });
      if (!res.ok) throw new Error("http " + res.status);
      it.total = Number(res.headers.get("Content-Length")) || 0;
      let blob;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const parts = [];
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          parts.push(step.value);
          it.loaded += step.value.byteLength;
          arm();
          tell(it);
        }
        blob = new Blob(parts, { type: res.headers.get("Content-Type") || "image/webp" });
      } else {
        blob = await res.blob();
        it.loaded = blob.size;
      }
      clearTimeout(it.timer);
      if (it.ctrl !== ctrl) return;
      it.ctrl = null;
      it.blob = URL.createObjectURL(blob);
      it.state = "done";
      it.total = it.total || it.loaded;
      tell(it);
    } catch (err) {
      clearTimeout(it.timer);
      if (it.ctrl !== ctrl) return;          // stopped on purpose: no longer wanted
      it.ctrl = null;
      it.tries += 1;
      if (it.tries >= PAGE_TRIES) {
        it.state = "failed";                 // the reader falls back to a plain picture request
        tell(it);
      } else {
        it.state = "retry";
        it.wait = setTimeout(() => { if (it.state === "retry") { it.state = "idle"; pump(); } }, 500 * it.tries * it.tries);
      }
    }
    pump();
  }

  function pump() {
    let busy = 0;
    for (const u of order) if (items.get(u) && items.get(u).state === "loading") busy += 1;
    const onScreen = order.slice(0, urgent).filter((u) => items.get(u) && items.get(u).state !== "done");
    const allowed = onScreen.length ? onScreen : order;
    for (const u of allowed) {
      if (busy >= PAGE_PARALLEL) break;
      const it = items.get(u);
      if (it && it.state === "idle") { busy += 1; run(it); }
    }
  }

  /** The pages wanted now, most urgent first (the first `now` of them are on screen). Everything else stops. */
  function want(urls, now) {
    order = urls.filter((u, i) => u && urls.indexOf(u) === i);
    urgent = now || 0;
    const keep = new Set(order);
    for (const it of Array.from(items.values())) {
      if (keep.has(it.url)) continue;
      if (it.state === "done") {
        if (extra.indexOf(it.url) < 0) extra.push(it.url);
      } else if (!it.subs.size) {
        forget(it);
      } else {
        stop(it);
      }
    }
    extra = extra.filter((u) => !keep.has(u) && items.has(u));
    while (extra.length > KEEP_EXTRA) {
      const it = items.get(extra.shift());
      if (it && !it.subs.size) forget(it);
    }
    order.forEach(item);
    pump();
  }

  /** Follow one page: fn(item) on every step and when it is done or has failed. Returns an unsubscribe. */
  function watch(u, fn) {
    const it = item(u);
    it.subs.add(fn);
    if (it.state === "idle" && order.indexOf(u) < 0) { order.push(u); pump(); }
    return () => { it.subs.delete(fn); };
  }

  const peek = (u) => items.get(u) || null;
  const busy = () => Array.from(items.values()).some((it) => it.state === "loading" || it.state === "retry");
  return { want: want, watch: watch, peek: peek, busy: busy };
}

export const pages = createPages();

/* ---------- 封面預抓 ----------
 * Covers of the volumes in each stack are fetched into the phone's cache ahead of time, a few at
 * a time and only while no page is downloading, so opening a stack shows them at once. A stack the
 * finger is on goes to the front of the line.
 */
function createCoverWarmer() {
  const queue = [];
  const done = new Set();
  const held = new Set();
  let running = 0;
  let waiting = 0;

  function next() {
    while (running < 3 && queue.length) {
      if (pages.busy()) {
        if (!waiting) waiting = setTimeout(() => { waiting = 0; next(); }, 1500);
        return;
      }
      const u = queue.shift();
      if (done.has(u)) continue;
      running += 1;
      const im = new Image();
      im.fetchPriority = "low";
      held.add(im);
      const fin = (ok) => { held.delete(im); running -= 1; if (ok) done.add(u); next(); };
      im.onload = () => fin(true);
      im.onerror = () => fin(false);
      im.src = u;
    }
  }

  function add(urls, front) {
    const fresh = urls.filter((u) => u && !done.has(u));
    for (const u of fresh) {
      const at = queue.indexOf(u);
      if (at >= 0) {
        if (!front) continue;
        queue.splice(at, 1);
      }
      if (front) queue.splice(fresh.indexOf(u), 0, u);
      else queue.push(u);
    }
    next();
  }
  return { add: add };
}

export const covers = DEMO ? { add() {} } : createCoverWarmer();

export function forgetBook(id) { bookAsk.delete(id); }
