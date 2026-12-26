// Phase 1: Three.js 3D space window. Lazy-loaded only when 3D space is enabled.
// Vendored ES modules; no CDN, no import map.
import * as THREE from "../vendor/three/three.module.min.js";
import { GLTFLoader } from "../vendor/three/GLTFLoader.js";
import { G } from "../state.js";
import { IMG } from "../assets.js";
import { SFX } from "../battle.js";
import { voyageView } from "../voyage.js";
import { SHIPS, FORMATION, foe, shipOf } from "../ships.js";
import { startShipDeath, shipFxHidden, tickShipFx, fxShake } from "./shipfx.js";

const GLB_URL = {
  tenacity: "assets/3d/tenacity.glb",
  galor: "assets/3d/galor.glb",
  jh_fighter: "assets/3d/jh_fighter.glb",
  jh_battlecruiser: "assets/3d/jh_battlecruiser.glb",
  klingon_bop: "assets/3d/klingon_bop.glb",
  fed_saber: "assets/3d/fed_saber.glb",
  freighter: "assets/3d/freighter.glb",
};
const MAX_DPR = 2;
const SHIELD_COL = {
  starfleet: new THREE.Color(0x66d8ff),
  klingon: new THREE.Color(0xff7a40),
  dominion: new THREE.Color(0xc48cff),
  cardassian: new THREE.Color(0xffc060),
  civilian: new THREE.Color(0xffe08a),
  generic: new THREE.Color(0x9ad0ff),
};

let renderer = null, scene = null, camera = null, ready = false, failed = false;
let canvas = null, dpr = 1, vw = 1, vh = 1;
let bgPlane = null, bgPrev = null, bgCurKey = null, bgFade = 1;
let stars = null, starBig = null, starLines = null, starPos = null, starBase = null;
let shipRoot = null, fxRoot = null;
let lightKey = null, lightRim = null;
const shipCache = new Map();
const templates = new Map(); // cls -> Group
const tmplLoad = new Map();
let tAcc = 0;
let fxTex = null; // { glow, ring, core, spark }
let sparkState = null;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _ctr = new THREE.Vector3();

const COL = {
  starfleet: 0xb8c2ce, klingon: 0x6e7a50, dominion: 0x7a6898,
  cardassian: 0xc4a45a, civilian: 0xb8a888, generic: 0x8a9098,
};
const GLOW = {
  starfleet: 0x55bbff, klingon: 0x88ff55, dominion: 0xc090ff,
  cardassian: 0xffc050, civilian: 0xffd080, generic: 0x88aacc,
};

export function space3dReady() { return !!(ready && renderer && !failed); }
export function space3dFailed() { return failed; }
export function space3dHasGlb() { return templates.has("tenacity"); }

export function initSpace3D(cv) {
  if (failed) return false;
  if (ready && renderer) return true;
  canvas = cv;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: true });
  } catch (e) { failed = true; return false; }
  const gl = renderer.getContext();
  if (!gl) { failed = true; renderer = null; return false; }
  renderer.setClearColor(0x02030a, 1);
  renderer.shadowMap.enabled = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  canvas.addEventListener("webglcontextlost", ev => { ev.preventDefault(); failed = true; ready = false; });
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.15, 400);

  // 3-point: warm key, cool rim, hemi fill — no shadow maps.
  const hemi = new THREE.HemisphereLight(0x6e96ff, 0x1c120c, 0.42);
  scene.add(hemi);
  lightKey = new THREE.DirectionalLight(0xfff1dc, 1.55);
  lightKey.position.set(-7, 11, 8);
  lightKey.castShadow = false;
  scene.add(lightKey);
  lightRim = new THREE.DirectionalLight(0x79b7ff, 0.95);
  lightRim.position.set(9, 2.5, -11);
  lightRim.castShadow = false;
  scene.add(lightRim);

  const env = makeEnvMap(renderer);
  if (env) { scene.environment = env; scene.environmentIntensity = 0.85; }

  const bgGeo = new THREE.PlaneGeometry(80, 50);
  bgPlane = new THREE.Mesh(bgGeo, new THREE.MeshBasicMaterial({ color: 0x02030a, depthWrite: false, transparent: true, opacity: 1, toneMapped: false }));
  bgPlane.position.z = -40;
  bgPrev = new THREE.Mesh(bgGeo.clone(), new THREE.MeshBasicMaterial({ color: 0x02030a, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  bgPrev.position.z = -39.5;
  const bgGroup = new THREE.Group();
  bgGroup.add(bgPlane); bgGroup.add(bgPrev);
  bgGroup.name = "bg";
  camera.add(bgGroup);
  scene.add(camera);

  buildStars();
  fxTex = makeFxTextures();
  shipRoot = new THREE.Group(); scene.add(shipRoot);
  fxRoot = new THREE.Group(); scene.add(fxRoot);
  initSparks();
  loadVfxTextures();
  for (const cls of Object.keys(GLB_URL)) loadClassGlb(cls);
  ready = true;
  resizeSpace3D();
  return true;
}

function makeEnvMap(r) {
  try {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 128;
    const x = c.getContext("2d");
    const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "#1a2a6a");
    g.addColorStop(0.35, "#3a1a4a");
    g.addColorStop(0.55, "#0c1838");
    g.addColorStop(0.78, "#1c0e18");
    g.addColorStop(1, "#07060c");
    x.fillStyle = g; x.fillRect(0, 0, 256, 128);
    // warm key blob + cool rim blob so hulls pick up specular color
    const a = x.createRadialGradient(70, 30, 4, 70, 30, 70);
    a.addColorStop(0, "rgba(255,230,190,0.85)"); a.addColorStop(1, "rgba(255,230,190,0)");
    x.fillStyle = a; x.fillRect(0, 0, 256, 128);
    const b = x.createRadialGradient(200, 90, 4, 200, 90, 80);
    b.addColorStop(0, "rgba(90,170,255,0.55)"); b.addColorStop(1, "rgba(90,170,255,0)");
    x.fillStyle = b; x.fillRect(0, 0, 256, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(r);
    const env = pmrem.fromEquirectangular(tex).texture;
    tex.dispose(); pmrem.dispose();
    return env;
  } catch (e) { return null; }
}

function radialTex(size, stops) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [p, col] of stops) g.addColorStop(p, col);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

function makeFxTextures() {
  return {
    glow: radialTex(64, [[0, "rgba(255,255,255,1)"], [0.25, "rgba(255,230,180,0.85)"], [0.6, "rgba(255,140,40,0.25)"], [1, "rgba(0,0,0,0)"]]),
    core: radialTex(64, [[0, "rgba(255,255,255,1)"], [0.2, "rgba(255,255,240,0.9)"], [0.55, "rgba(180,220,255,0.25)"], [1, "rgba(0,0,0,0)"]]),
    ring: radialTex(64, [[0, "rgba(0,0,0,0)"], [0.42, "rgba(0,0,0,0)"], [0.62, "rgba(255,220,160,0.95)"], [0.8, "rgba(255,120,40,0.4)"], [1, "rgba(0,0,0,0)"]]),
    spark: radialTex(32, [[0, "rgba(255,255,255,1)"], [0.35, "rgba(255,220,140,0.8)"], [1, "rgba(0,0,0,0)"]]),
  };
}

// CC0 Kenney Particle Pack sprites (assets/3d/vfx/). Requested only from initSpace3D, i.e. only while 3D space is active,
// so ?space3d=0 never touches assets/3d/vfx/. Procedural canvas textures stay as the fallback until (or if) a PNG loads.
const VFX_NAMES = ["ring", "pulse", "glow", "flare", "muzzle", "spark", "star", "core", "smoke", "scorch"];
const vfxState = { requested: 0, loaded: 0, failed: 0, names: [] };
function loadVfxTextures() {
  if (vfxState.requested) return;
  const loader = new THREE.TextureLoader();
  for (const n of VFX_NAMES) {
    vfxState.requested++;
    loader.load(`assets/3d/vfx/vfx-${n}.png`, tex => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      fxTex[n] = tex;
      if (n === "spark" && sparkState) { sparkState.pts.material.map = tex; sparkState.pts.material.needsUpdate = true; }
      vfxState.loaded++; vfxState.names.push(n);
    }, undefined, () => { vfxState.failed++; });
  }
}
export function space3dVfxStatus() { return { ...vfxState, names: vfxState.names.slice() }; }

function spriteMat(map, color, opacity) {
  const m = new THREE.SpriteMaterial({
    map, color, opacity, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  });
  return m;
}

function addSprite(map, color, opacity, pos, scale) {
  const s = new THREE.Sprite(spriteMat(map, color, opacity));
  s.position.copy(pos);
  s.scale.setScalar(scale);
  fxRoot.add(s);
  return s;
}
// Non-uniform sprite (beam glow streaks, smoke puffs) with optional roll.
function addSpriteXY(map, color, opacity, pos, sx, sy, rot = 0, additive = true) {
  const m = spriteMat(map, color, opacity);
  if (!additive) m.blending = THREE.NormalBlending;
  m.rotation = rot;
  const s = new THREE.Sprite(m);
  s.position.copy(pos);
  s.scale.set(sx, sy, 1);
  fxRoot.add(s);
  return s;
}
// Screen-space angle of a world segment, for rolling streak sprites onto a beam.
function screenAngle(a, b) {
  _v.copy(a).project(camera); _v2.copy(b).project(camera);
  return Math.atan2((_v2.y - _v.y) * vh, (_v2.x - _v.x) * vw);
}

