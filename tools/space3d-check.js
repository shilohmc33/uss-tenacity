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
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } else console.log('ok', m.split(' {')[0].split(' [')[0]); };

const CHROME_ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=swiftshader'];

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: CHROME_ARGS });
  const netOn = { console: 0, failed: 0, errs: [] };
  const netOff = { console: 0, failed: 0, errs: [], three: [], glb: [] };

  // ---------- 3D ON ----------
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const bad = [];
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
    if (SHOTS) await p.screenshot({ path: `${OUT}space3d-combat-${tag}.png` });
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
    });
    p.on('request', r => {
      const u = r.url();
      if (/vendor\/three/.test(u)) netOff.three.push(u);
      if (/\.glb(\?|$)/.test(u)) netOff.glb.push(u);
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
    ok(netOff.three.length === 0 && netOff.glb.length === 0,
      `?space3d=0 fetches no three/glb ` + J({ three: netOff.three, glb: netOff.glb }));
    await ctx.close();
  }

  console.log(fails ? `FAILS ${fails}` : `PASS · space3d-check · ${SIZES.length} sizes (default 3D) + ?space3d=0`);
  console.log(`NETWATCH on  console=${netOn.console} failed=${netOn.failed}`, J(netOn.errs.slice(0, 8)));
  console.log(`NETWATCH off console=${netOff.console} failed=${netOff.failed}`, J(netOff.errs.slice(0, 8)));
  await b.close();
  process.exit(fails || netOn.console || netOn.failed || netOff.console || netOff.failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
