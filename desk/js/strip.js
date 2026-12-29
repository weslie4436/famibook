/* 一排小圖：現在這一張永遠在中間，手指拖著整排走，點哪張到哪張。選集的小封面和閱讀器的頁面縮圖共用。 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * opts: { w, h, gap, paint(el, i), drop(el) when one leaves, move(pos) while a finger drags it, pick(i) when it lands on one }
 * Only the little pictures in sight exist, so 200 pages cost no more than 12.
 */
export function createStrip(host, opts) {
  const step = opts.w + opts.gap;
  const GROW = 1.16;
  let n = 0, pos = 0, dir = 1, raf = 0, live = false;
  let cells = new Map();
  const g = { id: null, x: 0, sx: 0, t: 0, vx: 0, moved: false, from: 0 };
  host.classList.add("strip");
  host.style.setProperty("--sw", opts.w + "px");
  host.style.setProperty("--sh", opts.h + "px");

  function draw() {
    const W = host.clientWidth;
    if (!W || !live) return;
    const reach = Math.ceil(W / 2 / step) + 1;
    const lo = Math.max(0, Math.floor(pos) - reach), hi = Math.min(n - 1, Math.ceil(pos) + reach);
    for (const [i, el] of cells) if (i < lo || i > hi) { if (opts.drop) opts.drop(el); el.remove(); cells.delete(i); }
    for (let i = lo; i <= hi; i++) {
      let el = cells.get(i);
      if (!el) {
        el = document.createElement("span");
        opts.paint(el, i);
        host.appendChild(el);
        cells.set(i, el);
      }
      const d = i - pos;
      const near = clamp(1 - Math.abs(d), 0, 1);
      // the one in the middle is a little bigger and pushes its neighbours aside
      const x = dir * (d * step + clamp(d, -1, 1) * opts.w * (GROW - 1) * 0.9);
      el.style.transform = "translate3d(" + x.toFixed(1) + "px,0,0) scale(" + (1 + near * (GROW - 1)).toFixed(3) + ")";
      el.classList.toggle("is-on", near > 0.5);
    }
  }

  function glide(to, ms, done) {
    cancelAnimationFrame(raf);
    const from = pos, t0 = performance.now();
    const tick = (now) => {
      const k = clamp((now - t0) / ms, 0, 1);
      pos = from + (to - from) * (1 - Math.pow(1 - k, 3));
      draw();
      if (opts.move && done) opts.move(pos);
      if (k < 1) raf = requestAnimationFrame(tick);
      else if (done) done();
    };
    raf = requestAnimationFrame(tick);
  }

  host.addEventListener("pointerdown", (e) => {
    if (g.id != null || !n) return;
    e.stopPropagation();
    cancelAnimationFrame(raf);
    g.id = e.pointerId;
    g.x = g.sx = e.clientX;
    g.t = performance.now();
    g.vx = 0;
    g.moved = false;
    try { host.setPointerCapture(e.pointerId); } catch (err) {}
  });
  host.addEventListener("pointermove", (e) => {
    if (e.pointerId !== g.id) return;
    const now = performance.now(), dx = e.clientX - g.x;
    if (!g.moved && Math.abs(e.clientX - g.sx) < 6) return;
    g.moved = true;
    g.vx = g.vx * 0.6 + (dx / Math.max(4, now - g.t)) * 0.4;
    g.x = e.clientX;
    g.t = now;
    pos = clamp(pos - (dir * dx) / step, -0.4, n - 0.6);
    draw();
    if (opts.move) opts.move(pos);
  });
  function up(e, off) {
    if (e.pointerId !== g.id) return;
    g.id = null;
    let to;
    if (g.moved) {
      const fling = performance.now() - g.t > 80 ? 0 : (dir * g.vx * 160) / step;
      to = clamp(Math.round(pos - fling), 0, n - 1);
    } else {
      if (off) return;
      const box = host.getBoundingClientRect();
      to = clamp(Math.round(pos + (dir * (e.clientX - box.left - box.width / 2)) / step), 0, n - 1);
    }
    glide(to, clamp(Math.abs(to - pos) * 90, 120, 420), () => opts.pick(to));
  }
  host.addEventListener("pointerup", (e) => up(e, false));
  host.addEventListener("pointercancel", (e) => up(e, true));
  ["click", "touchstart"].forEach((n2) => host.addEventListener(n2, (e) => e.stopPropagation(), { passive: true }));

  return {
    /** A new row of `count`; backwards rows run right to left, like the pages of a manga. */
    reset(count, backwards) {
      cancelAnimationFrame(raf);
      n = count;
      dir = backwards ? -1 : 1;
      cells.forEach((el) => el.remove());
      cells = new Map();
      host.hidden = n < 2;
    },
    place(p) { if (g.id == null) { cancelAnimationFrame(raf); pos = clamp(p, -0.4, Math.max(0, n - 0.6)); draw(); } },
    glide(p) { if (g.id == null) glide(p, 200); },
    /** Off = nothing is drawn or fetched. */
    show(on) { live = on; if (on) draw(); },
    held: () => g.id != null,
    draw: draw,
  };
}
