/* 立體的書：有封面、書背、書口。選集一本一本看、從桌上拿起來、翻開封面、合起來放回去，都用這一本。 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a, b, k) => a + (b - a) * k;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeBoth = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export const calm = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

function part(cls, parent) {
  const n = document.createElement("div");
  n.className = cls;
  if (parent) parent.appendChild(n);
  return n;
}

/** How thick a book of so many pages is, as a share of its width. */
export const thickness = (pages) => clamp((Number(pages) || 180) / 1500, 0.07, 0.2);

/**
 * info: { title, vol, pages, rtl, cover (address), paint (background when there is no cover) }
 * Every face is sized from --w / --h / --t, so the same book can be re-laid at another size without a jump.
 */
export function makeBook(info) {
  const el = part("b3" + (info.rtl ? " rtl" : ""));
  part("b3-back", el);
  part("b3-foot", el);
  part("b3-edge", el);
  const spine = part("b3-spine", el);
  const page = part("b3-page", el);
  const cover = part("b3-cover", el);
  const front = part("b3-front", cover);
  const inner = part("b3-inner", cover);

  const bind = part("b3-bind", spine);
  if (info.vol != null && info.vol !== "") {
    const v = document.createElement("b");
    v.textContent = String(info.vol);
    spine.appendChild(v);
  }
  const name = document.createElement("span");
  name.textContent = info.title || "";
  spine.appendChild(name);

  const flat = document.createElement("p");
  flat.textContent = info.title || "";
  front.appendChild(flat);
  if (info.paint) { front.style.background = info.paint; bind.style.background = info.paint; }
  let shown = null;
  if (info.cover) setCover(info.cover);

  /** The cover picture; a sharper one may replace it later without a blank in between. */
  function setCover(src, load) {
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    img.decoding = "async";
    img.addEventListener("load", () => {
      if (shown && shown !== img) shown.remove();
      shown = img;
      el.classList.add("has-img");
      bind.style.backgroundImage = 'url("' + img.src + '")';
    });
    front.insertBefore(img, (shown || flat).nextSibling);      // over the last picture, under the badges
    if (load) load(img, src); else img.src = src;
  }

  function size(w, h, t) {
    el.style.setProperty("--w", w + "px");
    el.style.setProperty("--h", h + "px");
    el.style.setProperty("--t", t + "px");
  }
  return { el: el, cover: cover, inner: inner, front: front, page: page, setCover: setCover, size: size };
}

/** Where a book is and how it is held. x and y are measured from the middle of the screen. */
export function poseCss(p) {
  return "translate3d(" + p.x.toFixed(2) + "px," + p.y.toFixed(2) + "px," + (p.z || 0).toFixed(2) + "px) rotateX(" + (p.rx || 0).toFixed(2) +
    "deg) rotateY(" + (p.ry || 0).toFixed(2) + "deg) rotateZ(" + (p.rz || 0).toFixed(2) + "deg) scale(" + p.sx.toFixed(4) + "," + p.sy.toFixed(4) + ")";
}

function mixPose(a, b, k) {
  const out = {};
  for (const f of ["x", "y", "z", "rx", "ry", "rz", "sx", "sy"]) out[f] = mix(a[f] || 0, b[f] || 0, k);
  return out;
}

/** How a book is held up to be looked at: the spine side turned a little towards you. */
export const heldPose = (rtl) => ({ x: 0, y: -Math.round(window.innerHeight * 0.05), z: 0, rx: 5, ry: rtl ? -24 : 24, rz: 0, sx: 1, sy: 1 });

/** The size a held book is drawn at on this screen. */
export function heldSize() {
  const W = window.innerWidth, H = window.innerHeight;
  const h = Math.min(H * 0.5, W * 0.56 * 1.42, 480);
  return { w: Math.round(h / 1.42), h: Math.round(h) };
}

/** One frame loop for one movement; finish() jumps to the end. */
function play(ms, step, done) {
  let over = false, raf = 0;
  const t0 = performance.now();
  const end = () => { if (over) return; over = true; cancelAnimationFrame(raf); step(1); if (done) done(); };
  const tick = (now) => {
    if (over) return;
    const k = clamp((now - t0) / ms, 0, 1);
    if (k >= 1) { end(); return; }
    step(k);
    raf = requestAnimationFrame(tick);
  };
  step(0);
  raf = requestAnimationFrame(tick);
  return { finish: end, stop() { over = true; cancelAnimationFrame(raf); } };
}

function makeRoom(theme) {
  const room = part("b3-room", document.body);
  if (theme) room.dataset.theme = theme;
  return room;
}

/** Loose leaves between the cover and the page being read: none at the start of a book, more further in. */
function addLeaves(b, frac) {
  const n = frac <= 0.004 ? 0 : clamp(Math.ceil(frac * 5), 1, 4);
  const out = [];
  for (let i = 0; i < n; i++) {
    const leaf = part("b3-leaf");
    part("b3-paper", leaf);
    const back = part("b3-paper b3-verso", leaf);
    b.el.insertBefore(leaf, b.cover);
    out.push({ el: leaf, back: back });
  }
  return out;
}

const PAGE_DEEP = 2;    // how far under the cover the page lies (same number as .b3-page in desk.css)
const SWING = 0.62;   // the cover's share of the whole opening

