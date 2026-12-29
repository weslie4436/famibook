/* 試玩用的假書：書名、封面、內頁都是當場畫出來的，沒有用到任何真的書。 */

const NAMES = ["海風少年", "深夜便當店", "機械貓日記", "第七號球場", "山的另一邊", "雨後偵探", "星星郵差", "慢慢變厲害", "恐龍同學", "屋頂上的菜園", "鯨魚圖書館", "最後一班電車"];
const INKS = [["#0b6e99", "#ffd166", "#ef476f"], ["#3d2c5a", "#ff9f1c", "#fdfcdc"], ["#e4572e", "#17bebb", "#fff3d6"], ["#1b7f4d", "#f7f052", "#f28123"], ["#274c77", "#a3cef1", "#f25c54"], ["#2b2d42", "#8d99ae", "#ef233c"], ["#5a189a", "#ffbe0b", "#fb5607"], ["#f4f1de", "#3d405b", "#e07a5f"], ["#588157", "#dad7cd", "#bc4749"], ["#ffb703", "#023047", "#fb8500"], ["#006d77", "#edf6f9", "#e29578"], ["#9d0208", "#ffba08", "#03071e"]];
const LINES = ["等一下！", "你也聽到了嗎？", "再一次就好。", "原來在這裡…", "快跑！", "這次換我了。", "……", "早安。", "不會吧？！", "一起去吧！", "看，下雪了。", "謝謝你。"];

/** The same number always gives the same picture. */
function dice(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const parse = (id) => { const m = String(id).match(/demo-(\d+)(?:\/(\d+))?/) || [0, 0, 1]; return { s: Number(m[1]), v: Number(m[2] || 1) }; };
const nameOf = (s) => NAMES[s % NAMES.length] + (s >= NAMES.length ? " " + (Math.floor(s / NAMES.length) + 1) : "");
const PAGES = 46;

export function library(n) {
  const lib = { me: { id: "demo", name: "試玩", gm: false, face_rev: 0, prefs: {} }, top: [], series: {}, books: {}, favorites: [], desk: null, desk_at: 0 };
  for (let i = 0; i < n; i++) {
    const title = nameOf(i), id = "demo-" + i;
    lib.top.push(id);
    if (i % 3 !== 2) {
      const vols = [], count = 3 + ((i * 7) % 28), at = Math.min(count, 2 + (i % 5));
      for (let v = 1; v <= count; v++) {
        const bid = id + "/" + v;
        lib.books[bid] = { t: title + " (" + v + ")", n: PAGES * 2 + ((v * 37) % 120), v: v, rtl: 1, cr: 0 };
        if (v < at) lib.books[bid].p = [lib.books[bid].n - 1, 1, v];
        if (v === at) lib.books[bid].p = [Math.round(lib.books[bid].n * 0.36), 0, v];
        vols.push(bid);
      }
      lib.series[id] = { t: title, vols: vols };
    } else {
      lib.books[id] = { t: title, n: PAGES * 2, cr: 0 };
      if (i % 5 === 0) lib.books[id].p = [18, 0, 0];
    }
  }
  return lib;
}

export function book(id) {
  const { s, v } = parse(id), series = s % 3 !== 2, count = 3 + ((s * 7) % 28);
  const pages = [[800, 1200, "single", null, 0]];
  for (let i = 0; i < PAGES; i++) pages.push([1640, 1200, "spread", 820, 0]);
  const reading = series && v === Math.min(count, 2 + (s % 5));
  return {
    id: id, title: nameOf(s) + (series ? " (" + v + ")" : ""), series: "", volume: series ? v : null, rtl: series, pages: pages, leaves: PAGES * 2 + 1,
    next: series && v < count ? "demo-" + s + "/" + (v + 1) : null, prev: null, progress: reading ? { leaf: 33, total: PAGES * 2 + 1, finished: false } : null, bookmarks: [],
  };
}

/* ---------- 畫 ---------- */

function hills(c, r, x, y, w, h, colors) {
  colors.forEach((color, i) => {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y + h);
    let py = y + h * (0.45 + i * 0.2);
    c.lineTo(x, py);
    for (let k = 1; k <= 5; k++) { const ny = y + h * (0.4 + i * 0.2 + r() * 0.16); c.quadraticCurveTo(x + (w * (k - 0.5)) / 5, py - h * 0.09, x + (w * k) / 5, ny); py = ny; }
    c.lineTo(x + w, y + h);
    c.fill();
  });
}

