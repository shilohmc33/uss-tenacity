// Phase 2: Three.js 3D Main Engineering deck + Pass 9 animated crew.
// Strictly lazy-loaded only when ?decks3d=1 is active and player is in Main Engineering.
// Vendored ES modules; no CDN, no import map.
import * as THREE from "../vendor/three/three.module.min.js";
import { GLTFLoader } from "../vendor/three/GLTFLoader.js";
import * as SkeletonUtils from "../vendor/three/SkeletonUtils.js";
import { G } from "../state.js";
import { DECKS, SYSTEMS, NODEMAP } from "../data.js";
import { ambientOnDeck, ltChatPartner, seatedOn } from "../npc-ambient.js";

const ASSET_BASE = "assets/3d/decks/";
const ROOM_URL = ASSET_BASE + "main_engineering.glb";
const CREW_URLS = {
  lt: ASSET_BASE + "crew_lt.glb",
  okafor: ASSET_BASE + "crew_okafor.glb",
  kovac: ASSET_BASE + "crew_kovac.glb",
};
const MAX_DPR = 2;

// 2D normalized deck coords (fx, fy) <-> 3D Main Engineering room meters (x, z)
// Fitted against build_engineering_v6.py station markers & DECKS.engineering nodes.
const MAP_AX = 17.88, MAP_BX = -9.375;
const MAP_AZ = 11.888, MAP_BZ = -5.801;

// Exact 3D marker positions for stations (from build_engineering_v6.py, Blender Y -> -Z)
const STATION_3D = {
  core:    { x: -0.35, y: 1.05, z:  2.02 }, // MSD table / Warp Core console
  shield:  { x: -4.10, y: 1.05, z:  1.05 }, // Port shield console
  torpbay: { x:  5.95, y: 1.05, z: -0.20 }, // East torpedo bay
  locker:  { x:  0.40, y: 1.05, z:  4.55 }, // South parts locker
  pads:    { x: -6.22, y: 1.05, z: -4.24 }, // NW transporter pads
  lift:    { x:  6.20, y: 1.35, z:  4.02 }, // SE turbolift vestibule
};

const FAULT_3D = {
  warpcore:    { x: -0.35, y: 2.35, z:  1.85 },
  shields:     { x: -4.10, y: 2.15, z:  1.05 },
  phasers:     { x:  5.60, y: 2.15, z: -0.20 },
  eps:         { x: -0.80, y: 2.00, z:  4.55 },
  coolant:     { x: -0.35, y: 2.35, z: -0.45 },
  transporter: { x: -6.22, y: 2.15, z: -4.24 },
  loader:      { x:  5.80, y: 2.15, z: -2.90 },
};

let renderer = null, scene = null, camera = null;
let ready = false, failed = false, roomLoaded = false, loadingStarted = false;
let canvas = null, vw = 1, vh = 1, dpr = 1;
let roomGroup = null, crewRoot = null, fxRoot = null;
let coreLight = null, alertLight = null, keyLight = null, hemiLight = null;
const corePulseMats = [];

const crewTemplates = new Map(); // key -> { scene, animations }
const crewFailed = new Set(); // keys whose GLB load failed; only then may a fallback rig be used
const crewInstances = new Map(); // id -> { root, mixer, actions, curAnim, yaw, x, z, lastFx, lastFy, rigKey }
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

export function deckTo3D(fx, fy) {
  let x = MAP_AX * fx + MAP_BX;
  let z = MAP_AZ * fy + MAP_BZ;

  // Soft obstacle push-out so crew never clip into the MSD table or Warp Core base
  // 1. Warp Core base cylinder at (-0.35, -1.05), radius 2.28m
  const dxC = x - (-0.35), dzC = z - (-1.05);
  const dC = Math.hypot(dxC, dzC);
  if (dC < 2.28) {
    const nx = dC > 0.001 ? dxC / dC : 0;
    const nz = dC > 0.001 ? dzC / dC : 1;
    x = -0.35 + nx * 2.28;
    z = -1.05 + nz * 2.28;
  }

  // 2. MSD table box: x in [-1.85, 1.15], z in [1.18, 2.88]
  if (x > -1.85 && x < 1.15 && z > 1.18 && z < 2.88) {
    const dN = Math.abs(z - 1.18);
    const dS = Math.abs(2.88 - z);
    const dW = Math.abs(x - (-1.85));
    const dE = Math.abs(1.15 - x);
    const m = Math.min(dN, dS, dW, dE);
    if (m === dS) z = 2.94;
    else if (m === dN) z = 1.12;
    else if (m === dW) x = -1.90;
    else x = 1.20;
  }

  // Keep inside Main Engineering interior walls
  x = clamp(x, -7.85, 7.85);
  z = clamp(z, -5.85, 5.75);
  return { x, z };
}

