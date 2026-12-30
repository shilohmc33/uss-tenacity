// Berthing v6 geometry. Loaded only when Berthing is visited with ?decks3d=1.
// Berthing is wider than the Bridge-scale design space, so this per-deck map keeps the whole room inside fractions 0.03..0.97.
export const BERTHING_MAP = { ax: 23.6, az: 17.9, bx: -12.85, bz: -8.85 };
const M = BERTHING_MAP;

function segDist(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}
function inside(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function box(p) {
  return {
    x0: Math.min(...p.map(q => q[0])), x1: Math.max(...p.map(q => q[0])),
    z0: Math.min(...p.map(q => q[1])), z1: Math.max(...p.map(q => q[1])),
  };
}
function hitPoly(x, z, p, pad) {
  if (inside(x, z, p)) return true;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (segDist(x, z, p[j], p[i]) < pad) return true;
  return false;
}

export function createBerthingGeometry(fp, radius = 0.26) {
  const walls = fp["Wall inner outline"];
  const floors = Object.values(fp._walkable);
  const solids = Object.entries(fp).filter(([k]) => !k.startsWith("_") && !k.startsWith("Wall "))
    .map(([name, p]) => ({ name, p, ...box(p) }));
  const buckets = new Map();
  function bucket(i, j) {
    const key = i + "," + j;
    if (!buckets.has(key)) {
      const overlaps = b => b.x1 >= i - 1 && b.x0 <= i + 2 && b.z1 >= j - 1 && b.z0 <= j + 2;
      const we = [];
      for (let k = 0; k < walls.length; k++) {
        const a = walls[k], b = walls[(k + 1) % walls.length];
        if (overlaps(box([a, b]))) we.push([a, b]);
      }
      buckets.set(key, { solids: solids.filter(overlaps), we });
    }
    return buckets.get(key);
  }
  function hit(x, z, pad = radius) {
    if (!inside(x, z, walls) || !floors.some(p => inside(x, z, p))) return "InteriorWall";
    const b = bucket(Math.floor(x), Math.floor(z));
    for (let k = 0; k < (pad <= 1 ? b.we.length : walls.length); k++) {
      const [a, c] = pad <= 1 ? b.we[k] : [walls[k], walls[(k + 1) % walls.length]];
      if (segDist(x, z, a, c) < pad) return "InteriorWall";
    }
    for (const s of pad <= 1 ? b.solids : solids) {
      if (x < s.x0 - pad || x > s.x1 + pad || z < s.z0 - pad || z > s.z1 + pad) continue;
      if (hitPoly(x, z, s.p, pad)) return s.name;
    }
    return null;
  }
  const X = fx => M.ax * fx + M.bx, Z = fy => M.az * fy + M.bz;
  const toDeck = (x, z) => [(x - M.bx) / M.ax, (z - M.bz) / M.az];
  const isClearFrac = (fx, fy) => hit(X(fx), Z(fy), radius) === null;
  function clearSegmentFrac(ax, ay, bx, by) {
    const x0 = X(ax), z0 = Z(ay), x1 = X(bx), z1 = Z(by);
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.03));
    for (let i = 0; i <= n; i++) if (hit(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, radius)) return false;
    return true;
  }
  // Glass partitions are only 7 cm thick. Inflated obstacles are wider than these cells,
  // but also require every unobstructed segment to clear the exact inflated footprint.
  const cols = 150, rows = 100, walk = new Uint8Array(cols * rows);
  let walkable = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (isClearFrac((cx + 0.5) / cols, (cy + 0.5) / rows)) { walk[cy * cols + cx] = 1; walkable++; }
  }

  // Seats have no supplied stands. Crew walk to a clear point beside each one, then sit.
  // Root Y puts the Sit-clip hips (0.58 m above the root) on the measured seat top.
  const SIT_HIPS = 0.58;
  const seats = {};
  const seatDefs = [
    ["bunkChair", "Bunk room chair", 0.465], ["bench", "East lobby bench", 0.46],
    ["sofaL", "Common sofa left", 0.45], ["sofaR", "Common sofa right", 0.45],
    ["chair1", "Common chair 1", 0.43], ["chair2", "Common chair 2", 0.43], ["games", "Games chair 1", 0.465],
  ];
  for (const [id, name, top] of seatDefs) {
    const g = fp._seats[name];
    const x = g.x, z = g.z;
    let stand = null, best = Infinity;
    for (let dx = -1.6; dx <= 1.6; dx += 0.1) for (let dz = -1.6; dz <= 1.6; dz += 0.1) {
      const px = +(x + dx).toFixed(3), pz = +(z + dz).toFixed(3);
      if (hit(px, pz, 0.38)) continue;
      // Prefer a spot in front (south) of the south-facing seat, then the nearest clear spot.
      const score = Math.hypot(dx, dz) + (dz < 0.4 ? 1.2 : 0) + Math.abs(dx) * 0.4;
      if (score < best) { best = score; stand = [px, pz]; }
    }
    seats[id] = { id, name, x, z, top, y: +(top - SIT_HIPS).toFixed(3), yaw: 0, stand };
  }
  return {
    fp, hit, seats, toDeck,
    pathing: { deck: "berthing", cols, rows, walk, isClearFrac, clearSegmentFrac },
    stats: { cols, rows, walkable, blocked: cols * rows - walkable },
  };
}
