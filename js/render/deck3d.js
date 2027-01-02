// Phase 2: Three.js 3D Main Engineering deck (v9) + animated crew.
// Strictly lazy-loaded only when ?decks3d=1 is active and player is in Main Engineering.
// Vendored ES modules; no CDN, no import map.
import * as THREE from "../vendor/three/three.module.min.js";
import { GLTFLoader } from "../vendor/three/GLTFLoader.js";
import * as SkeletonUtils from "../vendor/three/SkeletonUtils.js";
import { G } from "../state.js";
import { DECKS, SYSTEMS, NODEMAP } from "../data.js";
import { EN, BR, MD, BE, LO, CREW_ROSTER } from "../roster.js";
import { tren, trenSeat } from "../npc.js";
import { setDeck3DPathing, snapToFloor, findPath, nearestWalkablePoint } from "../path.js";
import { TREN } from "../data.js";
import { ambientOnDeck, ltChatPartner, seatedOn, setDeck3DConsoles, FUN, ARGUE } from "../npc-ambient.js";
import { sparSpot } from "../lt-act.js";
import { tierIdFor } from "../cabin.js";
import { AMBIENT_NPCS } from "../data.js";

const ASSET_BASE = "assets/3d/decks/";
const ROOM_URL = ASSET_BASE + "main_engineering.glb";
const BG_URL = ASSET_BASE + "space_bg_v9.webp";
const CREW_URLS = {
  lt: ASSET_BASE + "crew_lt.glb",
  okafor: ASSET_BASE + "crew_okafor.glb",
  kovac: ASSET_BASE + "crew_kovac.glb",
};
const MAX_DPR = 2;

// 2D normalized deck coords (fx, fy) <-> 3D room meters (x, z), per deck.
export const DECK_MAPS = {
  engineering: { ax: 17.88, bx: -9.375, az: 11.888, bz: -5.801, x0: -7.22, x1: 7.22, z0: -5.12, z1: 5.44 },
  gym:         { ax: 20.532, bx: -12.916, az: 15.053, bz: -6.502, x0: -12.3, x1: 7.0, z0: -6.05, z1: 8.1 },
  quarters:    { ax: 14.0, bx: -7.0, az: 12.8, bz: -7.64, x0: -6.4, x1: 6.4, z0: -7.1, z1: 4.6 },
  lounge:      { ax: 20.532, bx: -12.916, az: 15.053, bz: -6.502, x0: -12.3, x1: 7.0, z0: -6.05, z1: 8.1 },
  berthing:    { ax: 23.6, bx: -12.85, az: 17.9, bz: -8.85, x0: -11.73, x1: 9.53, z0: -7.98, z1: 8.12 },
  medical:     { ax: 24.138, bx: -12.069, az: 16.092, bz: -8.046, x0: -10.963, x1: 10.259, z0: -7.141, z1: 7.945 },
  bridge:      { ax: 17.88, bx: -8.94,  az: 11.92,  bz: -5.96,  x0: -8.10, x1: 8.10, z0: -4.30, z1: 3.62 },
};
const currentDeck = () => ["bridge", "medical", "berthing", "lounge", "gym", "quarters"].includes(G.lt.deck) ? G.lt.deck : "engineering";
const mapOf = deck => DECK_MAPS[deck] || DECK_MAPS.engineering;

export function deckTo3D(fx, fy, deck = currentDeck()) {
  const m = mapOf(deck);
  return {
    x: clamp(m.ax * fx + m.bx, m.x0, m.x1),
    z: clamp(m.az * fy + m.bz, m.z0, m.z1),
  };
}

export function world3DToDeck(x, z, deck = currentDeck()) {
  const m = mapOf(deck);
  return [
    clamp((x - m.bx) / m.ax, 0.02, 0.98),
    clamp((z - m.bz) / m.az, 0.02, 0.98),
  ];
}
function floorY(x, z, deck = currentDeck()) { return deck === "bridge" && bridge ? bridge.floor(x, z) : deck === "gym" && gym ? gym.floorHeight(x, z) : deck === "quarters" && quarters ? quarters.floorHeight(x, z) : 0; }

// ---------- Main Engineering v9 3D Solid Footprints & Walk Grid (0.26m crew radius) ----------
const CREW_RADIUS = 0.26;
const GRID3_COLS = 120;
const GRID3_ROWS = 80;
const INTERIOR = { x0: -7.48, x1: 7.48, z0: -5.38, z1: 5.70 };

function distRect(x, z, x0, x1, z0, z1) {
  const dx = Math.max(x0 - x, 0, x - x1);
  const dz = Math.max(z0 - z, 0, z - z1);
  return Math.hypot(dx, dz);
}

function distRotRectBlender(x, z, cx, cy, sx, sy, deg) {
  const bx = x - cx, by = (-z) - cy;
  const r = -deg * Math.PI / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const lx = bx * c - by * s;
  const ly = bx * s + by * c;
  const dx = Math.max(Math.abs(lx) - sx * 0.5, 0);
  const dy = Math.max(Math.abs(ly) - sy * 0.5, 0);
  return Math.hypot(dx, dy);
}

function distArcBlender(x, z, cx, cy, r0, r1, a0Deg, a1Deg) {
  const bx = x - cx, by = (-z) - cy;
  const r = Math.hypot(bx, by);
  let a = Math.atan2(by, bx) * 180 / Math.PI;
  const mid = (a0Deg + a1Deg) * 0.5;
  while (a - mid > 180) a -= 360;
  while (a - mid < -180) a += 360;
  if (a >= a0Deg && a <= a1Deg) {
    if (r < r0) return r0 - r;
    if (r > r1) return r - r1;
    return 0;
  }
  const edgeDist = deg => {
    const rad = deg * Math.PI / 180;
    const ux = Math.cos(rad), uy = Math.sin(rad);
    const t = Math.max(r0, Math.min(r1, bx * ux + by * uy));
    return Math.hypot(bx - t * ux, by - t * uy);
  };
  return Math.min(edgeDist(a0Deg), edgeDist(a1Deg));
}

// Solid footprints in Three.js (x, z) (z = -BlenderY), before 0.26m inflation
const SOLIDS_V9 = [
  { name: "WarpCore",        dist: (x, z) => Math.max(0, Math.hypot(x - (-0.35), z - (-1.05)) - 1.95) },
  { name: "MSD",             dist: (x, z) => distRect(x, z, -1.74, 1.04, 1.31, 2.73) },
  { name: "Core_MSD_Bridge", dist: (x, z) => distRect(x, z, -1.10, 0.40, 0.80, 1.31) },
  { name: "PortCon",         dist: (x, z) => distArcBlender(x, z, -1.30, -0.65, 2.53, 3.28, 171, 229) },
  { name: "PortNorthCon",    dist: (x, z) => distRotRectBlender(x, z, -4.15, 0.85, 0.84, 1.44, -22) },
  { name: "StbdCon",         dist: (x, z) => distArcBlender(x, z, 0.55, -0.60, 2.38, 3.05, -47, 11) },
  { name: "NECon",           dist: (x, z) => distRotRectBlender(x, z, 3.05, 2.05, 0.90, 1.56, 45) },
  { name: "TorpedoBay",      dist: (x, z) => distRect(x, z, 4.62, 7.48, -2.28, 1.68) },
  { name: "SouthCounter",    dist: (x, z) => distRect(x, z, -7.70, 3.48, 3.94, 4.60) },
  { name: "WestCrates",      dist: (x, z) => distRect(x, z, -7.49, -6.78, -1.07, 2.62) },
  { name: "NorthCabs",       dist: (x, z) => distRect(x, z, -3.66, -1.90, -5.38, -4.88) },
  { name: "NEStorage",       dist: (x, z) => distRect(x, z, 6.56, 7.28, -4.66, -4.04) },
  { name: "TransWallE",      dist: (x, z) => distRect(x, z, -4.94, -4.66, -5.55, -3.04) },
  { name: "TransWallS_W",    dist: (x, z) => distRect(x, z, -7.65, -6.71, -3.32, -3.04) },
  { name: "TransWallS_E",    dist: (x, z) => distRect(x, z, -5.73, -4.79, -3.32, -3.04) },
  { name: "SouthWall",       dist: (x, z) => distRect(x, z, -7.82, 7.82, 5.70, 6.04) },
  { name: "WExt",            dist: (x, z) => distRect(x, z, -7.82, -7.48, 4.69, 6.05) },
  { name: "EExt",            dist: (x, z) => distRect(x, z, 7.48, 7.82, 5.69, 6.05) },
];

export function deck3dFootprintHit(x, z, pad = CREW_RADIUS, deck = currentDeck()) {
  if (deck === "bridge") return bridge ? bridge.hit(x, z, pad) : "Bridge not loaded";
  if (deck === "medical") return sickbay ? sickbay.hit(x, z, pad) : "Sickbay not loaded";
  if (deck === "berthing") return berthing ? berthing.hit(x, z, pad) : "Berthing not loaded";
  if (deck === "lounge") return lounge ? lounge.hit(x, z, pad) : "Lounge not loaded";
  if (deck === "gym") return gym ? gym.hit(x, z, pad) : "Gym not loaded";
  if (deck === "quarters") return quarters ? quarters.hit(x, z, pad) : "Quarters not loaded";
  if (x < INTERIOR.x0 + pad || x > INTERIOR.x1 - pad || z < INTERIOR.z0 + pad || z > INTERIOR.z1 - pad) {
    return "InteriorWall";
  }
  for (let i = 0; i < SOLIDS_V9.length; i++) {
    if (SOLIDS_V9[i].dist(x, z) < pad) return SOLIDS_V9[i].name;
  }
  return null;
}

function isClear3D(x, z) { return deck3dFootprintHit(x, z, CREW_RADIUS, "engineering") === null; }
const ENG = DECK_MAPS.engineering;
function isClearFrac(fx, fy) { return isClear3D(ENG.ax * fx + ENG.bx, ENG.az * fy + ENG.bz); }

function clearSegmentFrac(fx0, fy0, fx1, fy1) {
  const x0 = ENG.ax * fx0 + ENG.bx, z0 = ENG.az * fy0 + ENG.bz;
  const x1 = ENG.ax * fx1 + ENG.bx, z1 = ENG.az * fy1 + ENG.bz;
  const d = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.max(1, Math.ceil(d / 0.08));
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    if (!isClear3D(x0 + (x1 - x0) * k, z0 + (z1 - z0) * k)) return false;
  }
  return true;
}

let pathing3DApplied = false;
let grid3Stats = { cols: GRID3_COLS, rows: GRID3_ROWS, walkable: 0, blocked: 0 };

export function deck3dGridStats(deck = currentDeck()) {
  if (deck === "medical" && sickbay) return { ...sickbay.stats };
  if (deck === "berthing" && berthing) return { ...berthing.stats };
  if (deck === "lounge" && lounge) return { ...lounge.stats };
  if (deck === "gym" && gym) return { ...gym.stats };
  if (deck === "quarters" && quarters) return { ...quarters.stats, tier: quarters.tier };
  return { ...(deck === "bridge" && bridge ? bridge.stats : grid3Stats) };
}

// Exact v9 3D marker positions for stations
const STATION_3D = {
  core:    { x: -0.35, y: 1.05, z:  2.02 }, // MSD table / Warp Core console
  shield:  { x: -4.10, y: 1.05, z:  1.05 }, // Port shield console
  stbdCon: { x:  3.35, y: 1.05, z:  1.05 }, // Starboard curved console
  neCon:   { x:  3.05, y: 1.15, z: -2.05 }, // Upright NE kiosk
  torpbay: { x:  6.08, y: 1.05, z: -0.30 }, // East torpedo bay
  locker:  { x:  0.40, y: 1.05, z:  4.55 }, // South parts locker
  pads:    { x: -6.22, y: 1.05, z: -4.24 }, // NW transporter pads
  lift:    { x:  7.45, y: 1.35, z:  3.55 }, // East-wall turbolift
};

const FAULT_3D = {
  warpcore:    { x: -0.35, y: 2.35, z:  2.02 },
  shields:     { x: -4.10, y: 2.15, z:  1.05 },
  phasers:     { x:  5.75, y: 2.15, z: -0.30 },
  eps:         { x: -0.80, y: 2.00, z:  4.55 },
  coolant:     { x: -0.35, y: 2.35, z: -0.45 },
  transporter: { x: -6.22, y: 2.15, z: -4.24 },
  loader:      { x:  5.75, y: 2.15, z: -1.75 },
};

function applyEngineering3DPathing() {
  if (pathing3DApplied) return;
  pathing3DApplied = true;

  // 1. Build 120x80 3D walk grid from inflated v9 solid footprints
  const walk = new Uint8Array(GRID3_COLS * GRID3_ROWS);
  let walkable = 0, blocked = 0;
  for (let cy = 0; cy < GRID3_ROWS; cy++) {
    for (let cx = 0; cx < GRID3_COLS; cx++) {
      const fx = (cx + 0.5) / GRID3_COLS, fy = (cy + 0.5) / GRID3_ROWS;
      const ok = isClearFrac(fx, fy) ? 1 : 0;
      walk[cy * GRID3_COLS + cx] = ok;
      if (ok) walkable++; else blocked++;
    }
  }
  grid3Stats = { cols: GRID3_COLS, rows: GRID3_ROWS, walkable, blocked };
  setDeck3DPathing("engineering", {
    cols: GRID3_COLS,
    rows: GRID3_ROWS,
    walk,
    isClearFrac,
    clearSegmentFrac,
  });

  // 2. Align Engineering nodes, lift, systems, and ambient spots to v9 3D stands (only when ?decks3d=1 is active)
  const f = (x, z) => world3DToDeck(x, z, "engineering");
  const dk = DECKS.engineering;
  const setNode = (id, sx, sz, mx, mz) => {
    const n = dk.nodes[id]; if (!n) return;
    const [fx, fy] = f(sx, sz), [mfx, mfy] = f(mx, mz);
    n.x = fx; n.y = fy; n.mx = mfx; n.my = mfy;
  };
  setNode("core",    -0.35,  3.15, -0.35,  2.02);
  setNode("shield",  -3.25,  1.05, -4.10,  1.05);
  setNode("torpbay",  4.22, -0.30,  6.08, -0.30);
  setNode("locker",   0.40,  5.05,  0.40,  4.55);
  setNode("pads",    -6.22, -4.24, -6.22, -4.24);
  {
    const [fx, fy] = f(6.55, 3.55), [mfx, mfy] = f(7.45, 3.55);
    dk.lift.x = fx; dk.lift.y = fy; dk.lift.mx = mfx; dk.lift.my = mfy;
  }

  const setSys = (id, sx, sz, mx, mz) => {
    const s = SYSTEMS[id]; if (!s) return;
    const [fx, fy] = f(sx, sz), [mfx, mfy] = f(mx, mz);
    s.x = fx; s.y = fy; s.mx = mfx; s.my = mfy;
  };
  setSys("warpcore",    -0.35,  3.15, -0.35,  2.02);
  setSys("shields",     -3.25,  1.05, -4.10,  1.05);
  setSys("phasers",      4.22, -0.30,  6.08, -0.30);
  setSys("eps",         -0.80,  5.05, -0.80,  4.55);
  setSys("coolant",     -0.35,  3.15, -0.35,  2.02);
  setSys("transporter", -6.22, -4.24, -6.22, -4.24);
  setSys("loader",       4.22, -1.75,  6.08, -1.75);

  const setSpot = (sp, sx, sz, face) => {
    if (!sp) return;
    const [fx, fy] = f(sx, sz);
    sp.x = fx; sp.y = fy;
    if (face) sp.face = face;
  };
  setSpot(EN.portCon,  -3.25,  1.05, "left");
  setSpot(EN.stbdCon,   2.55,  1.05, "right");
  setSpot(EN.neCon,     2.28, -1.38, "up");
  setSpot(EN.southW,   -1.15,  3.15, "up");
  setSpot(EN.southE,    0.45,  3.15, "up");
  setSpot(EN.lockerW,  -1.80,  5.05, "up");
  setSpot(EN.lockerE,   1.60,  5.05, "up");
  setSpot(EN.racks,     4.22, -1.20, "right");
  setSpot(EN.pads,     -6.22, -4.24, "up");
  setSpot(EN.padsDoor, -6.22, -2.55, "down");
  setSpot(EN.corridor, -5.90,  0.80, "down");

  // Keep consoleNear() in sync with the 3D console stands and re-snap already-spawned Engineering crew
  const conList = [
    [...f(-1.15,  3.15), "up"],
    [...f( 0.45,  3.15), "up"],
    [...f(-0.35,  3.15), "up"],
    [...f(-3.25,  1.05), "left"],
    [...f( 2.55,  1.05), "right"],
    [...f( 2.28, -1.38), "up"],
    [...f(-1.80,  5.05), "up"],
    [...f( 0.40,  5.05), "up"],
  ];
  setDeck3DConsoles("engineering", conList);

  // If Lt is currently in Engineering at an unwalkable spot (e.g. old 2D core y=0.6969 inside MSD), move to v9 core stand
  if (G.lt.deck === "engineering" && !isClearFrac(G.lt.x, G.lt.y)) {
    const [cx, cy] = f(-0.35, 3.15);
    G.lt.x = cx; G.lt.y = cy; G.lt.face = "up";
    snapToFloor(G.lt);
  }
}

