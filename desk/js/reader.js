/* 閱讀器：頁面跟著手指走；直放單頁、橫放雙頁；雙指放大。 */
import * as api from "./api.js?v=11";
import { createFlip, slice } from "./flip.js?v=1";
import { createStrip } from "./strip.js?v=1";
import { calm } from "./book3d.js?v=1";

const PREFS = api.NS + ".reader.v2";
const THEMES = [
  { id: "white", name: "白", color: "#ffffff" },
  { id: "sepia", name: "米", color: "#f1e6cc" },
  { id: "gray", name: "灰", color: "#3a3a3c" },
  { id: "black", name: "黑", color: "#000000" },
];
const TURN_MS = 230;      // one slide
const FLIP_MS = 330;      // one flipped page
const GAP = 18;           // bare strip between two pages while sliding
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function buildLeaves(pages, rtl, autoGutter) {
  const leaves = [];
  pages.forEach((p, i) => {
    const w = p[0], h = p[1];
    if (p[2] === "spread") {
      const cut = clamp(autoGutter && p[3] ? p[3] : Math.floor(w / 2), 1, w - 1);
      const order = rtl ? ["right", "left"] : ["left", "right"];
      for (const crop of order) {
        leaves.push({ page: i, crop: crop, x0: crop === "left" ? 0 : cut, w: crop === "left" ? cut : w - cut, h: h });
      }
    } else {
      leaves.push({ page: i, crop: null, x0: 0, w: w, h: h });
    }
  });
  return leaves;
}

/** A screen is what is on display at once: one leaf, or two side by side. */
export function buildScreens(leaves, double) {
  const screens = [];
  let i = 0;
  while (i < leaves.length) {
    const a = leaves[i], b = leaves[i + 1];
    if (double && b) {
      if (a.crop && b.crop && a.page === b.page) {
        screens.push({ first: i, leaves: [i, i + 1], whole: true });
        i += 2;
        continue;
      }
      const tall = (l) => !l.crop && l.h > l.w;
      if (i > 0 && tall(a) && tall(b)) {
        screens.push({ first: i, leaves: [i, i + 1], whole: false });
        i += 2;
        continue;
      }
    }
    screens.push({ first: i, leaves: [i], whole: false });
    i += 1;
  }
  return screens;
}

/** The page files a book opens on, so they can be fetched before the reader is even on screen. */
export function firstPageUrls(m) {
  if (!m || !m.pages || !m.pages.length) return [];
  const leaf = m.progress && !m.progress.finished ? m.progress.leaf : 0;
  let seen = 0, at = 0;
  for (let i = 0; i < m.pages.length; i++) {
    const n = m.pages[i][2] === "spread" ? 2 : 1;
    if (seen + n > leaf) { at = i; break; }
    seen += n;
  }
  return [at, at + 1].filter((i) => i < m.pages.length).map((i) => api.pageUrl(m.id, i, m.pages[i][4]));
}