function person(c, r, x, y, s, skin, hair, coat) {
  c.fillStyle = coat;
  c.beginPath(); c.moveTo(x - s * 0.95, y + s * 2.6); c.quadraticCurveTo(x - s * 0.8, y + s * 0.8, x, y + s * 0.75); c.quadraticCurveTo(x + s * 0.8, y + s * 0.8, x + s * 0.95, y + s * 2.6); c.fill();
  c.fillStyle = skin;
  c.beginPath(); c.ellipse(x, y, s * 0.72, s * 0.86, 0, 0, 7); c.fill();
  c.fillStyle = hair;
  c.beginPath(); c.moveTo(x - s * 0.86, y + s * 0.1);
  const n = 7;
  for (let i = 0; i <= n; i++) { const a = Math.PI + (Math.PI * i) / n; c.lineTo(x + Math.cos(a) * s * (1.05 + r() * 0.35), y + Math.sin(a) * s * (1.1 + r() * 0.3) - s * 0.05); c.lineTo(x + Math.cos(a + 0.2) * s * 0.86, y + Math.sin(a + 0.2) * s * 0.9); }
  c.lineTo(x + s * 0.5, y - s * 0.32); c.lineTo(x + s * 0.12, y - s * 0.12); c.lineTo(x - s * 0.2, y - s * 0.36); c.lineTo(x - s * 0.52, y - s * 0.1); c.closePath(); c.fill();
  c.fillStyle = "#16161a";
  const look = (r() - 0.5) * s * 0.14;
  [-1, 1].forEach((e) => { c.beginPath(); c.ellipse(x + e * s * 0.3 + look, y + s * 0.12, s * 0.08, s * 0.15, 0, 0, 7); c.fill(); });
  c.strokeStyle = "#16161a"; c.lineWidth = Math.max(1.5, s * 0.045);
  c.beginPath(); c.arc(x + look, y + s * 0.38, s * 0.17, 0.2, 2.9); c.stroke();
}

const covers = new Map();
export function cover(id) {
  if (covers.has(id)) return covers.get(id);
  const { s, v } = parse(id), r = dice(s * 977 + v * 31 + 5), ink = INKS[s % INKS.length], turn = v % 3;
  const [ground, light, spot] = [ink[turn], ink[(turn + 1) % 3], ink[(turn + 2) % 3]];
  const cv = document.createElement("canvas");
  cv.width = 400; cv.height = 568;
  const c = cv.getContext("2d");
  c.fillStyle = ground; c.fillRect(0, 0, 400, 568);
  c.fillStyle = light;
  c.beginPath(); c.arc(90 + r() * 220, 190 + r() * 60, 95 + r() * 50, 0, 7); c.fill();
  hills(c, r, 0, 230, 400, 338, [spot, ground]);
  person(c, r, 130 + r() * 140, 330, 62, ["#ffe0c2", "#f3c9a0", "#c98d62"][Math.floor(r() * 3)], r() < 0.5 ? "#1d1a26" : light, spot === "#fdfcdc" ? "#30343f" : light);
  c.save();
  c.lineJoin = "round"; c.textAlign = "center";
  const name = nameOf(s), fs = Math.min(84, 372 / name.length);
  c.font = "900 " + fs + "px 'PingFang TC','Noto Sans CJK TC','Noto Sans TC',sans-serif";
  c.lineWidth = 12; c.strokeStyle = "#16161a"; c.strokeText(name, 200, 40 + fs * 0.7);
  c.fillStyle = "#fff"; c.fillText(name, 200, 40 + fs * 0.7);
  c.restore();
  if (s % 3 !== 2) {
    c.fillStyle = "#fff"; c.beginPath(); c.arc(346, 512, 34, 0, 7); c.fill();
    c.fillStyle = "#16161a"; c.textAlign = "center"; c.font = "800 38px -apple-system,sans-serif"; c.fillText(String(v), 346, 526);
  }
  const url = cv.toDataURL("image/jpeg", 0.86);
  covers.set(id, url);
  return url;
}

function bubble(c, r, x, y, text, up) {
  const chars = Array.from(text), rows = 5, cols = Math.ceil(chars.length / rows), fs = 26;
  const w = cols * fs * 0.62 + 34, h = Math.min(chars.length, rows) * fs * 0.62 + 36;
  c.fillStyle = "#fff"; c.strokeStyle = "#16161a"; c.lineWidth = 3;
  c.beginPath(); c.ellipse(x, y, w, h, 0, 0, 7); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(x - 14, y + h - 6); c.lineTo(x + (up ? 26 : -26), y + h + 26); c.lineTo(x + 12, y + h - 8); c.fill();
  c.fillStyle = "#16161a"; c.textAlign = "center"; c.font = "700 " + fs + "px 'PingFang TC','Noto Sans CJK TC','Noto Sans TC',sans-serif";
  chars.forEach((ch, i) => c.fillText(ch, x + ((cols - 1) / 2 - Math.floor(i / rows)) * fs * 1.15, y - ((Math.min(chars.length, rows) - 1) / 2 - (i % rows)) * fs * 1.1 + 9));
}

