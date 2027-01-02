// Quarters geometry, one cabin tier at a time (ltjg v6, lt/ltcmdr/cmdr v7). Loaded only with ?decks3d=1.
// One map for all four tiers keeps every room and lift car inside fractions 0.03..0.97.
export const QUARTERS_MAP = { ax: 14.0, az: 12.8, bx: -7.0, bz: -7.64 };
const M = QUARTERS_MAP;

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

export function createQuartersGeometry(fp, radius = 0.26, tier = "ltjg") {
  const walls = fp["Wall inner outline"];
  const floors = Object.values(fp._walkable);
  // Only _solids block walking: the ring, stretching mats and fencing strip are thin walkable pads.
  const solidNames = fp._solids || Object.keys(fp).filter(k => !k.startsWith("_") && !k.startsWith("Wall ") && !/walkable pad/.test(k));
  const solids = solidNames.map(name => [name, fp[name]])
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
  // Exact segment clearance: a graze of an inflated corner can be shorter than a 0.03 m sample step
  // (sofaL route clipped North table west over ~0.017 m), so test segment/edge distance, not samples.
  const cross = (ax, az, bx, bz, cx, cz) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  function segSegDist(a, b, c, d) {
    const d1 = cross(a[0], a[1], b[0], b[1], c[0], c[1]), d2 = cross(a[0], a[1], b[0], b[1], d[0], d[1]);
    const d3 = cross(c[0], c[1], d[0], d[1], a[0], a[1]), d4 = cross(c[0], c[1], d[0], d[1], b[0], b[1]);
    if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return 0;
    return Math.min(segDist(a[0], a[1], c, d), segDist(b[0], b[1], c, d), segDist(c[0], c[1], a, b), segDist(d[0], d[1], a, b));
  }
  function segHitsPoly(a, b, p, pad) {
    if (inside(a[0], a[1], p) || inside(b[0], b[1], p)) return true;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (segSegDist(a, b, p[j], p[i]) < pad) return true;
    return false;
  }
  function clearSegmentFrac(ax, ay, bx, by) {
    const a = [X(ax), Z(ay)], b = [X(bx), Z(by)];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.03));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + (b[0] - a[0]) * i / n, z = a[1] + (b[1] - a[1]) * i / n;
      if (!inside(x, z, walls) || !floors.some(p => inside(x, z, p))) return false;
    }
    for (let k = 0; k < walls.length; k++) if (segSegDist(a, b, walls[k], walls[(k + 1) % walls.length]) < radius) return false;
    for (const s of solids) {
      if (Math.min(a[0], b[0]) > s.x1 + radius || Math.max(a[0], b[0]) < s.x0 - radius ||
          Math.min(a[1], b[1]) > s.z1 + radius || Math.max(a[1], b[1]) < s.z0 - radius) continue;
      if (segHitsPoly(a, b, s.p, radius)) return false;
    }
    return true;
  }
  // Glass partitions are only 7 cm thick. Inflated obstacles are wider than these cells,
  // but also require every unobstructed segment to clear the exact inflated footprint.
  const cols = 140, rows = 128, walk = new Uint8Array(cols * rows);
  let walkable = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (isClearFrac((cx + 0.5) / cols, (cy + 0.5) / rows)) { walk[cy * cols + cx] = 1; walkable++; }
  }

  // Seats: approach points and yaw from the file. yaw_deg 0 = south, counter-clockwise from above,
  // which matches Three.js rotation.y (positive turns south toward east).
  const seats = {};
  const seatIds = {
    "Desk": "desk", "Bunkmate desk": "bunkdesk", "Guest Chair": "guest", "Sofa": "sofa",
    "Lounge Chair": "lounge", "Dining chair 1": "dining1", "Dining chair 2": "dining2",
    "Chess chair 1": "chess1", "Chess chair 2": "chess2",
  };
  for (const [name, g] of Object.entries(fp._seats || {})) {
    const id = seatIds[name] || name;
    seats[id] = { id, name, x: g.x, z: g.z, top: g.seat_y, fileTop: g.seat_y,
      yaw: +(((g.yaw_deg || 0) * Math.PI / 180).toFixed(6)), yawDeg: g.yaw_deg || 0, facing: g.facing,
      stand: [g.approach.x, g.approach.z], node: id === "desk" ? "desk" : id === "guest" ? "guest" : null };
  }
  // Your Rack: lie on the bed at the file's marker (on the mattress). Head north, except the cmdr bed
  // which runs east-west with the head to the west (2D lieRot -pi/2).
  const rack = fp._stands["Your Rack"];
  const bedName = Object.keys(fp).find(k => /^Your Rack bed/.test(k));
  const lie = { x: rack.marker.x, z: rack.marker.z, mattress_y: 0.63, headWest: tier === "cmdr", bed: bedName };
  // Sleeping alcove platforms are walkable pads 0.12 m above the main floor.
  const fh = fp._floor_heights || {};
  const pads = [];
  for (const [k, p] of Object.entries(fp)) {
    if (k.startsWith("_") || !Array.isArray(p) || !/walkable pad/.test(k)) continue;
    pads.push({ name: k, p, h: fh["alcove platform top"] ?? 0.12, ...box(p) });
  }
  function floorHeight(x, z) {
    let h = 0;
    for (const q of pads) {
      if (x < q.x0 || x > q.x1 || z < q.z0 || z > q.z1) continue;
      if (inside(x, z, q.p)) h = Math.max(h, q.h);
    }
    return h;
  }
  return {
    fp, hit, seats, toDeck, floorHeight, lie, tier,
    
    pathing: { deck: "quarters", cols, rows, walk, isClearFrac, clearSegmentFrac },
    stats: { cols, rows, walkable, blocked: cols * rows - walkable },
  };
}
