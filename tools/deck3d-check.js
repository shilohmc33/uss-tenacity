// Phase 2: 3D Main Engineering deck (?decks3d=1) verification across 390x844, 844x390, 1280x800.
// Also verifies default load (no ?decks3d=1) makes 0 requests to deck3d.js or assets/3d/decks/.
const { chromium } = require('playwright-core');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const OUT = path.resolve(__dirname, '..', 'shots') + '/';
try { require('fs').mkdirSync(OUT, { recursive: true }); } catch (e) {}
const SHOTS = process.env.SHOTS !== '0';
const SIZES = [[390, 844], [844, 390], [1280, 800]];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } else console.log('ok', m); };

const CHROME_ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-gl=swiftshader'];

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: CHROME_ARGS });

  // ---------- 1. DEFAULT LOAD (no ?decks3d=1): strictly 2D, 0 deck3d requests ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const deck3dReqs = [], errs = [];
    p.on('request', r => { if (r.url().includes('deck3d.js') || r.url().includes('assets/3d/decks/')) deck3dReqs.push(r.url()); });
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });

    await p.goto(BASE + '?reset=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(600);
    const st = await p.evaluate(() => ({
      deck: __T.G.lt.deck,
      hasClass: document.body.classList.contains('deck3d-on'),
      d3dHidden: document.getElementById('deck3d')?.hidden,
      d2dHidden: document.getElementById('deck')?.hidden,
    }));
    ok(deck3dReqs.length === 0, 'default load: 0 requests to deck3d.js or assets/3d/decks/ (got ' + deck3dReqs.length + ')');
    ok(!st.hasClass && st.d3dHidden && !st.d2dHidden, 'default load: 2D deck active, #deck3d hidden');
    ok(errs.length === 0, 'default load: 0 console/page/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  // ---------- 2. ?decks3d=1 across 390x844, 844x390, 1280x800 ----------
  for (const [w, h] of SIZES) {
    const tag = w + 'x' + h, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) errs.push('fail:' + r.url()); });
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });

    await p.goto(BASE + '?reset=1&decks3d=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });

    // Switch to full play mode for clean framing and wait for room + all 3 crew GLBs
    await p.evaluate(() => {
      window.__noSave = true;
      __T.G.lt.deck = 'engineering';
      const btn = document.getElementById('btnFull'); if (btn) btn.click();
    });
    await p.waitForFunction(() => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus && window.__deck3d.deck3dStatus();
      return s && s.ready && s.roomLoaded && s.crewTemplates.length >= 3;
    }, null, { timeout: 30000 });
    await sleep(700);

    // Check canvas non-blank & status
    const info = await p.evaluate(() => {
      const c = document.getElementById('deck3d');
      const off = document.createElement('canvas'); off.width = 64; off.height = 64;
      const x = off.getContext('2d'); x.drawImage(c, 0, 0, 64, 64);
      const d = x.getImageData(0, 0, 64, 64).data;
      let sum = 0, min = 765, max = 0;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v < min) min = v; if (v > max) max = v;
      }
      return {
        hasClass: document.body.classList.contains('deck3d-on'),
        d3dHidden: c.hidden,
        d2dHidden: document.getElementById('deck').hidden,
        mean: +(sum / (64 * 64) / 3).toFixed(1),
        range: max - min,
        status: window.__deck3d.deck3dStatus(),
      };
    });
    ok(info.hasClass && !info.d3dHidden && info.d2dHidden, tag + ' decks3d=1: #deck3d visible, #deck hidden');
    ok(info.mean > 15 && info.range > 100, tag + ' decks3d=1: non-blank 3D render (mean=' + info.mean + ', range=' + info.range + ')');
    ok(info.status.roomLoaded && info.status.crewTemplates.length === 3 && info.status.crewActive.length >= 1,
      tag + ' decks3d=1: room + 3 crew templates loaded, active=' + info.status.crewActive.map(c => c.id + ':' + c.anim).join(','));

    if (SHOTS) {
      await p.screenshot({ path: OUT + 'deck3d-eng-' + tag + '.png' });
    }

    // Interaction test: tap on Shield Console / Warp Core via pickDeck3D or direct pointer tap on #deck3d
    const tapRes = await p.evaluate(() => {
      const c = document.getElementById('deck3d');
      const r = c.getBoundingClientRect();
      // Tap center-left of canvas (around shield/floor area)
      const cx = r.left + r.width * 0.35, cy = r.top + r.height * 0.52;
      const before = { x: __T.G.lt.x, y: __T.G.lt.y, mode: __T.G.lt.mode };
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
      c.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
      return { before, after: { mode: __T.G.lt.mode, pathLen: (__T.G.lt.path || []).length, node: __T.G.lt.node } };
    });
    ok(tapRes.after.mode === 'walk' || tapRes.after.mode === 'use' || tapRes.after.pathLen > 0,
      tag + ' decks3d=1: tap triggers Lt action (mode=' + tapRes.after.mode + ', pathLen=' + tapRes.after.pathLen + ')');

    // Deck switch fallback test: Engineering -> Bridge (2D) -> Engineering (3D)
    await p.evaluate(() => { __T.G.lt.deck = 'bridge'; });
    await sleep(250);
    const onBridge = await p.evaluate(() => ({
      hasClass: document.body.classList.contains('deck3d-on'),
      d3dHidden: document.getElementById('deck3d').hidden,
      d2dHidden: document.getElementById('deck').hidden,
    }));
    ok(!onBridge.hasClass && onBridge.d3dHidden && !onBridge.d2dHidden, tag + ' deck switch -> bridge falls back to 2D');

    await p.evaluate(() => { __T.G.lt.deck = 'engineering'; });
    await sleep(250);
    const backEng = await p.evaluate(() => ({
      hasClass: document.body.classList.contains('deck3d-on'),
      d3dHidden: document.getElementById('deck3d').hidden,
      d2dHidden: document.getElementById('deck').hidden,
    }));
    ok(backEng.hasClass && !backEng.d3dHidden && backEng.d2dHidden, tag + ' deck switch -> engineering restores 3D');

    ok(errs.length === 0, tag + ' decks3d=1: 0 console/WebGL/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  // Regression: crew_lt.glb arriving after okafor/kovac must not leave the Lt cloned from a fallback rig.
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await p.route('**/assets/3d/decks/crew_lt.glb', async route => {
      await sleep(3500);
      await route.continue();
    });
    await p.goto(BASE + '?reset=1&decks3d=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await p.evaluate(() => {
      window.__noSave = true;
      __T.G.lt.deck = 'engineering';
      const btn = document.getElementById('btnFull'); if (btn) btn.click();
    });
    await p.waitForFunction(() => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus && window.__deck3d.deck3dStatus();
      return s && s.ready && s.crewTemplates.includes('okafor') && s.crewTemplates.includes('kovac') && !s.crewTemplates.includes('lt');
    }, null, { timeout: 30000 });
    await sleep(400);
    const before = await p.evaluate(() => window.__deck3d.deck3dStatus());
    const ltBefore = before.crewActive.find(c => c.id === 'lt');
    ok(!ltBefore || ltBefore.model === 'lt', 'delayed crew_lt: Lt not built from fallback while crew_lt.glb is still loading ' + JSON.stringify(ltBefore || null));

    await p.waitForFunction(() => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus && window.__deck3d.deck3dStatus();
      const lt = s && s.crewActive.find(c => c.id === 'lt');
      return s && s.crewTemplates.includes('lt') && lt && lt.model === 'lt';
    }, null, { timeout: 20000 });
    const after = await p.evaluate(() => {
      const s = window.__deck3d.deck3dStatus();
      return { lt: s.crewActive.find(c => c.id === 'lt'), templates: s.crewTemplates };
    });
    ok(after.lt && after.lt.model === 'lt', 'delayed crew_lt: Lt ends on the v16 Lt model ' + JSON.stringify(after.lt));
    ok(errs.length === 0, 'delayed crew_lt: 0 console/WebGL/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  await b.close();
  console.log(fails ? ('FAILED ' + fails + ' checks') : 'ALL DECK3D CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})();