let bridge = null, bridgeMod = null, bridgeGroup = null, bridgeStarted = false, bridgeFailed = false;
let engineeringStarted = false, renderedDeck = null;
let bridgeBadges = [];

function applyBridge3DPathing() {
  const dk = DECKS.bridge, S = bridgeMod.BRIDGE_STATIONS;
  const f = (x, z) => world3DToDeck(x, z, "bridge");
  setDeck3DPathing("bridge", { ...bridge.pathing, deck: "bridge" });
  for (const [id, s] of Object.entries(S)) {
    const [x, y] = f(s.x, s.z), [mx, my] = f(s.marker[0], s.marker[1]);
    const targets = [];
    if (id === "lift") targets.push(dk.lift);
    else {
      if (id === "lift2") targets.push(dk.lift2);
      if (dk.nodes[id]) targets.push(dk.nodes[id]);
    }
    for (const n of targets) {
      n.x = x; n.y = y; n.mx = mx; n.my = my;
      const seat = bridge.seats[id];
      if (seat) {
        n.face = "down";
        n.seat = { ...(n.seat || {}), at: f(seat.x, seat.z), face: "down", stand: [x, y], hip: n.seat?.hip || { down: [0, 0], up: [0, 0] } };
      } else if (dk.nodes[id] === n) n.face = s.face;
    }
  }
  const place = (spot, id) => {
    if (!spot) return;
    const s = S[id];
    [spot.x, spot.y] = f(s.x, s.z);
    spot.face = s.face;
    if (s.seat) spot.seat = id;
  };
  place(TREN.home, "fo");
  place(TREN.stations[0], "tactical");
  place(TREN.stations[1], "engineering2");
  place(TREN.stations[2], "science2");
  // T'Ren's home remains a seat at the first officer's chair.
  tren.x = TREN.home.x; tren.y = TREN.home.y; tren.dir = "down";
  tren.mode = "home"; tren.spot = TREN.home; tren.path = null; tren.pathI = 0;

  place(BR.helm, "conn"); place(BR.ops, "ops");
  place(BR.portUp, "science2"); place(BR.stbdUp, "engineering");
  place(BR.msdAft, "environment"); place(BR.msdPort, "mission_ops");
  [BR.floorP.x, BR.floorP.y] = f(-3.8, -3.65);
  [BR.floorS.x, BR.floorS.y] = f(3.8, -3.65);

  const consoles = ["msd", "tactical", "engineering", "mission_ops", "environment"].map(id => {
    const s = S[id]; return [...f(s.x, s.z), s.face];
  });
  setDeck3DConsoles("bridge", consoles);

  const L = G.lt;
  if (L.deck === "bridge" && !L.lift) {
    const n = L.mode === "use" && L.node && dk.nodes[L.node];
    if (n) { L.x = n.x; L.y = n.y; }
    else if (!bridge.pathing.isClearFrac(L.x, L.y)) snapToFloor(L);
    if (L.mode === "walk" && L.intent) {
      const it = L.intent;
      const target = it.kind === "use" && dk.nodes[it.node] ? dk.nodes[it.node]
        : it.kind === "liftPanel" || it.kind === "liftRide" ? (it.at ? null : dk.lift) : null;
      if (target) {
        const p = findPath("bridge", L.x, L.y, target.x, target.y);
        if (p && p.length) { L.path = p; L.pathI = 0; }
      } else if (L.path && L.path.length) {
        const end = L.path[L.path.length - 1];
        const dest = bridge.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("bridge", end[0], end[1]);
        const p = findPath("bridge", L.x, L.y, dest[0], dest[1]);
        if (p) { L.path = p; L.pathI = 0; }
      }
    }
  }
}

function sickbayMarker(name) {
  const s = sickbay.fp._stands[name];
  if (s.marker) return [s.marker.x, name === "Turbolift" ? 1.25 : 0.8, s.marker.z];
  const dir = s.facing_vec || [0, 0];
  return [s.x + dir[0] * 0.65, 0.85, s.z + dir[1] * 0.65];
}

function applySickbay3DPathing() {
  const dk = DECKS.medical, fp = sickbay.fp;
  const oldLift = [dk.lift.x, dk.lift.y];
  const f = (x, z) => world3DToDeck(x, z, "medical");
  setDeck3DPathing("medical", sickbay.pathing);
  const apply = (n, name) => {
    const s = fp._stands[name], m = s.marker || { x: s.x + s.facing_vec[0] * 0.65, z: s.z + s.facing_vec[1] * 0.65 };
    [n.x, n.y] = f(s.x, s.z);
    [n.mx, n.my] = f(m.x, m.z);
    if (name !== "Turbolift") n.face = s.facing;
  };
  apply(dk.lift, "Turbolift");
  apply(dk.nodes.biobed, "Biobed");
  dk.nodes.biobed.lie = f(fp._lie.Biobed.x, fp._lie.Biobed.z);

  const ambient = { bedN: "Bedside north", bedS: "Bedside south", surgery: "Surgery", office: "Office", lab: "Lab bench", labIdle: "Lab floor", hall: "Hall" };
  const consoles = [];
  for (const [key, name] of Object.entries(ambient)) {
    const sp = MD[key], s = fp._stands[name];
    [sp.x, sp.y] = f(s.x, s.z);
    sp.face = s.facing;
    if (sp.action === "computer") consoles.push([sp.x, sp.y, sp.face]);
  }
  // The supplied file defines no separate seat stands; these 3D-only spots are beside the chairs.
  const seatSlots = { doctor: ["cmo"], nurse: ["labW"], "science-tech": ["labM", "labE"] };
  for (const [slot, ids] of Object.entries(seatSlots)) {
    const cfg = CREW_ROSTER.find(c => c.slot === slot);
    if (!cfg) continue;
    for (const id of ids) {
      const seat = sickbay.seats[id];
      if (!seat || !seat.stand) continue;
      const [x, y] = f(seat.stand[0], seat.stand[1]);
      const spot = { id: "sickbay-seat-" + id, x, y, face: "down", action: null, t: [20, 40], w: 2 };
      seat.spot = spot;
      MD["seat_" + id] = spot;
      cfg.spots.push(spot);
    }
  }
  setDeck3DConsoles("medical", consoles);

  const L = G.lt;
  // First ride into Sickbay arrives at the 2D lift before the 3D assets finish loading.
  if (L.deck === "medical" && Math.hypot((L.x - oldLift[0]) * 960, (L.y - oldLift[1]) * 640) < 4 &&
      (L.mode === "idle" || L.mode === "walk" || L.lift)) {
    L.x = dk.lift.x; L.y = dk.lift.y;
  }
  if (L.deck === "medical" && !L.lift) {
    if (L.mode === "use" && L.node && dk.nodes[L.node]) {
      L.x = dk.nodes[L.node].x; L.y = dk.nodes[L.node].y;
    } else snapToFloor(L);
    if (L.mode === "walk" && L.path && L.path.length) {
      const it = L.intent || {};
      const n = it.kind === "use" ? dk.nodes[it.node] : it.kind === "liftPanel" || it.kind === "liftRide" ? dk.lift : null;
      const end = n ? [n.x, n.y] : L.path[L.path.length - 1];
      const dest = sickbay.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("medical", end[0], end[1]);
      const p = findPath("medical", L.x, L.y, dest[0], dest[1]);
      if (p && p.length) { L.path = p; L.pathI = 0; }
    }
  }
}

let renderer = null, scene = null, camera = null;
let sickbay = null, sickbayGroup = null, sickbayBadge = null, sickbayStarted = false, sickbayFailed = false;
let berthing = null, berthingGroup = null, berthingBadge = null, berthingStarted = false, berthingFailed = false;

function applyBerthing3DPathing() {
  const dk = DECKS.berthing, fp = berthing.fp;
  const oldLift = [dk.lift.x, dk.lift.y];
  const f = (x, z) => world3DToDeck(x, z, "berthing");
  setDeck3DPathing("berthing", berthing.pathing);
  const apply = (n, name) => {
    const s = fp._stands[name], m = s.marker || { x: s.x + s.facing_vec[0] * 0.65, z: s.z + s.facing_vec[1] * 0.65 };
    [n.x, n.y] = f(s.x, s.z);
    [n.mx, n.my] = f(m.x, m.z);
    if (name !== "Turbolift") n.face = s.facing;
  };
  apply(dk.lift, "Turbolift");
  apply(dk.nodes.bunk, "Bunk");
  dk.nodes.bunk.lie = f(fp._lie.Bunk.x, fp._lie.Bunk.z);

  const ambient = { doorW: "Cabin west", doorM: "Cabin mid", doorE: "Cabin east", aft: "Aft hall", lounge: "Seating" };
  for (const [key, name] of Object.entries(ambient)) {
    const sp = BE[key], s = fp._stands[name];
    [sp.x, sp.y] = f(s.x, s.z);
    sp.face = s.facing;
  }
  // 3D-only seat spots beside the seven south-facing seats.
  const seatSlots = { yeoman: ["bunkChair", "sofaL", "chair1", "bench"], crewman: ["games", "sofaR", "chair2"] };
  for (const [slot, ids] of Object.entries(seatSlots)) {
    const cfg = CREW_ROSTER.find(c => c.slot === slot);
    if (!cfg) continue;
    for (const id of ids) {
      const seat = berthing.seats[id];
      if (!seat || !seat.stand || cfg.spots.some(s => s.id === "berthing-seat-" + id)) continue;
      const [x, y] = f(seat.stand[0], seat.stand[1]);
      const spot = { id: "berthing-seat-" + id, x, y, face: "down", action: null, t: [20, 40], w: 2 };
      seat.spot = spot;
      cfg.spots.push(spot);
    }
  }

  const L = G.lt;
  // First ride into Berthing arrives at the 2D lift before the 3D assets finish loading.
  if (L.deck === "berthing" && Math.hypot((L.x - oldLift[0]) * 960, (L.y - oldLift[1]) * 640) < 4 &&
      (L.mode === "idle" || L.mode === "walk" || L.lift)) {
    L.x = dk.lift.x; L.y = dk.lift.y;
  }
  if (L.deck === "berthing" && !L.lift) {
    if (L.mode === "use" && L.node && dk.nodes[L.node]) {
      L.x = dk.nodes[L.node].x; L.y = dk.nodes[L.node].y;
    } else snapToFloor(L);
    if (L.mode === "walk" && L.path && L.path.length) {
      const it = L.intent || {};
      const n = it.kind === "use" ? dk.nodes[it.node] : it.kind === "liftPanel" || it.kind === "liftRide" ? dk.lift : null;
      const end = n ? [n.x, n.y] : L.path[L.path.length - 1];
      const dest = berthing.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("berthing", end[0], end[1]);
      const p = findPath("berthing", L.x, L.y, dest[0], dest[1]);
      if (p && p.length) { L.path = p; L.pathI = 0; }
    }
  }
}
let ready = false, failed = false, roomLoaded = false, bgLoaded = false, loadingStarted = false;
let canvas = null, vw = 1, vh = 1, dpr = 1;
let roomGroup = null, crewRoot = null, fxRoot = null;
let coreLight = null, alertLight = null, keyLight = null, hemiLight = null;
const corePulseMats = [];

const crewTemplates = new Map(); // key -> { scene, animations }
const crewFailed = new Set();    // keys whose GLB load failed; only then may a fallback rig be used
const crewInstances = new Map(); // id -> { root, mixer, actions, curAnim, yaw, x, z, fx, fy, inited, rigKey, sourceKey }
const faultSprites = new Map();  // sysKey -> Sprite
const tapRipples = [];           // { mesh, t }
let liftBadge = null;
let repairRing = null;

// Camera smoothing & user pan/zoom
const camState = {
  pos: new THREE.Vector3(0, 12.2, 14.4),
  look: new THREE.Vector3(0, 0.55, 0.35),
  panX: 0,
  panZ: 0,
  zoom: 1,
  snapped: false,
};

let tAcc = 0;
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPt = new THREE.Vector3();
const _proj = new THREE.Vector3();

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(cur, target, alpha) {
  return cur + wrapAngle(target - cur) * alpha;
}

// Identify the cloned mesh itself. Hair vertex counts differ: v16 Lt 8616, Okafor 2196, Kovac 3902.
function identifyCrewModel(root) {
  let hair = 0;
  root.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.some(m => m && m.name === "Hair")) hair = o.geometry.attributes.position.count;
  });
  if (hair === 8616) return "lt";
  if (hair === 2196) return "okafor";
  if (hair === 3902) return "kovac";
  return hair ? "hair:" + hair : "unknown";
}

export function deck3dReady() { return !!(ready && renderer && !failed); }
export function deck3dPrepare(deck) {
  if (!deck3dReady()) return false;
  syncDeckRoom(deck);
  if (deck === "bridge") return !!(bridge && bridgeGroup && !bridgeFailed);
  if (deck === "medical") return !!(sickbay && sickbayGroup && !sickbayFailed);
  if (deck === "berthing") return !!(berthing && berthingGroup && !berthingFailed);
  if (deck === "lounge") return !!(lounge && loungeGroup && !loungeFailed);
  if (deck === "gym") return !!(gym && gymGroup && !gymFailed);
  if (deck === "quarters") return !!(quarters && quartersGroup && !quartersFailed && quarters.tier === quartersTier());
  return true;
}
export function deck3dFailed() { return failed; }
export function deck3dStatus() {
  return {
    ready: deck3dReady(),
    failed,
    deck: currentDeck(),
    roomLoaded: currentDeck() === "bridge" ? !!bridgeGroup : currentDeck() === "medical" ? !!sickbayGroup : currentDeck() === "berthing" ? !!berthingGroup : currentDeck() === "lounge" ? !!loungeGroup : currentDeck() === "gym" ? !!gymGroup : currentDeck() === "quarters" ? !!quartersGroup : roomLoaded,
    roomVisible: renderedDeck,
    bgLoaded,
    grid3: deck3dGridStats(),
    crewTemplates: [...crewTemplates.keys()],
    crewActive: [...crewInstances.keys()].map(id => {
      const c = crewInstances.get(id);
      const base = { id, rig: c.rigKey, source: c.sourceKey, model: identifyCrewModel(c.root), anim: c.curAnim, x: +c.x.toFixed(2), z: +c.z.toFixed(2) };
      if (["bridge", "medical", "berthing", "lounge", "gym", "quarters"].includes(currentDeck())) Object.assign(base, {
        visible: c.root.visible, x: c.root.position.x, y: c.root.position.y, z: c.root.position.z,
        yaw: c.root.rotation.y, seat: c.seat || null,
        hipsY: hipsWorldY(c),
        actions: Object.fromEntries(Object.entries(c.actions).map(([k, a]) => [k, +a.getEffectiveWeight().toFixed(3)])),
        animTime: c.curAnim && c.actions[c.curAnim] ? +c.actions[c.curAnim].time.toFixed(3) : null,
        ...(["medical", "berthing", "quarters"].includes(currentDeck()) ? { lying: c.lying || null, bedCenter: c.lying ? c.bedCenter : null, minY: c.lying ? lowestVertexY(c) : null } : {}),
      });
      return base;
    }),
  };
}

