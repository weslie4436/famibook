/* 一套書一本一本看：中間這本拿在手上，左右滑換下一本，點一下翻開，往下撥放回桌上。 */
import { makeBook, poseCss, heldPose, heldSize, thickness, calm } from "./book3d.js?v=1";
import { createStrip } from "./strip.js?v=1";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a, b, k) => a + (b - a) * k;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const SEEN = 3;          // books kept on each side of the one in the middle
const HOLD_MS = 600;

function div(cls, parent) {
  const n = document.createElement("div");
  n.className = cls;
  parent.appendChild(n);
  return n;
}

/** The cover brought down to a handful of colours. Safari blurs a scaled-up picture far less than Chrome, so do not lean on blur alone. */
function wash(im) {
  let from = im;
  for (const [w, h] of [[48, 68], [8, 11]]) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(from, 0, 0, w, h);
    from = c;
  }
  return from;
}

/**
 * opts: info(id) -> { title, vol, pages, rtl, cover, sharp, paint }, load(img, src), label(id) -> { big, small, flag },
 *       paintMark(el, id), open(id), settle(id), hold(id), close()
 */
export function createCarousel(host, opts) {
  const root = div("wk", host);
  root.hidden = true;
  const ambs = [div("wk-amb", root), div("wk-amb", root)];
  const room = div("wk-room", root);
  const foot = div("wk-foot", root);
  const big = document.createElement("b");
  const small = document.createElement("span");
  const text = div("wk-text", foot);
  text.appendChild(big);
  text.appendChild(small);
  const dock = div("wk-dock", foot);

  let ids = [];
  let pos = 0;             // which volume is in the middle; in between while sliding
  let size = { w: 200, h: 284 };
  let gapX = 200;
  let books = new Map();
  let origin = null;       // where the stack lies on the desk: { x, y, w, rz }
  let out = 0;             // 0 = still in the stack, 1 = laid out
  let drop = 0;            // how far a finger has pulled the row down
  let raf = 0, live = false, shown = -1, ambOn = 0, settleTimer = 0, away = false;

  const strip = createStrip(dock, {
    w: 30, h: 43, gap: 5,
    paint(el, i) {
      const it = opts.info(ids[i]);
      if (it.cover) { const im = document.createElement("img"); im.alt = ""; opts.load(im, it.cover); el.appendChild(im); }
      else el.style.background = it.paint || "#ccc";
    },
    move(p) { cancelAnimationFrame(raf); pos = p; draw(); },
    pick(i) { land(i); },
  });

  /* ---------- 擺放 ---------- */

  function measure() {
    size = heldSize();
    gapX = Math.min(size.w * 1.12, window.innerWidth * 0.5);
  }

  /** The place in the row for a book d steps from the middle. */
  function slot(d, rtl) {
    const held = heldPose(rtl);
    const near = clamp(Math.abs(d), 0, 1);
    const far = Math.max(0, Math.abs(d) - 1);
    const s = 1 - 0.3 * near - 0.06 * far;
    return {
      x: d * gapX - Math.sign(d) * far * gapX * 0.28,
      y: held.y + size.h * 0.09 * near,
      z: -70 * near - 60 * far,
      rx: held.rx, ry: held.ry - d * 9 * (near ? 1 : 0), rz: clamp(d, -1.5, 1.5) * 5,
      sx: s, sy: s,
    };
  }

  function bookAt(i) {
    let b = books.get(i);
    if (b) return b;
    const it = opts.info(ids[i]);
    b = makeBook(Object.assign({}, it, { cover: "" }));
    if (it.cover) b.setCover(it.cover, opts.load);
    b.size(size.w, size.h, thickness(it.pages) * size.w);
    b.rtl = it.rtl;
    b.el.classList.add("wk-book");
    opts.paintMark(b.front, ids[i]);
    room.appendChild(b.el);
    books.set(i, b);
    return b;
  }

  function draw() {
    if (!live) return;
    const lo = Math.max(0, Math.ceil(pos - SEEN)), hi = Math.min(ids.length - 1, Math.floor(pos + SEEN));
    for (const [i, b] of books) if (i < lo || i > hi) { b.el.remove(); books.delete(i); }
    const mid = clamp(Math.round(pos), 0, ids.length - 1);
    for (let i = lo; i <= hi; i++) {
      const b = bookAt(i), d = i - pos;
      let p = slot(d, b.rtl);
      p.y += drop;
      if (out < 1 && origin) {     // on the way from the stack to the row, the middle one first
        const k = easeOut(clamp(out * 1.35 - Math.abs(i - mid) * 0.12, 0, 1));
        const s = origin.w / size.w;
        p = { x: mix(origin.x, p.x, k), y: mix(origin.y, p.y, k), z: mix(0, p.z, k), rx: p.rx * k, ry: p.ry * k, rz: mix(origin.rz, p.rz, k), sx: mix(s, p.sx, k), sy: mix(s, p.sy, k) };
      }
      b.el.style.transform = poseCss(p);
      b.el.style.zIndex = String(50 - Math.round(Math.abs(d) * 4));
      b.el.style.visibility = away && i === mid ? "hidden" : "";
      b.el.classList.toggle("is-mid", i === mid);
    }
    strip.place(pos);
    if (mid !== shown) { shown = mid; tell(); }
    const between = Math.min(1, Math.abs(pos - mid) * 2.4);
    text.style.opacity = (out < 1 ? out : 1 - between).toFixed(2);
    root.style.setProperty("--out", (out * (1 - clamp(drop / 420, 0, 0.8))).toFixed(3));
  }

  /** Words and colours for the book now in the middle. */
  function tell() {
    const id = ids[shown];
    if (id == null) return;
    const l = opts.label(id);
    big.textContent = l.big;
    small.textContent = l.small;
    opts.title(id);
    const it = opts.info(id);
    ambOn = 1 - ambOn;
    const next = ambs[ambOn], last = ambs[1 - ambOn];
    next.textContent = "";
    if (it.cover) {
      const im = new Image();
      im.onload = () => {
        if (shown !== ids.indexOf(id)) return;
        next.textContent = "";
        next.appendChild(wash(im));
        next.classList.add("is-on");
        last.classList.remove("is-on");
      };
      opts.load(im, it.cover);
    } else {
      next.style.background = it.paint || "";
      next.classList.add("is-on");
      last.classList.remove("is-on");
    }
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const b = books.get(shown);
      if (!live || !b || ids[shown] !== id) return;
      if (it.sharp && !b.sharp) { b.sharp = true; b.setCover(it.sharp, opts.load); }
      opts.settle(id);
    }, 320);
  }

  function run(ms, step, done) {
    cancelAnimationFrame(raf);
    if (calm()) ms = 1;
    const t0 = performance.now();
    const tick = (now) => {
      const k = clamp((now - t0) / ms, 0, 1);
      step(k);
      draw();
      if (k < 1) raf = requestAnimationFrame(tick);
      else if (done) done();
    };
    raf = requestAnimationFrame(tick);
  }

  function land(i, ms) {
    const from = pos, d0 = drop, to = clamp(i, 0, ids.length - 1);
    if (Math.abs(to - from) < 0.002 && !d0) { pos = to; draw(); return; }
    run(ms || clamp(200 + Math.abs(to - from) * 90, 200, 460), (k) => { pos = mix(from, to, easeOut(k)); drop = d0 * (1 - easeOut(k)); });
  }

  /* ---------- 手指 ---------- */

  const g = { id: null, x: 0, y: 0, sx: 0, sy: 0, t: 0, st: 0, vx: 0, vy: 0, mode: "", hold: 0 };
  room.addEventListener("pointerdown", (e) => {
    if (!live || out < 1 || away || g.id != null || (e.pointerType === "mouse" && e.button !== 0)) return;
    cancelAnimationFrame(raf);
    g.id = e.pointerId;
    g.x = g.sx = e.clientX;
    g.y = g.sy = e.clientY;
    g.t = g.st = performance.now();
    g.vx = g.vy = 0;
    g.mode = "";
    g.caught = Math.abs(pos - Math.round(pos)) > 0.02;   // a finger that stops a sliding row is not a tap on a book
    clearTimeout(g.hold);
    if (!g.caught && overMid(e.clientX)) {
      const id = e.pointerId;
      // On a busy phone the timer can come before moves that are already waiting: let those through first.
      const ripe = () => {
        if (g.id !== id || g.mode) return;
        g.id = null;
        opts.hold(ids[Math.round(pos)]);
      };
      g.hold = setTimeout(() => { g.hold = setTimeout(ripe, 60); }, HOLD_MS - 60);
    }
    try { room.setPointerCapture(e.pointerId); } catch (err) {}
  });
  room.addEventListener("pointermove", (e) => {
    if (e.pointerId !== g.id) return;
    const now = performance.now(), dt = Math.max(4, now - g.t);
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    const mx = e.clientX - g.sx, my = e.clientY - g.sy;
    if (!g.mode) {
      if (Math.hypot(mx, my) < 8) return;
      clearTimeout(g.hold);
      g.mode = Math.abs(mx) >= Math.abs(my) ? "row" : my > 0 ? "down" : "none";
    }
    g.vx = g.vx * 0.6 + (dx / dt) * 0.4;
    g.vy = g.vy * 0.6 + (dy / dt) * 0.4;
    g.x = e.clientX; g.y = e.clientY; g.t = now;
    if (g.mode === "row") {
      const past = pos < 0 || pos > ids.length - 1;
      pos = clamp(pos - (dx / gapX) * (past ? 0.35 : 1), -0.6, ids.length - 0.4);
      draw();
    } else if (g.mode === "down") {
      drop = Math.max(0, my);
      draw();
    }
  });
  function up(e, off) {
    if (e.pointerId !== g.id) return;
    g.id = null;
    clearTimeout(g.hold);
    const still = performance.now() - g.t > 90;
    if (g.mode === "row") {
      const fling = still ? 0 : (-g.vx * 190) / gapX;
      let to = Math.round(pos + fling);
      const from = Math.round(pos);
      if (!still && to === from && Math.abs(g.vx) > 0.35) to = from + (g.vx < 0 ? 1 : -1) * (Math.sign(pos - from) === (g.vx < 0 ? 1 : -1) || pos === from ? 1 : 0);
      land(clamp(to, from - 6, from + 6));
    } else if (g.mode === "down") {
      if (!off && (drop > 130 || (!still && g.vy > 0.6))) opts.close();
      else land(Math.round(pos));
    } else if (!g.mode && !off && performance.now() - g.st < 450) {
      const mid = Math.round(pos);
      if (g.caught) land(mid);
      else if (overMid(e.clientX)) opts.open(ids[mid]);
      else land(mid + (e.clientX > window.innerWidth / 2 ? 1 : -1));
    } else {
      land(Math.round(pos));
    }
  }
  room.addEventListener("pointerup", (e) => up(e, false));
  room.addEventListener("pointercancel", (e) => up(e, true));
  let wheelAt = 0;
  root.addEventListener("wheel", (e) => {
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 8 || performance.now() - wheelAt < 170) return;
    wheelAt = performance.now();
    land(Math.round(pos) + (d > 0 ? 1 : -1));
  }, { passive: false });

  const overMid = (x) => Math.abs(x - window.innerWidth / 2) < size.w * 0.56;

  /* ---------- 對外 ---------- */

  function open(list, at, from) {
    ids = list.slice();
    books.forEach((b) => b.el.remove());
    books = new Map();
    root.hidden = false;
    live = true;
    away = false;
    measure();
    pos = clamp(at, 0, ids.length - 1);
    drop = 0;
    shown = -1;
    strip.reset(ids.length, false);
    strip.show(true);
    if (from) origin = from;
    if (!from) { out = 1; draw(); return; }
    out = 0;
    run(520, (k) => { out = k; });
  }

  /** Everything back into the stack it came from. */
  function close(from, done) {
    if (!live) { done(); return; }
    if (from) origin = from;
    const o0 = out, d0 = drop;
    clearTimeout(settleTimer);
    clearTimeout(g.hold);
    g.id = null;
    // the row folds from wherever a finger had pulled it to
    run(300, (k) => { out = o0 * (1 - k); drop = d0 * (1 - k); }, () => { hide(); done(); });
  }

  function hide() {
    live = false;
    cancelAnimationFrame(raf);
    clearTimeout(settleTimer);
    strip.show(false);
    strip.reset(0);
    books.forEach((b) => b.el.remove());
    books = new Map();
    ambs.forEach((a) => { a.textContent = ""; a.classList.remove("is-on"); });
    root.hidden = true;
  }

  return {
    open: open,
    close: close,
    hide: hide,
    isOpen: () => live,
    holds: (list) => live && list.length === ids.length && list.every((id, i) => id === ids[i]),
    current: () => ids[Math.round(clamp(pos, 0, ids.length - 1))],
    /** Stand on this volume without sliding (after reading on into the next one). */
    stand(id) { const i = ids.indexOf(id); if (i >= 0 && live) { cancelAnimationFrame(raf); pos = i; out = 1; drop = 0; draw(); } },
    go(step) { land(Math.round(pos) + step); },
    /** The middle book is in the reader's hands: leave its place empty until it comes back. */
    lend(on) { if (away === on) return; away = on; draw(); },
    /** Where the middle book is held, for handing it over. */
    pose() { return { pose: slot(0, opts.info(ids[Math.round(pos)]).rtl), w: size.w, h: size.h }; },
    /** New numbers after reading. */
    refresh() {
      if (!live) return;
      const l = opts.label(ids[shown]);
      big.textContent = l.big;
      small.textContent = l.small;
      for (const [i, b] of books) opts.paintMark(b.front, ids[i]);
    },
    resize() { if (!live) return; measure(); for (const [i, b] of books) b.size(size.w, size.h, thickness(opts.info(ids[i]).pages) * size.w); draw(); },
  };
}