function punchMaterial(m) {
  if (!m || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) return;
  const emit = m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.04;
  if (emit) {
    m.metalness = Math.min(m.metalness, 0.12);
    m.roughness = Math.min(m.roughness, 0.35);
    const ei = m.emissiveIntensity || 1;
    // Keep Bussard/impulse color (don't blow out to white under ACES).
    m.emissiveIntensity = ei > 5 ? 3.4 : Math.min(3.8, Math.max(ei, 1.4));
    m.toneMapped = true;
  } else {
    m.metalness = Math.min(1, Math.max(0.55, (m.metalness || 0.3) * 0.4 + 0.58));
    m.roughness = Math.min(0.48, Math.max(0.18, (m.roughness || 0.4) * 0.7));
    m.envMapIntensity = 1.2;
  }
}

function fitShipGlb(sceneRoot, targetLen) {
  // Blender Z-up +Y bow, export_yup → glTF Y-up, bow −Z. Rotate so bow is +X.
  const wrap = new THREE.Group();
  wrap.add(sceneRoot);
  sceneRoot.rotation.y = -Math.PI / 2;
  wrap.updateMatrixWorld(true);
  _box.setFromObject(wrap);
  _box.getCenter(_ctr);
  sceneRoot.position.sub(_ctr);
  wrap.updateMatrixWorld(true);
  _box.setFromObject(wrap);
  _box.getSize(_size);
  const s = targetLen / Math.max(_size.x, 0.01);
  wrap.scale.setScalar(s);
  wrap.updateMatrixWorld(true);
  wrap.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = false; o.receiveShadow = false;
    if (Array.isArray(o.material)) o.material.forEach(punchMaterial);
    else punchMaterial(o.material);
  });
  return wrap;
}

function loadClassGlb(cls) {
  const url = GLB_URL[cls];
  if (!url || tmplLoad.has(cls)) return tmplLoad.get(cls);
  const p = new Promise(resolve => {
    const loader = new GLTFLoader();
    loader.load(url, gltf => {
      const g = gltf.scene || gltf.scenes[0];
      // 3D-only display scale overrides (2D sprite sizes in SHIPS stay untouched).
      const size3d = cls === "galor" ? 0.9 : ((SHIPS[cls] && SHIPS[cls].size) || 0.7);
      const len = cls === "tenacity" ? 2.85 : 2.85 * Math.max(0.55, size3d);
      templates.set(cls, fitShipGlb(g, len));
      resolve(templates.get(cls));
    }, undefined, () => resolve(null));
  });
  tmplLoad.set(cls, p);
  return p;
}

function buildStars() {
  const N = 700;
  starBase = new Float32Array(N * 3);
  starPos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    starBase[i * 3] = (Math.random() - 0.5) * 90;
    starBase[i * 3 + 1] = (Math.random() - 0.5) * 55;
    starBase[i * 3 + 2] = (Math.random() - 0.5) * 90;
  }
  starPos.set(starBase);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  stars = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xeef4ff, size: 0.09, sizeAttenuation: true, transparent: true, opacity: 1,
    depthWrite: false, toneMapped: false,
  }));
  scene.add(stars);
  // a few brighter “hot” stars
  const M = 80, big = new Float32Array(M * 3);
  for (let i = 0; i < M; i++) {
    const j = (i * 9) % N;
    big[i * 3] = starBase[j * 3]; big[i * 3 + 1] = starBase[j * 3 + 1]; big[i * 3 + 2] = starBase[j * 3 + 2];
  }
  const g2 = new THREE.BufferGeometry();
  g2.setAttribute("position", new THREE.BufferAttribute(big, 3));
  starBig = new THREE.Points(g2, new THREE.PointsMaterial({
    color: 0xfff6e8, size: 0.2, sizeAttenuation: true, transparent: true, opacity: 0.95,
    depthWrite: false, toneMapped: false,
  }));
  scene.add(starBig);
  const linePos = new Float32Array(N * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  starLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({
    color: 0xc8e4ff, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false,
  }));
  starLines.visible = false;
  scene.add(starLines);
}

function setBgTexture(mat, key) {
  const img = key && IMG[key];
  if (img && img.width) {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
  } else {
    mat.map = null; mat.color.set(0x02030a); mat.needsUpdate = true;
  }
}

function updateBg(dt) {
  const vv = voyageView();
  if (vv.bg !== bgCurKey) {
    if (bgCurKey) { setBgTexture(bgPrev.material, bgCurKey); bgPrev.material.opacity = 1; }
    bgCurKey = vv.bg;
    setBgTexture(bgPlane.material, bgCurKey);
    bgFade = bgCurKey && bgPrev.material.opacity ? 0 : 1;
  }
  bgFade = Math.min(1, bgFade + dt / 1.0);
  bgPrev.material.opacity = 1 - bgFade;
  bgPrev.visible = bgPrev.material.opacity > 0.02;
  // Combat: keep nebula tones, but dim a close-up station plate so 3D ships read.
  const combat = !!(G.sp && G.sp.battle);
  const dim = combat ? 0.22 : 1;
  const tint = combat ? 0x9aa8c0 : 0xffffff;
  for (const m of [bgPlane, bgPrev]) {
    if (!m || !m.material) continue;
    const mat = m.material;
    mat.transparent = true;
    mat.depthWrite = false;
    if (mat.map) mat.color.setHex(tint);
    if (m === bgPlane) mat.opacity = dim;
    else if (m.visible) mat.opacity = (1 - bgFade) * dim;
    mat.needsUpdate = true;
  }
}

function updateStars(dt, warp) {
  const N = starBase.length / 3;
  const pos = stars.geometry.attributes.position.array;
  const lp = starLines.geometry.attributes.position.array;
  for (let i = 0; i < N; i++) {
    let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    if (warp) {
      x -= dt * (8 + (starBase[i * 3 + 2] * 0.02 + 4));
      if (x < -40) x += 80;
      lp[i * 6] = x + 1.8; lp[i * 6 + 1] = y; lp[i * 6 + 2] = z;
      lp[i * 6 + 3] = x - 2.6; lp[i * 6 + 4] = y; lp[i * 6 + 5] = z;
    } else {
      x += (starBase[i * 3] - x) * Math.min(1, dt * 0.15);
      y += (starBase[i * 3 + 1] - y) * Math.min(1, dt * 0.15);
      z += (starBase[i * 3 + 2] - z) * Math.min(1, dt * 0.15);
    }
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
  }
  stars.geometry.attributes.position.needsUpdate = true;
  starLines.geometry.attributes.position.needsUpdate = true;
  starLines.visible = !!warp;
  stars.visible = true;
  if (starBig) starBig.visible = !warp;
}

// ---- procedural low-poly hulls (bow +X, up +Y) — fallback only ----
function matHull(col, metal = 0.62, rough = 0.28) {
  return new THREE.MeshStandardMaterial({ color: col, metalness: metal, roughness: rough, envMapIntensity: 1.15 });
}
function matEmit(col, intensity = 2.8) {
  const m = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: intensity, roughness: 0.25, metalness: 0.05 });
  m.toneMapped = false;
  return m;
}
function addBox(g, mat, sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m;
}
function addCyl(g, mat, rTop, rBot, h, x, y, z, rx = 0, ry = 0, rz = 0, segs = 8) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, segs), mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m;
}