export function createReader(opts) {
  const root = document.getElementById("reader");
  const stage = document.getElementById("rdStage");
  const wait = document.getElementById("rdWait");
  // Built here rather than in each room's index.html (home-screen icons keep an old index.html).
  wait.textContent = "";
  wait.className = "rd-wait";
  const waitTrack = document.createElement("span");
  waitTrack.className = "rd-wait-track";
  const waitBar = document.createElement("i");
  waitTrack.appendChild(waitBar);
  const waitPct = document.createElement("b");
  wait.appendChild(waitTrack);
  wait.appendChild(waitPct);
  const title = document.getElementById("rdTitle");
  const slider = document.getElementById("rdSlider");
  const count = document.getElementById("rdCount");
  const peek = document.getElementById("rdPeek");
  const peekBox = document.getElementById("rdPeekBox");
  const peekImg = document.getElementById("rdPeekImg");
  const peekNum = document.getElementById("rdPeekNum");
  const markBtn = document.getElementById("rdMark");
  const setMask = document.getElementById("rdSetMask");
  const endMask = document.getElementById("rdEndMask");
  const themesBox = document.getElementById("rdThemes");
  const doubleSw = document.getElementById("rdDouble");
  const gutterSw = document.getElementById("rdGutter");
  const marksWrap = document.getElementById("rdMarksWrap");
  const marksBox = document.getElementById("rdMarks");

  let panes = Array.from(stage.querySelectorAll(".rd-pane")); // [left, center, right]
  let book = null;
  let leaves = [];
  let screens = [];
  let si = 0;
  let double = false;
  let turning = null;     // the turn under way: { side, set(p), end(), finish() }
  let unfolding = null;   // the cover is swinging open: { finish() }
  let open = false;
  let finished = false;
  let lifted = null;      // the book in hand while its first page is on the way: { open(shot, done), drop() }
  let saveTimer = 0;
  let chromeTimer = 0;
  let waitTimer = 0;
  let loadSeq = 0;
  let prefs = loadPrefs();
  const zoom = { s: 1, x: 0, y: 0 };
  const pts = new Map();
  const drag = { on: false, mode: "", sx: 0, sy: 0, st: 0, x: 0, y: 0, vx: 0, t: 0, dx: 0, pinch0: 0, zs0: 1, zx0: 0, zy0: 0, mx: 0, my: 0, moved: false, page: null };
  let lastTap = { t: 0, x: 0, y: 0 };
  let tapTimer = 0;

  /* ---------- 偏好 ---------- */

  function loadPrefs() {
    const base = { theme: "white", double: true, gutter: true, turn: "flip" };
    try { return Object.assign(base, JSON.parse(localStorage.getItem(PREFS) || "{}") || {}); } catch (e) { return base; }
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (e) {}
    if (!api.DEMO) api.post("/v2/prefs", { prefs: { reader: prefs } }).catch(() => {});
  }

  function adoptServerPrefs(remote) {
    if (remote && typeof remote === "object" && !localStorage.getItem(PREFS)) {
      prefs = Object.assign(prefs, remote);
    }
  }

  // iOS paints the status-bar and home-indicator strips with the page's own colours,
  // so while a book is open the page takes the reader's colour (and gives it back on close).
  let pageTint = null;
  function tintPage(on) {
    const meta = document.querySelector('meta[name="theme-color"]');
    const html = document.documentElement;
    if (on) {
      if (!pageTint) pageTint = { meta: meta ? meta.content : "", html: html.style.background, body: document.body.style.background };
      const color = (THEMES.find((t) => t.id === prefs.theme) || THEMES[0]).color;
      if (meta) meta.content = color;
      html.style.background = color;
      document.body.style.background = color;
    } else if (pageTint) {
      if (meta) meta.content = pageTint.meta;
      html.style.background = pageTint.html;
      document.body.style.background = pageTint.body;
      pageTint = null;
    }
  }

  /* 翻頁的樣子：翻書／滑動 */
  const turnLabel = document.createElement("p");
  turnLabel.className = "sheet-label";
  turnLabel.textContent = "翻頁";
  const turnRow = document.createElement("div");
  turnRow.className = "sort-row";
  [["flip", "翻書"], ["slide", "滑動"]].forEach(([id, name]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.id = id;
    b.textContent = name;
    b.addEventListener("click", () => { prefs.turn = id; paintTurn(); savePrefs(); });
    turnRow.appendChild(b);
  });
  themesBox.parentNode.insertBefore(turnRow, themesBox.nextSibling);
  themesBox.parentNode.insertBefore(turnLabel, turnRow);
  function paintTurn() { turnRow.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.id === prefs.turn)); }

  function applyTheme() {
    root.dataset.theme = prefs.theme;
    if (pageTint) tintPage(true);
    themesBox.querySelectorAll("button").forEach((b) => b.classList.toggle("is-on", b.dataset.id === prefs.theme));
  }

  THEMES.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.dataset.id = t.id;
    b.style.setProperty("--c", t.color);
    b.setAttribute("aria-label", t.name);
    b.textContent = t.name;
    b.addEventListener("click", () => { prefs.theme = t.id; applyTheme(); savePrefs(); });
    themesBox.appendChild(b);
  });

  /* ---------- 排版 ---------- */

  const vw = () => stage.clientWidth;
  const vh = () => stage.clientHeight;
  const leftIndex = () => (book.rtl ? si + 1 : si - 1);
  const rightIndex = () => (book.rtl ? si - 1 : si + 1);
  const curLeaf = () => (screens[si] ? screens[si].first : 0);

  function screenOfLeaf(leaf) {
    for (let i = screens.length - 1; i >= 0; i--) {
      if (screens[i].first <= leaf) return i;
    }
    return 0;
  }

  function wantDouble() {
    return !!prefs.double && vw() > vh() * 1.05;
  }

  function rebuild(keepLeaf) {
    leaves = buildLeaves(book.pages, book.rtl, !!prefs.gutter);
    double = wantDouble();
    screens = buildScreens(leaves, double);
    si = screenOfLeaf(clamp(keepLeaf, 0, leaves.length - 1));
    slider.max = String(leaves.length);
    slider.dir = book.rtl ? "rtl" : "ltr";
    strip.reset(leaves.length, book.rtl);
    strip.place(curLeaf());
  }

  const pageSrc = (n) => api.pageUrl(book.id, n, book.pages[n][4]);
  const thumbSrc = (n) => api.thumbUrl(book.id, n, book.pages[n][4]);

  /**
   * The page picture, plus a small blurred copy under it while the sharp one is still on its way.
   * The sharp one comes from api.pages (ordered, cancellable, with progress); the blurred one is a
   * plain picture request of a few tens of KB.
   */
  function imgFor(pageIndex, pane) {
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    img.decoding = "async";
    if (api.DEMO) {
      api.demoPage(book.id, pageIndex).then((u) => { img.src = u; });
      return [img];
    }
    const src = pageSrc(pageIndex);
    const had = api.pages.peek(src);
    if (had && had.state === "done") {
      img.src = had.blob;
      return [img];
    }
    const blur = document.createElement("img");
    blur.alt = "";
    blur.draggable = false;
    blur.className = "rd-blur";
    blur.fetchPriority = "high";   // a few tens of KB: it should land well before the sharp page
    blur.dataset.src = thumbSrc(pageIndex);
    if (!root.classList.contains("opening")) blur.src = blur.dataset.src;   // opening: the first page goes first
    img.classList.add("rd-coming");
    const show = () => {
      img.classList.remove("rd-coming");
      setTimeout(() => blur.remove(), 260);
    };
    img.addEventListener("load", show, { once: true });
    const off = api.pages.watch(src, (it) => {
      if (it.state === "done") { off(); img.src = it.blob; }
      else if (it.state === "failed") { off(); api.loadImage(img, src); }
      else if (pane === panes[1]) paintWait();
    });
    (pane.__off || (pane.__off = [])).push(off);
    return [blur, img];
  }

  /** Empty a pane and let go of its downloads; api.pages stops the ones nobody wants any more. */
  function clearPane(pane) {
    (pane.__off || []).forEach((off) => off());
    pane.__off = [];
    const imgs = Array.from(pane.querySelectorAll("img"));
    pane.textContent = "";
    imgs.forEach((im) => { if (!im.complete) im.src = ""; });
  }

  function renderPane(pane, index) {
    clearPane(pane);
    pane.dataset.index = String(index);
    const screen = screens[index];
    if (!screen) return;
    const W = vw(), H = vh();
    const sheet = document.createElement("div");
    sheet.className = "rd-sheet";
    let parts;
    if (screen.whole) {
      const p = book.pages[leaves[screen.leaves[0]].page];
      parts = [{ page: leaves[screen.leaves[0]].page, x0: 0, w: p[0], h: p[1], full: p[0] }];
    } else {
      parts = screen.leaves.map((li) => {
        const l = leaves[li];
        return { page: l.page, x0: l.x0, w: l.w, h: l.h, full: book.pages[l.page][0] };
      });
      if (parts.length === 2 && book.rtl) parts.reverse();
    }
    const tallest = Math.max.apply(null, parts.map((p) => p.h));
    const natural = parts.reduce((sum, p) => sum + p.w * (tallest / p.h), 0);
    const scale = Math.min(W / natural, H / tallest);
    for (const p of parts) {
      const k = scale * (tallest / p.h);
      const box = document.createElement("div");
      box.className = "rd-leaf";
      box.style.width = Math.round(p.w * k) + "px";
      box.style.height = Math.round(p.h * k) + "px";
      for (const img of imgFor(p.page, pane)) {
        img.style.width = Math.round(p.full * k) + "px";
        img.style.height = Math.round(p.h * k) + "px";
        img.style.left = -Math.round(p.x0 * k) + "px";
        box.appendChild(img);
      }
      sheet.appendChild(box);
    }
    if (parts.length === 2) sheet.classList.add("is-double");
    // where the two pages meet, for turning one of them
    if (parts.length === 2) sheet.dataset.seam = String(sheet.firstChild.style.width).replace("px", "");
    else if (screen.whole) {
      const left = leaves[screen.leaves[0]].crop === "left" ? leaves[screen.leaves[0]] : leaves[screen.leaves[1]];
      sheet.dataset.seam = String(Math.round(left.w * scale));
    }
    pane.appendChild(sheet);
  }

  function placePanes(dx, animate) {
    const W = vw() + GAP;
    const offs = [-W, 0, W];
    panes.forEach((pane, i) => {
      pane.style.transition = animate ? "transform " + TURN_MS + "ms cubic-bezier(0.22, 0.8, 0.3, 1)" : "none";
      pane.style.transform = "translate3d(" + (offs[i] + dx) + "px,0,0)";
    });
  }

  function renderAll() {
    wantAround();
    renderPane(panes[0], leftIndex());
    renderPane(panes[1], si);
    renderPane(panes[2], rightIndex());
    placePanes(0, false);
    resetZoom();
    afterTurn();
  }

  const AHEAD_FILES = 6;   // page files kept coming ahead of the reader (about 6–12 turns)
  let thumbsAhead = [];

  /** Tell api.pages what matters now: this screen, then the next ones in reading order, then one back. */
  function wantAround() {
    if (api.DEMO || !book) return;
    const files = [];
    const add = (s) => {
      if (!screens[s]) return;
      for (const li of screens[s].leaves) if (files.indexOf(leaves[li].page) < 0) files.push(leaves[li].page);
    };
    add(si);
    const here = files.length;
    for (let s = si + 1; s < screens.length && files.length - here < AHEAD_FILES; s++) add(s);
    add(si - 1);
    api.pages.want(files.map(pageSrc), here);
    thumbFiles = files.slice(here);
    if (!root.classList.contains("opening")) fetchThumbs();
  }

  // The blurred stand-ins are tiny; fetch them for the coming pages so even an outrun page shows
  // something. Not while a book is opening: then the first page has the line to itself.
  let thumbFiles = [];
  function fetchThumbs() {
    thumbsAhead = thumbFiles.map((n) => { const im = new Image(); im.src = thumbSrc(n); return im; });
  }

  /** The bar at the bottom: how much of the screen on display has arrived. */
  function paintWait() {
    const sharp = Array.from(panes[1].querySelectorAll("img:not(.rd-blur)"));
    const pending = sharp.filter((im) => !(im.complete && im.naturalWidth));
    if (!pending.length) return false;
    let got = 0, all = 0;
    const seen = new Set();
    for (const leaf of (screens[si] ? screens[si].leaves : [])) {
      const src = pageSrc(leaves[leaf].page);
      if (seen.has(src)) continue;
      seen.add(src);
      const it = api.pages.peek(src);
      if (!it) continue;
      if (it.state === "done") { got += 1; all += 1; continue; }
      all += 1;
      if (it.total) got += Math.min(1, it.loaded / it.total);
    }
    const pct = all ? Math.floor((got / all) * 100) : 0;
    waitBar.style.transform = "scaleX(" + Math.max(0.03, pct / 100) + ")";
    waitPct.textContent = pct + "%";
    return true;
  }

  function watchLoading() {
    clearTimeout(waitTimer);
    const sharp = Array.from(panes[1].querySelectorAll("img:not(.rd-blur)"));
    const pending = sharp.filter((im) => !(im.complete && im.naturalWidth));
    if (!pending.length) {
      wait.hidden = true;
      firstPaintDone();
      return;
    }
    paintWait();
    waitTimer = setTimeout(() => { wait.hidden = false; }, 220);
    let left = pending.length;
    const done = () => {
      left -= 1;
      if (left > 0) return;
      clearTimeout(waitTimer);
      wait.hidden = true;
      firstPaintDone();
    };
    pending.forEach((im) => { im.addEventListener("load", done, { once: true }); im.addEventListener("error", done, { once: true }); });
  }

  function firstPaintDone() {
    const wasOpening = root.classList.contains("opening");
    if (wasOpening && lifted) root.classList.add("unfolding");   // first, or the toolbar flashes; the page stays hidden until the opened book lies exactly over it
    root.classList.remove("opening");
    if (wasOpening) {
      stage.querySelectorAll("img.rd-blur:not([src])").forEach((im) => { im.src = im.dataset.src; });
      fetchThumbs();
    }
    tintPage(true);
    syncStrip();
    if (!lifted) return;
    const held = lifted;
    lifted = null;
    const shot = wasOpening ? shoot() : null;
    if (!shot) { root.classList.remove("unfolding"); held.drop(); return; }
    let over = false;                  // with motion turned down it is over before open() returns
    const act = held.open(shot, () => { over = true; unfolding = null; root.classList.remove("unfolding"); });
    if (!over) unfolding = act;
  }

  /** What is on screen, cut up for the book in hand: the page under its cover, and the facing page if there are two. */
  function shoot() {
    const sheet = panes[1].querySelector(".rd-sheet");
    if (!sheet || !sheet.offsetWidth || zoom.s > 1) return null;
    const w = sheet.offsetWidth, seam = Number(sheet.dataset.seam || 0);
    const rtl = !!book.rtl;
    // a manga lies closed on the left half of its spread, spine in the middle
    const x0 = seam && !rtl ? seam : 0, x1 = seam && rtl ? seam : w;
    return {
      rtl: rtl, theme: prefs.theme, pages: book.pages.length,
      color: (THEMES.find((t) => t.id === prefs.theme) || THEMES[0]).color,
      frac: curLeaf() / Math.max(1, leaves.length),
      rect: { x: sheet.offsetLeft + x0, y: sheet.offsetTop, w: x1 - x0, h: sheet.offsetHeight },
      page: slice(sheet, x0, x1),
      facing: seam ? slice(sheet, rtl ? seam : 0, rtl ? w : seam) : null,
    };
  }

  function afterTurn() {
    const leaf = curLeaf();
    slider.value = String(leaf + 1);
    const last = screens[si] ? screens[si].leaves[screens[si].leaves.length - 1] : leaf;
    count.textContent = (last > leaf ? (leaf + 1) + "-" + (last + 1) : String(leaf + 1)) + " / " + leaves.length;
    paintMark();
    strip.glide(leaf);
    panes[1].querySelectorAll("img").forEach((im) => { im.fetchPriority = "high"; });
    watchLoading();
    scheduleSave();
  }

  /* ---------- 進度 ---------- */

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 700);
  }

  function flushSave(keepalive) {
    clearTimeout(saveTimer);
    if (!book || api.DEMO) return;
    const body = { book: book.id, leaf: curLeaf(), total: leaves.length, finished: finished };
    book.progress = { leaf: body.leaf, total: body.total, finished: finished };
    api.post("/v2/progress", body, keepalive).catch(() => {});
  }

  document.addEventListener("visibilitychange", () => { if (open && document.visibilityState === "hidden") flushSave(true); });
  window.addEventListener("pagehide", () => { if (open) flushSave(true); });

  /* ---------- 翻頁 ---------- */

  function rotate(side) {
    if (side === "left") {
      si = leftIndex();
      wantAround();
      panes = [panes[2], panes[0], panes[1]];
      renderPane(panes[0], leftIndex());
    } else {
      si = rightIndex();
      wantAround();
      panes = [panes[1], panes[2], panes[0]];
      renderPane(panes[2], rightIndex());
    }
    placePanes(0, false);
    resetZoom();
    afterTurn();
  }

  /** Something is still moving: take it to its end now, so a quick second tap is never lost. */
  function settleNow() {
    if (unfolding) unfolding.finish();
    if (turning) turning.finish();
  }

  /** Get hold of the page on that side: it follows set(p), from 0 (not turned) to 1 (turned). */
  function grab(side) {
    const target = side === "left" ? panes[0] : panes[2];
    const W = vw() + GAP;
    const flip = prefs.turn === "flip" && !calm() ? createFlip(stage, panes[1], target, side, book.rtl) : null;
    if (flip) return { side: side, ms: FLIP_MS, travel: flip.travel, set: flip.set, end: flip.end, p: 0 };
    return { side: side, ms: TURN_MS, travel: W, set: (p) => placePanes((side === "left" ? W : -W) * p, false), end() {}, p: 0 };
  }

  /** Carry a grabbed page the rest of the way (to = 1) or let it fall back (to = 0). */
  function carry(t, to) {
    const from = t.p, t0 = performance.now();
    const ms = Math.max(120, t.ms * Math.abs(to - from));
    const held = from > 0.02;   // already moving under a finger: only slow down; from rest: a short run-up too
    let over = false, raf = 0;
    const done = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(raf);
      t.set(to);
      turning = null;
      if (to === 1) rotate(t.side);
      else placePanes(0, false);
      t.end();
    };
    const tick = (now) => {
      if (over) return;
      const k = Math.min(1, (now - t0) / ms);
      if (k >= 1) { done(); return; }
      const e = held || to === 0 ? 1 - Math.pow(1 - k, 2.4) : k < 0.35 ? 1.86 * k * k : 1 - Math.pow((1 - k) / 0.65, 2) * 0.772;
      t.p = from + (to - from) * e;
      t.set(t.p);
      raf = requestAnimationFrame(tick);
    };
    turning = t;
    t.finish = done;
    t.set(from);
    raf = requestAnimationFrame(tick);
  }

  function turnTo(side, grabbed) {
    if (!book) return;
    if (!grabbed) settleNow();
    const target = side === "left" ? leftIndex() : rightIndex();
    if (target < 0) { settle(); return; }
    if (target >= screens.length) { settle(); reachEnd(); return; }
    if (zoom.s > 1) resetZoom();
    carry(grabbed || grab(side), 1);
    hideChromeSoon(0);
  }

  function settle() {
    placePanes(0, true);
  }

  const next = () => turnTo(book.rtl ? "left" : "right");
  const prev = () => turnTo(book.rtl ? "right" : "left");

  function goLeaf(leaf) {
    if (!book) return;
    settleNow();
    letGo();
    si = screenOfLeaf(clamp(leaf, 0, leaves.length - 1));
    renderAll();
  }

  /** Only when a turn is truly impossible: a swipe during an unfinished animation must never count as "done". */
  function reachEnd() {
    if (finished && !endMask.hidden) return;
    finished = true;
    flushSave();
    showEnd();
  }

  function showEnd() {
    const cover = document.getElementById("rdEndCover");
    cover.src = api.DEMO ? api.demoCover(book.id) : api.coverUrl(book.id, 0, 320);
    document.getElementById("rdEndNext").hidden = !book.next;
    endMask.hidden = false;
  }

  /* ---------- 放大 ---------- */

  function sheetEl() { return panes[1].querySelector(".rd-sheet"); }

  function applyZoom() {
    const sheet = sheetEl();
    if (!sheet) return;
    const maxX = Math.max(0, (sheet.offsetWidth * zoom.s - vw()) / 2);
    const maxY = Math.max(0, (sheet.offsetHeight * zoom.s - vh()) / 2);
    zoom.x = clamp(zoom.x, -maxX, maxX);
    zoom.y = clamp(zoom.y, -maxY, maxY);
    sheet.style.transform = zoom.s === 1 ? "" : "translate3d(" + zoom.x + "px," + zoom.y + "px,0) scale(" + zoom.s + ")";
    root.classList.toggle("zoomed", zoom.s > 1);
  }

  function resetZoom() {
    zoom.s = 1; zoom.x = 0; zoom.y = 0;
    panes.forEach((p) => { const s = p.querySelector(".rd-sheet"); if (s) { s.style.transition = ""; s.style.transform = ""; } });
    root.classList.remove("zoomed");
  }

  function zoomAt(px, py, scale) {
    const cx = px - vw() / 2, cy = py - vh() / 2;
    const ratio = scale / zoom.s;
    zoom.x = cx - (cx - zoom.x) * ratio;
    zoom.y = cy - (cy - zoom.y) * ratio;
    zoom.s = scale;
    if (zoom.s <= 1.02) { zoom.s = 1; zoom.x = 0; zoom.y = 0; }
    applyZoom();
  }

  function toggleZoom(px, py) {
    const sheet = sheetEl();
    if (!sheet) return;
    sheet.style.transition = "transform 0.2s ease-out";
    setTimeout(() => { sheet.style.transition = ""; }, 220);
    if (zoom.s > 1) zoomAt(px, py, 1);
    else zoomAt(px, py, 2.4);
  }

  /* ---------- 手指 ---------- */

  function pinchDist() {
    const [a, b] = Array.from(pts.values());
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function pinchMid() {
    const [a, b] = Array.from(pts.values());
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  stage.addEventListener("pointerdown", (e) => {
    if (!book || (e.pointerType === "mouse" && e.button !== 0)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    if (pts.size === 1) settleNow();
    if (pts.size === 2) {
      if (drag.mode === "turn") { letGo(); settle(); }
      drag.mode = "pinch";
      drag.moved = true;
      drag.pinch0 = pinchDist() || 1;
      drag.zs0 = zoom.s;
      return;
    }
    if (pts.size > 2) return;
    drag.on = true;
    drag.mode = "";
    drag.moved = false;
    drag.sx = drag.x = e.clientX;
    drag.sy = drag.y = e.clientY;
    drag.st = drag.t = performance.now();
    drag.vx = 0;
    drag.dx = 0;
    drag.zx0 = zoom.x;
    drag.zy0 = zoom.y;
  });

  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (drag.mode === "pinch") {
      if (pts.size < 2) return;
      const mid = pinchMid();
      zoomAt(mid.x, mid.y, clamp(drag.zs0 * (pinchDist() / drag.pinch0), 1, 4));
      return;
    }
    if (!drag.on) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - drag.t) / 1000);
    drag.vx = drag.vx * 0.5 + ((e.clientX - drag.x) / dt) * 0.5;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    const mx = drag.x - drag.sx, my = drag.y - drag.sy;
    if (!drag.moved && Math.hypot(mx, my) > 8) {
      drag.moved = true;
      drag.mode = zoom.s > 1 ? "pan" : Math.abs(mx) >= Math.abs(my) ? "turn" : "idle";
    }
    if (drag.mode === "pan") {
      zoom.x = drag.zx0 + mx;
      zoom.y = drag.zy0 + my;
      applyZoom();
    } else if (drag.mode === "turn") {
      const side = mx > 0 ? "left" : "right";
      const target = side === "left" ? leftIndex() : rightIndex();
      if (target < 0 || target >= screens.length) {
        letGo();
        placePanes(mx * 0.28, false);
        return;
      }
      if (!drag.page || drag.page.side !== side) {   // the finger went back past where it started
        letGo();
        placePanes(0, false);
        drag.page = grab(side);
      }
      drag.page.p = clamp(Math.abs(mx) / drag.page.travel, 0, 0.98);
      drag.page.set(drag.page.p);
    }
  });

  /** Let go of a page a finger was turning, without turning it. */
  function letGo() {
    if (!drag.page) return;
    drag.page.end();
    drag.page = null;
  }

  function pointerEnd(e, cancelled) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (drag.mode === "pinch") {
      if (pts.size === 0) { drag.mode = ""; drag.on = false; if (zoom.s <= 1.02) resetZoom(); }
      return;
    }
    if (!drag.on) return;
    drag.on = false;
    const mode = drag.mode;
    drag.mode = "";
    if (mode === "turn") {
      const page = drag.page;
      drag.page = null;
      const W = vw();
      const stale = performance.now() - drag.t > 100;
      const vx = stale ? 0 : drag.vx;
      const mx = drag.x - drag.sx;
      const flick = Math.abs(vx) > 520 && Math.sign(vx) === Math.sign(mx) && Math.abs(mx) > 16;
      if (!cancelled && (Math.abs(mx) > W * 0.2 || flick)) turnTo(mx > 0 ? "left" : "right", page);
      else if (page) carry(page, 0);
      else settle();
      return;
    }
    if (mode || drag.moved || cancelled) return;
    if (performance.now() - drag.st > 400) return;
    tap(e.clientX, e.clientY);
  }
  stage.addEventListener("pointerup", (e) => pointerEnd(e, false));
  stage.addEventListener("pointercancel", (e) => pointerEnd(e, true));

  function tap(x, y) {
    const W = vw();
    const now = performance.now();
    const again = now - lastTap.t < 300 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40;
    lastTap = { t: now, x: x, y: y };
    if (zoom.s > 1) {
      if (again) { clearTimeout(tapTimer); toggleZoom(x, y); lastTap.t = 0; }
      return;
    }
    if (x < W * 0.3) { turnTo("left"); return; }
    if (x > W * 0.7) { turnTo("right"); return; }
    if (again) {
      clearTimeout(tapTimer);
      lastTap.t = 0;
      toggleZoom(x, y);
      return;
    }
    clearTimeout(tapTimer);
    tapTimer = setTimeout(toggleChrome, 240);
  }

  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (turning || unfolding) return;
    if (e.ctrlKey) { zoomAt(e.clientX, e.clientY, clamp(zoom.s * (e.deltaY < 0 ? 1.15 : 0.87), 1, 4)); return; }
    if (Math.abs(e.deltaY) < 12) return;
    if (e.deltaY > 0) next(); else prev();
  }, { passive: false });

  document.addEventListener("keydown", (e) => {
    if (!open || !setMask.hidden || !endMask.hidden) return;
    if (e.key === "Escape") { close(); return; }
    if (!book) return;
    if (e.key === "ArrowLeft") turnTo("left");
    else if (e.key === "ArrowRight") turnTo("right");
    else if (e.key === " " || e.key === "PageDown" || e.key === "ArrowDown") { e.preventDefault(); next(); }
    else if (e.key === "PageUp" || e.key === "ArrowUp") { e.preventDefault(); prev(); }
    else if (e.key === "Home") goLeaf(0);
    else if (e.key === "End") goLeaf(leaves.length - 1);
  });

  /* ---------- 上下列 ---------- */

  function toggleChrome() {
    const on = !root.classList.contains("chrome");
    root.classList.toggle("chrome", on);
    syncStrip();
    clearTimeout(chromeTimer);
  }

  function hideChromeSoon(ms) {
    clearTimeout(chromeTimer);
    chromeTimer = setTimeout(() => { if (strip.held()) return; root.classList.remove("chrome"); syncStrip(); }, ms);
  }

  function peekAt(leafIndex) {
    const l = leaves[leafIndex];
    if (!l) return;
    const boxH = 132;
    const k = boxH / l.h;
    peekBox.style.width = Math.round(l.w * k) + "px";
    peekBox.style.height = boxH + "px";
    peekImg.style.width = Math.round(book.pages[l.page][0] * k) + "px";
    peekImg.style.height = boxH + "px";
    peekImg.style.left = -Math.round(l.x0 * k) + "px";
    const page = l.page;
    if (api.DEMO) api.demoPage(book.id, page, true).then((u) => { if (peekImg.dataset.page === String(page)) peekImg.src = u; });
    else peekImg.src = thumbSrc(page);
    peekImg.dataset.page = String(page);
    peekNum.textContent = String(leafIndex + 1);
    const span = Math.max(1, leaves.length - 1);
    const frac = leafIndex / span;
    peek.style.left = ((book.rtl ? 1 - frac : frac) * 100) + "%";
    peek.hidden = false;
  }

  slider.addEventListener("input", () => { clearTimeout(chromeTimer); peekAt(Number(slider.value) - 1); strip.place(Number(slider.value) - 1); });
  slider.addEventListener("change", () => { peek.hidden = true; goLeaf(Number(slider.value) - 1); });

  /* ---------- 頁面縮圖列 ---------- */

  const STRIP_W = 34, STRIP_H = 50;
  const stripBox = document.createElement("div");   // built here: a shell cached on a phone gets it too
  stripBox.id = "rdStrip";
  const bottomBar = document.getElementById("rdBottom");
  bottomBar.insertBefore(stripBox, bottomBar.firstChild);
  const strip = createStrip(stripBox, {
    w: STRIP_W, h: STRIP_H, gap: 3,
    paint(el, i) {
      const l = leaves[i];
      if (!l) return;
      const k = STRIP_H / l.h;
      const im = document.createElement("img");
      im.alt = "";
      im.draggable = false;
      im.fetchPriority = "low";
      im.style.width = Math.round(book.pages[l.page][0] * k) + "px";
      im.style.left = Math.round((STRIP_W - l.w * k) / 2 - l.x0 * k) + "px";
      el.appendChild(im);
      const id = book.id;
      // pages rushing past under a finger are never asked for
      setTimeout(() => {
        if (!el.isConnected || !book || book.id !== id) return;
        if (api.DEMO) api.demoPage(id, l.page, true).then((u) => { im.src = u; });
        else im.src = thumbSrc(l.page);
      }, strip.held() ? 160 : 0);
    },
    drop(el) { const im = el.firstChild; if (im && !im.complete) im.src = ""; },
    move(p) {
      clearTimeout(chromeTimer);
      const leaf = clamp(Math.round(p), 0, leaves.length - 1);
      slider.value = String(leaf + 1);
      count.textContent = (leaf + 1) + " / " + leaves.length;
    },
    pick(i) { goLeaf(i); },
  });

  /** The little pages are only fetched while they can be seen, and never before the page being read. */
  function syncStrip() {
    strip.show(!!book && root.classList.contains("chrome") && !root.classList.contains("opening"));
  }

  function paintMark() {
    const on = !!book && (book.bookmarks || []).indexOf(curLeaf()) >= 0;
    markBtn.setAttribute("aria-pressed", on ? "true" : "false");
    markBtn.classList.toggle("is-on", on);
  }

  function paintMarks() {
    const marks = (book && book.bookmarks) || [];
    marksWrap.hidden = !marks.length;
    marksBox.textContent = "";
    marks.forEach((leaf) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = "第 " + (leaf + 1) + " 頁";
      b.addEventListener("click", () => { setMask.hidden = true; goLeaf(leaf); });
      marksBox.appendChild(b);
    });
  }

  markBtn.addEventListener("click", () => {
    if (!book) return;
    const leaf = curLeaf();
    const marks = book.bookmarks || [];
    const on = marks.indexOf(leaf) < 0;
    book.bookmarks = on ? marks.concat([leaf]).sort((a, b) => a - b) : marks.filter((m) => m !== leaf);
    paintMark();
    opts.toast(on ? "已加書籤" : "已移除書籤");
    if (!api.DEMO) api.post("/v2/bookmark", { book: book.id, leaf: leaf, on: on }).catch(() => {});
  });

  document.getElementById("rdGear").addEventListener("click", () => {
    doubleSw.checked = !!prefs.double;
    gutterSw.checked = !!prefs.gutter;
    applyTheme();
    paintTurn();
    paintMarks();
    setMask.hidden = false;
  });
  document.getElementById("rdSetClose").addEventListener("click", () => { setMask.hidden = true; });
  setMask.addEventListener("click", (e) => { if (e.target === setMask) setMask.hidden = true; });
  doubleSw.addEventListener("change", () => { prefs.double = doubleSw.checked; savePrefs(); relayout(); });
  gutterSw.addEventListener("change", () => { prefs.gutter = gutterSw.checked; savePrefs(); relayout(); });

  function relayout() {
    if (!book) return;
    const leaf = curLeaf();
    rebuild(leaf);
    renderAll();
  }

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    if (!open) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(relayout, 120);
  });

  /* ---------- 尾頁卡 ---------- */

  document.getElementById("rdEndAgain").addEventListener("click", () => {
    endMask.hidden = true;
    finished = false;
    goLeaf(0);
  });
  document.getElementById("rdEndNext").addEventListener("click", () => {
    const nextId = book.next;
    endMask.hidden = true;
    if (!nextId) return;
    lifted = (opts.liftNext && opts.liftNext(nextId)) || null;
    load(nextId);
  });
  document.getElementById("rdEndHome").addEventListener("click", () => { endMask.hidden = true; close(); });

  /* ---------- 開與關 ---------- */

  async function load(id) {
    const seq = ++loadSeq;
    flushSave();
    settleNow();
    letGo();
    book = null;
    strip.show(false);
    panes.forEach(clearPane);
    wait.hidden = false;
    root.classList.add("opening");
    let manifest;
    try {
      manifest = api.DEMO ? api.demoBook(id) : await api.book(id);
    } catch (err) {
      if (seq !== loadSeq) return;
      opts.toast("這本書現在打不開");
      close();
      return;
    }
    if (seq !== loadSeq || !open) return;
    if (!manifest.pages || !manifest.pages.length) {
      opts.toast("這本書還沒有內頁");
      close();
      return;
    }
    book = manifest;
    finished = !!(book.progress && book.progress.finished);
    title.textContent = book.title || "";
    rebuild(book.progress ? book.progress.leaf : 0);
    applyTheme();
    renderAll();
    root.classList.add("chrome");
    hideChromeSoon(1800);
    if (finished) showEnd();
  }

  function show(id, held) {
    lifted = held || null;
    open = true;
    root.hidden = false;
    try { history.pushState({ famiReader: id }, ""); } catch (e) {}
    load(id);
    setTimeout(() => { if (lifted && lifted === held) { lifted.drop(); lifted = null; } }, 95000);
  }

  function doClose() {
    if (!open) return;
    open = false;
    settleNow();
    letGo();
    flushSave();
    loadSeq += 1;
    const id = book ? book.id : "";
    const shot = book && !root.classList.contains("opening") ? shoot() : null;
    book = null;
    api.pages.want([]);
    thumbsAhead = [];
    root.hidden = true;
    root.classList.remove("chrome", "zoomed", "opening", "unfolding");
    strip.show(false);
    tintPage(false);
    setMask.hidden = true;
    endMask.hidden = true;
    peek.hidden = true;
    panes.forEach(clearPane);
    if (lifted) { lifted.drop(); lifted = null; }
    if (opts.putBack) opts.putBack(id, shot);
    api.forgetBook(id);
    opts.onClose(id);
  }

  function close() {
    if (history.state && history.state.famiReader) history.back();
    else doClose();
  }

  window.addEventListener("popstate", () => { if (open) doClose(); });
  document.getElementById("rdBack").addEventListener("click", close);

  return { show: show, close: close, adoptServerPrefs: adoptServerPrefs, isOpen: () => open, state: () => ({ si: si, leaf: book ? curLeaf() : -1, screens: screens.length, leaves: leaves.length, double: double, busy: !!(turning || unfolding), zoom: zoom.s, finished: finished }) };
}
