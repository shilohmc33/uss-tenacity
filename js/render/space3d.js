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

function syncShips(t, portrait) {
  const SP = G.sp, B = SP.battle;
  const warp = SP.travel && !SP.travelPaused;
  const allies = B && Array.isArray(B.allies) ? B.allies : [{ id: "tenacity", ship: "tenacity", slot: 0, ref: "ship" }];
  const enemies = B && Array.isArray(B.enemies) ? B.enemies : [];
  const seen = new Set();
  const bob = Math.sin(t * 0.9) * 0.08;
  const bank = Math.sin(t * 0.55) * (warp ? 0.12 : 0.06);
  const dip = SP.evasiveT > 0 ? Math.sin((3 - SP.evasiveT) / 3 * Math.PI) * 0.45 : 0;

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
        if (rec.shield) { fxRoot.remove(rec.shield); rec.shield = null; }
      }
      const group = shipObject(cls);
      group.name = cls;
      shipRoot.add(group);
      rec = { group, cls, key, fromGlb: wantGlb, baseScale: group.scale.x || 1, side, self };
      shipCache.set(c.id, rec);
    }
    rec.key = key;
    const slot = c.slot | 0;
    rec.group.scale.setScalar(rec.baseScale * (cls === "tenacity" ? 1 : 1.28));
    let x, y, z, yaw;
    if (!B) {
      x = 0; y = bob; z = 0; yaw = 0;
    } else if (side === "ally") {
      const form = slot ? (FORMATION[portrait ? "portrait" : "landscape"].ally[slot] || { cx: 0.2, cy: 0.5 }) : null;
      if (!slot) { x = portrait ? -2.05 : -2.65; y = (portrait ? -0.95 : 0) + bob + dip; z = portrait ? 0.18 : 0.16; }
      else { x = portrait ? -1.75 : -1.9; y = (portrait ? -1.4 : 0) + (0.5 - form.cy) * 2.4; z = (form.cx - 0.3) * 4.5; }
      yaw = portrait ? 0.22 : 0.14;
    } else {
      const enter = B ? 1 - Math.pow(1 - (B.enterT || 1), 3) : 1;
      const form = slot ? (FORMATION[portrait ? "portrait" : "landscape"].enemy[slot] || { cx: 0.8, cy: 0.2 }) : null;
      if (!slot) { x = (portrait ? 2.2 : 2.65) + (1 - enter) * 8; y = (portrait ? 1.25 : 0.22) + bob * 0.3; z = portrait ? -0.16 : -0.16; }
      else { x = (portrait ? 2.4 : 2.3) + (1 - enter) * 8; y = (portrait ? 1.65 : 0) + (0.5 - form.cy) * 2.4; z = (0.7 - form.cx) * 4.5; }
      yaw = Math.PI - (portrait ? 0.22 : 0.14);
    }
    rec.group.position.set(x, y, z);
    rec.group.rotation.set(0, yaw, side === "ally" ? bank : -bank * 0.5);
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
  for (const [id, rec] of shipCache) {
    if (!seen.has(id)) {
      shipRoot.remove(rec.group);
      if (rec.shield) { fxRoot.remove(rec.shield); }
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
varying vec3 vNormal; varying vec3 vViewDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const SHIELD_FRAG = `
uniform vec3 uColor; uniform float uOpacity; uniform float uFlare; uniform float uTime;
varying vec3 vNormal; varying vec3 vViewDir;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(vViewDir);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.35);
  // cheap hex sheen in view-facing space
  vec2 hv = vec2(dot(N, vec3(1.0, 0.0, 0.0)), dot(N, vec3(0.0, 1.0, 0.5))) * 7.0 + uTime * 0.35;
  float hx = abs(fract(hv.x) - 0.5);
  float hy = abs(fract(hv.y + hv.x * 0.5) - 0.5);
  float hex = smoothstep(0.46, 0.38, min(hx, hy));
  float ripple = 0.5 + 0.5 * sin(uTime * 6.0 + fres * 10.0);
  float a = fres * (0.18 + uFlare * 0.9) + hex * fres * (0.12 + uFlare * 0.5) * ripple;
  a *= uOpacity;
  vec3 col = uColor * (0.55 + fres * 1.6 + uFlare * 1.35);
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

function shipPairWorld() {
  const ten = [...shipCache.values()].find(r => r.self);
  const E = G.sp.battle && foe(G.sp.battle);
  const enemy = E && shipCache.get(E.id);
  if (!ten || !enemy) return null;
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  _box.setFromObject(ten.group); _box.getCenter(a);
  _box.setFromObject(enemy.group); _box.getCenter(b);
  const dir = b.clone().sub(a).normalize();
  a.addScaledVector(dir, 0.7);
  b.addScaledVector(dir, -0.35);
  return [a, b];
}

function drawFx(dt) {
  clearFxTransient();
  tickSparks(dt || 0);
  const addBeam = (b) => {
    const a = 1 - b.t / b.dur;
    if (a <= 0) return;
    const pair = shipPairWorld();
    const p0 = pair ? pair[0] : fracToWorld(b.x0, b.y0);
    const p1 = pair ? pair[1] : fracToWorld(b.x1, b.y1);
    const len = p0.distanceTo(p1);
    if (len < 0.05) return;
    const col = new THREE.Color(`rgb(${b.col})`);
    const glow = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.05, len, 7, 1, true),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.45 * a + 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
    );
    glow.geometry.translate(0, len / 2, 0); glow.geometry.rotateX(Math.PI / 2);
    glow.position.copy(p0); glow.lookAt(p1); fxRoot.add(glow);
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.012, len, 5, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: Math.min(1, a * 1.15), blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    );
    core.geometry.translate(0, len / 2, 0); core.geometry.rotateX(Math.PI / 2);
    core.position.copy(p0); core.lookAt(p1); fxRoot.add(core);
    // impact flare at the target end
    addSprite(fxTex.core, col, 0.85 * a, p1, 0.7 + 0.35 * a);
    addSprite(fxTex.glow, 0xffe8c0, 0.5 * a, p1, 0.4);
  };
  for (const b of SFX.beams) addBeam(b);

  for (const s of SFX.shots) {
    if (s.t < 0) continue;
    const p = s.t / s.dur;
    const pair = shipPairWorld();
    const p0 = pair ? pair[0] : fracToWorld(s.x0, s.y0);
    const p1 = pair ? pair[1] : fracToWorld(s.x1, s.y1);
    const pos = p0.clone().lerp(p1, p);
    pos.y += Math.sin(p * Math.PI) * 0.55;
    addSprite(fxTex.core, 0xfff4d0, 1, pos, 0.42);
    addSprite(fxTex.glow, 0xff6a2a, 0.85, pos, 0.85);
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
      spawnSparks(fracToWorld(b.x, b.y), b.big ? 22 : 12, 0xffc060, b.big ? 3.2 : 2.2);
    }
    lastBoomN = SFX.booms.length;
  } else if (!SFX.booms.length) lastBoomN = 0;

  for (const b of SFX.booms) {
    const p = b.t / b.dur, a = 1 - p;
    if (a <= 0) continue;
    const pair = shipPairWorld();
    const pos = pair ? pair[1] : fracToWorld(b.x, b.y);
    const sc = (b.big ? 2.4 : 1.15) * (0.45 + p * 1.1);
    addSprite(fxTex.core, 0xfff4c8, 0.95 * a, pos, sc * 0.45);
    addSprite(fxTex.glow, 0xff6a20, 0.8 * a, pos, sc);
    addSprite(fxTex.ring, 0xffc080, 0.75 * a, pos, sc * (0.8 + p));
  }
  for (const f of SFX.flares) {
    const a = 1 - f.t / f.dur;
    if (a <= 0) continue;
    const pos = fracToWorld(f.x, f.y);
    const col = new THREE.Color(`rgb(${f.col})`);
    addSprite(fxTex.core, 0xffffff, 0.8 * a, pos, 0.45);
    addSprite(fxTex.glow, col, 0.7 * a, pos, 0.9);
  }

  // Shields: faint fresnel wrap when the class has shields; flare on hit.
  const flare = SFX.shieldFlare;
  const flareAmt = flare ? Math.max(0, 1 - flare.t / flare.dur) : 0;
  if (flare && flare.t < 0.05 && flare.t !== lastFlareT) {
    const ten = [...shipCache.values()].find(r => r.self);
    if (ten) spawnSparks(ten.group.position, 10, 0x9ae4ff, 1.8);
    lastFlareT = flare.t;
  }
  if (!flare) lastFlareT = -1;

  for (const rec of shipCache.values()) {
    if (!rec.group || !rec.group.visible) continue;
    const inBattle = !!(G.sp && G.sp.battle);
    const idle = inBattle && rec.hasShields;
    if (!idle && !(inBattle && flareAmt > 0 && rec.self)) continue;
    _box.setFromObject(rec.group);
    _box.getCenter(_ctr); _box.getSize(_size);
    const mat = makeShieldMat(rec.faction);
    mat.uniforms.uTime.value = tAcc;
    mat.uniforms.uFlare.value = (rec.self ? flareAmt : 0);
    mat.uniforms.uOpacity.value = idle ? 1 : 0.85;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), mat);
    mesh.position.copy(_ctr);
    mesh.scale.set(Math.max(_size.x, 0.4) * 1.22, Math.max(_size.y, 0.25) * 1.55, Math.max(_size.z, 0.4) * 1.22);
    fxRoot.add(mesh);
  }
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

function frameCamera(t, portrait, battle, warp) {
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
  pos.x += (shx || 0) * 0.04 + ((SFX.shakeT > 0) ? (Math.random() - 0.5) * 0.14 : 0);
  pos.y += (shy || 0) * 0.04 + ((SFX.shakeT > 0) ? (Math.random() - 0.5) * 0.1 : 0);
  camera.position.lerp(pos, battle ? 0.28 : 0.12);
  camera.lookAt(look);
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
  syncShips(rt, portrait);
  layoutRects();
  frameCamera(rt, portrait, !!B, warp);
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
