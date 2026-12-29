// Phase 2: 3D Main Engineering deck v9 (?decks3d=1) verification across 390x844, 844x390, 1280x800.
// Verifies: default load makes 0 requests to deck3d.js / assets/3d/decks/ / space_bg_v9.webp;
// v9 room + space background + 3 crew templates; east-wall Turbolift visible (incl. portrait 390x844);
// multi-station 3D walk-clip test (0 violations against 0.26m inflated footprints); delayed crew_lt regression.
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

// Issue orders through canvas taps in 3D and the commands tapDeck uses in 2D,
// then run the Lt's actual movement. This deliberately never calls findPath.
async function checkStationWalks(p, is3d, tag) {
  const res = await p.evaluate(async (is3d) => {
    const crew = await import('/js/crew.js');
    const pathMod = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js');
    const ambient = await import('/js/npc-ambient.js');
    const G = __T.G, L = G.lt, d3 = window.__deck3d;
    const saved = { ...L }, paused = __T.app.paused, faults = G.ship.faults, energy = G.ship.energy;
    __T.app.paused = true; window.__noSave = true; G.ship.faults = {};
    L.deck = 'engineering'; L.lift = null;
    try {
      // id, stand x, stand z, tap marker x, y, z
      const stations3d = [
        ['shield', -3.25, 1.05, -4.10, 1.05, 1.05],
        ['core', -0.35, 3.15, -0.35, 1.05, 2.02],
        ['stbdCon', 2.55, 1.05, 2.55, 0, 1.05],
        ['neCon', 2.28, -1.38, 2.28, 0, -1.38],
        ['torpbay', 4.22, -0.30, 6.08, 1.05, -0.30],
        ['locker', 0.40, 5.05, 0.40, 1.05, 4.55],
        ['pads', -6.22, -4.24, -6.22, 1.05, -4.24],
        ['lift', 6.55, 3.55, 7.45, 1.35, 3.55],
      ];
      const stations2d = [
        ['shield', 0.3354, 0.5625], ['core', 0.4792, 0.6969], ['torpbay', 0.7615, 0.4203],
        ['locker', 0.5802, 0.9203], ['pads', 0.1771, 0.1719], ['lift', 0.8646, 0.925],
      ];
      const results = [];
      const finish = () => { let n = 0; while (L.mode === 'walk' && n++ < 3000) crew.stepLt(0.1); return L.mode !== 'walk'; };
      for (const [id, a, b, mx, my, mz] of (is3d ? stations3d : stations2d)) {
        hud.closeLiftPanel();
        L.mode = 'idle'; L.node = null; L.intent = null; L.path = null;
        G.ship.energy = 100;
        const floor = id === 'stbdCon' || id === 'neCon';
        const target = is3d ? d3.world3DToDeck(a, b) : [a, b];
        let method = 'command';
        // stbdCon and neCon are ambient spots, not station markers. Crew can stand on them,
        // so order those through sendTo, the same function a floor tap calls.
        if (is3d && !floor) {
          const c = document.getElementById('deck3d'), r = c.getBoundingClientRect();
          const p0 = d3.deck3dProjectPoint(mx, my, mz);
          const matches = (x, y) => {
            if (x < 1 || y < 1 || x >= r.width - 1 || y >= r.height - 1) return false;
            const hit = d3.pickDeck3D(x, y);
            if (!hit) return false;
            if (floor) {
              const q = d3.deckTo3D(hit.fx, hit.fy);
              return !hit.hit && Math.hypot(q.x - a, q.z - b) < 0.03;
            }
            return !!hit.hit && (id === 'lift' ? hit.hit.kind === 'lift' : hit.hit.kind === 'use' && hit.hit.id === id);
          };
          let tap = p0 && matches(p0.sx, p0.sy) ? [p0.sx, p0.sy] : null;
          for (let rad = 4; p0 && !tap && rad <= 40; rad += 4) {
            for (let k = 0; k < 16 && !tap; k++) {
              const x = p0.sx + rad * Math.cos(k * Math.PI / 8), y = p0.sy + rad * Math.sin(k * Math.PI / 8);
              if (matches(x, y)) tap = [x, y];
            }
          }
          if (tap) {
            for (const type of ['pointerdown', 'pointerup']) {
              const ev = new PointerEvent(type, { clientX: r.left + tap[0], clientY: r.top + tap[1], pointerId: 1, bubbles: true, isPrimary: true });
              Object.defineProperty(ev, 'offsetX', { value: tap[0] });
              Object.defineProperty(ev, 'offsetY', { value: tap[1] });
              c.dispatchEvent(ev);
            }
            method = 'tap';
          }
        }
        // A cropped mobile camera may not show every station; use the same commands as tapDeck.
        if (!is3d || method !== 'tap') {
          if (is3d) method = 'tap-command (offscreen)';
          if (id === 'lift') crew.sendLiftPanel();
          else if (floor) { crew.sendTo(target[0], target[1], { kind: 'walk' }); method = 'floor-tap command'; }
          else crew.sendUse(id);
        }
        const intent = L.intent ? { kind: L.intent.kind, node: L.intent.node } : null;
        const routeEnd = L.path && L.path.length ? L.path[L.path.length - 1].slice() : null;
        const started = L.mode === 'walk' && !!routeEnd;
        const arrived = finish() && L.deck === 'engineering';
        const distance = (x, y) => is3d
          ? Math.hypot((17.88 * x - 9.375) - a, (11.888 * y - 5.801) - b)
          : Math.hypot((x - a) * 960, (y - b) * 640);
        const intentOk = !!intent && (floor ? intent.kind === 'walk'
          : id === 'lift' ? intent.kind === 'liftPanel'
          : intent.kind === 'use' && intent.node === id && L.node === id);
        results.push({
          id, method, started, arrived, intentOk, mode: L.mode,
          x: +(is3d ? d3.deckTo3D(L.x, L.y).x : L.x).toFixed(3),
          z: +(is3d ? d3.deckTo3D(L.x, L.y).z : L.y).toFixed(3),
          dist: +distance(L.x, L.y).toFixed(4),
          routeDist: routeEnd ? +distance(routeEnd[0], routeEnd[1]).toFixed(4) : null,
        });
      }
      // Blocked targets exercise the nearest-cell conversion itself.
      hud.closeLiftPanel();
      const blocked = is3d ? d3.world3DToDeck(-4.10, 1.05) : [0, 0];
      const spot = ambient.resolveSpot('engineering', { x: blocked[0], y: blocked[1] });
      const g = pathMod.getDeck3DPathing('engineering');
      crew.sendTo(blocked[0], blocked[1], { kind: 'walk' });
      finish();
      const near = (x, y) => pathMod.isWalkable('engineering', x, y) &&
        Math.hypot((x - blocked[0]) * 960, (y - blocked[1]) * 640) < 160;
      const fallback = {
        grid: g ? g.cols + 'x' + g.rows : '60x40',
        ok: !!g === is3d && !pathMod.isWalkable('engineering', blocked[0], blocked[1]) &&
          near(spot.x, spot.y) && near(L.x, L.y),
        spot: [spot.x, spot.y].map(v => +v.toFixed(4)),
        end: [L.x, L.y].map(v => +v.toFixed(4)),
      };
      return { results, fallback };
    } finally {
      hud.closeLiftPanel();
      Object.assign(L, saved);
      G.ship.faults = faults; G.ship.energy = energy;
      __T.app.paused = paused;
    }
  }, is3d);
  for (const r of res.results) {
    const good = r.started && r.arrived && r.intentOk &&
      r.dist <= (is3d ? 0.15 : r.id === 'lift' ? 12 : 0.01) && r.routeDist !== null && r.routeDist <= (is3d ? 0.15 : 24.01) &&
      (!is3d || !tag.startsWith('1280') || r.method === 'tap' || r.method === 'floor-tap command');
    ok(good, tag + ' sendTo arrival ' + r.id + ': ' + r.dist.toFixed(is3d ? 3 : 4) + (is3d ? ' m' : ' px') +
      ' at (' + r.x + ', ' + r.z + '), route end ' + r.routeDist + ', via ' + r.method +
      (good ? '' : ' ' + JSON.stringify(r)));
  }
  ok(res.fallback.ok, tag + ' blocked-target sendTo and ambient resolveSpot ' + JSON.stringify(res.fallback));
}


