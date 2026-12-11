/* FamiBook 書桌試作：書可以亂丟在桌上，也可以排回書櫃。 */
(function () {
  "use strict";

  const G = window.FamiGate;
  const qs = new URLSearchParams(location.search);
  const DEMO = parseInt(qs.get("demo") || "0", 10) || 0;
  const key = G.currentKey();
  const STORE = "famibook.desk.v1";
  const PAGE = 80;

  const desk = document.getElementById("desk");
  const table = document.getElementById("table");
  const wait = document.getElementById("deskWait");
  const waitText = document.getElementById("deskWaitText");
  const bar = document.getElementById("deskBar");
  const modeBtn = document.getElementById("modeBtn");
  const tossBtn = document.getElementById("tossBtn");
  const findInput = document.getElementById("findInput");
  const fan = document.getElementById("fan");
  const fanGrid = document.getElementById("fanGrid");
  const fanTitle = document.getElementById("fanTitle");
  const readerLayer = document.getElementById("readerLayer");
  const readerFrame = document.getElementById("readerFrame");

  const FRICTION = 3.0;
  const SPIN_FRICTION = 3.5;
  const HELD_SPIN_FRICTION = 7;
  const BOUNCE = 0.4;
  const TAP_MOVE = 8;
  const TAP_MS = 400;

  let W = 0, Hv = 0, H = 0, bw = 100, bh = 142;
  let cam = 0, camV = 0;
  let mode = "mess";
  let zTop = 1;
  let bodies = [];
  let planks = [];
  let saved = loadSaved();
  let running = false;
  let lastT = 0;
  let saveTimer = 0;
  let finding = "";

  const ptr = { id: null, body: null, pan: false, x: 0, y: 0, vx: 0, vy: 0, t: 0, sx: 0, sy: 0, st: 0, moved: false, gx: 0, gy: 0 };

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function rand(a, b) { return a + Math.random() * (b - a); }

  function loadSaved() {
    try {
      const j = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
      return { mode: j.mode === "tidy" ? "tidy" : "mess", pos: j.pos || {} };
    } catch (e) {
      return { mode: "mess", pos: {} };
    }
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 400);
  }

  function saveNow() {
    const pos = {};
    for (const b of bodies) {
      pos[b.id] = [
        Math.round((b.mx / W) * 10000) / 10000,
        Math.round((b.my / bw) * 1000) / 1000,
        Math.round(b.mr * 1000) / 1000,
        b.z,
      ];
    }
    try { localStorage.setItem(STORE, JSON.stringify({ mode: mode, pos: pos })); } catch (e) {}
  }

  function measure() {
    W = window.innerWidth;
    Hv = window.innerHeight;
    bw = clamp(W * 0.25, 78, 132);
    bh = bw * 1.42;
  }

  function tidyGrid() {
    const cols = Math.max(3, Math.floor((W - 24) / (bw + 22)));
    const gapX = (W - cols * bw) / (cols + 1);
    const rowH = bh + 44;
    const top = 74;
    return { cols: cols, gapX: gapX, rowH: rowH, top: top };
  }

  function messHeight() {
    const need = (bodies.length * bw * bh) / (0.7 * W);
    return Math.max(Hv, Math.ceil(need) + 160);
  }

  function setTableHeight(h) {
    H = Math.max(Hv, h);
    table.style.height = H + "px";
    cam = clamp(cam, 0, H - Hv);
  }

  function wallX(x) { return clamp(x, bw * 0.4, W - bw * 0.4); }
  function wallY(y) { return clamp(y, bh * 0.45 + 50, H - bh * 0.45 - 70); }

  /* ---------- 資料 ---------- */

  function progressLabel(item) {
    if (item.kind === "folder") return "";
    if (item.finished) return "已閱讀";
    if (item.progress == null) return "";
    const total = Number(item.read_total || item.page_count || 0);
    if (!total) return "";
    return clamp(Math.round(((Number(item.progress) + 1) / total) * 100), 1, 100) + "%";
  }

  function volumeLabel(item) {
    if (item.kind === "folder") {
      const a = item.volume, b = item.volume_end;
      if (a == null) return "";
      return b != null && Number(b) !== Number(a) ? a + "-" + b : String(a);
    }
    return item.volume != null && item.volume !== "" ? String(item.volume) : "";
  }

  function thumbUrl(item) {
    if (DEMO) return "";
    return G.origin() + "/thumb?book=" + encodeURIComponent(item.cover_book || item.id) +
      "&k=" + encodeURIComponent(key) + "&r=" + (item.cover_rev || 0);
  }

  function demoItems(n) {
    const names = ["灌籃高手", "死亡筆記本", "一拳超人", "烙印勇士", "原子習慣", "納瓦爾寶典", "底層邏輯", "膽大黨", "七龍珠", "盲點", "稻中桌球社", "黃金樹之路"];
    const out = [];
    for (let i = 0; i < n; i++) {
      const folder = i % 3 !== 2;
      out.push({
        id: "demo-" + i,
        title: names[i % names.length] + (i >= names.length ? " " + (Math.floor(i / names.length) + 1) : ""),
        kind: folder ? "folder" : "book",
        volume: folder ? 1 : null,
        volume_end: folder ? 3 + (i % 28) : null,
        progress: folder ? null : i % 5 === 0 ? 30 : null,
        page_count: 180,
        finished: !folder && i % 7 === 0,
        has_pages: true,
      });
    }
    return out;
  }

  async function fetchLevel(cwd) {
    if (DEMO) {
      if (!cwd) return demoItems(DEMO);
      const out = [];
      for (let i = 1; i <= 24; i++) out.push({ id: cwd + "/" + i, title: "第 " + i + " 集", kind: "book", volume: i, page_count: 180, progress: i < 4 ? 179 : null, finished: i < 4, has_pages: true });
      return out;
    }
    const items = [];
    let offset = 0;
    for (;;) {
      const path = "/api/shelf?view=list&offset=" + offset + "&limit=" + PAGE + (cwd ? "&cwd=" + encodeURIComponent(cwd) : "");
      const x = await G.api(path, key, { timeout: 20000 });
      if (!x || !x.res || !x.res.ok || !x.j || !Array.isArray(x.j.items)) throw new Error("shelf");
      items.push.apply(items, x.j.items);
      offset += x.j.items.length;
      if (!x.j.items.length || offset >= Number(x.j.total || 0)) break;
    }
    return items;
  }

  function reloadConfig() {
    return new Promise(function (resolve) {
      const s = document.createElement("script");
      s.src = "../config.js?t=" + Date.now();
      s.onload = s.onerror = function () { s.remove(); resolve(); };
      document.head.appendChild(s);
    });
  }

  /* ---------- 書 ---------- */

  const DEMO_HUES = [8, 28, 46, 96, 150, 190, 214, 262, 300, 336];

  function paintTags(b) {
    const item = b.item;
    b.el.querySelectorAll(".bk-tag").forEach(function (n) { n.remove(); });
    const vol = volumeLabel(item);
    if (vol) {
      const t = document.createElement("span");
      t.className = "bk-tag";
      t.textContent = vol;
      b.el.appendChild(t);
    }
    const prog = progressLabel(item);
    if (prog) {
      const t = document.createElement("span");
      t.className = "bk-tag right";
      t.textContent = prog;
      b.el.appendChild(t);
    }
  }

  function makeBody(item, index) {
    const el = document.createElement("div");
    el.className = "bk" + (item.kind === "folder" ? " stack" : "");
    const name = document.createElement("span");
    name.className = "bk-name";
    name.textContent = item.title || "";
    el.appendChild(name);
    const url = thumbUrl(item);
    if (url) {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.onload = function () { el.classList.add("has-img"); };
      img.src = url;
      el.appendChild(img);
    } else {
      const hue = DEMO_HUES[index % DEMO_HUES.length];
      el.style.background = "linear-gradient(160deg, hsl(" + hue + " 62% 52%), hsl(" + ((hue + 30) % 360) + " 58% 34%))";
    }
    const b = {
      id: String(item.id), item: item, el: el, order: index,
      x: 0, y: 0, r: 0, vx: 0, vy: 0, vr: 0, z: 1,
      mx: 0, my: 0, mr: 0,
      tx: null, ty: null, tr: 0, settle: false,
      held: false, nudgeT: 0, dirty: true,
    };
    el.__body = b;
    paintTags(b);
    table.appendChild(el);
    return b;
  }

  function sizeBodies() {
    for (const b of bodies) {
      b.el.style.width = bw + "px";
      b.el.style.height = bh + "px";
      b.dirty = true;
    }
  }

  function paint(b) {
    const lift = b.held ? 1.07 : 1;
    b.el.style.transform = "translate3d(" + (b.x - bw / 2).toFixed(1) + "px," + (b.y - bh / 2).toFixed(1) + "px,0) rotate(" + b.r.toFixed(4) + "rad) scale(" + lift + ")";
    b.el.style.zIndex = String(b.z);
    b.dirty = false;
  }

  function placeFromSaved() {
    H = messHeight();
    const fresh = [];
    for (const b of bodies) {
      const p = saved.pos[b.id];
      if (p && p.length >= 3) {
        b.mx = p[0] * W;
        b.my = p[1] * bw;
        b.mr = p[2];
        b.z = p[3] || 1;
        H = Math.max(H, b.my + bh);
      } else {
        fresh.push(b);
      }
      zTop = Math.max(zTop, b.z + 1);
    }
    setTableHeight(H);
    const firstTime = fresh.length === bodies.length;
    const lo = bh * 0.6 + 56, span = H - bh * 0.6 - 80 - lo;
    const slots = fresh.map(function (_, i) { return i; }).sort(function () { return Math.random() - 0.5; });
    for (let i = 0; i < fresh.length; i++) {
      const b = fresh[i];
      b.mx = rand(bw * 0.55, W - bw * 0.55);
      b.my = firstTime ? lo + ((slots[i] + Math.random()) / fresh.length) * span : rand(lo, Math.min(H, Hv) - bh * 0.6 - 80);
      b.mr = (Math.random() + Math.random() + Math.random() - 1.5) * 0.5;
      b.z = firstTime ? Math.floor(rand(1, bodies.length + 1)) : zTop++;
      zTop = Math.max(zTop, b.z + 1);
    }
    for (const b of bodies) {
      b.mx = wallX(b.mx);
      b.my = wallY(b.my);
      b.x = b.mx; b.y = b.my; b.r = b.mr;
      b.dirty = true;
    }
  }

  /* ---------- 兩種擺法 ---------- */

  function clearPlanks() {
    for (const p of planks) p.remove();
    planks = [];
  }

  function layoutTidy() {
    const g = tidyGrid();
    const list = bodies.slice().sort(function (a, b) { return a.order - b.order; });
    const rows = Math.ceil(list.length / g.cols);
    setTableHeight(g.top + rows * g.rowH + 110);
    list.forEach(function (b, i) {
      const c = i % g.cols, r = Math.floor(i / g.cols);
      b.tx = g.gapX + c * (bw + g.gapX) + bw / 2;
      b.ty = g.top + r * g.rowH + bh / 2;
      b.tr = 0;
      b.settle = false;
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
      for (const b of bodies) {
        b.tx = wallX(b.mx); b.ty = wallY(b.my); b.tr = b.mr; b.settle = true;
      }
    }
    if (quiet) {
      for (const b of bodies) {
        if (b.tx != null) { b.x = b.tx; b.y = b.ty; b.r = b.tr; if (b.settle) { b.tx = b.ty = null; } b.dirty = true; }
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
      b.vx = Math.cos(a) * sp;
      b.vy = Math.sin(a) * sp;
      b.vr = rand(-7, 7);
    }
    wake();
  }

  /* ---------- 找書 ---------- */

  function applyFind() {
    const q = finding;
    document.body.classList.toggle("finding", !!q);
    const hits = [];
    for (const b of bodies) {
      const hit = !!q && String(b.item.title || "").toLowerCase().indexOf(q) >= 0;
      b.el.classList.toggle("hit", hit);
      if (hit) hits.push(b);
    }
    if (mode === "tidy") {
      if (hits.length) {
        cam = clamp(hits[0].ty - Hv * 0.35, 0, H - Hv);
        camV = 0;
      }
      wake();
      return;
    }
    const show = hits.slice(0, 9);
    const cols = Math.min(3, show.length) || 1;
    for (const b of bodies) {
      const i = show.indexOf(b);
      if (i >= 0) {
        if (b.tx == null) { b.mx = b.x; b.my = b.y; b.mr = b.r; }
        const c = i % cols, r = Math.floor(i / cols);
        b.tx = (W * (c + 1)) / (cols + 1);
        b.ty = cam + 76 + bh / 2 + r * (bh + 22);
        b.tr = ((i * 37) % 11 - 5) * 0.018;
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

  function frame(now) {
    const dt = Math.min(0.05,Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    let alive = false;

    if (ptr.body && ptr.moved) {
      const b = ptr.body;
      const edge = ptr.y < 80 ? -(80 - ptr.y) : ptr.y > Hv - 120 ? ptr.y - (Hv - 120) : 0;
      if (edge) {
        cam = clamp(cam + edge * 9 * dt, 0, H - Hv);
        holdAt(b, ptr.x, ptr.y);
      }
      const c = Math.cos(b.r), s = Math.sin(b.r);
      const gx = ptr.gx * c - ptr.gy * s, gy = ptr.gx * s + ptr.gy * c;
      b.vr += ((gx * ptr.vy - gy * ptr.vx) / (bw * bw)) * 10 * dt;
      b.vr *= Math.exp(-dt * HELD_SPIN_FRICTION);
      b.vr = clamp(b.vr, -8, 8);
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

    if (alive || ptr.id != null) {
      requestAnimationFrame(frame);
    } else {
      running = false;
    }
  }

  function holdAt(b, px, py) {
    const c = Math.cos(b.r), s = Math.sin(b.r);
    b.x = px - (ptr.gx * c - ptr.gy * s);
    b.y = py + cam - (ptr.gx * s + ptr.gy * c);
    b.dirty = true;
  }

  /* ---------- 手指 ---------- */

  desk.addEventListener("pointerdown", function (e) {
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

  desk.addEventListener("pointermove", function (e) {
    if (e.pointerId !== ptr.id) return;
    const now = performance.now();
    const dt = Math.max(0.004, (now - ptr.t) / 1000);
    const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
    ptr.vx = ptr.vx * 0.55 + (dx / dt) * 0.45;
    ptr.vy = ptr.vy * 0.55 + (dy / dt) * 0.45;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.t = now;
    if (!ptr.moved && Math.hypot(ptr.x - ptr.sx, ptr.y - ptr.sy) > TAP_MOVE) {
      ptr.moved = true;
      const b = ptr.body;
      if (b && mode === "mess" && b.tx == null) {
        b.held = true;
        b.z = zTop++;
        b.el.classList.add("held");
      } else {
        ptr.pan = true;
      }
    }
    if (ptr.pan) {
      cam = clamp(cam - dy, 0, H - Hv);
    }
  });

  function endPointer(e, cancelled) {
    if (e.pointerId !== ptr.id) return;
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
  desk.addEventListener("pointerup", function (e) { endPointer(e, false); });
  desk.addEventListener("pointercancel", function (e) { endPointer(e, true); });

  desk.addEventListener("wheel", function (e) {
    e.preventDefault();
    cam = clamp(cam + e.deltaY, 0, H - Hv);
    camV = 0;
    wake();
  }, { passive: false });

  /* ---------- 拿起來看 ---------- */

  function pick(b) {
    if (mode === "mess") { b.z = zTop++; b.dirty = true; saveSoon(); }
    if (b.item.kind === "folder") openFan(b);
    else openBook(b.item, b.el);
  }

  function readerUrl(item) {
    const q = new URLSearchParams();
    q.set("book", item.id);
    q.set("k", key);
    if (item.finished) q.set("end", "1");
    return "../read.html?" + q.toString() + "#k=" + encodeURIComponent(key);
  }

  let liftEl = null;
  function dropLift() {
    if (!liftEl) return;
    const n = liftEl;
    liftEl = null;
    n.style.opacity = "0";
    setTimeout(function () { n.remove(); }, 650);
  }

  function openBook(item, fromEl) {
    const box = fromEl.getBoundingClientRect();
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    const img = fromEl.querySelector("img");
    const n = document.createElement(img ? "img" : "div");
    n.className = "lift";
    if (img) n.src = img.currentSrc || img.src;
    else n.style.background = fromEl.style.background || "#e9e4d8";
    n.style.width = bw + "px";
    n.style.height = bh + "px";
    n.style.left = (cx - bw / 2) + "px";
    n.style.top = (cy - bh / 2) + "px";
    document.body.appendChild(n);
    dropLift();
    liftEl = n;
    const scale = Math.min((Hv * 0.82) / bh, (W * 0.86) / bw);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        n.style.transform = "translate(" + (W / 2 - cx) + "px," + (Hv / 2 - cy) + "px) scale(" + scale.toFixed(3) + ")";
      });
    });
    if (DEMO) {
      setTimeout(dropLift, 1100);
      return;
    }
    setTimeout(function () {
      readerFrame.src = readerUrl(item);
      readerLayer.hidden = false;
    }, 300);
    setTimeout(dropLift, 7000);
  }

  function closeReader() {
    readerLayer.hidden = true;
    readerFrame.src = "about:blank";
    dropLift();
    refreshProgress();
  }

  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !e.data || typeof e.data !== "object") return;
    const what = e.data.fami;
    if (what === "reader-ready") dropLift();
    else if (what === "close-reader") closeReader();
    else if (what === "open-next" && e.data.book) {
      readerFrame.src = readerUrl({ id: e.data.book });
    }
  });

  async function refreshProgress() {
    try {
      const items = await fetchLevel("");
      const byId = {};
      for (const it of items) byId[String(it.id)] = it;
      for (const b of bodies) {
        if (byId[b.id]) { b.item = byId[b.id]; paintTags(b); }
      }
    } catch (e) {}
  }

  /* ---------- 一疊攤開 ---------- */

  const levelCache = {};

  async function openFan(b) {
    const box = b.el.getBoundingClientRect();
    const ox = box.left + box.width / 2, oy = box.top + box.height / 2;
    fanTitle.textContent = b.item.title || "";
    fanGrid.textContent = "";
    fan.hidden = false;
    requestAnimationFrame(function () { fan.classList.add("open"); });
    let kids = levelCache[b.id];
    if (!kids) {
      try {
        kids = await fetchLevel(b.id);
        levelCache[b.id] = kids;
      } catch (e) {
        closeFan();
        return;
      }
    }
    if (fan.hidden) return;
    fan.classList.remove("open");
    kids.forEach(function (item, i) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "fan-bk";
      const url = thumbUrl(item);
      if (url) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = i < 12 ? "eager" : "lazy";
        img.src = url;
        cell.appendChild(img);
      } else {
        const hue = DEMO_HUES[i % DEMO_HUES.length];
        cell.style.background = "linear-gradient(160deg, hsl(" + hue + " 62% 52%), hsl(" + ((hue + 30) % 360) + " 58% 34%))";
      }
      const vol = volumeLabel(item);
      if (vol) {
        const t = document.createElement("span");
        t.className = "bk-tag";
        t.textContent = vol;
        cell.appendChild(t);
      }
      const prog = progressLabel(item);
      if (prog) {
        const t = document.createElement("span");
        t.className = "bk-tag right";
        t.textContent = prog;
        cell.appendChild(t);
      }
      cell.style.setProperty("--fd", Math.min(i * 16, 420) + "ms");
      cell.style.setProperty("--rest", (((i * 53) % 7) - 3) * 0.45 + "deg");
      cell.addEventListener("click", function () {
        if (item.kind === "folder") return;
        openBook(item, cell);
      });
      fanGrid.appendChild(cell);
    });
    fanGrid.scrollTop = 0;
    for (const cell of fanGrid.children) {
      const r = cell.getBoundingClientRect();
      cell.style.setProperty("--fx", (ox - (r.left + r.width / 2)).toFixed(1) + "px");
      cell.style.setProperty("--fy", (oy - (r.top + r.height / 2)).toFixed(1) + "px");
      cell.style.setProperty("--fr", rand(-25, 25).toFixed(1) + "deg");
    }
    void fanGrid.offsetWidth;
    requestAnimationFrame(function () { fan.classList.add("open"); });
  }

  function closeFan() {
    fan.classList.remove("open");
    setTimeout(function () {
      if (!fan.classList.contains("open")) { fan.hidden = true; fanGrid.textContent = ""; }
    }, 260);
  }

  document.getElementById("fanBack").addEventListener("click", closeFan);
  document.getElementById("fanDim").addEventListener("click", closeFan);
  fanGrid.addEventListener("click", function (e) { if (e.target === fanGrid) closeFan(); });

  /* ---------- 按鈕 ---------- */

  document.getElementById("deskBack").addEventListener("click", function () {
    location.href = "../index.html" + (key ? "?k=" + encodeURIComponent(key) + "#k=" + encodeURIComponent(key) : "");
  });
  modeBtn.addEventListener("click", function () { setMode(mode === "tidy" ? "mess" : "tidy"); });
  tossBtn.addEventListener("click", toss);
  let findTimer = 0;
  findInput.addEventListener("input", function () {
    clearTimeout(findTimer);
    findTimer = setTimeout(function () {
      finding = findInput.value.trim().toLowerCase();
      applyFind();
    }, 140);
  });
  findInput.addEventListener("keydown", function (e) { if (e.key === "Enter") findInput.blur(); });

  let resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (!bodies.length) return;
      const oldW = W, oldBw = bw;
      if (mode === "mess") rememberMess();
      measure();
      if (Math.abs(oldW - W) < 2) { setTableHeight(H); wake(); return; }
      for (const b of bodies) { b.mx = (b.mx / oldW) * W; b.my = (b.my / oldBw) * bw; }
      sizeBodies();
      setMode(mode, true);
    }, 150);
  });

  /* ---------- 開場 ---------- */

  async function boot() {
    G.blockWebChrome();
    G.bindKeyboard();
    if (key && !DEMO) { G.savePersonal(key); G.pinKey(key); }
    if (!key && !DEMO) {
      waitText.textContent = "請用你的鑰匙網址打開";
      return;
    }
    let items = null;
    while (!items) {
      try {
        items = await fetchLevel("");
      } catch (e) {
        waitText.textContent = "維護中,稍後自動重試";
        await new Promise(function (r) { setTimeout(r, 12000); });
        await reloadConfig();
      }
    }
    measure();
    bodies = items.map(makeBody);
    sizeBodies();
    placeFromSaved();
    mode = "mess";
    if (saved.mode === "tidy") setMode("tidy", true);
    else setMode("mess", true);
    wait.hidden = true;
    bar.hidden = false;
    wake();
  }

  window.__desk = { bodies: function () { return bodies; }, state: function () { return { mode: mode, cam: cam, H: H, W: W, running: running }; } };
  boot();
})();