function proceduralShip(cls) {
  const g = new THREE.Group();
  const fac = (SHIPS[cls] && SHIPS[cls].faction) || "generic";
  const hull = matHull(COL[fac] || COL.generic);
  const dark = matHull(0x333840, 0.55, 0.32);
  const glow = matEmit(GLOW[fac] || GLOW.generic);
  if (cls === "galor") {
    addBox(g, hull, 2.4, 0.22, 0.85, 0.1, 0, 0);
    addBox(g, hull, 1.2, 0.28, 1.7, 0.15, 0.04, 0);
    addBox(g, dark, 0.9, 0.22, 0.55, 1.15, 0.08, 0);
    addCyl(g, glow, 0.09, 0.07, 0.22, 1.55, 0.02, 0, 0, 0, Math.PI / 2, 8);
    addBox(g, hull, 0.7, 0.1, 2.8, -0.15, 0.02, 0);
    addBox(g, dark, 0.35, 0.16, 0.7, -1.0, 0.08, 0);
  } else if (cls === "jh_fighter") {
    addBox(g, hull, 1.5, 0.22, 0.55, 0, 0, 0);
    addBox(g, dark, 0.5, 0.16, 0.22, 0.7, 0.04, 0);
    addBox(g, hull, 0.7, 0.08, 1.5, -0.15, 0.02, 0);
    addCyl(g, glow, 0.06, 0.06, 0.25, -0.7, 0, 0.2, 0, 0, Math.PI / 2);
    addCyl(g, glow, 0.06, 0.06, 0.25, -0.7, 0, -0.2, 0, 0, Math.PI / 2);
  } else if (cls === "jh_battlecruiser") {
    addBox(g, hull, 2.8, 0.4, 0.9, 0, 0, 0);
    addBox(g, hull, 1.2, 0.35, 1.6, 0.3, 0.05, 0);
    addBox(g, dark, 0.8, 0.25, 0.45, 1.3, 0.1, 0);
    addBox(g, hull, 1.0, 0.12, 2.2, -0.3, 0.08, 0);
    addCyl(g, glow, 0.1, 0.1, 0.5, -1.3, 0, 0.55, 0, 0, Math.PI / 2);
    addCyl(g, glow, 0.1, 0.1, 0.5, -1.3, 0, -0.55, 0, 0, Math.PI / 2);
  } else if (cls === "klingon_bop") {
    addBox(g, hull, 1.2, 0.25, 0.45, 0.1, 0.05, 0);
    addBox(g, dark, 0.5, 0.2, 0.25, 0.7, 0.12, 0);
    const wing = (s) => { addBox(g, hull, 0.8, 0.08, 1.5, -0.1, -0.15, s * 0.7, 0.45 * s, 0, 0); };
    wing(1); wing(-1);
    addCyl(g, glow, 0.07, 0.07, 0.2, -0.5, 0, 0, 0, 0, Math.PI / 2);
  } else if (cls === "fed_saber") {
    addBox(g, hull, 1.8, 0.16, 0.9, 0, 0.02, 0);
    addBox(g, hull, 0.5, 0.2, 0.28, 0.6, 0.08, 0);
    addCyl(g, matHull(0x8a96a4), 0.08, 0.08, 1.1, -0.2, -0.18, 0.32, 0, 0, Math.PI / 2, 8);
    addCyl(g, matHull(0x8a96a4), 0.08, 0.08, 1.1, -0.2, -0.18, -0.32, 0, 0, Math.PI / 2, 8);
    addCyl(g, glow, 0.07, 0.07, 0.12, 0.35, -0.18, 0.32, 0, 0, Math.PI / 2);
    addCyl(g, glow, 0.07, 0.07, 0.12, 0.35, -0.18, -0.32, 0, 0, Math.PI / 2);
  } else if (cls === "freighter") {
    addBox(g, hull, 2.2, 0.5, 0.7, 0, 0, 0);
    addBox(g, dark, 0.6, 0.4, 0.55, 1.1, 0.05, 0);
    addBox(g, hull, 0.5, 0.35, 0.9, -0.9, 0, 0);
    addCyl(g, glow, 0.1, 0.1, 0.2, -1.2, 0, 0.25, 0, 0, Math.PI / 2);
    addCyl(g, glow, 0.1, 0.1, 0.2, -1.2, 0, -0.25, 0, 0, Math.PI / 2);
  } else {
    addBox(g, hull, 1.8, 0.35, 0.8, 0, 0, 0);
    addBox(g, dark, 0.6, 0.28, 0.5, 0.8, 0.04, 0);
    addCyl(g, glow, 0.08, 0.08, 0.25, -0.85, 0, 0, 0, 0, Math.PI / 2);
  }
  const box = new THREE.Box3().setFromObject(g);
  const size = new THREE.Vector3(); box.getSize(size);
  g.scale.setScalar(2.4 / Math.max(size.x, 0.01));
  return g;
}

function makeMirandaFallback() {
  const g = new THREE.Group();
  const hull = matHull(COL.starfleet);
  const dark = matHull(0x3a4048);
  const nac = matHull(0x8a96a4, 0.6, 0.25);
  const glow = matEmit(GLOW.starfleet, 3.0);
  const buss = matEmit(0xff5520, 3.2);
  addCyl(g, hull, 1.05, 1.05, 0.16, 0, 0, 0, 0, 0, 0, 22);
  addCyl(g, dark, 0.28, 0.32, 0.14, 0.05, 0.14, 0, 0, 0, 0, 12);
  addBox(g, hull, 0.55, 0.14, 0.35, -0.55, -0.1, 0);
  addBox(g, hull, 0.18, 0.16, 1.7, -0.15, 0.22, 0);
  addBox(g, dark, 0.32, 0.2, 0.38, -0.12, 0.34, 0);
  addCyl(g, matEmit(0xff5533, 2.0), 0.04, 0.04, 0.08, 0.08, 0.34, 0, 0, 0, Math.PI / 2, 6);
  addBox(g, dark, 0.12, 0.08, 1.15, -0.25, -0.18, 0);
  addCyl(g, nac, 0.11, 0.11, 1.45, -0.15, -0.34, 0.58, 0, 0, Math.PI / 2, 10);
  addCyl(g, nac, 0.11, 0.11, 1.45, -0.15, -0.34, -0.58, 0, 0, Math.PI / 2, 10);
  addCyl(g, buss, 0.1, 0.09, 0.22, 0.55, -0.34, 0.58, 0, 0, Math.PI / 2);
  addCyl(g, buss, 0.1, 0.09, 0.22, 0.55, -0.34, -0.58, 0, 0, Math.PI / 2);
  addCyl(g, glow, 0.08, 0.08, 0.12, -0.85, -0.34, 0.58, 0, 0, Math.PI / 2);
  addCyl(g, glow, 0.08, 0.08, 0.12, -0.85, -0.34, -0.58, 0, 0, Math.PI / 2);
  g.scale.setScalar(1.35);
  return g;
}

function shipObject(cls) {
  if (templates.has(cls)) return templates.get(cls).clone(true);
  if (cls === "tenacity") return makeMirandaFallback();
  return proceduralShip(cls);
}

// ---- Combat maneuvering: ships circle / weave around the battle centre instead of hovering in place. ----
const NIMBLE = new Set(["jh_fighter", "klingon_bop", "fed_saber"]);
const maneuver = new Map();   // combatant id -> { px, py, pz, yaw, pitch, roll, init }
let maneuverKey = null;
const camSmooth = { ready: false, orient: "", battle: false, pos: new THREE.Vector3(), look: new THREE.Vector3() };
let maneuverT = 0;

function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function angLerp(a, b, k) { return a + angDiff(b, a) * k; }

const _qYaw = new THREE.Quaternion(), _qPitch = new THREE.Quaternion(), _qRoll = new THREE.Quaternion();
const _axY = new THREE.Vector3(0, 1, 0), _axZ = new THREE.Vector3(0, 0, 1), _axX = new THREE.Vector3(1, 0, 0);
// Bow is +X. Yaw turns the bow in the XZ plane, pitch lifts it, roll banks around the bow axis.
function orientShip(group, yaw, pitch, roll) {
  _qYaw.setFromAxisAngle(_axY, yaw);
  _qPitch.setFromAxisAngle(_axZ, pitch);
  _qRoll.setFromAxisAngle(_axX, roll);
  group.quaternion.copy(_qYaw).multiply(_qPitch).multiply(_qRoll);
}

function shipRadius(rec) {
  _box.setFromObject(rec.group);
  _box.getSize(_size);
  // hull half-extent plus the shield bubble margin
  return 0.5 * Math.max(_size.x, _size.z, 0.6) * 1.05 + 0.28;
}

