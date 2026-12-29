/* 書桌：書可以亂丟在桌上，也可以排回書櫃。 */
import * as api from "./api.js?v=11";
import { liftBook, shutBook } from "./book3d.js?v=1";
import { createCarousel } from "./carousel.js?v=1";

const STORE = api.NS + ".desk.v2";
const FRICTION = 3.0;
const SPIN_FRICTION = 3.5;
const HELD_SPIN_FRICTION = 7;
const BOUNCE = 0.4;
const TAP_MOVE = 8;
const TAP_MS = 400;
const HUES = [8, 28, 46, 96, 150, 190, 214, 262, 300, 336];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const rand = (a, b) => a + Math.random() * (b - a);

export function percent(book) {
  if (!book || !book.p) return "";
  if (book.p[1]) return "已閱讀";
  const total = Number(book.n || 0);
  if (!total) return "";
  return clamp(Math.round(((book.p[0] + 1) / total) * 100), 1, 100) + "%";
}

// "New" = arrived within a week and not opened yet.
const NEW_SECONDS = 7 * 24 * 3600;
export const SORTS = [
  { id: "new", name: "新到舊" },
  { id: "old", name: "舊到新" },
  { id: "name", name: "書名" },
  { id: "read", name: "最近看的" },
];
const SORT_KEY = api.NS + ".desk.sort";
const VIEW_KEY = api.NS + ".fan.view";     // how a stack opens: "one" book at a time, or "all" laid out

