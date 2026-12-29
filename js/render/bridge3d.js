// Bridge v5 geometry for the opt-in 3D deck renderer. Only loaded when the Bridge is visited.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const BRIDGE_STATIONS = {
  msd:          { name: "Science fwd",     face: "left",  marker: [-7.18, -1.15], marker3: [-7.55, 1.25, -1.15] },
  chair:        { name: "Captain",         face: "down",  marker: [-0.02, -0.91], seat: "Captain chair" },
  fo:           { name: "First Officer",   face: "down",  marker: [-0.987, -0.80], seat: "FO chair" },
  counsel:      { name: "Counsellor",      face: "down",  marker: [0.95, -0.80], seat: "Counsellor chair" },
  conn:         { name: "Conn",            face: "down",  marker: [-2.216, 2.36], seat: "Conn chair" },
  ops:          { name: "Ops",             face: "down",  marker: [2.067, 2.36], seat: "Ops chair" },
  tactical:     { name: "Tactical",        face: "down",  marker: [-0.018, -2.90], marker3: [-0.018, 1.30, -2.85] },
  science2:     { name: "Science aft",     face: "down",  marker: [-7.18, -0.40], seat: "Science aft stool" },
  engineering:  { name: "Engineering",     face: "right", marker: [7.18, -1.15], marker3: [7.55, 1.25, -1.15] },
  engineering2: { name: "Engineering aft", face: "down",  marker: [7.18, -0.40], seat: "Engineering aft stool" },
  mission_ops:  { name: "Mission Ops",     face: "down",  marker: [-4.731, 1.013], marker3: [-4.731, 0.55, 1.013] },
  environment:  { name: "Environment",     face: "down",  marker: [4.694, 1.013], marker3: [4.694, 0.55, 1.013] },
  lift:         { name: "Turbolift port",  face: "up",    marker: [-5.17775, -4.30], marker3: [-5.17775, 1.65, -4.30] },
  lift2:        { name: "Turbolift stbd",  face: "up",    marker: [5.10325, -4.30], marker3: [5.10325, 1.65, -4.30] },
};

function segDist(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l ? clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l, 0, 1) : 0;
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
function edgeDist(x, z, p) {
  let d = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) d = Math.min(d, segDist(x, z, p[j], p[i]));
  return d;
}
function bounds(p) {
  return {
    x0: Math.min(...p.map(q => q[0])), x1: Math.max(...p.map(q => q[0])),
    z0: Math.min(...p.map(q => q[1])), z1: Math.max(...p.map(q => q[1])),
  };
}