function applyManeuvers(dt, portrait, B) {
  const key = B ? String(B.startedAt) : null;
  if (key !== maneuverKey) { maneuver.clear(); maneuverKey = key; maneuverT = 0; }
  if (!B) { maneuver.clear(); return; }
  const step = Math.min(0.05, Math.max(0, dt || 0));
  maneuverT += step;
  const recs = [...shipCache.values()].filter(r => r.group && r.anchor);
  if (!recs.length) return;
  const ten = recs.find(r => r.self) || recs.find(r => r.side === "ally");
  const foes = recs.filter(r => r.side === "enemy");
  const lead = foes[0] || null;
  const cx = ten && lead ? (ten.anchor.x + lead.anchor.x) * 0.5 : 0;
  const cy = ten && lead ? (ten.anchor.y + lead.anchor.y) * 0.5 : 0;
  const multi = recs.length > 2;
  // Multi-ship formations are tighter (portrait especially): weave around the anchor instead of a full orbit.
  const sweep = multi ? (portrait ? 0.0 : 0.26) : (portrait ? 0.42 : 0.52);   // slower, wider arcs
  const enter = Math.min(1, Math.max(0, B.enterT == null ? 1 : B.enterT));
  const blend = enter * enter * (3 - 2 * enter);

  for (const rec of recs) {
    const a = rec.anchor;
    const nimble = NIMBLE.has(rec.cls);
    const dead = !!(rec.combatant && rec.combatant.dead && !rec.self);
    const sideSign = rec.side === "ally" ? 1 : -1;
    const slot = (rec.combatant && rec.combatant.slot | 0) || 0;
    const rate = nimble ? 0.52 : 0.36;
    const phase = sideSign * 0.35 + slot * 0.9;
    // Counter-phased arcs: one ship climbs while the other dives, so they weave around each other.
    const phi = sweep * Math.sin(maneuverT * rate + slot * 0.7);
    const vx = a.x - cx, vy = a.y - cy;
    const c = Math.cos(phi), sn = Math.sin(phi);
    let x = cx + vx * c - vy * sn;
    let y = cy + vx * sn + vy * c;
    // altitude / depth weave so passes swoop over and under
    const weave = nimble ? 0.42 : 0.28;
    const wfreq = nimble ? 0.85 : 0.58;
    y += weave * Math.sin(maneuverT * wfreq + phase) * (multi ? (portrait ? 0.12 : 0.45) : 1);
    let z = a.z + (nimble ? 0.7 : 0.46) * Math.sin(maneuverT * (nimble ? 0.7 : 0.48) + phase * 1.3) * (multi ? 0.6 : 1);
    if (nimble && !multi) {
      // livelier lateral sway on top of the shared orbit
      x += 0.28 * Math.sin(maneuverT * 0.95 + phase);
      y += 0.18 * Math.cos(maneuverT * 1.05 + phase);
    }
    // blend from the anchor so the opening of the fight starts from the old formation
    x = a.x + (x - a.x) * blend;
    y = a.y + (y - a.y) * blend;
    z = a.z + (z - a.z) * blend;
    if (multi && portrait) {
      x = a.x + 0.08 * Math.sin(maneuverT * 0.9 + slot * 0.8);
      y = a.y + 0.10 * Math.sin(maneuverT * 1.1 + slot * 0.6 + (rec.side === "ally" ? 0 : 1.2));
      z = a.z + 0.06 * Math.cos(maneuverT * 0.8 + slot);
    }
    if (dead) { x = rec.group.position.x; y = rec.group.position.y; z = rec.group.position.z; }
    rec.want = { x, y, z };
  }

  // Soft separation between every pair, using hull + shield radii.
  const live = recs.filter(r => r.want);
  for (let iter = 0; iter < ((multi && portrait) ? 0 : 4); iter++) {
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const A = live[i], Bc = live[j];
      const dx = Bc.want.x - A.want.x, dy = Bc.want.y - A.want.y, dz = Bc.want.z - A.want.z;
      const dist = Math.hypot(dx, dy, dz) || 1e-4;
      const minD = shipRadius(A) + shipRadius(Bc);
      if (dist < minD) {
        const push = (minD - dist) * 0.5;
        const nx = dx / dist, ny = dy / dist, nz = dz / dist;
        A.want.x -= nx * push; A.want.y -= ny * push; A.want.z -= nz * push;
        Bc.want.x += nx * push; Bc.want.y += ny * push; Bc.want.z += nz * push;
      }
    }
  }

  for (const rec of live) {
    const w = rec.want;
    let st = maneuver.get(rec.combatant ? rec.combatant.id : rec.cls);
    const id = rec.combatant ? rec.combatant.id : rec.cls;
    if (!st) {
      st = { px: w.x, py: w.y, pz: w.z, x: w.x, y: w.y, z: w.z, vx: 0, vy: 0, vz: 0, yaw: rec.baseYaw || 0, pitch: 0, roll: 0, yawRate: 0, init: false };
      maneuver.set(id, st);
    }
    // Follow the path with exponential smoothing so separation nudges and bob never snap the hull.
    const kp = st.init ? 1 - Math.exp(-step * 3.4) : 1;
    st.x += (w.x - st.x) * kp;
    st.y += (w.y - st.y) * kp;
    st.z += (w.z - st.z) * kp;
    rec.group.position.set(st.x, st.y, st.z);
    // Heading comes from a low-passed path velocity, not raw frame deltas.
    const ivx = step > 0 ? (w.x - st.px) / step : 0;
    const ivy = step > 0 ? (w.y - st.py) / step : 0;
    const ivz = step > 0 ? (w.z - st.pz) / step : 0;
    const kv = st.init ? 1 - Math.exp(-step * 2.6) : 1;
    st.vx += (ivx - st.vx) * kv;
    st.vy += (ivy - st.vy) * kv;
    st.vz += (ivz - st.vz) * kv;
    const spd = Math.hypot(st.vx, st.vy, st.vz);
    let yawT = st.yaw, pitchT = st.pitch;
    if (spd > 0.04) {
      yawT = Math.atan2(-st.vz, st.vx);
      pitchT = Math.max(-0.22, Math.min(0.22, Math.atan2(st.vy, Math.hypot(st.vx, st.vz))));
      if (lead && ten) {
        const other = rec.side === "ally" ? lead : ten;
        if (other && other.want) {
          const ox = other.want.x - st.x, oz = other.want.z - st.z;
          const face = Math.atan2(-oz, ox);
          yawT = angLerp(yawT, face, 0.22);
        }
      }
    }
    const k = st.init ? 1 - Math.exp(-step * 2.8) : 1;
    const prevYaw = st.yaw;
    st.yaw = angLerp(st.yaw, yawT, k);
    st.pitch = st.pitch + (pitchT - st.pitch) * k;
    const rawRate = step > 0 ? angDiff(st.yaw, prevYaw) / step : 0;
    st.yawRate += (rawRate - st.yawRate) * (st.init ? 1 - Math.exp(-step * 2.2) : 1);
    const bankMax = NIMBLE.has(rec.cls) ? 0.46 : 0.30;
    const bankT = Math.max(-bankMax, Math.min(bankMax, -st.yawRate * (NIMBLE.has(rec.cls) ? 0.38 : 0.48)));
    st.roll = st.roll + (bankT - st.roll) * (st.init ? 1 - Math.exp(-step * 2.4) : 1);
    st.px = w.x; st.py = w.y; st.pz = w.z; st.init = true;
    if (multi && portrait) {
      const bank = Math.sin(maneuverT * 0.9 + ((rec.combatant && rec.combatant.slot) | 0)) * 0.05;
      rec.group.rotation.set(0, rec.baseYaw || 0, rec.side === "ally" ? bank : -bank * 0.5);
    } else orientShip(rec.group, st.yaw, st.pitch, st.roll);
    rec.yaw = st.yaw; rec.pitch = st.pitch; rec.roll = st.roll;
    rec.world = rec.group.position;
  }
}

function syncShips(t, portrait, dt) {
  const SP = G.sp, B = SP.battle;
  const warp = SP.travel && !SP.travelPaused;
  const allies = B && Array.isArray(B.allies) ? B.allies : [{ id: "tenacity", ship: "tenacity", slot: 0, ref: "ship" }];
  const enemies = B && Array.isArray(B.enemies) ? B.enemies : [];
  const seen = new Set();
  const bob = Math.sin(t * 0.9) * 0.08;
  const bank = Math.sin(t * 0.55) * (warp ? 0.12 : 0.06);
  const dip = SP.evasiveT > 0 ? Math.sin((3 - SP.evasiveT) / 3 * Math.PI) * 0.16 : 0;

  const place = (c, side) => {
    const cls = c.ship || (c.ref === "ship" ? "tenacity" : "generic");
    const d = shipOf(c) || SHIPS[cls] || SHIPS.tenacity;
    const self = c.ref === "ship";
    const key = (B ? B.startedAt : 0) + "|" + c.id;
    seen.add(c.id);
    let rec = shipCache.get(c.id);
    const wantGlb = templates.has(cls);
    if (!rec || rec.cls !== cls || (wantGlb && !rec.fromGlb)) {
      if (rec) {
        shipRoot.remove(rec.group);
        if (rec.shield) { fxRoot.remove(rec.shield); rec.shield.geometry.dispose(); rec.shield.material.dispose(); rec.shield = null; }
      }
      const group = shipObject(cls);
      group.name = cls;
      shipRoot.add(group);
      rec = { group, cls, key, fromGlb: wantGlb, baseScale: group.scale.x || 1, side, self };
      shipCache.set(c.id, rec);
    }
    rec.key = key;
    const slot = c.slot | 0;
    const multiN = B ? ((B.allies && B.allies.length) || 1) + ((B.enemies && B.enemies.length) || 0) : 1;
    rec.group.scale.setScalar(rec.baseScale * (cls === "tenacity" ? 1 : 1.28));
    let x, y, z, yaw;
    if (!B) {
      x = 0; y = bob; z = 0; yaw = 0;
    } else if (side === "ally") {
      const form = slot ? (FORMATION[portrait ? "portrait" : "landscape"].ally[slot] || { cx: 0.2, cy: 0.5 }) : null;
      if (!slot) { x = portrait ? (multiN > 2 ? -2.05 : -2.85) : -3.15; y = (portrait ? -0.95 : 0) + bob + dip; z = portrait ? 0.18 : 0.16; }
      else if (portrait) {
        // Portrait multi-ship: extra allies stack below-left / below-right of Tenacity, clear of her shield bubble.
        if (slot === 1) { x = -3.05; y = -4.35; z = 0.35; }
        else { x = 0.55; y = -4.95; z = -0.2; }
      }
      else { x = -1.9; y = (0.5 - form.cy) * 2.4; z = (form.cx - 0.3) * 4.5; }
      yaw = portrait ? 0.22 : 0.14;
    } else {
      const enter = B ? 1 - Math.pow(1 - (B.enterT || 1), 3) : 1;
      const form = slot ? (FORMATION[portrait ? "portrait" : "landscape"].enemy[slot] || { cx: 0.8, cy: 0.2 }) : null;
      if (!slot) { x = (portrait ? (multiN > 2 ? 2.2 : 3.0) : 3.15) + (1 - enter) * 8; y = (portrait ? (multiN > 2 ? 1.25 : 2.05) : 0.22) + bob * 0.3; z = portrait ? -0.16 : -0.16; }
      else { x = (portrait ? 2.4 : 2.3) + (1 - enter) * 8; y = (portrait ? 1.65 : 0) + (0.5 - form.cy) * 2.4; z = (0.7 - form.cx) * 4.5; }
      yaw = Math.PI - (portrait ? 0.22 : 0.14);
    }
    rec.group.position.set(x, y, z);
    rec.anchor = { x, y, z };
    rec.baseYaw = yaw;
    if (!B) {
      rec.group.rotation.set(0, yaw, side === "ally" ? bank : -bank * 0.5);
      rec.group.quaternion.setFromEuler(rec.group.rotation);
    } else {
      orientShip(rec.group, yaw, 0, side === "ally" ? bank * 0.15 : -bank * 0.08);
    }
    rec.world = rec.group.position;
    rec.yaw = yaw;
    rec.side = side;
    rec.self = self;
    rec.combatant = c;
    rec.faction = (d && d.faction) || "generic";
    rec.hasShields = !!(d && d.shields > 0);
    const dying = !!(B && !self && c.dead);
    if (dying) startShipDeath(key, cls, [0, 0, 1, 1], vw, vh, side === "enemy", () => {});
    rec.group.visible = !(dying && shipFxHidden(key));
  };
  for (const c of allies) place(c, "ally");
  for (const c of enemies) place(c, "enemy");
  applyManeuvers(dt, portrait, B);
  for (const [id, rec] of shipCache) {
    if (!seen.has(id)) {
      shipRoot.remove(rec.group);
      if (rec.shield) { fxRoot.remove(rec.shield); rec.shield.geometry.dispose(); rec.shield.material.dispose(); rec.shield = null; }
      shipCache.delete(id);
    }
  }
}