export function createDesk(opts) {
  const desk = document.getElementById("desk");
  const table = document.getElementById("table");
  const modeBtn = document.getElementById("modeBtn");
  const tossBtn = document.getElementById("tossBtn");
  const findInput = document.getElementById("findInput");
  const fan = document.getElementById("fan");
  const fanGrid = document.getElementById("fanGrid");
  const fanTitle = document.getElementById("fanTitle");

  let lib = null;
  let W = 0, Hv = 0, H = 0, bw = 100, bh = 142;
  let cam = 0, camV = 0;
  let mode = "mess";
  let holdTimer = 0;
  const HOLD_MS = 600; // a still finger this long: on bare wood re-tosses the books, on a book opens its menu
  let choosing = null; // while set, the next book tapped is handed to this instead of being opened
  const canHold = () => !!(opts.onHold && opts.canHold && opts.canHold());
  function clearHold() { clearTimeout(holdTimer); holdTimer = 0; }
  let zTop = 1;
  let bodies = [];
  let planks = [];
  let running = false;
  let lastT = 0;
  let saveTimer = 0;
  let pushTimer = 0;
  let finding = "";
  let fanFor = null;
  let sort = "new";       // how the shelves are ordered
  try { const s = localStorage.getItem(SORT_KEY); if (SORTS.some((x) => x.id === s)) sort = s; } catch (e) {}

  const isNew = (id) => {
    const b = lib.books[id];
    return !!(b && b.a && !b.p && Date.now() / 1000 - b.a < NEW_SECONDS);
  };

  function paintNew(el, ids) {
    const on = ids.some(isNew);
    let flag = el.querySelector(".bk-new");
    if (!on) { if (flag) flag.remove(); return; }
    if (!flag) {
      flag = document.createElement("span");
      flag.className = "bk-new";
      flag.textContent = "新";
      el.appendChild(flag);
    }
  }

  /** Newest of the volumes behind a cover: when it arrived (field "a") or was last read (p[2]). */
  const latest = (b, pick) => Math.max.apply(null, idsOf(b.item).map((id) => pick(lib.books[id] || {}) || 0));

  function shelfOrder() {
    const byTop = (a, b) => a.order - b.order;   // the library's own order: newest first
    const added = (b) => latest(b, (x) => x.a);
    const read = (b) => latest(b, (x) => x.p && x.p[2]);
    const compare = {
      new: (a, b) => added(b) - added(a) || byTop(a, b),
      old: (a, b) => added(a) - added(b) || byTop(b, a),
      name: (a, b) => String(a.item.title).localeCompare(String(b.item.title), "zh-Hant", { numeric: true }),
      read: (a, b) => read(b) - read(a) || added(b) - added(a) || byTop(a, b),
    }[sort];
    return bodies.slice().sort(compare);
  }

  function setSort(next) {
    sort = next;
    try { localStorage.setItem(SORT_KEY, sort); } catch (e) {}
    if (!bodies.length) return;
    if (mode !== "tidy") setMode("tidy");   // an order only shows on the shelves
    else { layoutTidy(); saveSoon(); }
    cam = 0;
    camV = 0;
    wake();
  }

  let prep = {};          // book id -> percent, for new arrivals still being made ready

  /** Percent of the least ready volume behind this cover, or null when it can all be opened. */
  function prepOf(ids) {
    const left = ids.filter((id) => prep[id] != null).map((id) => prep[id]);
    return left.length ? Math.min.apply(null, left) : null;
  }

  function paintPrep(el, ids) {
    // A stack shows how far the whole stack is: its finished volumes open meanwhile, so it is not dimmed.
    const pct = prepOf(ids) == null ? null
      : Math.floor(ids.reduce((sum, id) => sum + (prep[id] != null ? prep[id] : 100), 0) / ids.length);
    let box = el.querySelector(".bk-prep");
    el.classList.toggle("is-prep", pct != null && ids.length === 1);
    if (pct == null) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement("span");
      box.className = "bk-prep";
      box.innerHTML = "<b></b><i><s></s></i>";
      el.appendChild(box);
    }
    box.querySelector("b").textContent = pct + "%";
    box.querySelector("s").style.width = Math.max(3, pct) + "%";
  }

  const idsOf = (item) => (item.series ? item.vols : [item.id]);

  function setPrep(map) {
    prep = map || {};
    walk.refresh();
    for (const b of bodies) paintPrep(b.el, idsOf(b.item));
    for (const cell of fanGrid.children) paintPrep(cell, [cell.dataset.id]);
  }

  function readPrep(library) {
    prep = {};
    for (const id in library.books) if (library.books[id].prep != null) prep[id] = library.books[id].prep;
  }

  const ptr = { id: null, body: null, pan: false, x: 0, y: 0, vx: 0, vy: 0, t: 0, sx: 0, sy: 0, st: 0, moved: false, gx: 0, gy: 0 };

  /* ---------- 版面記憶 ---------- */

  function loadLocal() {
    try {
      const j = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
      return { at: Number(j.at || 0), mode: j.mode === "tidy" ? "tidy" : "mess", pos: j.pos || {} };
    } catch (e) {
      return { at: 0, mode: "mess", pos: {} };
    }
  }

  function snapshot() {
    const pos = {};
    for (const b of bodies) {
      pos[b.id] = [Math.round((b.mx / W) * 10000) / 10000, Math.round((b.my / bw) * 1000) / 1000, Math.round(b.mr * 1000) / 1000, b.z];
    }
    return { mode: mode, pos: pos };
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const snap = snapshot();
      try { localStorage.setItem(STORE, JSON.stringify(Object.assign({ at: Date.now() / 1000 }, snap))); } catch (e) {}
      if (api.DEMO) return;
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => { api.post("/v2/desk", { desk: snap }).catch(() => {}); }, 2000);
    }, 400);
  }

  /* ---------- 尺寸 ---------- */

  function measure() {
    W = window.innerWidth;
    Hv = window.innerHeight;
    bw = clamp(W * 0.25, 78, 132);
    bh = bw * 1.42;
  }

  function tidyGrid() {
    const cols = Math.max(3, Math.floor((W - 24) / (bw + 22)));
    return { cols: cols, gapX: (W - cols * bw) / (cols + 1), rowH: bh + 44, top: 74 };
  }

  function messHeight() {
    return Math.max(Hv, Math.ceil((bodies.length * bw * bh) / (0.7 * W)) + 160);
  }

  function setTableHeight(h) {
    H = Math.max(Hv, h);
    table.style.height = H + "px";
    cam = clamp(cam, 0, H - Hv);
  }

  const wallX = (x) => clamp(x, bw * 0.4, W - bw * 0.4);
  const wallY = (y) => clamp(y, bh * 0.45 + 50, H - bh * 0.45 - 70);

  /* ---------- 書 ---------- */

  function itemOf(id) {
    const series = lib.series[id];
    if (series) return { id: id, series: true, title: series.t, vols: series.vols, virt: !!series.virt };
    return { id: id, series: false, title: lib.books[id].t, vols: null };
  }

  function tagsFor(item) {
    if (!item.series) {
      const book = lib.books[item.id];
      return [book.v != null ? String(book.v) : "", percent(book)];
    }
    const vols = item.vols.map((id) => lib.books[id]);
    const nums = vols.map((b) => b.v).filter((v) => v != null);
    let left = "";
    if (nums.length) {
      const lo = Math.min.apply(null, nums), hi = Math.max.apply(null, nums);
      left = lo === hi ? String(lo) : lo + "-" + hi;
    } else if (vols.length > 1) {
      left = "1-" + vols.length;
    }
    const done = vols.filter((b) => b.p && b.p[1]).length;
    const touched = vols.some((b) => b.p);
    return [left, touched ? done + "/" + vols.length : ""];
  }

  function coverFor(item) {
    if (api.DEMO) return api.demoCover(item.series ? item.vols[0] : item.id);
    const first = item.series ? lib.books[item.vols[0]] : lib.books[item.id];
    return api.coverUrl(item.id, first ? first.cr : 0);
  }

  function addTag(el, text, right) {
    if (!text) return;
    const t = document.createElement("span");
    t.className = "bk-tag" + (right ? " right" : "");
    t.textContent = text;
    el.appendChild(t);
  }

  function paintTags(b) {
    b.el.querySelectorAll(".bk-tag").forEach((n) => n.remove());
    const [left, right] = tagsFor(b.item);
    addTag(b.el, left, false);
    addTag(b.el, right, true);
    paintNew(b.el, idsOf(b.item));
  }

  function demoPaint(el, index) {
    const hue = HUES[index % HUES.length];
    el.style.background = "linear-gradient(160deg, hsl(" + hue + " 62% 52%), hsl(" + ((hue + 30) % 360) + " 58% 34%))";
  }

  function makeBody(id, index) {
    const item = itemOf(id);
    const el = document.createElement("div");
    el.className = "bk" + (item.series ? " stack" : "");
    const name = document.createElement("span");
    name.className = "bk-name";
    name.textContent = item.title || "";
    el.appendChild(name);
    const url = coverFor(item);
    if (url) {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.onload = () => el.classList.add("has-img");
      api.loadImage(img, url);
      el.appendChild(img);
    } else {
      demoPaint(el, index);
    }
    el.style.width = bw + "px";
    el.style.height = bh + "px";
    const b = {
      id: String(id), item: item, el: el, order: index,
      x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0, z: 1,
      mx: 0, my: 0, mr: 0, tx: null, ty: null, tr: 0, settle: false,
      held: false, found: false, nudgeT: 0, dirty: true,
    };
    el.__body = b;
    paintTags(b);
    paintPrep(el, idsOf(item));
    table.appendChild(el);
    return b;
  }

  function paint(b) {
    b.el.style.transform = "translate3d(" + (b.x - bw / 2).toFixed(1) + "px," + (b.y - bh / 2).toFixed(1) + "px,0) rotate(" + b.r.toFixed(4) + "rad) scale(" + (b.held ? 1.07 : 1) + ")";
    b.el.style.zIndex = String(b.z);
    b.dirty = false;
  }

  function place(saved) {
    H = messHeight();
    const fresh = [];
    for (const b of bodies) {
      const p = saved.pos[b.id];
      if (p && p.length >= 3) {
        b.mx = p[0] * W; b.my = p[1] * bw; b.mr = p[2]; b.z = p[3] || 1;
        H = Math.max(H, b.my + bh);
      } else {
        fresh.push(b);
      }
      zTop = Math.max(zTop, b.z + 1);
    }
    setTableHeight(H);
    scatterFresh(fresh, fresh.length === bodies.length);
    for (const b of bodies) {
      b.mx = wallX(b.mx); b.my = wallY(b.my);
      b.x = b.mx; b.y = b.my; b.r = b.mr; b.dirty = true;
    }
  }

  function scatterFresh(fresh, everywhere) {
    const lo = bh * 0.6 + 56, span = H - bh * 0.6 - 80 - lo;
    const slots = fresh.map((_, i) => i).sort(() => Math.random() - 0.5);
    fresh.forEach((b, i) => {
      b.mx = rand(bw * 0.55, W - bw * 0.55);
      b.my = everywhere ? lo + ((slots[i] + Math.random()) / fresh.length) * span : cam + rand(lo, Math.max(lo + 1, Hv - bh * 0.6 - 80));
      b.mr = (Math.random() + Math.random() + Math.random() - 1.5) * 0.5;
      b.z = everywhere ? Math.floor(rand(1, bodies.length + 1)) : zTop++;
      zTop = Math.max(zTop, b.z + 1);
    });
  }

  /* ---------- 兩種擺法 ---------- */

  function clearPlanks() {
    for (const p of planks) p.remove();
    planks = [];
  }

  function layoutTidy() {
    const g = tidyGrid();
    const list = shelfOrder();
    const rows = Math.ceil(list.length / g.cols);
    setTableHeight(g.top + rows * g.rowH + 110);
    list.forEach((b, i) => {
      b.tx = g.gapX + (i % g.cols) * (bw + g.gapX) + bw / 2;
      b.ty = g.top + Math.floor(i / g.cols) * g.rowH + bh / 2;
      b.tr = 0; b.settle = false;
      b.vx = b.vy = b.vr = 0;
    });
    clearPlanks();
    for (let r = 0; r < rows; r++) {
      const p = document.createElement("div");
      p.className = "plank";
      p.style.top = (g.top + r * g.rowH + bh + 3) + "px";
      table.insertBefore(p, table.firstChild);
      planks.push(p);
    }
  }

  function rememberMess() {
    for (const b of bodies) {
      if (b.tx == null) { b.mx = b.x; b.my = b.y; b.mr = b.r; }
    }
  }

  function setMode(next, quiet) {
    if (mode === "mess") rememberMess();
    mode = next;
    document.body.classList.toggle("tidy", mode === "tidy");
    modeBtn.textContent = mode === "tidy" ? "攤在桌上" : "排上書櫃";
    tossBtn.hidden = mode === "tidy";
    if (mode === "tidy") {
      layoutTidy();
    } else {
      clearPlanks();
      let need = messHeight();
      for (const b of bodies) need = Math.max(need, b.my + bh);
      setTableHeight(need);
      for (const b of bodies) { b.tx = wallX(b.mx); b.ty = wallY(b.my); b.tr = b.mr; b.settle = true; b.found = false; }
    }
    if (quiet) {
      for (const b of bodies) {
        if (b.tx == null) continue;
        b.x = b.tx; b.y = b.ty; b.r = b.tr; b.dirty = true;
        if (b.settle) { b.tx = b.ty = null; b.settle = false; }
      }
    }
    if (finding) applyFind();
    saveSoon();
    wake();
  }

  function toss() {
    if (mode !== "mess") return;
    for (const b of bodies) {
      if (b.tx != null) continue;
      const a = rand(0, Math.PI * 2), sp = rand(700, 1900);
      b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; b.vr = rand(-7, 7);
    }
    wake();
  }

  /* ---------- 找書 ---------- */

  function matches(b, q) {
    if (String(b.item.title || "").toLowerCase().indexOf(q) >= 0) return true;
    return false;
  }

  function applyFind() {
    const q = finding;
    document.body.classList.toggle("finding", !!q);
    const hits = [];
    for (const b of bodies) {
      const hit = !!q && matches(b, q);
      b.el.classList.toggle("hit", hit);
      if (hit) hits.push(b);
    }
    if (mode === "tidy") {
      if (hits.length) { cam = clamp(hits[0].ty - Hv * 0.35, 0, H - Hv); camV = 0; }
      wake();
      return;
    }
    const show = hits.slice(0, 9);
    const cols = Math.min(3, show.length) || 1;
    for (const b of bodies) {
      const i = show.indexOf(b);
      if (i >= 0) {
        if (b.tx == null) { b.mx = b.x; b.my = b.y; b.mr = b.r; }
        b.tx = (W * ((i % cols) + 1)) / (cols + 1);
        b.ty = cam + 76 + bh / 2 + Math.floor(i / cols) * (bh + 22);
        b.tr = (((i * 37) % 11) - 5) * 0.018;
        b.settle = false;
        b.vx = b.vy = b.vr = 0;
        b.z = zTop++;
        b.found = true;
      } else if (b.found) {
        b.found = false;
        b.tx = b.mx; b.ty = b.my; b.tr = b.mr; b.settle = true;
      }
    }
    wake();
  }

  /* ---------- 物理 ---------- */

  function wake() {
    if (running) return;
    running = true;
    lastT = performance.now();
    requestAnimationFrame(frame);
  }

  function nudgeFrom(m, speed) {
    const reach = bw * 0.62;
    const now = performance.now();
    for (const o of bodies) {
      if (o === m || o.held || o.tx != null) continue;
      const dx = o.x - m.x, dy = o.y - m.y;
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
      const d = Math.hypot(dx, dy);
      if (d > reach || now - o.nudgeT < 220) continue;
      o.nudgeT = now;
      const nx = d > 0.5 ? dx / d : rand(-1, 1), ny = d > 0.5 ? dy / d : rand(-1, 1);
      o.vx += nx * speed * 0.3 + m.vx * 0.28;
      o.vy += ny * speed * 0.3 + m.vy * 0.28;
      o.vr += rand(-2.2, 2.2);
      m.vx *= 0.72;
      m.vy *= 0.72;
    }
  }

  function holdAt(b, px, py) {
    const c = Math.cos(b.r), s = Math.sin(b.r);
    b.x = px - (ptr.gx * c - ptr.gy * s);
    b.y = py + cam - (ptr.gx * s + ptr.gy * c);
    b.dirty = true;
  }

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    let alive = false;

    if (ptr.body && ptr.body.held) {
      const b = ptr.body;
      const edge = ptr.y < 80 ? -(80 - ptr.y) : ptr.y > Hv - 120 ? ptr.y - (Hv - 120) : 0;
      if (edge) cam = clamp(cam + edge * 9 * dt, 0, H - Hv);
      const c = Math.cos(b.r), s = Math.sin(b.r);
      const gx = ptr.gx * c - ptr.gy * s, gy = ptr.gx * s + ptr.gy * c;
      b.vr += ((gx * ptr.vy - gy * ptr.vx) / (bw * bw)) * 10 * dt;
      b.vr = clamp(b.vr * Math.exp(-dt * HELD_SPIN_FRICTION), -8, 8);
      b.r += b.vr * dt;
      holdAt(b, ptr.x, ptr.y);
      ptr.vx *= Math.exp(-dt * 12);
      ptr.vy *= Math.exp(-dt * 12);
      alive = true;
    }

    if (!ptr.pan && Math.abs(camV) > 4) {
      cam += camV * dt;
      camV *= Math.exp(-dt * 3.2);
      if (cam < 0 || cam > H - Hv) { cam = clamp(cam, 0, H - Hv); camV = 0; }
      alive = true;
    }

    const k = 1 - Math.exp(-dt * 9);
    for (const b of bodies) {
      if (b.held) { if (b.dirty) paint(b); continue; }
      if (b.tx != null) {
        const dx = b.tx - b.x, dy = b.ty - b.y, dr = b.tr - b.r;
        if (Math.abs(dx) < 0.4 && Math.abs(dy) < 0.4 && Math.abs(dr) < 0.004) {
          if (b.x !== b.tx || b.y !== b.ty || b.r !== b.tr) { b.x = b.tx; b.y = b.ty; b.r = b.tr; b.dirty = true; }
          if (b.settle) { b.tx = b.ty = null; b.settle = false; }
        } else {
          b.x += dx * k; b.y += dy * k; b.r += dr * k;
          b.dirty = true;
          alive = true;
        }
      } else {
        const sp = Math.hypot(b.vx, b.vy);
        if (sp > 6 || Math.abs(b.vr) > 0.05) {
          b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.vr * dt;
          const f = Math.exp(-dt * FRICTION);
          b.vx *= f; b.vy *= f; b.vr *= Math.exp(-dt * SPIN_FRICTION);
          const wx = wallX(b.x), wy = wallY(b.y);
          if (wx !== b.x) { b.x = wx; b.vx = -b.vx * BOUNCE; b.vr *= 0.6; }
          if (wy !== b.y) { b.y = wy; b.vy = -b.vy * BOUNCE; b.vr *= 0.6; }
          if (sp > 90) nudgeFrom(b, sp);
          b.dirty = true;
          alive = true;
        } else if (b.vx || b.vy || b.vr) {
          b.vx = b.vy = b.vr = 0;
          b.mx = b.x; b.my = b.y; b.mr = b.r;
          saveSoon();
        }
      }
      if (b.dirty) paint(b);
    }

    table.style.transform = "translate3d(0," + (-cam).toFixed(1) + "px,0)";

    if (alive || ptr.id != null) requestAnimationFrame(frame);
    else running = false;
  }

  /* ---------- 手指 ---------- */

  desk.addEventListener("pointerdown", (e) => {
    // A first finger landing while an old press is still on the books means its release was lost.
    if (ptr.id != null && e.isPrimary && performance.now() - ptr.t > 1500) { clearHold(); ptr.id = null; ptr.body = null; ptr.pan = false; }
    if (ptr.id != null || (e.pointerType === "mouse" && e.button !== 0)) return;
    if (document.activeElement === findInput) findInput.blur();
    ptr.id = e.pointerId;
    ptr.x = ptr.sx = e.clientX;
    ptr.y = ptr.sy = e.clientY;
    ptr.t = ptr.st = performance.now();
    ptr.vx = ptr.vy = 0;
    ptr.moved = false;
    ptr.pan = false;
    camV = 0;
    const el = e.target && e.target.closest ? e.target.closest(".bk") : null;
    const b = el ? el.__body : null;
    ptr.body = b || null;
    clearHold();
    if (!b && mode === "mess" && !choosing) {
      holdTimer = setTimeout(() => {
        holdTimer = 0;
        if (ptr.id != null && !ptr.moved) toss();
      }, HOLD_MS);
    }
    if (b && !choosing && canHold()) {
      holdTimer = setTimeout(() => {
        holdTimer = 0;
        if (ptr.id == null || ptr.moved || ptr.body !== b) return;
        // This press is over as far as the desk goes. The menu opens under the finger and the phone
        // may never report the release to the desk; waiting for it left the desk deaf to every later touch.
        const spent = ptr.id;
        ptr.id = null;
        ptr.body = null;
        ptr.pan = false;
        try { desk.releasePointerCapture(spent); } catch (err) {}
        opts.onHold(b.item, b.el);
      }, HOLD_MS);
    }
    if (b && !b.item.series && opts.onPress) opts.onPress(b.id);
    if (b && b.item.series) api.covers.add(b.item.vols.map(fanCover), true);   // the fan may open: its covers first
    if (b && mode === "mess" && b.tx == null) {
      b.vx = b.vy = 0;
      const dx = e.clientX - b.x, dy = e.clientY + cam - b.y;
      const c = Math.cos(-b.r), s = Math.sin(-b.r);
      ptr.gx = dx * c - dy * s;
      ptr.gy = dx * s + dy * c;
    }
    try { desk.setPointerCapture(e.pointerId); } catch (err) {}
    wake();
  });

  desk.addEventListener("pointermove", (e) => {
    if (e.pointerId !== ptr.id) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - ptr.t) / 1000);
    const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
    ptr.vx = ptr.vx * 0.55 + (dx / dt) * 0.45;
    ptr.vy = ptr.vy * 0.55 + (dy / dt) * 0.45;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = now;
    if (!ptr.moved && Math.hypot(ptr.x - ptr.sx, ptr.y - ptr.sy) > TAP_MOVE) {
      ptr.moved = true;
      clearHold();
      const b = ptr.body;
      if (b && mode === "mess" && b.tx == null) {
        b.held = true;
        b.z = zTop++;
        b.el.classList.add("held");
      } else {
        ptr.pan = true;
      }
    }
    if (ptr.pan) cam = clamp(cam - dy, 0, H - Hv);
  });

  function endPointer(e, cancelled) {
    if (e.pointerId !== ptr.id) return;
    clearHold();
    const b = ptr.body;
    const quick = performance.now() - ptr.st < TAP_MS;
    const stale = performance.now() - ptr.t > 90;
    if (b && b.held) {
      b.held = false;
      b.el.classList.remove("held");
      b.vx = stale ? 0 : clamp(ptr.vx, -3200, 3200);
      b.vy = stale ? 0 : clamp(ptr.vy, -3200, 3200);
      b.mx = b.x; b.my = b.y; b.mr = b.r;
      b.dirty = true;
      saveSoon();
    } else if (ptr.pan) {
      camV = stale ? 0 : clamp(-ptr.vy, -4200, 4200);
    } else if (b && !ptr.moved && quick && !cancelled) {
      pick(b);
    }
    ptr.id = null;
    ptr.body = null;
    ptr.pan = false;
    wake();
  }
  desk.addEventListener("pointerup", (e) => endPointer(e, false));
  desk.addEventListener("pointercancel", (e) => endPointer(e, true));
  desk.addEventListener("wheel", (e) => {
    e.preventDefault();
    cam = clamp(cam + e.deltaY, 0, H - Hv);
    camV = 0;
    wake();
  }, { passive: false });

  /* ---------- 拿起來 ---------- */

  function pick(b) {
    if (choosing) {
      const give = choosing;
      choosing = null;
      document.body.classList.remove("choosing");
      give(b.item);
      return;
    }
    if (mode === "mess") { b.z = zTop++; b.dirty = true; saveSoon(); }
    if (b.item.series) openFan(b);
    else opts.onOpen(b.id, b.el);
  }

  /** Manga is bound on the right. A library that does not say so at all: series are taken to be manga. */
  let tellsSide = false;
  const isRtl = (id) => (tellsSide ? !!lib.books[id].rtl : !!seriesOf(id));
  const seriesOf = (id) => Object.keys(lib.series).find((sid) => lib.series[sid].vols.indexOf(id) >= 0) || "";

  function infoOf(id) {
    const book = lib.books[id] || {};
    const sid = seriesOf(id);
    const at = sid ? lib.series[sid].vols.indexOf(id) : 0;
    return {
      title: book.t || "", vol: book.v, pages: book.n, rtl: isRtl(id),
      cover: api.DEMO ? api.demoCover(id) : fanCover(id),
      sharp: api.DEMO ? "" : api.coverUrl(id, book.cr || 0, 480),
      paint: "hsl(" + HUES[at % HUES.length] + " 40% 38%)",
    };
  }

  const fromMiddle = (x, y) => ({ x: x - window.innerWidth / 2, y: y - window.innerHeight / 2, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1 });

  /** Where a cover lies on the screen, in the terms book3d uses. */
  function spotOf(el) {
    const box = el.getBoundingClientRect();
    const b = el.__body;
    const pose = fromMiddle(box.left + box.width / 2, box.top + box.height / 2);
    if (b) pose.rz = (b.r * 180) / Math.PI;
    return { pose: pose, w: b ? bw : el.offsetWidth, h: b ? bh : el.offsetHeight };
  }

  /** Pick this book up from wherever it was tapped; the reader opens it once its first page is here. */
  function lift(id, fromEl) {
    if (walk.isOpen() && walk.current() === id) {
      const held = liftBook(infoOf(id), walk.pose());
      walk.lend(true);
      return held;
    }
    const info = infoOf(id);
    const img = fromEl && fromEl.querySelector("img");
    if (img && img.complete && img.naturalWidth) info.cover = img.currentSrc || img.src;   // already on the phone
    return liftBook(info, spotOf(fromEl));
  }

  /** The next volume comes in from the side it is waiting on. */
  function liftNext(id) {
    if (!lib.books[id]) return null;
    const pose = fromMiddle(window.innerWidth * 1.2, window.innerHeight * 0.46);
    pose.rz = 9;
    return liftBook(infoOf(id), { pose: pose, w: bw * 1.4, h: bh * 1.4 });
  }

  /** The reader is done with this book: close it and put it back where it is kept. */
  function putBack(id, shot) {
    if (!lib.books[id]) { walk.lend(false); return; }
    let home = null;
    if (walk.isOpen()) {
      walk.stand(id);
      if (walk.current() === id) home = walk.pose();
      walk.lend(!!home && !!shot);
    } else if (!fan.hidden) {
      const cell = Array.from(fanGrid.children).find((c) => c.dataset.id === id);
      if (cell) home = spotOf(cell);
    } else {
      const b = bodies.find((x) => idsOf(x.item).indexOf(id) >= 0);
      if (b && b.y - cam > -bh && b.y - cam < Hv + bh) home = spotOf(b.el);
    }
    shutBook(infoOf(id), shot, home, () => walk.lend(false));
  }

  /* ---------- 一疊攤開 ---------- */

  function nextUp(vols) {
    const reading = vols.find((id) => lib.books[id].p && !lib.books[id].p[1]);
    if (reading) return reading;
    let last = -1;
    vols.forEach((id, i) => { if (lib.books[id].p && lib.books[id].p[1]) last = i; });
    if (last >= 0 && last + 1 < vols.length) return vols[last + 1];
    return "";
  }

  /** The cover a fan cell shows; the warmer fetches exactly this address so the cell finds it cached. */
  function fanCover(id) {
    const book = lib.books[id];
    return api.coverUrl(id, book ? book.cr : 0, 320);
  }

  /** Every stack's covers, the stacks read most recently first. */
  function warmFans() {
    if (api.DEMO || !lib) return;
    const last = (sid) => Math.max(0, ...lib.series[sid].vols.map((id) => (lib.books[id] && lib.books[id].p ? lib.books[id].p[2] || 0 : 0)));
    const sids = Object.keys(lib.series).sort((a, b) => last(b) - last(a));
    api.covers.add([].concat(...sids.map((sid) => lib.series[sid].vols.map(fanCover))));
  }

  let view = "one";
  try { if (localStorage.getItem(VIEW_KEY) === "all") view = "all"; } catch (e) {}

  /** Built here, not in the page: a shell cached on a phone gets it too. */
  const fanSub = document.createElement("small");
  const viewBtn = document.createElement("button");
  viewBtn.type = "button";
  viewBtn.className = "ins-icon desk-view";
  viewBtn.innerHTML = '<span class="ins-ring"></span><span class="ins-face"></span>';
  fan.appendChild(viewBtn);
  const VIEW_ICON = {
    all: '<rect x="4.5" y="4" width="6" height="7.2" rx="1"/><rect x="13.5" y="4" width="6" height="7.2" rx="1"/><rect x="4.5" y="13.2" width="6" height="7.2" rx="1"/><rect x="13.5" y="13.2" width="6" height="7.2" rx="1"/>',
    one: '<rect x="7.5" y="4" width="9" height="16" rx="1.2"/><path d="M4.2 7v10M19.8 7v10"/>',
  };

  function setTitle(name, sub) {
    fanTitle.textContent = name || "";
    fanSub.textContent = sub || "";
    fanTitle.appendChild(fanSub);
  }

  function paintView() {
    const other = view === "one" ? "all" : "one";
    viewBtn.querySelector(".ins-face").innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">' + VIEW_ICON[other] + "</svg>";
    const say = other === "all" ? "全部攤開" : "一本一本看";
    viewBtn.setAttribute("aria-label", say);
    viewBtn.title = say;
    viewBtn.hidden = !fanFor || fanFor.item.vols.length < 2;
  }

  viewBtn.addEventListener("click", () => {
    if (!fanFor) return;
    const at = view === "one" ? walk.current() : "";
    view = view === "one" ? "all" : "one";
    try { localStorage.setItem(VIEW_KEY, view); } catch (e) {}
    openFan(fanFor, at);
  });

  const walk = createCarousel(fan, {
    info: infoOf,
    load: (img, src) => api.loadImage(img, src),
    title(id) {
      const vols = fanFor ? fanFor.item.vols : [id];
      const done = vols.filter((v) => lib.books[v].p && lib.books[v].p[1]).length;
      setTitle(lib.books[id].t, "共 " + vols.length + " 本" + (done ? "・看完 " + done + " 本" : ""));
    },
    label(id) {
      if (prep[id] != null) return { big: prep[id] + "%", small: "還在準備中" };
      const book = lib.books[id];
      if (!book.p) return { big: "還沒看", small: book.n ? "共 " + book.n + " 頁" : "" };
      return book.p[1] ? { big: "已閱讀", small: "可以再看一次" } : { big: percent(book), small: "閱讀進度" };
    },
    paintMark(el, id) {
      paintNew(el, [id]);
      const up = fanFor && nextUp(fanFor.item.vols) === id;
      let flag = el.querySelector(".fan-flag");
      if (!up) { if (flag) flag.remove(); return; }
      if (flag) return;
      flag = document.createElement("span");
      flag.className = "fan-flag";
      flag.textContent = "接著看";
      el.appendChild(flag);
    },
    open: (id) => opts.onOpen(id, null),
    settle: (id) => { if (opts.onPress && prep[id] == null) opts.onPress(id); },
    hold(id) { if (canHold() && fanFor) opts.onHold({ id: id, series: false, title: lib.books[id].t, vols: null, stack: fanFor.item }, null); },
    close: () => closeFan(),
  });

  /** Where the stack lies now, for the books to come out of and go back into. */
  function stackSpot(b) {
    const s = spotOf(b.el);
    return { x: s.pose.x, y: s.pose.y, w: s.w, rz: s.pose.rz };
  }

  /** at: the volume to stand on; without it, the one to read next. Refreshing an open stack stays put. */
  function openFan(b, at) {
    const again = !fan.hidden && fanFor === b && fan.classList.contains("open");
    const stand = at || (again && walk.isOpen() ? walk.current() : "");
    fanFor = b;
    fan.classList.toggle("one", view === "one");
    paintView();
    if (view === "one") {
      fanGrid.textContent = "";
      fan.hidden = false;
      fan.classList.add("open");
      const vols = b.item.vols;
      if (again && !at && walk.holds(vols)) { walk.refresh(); return; }
      const id = vols.indexOf(stand) >= 0 ? stand : nextUp(vols) || vols[0];
      walk.open(vols, vols.indexOf(id), again ? null : stackSpot(b));
      return;
    }
    walk.hide();
    openGrid(b);
  }

  function openGrid(b) {
    const box = b.el.getBoundingClientRect();
    const ox = box.left + box.width / 2, oy = box.top + box.height / 2;
    setTitle(b.item.title);
    fanGrid.textContent = "";
    fan.hidden = false;
    fan.classList.remove("open");
    const upNext = nextUp(b.item.vols);
    let upCell = null;
    b.item.vols.forEach((id, i) => {
      const book = lib.books[id];
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "fan-bk" + (id === upNext ? " up-next" : "");
      const img = document.createElement("img");
      img.alt = "";
      img.fetchPriority = i < 12 ? "high" : "low";
      api.loadImage(img, api.DEMO ? api.demoCover(id) : fanCover(id));
      cell.appendChild(img);
      addTag(cell, book.v != null ? String(book.v) : "", false);
      addTag(cell, percent(book), true);
      cell.dataset.id = id;
      paintPrep(cell, [id]);
      paintNew(cell, [id]);
      if (id === upNext) {
        upCell = cell;
        const flag = document.createElement("span");
        flag.className = "fan-flag";
        flag.textContent = "接著看";
        cell.appendChild(flag);
      }
      cell.style.setProperty("--fd", Math.min(i * 16, 420) + "ms");
      cell.style.setProperty("--rest", ((((i * 53) % 7) - 3) * 0.45) + "deg");
      let cellHold = 0, heldOpen = false, downX = 0, downY = 0;
      const stopHold = () => { clearTimeout(cellHold); cellHold = 0; };
      cell.addEventListener("pointerdown", (e) => {
        if (opts.onPress) opts.onPress(id);
        heldOpen = false;
        downX = e.clientX; downY = e.clientY;
        stopHold();
        if (!canHold()) return;
        cellHold = setTimeout(() => {
          cellHold = 0;
          heldOpen = true; // the click that follows the release must not open the book
          opts.onHold({ id: id, series: false, title: book.t, vols: null, stack: b.item }, cell);
        }, HOLD_MS);
      });
      cell.addEventListener("pointermove", (e) => { if (Math.hypot(e.clientX - downX, e.clientY - downY) > TAP_MOVE) stopHold(); });
      ["pointerup", "pointercancel", "pointerleave"].forEach((n) => cell.addEventListener(n, stopHold));
      cell.addEventListener("click", () => {
        if (heldOpen) { heldOpen = false; return; }
        opts.onOpen(id, cell);
      });
      fanGrid.appendChild(cell);
    });
    if (upNext && opts.onPress) opts.onPress(upNext);
    fanGrid.scrollTop = 0;
    if (upCell) upCell.scrollIntoView({ block: "center" });
    for (const cell of fanGrid.children) {
      const r = cell.getBoundingClientRect();
      cell.style.setProperty("--fx", (ox - (r.left + r.width / 2)).toFixed(1) + "px");
      cell.style.setProperty("--fy", (oy - (r.top + r.height / 2)).toFixed(1) + "px");
      cell.style.setProperty("--fr", rand(-25, 25).toFixed(1) + "deg");
    }
    void fanGrid.offsetWidth;
    requestAnimationFrame(() => fan.classList.add("open"));
  }

  function closeFan() {
    if (fan.hidden) return;
    const b = fanFor;
    fanFor = null;
    fan.classList.remove("open");
    if (walk.isOpen()) {
      walk.close(b && bodies.indexOf(b) >= 0 ? stackSpot(b) : null, () => { if (!fan.classList.contains("open")) fan.hidden = true; });
      return;
    }
    setTimeout(() => {
      if (!fan.classList.contains("open")) { fan.hidden = true; fanGrid.textContent = ""; }
    }, 260);
  }

  document.getElementById("fanBack").addEventListener("click", closeFan);
  document.getElementById("fanDim").addEventListener("click", closeFan);
  fanGrid.addEventListener("click", (e) => { if (e.target === fanGrid) closeFan(); });
  document.addEventListener("keydown", (e) => {
    if (fan.hidden || (opts.isReading && opts.isReading()) || document.querySelector(".batch-tag-mask:not([hidden])")) return;
    if (e.key === "Escape") { closeFan(); return; }
    if (!walk.isOpen()) return;
    if (e.key === "ArrowLeft") walk.go(-1);
    else if (e.key === "ArrowRight") walk.go(1);
    else if (e.key === "Enter" && document.activeElement === document.body) opts.onOpen(walk.current(), null);
  });

  /* ---------- 按鈕 ---------- */

  modeBtn.addEventListener("click", () => setMode(mode === "tidy" ? "mess" : "tidy"));
  tossBtn.addEventListener("click", toss);
  let findTimer = 0;
  findInput.addEventListener("input", () => {
    clearTimeout(findTimer);
    findTimer = setTimeout(() => {
      finding = findInput.value.trim().toLowerCase();
      applyFind();
    }, 140);
  });
  findInput.addEventListener("keydown", (e) => { if (e.key === "Enter") findInput.blur(); });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!bodies.length) return;
      walk.resize();
      const oldW = W, oldBw = bw;
      if (mode === "mess") rememberMess();
      measure();
      if (Math.abs(oldW - W) < 2) { setTableHeight(H); wake(); return; }
      for (const b of bodies) {
        b.mx = (b.mx / oldW) * W; b.my = (b.my / oldBw) * bw;
        b.el.style.width = bw + "px"; b.el.style.height = bh + "px";
      }
      setMode(mode, true);
    }, 150);
  });

  /* ---------- 對外 ---------- */

  function load(library) {
    lib = library;
    tellsSide = Object.values(lib.books).some((x) => x.rtl != null);
    readPrep(library);
    measure();
    const local = loadLocal();
    const remote = lib.desk && lib.desk.pos ? { at: Number(lib.desk_at || 0), mode: lib.desk.mode === "tidy" ? "tidy" : "mess", pos: lib.desk.pos } : null;
    const saved = remote && remote.at >= local.at ? remote : local;
    bodies = lib.top.map(makeBody);
    place(saved);
    mode = "mess";
    setMode(saved.mode, true);
    wake();
    setTimeout(warmFans, 2500);   // after the desk's own covers have come in
  }

  /** New numbers after reading; books that arrived since last time drop onto the part of the desk in view. */
  function refresh(library) {
    lib = library;
    tellsSide = Object.values(lib.books).some((x) => x.rtl != null);
    readPrep(library);
    const have = new Map(bodies.map((b) => [b.id, b]));
    const fresh = [];
    lib.top.forEach((id, index) => {
      const b = have.get(String(id));
      if (b) {
        b.item = itemOf(id);
        b.order = index;
        paintTags(b);
        paintPrep(b.el, idsOf(b.item));
        have.delete(String(id));
      } else {
        const nb = makeBody(id, index);
        bodies.push(nb);
        fresh.push(nb);
      }
    });
    for (const gone of have.values()) {
      gone.el.remove();
      bodies.splice(bodies.indexOf(gone), 1);
    }
    if (fresh.length) {
      scatterFresh(fresh, false);
      for (const b of fresh) { b.mx = wallX(b.mx); b.my = wallY(b.my); b.x = b.mx; b.y = b.my - 60; b.r = b.mr; b.tx = b.mx; b.ty = b.my; b.tr = b.mr; b.settle = true; }
    }
    if (mode === "tidy") layoutTidy();
    if (fanFor && bodies.indexOf(fanFor) >= 0 && !fan.hidden) openFan(fanFor);
    wake();
  }

  /** The next book tapped goes to fn instead of opening; choose(null) calls it off. */
  function choose(fn) {
    choosing = fn || null;
    document.body.classList.toggle("choosing", !!choosing);
    if (choosing) closeFan();
  }

  return { setSort: setSort, sort: () => sort, setPrep: setPrep, prep: (id) => (prep[id] != null ? prep[id] : null), setPersonal: (on) => { if (bodies.length && (mode === "mess") !== !!on) setMode(on ? "mess" : "tidy"); }, load: load, refresh: refresh, lift: lift, liftNext: liftNext, putBack: putBack, walk: walk, closeFan: closeFan, choose: choose, state: () => ({ mode: mode, cam: cam, H: H, W: W, running: running, n: bodies.length }), bodies: () => bodies };
}