(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: CHROME_ARGS });

  // ---------- 1. DEFAULT LOAD (no ?decks3d=1): strictly 2D, 0 deck3d / bg requests ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const deck3dReqs = [], errs = [];
    p.on('request', r => { if (r.url().includes('deck3d.js') || r.url().includes('assets/3d/decks/') || r.url().includes('space_bg_v9')) deck3dReqs.push(r.url()); });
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
    ok(deck3dReqs.length === 0, 'default load: 0 requests to deck3d.js / assets/3d/decks/ / space_bg_v9 (got ' + deck3dReqs.length + ')');
    ok(!st.hasClass && st.d3dHidden && !st.d2dHidden, 'default load: 2D deck active, #deck3d hidden');
    await checkStationWalks(p, false, 'default 2D');
    ok(errs.length === 0, 'default load: 0 console/page/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  // ---------- 2. ?decks3d=1 across 390x844, 844x390, 1280x800 ----------
  for (const [w, h] of SIZES) {
    const tag = w + 'x' + h, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [], bgReqs = [];
    p.on('request', r => { if (r.url().includes('space_bg_v9.webp')) bgReqs.push(r.url()); });
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) errs.push('fail:' + r.url()); });
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });

    await p.goto(BASE + '?reset=1&decks3d=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });

    await p.evaluate(() => {
      window.__noSave = true;
      __T.G.lt.deck = 'engineering';
      const btn = document.getElementById('btnFull'); if (btn) btn.click();
    });
    await p.waitForFunction(() => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus && window.__deck3d.deck3dStatus();
      return s && s.ready && s.roomLoaded && s.bgLoaded && s.crewTemplates.length >= 3;
    }, null, { timeout: 30000 });
    await sleep(700);

    const info = await p.evaluate(() => {
      const c = document.getElementById('deck3d');
      const r = c.getBoundingClientRect();
      const off = document.createElement('canvas'); off.width = 64; off.height = 64;
      const x = off.getContext('2d'); x.drawImage(c, 0, 0, 64, 64);
      const d = x.getImageData(0, 0, 64, 64).data;
      let sum = 0, min = 765, max = 0;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] + d[i + 1] + d[i + 2]; sum += v; if (v < min) min = v; if (v > max) max = v;
      }
      const liftProj = window.__deck3d.deck3dProjectPoint(7.20, 1.5, 3.55);
      const liftVisible = !!(liftProj && liftProj.sx >= 8 && liftProj.sx <= r.width - 8 && liftProj.sy >= 8 && liftProj.sy <= r.height - 8);
      return {
        hasClass: document.body.classList.contains('deck3d-on'),
        d3dHidden: c.hidden,
        d2dHidden: document.getElementById('deck').hidden,
        mean: +(sum / (64 * 64) / 3).toFixed(1),
        range: max - min,
        status: window.__deck3d.deck3dStatus(),
        liftProj,
        liftVisible,
        cw: Math.round(r.width),
        ch: Math.round(r.height),
      };
    });
    ok(info.hasClass && !info.d3dHidden && info.d2dHidden, tag + ' decks3d=1: #deck3d visible, #deck hidden');
    ok(info.mean > 15 && info.range > 100, tag + ' decks3d=1: non-blank 3D render (mean=' + info.mean + ', range=' + info.range + ')');
    ok(info.status.bgLoaded && bgReqs.length >= 1, tag + ' decks3d=1: space_bg_v9.webp loaded');
    ok(info.liftVisible, tag + ' decks3d=1: east-wall Turbolift visible inside canvas ' + JSON.stringify({ liftProj: info.liftProj && { sx: Math.round(info.liftProj.sx), sy: Math.round(info.liftProj.sy) }, cw: info.cw, ch: info.ch }));
    ok(info.status.roomLoaded && info.status.crewTemplates.length === 3 && info.status.crewActive.length >= 1,
      tag + ' decks3d=1: room + 3 crew templates loaded, active=' + info.status.crewActive.map(c => c.id + ':' + c.anim).join(','));

    if (SHOTS) {
      await p.screenshot({ path: OUT + 'deck3d-eng-' + tag + '.png' });
    }

    await checkStationWalks(p, true, tag + ' 3D');

    // Multi-station walk-clip check at 1280x800
    if (w === 1280) {
      const walkCheck = await p.evaluate(async () => {
        const pathMod = await import('./js/path.js');
        const d3 = window.__deck3d;
        const route = [
          ['core',    -0.35,  3.15],
          ['stbdCon',  2.55,  1.05],
          ['torpbay',  4.22, -0.30],
          ['lift',     6.55,  3.55],
          ['portCon', -3.25,  1.05],
          ['locker',   0.40,  5.05],
          ['neCon',    2.28, -1.38],
          ['pads',    -6.22, -4.24],
          ['core',    -0.35,  3.15],
        ];
        let samples = 0, violations = 0, missingPaths = 0;
        const bad = [];
        for (let i = 0; i < route.length - 1; i++) {
          const [n0, x0, z0] = route[i], [n1, x1, z1] = route[i + 1];
          const [fx0, fy0] = d3.world3DToDeck(x0, z0);
          const [fx1, fy1] = d3.world3DToDeck(x1, z1);
          const pts = pathMod.findPath('engineering', fx0, fy0, fx1, fy1);
          if (!pts || !pts.length) { missingPaths++; bad.push(n0 + '->' + n1 + ':no-path'); continue; }
          const chain = [[fx0, fy0], ...pts];
          for (let j = 0; j < chain.length - 1; j++) {
            const a = d3.deckTo3D(chain[j][0], chain[j][1]);
            const b = d3.deckTo3D(chain[j + 1][0], chain[j + 1][1]);
            const dist = Math.hypot(b.x - a.x, b.z - a.z);
            const steps = Math.max(1, Math.ceil(dist / 0.05));
            for (let k = 0; k <= steps; k++) {
              const t = k / steps;
              const sx = a.x + (b.x - a.x) * t, sz = a.z + (b.z - a.z) * t;
              samples++;
              const hit = d3.deck3dFootprintHit(sx, sz, 0.26);
              if (hit) {
                violations++;
                if (bad.length < 10) bad.push(n0 + '->' + n1 + '@' + sx.toFixed(2) + ',' + sz.toFixed(2) + ':' + hit);
              }
            }
          }
        }
        return { grid: d3.deck3dGridStats(), samples, violations, missingPaths, bad };
      });
      ok(walkCheck.missingPaths === 0 && walkCheck.violations === 0 && walkCheck.samples > 100,
        'walk-clip check: grid=' + walkCheck.grid.cols + 'x' + walkCheck.grid.rows +
        ' blocked=' + walkCheck.grid.blocked + ' walkable=' + walkCheck.grid.walkable +
        ' samples=' + walkCheck.samples + ' violations=' + walkCheck.violations +
        (walkCheck.bad.length ? ' ' + walkCheck.bad.join('; ') : ''));
    }

    // Tap interaction test
    const tapRes = await p.evaluate(() => {
      const c = document.getElementById('deck3d');
      const r = c.getBoundingClientRect();
      const cx = r.left + r.width * 0.35, cy = r.top + r.height * 0.52;
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
      c.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
      return { mode: __T.G.lt.mode, pathLen: (__T.G.lt.path || []).length, node: __T.G.lt.node };
    });
    ok(tapRes.mode === 'walk' || tapRes.mode === 'use' || tapRes.pathLen > 0,
      tag + ' decks3d=1: tap triggers Lt action (mode=' + tapRes.mode + ', pathLen=' + tapRes.pathLen + ')');

    // Deck switch fallback test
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

  // ---------- 3. Regression: crew_lt.glb arriving after okafor/kovac ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await p.route('**/assets/3d/decks/crew_lt.glb', async route => {
      await sleep(2500);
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
    await sleep(300);
    const before = await p.evaluate(() => window.__deck3d.deck3dStatus());
    const ltBefore = before.crewActive.find(c => c.id === 'lt');
    ok(!ltBefore || ltBefore.model === 'lt', 'delayed crew_lt: Lt not built from fallback while crew_lt.glb is still loading ' + JSON.stringify(ltBefore || null));

    await p.waitForFunction(() => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus && window.__deck3d.deck3dStatus();
      const lt = s && s.crewActive.find(c => c.id === 'lt');
      return s && s.crewTemplates.includes('lt') && lt && lt.model === 'lt';
    }, null, { timeout: 20000 });
    const after = await p.evaluate(() => window.__deck3d.deck3dStatus().crewActive.find(c => c.id === 'lt'));
    ok(after && after.model === 'lt', 'delayed crew_lt: Lt ends on the v16 Lt model ' + JSON.stringify(after));
    ok(errs.length === 0, 'delayed crew_lt: 0 console/WebGL/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  await b.close();
  console.log(fails ? ('FAILED ' + fails + ' checks') : 'ALL DECK3D CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})();