function panel(c, r, x, y, w, h, ink) {
  c.save();
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  const kind = Math.floor(r() * 4), cx = x + w * (0.35 + r() * 0.3), size = Math.min(w, h) * 0.2;
  c.fillStyle = ["#f7f5ef", ink[1], "#e9e7e1", ink[0]][kind]; c.fillRect(x, y, w, h);
  if (kind === 0 || kind === 3) {      // speed lines
    c.strokeStyle = kind ? "rgba(255,255,255,.5)" : "rgba(20,20,26,.55)";
    for (let i = 0; i < 54; i++) { const a = r() * 6.3, d = size * (1.9 + r()); c.lineWidth = 1 + r() * 4; c.beginPath(); c.moveTo(cx + Math.cos(a) * d, y + h * 0.5 + Math.sin(a) * d); c.lineTo(cx + Math.cos(a) * 1500, y + h * 0.5 + Math.sin(a) * 1500); c.stroke(); }
  } else {
    hills(c, r, x, y + h * 0.1, w, h * 0.95, kind === 1 ? [ink[0], ink[2]] : ["#bdbab2", "#8f8c85"]);
  }
  person(c, r, cx, y + h * (0.5 + r() * 0.08), size, "#fbe3cc", r() < 0.6 ? "#1d1a26" : ink[2], kind === 2 ? "#4a4a52" : ink[2]);
  bubble(c, r, x + w * (r() < 0.5 ? 0.17 : 0.83), y + h * 0.33, LINES[Math.floor(r() * LINES.length)], r() < 0.5);
  c.restore();
  c.strokeStyle = "#16161a"; c.lineWidth = 5; c.strokeRect(x, y, w, h);
}

function half(c, seed, x, w, h, ink, num) {
  const r = dice(seed), m = 44, g = 16;
  const rows = [[1], [0.55, 0.45], [0.4, 0.6], [1]].sort(() => r() - 0.5).slice(0, 3);
  const tall = rows.map(() => 0.8 + r() * 0.5), sum = tall.reduce((a, b) => a + b, 0);
  let y = m;
  rows.forEach((row, i) => {
    const ph = ((h - m * 2 - 26 - g * 2) * tall[i]) / sum;
    let px = x + m;
    row.forEach((part) => { const pw = (w - m * 2 - g * (row.length - 1)) * part; panel(c, r, px, y, pw, ph, ink); px += pw + g; });
    y += ph + g;
  });
  c.fillStyle = "#16161a"; c.textAlign = "center"; c.font = "600 22px -apple-system,sans-serif"; c.fillText(String(num), x + w / 2, h - 20);
}

const drawn = new Map();
export function page(id, n, small) {
  const key = id + "|" + n + (small ? "s" : "");
  if (drawn.has(key)) return drawn.get(key);
  if (!small && drawn.size > 260) drawn.clear();
  const k = small ? 0.12 : 1;
  const { s, v } = parse(id), ink = INKS[s % INKS.length];
  const cv = document.createElement("canvas");
  cv.width = Math.round((n ? 1640 : 800) * k); cv.height = Math.round(1200 * k);
  const c = cv.getContext("2d");
  c.scale(k, k);
  c.fillStyle = "#fdfcf8"; c.fillRect(0, 0, 1640, 1200);
  const seed = s * 7919 + v * 131 + n * 17, rtl = s % 3 !== 2;
  if (!n) {
    hills(c, dice(seed), 60, 420, 680, 620, ["#d8d4ca", "#a9a59b"]);
    person(c, dice(seed + 1), 400, 560, 130, "#fbe3cc", "#1d1a26", ink[2]);
    c.fillStyle = "#16161a"; c.textAlign = "center"; c.font = "900 104px 'PingFang TC','Noto Sans CJK TC','Noto Sans TC',sans-serif"; c.fillText(nameOf(s), 400, 250, 700);
    c.font = "600 40px 'PingFang TC','Noto Sans CJK TC',sans-serif"; c.fillText(rtl ? "第 " + v + " 集" : "試玩本", 400, 330);
  } else {
    half(c, seed, 0, 820, 1200, ink, n * 2 + (rtl ? 1 : 0));
    half(c, seed + 7, 820, 820, 1200, ink, n * 2 + (rtl ? 0 : 1));
  }
  const p = new Promise((done) => cv.toBlob((b) => done(URL.createObjectURL(b)), "image/jpeg", 0.85));
  drawn.set(key, p);
  return p;
}
