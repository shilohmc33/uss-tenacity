// Phase 1: Three.js 3D space window. Default URL (3D on by default) at 3 sizes; ?space3d=0 must fall back to 2D and fetch no vendor/three or .glb.
const { chromium } = require('playwright-core');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const OUT = path.resolve(__dirname, '..', 'shots') + '/';
try { require('fs').mkdirSync(OUT, { recursive: true }); } catch (e) {}
const SHOTS = process.env.SHOTS !== '0';
const SIZES = [[390, 844], [844, 390], [1280, 800]];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = o => JSON.stringify(o);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } else console.log('ok', /moves during|heading\/bank/.test(m) ? m : m.split(' {')[0].split(' [')[0]); };

const CHROME_ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=swiftshader'];

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: CHROME_ARGS });
  const netOn = { console: 0, failed: 0, errs: [] };
  const netOff = { console: 0, failed: 0, errs: [], three: [], glb: [], vfx: [] };

  // ---------- 3D ON ----------
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const bad = []; const vfxReqs = [];
    p.on('request', r => { if (/assets\/3d\/vfx\//.test(r.url())) vfxReqs.push(r.url()); });
    p.on('console', m => { if (m.type() === 'error') { netOn.console++; netOn.errs.push(m.text()); } });
    p.on('pageerror', e => { netOn.console++; netOn.errs.push(e.message); });
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) { netOn.failed++; netOn.errs.push('fail:' + r.url()); } });
    p.on('response', r => { if (r.status() >= 400) { netOn.failed++; bad.push(r.status() + ' ' + r.url()); netOn.errs.push(r.status() + ' ' + r.url()); } });
    await p.goto(BASE + '?reset=1');   // default URL: no space3d query flag
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(200);
    await p.evaluate(() => {
      const G = __T.G;
      window.__noSave = true;
      G.sp.battle = null; G.sp.alert = null;
      G.sp.travel = { dest: 'ds9', t: 18, dur: 60 }; G.sp.travelPaused = false;
      if (__T.setView) __T.setView('space');
      const btn = document.getElementById('btnFull'); if (btn) btn.click();
    });
    await p.waitForFunction(() => document.body.classList.contains('space3d-on') && document.getElementById('space3d') && !document.getElementById('space3d').hidden, null, { timeout: 20000 });
    await p.waitForFunction(() => window.__T && document.body.classList.contains('space3d-on'), null, { timeout: 5000 }).catch(() => {});
    // Give the glb a moment to replace the procedural Miranda.
    await sleep(1400);
    const Info = await p.evaluate(() => {
      const c = document.getElementById('space3d');
      const off = document.createElement('canvas'); off.width = 64; off.height = 64;
      const x = off.getContext('2d'); x.drawImage(c, 0, 0, 64, 64);
      const d = x.getImageData(0, 0, 64, 64).data;
      let sum = 0, min = 765, max = 0;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v < min) min = v; if (v > max) max = v;
      }
      const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('webgl2', { preserveDrawingBuffer: true });
      let glErr = 0;
      if (gl && gl.getError) { let e, n = 0; while ((e = gl.getError()) !== gl.NO_ERROR && n++ < 8) glErr = e; }
      const hud = {
        topbar: !!(document.getElementById('topbar') || document.querySelector('#topbar, .topbar, header')),
        playbar: !!(document.getElementById('playbar')),
        sceneTag: !!(document.getElementById('sceneTag')),
        battleHud: !!(document.getElementById('battleHud')),
        redBanner: !!(document.getElementById('redBanner')),
      };
      return {
        hidden: !!c.hidden, w: c.width, h: c.height, classOn: document.body.classList.contains('space3d-on'),
        min, max, mean: sum / (d.length / 4), glErr, hud,
        spaceHidden: document.getElementById('space') && getComputedStyle(document.getElementById('space')).visibility === 'hidden',
      };
    });
    ok(Info.classOn && !Info.hidden && Info.w > 8 && Info.h > 8, `${tag} WebGL canvas active ` + J({ w: Info.w, h: Info.h, hidden: Info.hidden }));
    ok(Info.max - Info.min > 12 && Info.mean > 2, `${tag} canvas non-blank ` + J({ min: Info.min, max: Info.max, mean: Math.round(Info.mean) }));
    ok(Info.glErr === 0, `${tag} no WebGL error ` + J({ glErr: Info.glErr }));
    const vfx = await p.evaluate(async () => { const m = await import('/js/render/space3d.js'); return m.space3dVfxStatus ? m.space3dVfxStatus() : null; });
    ok(!!vfx && vfx.requested === 10 && vfx.loaded === 10 && vfx.failed === 0 && vfxReqs.length === 10,
      `${tag} VFX textures loaded cleanly ` + J({ vfx, requests: vfxReqs.length }));
    ok(Info.hud.playbar && Info.hud.sceneTag && Info.hud.battleHud && Info.hud.redBanner,
      `${tag} HUD overlays present ` + J(Info.hud));
    if (SHOTS) await p.screenshot({ path: `${OUT}space3d-cruise-${tag}.png` });

    // Combat: galor + force a beam/torp/shield so FX are visible
    await p.evaluate(async () => {
      const G = __T.G;
      const BT = await import('/js/battle.js');
      G.sp.travel = null; G.sp.travelPaused = false; G.sp.battle = null; G.sp.alert = null;
      BT.startBattle('debug', { enemy: 'galor' });
      const B = G.sp.battle;
      // Freeze the live clock so the Galor is still up for the screenshot.
      // Officers otherwise dump a torpedo spread on the first tick and the Galor is gone in <1s.
      if (G.ab) for (const a of Object.values(G.ab)) {
        if (a && typeof a === 'object') { a.cd = 99; a.active = 0; }
      }
      const SFX = BT.SFX;
      SFX.shots.length = 0; SFX.booms.length = 0; SFX.beams.length = 0; SFX.flares.length = 0;
      if (B) {
        B.enterT = 1; B.dying = 0; B.inflight = 0;
        (B.enemies || []).forEach(e => { e.hull = e.max || 100; e.dead = false; e.dying = 0; e.volleyT = 99; });
        (B.allies || []).forEach(a => { if (a.volleyT != null) a.volleyT = 99; });
        if (B.cd) Object.keys(B.cd).forEach(k => { B.cd[k] = 99; });
      }
    });
    await p.waitForFunction(async () => {
      const m = await import('/js/render/space3d.js');
      return !!(m.space3dHasGlb && m.space3dHasGlb());
    }, null, { timeout: 8000 }).catch(() => {});
    await sleep(400);
    await p.evaluate(async () => {
      const BT = await import('/js/battle.js');
      const SFX = BT.SFX;
      const tr = SFX.tenRect || { x: 0.22, y: 0.5, w: 0.22, h: 0.2 };
      const er = SFX.jemRect || { x: 0.62, y: 0.38, w: 0.2, h: 0.16 };
      const x0 = tr.x + tr.w * 0.85, y0 = tr.y + tr.h * 0.45;
      const x1 = er.x + er.w * 0.2, y1 = er.y + er.h * 0.5;
      SFX.beams.length = 0; SFX.shots.length = 0; SFX.booms.length = 0; SFX.flares.length = 0;
      SFX.beams.push({ x0, y0, x1, y1, t: 0, dur: 1.4, col: '255,150,60' });
      SFX.shots.push({ x0, y0, x1, y1, t: 0.25, dur: 0.9, dmg: 0, tid: null });
      SFX.shieldFlare = { t: 0, dur: 1.4 };
      SFX.booms.push({ x: x1, y: y1, t: 0.05, dur: 0.9, big: false });
      SFX.flares.push({ x: x1, y: y1, t: 0, dur: 0.8, col: '255,180,80' });
    });
    await sleep(180);
    const Combat = await p.evaluate(async () => {
      const c = document.getElementById('space3d');
      const off = document.createElement('canvas'); off.width = 80; off.height = 80;
      const x = off.getContext('2d'); x.drawImage(c, 0, 0, 80, 80);
      const d = x.getImageData(0, 0, 80, 80).data;
      let min = 765, max = 0, sum = 0;
      for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v < min) min = v; if (v > max) max = v; }
      const m = await import('/js/render/space3d.js');
      const ships = m.space3dProjectedBounds ? m.space3dProjectedBounds() : [];
      const cr = c.getBoundingClientRect();
      const overlays = [];
      for (const id of ['battleHud', 'redBanner', 'sceneTag', 'topbar', 'playbar']) {
        const el = document.getElementById(id);
        if (!el || el.hidden) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        const x0 = (r.left - cr.left) / cr.width, y0 = (r.top - cr.top) / cr.height;
        const x1 = (r.right - cr.left) / cr.width, y1 = (r.bottom - cr.top) / cr.height;
        if (x1 < 0 || y1 < 0 || x0 > 1 || y0 > 1) continue;
        overlays.push({ id, x0, y0, x1, y1 });
      }
      return { battle: !!(__T.G.sp && __T.G.sp.battle), min, max, mean: sum / (d.length / 4), hidden: c.hidden, ships, overlays };
    });
    ok(Combat.battle && !Combat.hidden && Combat.max - Combat.min > 12, `${tag} combat view ` + J({ min: Combat.min, max: Combat.max, mean: Math.round(Combat.mean) }));
    if (w === 390 && h === 844) {
      const ships = Combat.ships || [];
      const hasTen = ships.some(s => s.cls === 'tenacity' || s.self);
      const hasEn = ships.some(s => s.side === 'enemy');
      ok(hasTen && hasEn, '390x844 both ships present ' + J(ships.map(s => s.cls)));
      const margin = 0.015;
      for (const s of ships) {
        const inCanvas = s.x0 >= margin && s.y0 >= margin && s.x1 <= 1 - margin && s.y1 <= 1 - margin;
        ok(inCanvas, `390x844 ${s.cls} inside canvas ` + J(s));
        for (const o of (Combat.overlays || [])) {
          if (o.id === 'sceneTag') continue;
          const overlap = !(s.x1 < o.x0 || s.x0 > o.x1 || s.y1 < o.y0 || s.y0 > o.y1);
          ok(!overlap, `390x844 ${s.cls} clear of #${o.id} ` + J({ ship: s, hud: o }));
        }
      }
      const ten = ships.find(s => s.self || s.cls === 'tenacity');
      const others = ships.filter(s => s !== ten);
      ok(!!ten && others.length > 0, '390x844 non-overlap subjects present');
      for (const s of others) {
        const overlap = !(s.x1 < ten.x0 || s.x0 > ten.x1 || s.y1 < ten.y0 || s.y0 > ten.y1);
        ok(!overlap, `390x844 ${s.cls} (${s.side}) does not overlap Tenacity shield bounds ` + J({ ten, other: s }));
      }
    }
    // Shields: hidden at rest; only the ship being shot shows its bubble.
    {
      // Fresh battle so every ship is alive and drawn (a destroyed Galor has no visible group and so no shield).
      await p.evaluate(async () => {
        const G = __T.G, BT = await import('/js/battle.js');
        G.sp.battle = null; G.sp.alert = null;
        BT.startBattle('debug', { enemy: 'galor' });
        const B = G.sp.battle;
        if (B) { B.enterT = 1; (B.enemies || []).forEach(e => { e.hull = e.max || 100; e.dead = false; e.dying = 0; e.volleyT = 99; }); if (B.cd) Object.keys(B.cd).forEach(k => { B.cd[k] = 99; }); }
      });
      await sleep(500);
      const clearFx = () => p.evaluate(async () => {
        const SFX = (await import('/js/battle.js')).SFX;
        SFX.beams.length = 0; SFX.shots.length = 0; SFX.booms.length = 0; SFX.flares.length = 0; SFX.shieldFlare = null;
        for (const k of Object.keys(SFX.anim || {})) delete SFX.anim[k];
      });
      const shieldState = () => p.evaluate(async () => (await import('/js/render/space3d.js')).space3dShieldState());
      const shown = st => st.filter(s => s.visible || s.opacity > 0.001);
      await clearFx();
      await sleep(1100);   // > SHIELD_FADE so any earlier hit has fully faded
      const rest = await shieldState();
      ok(rest.length >= 2 && shown(rest).length === 0, `${tag} shields hidden at rest ` + J(rest));
      // Tenacity fires on the Galor: beam target end lands on the enemy.
      await p.evaluate(async () => {
        const SFX = (await import('/js/battle.js')).SFX;
        const tr = SFX.tenRect, er = SFX.jemRect;
        SFX.beams.push({ x0: tr.x + tr.w * 0.85, y0: tr.y + tr.h * 0.45, x1: er.x + er.w * 0.2, y1: er.y + er.h * 0.5, t: 0, dur: 2.2, col: '255,150,60' });
      });
      await sleep(120);
      const hitE = await shieldState();
      const en = hitE.filter(s => s.side === 'enemy'), nonEn = hitE.filter(s => s.side !== 'enemy');
      ok(en.some(s => s.visible && s.flare > 0) && nonEn.every(s => !s.visible && s.opacity <= 0.001),
        `${tag} enemy shield visible with flare when shot; others hidden ` + J(hitE));
      await clearFx();
      await sleep(1100);
      const rest2 = await shieldState();
      ok(shown(rest2).length === 0, `${tag} shields fade back to hidden after the hit ` + J(rest2));
      // Enemy fire on Tenacity: shield flare on Tenacity only.
      await p.evaluate(async () => {
        const SFX = (await import('/js/battle.js')).SFX;
        const tr = SFX.tenRect, er = SFX.jemRect;
        SFX.beams.push({ x0: er.x + er.w * 0.2, y0: er.y + er.h * 0.5, x1: tr.x + tr.w * 0.85, y1: tr.y + tr.h * 0.45, t: 0, dur: 2.2, col: '255,190,80' });
        SFX.shieldFlare = { t: 0, dur: 2.2 };
      });
      await sleep(120);
      const hitT = await shieldState();
      const ten = hitT.find(s => s.self), others = hitT.filter(s => !s.self);
      ok(!!ten && ten.visible && ten.flare > 0 && others.every(s => !s.visible && s.opacity <= 0.001),
        `${tag} Tenacity shield visible with flare when hit; others hidden ` + J(hitT));
    }
    // Movement: over ~2 s of combat both ships travel and change heading / bank, staying HUD-safe and separated.
    {
      await p.evaluate(async () => {
        const G = __T.G, BT = await import('/js/battle.js');
        G.sp.battle = null; G.sp.alert = null;
        BT.startBattle('debug', { enemy: 'galor' });
        const B = G.sp.battle;
        if (G.ab) for (const a of Object.values(G.ab)) if (a && typeof a === 'object') { a.cd = 99; a.active = 0; }
        if (B) {
          B.enterT = 1; B.dying = 0;
          (B.enemies || []).forEach(e => { e.max = Math.max(e.max || 100, 4000); e.hull = e.max; e.dead = false; e.dying = 0; e.volleyT = 99; });
          if (B.cd) Object.keys(B.cd).forEach(k => { B.cd[k] = 99; });
        }
      });
      await sleep(700);
      const sample = () => p.evaluate(async () => {
        const m = await import('/js/render/space3d.js');
        const motion = m.space3dMotionState ? m.space3dMotionState() : [];
        const ships = m.space3dProjectedBounds ? m.space3dProjectedBounds() : [];
        const c = document.getElementById('space3d'); const cr = c.getBoundingClientRect();
        const overlays = [];
        for (const id of ['battleHud', 'redBanner', 'topbar', 'playbar']) {
          const el = document.getElementById(id);
          if (!el || el.hidden) continue;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          const o = { id, x0: (r.left - cr.left) / cr.width, y0: (r.top - cr.top) / cr.height, x1: (r.right - cr.left) / cr.width, y1: (r.bottom - cr.top) / cr.height };
          if (o.x1 < 0 || o.y1 < 0 || o.x0 > 1 || o.y0 > 1) continue;
          overlays.push(o);
        }
        return { motion, ships, overlays };
      });
      const samples = [];
      for (let i = 0; i < 9; i++) { samples.push(await sample()); await sleep(250); }
      const pick = (s, pred) => (s.motion || []).find(pred);
      const tenM = samples.map(s => pick(s, m => m.self || m.cls === 'tenacity')).filter(Boolean);
      const enM = samples.map(s => pick(s, m => m.side === 'enemy')).filter(Boolean);
      const span = arr => {
        let d = 0, dyaw = 0, droll = 0;
        for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
          d = Math.max(d, Math.hypot(arr[i].x - arr[j].x, arr[i].y - arr[j].y, arr[i].z - arr[j].z));
          let yaw = Math.abs(arr[i].yaw - arr[j].yaw); if (yaw > Math.PI) yaw = Math.PI * 2 - yaw;
          dyaw = Math.max(dyaw, yaw);
          droll = Math.max(droll, Math.abs(arr[i].roll - arr[j].roll));
        }
        return { d: +d.toFixed(3), dyaw: +dyaw.toFixed(3), droll: +droll.toFixed(3) };
      };
      const tenSpan = span(tenM), enSpan = span(enM);
      ok(tenM.length >= 6 && tenSpan.d > 0.45, `${tag} Tenacity moves during combat ` + J(tenSpan));
      ok(enM.length >= 6 && enSpan.d > 0.45, `${tag} enemy moves during combat ` + J(enSpan));
      ok(tenSpan.dyaw > 0.12 || tenSpan.droll > 0.08, `${tag} Tenacity changes heading/bank ` + J(tenSpan));
      ok(enSpan.dyaw > 0.12 || enSpan.droll > 0.08, `${tag} enemy changes heading/bank ` + J(enSpan));
      let safe = true, sep = true, detail = null;
      for (const s of samples) {
        const ships = s.ships || [];
        for (const sh of ships) {
          if (sh.x0 < 0.01 || sh.y0 < 0.01 || sh.x1 > 0.99 || sh.y1 > 0.99) { safe = false; detail = detail || { why: 'canvas', sh }; }
          for (const o of s.overlays || []) {
            const overlap = !(sh.x1 < o.x0 || sh.x0 > o.x1 || sh.y1 < o.y0 || sh.y0 > o.y1);
            if (overlap) { safe = false; detail = detail || { why: o.id, sh, o }; }
          }
        }
        const ten = ships.find(x => x.self || x.cls === 'tenacity');
        for (const sh of ships) {
          if (!ten || sh === ten) continue;
          const overlap = !(sh.x1 < ten.x0 || sh.x0 > ten.x1 || sh.y1 < ten.y0 || sh.y0 > ten.y1);
          if (overlap) { sep = false; detail = detail || { why: 'overlap', ten, sh }; }
        }
      }
      ok(safe, `${tag} moving ships stay inside HUD-safe bounds ` + J(detail));
      ok(sep, `${tag} moving ships stay separated ` + J(detail));
    }
    await p.screenshot({ path: `${OUT}space3d-combat-${tag}.png` }).catch(() => {});
    if (w === 390 && h === 844) {
      // Portrait multi-ship combat: allies + enemies via previewFormation; no ship's shield bounds may overlap Tenacity's.
      await p.evaluate(async () => {
        const SH = await import('/js/ships.js');
        SH.previewFormation(__T.G.sp.battle, ['tenacity', 'freighter', 'klingon_bop'], ['galor', 'jh_fighter', 'jh_battlecruiser']);
        const B = __T.G.sp.battle; if (B) { B.enterT = 1; (B.enemies || []).forEach(e => { e.hull = e.max || 100; e.dead = false; e.dying = 0; }); }
      });
      await p.waitForFunction(async () => { const m = await import('/js/render/space3d.js'); return m.space3dProjectedBounds().length >= 6; }, null, { timeout: 8000 }).catch(() => {});
      await sleep(900);
      const Multi = await p.evaluate(async () => {
        const m = await import('/js/render/space3d.js');
        const ships = m.space3dProjectedBounds();
        const c = document.getElementById('space3d'); const cr = c.getBoundingClientRect();
        const overlays = [];
        for (const id of ['battleHud', 'redBanner', 'topbar', 'playbar']) {
          const el = document.getElementById(id);
          if (!el || el.hidden) continue;
          const st = getComputedStyle(el); if (st.display === 'none' || st.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          const o = { id, x0: (r.left - cr.left) / cr.width, y0: (r.top - cr.top) / cr.height, x1: (r.right - cr.left) / cr.width, y1: (r.bottom - cr.top) / cr.height };
          if (o.x1 < 0 || o.y1 < 0 || o.x0 > 1 || o.y0 > 1) continue;
          overlays.push(o);
        }
        return { ships, overlays };
      });
      const ms = Multi.ships || [];
      const mTen = ms.find(s => s.self || s.cls === 'tenacity');
      const mAllies = ms.filter(s => s !== mTen && s.side === 'ally');
      const mEnemies = ms.filter(s => s !== mTen && s.side === 'enemy');
      ok(!!mTen && mAllies.length >= 2 && mEnemies.length >= 2, '390x844 multi-ship subjects present ' + J(ms.map(s => s.cls + ':' + s.side)));
      for (const s of ms) {
        const inCanvas = s.x0 >= 0.015 && s.y0 >= 0.015 && s.x1 <= 0.985 && s.y1 <= 0.985;
        ok(inCanvas, `390x844 multi ${s.cls} (${s.side}) inside canvas ` + J(s));
        for (const o of Multi.overlays) {
          const overlap = !(s.x1 < o.x0 || s.x0 > o.x1 || s.y1 < o.y0 || s.y0 > o.y1);
          ok(!overlap, `390x844 multi ${s.cls} (${s.side}) clear of #${o.id} ` + J({ ship: s, hud: o }));
        }
      }
      for (const s of [...mAllies, ...mEnemies]) {
        const overlap = !(s.x1 < mTen.x0 || s.x0 > mTen.x1 || s.y1 < mTen.y0 || s.y0 > mTen.y1);
        ok(!overlap, `390x844 multi ${s.cls} (${s.side}) does not overlap Tenacity shield bounds ` + J({ ten: mTen, other: s }));
      }
      // Re-arm beams / torpedo / shield hit / explosion so the mid-combat VFX shot catches them with allies present.
      await p.evaluate(async () => {
        const SFX = (await import('/js/battle.js')).SFX;
        const tr = SFX.tenRect || { x: 0.22, y: 0.5, w: 0.22, h: 0.2 };
        const er = SFX.jemRect || { x: 0.62, y: 0.38, w: 0.2, h: 0.16 };
        const x0 = tr.x + tr.w * 0.85, y0 = tr.y + tr.h * 0.45, x1 = er.x + er.w * 0.2, y1 = er.y + er.h * 0.5;
        SFX.beams.length = 0; SFX.shots.length = 0; SFX.booms.length = 0; SFX.flares.length = 0;
        SFX.beams.push({ x0, y0, x1, y1, t: 0, dur: 2.2, col: '255,150,60' });
        SFX.shots.push({ x0, y0, x1, y1, t: 0.25, dur: 1.6, dmg: 0, tid: null });
        SFX.shieldFlare = null;
        SFX.booms.push({ x: x1, y: y1, t: 0.05, dur: 1.6, big: false });
      });
      await sleep(220);
      if (SHOTS) await p.screenshot({ path: `${OUT}space3d-vfx-combat-390x844.png` });
    }
    if (w === 1280 && h === 800 && SHOTS) {
      await p.evaluate(async () => {
        const SFX = (await import('/js/battle.js')).SFX;
        const tr = SFX.tenRect || { x: 0.22, y: 0.5, w: 0.22, h: 0.2 };
        const er = SFX.jemRect || { x: 0.62, y: 0.38, w: 0.2, h: 0.16 };
        const x0 = tr.x + tr.w * 0.85, y0 = tr.y + tr.h * 0.45, x1 = er.x + er.w * 0.2, y1 = er.y + er.h * 0.5;
        SFX.beams.length = 0; SFX.shots.length = 0; SFX.booms.length = 0; SFX.flares.length = 0;
        SFX.beams.push({ x0, y0, x1, y1, t: 0, dur: 2.2, col: '255,150,60' });
        SFX.shots.push({ x0, y0, x1, y1, t: 0.25, dur: 1.6, dmg: 0, tid: null });
        SFX.shieldFlare = null;
        SFX.booms.push({ x: x1, y: y1, t: 0.05, dur: 1.6, big: false });
      });
      await sleep(220);
      await p.screenshot({ path: `${OUT}space3d-vfx-combat-1280x800.png` });
    }
    ok(bad.length === 0, `${tag} no 4xx ` + J(bad));
    await ctx.close();
  }

  // ---------- 3D OFF: no vendor/three or .glb requests; 2D space still works ----------
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error') { netOff.console++; netOff.errs.push(m.text()); } });
    p.on('pageerror', e => { netOff.console++; netOff.errs.push(e.message); });
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) { netOff.failed++; netOff.errs.push('fail:' + r.url()); } });
    p.on('response', r => {
      if (r.status() >= 400) { netOff.failed++; netOff.errs.push(r.status() + ' ' + r.url()); }
      const u = r.url();
      if (/vendor\/three/.test(u)) netOff.three.push(u);
      if (/\.glb(\?|$)/.test(u)) netOff.glb.push(u);
      if (/assets\/3d\/vfx\//.test(u)) netOff.vfx.push(u);
    });
    p.on('request', r => {
      const u = r.url();
      if (/vendor\/three/.test(u)) netOff.three.push(u);
      if (/\.glb(\?|$)/.test(u)) netOff.glb.push(u);
      if (/assets\/3d\/vfx\//.test(u)) netOff.vfx.push(u);
    });
    await p.goto(BASE + '?space3d=0&reset=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(200);
    const Off = await p.evaluate(() => {
      const G = __T.G, flag = !!(__T.PROG && __T.PROG.render3d && __T.PROG.render3d.space);
      if (__T.setView) __T.setView('space');
      const c2 = document.getElementById('space'), c3 = document.getElementById('space3d');
      return {
        flag,
        override: new URLSearchParams(location.search).get('space3d') === '0',
        classOn: document.body.classList.contains('space3d-on'),
        spaceHiddenAttr: !!(c2 && c2.hidden),
        spaceVis: c2 && getComputedStyle(c2).visibility,
        space3dHidden: !c3 || c3.hidden,
        space2dSize: c2 && c2.width > 0 && c2.height > 0,
      };
    });
    await sleep(400);
    ok(Off.override && !Off.classOn && Off.space3dHidden && Off.space2dSize && Off.spaceVis !== 'hidden',
      `?space3d=0 uses 2D space ` + J(Off));
    ok(netOff.three.length === 0 && netOff.glb.length === 0 && netOff.vfx.length === 0,
      `?space3d=0 fetches no three/glb/vfx ` + J({ three: netOff.three, glb: netOff.glb, vfx: netOff.vfx }));
    await ctx.close();
  }

  console.log(fails ? `FAILS ${fails}` : `PASS · space3d-check · ${SIZES.length} sizes (default 3D) + ?space3d=0`);
  console.log(`NETWATCH on  console=${netOn.console} failed=${netOn.failed}`, J(netOn.errs.slice(0, 8)));
  console.log(`NETWATCH off console=${netOff.console} failed=${netOff.failed}`, J(netOff.errs.slice(0, 8)));
  await b.close();
  process.exit(fails || netOn.console || netOn.failed || netOff.console || netOff.failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