export function createBridgeGeometry(fp, toDeck, radius = 0.26) {
  const regions = Object.entries(fp._walkable).map(([name, p]) => ({ name, p }));
  const find = prefix => regions.find(r => r.name.startsWith(prefix)).p;
  const ring = find("Raised aft ring");
  const ramps = regions.filter(r => r.name.startsWith("Ramp ")).map(r => ({ ...bounds(r.p), name: r.name }));
  const dais = find("Command dais");
  const step1 = bounds(find("Dais step 1")), step2 = bounds(find("Dais step 2"));
  const walls = fp["Wall inner outline"];
  const inRect = (x, z, b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1;

  function floor(x, z) {
    for (const r of ramps) {
      // The exported ramp starts 2 cm south of the ring; join that narrow seam to the top of the ramp.
      if (x >= r.x0 && x <= r.x1 && z >= -1.0 && z <= r.z1) {
        return 0.30 * (r.z1 - clamp(z, r.z0, r.z1)) / (r.z1 - r.z0);
      }
    }
    if (inside(x, z, ring)) return 0.30;
    if (inside(x, z, dais)) return 0.15;
    if (inRect(x, z, step1)) return 0.15 - 0.05 * (z - step1.z0) / (step1.z1 - step1.z0);
    if (inRect(x, z, step2)) return 0.10 - 0.10 * (z - step2.z0) / (step2.z1 - step2.z0);
    // Other edges of the dais: a short transition keeps the crew from popping in height.
    const dx = x, dz = z + 0.037, rd = Math.hypot(dx, dz);
    if (rd < 2.0) return 0.15 * clamp((2.0 - rd) / 0.20, 0, 1);
    return 0;
  }

  const solids = Object.entries(fp)
    .filter(([k]) => !k.startsWith("_") && !k.startsWith("Wall "))
    .map(([name, p]) => ({ name, p, ...bounds(p) }));

  // Exposed 0.30 m risers. The ramps are the only crossings between the ring and the lower floor.
  const barriers = [];
  for (const s of [-1, 1]) {
    barriers.push([[s * 4.2, 0.42], [s * 4.2, 3.62]]);
    barriers.push([[s * 2.383, -1], [s * 2.95, -1]]);
  }

  // Bucket nearby colliders so path queries stay cheap.
  const CELL = 1;
  const cells = new Map();
  const key = (i, j) => i + "," + j;
  function cellData(i, j) {
    const k = key(i, j);
    if (!cells.has(k)) {
      const x0 = i * CELL, x1 = x0 + CELL, z0 = j * CELL, z1 = z0 + CELL, m = 1;
      const near = (a0, a1, b0, b1) => a1 >= x0 - m && a0 <= x1 + m && b1 >= z0 - m && b0 <= z1 + m;
      const we = [];
      for (let q = 0; q < walls.length; q++) {
        const a = walls[q], b = walls[(q + 1) % walls.length];
        if (near(Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]))) we.push([a, b]);
      }
      cells.set(k, {
        solids: solids.filter(s => near(s.x0, s.x1, s.z0, s.z1)),
        barriers: barriers.filter(([a, b]) => near(Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1]))),
        we,
      });
    }
    return cells.get(k);
  }

  function hit(x, z, pad = radius) {
    if (!inside(x, z, walls)) return "InteriorWall";
    const c = cellData(Math.floor(x / CELL), Math.floor(z / CELL));
    if (pad <= 1) {
      for (const [a, b] of c.we) if (segDist(x, z, a, b) < pad) return "InteriorWall";
    } else if (edgeDist(x, z, walls) < pad) return "InteriorWall";
    for (const s of pad <= 1 ? c.solids : solids) {
      if (x < s.x0 - pad || x > s.x1 + pad || z < s.z0 - pad || z > s.z1 + pad) continue;
      if (inside(x, z, s.p) || edgeDist(x, z, s.p) < pad) return s.name;
    }
    for (const [a, b] of pad <= 1 ? c.barriers : barriers) {
      if (segDist(x, z, a, b) < pad) return "Raised ring step";
    }
    return null;
  }

  const seats = {};
  for (const [id, s] of Object.entries(BRIDGE_STATIONS)) {
    const st = fp._stands[s.name];
    s.x = st.x; s.z = st.z;
    if (s.seat) {
      const b = bounds(fp[s.seat]);
      const x = (b.x0 + b.x1) / 2, z = (b.z0 + b.z1) / 2;
      seats[id] = { x, z, y: floor(x, z), yaw: 0, name: s.seat };
    }
    if (!s.marker3 && seats[id]) {
      const c = seats[id];
      s.marker3 = [c.x, c.y + 0.85, c.z];
    }
  }

  const X = fx => 17.88 * fx - 8.94, Z = fy => 11.92 * fy - 5.96;
  const isClearFrac = (fx, fy) => hit(X(fx), Z(fy), radius) === null;
  function clearSegmentFrac(ax, ay, bx, by) {
    const x0 = X(ax), z0 = Z(ay), x1 = X(bx), z1 = Z(by);
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.06));
    for (let i = 0; i <= n; i++) {
      if (hit(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, radius)) return false;
    }
    return true;
  }
  const cols = 120, rows = 80, walk = new Uint8Array(cols * rows);
  let walkable = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    if (isClearFrac((cx + 0.5) / cols, (cy + 0.5) / rows)) { walk[cy * cols + cx] = 1; walkable++; }
  }
  // Keep the grid connectivity strict: reject diagonal/orthogonal cell moves that skim a barrier is unnecessary
  // with 0.15 m cells sampled below; smoothing uses exact inflated geometry.
  return {
    hit, floor, seats,
    pathing: { cols, rows, walk, isClearFrac, clearSegmentFrac },
    stats: { cols, rows, walkable, blocked: cols * rows - walkable },
  };
}
