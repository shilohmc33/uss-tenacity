import { DECKS, DECK_ORDER, COLS, ROWS } from "./data.js";
import { clamp, inRect } from "./util.js";
const inAny = (fx, fy, list) => list.some(r => inRect(fx, fy, r));
// Optional high-res 3D walk grids registered only when ?decks3d=1 activates on a deck.
// When absent (default 2D mode), all functions use the exact unchanged 60x40 2D grid.
const WALK3D = Object.create(null);
export function setDeck3DPathing(deck, cfg) {
  if (cfg) WALK3D[deck] = cfg;
  else delete WALK3D[deck];
}
export function getDeck3DPathing(deck) { return WALK3D[deck] || null; }

// Coarse fallback grid from the data.js rectangles (used only until / unless the painted masks load).
export function rectGrid(base, blocks) {
  const g = new Uint8Array(COLS * ROWS);
  for (let cy = 0; cy < ROWS; cy++) for (let cx = 0; cx < COLS; cx++) {
    const fx = (cx + 0.5) / COLS, fy = (cy + 0.5) / ROWS;
    g[cy * COLS + cx] = inAny(fx, fy, base) && !inAny(fx, fy, blocks) ? 1 : 0;
  }
  return g;
}
for (const d of DECK_ORDER) { const dk = DECKS[d]; dk.walk = rectGrid(dk.base, dk.blocks); dk.walkSrc = "rects"; }
// Sample the painted walk masks (assets/walk-<deck>.png, white = floor) into the 60x40 grid:
// a cell is floor when at least half of its pixels are white. Returns the decks that got a mask.
export function applyWalkMasks(IMG) {
  const used = [];
  for (const d of DECK_ORDER) {
    if (DECKS[d].cabin) continue;                      // the quarters' grid follows the cabin tier (js/cabin.js)
    const im = IMG["walk-" + d]; if (!im) continue;
    DECKS[d].walk = sampleMask(im); DECKS[d].walkSrc = "mask"; used.push(d);
  }
  return used;
}
export function sampleMask(im) {
  const cw = 16, ch = 16, c = document.createElement("canvas"); c.width = COLS * cw; c.height = ROWS * ch;
  const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingEnabled = true;
  x.drawImage(im, 0, 0, c.width, c.height);
  const px = x.getImageData(0, 0, c.width, c.height).data, g = new Uint8Array(COLS * ROWS);
  for (let cy = 0; cy < ROWS; cy++) for (let cx = 0; cx < COLS; cx++) {
    let n = 0;
    for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) if (px[((cy * ch + yy) * c.width + cx * cw + xx) * 4] > 127) n++;
    g[cy * COLS + cx] = n * 2 >= cw * ch ? 1 : 0;
  }
  return g;
}
function gridOf(deck) {
  const g3 = WALK3D[deck];
  if (g3) return { W: g3.walk, cols: g3.cols, rows: g3.rows, g3 };
  return { W: DECKS[deck].walk, cols: COLS, rows: ROWS, g3: null };
}
export const cellOf = (fx, fy, cols = COLS, rows = ROWS) => [clamp(Math.floor(fx * cols), 0, cols - 1), clamp(Math.floor(fy * rows), 0, rows - 1)];
export const cellCenter = (cx, cy, cols = COLS, rows = ROWS) => [(cx + 0.5) / cols, (cy + 0.5) / rows];
export function isWalkable(deck, fx, fy) {
  const { W, cols, rows, g3 } = gridOf(deck);
  if (g3 && g3.isClearFrac) return g3.isClearFrac(fx, fy);
  const c = cellOf(fx, fy, cols, rows);
  return !!W[c[1] * cols + c[0]];
}
export function nearestWalkable(deck, fx, fy) {
  const { W, cols, rows } = gridOf(deck);
  const c = cellOf(fx, fy, cols, rows);
  if (W[c[1] * cols + c[0]]) return c;
  const maxR = Math.max(30, Math.ceil(Math.max(cols, rows) * 0.5));
  const sx = 960 / cols, sy = 640 / rows;
  // nearest by true (design-px) distance within a growing ring, so the Lt stops at the closest floor tile
  for (let rad = 1; rad < maxR; rad++) {
    let best = null, bd = Infinity;
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
      const nx = c[0] + dx, ny = c[1] + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || !W[ny * cols + nx]) continue;
      const d2 = (dx * sx) ** 2 + (dy * sy) ** 2;
      if (d2 < bd) { bd = d2; best = [nx, ny]; }
    }
    if (best) return best;
  }
  return c;
}
// Fractional coordinates of the nearest walkable cell on the active grid (60x40 in 2D, 120x80 in 3D Engineering).
export function nearestWalkablePoint(deck, fx, fy) {
  const { cols, rows } = gridOf(deck);
  const c = nearestWalkable(deck, fx, fy);
  return cellCenter(c[0], c[1], cols, rows);
}
// A* (4-dir; binary min-heap when grid > 3000 cells so 120x80 3D pathing stays <1ms)
export function findPath(deck, fx0, fy0, fx1, fy1) {
  const { W, cols, rows, g3 } = gridOf(deck);
  const s = nearestWalkable(deck, fx0, fy0), g = nearestWalkable(deck, fx1, fy1);
  const si = s[1] * cols + s[0], gi = g[1] * cols + g[0];
  if (si === gi) {
    if (g3 && g3.isClearFrac(fx1, fy1) && clearLine(deck, fx0, fy0, fx1, fy1)) {
      return Math.hypot((fx1 - fx0) * 960, (fy1 - fy0) * 640) > 2 ? [[fx1, fy1]] : [];
    }
    return [];
  }
  const N = cols * rows, came = new Int32Array(N).fill(-1), gs = new Float32Array(N).fill(Infinity),
    fs = new Float32Array(N).fill(Infinity), closed = new Uint8Array(N), inOpen = new Uint8Array(N);
  const heap = [];
  const hPush = (idx) => {
    let k = heap.length; heap.push(idx); inOpen[idx] = 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (fs[heap[p]] <= fs[heap[k]]) break;
      const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p;
    }
  };
  const hPop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let k = 0;
      while (true) {
        let l = k * 2 + 1, r = l + 1, m = k;
        if (l < heap.length && fs[heap[l]] < fs[heap[m]]) m = l;
        if (r < heap.length && fs[heap[r]] < fs[heap[m]]) m = r;
        if (m === k) break;
        const t = heap[k]; heap[k] = heap[m]; heap[m] = t; k = m;
      }
    }
    inOpen[top] = 0;
    return top;
  };
  const h = i => Math.abs(i % cols - g[0]) + Math.abs(((i / cols) | 0) - g[1]);
  gs[si] = 0; fs[si] = h(si); hPush(si);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (heap.length) {
    const cur = hPop();
    if (closed[cur]) continue;
    if (cur === gi) {
      const path = []; let n = cur;
      while (n !== -1 && n !== si) { path.push(n); n = came[n]; }
      path.reverse();
      const pts = path.map(i => cellCenter(i % cols, (i / cols) | 0, cols, rows)), out = [];
      for (let p = 0; p < pts.length; p++) {
        if (p > 0 && p < pts.length - 1) {
          const a = out.length ? out[out.length - 1] : cellCenter(s[0], s[1], cols, rows), b = pts[p], c2 = pts[p + 1];
          if ((b[0] - a[0]) * (c2[1] - b[1]) === (b[1] - a[1]) * (c2[0] - b[0])) continue;
        }
        out.push(pts[p]);
      }
      if (g3 && g3.isClearFrac(fx1, fy1)) {
        const lastPt = out.length ? out[out.length - 1] : cellCenter(s[0], s[1], cols, rows);
        if (clearLine(deck, lastPt[0], lastPt[1], fx1, fy1)) out.push([fx1, fy1]);
      }
      return smooth(deck, fx0, fy0, out);
    }
    closed[cur] = 1;
    const cx = cur % cols, cy = (cur / cols) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const ni = ny * cols + nx;
      if (!W[ni] || closed[ni]) continue;
      const ng = gs[cur] + 1;
      if (ng < gs[ni]) { gs[ni] = ng; fs[ni] = ng + h(ni); came[ni] = cur; hPush(ni); }
    }
  }
  return null;
}
// String-pull a cell path (pass 08, audit C6): from each kept point, skip ahead to the farthest waypoint still in clear
// line of sight on the walk mask (sampled every 4 px, with +/-6 px of shoulder room in 2D; exact inflated-solid
// clearance sampled every 0.08m in 3D), then drop waypoints closer than 8 px.
function clearLine(deck, x0, y0, x1, y1) {
  const g3 = WALK3D[deck];
  if (g3 && g3.clearSegmentFrac) return g3.clearSegmentFrac(x0, y0, x1, y1);
  const dx = (x1 - x0) * 960, dy = (y1 - y0) * 640, d = Math.hypot(dx, dy);
  if (d < 1) return true;
  const nx = -dy / d * 6 / 960, ny = dx / d * 6 / 640;
  for (let s = 0; s <= d; s += 4) {
    const k = s / d, x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k;
    if (!isWalkable(deck, x, y) || !isWalkable(deck, x + nx, y + ny) || !isWalkable(deck, x - nx, y - ny)) return false;
  }
  return true;
}
// Nearest clear point from which both ends of a blocked segment are in clear line of sight.
function clearVia(deck, ax, ay, bx, by) {
  let best = null, bestLen = Infinity;
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  for (let r = 1; r <= 12; r++) {
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = mx + dx * 0.05 / 1, y = my + dy * 0.05;
      if (!isWalkable(deck, x, y)) continue;
      if (!clearLine(deck, ax, ay, x, y) || !clearLine(deck, x, y, bx, by)) continue;
      const len = Math.hypot(x - ax, y - ay) + Math.hypot(bx - x, by - y);
      if (len < bestLen) { bestLen = len; best = [x, y]; }
    }
    if (best) return best;
  }
  return null;
}
export function smooth(deck, fx0, fy0, pts) {
  if (!pts || pts.length < 2 || !isWalkable(deck, fx0, fy0)) return pts;
  const out = []; let ax = fx0, ay = fy0, i = 0;
  while (i < pts.length) {
    let j = pts.length - 1;
    while (j > i && !clearLine(deck, ax, ay, pts[j][0], pts[j][1])) j--;
    // 3D grids are 4-connected, so the next cell centre can be out of clear line of sight around an inflated corner.
    // Go there via a nearby clear point instead of walking the blocked straight segment.
    const g3 = WALK3D[deck];
    if (g3 && j === i && !clearLine(deck, ax, ay, pts[j][0], pts[j][1])) {
      const via = clearVia(deck, ax, ay, pts[j][0], pts[j][1]);
      if (via) out.push(via);
    }
    out.push(pts[j]); ax = pts[j][0]; ay = pts[j][1]; i = j + 1;
  }
  const res = []; let px = fx0, py = fy0;
  out.forEach((p, k) => {
    if (k === out.length - 1 || Math.hypot((p[0] - px) * 960, (p[1] - py) * 640) >= 8) { res.push(p); px = p[0]; py = p[1]; return; }
    // Dropping a short corner waypoint is only safe if the segment that replaces it is still clear.
    const nx = out[k + 1];
    if (WALK3D[deck] && !clearLine(deck, px, py, nx[0], nx[1])) { res.push(p); px = p[0]; py = p[1]; }
  });
  return res;
}
// Is the Lt standing somewhere sane? (used after load / mask swap)
export function snapToFloor(L) {
  if (!DECKS[L.deck] || isWalkable(L.deck, L.x, L.y)) return false;
  const { cols, rows } = gridOf(L.deck);
  const c = cellCenter(...nearestWalkable(L.deck, L.x, L.y), cols, rows); L.x = c[0]; L.y = c[1]; return true;
}