function makeBadgeSprite(text, bg, fg, size = 128) {
  const cv = document.createElement("canvas");
  cv.width = size; cv.height = size;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  const r = size * 0.42;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = size * 0.06;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = `bold ${Math.round(size * 0.56)}px Antonio, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, size / 2, size / 2 + size * 0.03);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.renderOrder = 20;
  return sp;
}

function makeLabelSprite(text, color = "#ffcc66") {
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = 64;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "rgba(8, 12, 22, 0.72)";
  ctx.beginPath();
  ctx.roundRect(12, 10, 232, 44, 12);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 190, 90, 0.65)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = "700 26px Antonio, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.9, 0.48, 1);
  sp.renderOrder = 15;
  return sp;
}

export function initDeck3D(cv) {
  if (failed) return false;
  if (ready && renderer) return true;
  canvas = cv;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "low-power",
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: true,
    });
  } catch (e) { failed = true; return false; }
  const gl = renderer.getContext();
  if (!gl) { failed = true; renderer = null; return false; }

  renderer.setClearColor(0x0b0f18, 1);
  renderer.shadowMap.enabled = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;

  canvas.addEventListener("webglcontextlost", ev => { ev.preventDefault(); failed = true; ready = false; });

  scene = new THREE.Scene();
  // Fallback solid color until equirectangular space background loads (only under ?decks3d=1)
  scene.background = new THREE.Color(0x161d2b);
  new THREE.TextureLoader().load(BG_URL, tex => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    scene.background = tex;
    bgLoaded = true;
  }, undefined, err => {
    console.warn("[deck3d] space background load failed:", err);
  });

  camera = new THREE.PerspectiveCamera(36, 1, 0.25, 120);

  // TNG/DS9 Main Engineering lighting: balanced overhead fill + warm key + cool rim + warp core pulse
  hemiLight = new THREE.HemisphereLight(0xd4e6ff, 0x3b3530, 1.05);
  scene.add(hemiLight);

  keyLight = new THREE.DirectionalLight(0xfff5e8, 1.45);
  keyLight.position.set(5, 15, 11);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x90c8ff, 0.65);
  rimLight.position.set(-9, 10, -8);
  scene.add(rimLight);

  coreLight = new THREE.PointLight(0x5ac8ff, 3.2, 16, 1.35);
  coreLight.position.set(-0.35, 2.35, -1.05);
  scene.add(coreLight);

  alertLight = new THREE.PointLight(0xff2a20, 0, 26, 1.0);
  alertLight.position.set(0, 4.5, 0);
  scene.add(alertLight);

  crewRoot = new THREE.Group();
  fxRoot = new THREE.Group();
  scene.add(crewRoot);
  scene.add(fxRoot);

  // Turbolift label at new east-wall flush spot
  liftBadge = makeLabelSprite("TURBOLIFT");
  liftBadge.position.set(7.20, 2.65, 3.55);
  fxRoot.add(liftBadge);

  // Subtle repair progress ring (hidden unless Lt is actively repairing)
  const ringGeo = new THREE.RingGeometry(0.45, 0.60, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb27a, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  repairRing = new THREE.Mesh(ringGeo, ringMat);
  repairRing.position.y = 0.05;
  repairRing.visible = false;
  fxRoot.add(repairRing);

  ready = true;
  resizeDeck3D();
  loadAssets();
  syncDeckRoom(currentDeck());
  return true;
}

function loadAssets() {
  if (loadingStarted) return;
  loadingStarted = true;
  const loader = new GLTFLoader();

  for (const [key, url] of Object.entries(CREW_URLS)) {
    loader.load(url, gltf => {
      gltf.scene.traverse(o => {
        if (o.isSkinnedMesh || o.isMesh) o.frustumCulled = false;
      });
      crewTemplates.set(key, { scene: gltf.scene, animations: gltf.animations || [] });
    }, undefined, err => {
      crewFailed.add(key);
      console.warn(`[deck3d] crew GLB (${key}) load failed:`, err);
    });
  }
}

function loadEngineering() {
  if (engineeringStarted) return;
  engineeringStarted = true;
  applyEngineering3DPathing();
  const loader = new GLTFLoader();
  loader.load(ROOM_URL, gltf => {
    roomGroup = gltf.scene;
    roomGroup.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.name && /Core(White|Mid|Aura|Ring)/i.test(m.name)) {
          corePulseMats.push({ mat: m, base: m.emissiveIntensity || 1.2 });
        }
        if (m.name && /LCARS|MSD/i.test(m.name) && m.emissiveIntensity != null) {
          m.emissiveIntensity = Math.max(m.emissiveIntensity, 1.1);
        }
      }
    });
    scene.add(roomGroup);
    roomLoaded = true;
  }, undefined, err => {
    console.warn("[deck3d] room GLB load failed:", err);
    failed = true;
  });

}

function loadBridge() {
  if (bridgeStarted) return;
  bridgeStarted = true;
  Promise.all([
    import("./bridge3d.js"),
    fetch(ASSET_BASE + "bridge_footprints.json").then(r => {
      if (!r.ok) throw new Error("Bridge footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + "bridge.glb"),
  ]).then(([mod, fp, gltf]) => {
    bridgeMod = mod;
    bridge = mod.createBridgeGeometry(fp, (x, z) => world3DToDeck(x, z, "bridge"), CREW_RADIUS);
    bridgeGroup = gltf.scene;
    bridgeGroup.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.name && /LCARS/i.test(m.name) && m.emissiveIntensity != null) {
          m.emissiveIntensity = Math.max(m.emissiveIntensity, 1.1);
        }
      }
    });
    scene.add(bridgeGroup);
    applyBridge3DPathing();
    for (const id of ["lift", "lift2"]) {
      const b = makeLabelSprite("TURBOLIFT");
      const m = mod.BRIDGE_STATIONS[id].marker;
      b.position.set(m[0], 2.95, -4.15);
      fxRoot.add(b);
      bridgeBadges.push(b);
    }
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Bridge load failed:", err);
    bridgeFailed = true;
  });
}


let gym = null, gymGroup = null, gymBadge = null, gymStarted = false, gymFailed = false;

function applyGym3DPathing() {
  const dk = DECKS.gym, fp = gym.fp;
  const oldLift = [dk.lift.x, dk.lift.y];
  const f = (x, z) => world3DToDeck(x, z, "gym");
  setDeck3DPathing("gym", gym.pathing);
  const apply = (n, name) => {
    const s = fp._stands[name], m = s.marker || { x: s.x + s.facing_vec[0] * 0.65, z: s.z + s.facing_vec[1] * 0.65 };
    [n.x, n.y] = f(s.x, s.z);
    [n.mx, n.my] = f(m.x, m.z);
    if (name !== "Turbolift") n.face = s.facing;
  };
  apply(dk.lift, "Turbolift");
  apply(dk.nodes.mat, "Sparring Mat");
  dk.nodes.mat.face = "right";
  // Sparring: the Lt stands on the Sparring Mat spot, the partner on the Sparring partner spot.
  const sp = sparSpot();
  if (sp.deck === "gym") {
    [sp.x, sp.y] = f(fp._stands["Sparring Mat"].x, fp._stands["Sparring Mat"].z);
    [sp.guestX, sp.guestY] = f(fp._stands["Sparring partner"].x, fp._stands["Sparring partner"].z);
  }
  const L = G.lt;
  if (L.deck === "gym" && Math.hypot((L.x - oldLift[0]) * 960, (L.y - oldLift[1]) * 640) < 4 &&
      (L.mode === "idle" || L.mode === "walk" || L.lift)) {
    L.x = dk.lift.x; L.y = dk.lift.y;
  }
  if (L.deck === "gym" && !L.lift) {
    if (L.mode === "use" && L.node && dk.nodes[L.node]) {
      L.x = dk.nodes[L.node].x; L.y = dk.nodes[L.node].y;
    } else snapToFloor(L);
    if (L.mode === "walk" && L.path && L.path.length) {
      const it = L.intent || {};
      const n = it.kind === "use" ? dk.nodes[it.node] : it.kind === "liftPanel" || it.kind === "liftRide" ? dk.lift : null;
      const end = n ? [n.x, n.y] : L.path[L.path.length - 1];
      const dest = gym.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("gym", end[0], end[1]);
      const p = findPath("gym", L.x, L.y, dest[0], dest[1]);
      if (p && p.length) { L.path = p; L.pathI = 0; }
    }
  }
}

function loadGym() {
  if (gymStarted) return;
  gymStarted = true;
  Promise.all([
    import("./gym3d.js"),
    fetch(ASSET_BASE + "gym_footprints.json").then(r => {
      if (!r.ok) throw new Error("Gym footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + "gym.glb"),
  ]).then(([mod, fp, gltf]) => {
    gym = mod.createGymGeometry(fp, CREW_RADIUS);
    gymGroup = gltf.scene;
    scene.add(gymGroup);
    applyGym3DPathing();
    gymBadge = makeLabelSprite("TURBOLIFT");
    gymBadge.position.set(fp._stands.Turbolift.marker.x, 2.75, fp._stands.Turbolift.marker.z);
    fxRoot.add(gymBadge);
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Gym load failed:", err);
    gymFailed = true;
  });
}

// ---------- Quarters: one cabin tier at a time ----------
let quarters = null, quartersGroup = null, quartersBadge = null, quartersLoading = null, quartersFailed = false;
let quartersWanted = null;
export function quartersTier() {
  const c = G.prog && G.prog.cabin;
  const t = c && c.tier ? c.tier : tierIdFor(G.prog ? G.prog.rank : 0);
  return ["ltjg", "lt", "ltcmdr", "cmdr"].includes(t) ? t : "ltjg";
}

function applyQuarters3DPathing() {
  const dk = DECKS.quarters, fp = quarters.fp;
  const old = { lift: [dk.lift.x, dk.lift.y], nodes: Object.fromEntries(Object.entries(dk.nodes).map(([k, n]) => [k, [n.x, n.y]])) };
  const f = (x, z) => world3DToDeck(x, z, "quarters");
  setDeck3DPathing("quarters", quarters.pathing);
  const apply = (n, name) => {
    const s = fp._stands[name], m = s.marker || { x: s.x + s.facing_vec[0] * 0.65, z: s.z + s.facing_vec[1] * 0.65 };
    [n.x, n.y] = f(s.x, s.z);
    [n.mx, n.my] = f(m.x, m.z);
    // Keep 2D direction names on the node (the 2D renderer indexes sprite rows by dir);
    // the exact file yaw, including diagonals, goes in faceYaw for 3D.
    if (name !== "Turbolift") {
      const yaw = (s.yaw_deg || 0) * Math.PI / 180;
      n.faceYaw = yaw;
      n.face = Math.abs(Math.sin(yaw)) > Math.abs(Math.cos(yaw)) ? (Math.sin(yaw) > 0 ? "right" : "left") : (Math.cos(yaw) > 0 ? "down" : "up");
    }
  };
  apply(dk.lift, "Turbolift");
  apply(dk.nodes.rack, "Your Rack");
  apply(dk.nodes.desk, "Desk");
  apply(dk.nodes.guest, "Guest Chair");
  // The show-in guest sits on the Guest Chair at the file's seat point and yaw.
  const gs = quarters.seats.guest, gn = dk.nodes.guest;
  if (gs && gn.seat) {
    const [sx, sy] = f(gs.x, gs.z);
    gn.seat = { ...gn.seat, at: [sx, sy], stand: [gn.x, gn.y] };
  }
  // Carry anyone standing on an old 2D or previous-tier spot over to the new spot.
  const remap = (o) => {
    if (!o || o.deck !== "quarters" || o.x == null) return;
    const near = (a) => a && Math.hypot((o.x - a[0]) * 960, (o.y - a[1]) * 640) < 6;
    if (near(old.lift)) { o.x = dk.lift.x; o.y = dk.lift.y; return; }
    for (const k of Object.keys(old.nodes)) if (near(old.nodes[k])) { o.x = dk.nodes[k].x; o.y = dk.nodes[k].y; return; }
    if (!quarters.pathing.isClearFrac(o.x, o.y)) { const q = nearestWalkablePoint("quarters", o.x, o.y); o.x = q[0]; o.y = q[1]; }
  };
  const L = G.lt;
  if (L.deck === "quarters" && !L.lift) {
    if (L.mode === "use" && L.node && dk.nodes[L.node]) { L.x = dk.nodes[L.node].x; L.y = dk.nodes[L.node].y; }
    else remap(L);
    if (L.mode === "walk" && L.path && L.path.length) {
      const it = L.intent || {};
      const n = it.kind === "use" ? dk.nodes[it.node] : it.kind === "liftPanel" || it.kind === "liftRide" ? dk.lift : null;
      const end = n ? [n.x, n.y] : L.path[L.path.length - 1];
      const dest = quarters.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("quarters", end[0], end[1]);
      const p = findPath("quarters", L.x, L.y, dest[0], dest[1]);
      if (p && p.length) { L.path = p; L.pathI = 0; }
    }
  }
  for (const n of AMBIENT_NPCS) {
    if (n.deck !== "quarters") continue;
    remap(n);
    if (n.spot && n.spot.seat === "guest") { n.spot.x = gn.x; n.spot.y = gn.y; n.x = gn.x; n.y = gn.y; }
  }
}

function loadQuarters() {
  const tier = quartersTier();
  if (quarters && quarters.tier === tier) return;
  if (quartersLoading === tier) return;
  quartersLoading = tier;
  quartersFailed = false;
  Promise.all([
    import("./quarters3d.js"),
    fetch(ASSET_BASE + `quarters_${tier}_footprints.json`).then(r => {
      if (!r.ok) throw new Error("Quarters footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + `quarters_${tier}.glb`),
  ]).then(([mod, fp, gltf]) => {
    if (quartersLoading !== tier) return;
    if (quartersTier() !== tier) { quartersLoading = null; loadQuarters(); return; }
    if (quartersGroup) {
      scene.remove(quartersGroup);
      quartersGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) for (const m of [].concat(o.material)) { for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); } });
    }
    quarters = mod.createQuartersGeometry(fp, CREW_RADIUS, tier);
    quartersGroup = gltf.scene;
    quartersGroup.visible = false;
    scene.add(quartersGroup);
    applyQuarters3DPathing();
    if (!quartersBadge) { quartersBadge = makeLabelSprite("TURBOLIFT"); fxRoot.add(quartersBadge); }
    const lm = fp._stands.Turbolift.marker || fp._stands.Turbolift;
    quartersBadge.position.set(lm.x, 2.75, lm.z - 0.6);
    quartersLoading = null;
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Quarters load failed:", err);
    quartersFailed = true;
    quartersLoading = null;
  });
}

let lounge = null, loungeGroup = null, loungeBadge = null, loungeStarted = false, loungeFailed = false;

function applyLounge3DPathing() {
  const dk = DECKS.lounge, fp = lounge.fp;
  const oldLift = [dk.lift.x, dk.lift.y];
  const f = (x, z) => world3DToDeck(x, z, "lounge");
  setDeck3DPathing("lounge", lounge.pathing);
  const apply = (n, name) => {
    const s = fp._stands[name], m = s.marker || { x: s.x + s.facing_vec[0] * 0.65, z: s.z + s.facing_vec[1] * 0.65 };
    [n.x, n.y] = f(s.x, s.z);
    [n.mx, n.my] = f(m.x, m.z);
    if (name !== "Turbolift") n.face = s.facing;
  };
  apply(dk.lift, "Turbolift");
  const tableStands = { mess: "Mess Table", table1: "Table 1", table3: "Table 3", table4: "Table 4", table5: "Table 5", table6: "Table 6" };
  for (const [id, name] of Object.entries(tableStands)) {
    const n = dk.nodes[id], seat = lounge.seats[id];
    apply(n, name);
    n.face = "down";
    if (n.seat && seat) {
      n.seat.stand = [n.x, n.y];
      n.seat.at = f(seat.x, seat.z);
      n.seat.face = "down";
    }
  }
  apply(dk.nodes.bar, "Bar Counter");
  dk.nodes.bar.face = "up";

  // Ambient Lounge crew: roster spots, Thelev's spots and visiting crew spots move to the file stands.
  const setSpot = (sp, x, z, face) => {
    if (!sp) return;
    delete sp.near; delete sp.dx; delete sp.dy;
    [sp.x, sp.y] = f(x, z);
    if (face) sp.face = face;
  };
  const st = name => fp._stands[name];
  const put = (sp, name) => setSpot(sp, st(name).x, st(name).z, st(name).facing);
  put(LO.galley, "Galley pass");
  put(LO.barEnd, "Bar west");
  put(LO.planters, "Hydroponics");
  put(LO.plantersE, "Hydroponics east");
  put(LO.windowS, "Viewport");
  put(LO.tableW, "Table 4");
  const thelev = AMBIENT_NPCS.find(c => c.id === "thelev");
  if (thelev) {
    const byId = Object.fromEntries(thelev.spots.map(s => [s.id, s]));
    put(byId["mess-east"], "Table 3");
    put(byId["mess-west"], "Table 1");
    // Standing bar: Thelev stands on the south (guest) side facing north, east of the Bar Counter stand.
    setSpot(byId.bar, st("Bar Counter").x + 0.9, st("Bar Counter").z, "up");
    put(byId.replicator, "Replicator");
    put(byId.window, "Viewport");
    put(byId.floor, "Floor");
  }
  const visits = Object.fromEntries([...FUN, ...ARGUE].map(s => [s.id, s]));
  // Old 2D bar-stool spots become standing spots on the south side of the bar, facing north.
  setSpot(visits["fun-bar"], st("Bar Counter").x - 0.9, st("Bar Counter").z, "up");
  setSpot(visits["fun-bar2"], st("Bar west").x - 0.8, st("Bar west").z + 0.1, "up");
  setSpot(visits["fun-window"], st("Viewport").x, st("Viewport").z + 0.9, "right");
  setSpot(visits["fun-window2"], st("Viewport").x - 0.1, st("Viewport").z + 1.8, "right");
  setSpot(visits["argue-a"], st("Bar Counter").x + 1.8, st("Bar Counter").z + 0.15, "left");
  setSpot(visits["argue-b"], st("Bar Counter").x + 2.6, st("Bar Counter").z + 0.15, "right");

  // 3D-only spots for the seats that are not Lt table nodes.
  const seatSlots = { steward: ["nb", "sar", "bench", "sb"], botanist: ["ncl", "sofaL", "sofaR", "sd"] };
  for (const [slot, ids] of Object.entries(seatSlots)) {
    const cfg = CREW_ROSTER.find(c => c.slot === slot);
    if (!cfg) continue;
    // Thelev's slot uses her hand-made config object, so add the spots there too.
    const lists = [cfg.spots];
    const live = ambientOnDeck("lounge").find(n => n.slot === slot);
    if (live && live.cfg && live.cfg.spots !== cfg.spots) lists.push(live.cfg.spots);
    for (const id of ids) {
      const seat = lounge.seats[id];
      if (!seat || !seat.stand || cfg.spots.some(s => s.id === "lounge-seat-" + id)) continue;
      const [x, y] = f(seat.stand[0], seat.stand[1]);
      const spot = { id: "lounge-seat-" + id, x, y, face: "down", action: null, t: [20, 40], w: 1 };
      seat.spot = spot;
      for (const l of lists) if (!l.some(x => x.id === spot.id)) l.push(spot);
    }
  }
  for (const s of Object.values(lounge.seats)) if (s.node) s.spot = s.spot || { id: "lounge-node-" + s.node };

  // Consoles follow the moved stands so "computer" spots are not pulled back to the 2D console points.
  setDeck3DConsoles("lounge", [
    [...f(st("Galley pass").x, st("Galley pass").z), "left"],
    [...f(st("Hydroponics").x, st("Hydroponics").z), "down"],
    [...f(st("Hydroponics east").x, st("Hydroponics east").z), "down"],
    [...f(st("Replicator").x, st("Replicator").z), "left"],
  ]);

  const L = G.lt;
  if (L.deck === "lounge" && Math.hypot((L.x - oldLift[0]) * 960, (L.y - oldLift[1]) * 640) < 4 &&
      (L.mode === "idle" || L.mode === "walk" || L.lift)) {
    L.x = dk.lift.x; L.y = dk.lift.y;
  }
  if (L.deck === "lounge" && !L.lift) {
    if (L.mode === "use" && L.node && dk.nodes[L.node]) {
      L.x = dk.nodes[L.node].x; L.y = dk.nodes[L.node].y;
    } else snapToFloor(L);
    if (L.mode === "walk" && L.path && L.path.length) {
      const it = L.intent || {};
      const n = it.kind === "use" ? dk.nodes[it.node] : it.kind === "liftPanel" || it.kind === "liftRide" ? dk.lift : null;
      const end = n ? [n.x, n.y] : L.path[L.path.length - 1];
      const dest = lounge.pathing.isClearFrac(end[0], end[1]) ? end : nearestWalkablePoint("lounge", end[0], end[1]);
      const p = findPath("lounge", L.x, L.y, dest[0], dest[1]);
      if (p && p.length) { L.path = p; L.pathI = 0; }
    }
  }
}

function loadLounge() {
  if (loungeStarted) return;
  loungeStarted = true;
  Promise.all([
    import("./lounge3d.js"),
    fetch(ASSET_BASE + "lounge_footprints.json").then(r => {
      if (!r.ok) throw new Error("Lounge footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + "lounge.glb"),
  ]).then(([mod, fp, gltf]) => {
    lounge = mod.createLoungeGeometry(fp, CREW_RADIUS);
    loungeGroup = gltf.scene;
    scene.add(loungeGroup);
    applyLounge3DPathing();
    loungeBadge = makeLabelSprite("TURBOLIFT");
    loungeBadge.position.set(fp._stands.Turbolift.marker.x, 2.75, fp._stands.Turbolift.marker.z);
    fxRoot.add(loungeBadge);
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Lounge load failed:", err);
    loungeFailed = true;
  });
}

function loadBerthing() {
  if (berthingStarted) return;
  berthingStarted = true;
  Promise.all([
    import("./berthing3d.js"),
    fetch(ASSET_BASE + "berthing_footprints.json").then(r => {
      if (!r.ok) throw new Error("Berthing footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + "berthing.glb"),
  ]).then(([mod, fp, gltf]) => {
    berthing = mod.createBerthingGeometry(fp, CREW_RADIUS);
    berthingGroup = gltf.scene;
    scene.add(berthingGroup);
    applyBerthing3DPathing();
    berthingBadge = makeLabelSprite("TURBOLIFT");
    berthingBadge.position.set(fp._stands.Turbolift.marker.x, 2.75, fp._stands.Turbolift.marker.z);
    fxRoot.add(berthingBadge);
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Berthing load failed:", err);
    berthingFailed = true;
  });
}

function loadSickbay() {
  if (sickbayStarted) return;
  sickbayStarted = true;
  Promise.all([
    import("./sickbay3d.js"),
    fetch(ASSET_BASE + "sickbay_footprints.json").then(r => {
      if (!r.ok) throw new Error("Sickbay footprints HTTP " + r.status);
      return r.json();
    }),
    new GLTFLoader().loadAsync(ASSET_BASE + "sickbay.glb"),
  ]).then(([mod, fp, gltf]) => {
    sickbay = mod.createSickbayGeometry(fp, CREW_RADIUS);
    sickbayGroup = gltf.scene;
    scene.add(sickbayGroup);
    applySickbay3DPathing();
    sickbayBadge = makeLabelSprite("TURBOLIFT");
    sickbayBadge.position.set(fp._stands.Turbolift.marker.x, 2.85, fp._stands.Turbolift.marker.z);
    fxRoot.add(sickbayBadge);
    renderedDeck = null;
    syncDeckRoom(currentDeck());
  }).catch(err => {
    console.warn("[deck3d] Sickbay load failed:", err);
    sickbayFailed = true;
  });
}

function syncDeckRoom(deck) {
  if (deck !== "bridge" && deck !== "medical" && deck !== "berthing" && deck !== "lounge" && deck !== "gym" && deck !== "quarters") deck = "engineering";
  if (deck === "bridge") loadBridge(); else if (deck === "medical") loadSickbay(); else if (deck === "berthing") loadBerthing(); else if (deck === "lounge") loadLounge(); else if (deck === "gym") loadGym(); else if (deck === "quarters") loadQuarters(); else loadEngineering();
  // cabin.js applyTier() re-points the quarters lift/nodes to the 2D tier plate; put the 3D stands back.
  if (deck === "quarters" && quarters && quarters.tier === quartersTier()) {
    const st = quarters.fp._stands.Turbolift, [lx, ly] = world3DToDeck(st.x, st.z, "quarters");
    if (Math.abs(DECKS.quarters.lift.x - lx) > 1e-6 || Math.abs(DECKS.quarters.lift.y - ly) > 1e-6) applyQuarters3DPathing();
  }
  const room = deck === "bridge" ? bridgeGroup : deck === "medical" ? sickbayGroup : deck === "berthing" ? berthingGroup : deck === "lounge" ? loungeGroup : deck === "gym" ? gymGroup : deck === "quarters" ? quartersGroup : roomGroup;
  if (roomGroup) roomGroup.visible = deck === "engineering";
  if (bridgeGroup) bridgeGroup.visible = deck === "bridge";
  if (sickbayGroup) sickbayGroup.visible = deck === "medical";
  if (sickbayBadge) sickbayBadge.visible = deck === "medical";
  if (berthingGroup) berthingGroup.visible = deck === "berthing";
  if (berthingBadge) berthingBadge.visible = deck === "berthing";
  if (loungeGroup) loungeGroup.visible = deck === "lounge";
  if (loungeBadge) loungeBadge.visible = deck === "lounge";
  if (gymGroup) gymGroup.visible = deck === "gym";
  if (gymBadge) gymBadge.visible = deck === "gym";
  if (quartersGroup) quartersGroup.visible = deck === "quarters";
  if (quartersBadge) quartersBadge.visible = deck === "quarters";
  if (liftBadge) liftBadge.visible = deck === "engineering";
  for (const b of bridgeBadges) b.visible = deck === "bridge";
  const tag = deck + (room ? ":loaded" : ":loading");
  if (renderedDeck !== tag) {
    const prev = renderedDeck && renderedDeck.split(":")[0];
    if (prev !== deck) {
      camState.snapped = false;
      camState.panX = 0; camState.panZ = 0; camState.zoom = 1;
      camera.clearViewOffset();
      for (const t of tapRipples) {
        fxRoot.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.dispose();
      }
      tapRipples.length = 0;
      for (const c of crewInstances.values()) { c.inited = false; c.seat = null; }
    }
    renderedDeck = tag;
  }
}

export function deck3dQuartersInfo() {
  return quarters ? { tier: quarters.tier, fp: quarters.fp, seats: quarters.seats, lie: quarters.lie, safe: bridgeSafe, frame: quartersFramePoints(), floorHeight: (x, z) => quarters.floorHeight(x, z) } : null;
}
export function deck3dGymInfo() {
  return gym ? { fp: gym.fp, seats: gym.seats, safe: bridgeSafe, frame: gymFramePoints(), floorHeight: (x, z) => gym.floorHeight(x, z) } : null;
}
export function deck3dLoungeInfo() {
  return lounge ? { fp: lounge.fp, seats: lounge.seats, safe: bridgeSafe, frame: loungeFramePoints() } : null;
}
export function deck3dBerthingInfo() {
  return berthing ? { fp: berthing.fp, seats: berthing.seats, safe: bridgeSafe, frame: BERTHING_FRAME_POINTS } : null;
}
export function deck3dSickbayInfo() {
  return sickbay ? { fp: sickbay.fp, seats: sickbay.seats, safe: bridgeSafe, frame: SICKBAY_FRAME_POINTS } : null;
}
export function deck3dFloorHeight(x, z, deck = currentDeck()) { return floorY(x, z, deck); }
export function deck3dBridgeInfo() {
  if (!bridge || !bridgeMod) return null;
  return { stations: bridgeMod.BRIDGE_STATIONS, seats: bridge.seats, safe: bridgeSafe };
}

export function resizeDeck3D() {
  if (!renderer || !canvas) return;
  const st = canvas.parentElement;
  if (!st) return;
  const w = Math.max(1, st.clientWidth), h = Math.max(1, st.clientHeight);
  const ndpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  if (w === vw && h === vh && ndpr === dpr) return;
  vw = w; vh = h; dpr = ndpr;
  renderer.setPixelRatio(dpr);
  renderer.setSize(vw, vh, false);
  camera.aspect = vw / vh;
  camera.fov = vh > vw ? 48 : 35;
  camera.updateProjectionMatrix();
}

export function panDeck3D(dx, dy) {
  const s = 0.014 / camState.zoom;
  camState.panX = clamp(camState.panX - dx * s, -5.5, 5.5);
  camState.panZ = clamp(camState.panZ - dy * s, -4.5, 4.5);
}

export function zoomDeck3D(factor) {
  camState.zoom = clamp(camState.zoom * factor, 0.72, 2.2);
}

export function resetDeck3DCam() {
  camState.panX = 0; camState.panZ = 0; camState.zoom = 1;
}

export function spawnTapRipple3D(fx, fy) {
  if (!fxRoot) return;
  const p = deckTo3D(fx, fy);
  const geo = new THREE.RingGeometry(0.18, 0.28, 24);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0x7fe0ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(p.x, 0.06 + floorY(p.x, p.z), p.z);
  fxRoot.add(mesh);
  tapRipples.push({ mesh, t: 0 });
}

function rigKeyFor(id, npc) {
  if (id === "lt") return "lt";
  if (id === "okafor") return "okafor";
  if (id === "kovac") return "kovac";
  const who = (npc && npc.who) || "";
  if (/okafor|diallo|seo|female|f2/i.test(who)) return "okafor";
  if (/kovac|andorian|thelev/i.test(who)) return "kovac";
  return "lt";
}

function templateFor(rigKey) {
  if (crewTemplates.has(rigKey)) return { key: rigKey, tmpl: crewTemplates.get(rigKey) };
  // Wait for this crew member's own model. A fallback is only allowed after that load failed.
  if (!crewFailed.has(rigKey)) return null;
  for (const k of ["lt", "okafor", "kovac"]) {
    if (k !== rigKey && crewTemplates.has(k)) return { key: k, tmpl: crewTemplates.get(k) };
  }
  return null;
}

function ensureCrewInstance(id, rigKey) {
  let inst = crewInstances.get(id);
  const picked = templateFor(rigKey);
  if (!picked) return inst && inst.rigKey === rigKey ? inst : null;
  // Rebuild if the desired rig changed, or if this instance was built from a fallback and the real model is now available.
  if (inst && inst.rigKey === rigKey && inst.sourceKey === picked.key) return inst;
  const tmpl = picked.tmpl;
  if (inst) {
    crewRoot.remove(inst.root);
    crewInstances.delete(id);
  }
  const cloned = SkeletonUtils.clone(tmpl.scene);
  cloned.traverse(o => {
    if (o.isSkinnedMesh || o.isMesh) {
      o.frustumCulled = false;
      o.userData.crewId = id;
    }
  });
  const root = new THREE.Group();
  root.add(cloned);
  root.userData.crewId = id;
  crewRoot.add(root);

  const mixer = new THREE.AnimationMixer(cloned);
  const actions = {};
  for (const clip of tmpl.animations) {
    const act = mixer.clipAction(clip);
    actions[clip.name] = act;
  }
  const startAnim = actions.Idle ? "Idle" : Object.keys(actions)[0];
  if (startAnim && actions[startAnim]) actions[startAnim].play();

  inst = {
    root,
    mixer,
    actions,
    curAnim: startAnim || null,
    yaw: 0,
    x: 0,
    z: 0,
    fx: null,
    fy: null,
    inited: false,
    rigKey,
    sourceKey: picked.key,
  };
  crewInstances.set(id, inst);
  return inst;
}

function setCrewAnim(inst, name, timeScale = 1) {
  if (!inst || !inst.actions[name]) return;
  if (inst.curAnim === name) {
    inst.actions[name].timeScale = timeScale;
    return;
  }
  const prev = inst.curAnim ? inst.actions[inst.curAnim] : null;
  const next = inst.actions[name];
  next.reset().setEffectiveTimeScale(timeScale).setEffectiveWeight(1).play();
  if (prev && prev !== next) prev.crossFadeTo(next, 0.22, false);
  inst.curAnim = name;
}

function faceDirToYaw(dir) {
  if (dir === "north") return Math.PI;
  if (dir === "south") return 0;
  if (dir === "east") return Math.PI / 2;
  if (dir === "west") return -Math.PI / 2;
  if (dir === "north-east") return Math.PI * 150 / 180 * 0 + 5 * Math.PI / 6;
  if (dir === "north-west") return -5 * Math.PI / 6;
  if (dir === "up") return Math.PI;         // -Z (north)
  if (dir === "down") return 0;             // +Z (south)
  if (dir === "right") return Math.PI / 2;  // +X (east)
  if (dir === "left") return -Math.PI / 2;  // -X (west)
  return 0;
}

const NE_CON_YAW = Math.atan2(3.05 - 2.28, -2.05 - (-1.38));

function placeOnBridgeSeat(inst, id) {
  const seat = bridge && bridge.seats[id];
  if (!seat) return false;
  inst.root.position.set(seat.x, seat.y, seat.z);
  inst.yaw = 0;
  inst.seat = id;
  return true;
}

function bridgeAmbientSeat(n) {
  const L = G.lt, sp = n.spot;
  if (!sp || !sp.seat || !bridge.seats[sp.seat] || n.mode !== "dwell") return null;
  if (L.deck === "bridge" && L.node === sp.seat && (L.mode === "use" || L.mode === "walk")) return null;
  if (L.deck === "bridge" && L.mode === "walk" && L.intent && L.intent.node === sp.seat) return null;
  const st = bridgeMod.BRIDGE_STATIONS[sp.seat], p = deckTo3D(n.x, n.y, "bridge");
  if (Math.hypot(p.x - st.x, p.z - st.z) > 0.20) return null;
  // The captain remains in her seat; ambient crew stand if two would occupy the same chair.
  if (sp.seat === "fo" && tren.mode === "home") return null;
  return NODEMAP[sp.seat] || null;
}

// Rotate the existing Idle clip onto its back: local +Z (face) -> up.
// Head west: local +Y -> -X. Head north: local +Y -> -Z.
const LIE_Q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)));
const LIE_Q_NORTH = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)));
const SIT_HIPS = 0.58;
const _skinV = new THREE.Vector3();

function hipsWorldY(inst) {
  const hips = inst.root.getObjectByName("Hips");
  if (!hips) return null;
  inst.root.updateMatrixWorld(true);
  return +hips.getWorldPosition(new THREE.Vector3()).y.toFixed(4);
}

function lowestVertexY(inst) {
  inst.root.updateMatrixWorld(true);
  let min = Infinity;
  inst.root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      _skinV.fromBufferAttribute(pos, i);
      if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, _skinV);
      _skinV.applyMatrix4(mesh.matrixWorld);
      if (_skinV.y < min) min = _skinV.y;
    }
  });
  return Number.isFinite(min) ? +min.toFixed(4) : null;
}

function resetLie(inst) {
  if (!inst.lying) return;
  inst.lying = null; inst.bedCenter = null;
  inst.root.rotation.set(0, inst.yaw, 0);
  inst.inited = false;
}

// One frozen Idle frame, with every other action stopped, laid on its back.
function layOnBed(inst, x, z, bed, mattress, headNorth) {
  for (const a of Object.values(inst.actions)) { a.stop(); a.setEffectiveWeight(0); }
  const idle = inst.actions.Idle;
  if (idle) {
    idle.reset().setEffectiveWeight(1).play();
    idle.paused = true;
    idle.time = 0;
  }
  inst.curAnim = "Idle";
  inst.mixer.update(0);
  inst.seat = null;
  inst.root.rotation.set(0, 0, 0);
  inst.root.position.set(0, 0, 0);
  inst.root.updateMatrixWorld(true);
  if (!inst.lieBody) {
    const head = inst.root.getObjectByName("Head");
    const hips = inst.root.getObjectByName("Hips");
    const v = new THREE.Vector3();
    const hy = head ? head.getWorldPosition(v).y + 0.10 : 1.8;
    const hz = hips ? hips.getWorldPosition(v).z : 0;
    inst.lieBody = { centerY: hy / 2, length: hy, back: hz };
  }
  const body = inst.lieBody;
  inst.root.quaternion.copy(headNorth ? LIE_Q_NORTH : LIE_Q);
  // Back of the Idle pose is about 0.15 m behind the hips.
  const y = mattress + 0.15 - body.back;
  if (headNorth) inst.root.position.set(x, y, z + body.centerY);
  else inst.root.position.set(x + body.centerY, y, z);
  inst.lying = bed;
  inst.bedCenter = [x, mattress, z];
  // Keep the lowest limb on or above the mattress top.
  const low = lowestVertexY(inst);
  if (low != null && low < mattress + 0.005) inst.root.position.y += mattress + 0.005 - low;
}

function layOnBiobed(inst, x, z, bed) {
  layOnBed(inst, x, z, bed, sickbay.fp._lie.Biobed.mattress_y, false);
}

function berthingSeatAt(x, z) {
  for (const s of Object.values(berthing.seats)) {
    if (s.stand && Math.hypot(x - s.stand[0], z - s.stand[1]) < 0.08) return s;
  }
  return null;
}

// Sit-clip hip height above the root differs by rig (measured): lt 0.5804, okafor 0.5411, kovac 0.5425.
// kovac was 0.58, which sat Kovac and Thelev (kovac rig) 3.75 cm low on Sickbay, Berthing and Lounge seats.
function sitHipOffset(inst) {
  const k = inst.sourceKey || inst.rigKey;
  return k === "okafor" ? 0.5411 : k === "kovac" ? 0.5425 : 0.5804;
}

// Seated on Sickbay/Berthing furniture: Sit at full weight, no crossfade from the previous clip.
function snapSit(inst) {
  const sit = inst.actions.Sit;
  if (!sit) return;
  for (const a of Object.values(inst.actions)) if (a !== sit) { a.stop(); a.setEffectiveWeight(0); }
  if (inst.curAnim !== "Sit") sit.reset();
  sit.setEffectiveWeight(1).setEffectiveTimeScale(1).play();
  inst.curAnim = "Sit";
}

function placeOnBerthingSeat(inst, s) {
  inst.root.position.set(s.x, +(s.top - sitHipOffset(inst)).toFixed(4), s.z);
  inst.yaw = 0;
  inst.seat = s.id;
}

// Active near sparring bout on the Gym mat (js/lt-act.js session), or null.
function gymSparSession() {
  const s = G.prog && G.prog.ltAct && G.prog.ltAct.session;
  return s && s.kind === "spar" && s.phase === "chat" && s.mode === "near" ? s : null;
}

function gymSeatAt(x, z) {
  for (const s of Object.values(gym.seats)) {
    if (s.stand && Math.hypot(x - s.stand[0], z - s.stand[1]) < 0.10) return s;
  }
  return null;
}

function placeOnGymSeat(inst, s) {
  inst.root.position.set(s.x, +(s.top - sitHipOffset(inst)).toFixed(4), s.z);
  inst.yaw = 0;
  inst.seat = s.id;
}

function loungeSeatAt(x, z) {
  for (const s of Object.values(lounge.seats)) {
    if (s.stand && Math.hypot(x - s.stand[0], z - s.stand[1]) < 0.10) return s;
  }
  return null;
}

function quartersSeatAt(x, z) {
  for (const s of Object.values(quarters.seats)) {
    if (s.stand && Math.hypot(x - s.stand[0], z - s.stand[1]) < 0.10) return s;
  }
  return null;
}

// Quarters seats keep the file yaw (0 = south, CCW from above = Three.js rotation.y).
function placeOnQuartersSeat(inst, s) {
  inst.root.position.set(s.x, +(s.top - sitHipOffset(inst)).toFixed(4), s.z);
  inst.yaw = s.yaw;
  inst.seat = s.id;
}

function placeOnLoungeSeat(inst, s) {
  inst.root.position.set(s.x, +(s.top - sitHipOffset(inst)).toFixed(4), s.z);
  inst.yaw = 0;
  inst.seat = s.id;
}

// Standing stands (not seats, not the lift, not beds) whose facing the Lt adopts on arrival.
const STANDING_STANDS = {
  medical: ["Bedside north", "Bedside south", "Surgery", "Office", "Lab bench", "Lab floor", "Hall"],
  berthing: ["Cabin west", "Cabin mid", "Cabin east", "Aft hall", "Seating"],
  lounge: ["Bar Counter", "Bar west", "Galley pass", "Hydroponics", "Hydroponics east", "Viewport", "Replicator", "Floor"],
  quarters: ["Your Rack", "Desk", "Guest Chair"],
  gym: ["Sparring Mat", "Punching bag", "Weight rack", "Equipment locker", "Treadmill 1", "Treadmill 2", "Treadmill 3", "Stretching mats"],
};
function ltSimWalkYaw(L) {
  if (!L.walkDX && !L.walkDY) return null;
  const a = deckTo3D(L.x - L.walkDX, L.y - L.walkDY), b = deckTo3D(L.x, L.y);
  if (Math.hypot(b.x - a.x, b.z - a.z) < 1e-6) return null;
  return Math.atan2(b.x - a.x, b.z - a.z);
}

function standingFacingAt(p) {
  const deck = currentDeck();
  const fp = deck === "medical" ? sickbay && sickbay.fp : deck === "berthing" ? berthing && berthing.fp : deck === "lounge" ? lounge && lounge.fp : deck === "gym" ? gym && gym.fp : deck === "quarters" ? quarters && quarters.fp : null;
  if (!fp || !STANDING_STANDS[deck]) return null;
  let best = null, bd = 0.22;
  for (const name of STANDING_STANDS[deck]) {
    const st = fp._stands[name];
    if (!st) continue;
    const d = Math.hypot(p.x - st.x, p.z - st.z);
    if (d < bd) { bd = d; best = st; }
  }
  if (!best) return null;
  // Quarters files name facings north/south/east/west (and diagonals via yaw_deg).
  if (deck === "quarters") return best.yaw_deg != null ? { yaw: best.yaw_deg * Math.PI / 180 } : best.facing;
  return best.facing;
}

function atLiftStand(p) {
  const deck = currentDeck();
  const fp = deck === "medical" ? sickbay && sickbay.fp : deck === "berthing" ? berthing && berthing.fp : deck === "lounge" ? lounge && lounge.fp : deck === "gym" ? gym && gym.fp : deck === "quarters" ? quarters && quarters.fp : null;
  const st = fp && fp._stands.Turbolift;
  return !!st && Math.hypot(p.x - st.x, p.z - st.z) < 0.35;
}

function sickbaySeatAt(x, z) {
  for (const s of Object.values(sickbay.seats)) {
    if (s.stand && Math.hypot(x - s.stand[0], z - s.stand[1]) < 0.08) return s;
  }
  return null;
}

function placeOnSickbaySeat(inst, s) {
  inst.root.position.set(s.x, +(s.top - sitHipOffset(inst)).toFixed(4), s.z);
  inst.yaw = 0;
  inst.seat = s.id;
}

function updateCrew(dt) {
  const L = G.lt;
  const onBridge = currentDeck() === "bridge";
  const onSickbay = currentDeck() === "medical" && !!sickbay;
  const onBerthing = currentDeck() === "berthing" && !!berthing;
  const onLounge = currentDeck() === "lounge" && !!lounge;
  const onGym = currentDeck() === "gym" && !!gym;
  const onQuarters = currentDeck() === "quarters" && !!quarters;
  const exactWalk = (onBridge && bridge) || onSickbay || onBerthing || onLounge || onGym || onQuarters;
  const activeIds = new Set();
  const chatPartner = ltChatPartner();

  // 1. Player Lt
  if (!L.lift) {
    activeIds.add("lt");
    const lt = ensureCrewInstance("lt", "lt");
    if (lt) {
      const p = deckTo3D(L.x, L.y);
      const ltLies = (onSickbay && L.mode === "use" && L.node === "biobed") ||
        (onBerthing && L.mode === "use" && L.node === "bunk") ||
        (onQuarters && L.mode === "use" && L.node === "rack");
      if (!ltLies) resetLie(lt);
      const vx = lt.inited && dt > 0.0001 ? (p.x - lt.x) / dt : 0;
      const vz = lt.inited && dt > 0.0001 ? (p.z - lt.z) / dt : 0;
      const spd = Math.hypot(vx, vz);
      lt.x = p.x; lt.z = p.z; lt.fx = L.x; lt.fy = L.y;
      lt.root.position.set(p.x, floorY(p.x, p.z), p.z);
      lt.seat = null;

      let targetYaw = lt.yaw;
      const moving = exactWalk ? L.mode === "walk" : (L.mode === "walk" || spd > 0.12);
      const nd = L.mode === "use" && L.node ? NODEMAP[L.node] : null;
      const seated = !!(nd && nd.seat);

      if (moving && spd > 0.08) {
        targetYaw = Math.atan2(vx, vz);
        lt.walkYaw = targetYaw;
      } else if (chatPartner && chatPartner.x != null) {
        const cp = deckTo3D(chatPartner.x, chatPartner.y);
        targetYaw = Math.atan2(cp.x - p.x, cp.z - p.z);
      } else if (seated) {
        targetYaw = 0; // south-facing chairs preserved
      } else if (L.mode === "repair" && L.repairSys && SYSTEMS[L.repairSys]) {
        const s = SYSTEMS[L.repairSys];
        const mp = deckTo3D(s.mx, s.my);
        targetYaw = Math.atan2(mp.x - p.x, mp.z - p.z);
      } else if (L.mode === "use" && nd && (onBridge || onSickbay || onBerthing || onLounge || onGym || onQuarters)) {
        targetYaw = onQuarters && nd.faceYaw != null ? nd.faceYaw : faceDirToYaw(nd.face);
      } else if (L.mode === "use" && nd) {
        const mp = deckTo3D(nd.mx, nd.my);
        if (Math.hypot(mp.x - p.x, mp.z - p.z) > 0.15) targetYaw = Math.atan2(mp.x - p.x, mp.z - p.z);
        else targetYaw = faceDirToYaw(L.dir || L.face);
      } else {
        // Open floor: keep the direction he walked in (L.dir is stale after a plain walk).
        // Prefer the direction recorded by the walk simulation, so it is known even if no frame was drawn mid-walk.
        const simYaw = ltSimWalkYaw(L);
        const keepWalk = (onSickbay || onBerthing || onLounge || onGym || onQuarters) && (simYaw != null || lt.walkYaw != null);
        targetYaw = keepWalk ? (simYaw != null ? simYaw : lt.walkYaw) : faceDirToYaw(L.dir || L.face);
        // Arrived idle at a standing stand: turn to the stand facing instead of keeping the walk direction.
        if (!moving && !chatPartner && L.mode === "idle") {
          const face = standingFacingAt(p);
          if (face && typeof face === "object") targetYaw = face.yaw;
          else if (face) targetYaw = faceDirToYaw(face);
        }
      }

      const spar = onGym && !moving ? gymSparSession() : null;
      const ltSpar = !!(spar && !chatPartner && L.mode === "idle" && Math.hypot(p.x - gym.fp._stands["Sparring Mat"].x, p.z - gym.fp._stands["Sparring Mat"].z) < 0.3);
      if (ltSpar) targetYaw = faceDirToYaw(gym.fp._stands["Sparring Mat"].facing);
      if (!lt.inited) { lt.yaw = targetYaw; lt.inited = true; }
      else lt.yaw = lerpAngle(lt.yaw, targetYaw, 1 - Math.exp(-10 * dt));
      if (onBridge && bridge && seated && !moving) placeOnBridgeSeat(lt, nd.id);
      const sbSeat = onSickbay && !moving && L.mode === "idle" && !chatPartner ? sickbaySeatAt(p.x, p.z) : null;
      if (sbSeat) placeOnSickbaySeat(lt, sbSeat);
      const beSeat = onBerthing && !moving && L.mode === "idle" && !chatPartner ? berthingSeatAt(p.x, p.z) : null;
      if (beSeat) placeOnBerthingSeat(lt, beSeat);
      let loSeat = null;
      if (onLounge && !moving && !chatPartner) {
        if (seated && lounge.seats[L.node]) loSeat = lounge.seats[L.node];
        else if (L.mode === "idle") loSeat = loungeSeatAt(p.x, p.z);
      }
      if (loSeat) placeOnLoungeSeat(lt, loSeat);
      const gySeat = onGym && !moving && !chatPartner && L.mode === "idle" ? gymSeatAt(p.x, p.z) : null;
      if (gySeat) placeOnGymSeat(lt, gySeat);
      // Quarters: the Lt sits only where the game seats him (the Guest Chair node); extra seats stay unused.
      const qSeat = onQuarters && !moving && !chatPartner && seated && L.node === "guest" ? quarters.seats.guest : null;
      if (qSeat) placeOnQuartersSeat(lt, qSeat);
      // Lift arrival sets dir "down"; in these cars the doors are north of the stand, so face the doors.
      if ((onSickbay || onBerthing || onLounge || onGym) && !moving && !chatPartner && L.mode === "idle" && atLiftStand(p)) lt.yaw = Math.PI;
      // Quarters lift car is behind the north door; arrivals face south into the room.
      if (onQuarters && !moving && !chatPartner && L.mode === "idle" && atLiftStand(p)) lt.yaw = 0;
      lt.root.rotation.y = lt.yaw;

      if (ltLies) {
        if (onQuarters) {
          const lie = quarters.lie;
          layOnBed(lt, lie.x, lie.z, "Your Rack", lie.mattress_y, !lie.headWest);
        } else if (onBerthing) {
          const lie = berthing.fp._lie.Bunk;
          layOnBed(lt, lie.x, lie.z, "Bunk", lie.mattress_y, true);
        } else {
          const lie = sickbay.fp._lie.Biobed;
          layOnBiobed(lt, lie.x, lie.z, "Biobed 3");
        }
      } else {
        if (moving) setCrewAnim(lt, "Walk", clamp(spd * 0.75, 0.85, 1.45));
        else if (sbSeat || beSeat || loSeat || gySeat || qSeat) snapSit(lt);
        else if (ltSpar) setCrewAnim(lt, "Work", 1);   // no spar clips in 3D: Work is the closest active pose
        else if (seated) setCrewAnim(lt, "Sit", 1);
        else if (L.mode === "repair" || (L.mode === "use" && !chatPartner)) setCrewAnim(lt, "Work", 1);
        else setCrewAnim(lt, "Idle", 1);
        lt.mixer.update(dt);
      }
    }
  }

  // 2. Ambient crew on Main Engineering (Okafor, Kovac, and any visitors)
  if (!L.lift) {
    const npcs = ambientOnDeck(currentDeck()).slice();
    if (onBridge && bridge) npcs.unshift({ bridgeTren: true });
    for (const raw of npcs) {
      const isTren = !!raw.bridgeTren;
      const n = isTren ? tren : raw;
      const id = isTren ? "tren" : n.occId || n.slot || n.who;
      activeIds.add(id);
      const inst = ensureCrewInstance(id, isTren ? (crewTemplates.has("okafor") || !crewFailed.has("okafor") ? "okafor" : "lt") : rigKeyFor(id, n));
      if (!inst) continue;

      const p = deckTo3D(n.x, n.y);
      resetLie(inst);
      inst.fx = n.x; inst.fy = n.y;
      const vx = inst.inited && dt > 0.0001 ? (p.x - inst.x) / dt : 0;
      const vz = inst.inited && dt > 0.0001 ? (p.z - inst.z) / dt : 0;
      const spd = Math.hypot(vx, vz);
      inst.x = p.x; inst.z = p.z;
      inst.root.position.set(p.x, floorY(p.x, p.z), p.z);
      inst.seat = null;

      let sn = seatedOn(n);
      if (onBridge && bridge) {
        sn = bridgeAmbientSeat(n);
        if (isTren) {
          const fo = NODEMAP.fo;
          const ltTakes = L.deck === "bridge" && ((L.node === "fo" && (L.mode === "use" || L.mode === "walk")) ||
            (L.mode === "walk" && L.intent && L.intent.node === "fo"));
          sn = tren.mode === "home" && !ltTakes ? fo : null;
        }
      }
      let sbCrewSeat = null;
      if (onBerthing) {
        sn = null;
        if (n.mode === "dwell" && n.spot) {
          const s = Object.values(berthing.seats).find(s => s.spot && s.spot.id === n.spot.id);
          if (s && Math.hypot(p.x - s.stand[0], p.z - s.stand[1]) < 0.20) {
            const occupied = [...crewInstances].some(([cid, c]) => c !== inst && activeIds.has(cid) && c.seat === s.id);
            if (!occupied) sbCrewSeat = s;
          }
        }
      }
      if (onSickbay) {
        sn = null;
        if (n.mode === "dwell" && n.spot) {
          const s = Object.values(sickbay.seats).find(s => s.spot && s.spot.id === n.spot.id);
          if (s && Math.hypot(p.x - s.stand[0], p.z - s.stand[1]) < 0.20) {
            const occupied = [...crewInstances].some(([cid, c]) => c !== inst && activeIds.has(cid) && c.seat === s.id);
            if (!occupied) sbCrewSeat = s;
          }
        }
      }
      if (onGym) {
        sn = null;
        if (n.mode === "dwell" && n.spot) {
          const sp = n.spot;
          const s = Object.values(gym.seats).find(s => s.spot && s.spot.id === sp.id);
          if (s && Math.hypot(p.x - s.stand[0], p.z - s.stand[1]) < 0.22) {
            const occupied = [...crewInstances].some(([cid, c]) => c !== inst && activeIds.has(cid) && c.seat === s.id);
            if (!occupied) sbCrewSeat = s;
          }
        }
      }
      if (onLounge) {
        sn = null;
        if (n.mode === "dwell" && n.spot) {
          const sp = n.spot;
          const s = Object.values(lounge.seats).find(s => (s.spot && s.spot.id === sp.id) || (s.node && sp.seat === s.node));
          if (s && Math.hypot(p.x - s.stand[0], p.z - s.stand[1]) < 0.22) {
            const occupied = [...crewInstances].some(([cid, c]) => c !== inst && activeIds.has(cid) && c.seat === s.id);
            if (!occupied) sbCrewSeat = s;
          }
        }
      }
      if (onQuarters && n.spot && n.spot.seat === "guest" && quarters.seats.guest) {
        const s = quarters.seats.guest;
        if (Math.hypot(p.x - s.stand[0], p.z - s.stand[1]) < 0.3 || Math.hypot(p.x - s.x, p.z - s.z) < 0.3) sbCrewSeat = s;
      }
      const moving = exactWalk ? n.mode === "walk" : (n.mode === "walk" || spd > 0.12);
      const talkingToLt = (n.mode === "chat" && n.chatWith === L) || n.action === "talk";

      let targetYaw = inst.yaw;
      if (moving && spd > 0.08) {
        targetYaw = Math.atan2(vx, vz);
      } else if (onBridge && sn || sbCrewSeat) {
        targetYaw = 0;
      } else if (talkingToLt) {
        const lp = deckTo3D(L.x, L.y);
        targetYaw = Math.atan2(lp.x - p.x, lp.z - p.z);
      } else if (sn) {
        targetYaw = 0; // south-facing chair
      } else if (n.spot && n.spot.id === "ne-console") {
        targetYaw = NE_CON_YAW;
      } else {
        targetYaw = faceDirToYaw(n.dir || n.face);
      }

      if (onBridge && bridge && !moving && !sn && !talkingToLt && n.spot) {
        const st = Object.values(bridgeMod.BRIDGE_STATIONS).find(s => !s.seat &&
          Math.hypot(s.x - p.x, s.z - p.z) < 0.20 && ["left", "right", "down"].includes(s.face));
        if (st && (n.action === "computer" || (n.spot.action === "computer"))) targetYaw = faceDirToYaw(st.face);
      }
      if (!inst.inited) { inst.yaw = targetYaw; inst.inited = true; }
      else inst.yaw = lerpAngle(inst.yaw, targetYaw, 1 - Math.exp(-10 * dt));
      if (onBridge && bridge && sn && !moving) placeOnBridgeSeat(inst, sn.id);
      if (sbCrewSeat && !moving) {
        if (onBerthing) placeOnBerthingSeat(inst, sbCrewSeat);
        else if (onLounge) placeOnLoungeSeat(inst, sbCrewSeat);
        else if (onGym) placeOnGymSeat(inst, sbCrewSeat);
        else if (onQuarters) placeOnQuartersSeat(inst, sbCrewSeat);
        else placeOnSickbaySeat(inst, sbCrewSeat);
      }
      else if ((onSickbay || onBerthing || onLounge) && !moving && !talkingToLt && n.mode === "dwell" && n.spot && n.spot.face) {
        const face = faceDirToYaw(n.spot.face);
        inst.yaw = inst.inited ? lerpAngle(inst.yaw, face, 1 - Math.exp(-10 * dt)) : face;
      }
      inst.root.rotation.y = inst.yaw;

      const sparPartner = onGym && !moving && gymSparSession() && gymSparSession().guest === (n.occId || n.slot) &&
        Math.hypot(p.x - gym.fp._stands["Sparring partner"].x, p.z - gym.fp._stands["Sparring partner"].z) < 0.3;
      if (sparPartner) {
        inst.yaw = faceDirToYaw(gym.fp._stands["Sparring partner"].facing);
        inst.root.rotation.y = inst.yaw;
      }
      else if (onGym && !moving && !talkingToLt && !sbCrewSeat && atLiftStand(p)) { inst.yaw = Math.PI; inst.root.rotation.y = inst.yaw; }
      else if (onQuarters && !moving && !sbCrewSeat && atLiftStand(p)) { inst.yaw = 0; inst.root.rotation.y = inst.yaw; }
      if (moving) setCrewAnim(inst, "Walk", clamp(spd * 0.75, 0.85, 1.45));
      else if (sparPartner) setCrewAnim(inst, "Work", 1);
      else if (sbCrewSeat) snapSit(inst);
      else if (sn) setCrewAnim(inst, "Sit", 1);
      else if (n.action === "computer" || n.action === "weld" || n.action === "kneel") setCrewAnim(inst, "Work", 1);
      else setCrewAnim(inst, "Idle", 1);

      inst.mixer.update(dt);
    }
  }

  // Injured crew lie on the same patient biobeds as in 2D (beds 4, 2 and 5).
  if (onSickbay && !L.lift) {
    const injured = ((G.prog.med && G.prog.med.inj) || []).slice(0, 3);
    const beds = [4, 2, 5], lie = sickbay.fp._lie.Biobed;
    injured.forEach((patient, i) => {
      const id = "sickbay-patient-" + i, bed = "Biobed " + beds[i];
      const o = G.prog.crew && G.prog.crew.occ && G.prog.crew.occ[patient.id];
      const inst = ensureCrewInstance(id, o && o.pronoun && /she|her/i.test(o.pronoun) ? "okafor" : "lt");
      if (!inst) return;
      activeIds.add(id);
      const poly = sickbay.fp[bed];
      const z = (Math.min(...poly.map(q => q[1])) + Math.max(...poly.map(q => q[1]))) / 2;
      inst.x = lie.x; inst.z = z; inst.fx = null; inst.fy = null; inst.inited = true;
      layOnBiobed(inst, lie.x, z, bed);
    });
  }

  // Hide crew who left Engineering
  for (const [id, inst] of crewInstances) {
    inst.root.visible = activeIds.has(id);
  }
}

function updateFx(t, dt) {
  // Warp core glow pulse
  const pulse = 0.85 + 0.25 * Math.sin(t * 2.2);
  if (coreLight) coreLight.intensity = currentDeck() !== "engineering" ? 0 : 2.6 + 0.9 * Math.sin(t * 2.2);
  for (const item of corePulseMats) {
    item.mat.emissiveIntensity = item.base * pulse;
  }

  // Red alert / low power lighting
  if (alertLight) {
    if (G.ship.alertT > 0 || G.sp.alert) {
      alertLight.intensity = 1.6 + 1.4 * Math.sin(t * 6.0);
    } else {
      alertLight.intensity = 0;
    }
  }
  if (renderer) {
    const lowPow = G.ship.power < 20 ? (20 - G.ship.power) / 20 : 0;
    renderer.toneMappingExposure = 1.16 * (1 - lowPow * 0.35);
  }

  // Fault warning sprites
  const activeFaults = new Set();
  for (const [k, f] of Object.entries(G.ship.faults)) {
    const s = SYSTEMS[k];
    if (!s || s.deck !== "engineering") continue;
    activeFaults.add(k);
    let sp = faultSprites.get(k);
    if (!sp) {
      const col = f.sev >= 2 ? "#e0382e" : "#ff9b35";
      sp = makeBadgeSprite("!", col, "#ffffff");
      sp.scale.set(0.85, 0.85, 1);
      fxRoot.add(sp);
      faultSprites.set(k, sp);
    }
    const pos = FAULT_3D[k] || { ...deckTo3D(s.x, s.y), y: 2.25 };
    sp.position.set(pos.x, pos.y + 0.16 * Math.sin(t * 4.5), pos.z);
    sp.visible = true;
  }
  for (const [k, sp] of faultSprites) {
    if (!activeFaults.has(k)) {
      fxRoot.remove(sp);
      if (sp.material.map) sp.material.map.dispose();
      sp.material.dispose();
      faultSprites.delete(k);
    }
  }

  if (["medical", "berthing", "lounge", "gym", "quarters"].includes(currentDeck())) for (const sp of faultSprites.values()) sp.visible = false;

  // Repair progress ring under Lt while repairing
  if (repairRing) {
    if (G.lt.mode === "repair" && G.lt.repairSys && !G.lt.lift) {
      const p = deckTo3D(G.lt.x, G.lt.y);
      repairRing.visible = true;
      repairRing.position.set(p.x, 0.06 + floorY(p.x, p.z), p.z);
      const sc = 0.85 + 0.18 * Math.sin(t * 5);
      repairRing.scale.set(sc, sc, 1);
    } else {
      repairRing.visible = false;
    }
  }

  // Tap walk ripples
  for (let i = tapRipples.length - 1; i >= 0; i--) {
    const r = tapRipples[i];
    r.t += dt;
    if (r.t > 0.65) {
      fxRoot.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
      tapRipples.splice(i, 1);
      continue;
    }
    const k = r.t / 0.65;
    const sc = 1 + k * 2.2;
    r.mesh.scale.set(sc, sc, 1);
    r.mesh.material.opacity = 0.85 * (1 - k);
  }
}

let bridgeSafe = { left: 0, top: 0, right: 1, bottom: 1 };
let bridgeFit = null, bridgeFitKey = "";

export function deck3dBridgeSafeArea() {
  const c = canvas.getBoundingClientRect();
  const safe = { left: 6, top: 6, right: vw - 6, bottom: vh - 6 };
  for (const id of ["sceneTag", "deckTag", "taskPill", "redBanner", "battleHud", "playbar"]) {
    const el = document.getElementById(id);
    if (!el || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const top = r.top - c.top, bottom = r.bottom - c.top;
    if (bottom <= 0 || top >= vh || r.right <= c.left || r.left >= c.right) continue;
    if (id === "playbar") safe.bottom = Math.min(safe.bottom, top - 12);
    else if ((top + bottom) / 2 < vh / 2) safe.top = Math.max(safe.top, bottom + 4);
    else safe.bottom = Math.min(safe.bottom, top - 4);
  }
  return safe;
}

export const BRIDGE_FRAME_POINTS = {
  room: [],
  liftPort: [[-6.48, 0.3, -4.3], [-3.88, 0.3, -4.3], [-6.48, 2.76, -4.3], [-3.88, 2.76, -4.3]],
  liftStbd: [[3.80, 0.3, -4.3], [6.40, 0.3, -4.3], [3.80, 2.76, -4.3], [6.40, 2.76, -4.3]],
  viewscreen: [[-4.55, 0.04, 4.0], [4.55, 0.04, 4.0], [-4.55, 0.90, 4.0], [4.55, 0.90, 4.0]],
};
for (const x of [-8.42, 8.42]) {
  BRIDGE_FRAME_POINTS.room.push([x, 0, -1.9], [x, 1.8, -1.9], [x, 0, 1.9], [x, 1.8, 1.9]);
}
for (const x of [-6.4, 6.4]) {
  BRIDGE_FRAME_POINTS.room.push([x, 2.85, -4.62], [x, 0, 3.94]);
}
BRIDGE_FRAME_POINTS.room.push([0, 2.85, -4.62], [0, 0, 3.94]);


let QUARTERS_FRAME = { tier: null, pts: { room: [], lift: [] } };
function quartersFramePoints() {
  if (quarters && QUARTERS_FRAME.tier !== quarters.tier) {
    const fp = quarters.fp, pts = { room: [], lift: [] };
    for (const [x, z] of fp["Wall outer outline"]) pts.room.push([x, -0.1, z], [x, 2.95, z]);
    const st = fp._stands.Turbolift;
    pts.lift.push([-0.7, 0, st.z], [0.7, 0, st.z], [-0.7, 2.42, st.z], [0.7, 2.42, st.z], [st.x, 2.75, st.z]);
    QUARTERS_FRAME = { tier: quarters.tier, pts };
  }
  return QUARTERS_FRAME.pts;
}
const GYM_FRAME_POINTS = { room: [], lift: [] };
function gymFramePoints() {
  if (!GYM_FRAME_POINTS.room.length && gym) {
    const fp = gym.fp;
    for (const [x, z] of fp["Wall outer outline"]) {
      GYM_FRAME_POINTS.room.push([x, -0.1, z], [x, 2.95, z]);
    }
    const d = fp._turbolift.doorway;
    const x0 = Math.min(...d.map(q => q[0])), x1 = Math.max(...d.map(q => q[0]));
    const z = d[0][1];
    GYM_FRAME_POINTS.lift.push([x0, 0, z], [x1, 0, z], [x0, 2.42, z], [x1, 2.42, z]);
    GYM_FRAME_POINTS.lift.push([fp._stands.Turbolift.x, 2.75, fp._stands.Turbolift.marker.z]);
  }
  return GYM_FRAME_POINTS;
}
const LOUNGE_FRAME_POINTS = { room: [], lift: [] };
function loungeFramePoints() {
  if (!LOUNGE_FRAME_POINTS.room.length && lounge) {
    const fp = lounge.fp;
    for (const [x, z] of fp["Wall outer outline"]) {
      LOUNGE_FRAME_POINTS.room.push([x, -0.1, z], [x, 2.95, z]);
    }
    const d = fp._turbolift.doorway;
    const x0 = Math.min(...d.map(q => q[0])), x1 = Math.max(...d.map(q => q[0]));
    const z = d[0][1];
    LOUNGE_FRAME_POINTS.lift.push([x0, 0, z], [x1, 0, z], [x0, 2.42, z], [x1, 2.42, z]);
    LOUNGE_FRAME_POINTS.lift.push([fp._stands.Turbolift.x, 2.75, fp._stands.Turbolift.marker.z]);
  }
  return LOUNGE_FRAME_POINTS;
}

const BERTHING_FRAME_POINTS = { room: [], lift: [] };

function berthingFramePoints() {
  if (!BERTHING_FRAME_POINTS.room.length) {
    const fp = berthing.fp;
    for (const [x, z] of fp["Wall outer outline"]) {
      BERTHING_FRAME_POINTS.room.push([x, -0.1, z], [x, 2.95, z]);
    }
    const d = fp._turbolift.doorway;
    const x0 = Math.min(...d.map(q => q[0])), x1 = Math.max(...d.map(q => q[0]));
    const z = d[0][1];
    BERTHING_FRAME_POINTS.lift.push([x0, 0, z], [x1, 0, z], [x0, 2.42, z], [x1, 2.42, z]);
    BERTHING_FRAME_POINTS.lift.push([fp._stands.Turbolift.x, 2.75, fp._stands.Turbolift.marker.z]);
  }
  return BERTHING_FRAME_POINTS;
}

const SICKBAY_FRAME_POINTS = {
  room: [],
  lift: [[-0.79, 0, 5.66], [1.041, 0, 5.66], [-0.79, 2.42, 5.66], [1.041, 2.42, 5.66]],
};

function sickbayFramePoints() {
  if (!SICKBAY_FRAME_POINTS.room.length) {
    const fp = sickbay.fp;
    for (const [x, z] of fp["Wall outer outline"]) {
      SICKBAY_FRAME_POINTS.room.push([x, -0.15, z]);
      // Include the tall north and side walls; south walls are cut down.
      SICKBAY_FRAME_POINTS.room.push([x, z < -3 ? 3.05 : z < 5 ? 2.2 : 1.15, z]);
    }
    SICKBAY_FRAME_POINTS.room.push([-1.0, 3.9, -0.3]);
    SICKBAY_FRAME_POINTS.room.push(sickbayBadge ? [0.126, 3.1, 5.662] : [0.126, 2.85, 5.662]);
  }
  return SICKBAY_FRAME_POINTS;
}

function updateBridgeCamera() {
  bridgeSafe = deck3dBridgeSafeArea();
  const safe = bridgeSafe;
  const onSickbay = currentDeck() === "medical" || currentDeck() === "berthing" || currentDeck() === "lounge" || currentDeck() === "gym" || currentDeck() === "quarters";
  if (onSickbay) {
    // In portrait the room fills the width; keep it above the corner zoom buttons if necessary.
    const el = document.getElementById("zoomCtl");
    if (el && !el.hidden) {
      const cs = getComputedStyle(el), r = el.getBoundingClientRect(), c = canvas.getBoundingClientRect();
      if (cs.display !== "none" && cs.visibility !== "hidden" && r.width && r.height && r.top > c.top + vh / 2) {
        safe.zoomBottom = r.bottom - c.top;
        safe.zoomTop = r.top - c.top;
        safe.zoomLeft = r.left - c.left;
        safe.zoomRight = r.right - c.left;
      }
    }
  }
  const key = [currentDeck(), currentDeck() === "quarters" && quarters ? quarters.tier : "", vw, vh, ...Object.values(safe).map(v => Math.round(v))].join(",");
  if (key !== bridgeFitKey || !bridgeFit) {
    const portrait = vh > vw;
    // A higher camera in landscape keeps the rearward screen visible and fits short screens.
    const dir = (onSickbay
      ? new THREE.Vector3(0, portrait ? 1.15 : 1.25, portrait ? 0.90 : 0.82)
      : new THREE.Vector3(0, portrait ? 1.0 : 1.05, portrait ? 0.90 : 0.88)).normalize();
    const look = currentDeck() === "quarters" ? new THREE.Vector3(0, 0.8, -1.0)
      : currentDeck() === "gym" ? new THREE.Vector3(-3.65, 0.8, 0.9)
      : currentDeck() === "lounge" ? new THREE.Vector3(-2.65, 0.8, 1.0)
      : currentDeck() === "berthing" ? new THREE.Vector3(-1.1, 0.8, 0.1)
      : onSickbay ? new THREE.Vector3(-0.35, 0.8, 0.4) : new THREE.Vector3(0, 0.8, -0.25);
    camera.clearViewOffset();
    const points = Object.values(currentDeck() === "quarters" ? quartersFramePoints() : currentDeck() === "gym" ? gymFramePoints() : currentDeck() === "lounge" ? loungeFramePoints() : currentDeck() === "berthing" ? berthingFramePoints() : onSickbay ? sickbayFramePoints() : BRIDGE_FRAME_POINTS).flat();
    const measure = d => {
      camera.position.copy(look).addScaledVector(dir, d);
      camera.lookAt(look);
      camera.updateMatrixWorld(true);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of points) {
        const p = projectToScreen(q[0], q[1], q[2]);
        if (!p) return null;
        x0 = Math.min(x0, p.sx); x1 = Math.max(x1, p.sx);
        y0 = Math.min(y0, p.sy); y1 = Math.max(y1, p.sy);
      }
      return { x0, x1, y0, y1 };
    };
    if (onSickbay) safe.bottom -= 4;
    const fitDistance = () => {
      let lo = 4, hi = onSickbay ? 240 : 110;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2, b = measure(mid);
        if (b && b.x1 - b.x0 <= safe.right - safe.left && b.y1 - b.y0 <= safe.bottom - safe.top) hi = mid;
        else lo = mid;
      }
      return hi;
    };
    let hi = fitDistance();
    if (onSickbay && safe.zoomTop != null) {
      const b = measure(hi);
      if (b) {
        const ox = (b.x0 + b.x1) / 2 - (safe.left + safe.right) / 2;
        const oy = (b.y0 + b.y1) / 2 - (safe.top + safe.bottom) / 2;
        // The southeast wall and corners are the only part near the zoom buttons.
        const near = points.map(q => projectToScreen(q[0], q[1], q[2]))
          .filter(Boolean).map(p => [p.sx - ox, p.sy - oy]);
        const right = b.x1 - ox, bottom = b.y1 - oy;
        const east = near.filter(p => p[0] > safe.zoomLeft - 4);
        const overlap = right > safe.zoomLeft - 4 && bottom > safe.zoomTop - 4 &&
          east.some(p => p[1] > safe.zoomTop - 4) ;
        if (overlap) {
          safe.right = Math.min(safe.right, safe.zoomLeft - 6);
          hi = fitDistance();
        }
      }
    }
    const b = measure(hi);
    bridgeFit = {
      dir, look, dist: hi,
      offX: b ? (b.x0 + b.x1) / 2 - (safe.left + safe.right) / 2 : 0,
      offY: b ? (b.y0 + b.y1) / 2 - (safe.top + safe.bottom) / 2 : 0,
    };
    bridgeFitKey = key;
  }
  const f = bridgeFit;
  const look = f.look.clone();
  look.x += camState.panX; look.z += camState.panZ;
  camera.position.copy(look).addScaledVector(f.dir, f.dist / camState.zoom);
  camera.lookAt(look);
  // Shift the optical center into the unobstructed part of the canvas.
  camera.setViewOffset(vw, vh, f.offX, f.offY, vw, vh);
  camera.updateMatrixWorld(true);
  camState.snapped = false;
}

function updateCamera(dt) {
  const far = ["medical", "berthing", "lounge", "gym", "quarters"].includes(currentDeck()) ? 400 : 120;
  if (camera.far !== far) { camera.far = far; camera.updateProjectionMatrix(); }
  if ((currentDeck() === "bridge" && bridge) || (currentDeck() === "medical" && sickbay) || (currentDeck() === "berthing" && berthing) || (currentDeck() === "lounge" && lounge) || (currentDeck() === "gym" && gym) || (currentDeck() === "quarters" && quarters)) { updateBridgeCamera(); return; }
  if (camera.view && camera.view.enabled) camera.clearViewOffset();
  const portrait = vh > vw;
  const lp = deckTo3D(G.lt.x, G.lt.y);

  // Frame the entire Main Engineering room cleanly, including the east-wall Turbolift on portrait 390x844
  const aspect = vw / Math.max(1, vh);
  const narrowLand = !portrait && aspect < 1.85 ? 1.85 / aspect : 1;
  const follow = portrait ? 0.08 : 0.12;
  const tx = clamp(lp.x * follow + (portrait ? 0.30 : 0) + camState.panX, -4.5, 4.5);
  const tz = clamp(lp.z * follow + 0.35 + camState.panZ, -3.5, 3.8);

  const zScale = 1 / camState.zoom;
  const baseH = portrait ? 19.6 : 11.6 * narrowLand;
  const baseD = portrait ? 19.6 : 13.8 * narrowLand;

  const desiredLookX = tx;
  const desiredLookY = 0.55;
  const desiredLookZ = tz;
  const desiredPosX = tx * 0.92;
  const desiredPosY = baseH * zScale;
  const desiredPosZ = tz + baseD * zScale;

  if (!camState.snapped) {
    camState.pos.set(desiredPosX, desiredPosY, desiredPosZ);
    camState.look.set(desiredLookX, desiredLookY, desiredLookZ);
    camState.snapped = true;
  } else {
    const a = 1 - Math.exp(-5.5 * dt);
    camState.pos.x += (desiredPosX - camState.pos.x) * a;
    camState.pos.y += (desiredPosY - camState.pos.y) * a;
    camState.pos.z += (desiredPosZ - camState.pos.z) * a;
    camState.look.x += (desiredLookX - camState.look.x) * a;
    camState.look.y += (desiredLookY - camState.look.y) * a;
    camState.look.z += (desiredLookZ - camState.look.z) * a;
  }

  camera.position.copy(camState.pos);
  camera.lookAt(camState.look);
}

export function drawDeck3D(rt, dt) {
  if (!ready || !renderer || failed) return;
  syncDeckRoom(currentDeck());
  const cdt = Math.min(Math.max(dt || 0, 0), 0.05);
  tAcc += cdt;
  resizeDeck3D();
  updateCrew(cdt);
  updateFx(tAcc, cdt);
  updateCamera(cdt);
  renderer.render(scene, camera);
}

export function pauseDeck3D() {
  // No persistent rAF loop; main.js drives drawDeck3D.
}

function projectToScreen(x, y, z) {
  _proj.set(x, y, z).project(camera);
  if (_proj.z < -1 || _proj.z > 1) return null;
  return {
    sx: (_proj.x * 0.5 + 0.5) * vw,
    sy: (-_proj.y * 0.5 + 0.5) * vh,
  };
}

export function deck3dProjectPoint(x, y, z) { return projectToScreen(x, y, z); }

/** Project a 2D deck-world px coordinate (wx = fx*DW, wy = fy*DH) to viewport client px for UI overlays. */
export function deck3dWorldToClient(wx, wy) {
  if (!camera || !canvas) return null;
  const p = deckTo3D(wx / 960, wy / 640);
  const sc = projectToScreen(p.x, 1.0 + floorY(p.x, p.z), p.z);
  if (!sc) return null;
  const r = canvas.getBoundingClientRect();
  return { x: r.left + sc.sx, y: r.top + sc.sy };
}

/**
 * Resolve a tap at canvas-local CSS pixels (sx, sy) into either:
 *  - a direct hit { hit: { kind, id }, fx, fy } for faults / stations / turbolift
 *  - or a floor-plane walk coordinate { hit: null, fx, fy }
 */
function pickBridge3D(sx, sy) {
  const S = bridgeMod.BRIDGE_STATIONS, dk = DECKS.bridge;
  // Smaller radius on phones, where the whole bridge and its adjacent seats are tightly packed.
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  for (const [id, s] of Object.entries(S)) {
    const m = s.marker3;
    const samples = [[m[0], m[1], m[2]]];
    if (id === "lift" || id === "lift2") samples.push([m[0], 0.85, m[2]]);
    if (s.seat) samples.push([s.x, bridge.floor(s.x, s.z), s.z]);
    for (const q of samples) {
      const sc = projectToScreen(q[0], q[1], q[2]);
      if (!sc) continue;
      const d = Math.hypot(sc.sx - sx, sc.sy - sy);
      if (d < bd) {
        bd = d;
        const n = id === "lift" ? dk.lift : dk.nodes[id];
        best = { hit: id === "lift" ? { kind: "lift" } : { kind: "use", id }, fx: n.x, fy: n.y };
      }
    }
  }
  if (best) return best;
  for (const inst of crewInstances.values()) {
    if (!inst.root.visible || inst.fx == null) continue;
    const base = inst.root.position;
    for (const yy of [0.9, 1.45]) {
      const sc = projectToScreen(base.x, base.y + yy, base.z);
      if (sc && Math.hypot(sc.sx - sx, sc.sy - sy) < Math.min(40, tapR)) {
        return { hit: null, fx: inst.fx, fy: inst.fy };
      }
    }
  }
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  // Iterate the ray against the raised floor so taps on the aft ring land under the pointer.
  let h = 0, hit = null;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  for (let i = 0; i < 4; i++) {
    plane.constant = -h;
    hit = _raycaster.ray.intersectPlane(plane, _hitPt);
    if (!hit) return null;
    h = bridge.floor(_hitPt.x, _hitPt.z);
  }
  const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "bridge");
  return { hit: null, fx, fy };
}

function pickSickbay3D(sx, sy) {
  const dk = DECKS.medical, fp = sickbay.fp;
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  const consider = (q, result, radius = tapR) => {
    const sc = projectToScreen(q[0], q[1], q[2]);
    if (!sc) return;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd && d < radius) { bd = d; best = result; }
  };
  const bed = dk.nodes.biobed;
  for (const q of [sickbayMarker("Biobed"), [fp._stands.Biobed.x, 0.3, fp._stands.Biobed.z]])
    consider(q, { hit: { kind: "use", id: "biobed" }, fx: bed.x, fy: bed.y });
  for (const y of [0.85, 1.25, 1.8]) {
    const m = sickbayMarker("Turbolift");
    consider([m[0], y, m[2]], { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y });
  }
  for (const s of Object.values(sickbay.seats)) {
    if (!s.spot) continue;
    consider([s.x, 0.5, s.z], { hit: null, fx: s.spot.x, fy: s.spot.y }, Math.min(tapR, 18));
  }
  // Ambient standing stations: tapping their marker walks to the supplied stand.
  for (const key of ["bedN", "bedS", "surgery", "office", "lab", "labIdle", "hall"]) {
    const sp = MD[key];
    const p = deckTo3D(sp.x, sp.y, "medical");
    const sc = projectToScreen(p.x, 0, p.z);
    if (!sc) continue;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    const radius = Math.min(10, tapR * 0.5);
    if (d < radius && (!best || d < bd)) { bd = d; best = { hit: null, fx: sp.x, fy: sp.y }; }
  }
  if (best) return best;
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "medical");
    if (sickbay.pathing.isClearFrac(fx, fy)) return { hit: null, fx, fy };
    const near = nearestWalkablePoint("medical", fx, fy);
    return { hit: null, fx: near[0], fy: near[1] };
  }
  return null;
}

function pickBerthing3D(sx, sy) {
  const dk = DECKS.berthing, fp = berthing.fp;
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  const consider = (q, result, radius = tapR) => {
    const sc = projectToScreen(q[0], q[1], q[2]);
    if (!sc) return;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd && d < radius) { bd = d; best = result; }
  };
  const bunk = dk.nodes.bunk, bs = fp._stands.Bunk;
  for (const q of [[bs.marker.x, 0.8, bs.marker.z], [bs.x, 0.3, bs.z]])
    consider(q, { hit: { kind: "use", id: "bunk" }, fx: bunk.x, fy: bunk.y });
  const lm = fp._stands.Turbolift.marker;
  for (const y of [0.85, 1.25, 1.8]) consider([lm.x, y, lm.z], { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y });
  for (const s of Object.values(berthing.seats)) {
    if (!s.spot) continue;
    consider([s.x, 0.5, s.z], { hit: null, fx: s.spot.x, fy: s.spot.y }, Math.min(tapR, 18));
  }
  for (const key of ["doorW", "doorM", "doorE", "aft", "lounge"]) {
    const sp = BE[key];
    const p = deckTo3D(sp.x, sp.y, "berthing");
    const sc = projectToScreen(p.x, 0, p.z);
    if (!sc) continue;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < Math.min(10, tapR * 0.5) && (!best || d < bd)) { bd = d; best = { hit: null, fx: sp.x, fy: sp.y }; }
  }
  if (best) return best;
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "berthing");
    if (berthing.pathing.isClearFrac(fx, fy)) return { hit: null, fx, fy };
    const near = nearestWalkablePoint("berthing", fx, fy);
    return { hit: null, fx: near[0], fy: near[1] };
  }
  return null;
}


function pickGym3D(sx, sy) {
  const dk = DECKS.gym, fp = gym.fp;
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  const consider = (q, result, radius = tapR) => {
    const sc = projectToScreen(q[0], q[1], q[2]);
    if (!sc) return;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd && d < radius) { bd = d; best = result; }
  };
  const lm = fp._stands.Turbolift.marker;
  for (const y of [0.85, 1.25, 1.8]) consider([lm.x, y, lm.z], { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y });
  for (const s of Object.values(gym.seats)) {
    if (!s.stand) continue;
    const [fx, fy] = world3DToDeck(s.stand[0], s.stand[1], "gym");
    consider([s.x, 0.5, s.z], { hit: null, fx, fy }, Math.min(tapR, 18));
  }
  // Sparring Mat is the only Lt node.
  {
    const st = fp._stands["Sparring Mat"], n = dk.nodes.mat;
    // Keep the mat tap inside the ring so the Sparring partner spot (1.2 m east) stays a floor tap.
    consider([st.x, 0.2, st.z], { hit: { kind: "use", id: "mat" }, fx: n.x, fy: n.y }, Math.min(tapR, 16));
  }
  if (best) return best;
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "gym");
    if (gym.pathing.isClearFrac(fx, fy)) return { hit: null, fx, fy };
    const near = nearestWalkablePoint("gym", fx, fy);
    return { hit: null, fx: near[0], fy: near[1] };
  }
  return null;
}
function pickLounge3D(sx, sy) {
  const dk = DECKS.lounge, fp = lounge.fp;
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  const consider = (q, result, radius = tapR) => {
    const sc = projectToScreen(q[0], q[1], q[2]);
    if (!sc) return;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd && d < radius) { bd = d; best = result; }
  };
  const lm = fp._stands.Turbolift.marker;
  for (const y of [0.85, 1.25, 1.8]) consider([lm.x, y, lm.z], { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y });
  for (const s of Object.values(lounge.seats)) {
    if (s.node || !s.stand) continue;
    const [fx, fy] = world3DToDeck(s.stand[0], s.stand[1], "lounge");
    consider([s.x, 0.5, s.z], { hit: null, fx, fy }, Math.min(tapR, 18));
  }
  // Table seats and the bar are Lt nodes: tapping the chair or the stand uses the node.
  for (const [id, name] of Object.entries({ mess: "Mess Table", table1: "Table 1", table3: "Table 3", table4: "Table 4", table5: "Table 5", table6: "Table 6", bar: "Bar Counter" })) {
    const n = dk.nodes[id], st = fp._stands[name], seat = lounge.seats[id];
    consider([st.x, 0.2, st.z], { hit: { kind: "use", id }, fx: n.x, fy: n.y });
    if (seat) consider([seat.x, 0.5, seat.z], { hit: { kind: "use", id }, fx: n.x, fy: n.y });
  }
  for (const name of ["Galley pass", "Bar west", "Hydroponics", "Hydroponics east", "Viewport", "Replicator", "Floor"]) {
    const st = fp._stands[name];
    const [fx, fy] = world3DToDeck(st.x, st.z, "lounge");
    const sc = projectToScreen(st.x, 0, st.z);
    if (!sc) continue;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < Math.min(10, tapR * 0.5) && (!best || d < bd)) { bd = d; best = { hit: null, fx, fy }; }
  }
  if (best) return best;
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "lounge");
    if (lounge.pathing.isClearFrac(fx, fy)) return { hit: null, fx, fy };
    const near = nearestWalkablePoint("lounge", fx, fy);
    return { hit: null, fx: near[0], fy: near[1] };
  }
  return null;
}

function pickQuarters3D(sx, sy) {
  const dk = DECKS.quarters, fp = quarters.fp;
  const tapR = clamp(vw / 17, 16, 46);
  let best = null, bd = tapR;
  const consider = (q, result, radius = tapR) => {
    const sc = projectToScreen(q[0], q[1], q[2]);
    if (!sc) return;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd && d < radius) { bd = d; best = result; }
  };
  const st = fp._stands.Turbolift;
  for (const y of [0.85, 1.25, 1.8]) consider([st.x, y, st.z], { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y });
  for (const [id, name] of [["rack", "Your Rack"], ["desk", "Desk"], ["guest", "Guest Chair"]]) {
    const s = fp._stands[name], n = dk.nodes[id];
    consider([s.x, 0.3, s.z], { hit: { kind: "use", id }, fx: n.x, fy: n.y }, Math.min(tapR, 22));
  }
  if (best) return best;
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z, "quarters");
    if (quarters.pathing.isClearFrac(fx, fy)) return { hit: null, fx, fy };
    const near = nearestWalkablePoint("quarters", fx, fy);
    return { hit: null, fx: near[0], fy: near[1] };
  }
  return null;
}

export function pickDeck3D(sx, sy) {
  if (currentDeck() === "quarters") return quarters ? pickQuarters3D(sx, sy) : null;
  if (currentDeck() === "gym") return gym ? pickGym3D(sx, sy) : null;
  if (currentDeck() === "lounge") return lounge ? pickLounge3D(sx, sy) : null;
  if (!camera || !vw || !vh) return null;
  if (currentDeck() === "berthing") return berthing ? pickBerthing3D(sx, sy) : null;
  if (currentDeck() === "medical") return sickbay ? pickSickbay3D(sx, sy) : null;
  if (currentDeck() === "bridge") return bridge ? pickBridge3D(sx, sy) : null;
  const dk = DECKS.engineering;
  const TAP_R = 46;
  let best = null, bd = TAP_R;

  // 1. Active faults on Main Engineering
  for (const [k] of Object.entries(G.ship.faults)) {
    const s = SYSTEMS[k];
    if (!s || s.deck !== "engineering") continue;
    const p3 = FAULT_3D[k] || { ...deckTo3D(s.x, s.y), y: 1.5 };
    for (const yy of [p3.y, 1.0]) {
      const sc = projectToScreen(p3.x, yy, p3.z);
      if (!sc) continue;
      const d = Math.hypot(sc.sx - sx, sc.sy - sy);
      if (d < bd) { bd = d; best = { hit: { kind: "repair", id: k }, fx: s.x, fy: s.y }; }
    }
  }

  // 2. Deck nodes (core, shield, torpbay, locker, pads)
  for (const [id, n] of Object.entries(dk.nodes)) {
    const p3 = STATION_3D[id] || { ...deckTo3D(n.mx, n.my), y: 1.0 };
    const sc = projectToScreen(p3.x, p3.y, p3.z);
    if (!sc) continue;
    const d = Math.hypot(sc.sx - sx, sc.sy - sy);
    if (d < bd) { bd = d; best = { hit: { kind: "use", id }, fx: n.x, fy: n.y }; }
  }

  // 3. Turbolift (east wall)
  {
    const p3 = STATION_3D.lift;
    for (const yy of [1.2, 2.4]) {
      const sc = projectToScreen(p3.x, yy, p3.z);
      if (!sc) continue;
      const d = Math.hypot(sc.sx - sx, sc.sy - sy);
      if (d < bd) { bd = d; best = { hit: { kind: "lift" }, fx: dk.lift.x, fy: dk.lift.y }; }
    }
  }

  if (best) return best;

  // 3b. Rendered crew: tap resolves to their logical 2D feet
  for (const inst of crewInstances.values()) {
    if (!inst.root.visible || inst.fx == null) continue;
    for (const yy of [0.9, 1.45]) {
      const sc = projectToScreen(inst.x, yy, inst.z);
      if (!sc) continue;
      const d = Math.hypot(sc.sx - sx, sc.sy - sy);
      if (d < 40) return { hit: null, fx: inst.fx, fy: inst.fy };
    }
  }

  // 4. Floor plane raycast -> walk coordinate (fx, fy)
  _ndc.set((sx / vw) * 2 - 1, -(sy / vh) * 2 + 1);
  _raycaster.setFromCamera(_ndc, camera);
  if (_raycaster.ray.intersectPlane(_floorPlane, _hitPt)) {
    const [fx, fy] = world3DToDeck(_hitPt.x, _hitPt.z);
    return { hit: null, fx, fy };
  }
  return null;
}