function openTo(b, leaves, rtl, k) {
  const way = rtl ? 1 : -1;
  // `off` keeps the stack in order: before turning the later leaf lies deeper, after turning it lies on top.
  const turn = (el, a, off) => {
    el.style.transform = "translateZ(calc(var(--t) / 2 - " + (off * Math.cos(a * Math.PI / 180)).toFixed(2) + "px)) rotateY(" + (way * a).toFixed(2) + "deg)";
  };
  turn(b.cover, easeBoth(clamp(k / SWING, 0, 1)) * 180, 0);
  leaves.forEach((leaf, i) => turn(leaf.el, easeBoth(clamp((k - 0.16 - i * 0.09) / 0.5, 0, 1)) * 180, 0.5 + i * 0.3));
}

/** Lay the book out at the size of the page it opens onto, so the page is sharp when it fills the screen. */
function fitTo(b, pose, was, shot) {
  const t = Math.min(28, thickness(shot.pages) * shot.rect.w);
  b.size(shot.rect.w, shot.rect.h, t);
  pose.sx *= was.w / shot.rect.w;
  pose.sy *= was.h / shot.rect.h;
  return { t: t, open: { x: shot.rect.x + shot.rect.w / 2 - window.innerWidth / 2, y: shot.rect.y + shot.rect.h / 2 - window.innerHeight / 2, z: PAGE_DEEP - t / 2, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1 } };
}

function dressPages(b, leaves, shot) {
  b.page.textContent = "";
  b.page.appendChild(shot.page);
  if (shot.facing) {   // two pages side by side: the other one is on the back of whatever turns last
    const back = leaves.length ? leaves[leaves.length - 1].back : b.inner;
    back.appendChild(shot.facing);
  }
}

/** The turned cover and leaves lie outside the page; let them go softly unless they carry the facing page. */
function fadeLoose(b, leaves, shot, a) {
  if (shot.facing) return;
  b.inner.style.opacity = a;
  leaves.forEach((l) => l.el.childNodes.forEach((n) => { n.style.opacity = a; }));
}

/**
 * Pick a book up: it leaves `from` and is held in the middle until its first page is here.
 * open(shot, done) swings the cover open onto that page; drop() lets it go when there is no page to show.
 */
export function liftBook(info, from) {
  const room = makeRoom("");
  const b = makeBook(info);
  const size = heldSize();
  b.size(size.w, size.h, thickness(info.pages) * size.w);
  room.appendChild(b.el);
  const start = Object.assign({}, from.pose);
  start.sx = from.w / size.w * (from.pose.sx || 1);
  start.sy = from.h / size.h * (from.pose.sy || 1);
  const held = heldPose(info.rtl);
  let pose = start;
  let gone = false;
  const put = (p) => { pose = p; b.el.style.transform = poseCss(p); };
  let act = play(calm() ? 1 : 380, (k) => put(mixPose(start, held, easeOut(k))));

  function away(ms) {
    if (gone) return;
    gone = true;
    act.stop();
    room.style.transition = "opacity " + (ms || 260) + "ms";
    room.style.opacity = "0";
    setTimeout(() => room.remove(), (ms || 260) + 40);
  }

  return {
    drop: () => away(260),
    open(shot, done) {
      if (gone) { done(); return { finish() {} }; }
      act.stop();
      if (calm()) { done(); away(180); return { finish() {} }; }
      room.dataset.theme = shot.theme || "";
      b.el.classList.toggle("rtl", shot.rtl);
      const first = Object.assign({}, pose);
      const fit = fitTo(b, first, size, shot);
      const leaves = addLeaves(b, shot.frac);
      dressPages(b, leaves, shot);
      b.el.classList.add("is-open");
      act = play(560 + leaves.length * 45, (k) => {
        openTo(b, leaves, shot.rtl, k);
        put(mixPose(first, fit.open, easeBoth(clamp((k - 0.06) / 0.94, 0, 1))));
        fadeLoose(b, leaves, shot, clamp((1 - k) / 0.12, 0, 1));
      }, () => {
        done();
        requestAnimationFrame(() => requestAnimationFrame(() => { gone = true; room.remove(); }));   // the real page is painted under it by now
      });
      return act;
    },
  };
}

/** Close the book on the page being read and put it back where it came from. home: { pose, w, h } or null. */
export function shutBook(info, shot, home, done) {
  if (calm() || !shot) { done(); return; }
  const room = makeRoom(shot.theme);
  const veil = part("b3-veil", room);
  veil.style.background = shot.color || "#000";
  const b = makeBook(info);
  b.el.classList.toggle("rtl", shot.rtl);
  room.appendChild(b.el);
  const size = heldSize();
  const end = home ? Object.assign({}, home.pose) : Object.assign(heldPose(shot.rtl), { y: window.innerHeight * 0.7 });
  end.sx = (home ? home.w / size.w : 0.5) * (end.sx || 1);
  end.sy = (home ? home.h / size.h : 0.5) * (end.sy || 1);
  const fit = fitTo(b, end, size, shot);
  const leaves = addLeaves(b, Math.min(0.35, shot.frac));
  dressPages(b, leaves, shot);
  b.el.classList.add("is-open");
  play(460, (k) => {
    openTo(b, leaves, shot.rtl, clamp(1 - k * 1.2, 0, 1));
    b.el.style.transform = poseCss(mixPose(fit.open, end, easeBoth(k)));
    fadeLoose(b, leaves, shot, clamp(k / 0.1, 0, 1));
    veil.style.opacity = clamp(1 - k * 1.8, 0, 1);
    if (!home) room.style.opacity = clamp((1 - k) / 0.4, 0, 1);
  }, () => {
    done();
    room.style.transition = "opacity 90ms";
    room.style.opacity = "0";
    setTimeout(() => room.remove(), 130);
  });
}
