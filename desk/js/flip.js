/* 翻一頁：頁面沿著書背捲起來、翻過去，底下是下一頁。直放翻單頁，橫放翻半邊跨頁。 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const STRIPS = 8;        // the page bends in this many narrow strips
const LAP = 7;           // each strip runs this far under the next: seen nearly edge-on, less than that lets light through
const BEND = 1.2;       // how far the free edge runs ahead of the spine side, in radians

/** A window onto part of a sheet (from x0 to x1), as a picture of its own. */
export function slice(sheet, x0, x1) {
  const box = document.createElement("div");
  box.className = "rd-slice";
  box.style.width = (x1 - x0) + "px";
  box.style.height = sheet.offsetHeight + "px";
  const copy = sheet.cloneNode(true);
  copy.style.cssText = "position:absolute;top:0;left:" + -x0 + "px;width:" + sheet.offsetWidth + "px;height:" + sheet.offsetHeight + "px;transform:none;transition:none;will-change:auto";
  copy.querySelectorAll("img").forEach((im) => { im.decoding = "sync"; im.style.transition = "none"; });
  box.appendChild(copy);
  return box;
}

const seamOf = (sheet) => Number(sheet.dataset.seam || 0);

/**
 * cur / to are panes; side is where the page being turned to lies ("left" or "right").
 * Returns null when these two screens cannot be flipped (one page against two, or nothing drawn yet).
 * set(p) with p from 0 (not turned) to 1 (turned); end() puts both panes back as they were.
 */