function projectBoxFrac(box) {
  box.getCenter(_ctr); box.getSize(_size);
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
    _v.set(_ctr.x + sx * _size.x, _ctr.y + sy * _size.y, _ctr.z + sz * _size.z).project(camera);
    const x = _v.x * 0.5 + 0.5, y = 1 - (_v.y * 0.5 + 0.5);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1, w: Math.max(0.04, x1 - x0), h: Math.max(0.04, y1 - y0) };
}

function layoutRects() {
  const ten = shipCache.get("tenacity") || [...shipCache.values()].find(r => r.self);
  const E = foe(G.sp.battle);
  const enemy = E && shipCache.get(E.id);
  const toRect = rec => {
    if (!rec) return { x: 0.1, y: 0.4, w: 0.3, h: 0.2 };
    _box.setFromObject(rec.group);
    const f = projectBoxFrac(_box);
    return { x: f.x0, y: f.y0, w: f.w, h: f.h };
  };
  if (ten) SFX.tenRect = toRect(ten);
  if (enemy) SFX.jemRect = toRect(enemy);
  SFX.rects = {};
  for (const [id, rec] of shipCache) SFX.rects[id] = { ...toRect(rec), side: rec.side };
}

export function space3dProjectedBounds() {
  const out = [];
  if (!camera || !shipCache.size) return out;
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  for (const [id, rec] of shipCache) {
    if (!rec.group || rec.group.visible === false) continue;
    _box.setFromObject(rec.group);
    // Include the shield bubble (same ellipsoid the shield mesh uses) so overlap checks cover it.
    _box.getCenter(_ctr); _box.getSize(_size);
    const hx = Math.max(_size.x, 0.4) * 1.22 * 0.5;
    const hy = Math.max(_size.y, 0.25) * 1.55 * 0.5;
    const hz = Math.max(_size.z, 0.4) * 1.22 * 0.5;
    _box.min.x = Math.min(_box.min.x, _ctr.x - hx); _box.max.x = Math.max(_box.max.x, _ctr.x + hx);
    _box.min.y = Math.min(_box.min.y, _ctr.y - hy); _box.max.y = Math.max(_box.max.y, _ctr.y + hy);
    _box.min.z = Math.min(_box.min.z, _ctr.z - hz); _box.max.z = Math.max(_box.max.z, _ctr.z + hz);
    const f = projectBoxFrac(_box);
    out.push({ id, cls: rec.cls, side: rec.side, self: !!rec.self, shield: true, ...f });
  }
  return out;
}

function fracToWorld(fx, fy) {
  const ndc = new THREE.Vector3(fx * 2 - 1, -(fy * 2 - 1), 0.5);
  ndc.unproject(camera);
  const dir = ndc.sub(camera.position).normalize();
  const dist = camera.position.length() * 0.85;
  return camera.position.clone().add(dir.multiplyScalar(dist));
}

function clearFxTransient() {
  // Keep persistent spark points; drop one-frame sprites/beams.
  for (let i = fxRoot.children.length - 1; i >= 0; i--) {
    const ch = fxRoot.children[i];
    if (ch.userData && ch.userData.keep) continue;
    fxRoot.remove(ch);
    if (ch.geometry && !ch.userData.sharedGeo) ch.geometry.dispose();
    if (ch.material && ch.material.dispose && !ch.userData.sharedMat) ch.material.dispose();
  }
}