export function world3DToDeck(x, z) {
  return [
    clamp((x - MAP_BX) / MAP_AX, 0.02, 0.98),
    clamp((z - MAP_BZ) / MAP_AZ, 0.02, 0.98),
  ];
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
export function deck3dFailed() { return failed; }
export function deck3dStatus() {
  return {
    ready: deck3dReady(),
    failed,
    roomLoaded,
    crewTemplates: [...crewTemplates.keys()],
    crewActive: [...crewInstances.keys()].map(id => {
      const c = crewInstances.get(id);
      return { id, rig: c.rigKey, source: c.sourceKey, model: identifyCrewModel(c.root), anim: c.curAnim, x: +c.x.toFixed(2), z: +c.z.toFixed(2) };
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
  scene.background = new THREE.Color(0x161d2b);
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

  // Subtle Turbolift label in SE vestibule
  liftBadge = makeLabelSprite("TURBOLIFT");
  liftBadge.position.set(6.20, 2.65, 3.85);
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
  return true;
}

function loadAssets() {
  if (loadingStarted) return;
  loadingStarted = true;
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
  camera.fov = vh > vw ? 43 : 35;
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
  mesh.position.set(p.x, 0.06, p.z);
  fxRoot.add(mesh);
  tapRipples.push({ mesh, t: 0 });
}

// Artist preview stand for Okafor at the west curved console: Blender (-3.26, -1.10).
// Pass 13 palms-down Work hands sit over the console pads ~0.14 m closer to the curved edge.
// 2D port-console (0.2042, 0.4297) maps into the west corridor, so a stationary crew member
// at that spot is placed on this approved stand instead. Blender Y -> three.js -Z.
const PORT_CONSOLE_2D = { x: 0.2042, y: 0.4297 };
const CURVED_STAND = { x: -3.3964, z: 1.1313, yaw: -78 * Math.PI / 180 };

function atPortConsole(n) {
  if (!n || n.x == null) return false;
  if (n.spot && n.spot.id === "port-console") return true;
  return Math.hypot(n.x - PORT_CONSOLE_2D.x, n.y - PORT_CONSOLE_2D.y) < 0.035;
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
  if (dir === "up") return Math.PI;      // -Z (north)
  if (dir === "down") return 0;          // +Z (south)
  if (dir === "right") return Math.PI / 2;  // +X (east)
  if (dir === "left") return -Math.PI / 2;  // -X (west)
  return 0;
}

function updateCrew(dt) {
  const L = G.lt;
  const activeIds = new Set();
  const chatPartner = ltChatPartner();

  // 1. Player Lt
  if (!L.lift) {
    activeIds.add("lt");
    const lt = ensureCrewInstance("lt", "lt");
    if (lt) {
      const p = deckTo3D(L.x, L.y);
      const vx = lt.inited && dt > 0.0001 ? (p.x - lt.x) / dt : 0;
      const vz = lt.inited && dt > 0.0001 ? (p.z - lt.z) / dt : 0;
      const spd = Math.hypot(vx, vz);
      lt.x = p.x; lt.z = p.z;
      lt.root.position.set(p.x, 0, p.z);

      let targetYaw = lt.yaw;
      const moving = L.mode === "walk" || spd > 0.12;
      const nd = L.mode === "use" && L.node ? NODEMAP[L.node] : null;
      const seated = !!(nd && nd.seat);

      if (moving && spd > 0.08) {
        targetYaw = Math.atan2(vx, vz);
      } else if (chatPartner && chatPartner.x != null) {
        const cp = deckTo3D(chatPartner.x, chatPartner.y);
        targetYaw = Math.atan2(cp.x - p.x, cp.z - p.z);
      } else if (seated) {
        targetYaw = 0; // south-facing chairs preserved
      } else if (L.mode === "repair" && L.repairSys && SYSTEMS[L.repairSys]) {
        const s = SYSTEMS[L.repairSys];
        const mp = deckTo3D(s.mx, s.my);
        targetYaw = Math.atan2(mp.x - p.x, mp.z - p.z);
      } else if (L.mode === "use" && nd) {
        const mp = deckTo3D(nd.mx, nd.my);
        if (Math.hypot(mp.x - p.x, mp.z - p.z) > 0.15) targetYaw = Math.atan2(mp.x - p.x, mp.z - p.z);
        else targetYaw = faceDirToYaw(L.dir || L.face);
      } else {
        targetYaw = faceDirToYaw(L.dir || L.face);
      }

      if (!lt.inited) { lt.yaw = targetYaw; lt.inited = true; }
      else lt.yaw = lerpAngle(lt.yaw, targetYaw, 1 - Math.exp(-10 * dt));
      lt.root.rotation.y = lt.yaw;

      if (moving) setCrewAnim(lt, "Walk", clamp(spd * 0.75, 0.85, 1.45));
      else if (seated) setCrewAnim(lt, "Sit", 1);
      else if (L.mode === "repair" || (L.mode === "use" && !chatPartner)) setCrewAnim(lt, "Work", 1);
      else setCrewAnim(lt, "Idle", 1);

      lt.mixer.update(dt);
    }
  }

  // 2. Ambient crew on Main Engineering (Okafor, Kovac, and any visitors)
  if (!L.lift) {
    const npcs = ambientOnDeck("engineering");
    for (const n of npcs) {
      const id = n.occId || n.slot || n.who;
      activeIds.add(id);
      const inst = ensureCrewInstance(id, rigKeyFor(id, n));
      if (!inst) continue;

      const mapped = deckTo3D(n.x, n.y);
      const movingNow = n.mode === "walk";
      const wantStand = !movingNow && atPortConsole(n);
      // Snap: interpolating from the west-corridor mapping crosses the curved console.
      inst.standK = wantStand ? 1 : 0;
      const p = {
        x: mapped.x + (CURVED_STAND.x - mapped.x) * inst.standK,
        z: mapped.z + (CURVED_STAND.z - mapped.z) * inst.standK,
      };
      inst.fx = n.x; inst.fy = n.y;
      const vx = inst.inited && dt > 0.0001 ? (p.x - inst.x) / dt : 0;
      const vz = inst.inited && dt > 0.0001 ? (p.z - inst.z) / dt : 0;
      const spd = Math.hypot(vx, vz);
      inst.x = p.x; inst.z = p.z;
      inst.root.position.set(p.x, 0, p.z);

      const sn = seatedOn(n);
      const moving = n.mode === "walk" || spd > 0.12;
      const talkingToLt = (n.mode === "chat" && n.chatWith === L) || n.action === "talk";

      let targetYaw = inst.yaw;
      if (moving && spd > 0.08) {
        targetYaw = Math.atan2(vx, vz);
      } else if (talkingToLt) {
        const lp = deckTo3D(L.x, L.y);
        targetYaw = Math.atan2(lp.x - p.x, lp.z - p.z);
      } else if (sn) {
        targetYaw = 0; // south-facing chair
      } else if (inst.standK > 0.5) {
        targetYaw = CURVED_STAND.yaw; // face the west curved console
      } else {
        targetYaw = faceDirToYaw(n.dir || n.face);
      }

      if (!inst.inited) { inst.yaw = targetYaw; inst.inited = true; }
      else inst.yaw = lerpAngle(inst.yaw, targetYaw, 1 - Math.exp(-10 * dt));
      inst.root.rotation.y = inst.yaw;

      if (moving) setCrewAnim(inst, "Walk", clamp(spd * 0.75, 0.85, 1.45));
      else if (sn) setCrewAnim(inst, "Sit", 1);
      else if (n.action === "computer" || n.action === "weld" || n.action === "kneel") setCrewAnim(inst, "Work", 1);
      else setCrewAnim(inst, "Idle", 1);

      inst.mixer.update(dt);
    }
  }

  // Hide or clean up crew who left Engineering
  for (const [id, inst] of crewInstances) {
    inst.root.visible = activeIds.has(id);
  }
}

function updateFx(t, dt) {
  // Warp core glow pulse
  const pulse = 0.85 + 0.25 * Math.sin(t * 2.2);
  if (coreLight) coreLight.intensity = 2.6 + 0.9 * Math.sin(t * 2.2);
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

  // Repair progress ring under Lt while repairing
  if (repairRing) {
    if (G.lt.mode === "repair" && G.lt.repairSys && !G.lt.lift) {
      const p = deckTo3D(G.lt.x, G.lt.y);
      repairRing.visible = true;
      repairRing.position.set(p.x, 0.06, p.z);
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

function updateCamera(dt) {
  const portrait = vh > vw;
  const lp = deckTo3D(G.lt.x, G.lt.y);

  // Frame the entire Main Engineering room cleanly on landscape; gently bias toward Lt on portrait
  const follow = portrait ? 0.38 : 0.14;
  const tx = clamp(lp.x * follow + camState.panX, -4.5, 4.5);
  const tz = clamp(lp.z * follow + 0.35 + camState.panZ, -3.5, 3.8);

  const zScale = 1 / camState.zoom;
  const baseH = portrait ? 13.8 : 11.4;
  const baseD = portrait ? 15.8 : 13.6;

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

/** Project a 2D deck-world px coordinate (wx = fx*DW, wy = fy*DH) to viewport client px for UI overlays. */
export function deck3dWorldToClient(wx, wy) {
  if (!camera || !canvas) return null;
  const p = deckTo3D(wx / 960, wy / 640);
  const sc = projectToScreen(p.x, 1.0, p.z);
  if (!sc) return null;
  const r = canvas.getBoundingClientRect();
  return { x: r.left + sc.sx, y: r.top + sc.sy };
}

/**
 * Resolve a tap at canvas-local CSS pixels (sx, sy) into either:
 *  - a direct hit { hit: { kind, id }, fx, fy } for faults / stations / turbolift / crew
 *  - or a floor-plane walk coordinate { hit: null, fx, fy }
 */
export function pickDeck3D(sx, sy) {
  if (!camera || !vw || !vh) return null;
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

  // 3. Turbolift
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

  // 3b. Rendered crew: a tap on a figure resolves to that crew member's logical 2D feet,
  // so a relocated curved-console stand still walks the Lt to the same place as the 2D deck.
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