export function createFlip(stage, cur, to, side, rtl) {
  const a = cur.querySelector(".rd-sheet"), b = to.querySelector(".rd-sheet");
  if (!a || !b || !a.offsetWidth || !b.offsetWidth) return null;
  const W = stage.clientWidth;
  const two = !!(seamOf(a) && seamOf(b));
  if (!two && (seamOf(a) || seamOf(b))) return null;

  const root = document.createElement("div");
  root.className = "rd-flip";
  root.style.perspective = Math.round(Math.max(1500, W * 4)) + "px";
  let dir, hinge, front, back = null, turned;
  if (two) {
    dir = side === "left" ? -1 : 1;                        // the half that lifts
    const sa = seamOf(a), sb = seamOf(b);
    hinge = a.offsetLeft + sa;
    front = { sheet: a, spine: sa, len: dir < 0 ? sa : a.offsetWidth - sa, dir: dir };
    back = { sheet: b, spine: sb, len: dir < 0 ? b.offsetWidth - sb : sb, dir: -dir };
    const leftOf = "inset(0 " + (W - hinge) + "px 0 0)", rightOf = "inset(0 0 0 " + hinge + "px)";
    cur.style.clipPath = dir < 0 ? rightOf : leftOf;
    to.style.clipPath = dir < 0 ? leftOf : rightOf;
    to.style.transition = "none";
    to.style.transform = "none";
    turned = (p) => p;
  } else {
    // One page: the spine is on the right for manga. Going on, this page leaves; going back, the last one returns.
    const onward = (side === "left") === !!rtl;
    const sheet = onward ? a : b;
    dir = rtl ? -1 : 1;
    hinge = sheet.offsetLeft + (rtl ? sheet.offsetWidth : 0);
    front = { sheet: sheet, spine: rtl ? sheet.offsetWidth : 0, len: sheet.offsetWidth, dir: dir };
    if (onward) {
      to.style.transition = "none";
      to.style.transform = "none";
      cur.style.visibility = "hidden";
    }
    turned = onward ? (p) => p : (p) => 1 - p;
  }

  const cast = document.createElement("div");
  cast.className = "rd-cast";                              // the shadow the lifted page throws on what lies under it
  const floor = front.sheet === a && !two ? b : a;
  cast.style.cssText = "left:" + floor.offsetLeft + "px;top:" + floor.offsetTop + "px;width:" + floor.offsetWidth + "px;height:" + floor.offsetHeight + "px";
  root.appendChild(cast);
  const L = Math.max(front.len, back ? back.len : 0);
  const sw = L / STRIPS;
  const joints = [];
  const shades = [];

  /** One side of one strip: the part of the sheet between i and i+1 strips from the spine. */
  function face(of, i, isBack) {
    const more = i < STRIPS - 1 ? LAP : 0;
    const near = i * sw, far = (i + 1) * sw + more;
    const x0 = of.dir < 0 ? of.spine - far : of.spine + near;
    const n = document.createElement("div");
    n.className = "rd-face" + (isBack ? " is-back" : "");
    n.style.width = (far - near) + "px";
    n.style.height = of.sheet.offsetHeight + "px";
    n.style.top = of.sheet.offsetTop + "px";
    n.style.left = (dir < 0 ? -(sw + more) : 0) + "px";
    n.appendChild(slice(of.sheet, x0, x0 + far - near));
    // two fades, one from each edge of the strip, so the shade runs on evenly from strip to strip
    const s = document.createElement("i"), e = document.createElement("i");
    const toRight = isBack ? dir > 0 : dir < 0;             // is the spine side of this strip on its right?
    s.className = toRight ? "at-right" : "at-left";
    e.className = toRight ? "at-left" : "at-right";
    n.appendChild(s);
    n.appendChild(e);
    shades.push({ el: s, i: i - 0.5, back: isBack }, { el: e, i: i + 0.5, back: isBack });
    return n;
  }

  let into = root;
  for (let i = 0; i < STRIPS; i++) {
    const j = document.createElement("div");
    j.className = "rd-joint";
    j.style.left = (i ? dir * sw : hinge) + "px";
    j.appendChild(face(front, i, false));
    if (back) {
      j.appendChild(face(back, i, true));
    } else {
      const paper = document.createElement("div");
      paper.className = "rd-face is-back is-paper";
      paper.style.cssText = "width:" + (sw + LAP) + "px;height:" + front.sheet.offsetHeight + "px;top:" + front.sheet.offsetTop + "px;left:" + (dir < 0 ? -(sw + LAP) : 0) + "px";
      j.appendChild(paper);
    }
    into.appendChild(j);
    joints.push(j);
    into = j;
  }
  stage.appendChild(root);

  const reach = (base, bend) => {
    let x = 0;
    for (let i = 0; i < STRIPS; i++) x += Math.cos(base + (bend * i) / (STRIPS - 1));
    return x / STRIPS;
  };

  /** The free edge is where the finger put it; find how much the page leans (base) and curls (bend) to get there. */
  function shape(q) {
    const want = two ? 1 - 2 * q : 1 - q;
    let bend = BEND * Math.sin(Math.PI * clamp(q, 0, 1));
    let lo = 0, hi;
    if (reach(0, bend) < want) {                            // barely lifted: flat at the spine, only the edge curls up
      hi = bend;
      for (let n = 0; n < 12; n++) { const m = (lo + hi) / 2; if (reach(0, m) > want) lo = m; else hi = m; }
      return [0, lo];
    }
    if (two) bend = Math.min(bend, BEND * 0.8);
    hi = Math.PI;
    for (let n = 0; n < 14; n++) { const m = (lo + hi) / 2; if (reach(m, bend) > want) lo = m; else hi = m; }
    if (lo + bend > Math.PI) bend = Math.PI - lo;           // the page cannot go through the one it lands on
    return [lo, bend];
  }

  return {
    /** How far a finger travels for a whole turn. */
    travel: two ? L * 2 : L,
    set(p) {
      const q = clamp(turned(p), 0, 1);
      const [base, bend] = shape(q);
      const add = bend / (STRIPS - 1);
      joints.forEach((j, i) => { j.style.transform = "rotateY(" + (-dir * (i ? add : base)).toFixed(4) + "rad)"; });
      for (const s of shades) {
        const lean = Math.max(0, Math.sin(clamp(base + add * clamp(s.i, 0, STRIPS - 1), 0, Math.PI)));
        s.el.style.opacity = (s.back ? 0.3 * lean : 0.4 * lean * lean).toFixed(3);
      }
      cast.style.opacity = (0.22 * (two ? Math.sin(Math.PI * q) : 1 - q)).toFixed(3);
    },
    end() {
      root.remove();
      for (const pane of [cur, to]) { pane.style.clipPath = ""; pane.style.visibility = ""; }
    },
  };
}