const SHIELD_VERT = `
varying vec3 vNormal; varying vec3 vViewDir; varying vec3 vLocal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vLocal = normalize(position);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const SHIELD_FRAG = `
uniform vec3 uColor; uniform float uOpacity; uniform float uFlare; uniform float uTime;
uniform vec3 uHitDir; uniform float uRipple;
varying vec3 vNormal; varying vec3 vViewDir; varying vec3 vLocal;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewDir);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.35);
  // subtle hex grid over the bubble surface (object space so it rides with the ship)
  vec3 L = normalize(vLocal);
  vec2 hv = vec2(atan(L.z, L.x) * 1.6, L.y * 2.4) * 4.0;
  float hx = abs(fract(hv.x) - 0.5);
  float hy = abs(fract(hv.y + hv.x * 0.5) - 0.5);
  float hexLine = 1.0 - smoothstep(0.0, 0.07, min(0.5 - max(hx, hy * 0.0 + hx), 0.5 - hy) + 0.0);
  hexLine = smoothstep(0.40, 0.49, max(hx, hy));
  // impact ripple: expanding ring around the hit direction, fading with the ripple timer
  float ang = acos(clamp(dot(L, normalize(uHitDir)), -1.0, 1.0));
  float front = uRipple * 2.2;
  float ring = exp(-pow((ang - front) * 5.0, 2.0));
  float near = exp(-ang * ang * 2.2);
  float hit = uFlare * (ring * 1.2 + near * (1.0 - uRipple) * 1.4);
  float a = fres * 0.22 + hexLine * (0.06 + fres * 0.16) + hit * (0.55 + fres * 0.7 + hexLine * 0.6);
  a *= uOpacity;
  vec3 col = uColor * (0.6 + fres * 1.5) + vec3(1.0) * hit * 0.55;
  gl_FragColor = vec4(col * a, a);
}`;

function makeShieldMat(faction) {
  const col = SHIELD_COL[faction] || SHIELD_COL.generic;
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: col.clone() },
      uOpacity: { value: 1 },
      uFlare: { value: 0 },
      uTime: { value: 0 },
      uHitDir: { value: new THREE.Vector3(1, 0, 0) },
      uRipple: { value: 0 },
    },
    vertexShader: SHIELD_VERT,
    fragmentShader: SHIELD_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

const SPARK_MAX = 96;
function initSparks() {
  const pos = new Float32Array(SPARK_MAX * 3);
  const col = new Float32Array(SPARK_MAX * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.14, map: null, vertexColors: true, transparent: true, opacity: 1,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, sizeAttenuation: true,
  });
  if (fxTex) mat.map = fxTex.spark;
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.userData.keep = true;
  pts.userData.sharedGeo = true;
  pts.userData.sharedMat = true;
  sparkState = { pos, col, life: new Float32Array(SPARK_MAX), vel: new Float32Array(SPARK_MAX * 3), pts };
  fxRoot.add(pts);
}

function spawnSparks(p, n, color, speed) {
  if (!sparkState) return;
  const c = color.isColor ? color : new THREE.Color(color);
  let placed = 0;
  for (let i = 0; i < SPARK_MAX && placed < n; i++) {
    if (sparkState.life[i] > 0) continue;
    sparkState.life[i] = 0.35 + Math.random() * 0.45;
    sparkState.pos[i * 3] = p.x; sparkState.pos[i * 3 + 1] = p.y; sparkState.pos[i * 3 + 2] = p.z;
    const sp = speed * (0.6 + Math.random());
    const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    sparkState.vel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
    sparkState.vel[i * 3 + 1] = Math.sin(ph) * Math.sin(th) * sp + 0.4;
    sparkState.vel[i * 3 + 2] = Math.cos(ph) * sp;
    sparkState.col[i * 3] = c.r; sparkState.col[i * 3 + 1] = c.g; sparkState.col[i * 3 + 2] = c.b;
    placed++;
  }
  sparkState.pts.geometry.attributes.position.needsUpdate = true;
  sparkState.pts.geometry.attributes.color.needsUpdate = true;
}

function tickSparks(dt) {
  if (!sparkState) return;
  const { pos, vel, life, col } = sparkState;
  let any = false;
  for (let i = 0; i < SPARK_MAX; i++) {
    if (life[i] <= 0) { pos[i * 3 + 1] = -999; continue; }
    life[i] -= dt;
    if (life[i] <= 0) { pos[i * 3 + 1] = -999; continue; }
    pos[i * 3] += vel[i * 3] * dt;
    pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
    pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
    vel[i * 3 + 1] -= 1.8 * dt;
    const fade = Math.max(0, life[i] / 0.6);
    col[i * 3] *= 0.98; col[i * 3 + 1] *= 0.97; col[i * 3 + 2] *= 0.96;
    any = true;
  }
  sparkState.pts.geometry.attributes.position.needsUpdate = true;
  sparkState.pts.geometry.attributes.color.needsUpdate = true;
  sparkState.pts.visible = true;
}

let lastBoomN = 0, lastFlareT = -1, lastShotSparks = 0;

function p0off(pos, dx, dy) { return pos.clone().add(new THREE.Vector3(dx, dy, 0)); }

function shipCenter(rec) {
  const c = new THREE.Vector3();
  if (!rec || !rec.group) return c;
  _box.setFromObject(rec.group); _box.getCenter(c);
  return c;
}
function pairFromIds(srcId, dstId) {
  const src = srcId && shipCache.get(srcId);
  const dst = dstId && shipCache.get(dstId);
  if (!src || !dst || src === dst) return null;
  const a = shipCenter(src), b = shipCenter(dst);
  const dir = b.clone().sub(a);
  if (dir.lengthSq() < 1e-6) return [a, b];
  dir.normalize();
  a.addScaledVector(dir, 0.7);
  b.addScaledVector(dir, -0.35);
  return [a, b];
}
function shipPairWorld() {
  const ten = [...shipCache.values()].find(r => r.self);
  const E = G.sp.battle && foe(G.sp.battle);
  const enemy = E && shipCache.get(E.id);
  if (!ten || !enemy) return null;
  return pairFromIds(ten.combatant ? ten.combatant.id : "tenacity", E.id);
}
// Tag a beam / torpedo / flare with the ships at its spawn ends, once, so later frames follow those ships as they maneuver.
function tagFxEnds(fx, kind) {
  if (fx._src && fx._dst && shipCache.has(fx._src) && shipCache.has(fx._dst)) return;
  if (kind === "shot") {
    const ten = [...shipCache.entries()].find(([, r]) => r.self);
    fx._src = ten ? ten[0] : null;
    fx._dst = fx.tid && shipCache.has(fx.tid) ? fx.tid : null;
    if (!fx._dst) fx._dst = shipAtFrac(fx.x1, fx.y1, "enemy");
    return;
  }
  const src = shipAtFrac(fx.x0, fx.y0);
  const dst = shipAtFrac(fx.x1, fx.y1);
  if (src && dst && src !== dst) { fx._src = src; fx._dst = dst; return; }
  // fallback: nearest opposing pair
  const pair = shipPairWorld();
  if (!pair) return;
  const ten = [...shipCache.entries()].find(([, r]) => r.self);
  const E = G.sp.battle && foe(G.sp.battle);
  fx._src = ten ? ten[0] : null;
  fx._dst = E ? E.id : null;
}
function endsFor(fx, kind) {
  tagFxEnds(fx, kind);
  return pairFromIds(fx._src, fx._dst) || shipPairWorld();
}
function attachPoint(fx, xKey, yKey) {
  if (!fx._at || !shipCache.has(fx._at)) fx._at = shipAtFrac(fx[xKey], fx[yKey]);
  if (fx._at && shipCache.has(fx._at)) return shipCenter(shipCache.get(fx._at));
  return fracToWorld(fx[xKey], fx[yKey]);
}

function drawFx(dt) {
  clearFxTransient();
  tickSparks(dt || 0);
  const addBeam = (b) => {
    const a = 1 - b.t / b.dur;
    if (a <= 0) return;
    const pair = endsFor(b, "beam");
    const p0 = pair ? pair[0] : fracToWorld(b.x0, b.y0);
    const p1 = pair ? pair[1] : fracToWorld(b.x1, b.y1);
    const len = p0.distanceTo(p1);
    if (len < 0.05) return;
    // Faction colour comes from the firing gun (Federation orange-gold, Cardassian amber, Dominion violet, Klingon green).
    const col = new THREE.Color(`rgb(${b.col})`);
    const ang = screenAngle(p0, p1);
    const mid = p0.clone().lerp(p1, 0.5);
    // additive outer glow: soft halo cylinder + flare streak along the beam
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.06, len, 7, 1, true),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5 * a + 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
    );
    glow.geometry.translate(0, len / 2, 0); glow.geometry.rotateX(Math.PI / 2);
    glow.position.copy(p0); glow.lookAt(p1); fxRoot.add(glow);
    addSpriteXY(fxTex.flare, col, 0.75 * a + 0.15, mid, len * 1.08, 0.42, ang);
    // white-hot inner core
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.014, len, 5, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: Math.min(1, a * 1.15), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    );
    core.geometry.translate(0, len / 2, 0); core.geometry.rotateX(Math.PI / 2);
    core.position.copy(p0); core.lookAt(p1); fxRoot.add(core);
    // emitter muzzle flash
    const mz = Math.max(0, 1 - b.t / Math.min(0.22, b.dur));
    addSprite(fxTex.muzzle, col, 0.55 + 0.45 * mz, p0, 0.55 + 0.35 * mz);
    addSprite(fxTex.core, 0xffffff, 0.9, p0, 0.2 + 0.1 * mz);
    // impact spark burst at the target end
    addSprite(fxTex.spark, col, 0.9 * a, p1, 0.75 + 0.3 * a);
    addSprite(fxTex.glow, col, 0.7 * a, p1, 0.6);
    addSprite(fxTex.core, 0xffffff, 0.85 * a, p1, 0.26);
  };
  for (const b of SFX.beams) addBeam(b);

  for (const s of SFX.shots) {
    if (s.t < 0) continue;
    const p = s.t / s.dur;
    const pair = endsFor(s, "shot");
    const p0 = pair ? pair[0] : fracToWorld(s.x0, s.y0);
    const p1 = pair ? pair[1] : fracToWorld(s.x1, s.y1);
    const pos = p0.clone().lerp(p1, p);
    pos.y += Math.sin(p * Math.PI) * 0.55;
    addSprite(fxTex.star, 0xffb060, 0.95, pos, 0.95);
    addSprite(fxTex.core, 0xfff4d0, 1, pos, 0.46);
    addSprite(fxTex.glow, 0xff6a2a, 0.7, pos, 0.8);
    // glowing trail
    for (let k = 1; k <= 4; k++) {
      const tp = Math.max(0, p - k * 0.06);
      const tpw = p0.clone().lerp(p1, tp);
      tpw.y += Math.sin(tp * Math.PI) * 0.55;
      addSprite(fxTex.glow, 0xff8a40, 0.45 * (1 - k / 5), tpw, 0.35 - k * 0.04);
    }
    if (p > 0.12 && (tAcc - lastShotSparks) > 0.08) {
      spawnSparks(pos, 3, 0xffc070, 1.4);
      lastShotSparks = tAcc;
    }
  }

  if (SFX.booms.length !== lastBoomN) {
    for (let i = lastBoomN; i < SFX.booms.length; i++) {
      const b = SFX.booms[i];
      spawnSparks(attachPoint(b, "x", "y"), b.big ? 22 : 12, 0xffc060, b.big ? 3.2 : 2.2);
    }
    lastBoomN = SFX.booms.length;
  } else if (!SFX.booms.length) lastBoomN = 0;

  for (const b of SFX.booms) {
    const p = b.t / b.dur, a = 1 - p;
    if (a <= 0) continue;
    const pos = attachPoint(b, "x", "y");
    const sc = (b.big ? 2.4 : 1.15) * (0.45 + p * 1.1);
    // layered, softer explosion: smoke puffs, scorch burst, glow, sparks, hot core early on
    const seed = (b.x * 97 + b.y * 31) % 6.28;
    for (let k = 0; k < 3; k++) {
      const th = seed + k * 2.1;
      const off = p0off(pos, Math.cos(th) * sc * 0.28 * p, Math.sin(th) * sc * 0.22 * p);
      addSpriteXY(fxTex.smoke, k === 1 ? 0x8a7a70 : 0x6e625c, 0.42 * a, off, sc * (0.8 + p * 0.6), sc * (0.8 + p * 0.6), th + p, false);
    }
    addSpriteXY(fxTex.scorch, 0xff8a3a, 0.75 * a, pos, sc * 1.05, sc * 1.05, seed + p * 0.8);
    addSprite(fxTex.glow, 0xff6a20, 0.55 * a, pos, sc * 0.9);
    addSprite(fxTex.spark, 0xffd090, 0.85 * a, pos, sc * (0.7 + p * 0.7));
    addSprite(fxTex.core, 0xfff4c8, 0.95 * Math.max(0, 1 - p * 1.8), pos, sc * 0.45);
    addSprite(fxTex.ring, 0xffc080, 0.45 * a, pos, sc * (0.8 + p));
  }
  for (const f of SFX.flares) {
    const a = 1 - f.t / f.dur;
    if (a <= 0) continue;
    const pos = attachPoint(f, "x", "y");
    const col = new THREE.Color(`rgb(${f.col})`);
    addSprite(fxTex.core, 0xffffff, 0.8 * a, pos, 0.45);
    addSprite(fxTex.glow, col, 0.7 * a, pos, 0.9);
  }

  updateShields(dt || 0);
}

// ---- Shields: invisible at rest; a bubble appears only on a ship that is being shot / hit, then fades back to hidden. ----
const SHIELD_FADE = 0.6;   // seconds to fade from full flare to invisible after the last hit / beam on that ship
const shieldHits = new Map();   // combatant id -> { level, age, seenAnimT, bursts }
const seenBeams = new WeakSet(), seenBooms = new WeakSet(), seenShots = new WeakSet();
let shieldBattleKey = null;

function shieldCenterOf(id) {
  const rec = shipCache.get(id);
  if (!rec || !rec.group) return null;
  _box.setFromObject(rec.group);
  return { rec, c: _box.getCenter(new THREE.Vector3()), size: _box.getSize(new THREE.Vector3()) };
}
// Which combatant a 2D FX point (fraction of canvas) belongs to: nearest projected ship rect centre.
function shipAtFrac(fx, fy, sideFilter) {
  let best = null, bd = Infinity;
  for (const [id, r] of Object.entries(SFX.rects || {})) {
    if (sideFilter && r.side !== sideFilter) continue;
    if (!shipCache.has(id)) continue;
    const dx = r.x + r.w / 2 - fx, dy = r.y + r.h / 2 - fy;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = id; }
  }
  return best;
}
function noteShieldHit(id, dirFrom) {
  if (!id || !shipCache.has(id)) return;
  let h = shieldHits.get(id);
  if (!h) { h = { level: 0, age: 0, seenAnimT: Infinity, dir: null, fresh: false }; shieldHits.set(id, h); }
  h.level = 1; h.age = 0; h.fresh = true;
  if (dirFrom) {
    const me = shieldCenterOf(id);
    if (me) { const d = dirFrom.clone().sub(me.c); if (d.lengthSq() > 1e-6) h.dir = d.normalize(); }
  }
}
function fracWorldOf(id) { const m = shieldCenterOf(id); return m ? m.c : null; }

function updateShields(dt) {
  const B = G.sp && G.sp.battle;
  const bkey = B ? B.startedAt : null;
  if (bkey !== shieldBattleKey) { shieldHits.clear(); shieldBattleKey = bkey; }
  // The sim can run several steps per rendered frame, so a beam can be spawned and expire between frames.
  // Damage events (anim "shieldsHit") are the reliable per-ship hit signal; beams / torpedoes add "being shot" coverage.
  const stepAllowance = 0.3;
  if (B) {
    // New beams: the ship at the beam's target end is being shot.
    for (const b of SFX.beams) {
      if (seenBeams.has(b)) continue;
      seenBeams.add(b);
      const src = shipAtFrac(b.x0, b.y0), tid = shipAtFrac(b.x1, b.y1);
      if (tid && tid !== src) {
        noteShieldHit(tid, src ? fracWorldOf(src) : null);
        shieldHits.get(tid).beam = b;   // stay lit while this beam is still on screen
      }
    }
    // Torpedoes in flight keep the target lit; the hit itself is registered by damage below.
    for (const s of SFX.shots) {
      if (s.t < 0 || !s.tid) continue;
      const h = shieldHits.get(s.tid);
      if (h && h.level > 0) { h.level = Math.max(h.level, 0.7); }
      else if (!seenShots.has(s)) { seenShots.add(s); noteShieldHit(s.tid, null); }
    }
    // Per-combatant damage events (shieldsHit) from battle.js.
    for (const [id, a] of Object.entries(SFX.anim || {})) {
      if (!a || a.state !== "shieldsHit") continue;
      const h = shieldHits.get(id);
      if ((!h || a.t < h.seenAnimT) && a.t < SHIELD_FADE + stepAllowance) {
        const foeSide = shipCache.get(id);
        let from = null;
        if (foeSide) {
          for (const [oid, r] of shipCache) if (r.side !== foeSide.side) { from = fracWorldOf(oid); break; }
        }
        noteShieldHit(id, from);
      }
      { const hh = shieldHits.get(id); if (hh) hh.seenAnimT = a.t; }
    }
    // Tenacity shield flare (set when her shields absorb a hit).
    const flare = SFX.shieldFlare;
    if (flare) {
      const ten = [...shipCache.entries()].find(([, r]) => r.self);
      if (ten) {
        const h = shieldHits.get(ten[0]);
        if (!h || h.level <= 0) noteShieldHit(ten[0], null);
        else { h.level = Math.max(h.level, 1 - flare.t / flare.dur); }
      }
    }
  }

  for (const [id, rec] of shipCache) {
    const h = shieldHits.get(id);
    if (h && h.beam && SFX.beams.includes(h.beam) && h.beam.t < h.beam.dur) {
      h.level = Math.max(h.level, 0.85);   // actively being shot
    } else if (h) h.beam = null;
    if (h && h.level > 0) {
      h.age += dt;
      if (!(h.beam && h.level >= 0.85)) h.level = Math.max(0, h.level - dt / SHIELD_FADE);
    }
    const active = !!(B && rec.group && rec.group.visible && h && h.level > 0.001);
    if (!rec.shield) {
      if (!active) continue;
      const mat = makeShieldMat(rec.faction);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), mat);
      mesh.userData.keep = true; mesh.userData.sharedGeo = true; mesh.userData.sharedMat = true;
      mesh.visible = false;
      fxRoot.add(mesh);
      rec.shield = mesh;
    }
    const mesh = rec.shield;
    if (!active) {
      mesh.visible = false;
      mesh.material.uniforms.uOpacity.value = 0;
      mesh.material.uniforms.uFlare.value = 0;
      if (h) h.fresh = false;
      continue;
    }
    _box.setFromObject(rec.group);
    _box.getCenter(_ctr); _box.getSize(_size);
    mesh.position.copy(_ctr);
    mesh.scale.set(Math.max(_size.x, 0.4) * 1.22, Math.max(_size.y, 0.25) * 1.55, Math.max(_size.z, 0.4) * 1.22);
    // smooth fade: ease-out so the flare is bright at impact and glides to 0
    const lvl = h.level;
    const fade = lvl * lvl * (3 - 2 * lvl);
    const u = mesh.material.uniforms;
    u.uTime.value = tAcc;
    u.uFlare.value = Math.min(1, fade * 1.15);
    u.uOpacity.value = fade;
    u.uRipple.value = Math.min(1, h.age / SHIELD_FADE);
    let dir = h.dir;
    if (!dir) {
      dir = new THREE.Vector3(1, 0.2, 0.3);
      for (const [oid, r] of shipCache) if (r.side !== rec.side && r.group) { _box.setFromObject(r.group); dir.copy(_box.getCenter(new THREE.Vector3())).sub(_ctr); break; }
      dir.normalize();
    }
    u.uHitDir.value.copy(dir);
    mesh.visible = fade > 0.001;
    const rx = mesh.scale.x * 0.5, ry = mesh.scale.y * 0.5, rz = mesh.scale.z * 0.5;
    if (h.fresh) {
      // additive hit bursts at the impact point on the bubble surface
      rec.shieldBurst = { dir: dir.clone(), col: u.uColor.value.clone() };
      if (rec.self) spawnSparks(_ctr.clone().add(new THREE.Vector3(dir.x * rx, dir.y * ry, dir.z * rz)), 10, 0x9ae4ff, 1.8);
      h.fresh = false;
    }
    if (rec.shieldBurst && fade > 0.001) {
      const bd = rec.shieldBurst.dir || dir;
      const hp = _ctr.clone().add(new THREE.Vector3(bd.x * rx, bd.y * ry, bd.z * rz)), rp = u.uRipple.value;
      addSprite(fxTex.glow, rec.shieldBurst.col, 0.95 * fade, hp, 0.7 + 0.5 * rp);
      addSprite(fxTex.ring, rec.shieldBurst.col, 0.9 * fade, hp, 0.45 + 1.1 * rp);
      addSprite(fxTex.pulse, rec.shieldBurst.col, 0.7 * fade, hp, 0.6 + 1.6 * rp);
      addSprite(fxTex.core, 0xffffff, 0.8 * fade * (1 - rp * 0.6), hp, 0.3);
    }
  }
  for (const [id, rec] of shipCache) if (!B && rec.shield) rec.shield.visible = false;
  // drop meshes for ships that left
  for (const ch of [...fxRoot.children]) {
    if (ch.userData && ch.userData.shield && ![...shipCache.values()].some(r => r.shield === ch)) fxRoot.remove(ch);
  }
}


export function space3dMotionState() {
  const out = [];
  for (const [id, rec] of shipCache) {
    if (!rec.group) continue;
    const st = maneuver.get(id);
    out.push({
      id, cls: rec.cls, side: rec.side, self: !!rec.self,
      x: +rec.group.position.x.toFixed(3), y: +rec.group.position.y.toFixed(3), z: +rec.group.position.z.toFixed(3),
      yaw: +(st ? st.yaw : rec.yaw || 0).toFixed(3),
      pitch: +(st ? st.pitch : 0).toFixed(3),
      roll: +(st ? st.roll : rec.group.rotation.z || 0).toFixed(3),
    });
  }
  return out;
}

export function space3dShieldState() {
  const out = [];
  for (const [id, rec] of shipCache) {
    const m = rec.shield;
    const h = shieldHits.get(id);
    out.push({
      id, cls: rec.cls, side: rec.side, self: !!rec.self,
      visible: !!(m && m.visible),
      opacity: m ? +m.material.uniforms.uOpacity.value.toFixed(3) : 0,
      flare: m ? +m.material.uniforms.uFlare.value.toFixed(3) : 0,
      level: h ? +h.level.toFixed(3) : 0,
    });
  }
  return out;
}

function overlaySafeFrame() {
  const frame = { left: 0.06, right: 0.06, top: 0.07, bottom: 0.08 };
  if (!canvas || typeof document === "undefined") return frame;
  const cr = canvas.getBoundingClientRect();
  if (!cr.width || !cr.height) return frame;
  for (const id of ["battleHud", "redBanner", "sceneTag"]) {
    const el = document.getElementById(id);
    if (!el || el.hidden) continue;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
    const r = el.getBoundingClientRect();
    const y0 = (r.top - cr.top) / cr.height, y1 = (r.bottom - cr.top) / cr.height;
    if (y1 > 0 && y0 < 1) {
      if (y0 < 0.45) frame.top = Math.max(frame.top, y1 + 0.03);
      if (y1 > 0.55) frame.bottom = Math.max(frame.bottom, 1 - y0 + 0.03);
    }
  }
  return frame;
}

function boxInsideSafe(frac, safe, pad) {
  return frac.x0 >= safe.left + pad && frac.x1 <= 1 - safe.right - pad
    && frac.y0 >= safe.top + pad && frac.y1 <= 1 - safe.bottom - pad;
}

function frameCamera(t, portrait, battle, warp, dt) {
  const ten = [...shipCache.values()].find(r => r.self);
  const E = G.sp.battle && foe(G.sp.battle);
  const enemy = E && shipCache.get(E.id);
  const look = new THREE.Vector3();
  const pos = new THREE.Vector3();
  if (battle && ten && enemy) {
    look.copy(ten.group.position).lerp(enemy.group.position, 0.5);
    look.y += 0.08;
    const dir = new THREE.Vector3(portrait ? -0.22 : -0.2, portrait ? 0.36 : 0.28, 1).normalize();
    let dist = portrait ? 11.4 : 8.6;
    const fov = portrait ? 44 : 38;
    camera.fov = fov;
    camera.aspect = vw / Math.max(1, vh);
    const safe = overlaySafeFrame();
    const shieldBox = (group) => {
      _box.setFromObject(group);
      _box.getCenter(_ctr); _box.getSize(_size);
      const hx = Math.max(_size.x, 0.4) * 1.22 * 0.5;
      const hy = Math.max(_size.y, 0.25) * 1.55 * 0.5;
      const hz = Math.max(_size.z, 0.4) * 1.22 * 0.5;
      const b = _box.clone();
      b.min.x = Math.min(b.min.x, _ctr.x - hx); b.max.x = Math.max(b.max.x, _ctr.x + hx);
      b.min.y = Math.min(b.min.y, _ctr.y - hy); b.max.y = Math.max(b.max.y, _ctr.y + hy);
      b.min.z = Math.min(b.min.z, _ctr.z - hz); b.max.z = Math.max(b.max.z, _ctr.z + hz);
      return b;
    };
    const boxA = shieldBox(ten.group);
    const boxB = shieldBox(enemy.group);
    const extraBoxes = [];
    for (const rec of shipCache.values()) {
      if (!rec.group || rec.group.visible === false) continue;
      if (rec === ten || rec === enemy) continue;
      extraBoxes.push(shieldBox(rec.group));
    }
    for (let i = 0; i < 10; i++) {
      camera.position.copy(look).addScaledVector(dir, dist);
      camera.lookAt(look);
      camera.updateMatrixWorld(true);
      camera.updateProjectionMatrix();
      const ra = projectBoxFrac(boxA), rb = projectBoxFrac(boxB);
      let ok = boxInsideSafe(ra, safe, 0.01) && boxInsideSafe(rb, safe, 0.01);
      for (const eb of extraBoxes) if (!boxInsideSafe(projectBoxFrac(eb), safe, 0.01)) ok = false;
      if (!ok) dist *= 1.1;
      else if (i < 3) dist *= 0.98;
      else break;
    }
    pos.copy(camera.position);
  } else {
    const p = ten ? ten.group.position : new THREE.Vector3();
    look.copy(p);
    look.x += 0.35; look.y += 0.05;
    const distC = warp ? 7.4 : 8.0;
    const ang = t * 0.08;
    pos.set(
      p.x - distC * 0.9 + Math.sin(ang) * 0.7,
      p.y + (portrait ? 2.15 : 1.7) + Math.sin(t * 0.5) * 0.12,
      p.z + distC * 0.55 + Math.cos(ang) * 0.45
    );
    camera.fov = portrait ? 48 : 40;
  }
  const [shx, shy] = fxShake();
  // Soft, non-random shake only.
  pos.x += (shx || 0) * 0.012;
  pos.y += (shy || 0) * 0.012;
  const step = Math.min(0.05, Math.max(0, dt || 0));
  const orient = portrait ? "p" : "l";
  const snap = !camSmooth.ready || camSmooth.orient !== orient || camSmooth.battle !== !!battle;
  if (snap) {
    camSmooth.pos.copy(pos);
    camSmooth.look.copy(look);
    camSmooth.ready = true;
    camSmooth.orient = orient;
    camSmooth.battle = !!battle;
  } else {
    const kc = 1 - Math.exp(-step * (battle ? 3.2 : 2.4));
    camSmooth.pos.lerp(pos, kc);
    camSmooth.look.lerp(look, kc);
  }
  camera.position.copy(camSmooth.pos);
  camera.lookAt(camSmooth.look);
  camera.updateProjectionMatrix();
}

export function resizeSpace3D() {
  if (!renderer || !canvas || failed) return;
  const st = canvas.parentElement || canvas;
  vw = st.clientWidth || canvas.clientWidth || 1;
  vh = st.clientHeight || canvas.clientHeight || 1;
  dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  renderer.setPixelRatio(dpr);
  renderer.setSize(vw, vh, false);
  if (camera) { camera.aspect = vw / Math.max(1, vh); camera.updateProjectionMatrix(); }
}

export function pauseSpace3D() {}

export function drawSpace3D(rt, dt) {
  if (!ready || failed || !renderer) return;
  if (document.hidden) return;
  tAcc = rt;
  resizeSpace3D();
  tickShipFx(dt || 0);
  const SP = G.sp, B = SP.battle;
  const warp = !!(SP.travel && !SP.travelPaused);
  const portrait = vw / vh < 1;
  updateBg(dt || 0);
  updateStars(dt || 0, warp);
  syncShips(rt, portrait, dt || 0);
  layoutRects();
  frameCamera(rt, portrait, !!B, warp, dt || 0);
  drawFx(dt || 0);
  if (lightKey) lightKey.intensity = B ? 1.4 : 1.55;
  try {
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    if (gl && gl.getError && gl.getError() !== gl.NO_ERROR) { /* swallow per-frame */ }
  } catch (e) { failed = true; }
}

export function disposeSpace3D() {
  try { if (renderer) renderer.dispose(); } catch (e) {}
  renderer = null; scene = null; camera = null; ready = false;
  shipCache.clear();
}
