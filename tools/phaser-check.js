// Phaser range live UI + crew-spar registry + LOWs + spar true.webp guard.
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

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const net = { console: 0, failed: 0, errs: [] };
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`, mob = w < 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob, deviceScaleFactor: mob ? 2 : 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const reqs = [];
    p.on('console', m => { if (m.type() === 'error') { net.console++; net.errs.push(m.text()); } });
    p.on('pageerror', e => { net.console++; net.errs.push(e.message); });
    p.on('requestfailed', r => { net.failed++; net.errs.push('fail:' + r.url()); });
    p.on('request', r => { const u = r.url(); if (/story\/true\.webp|lt-phaser|fx-phaser/.test(u)) reqs.push(u); });
    await p.goto(BASE + '?reset=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(300);
    await p.evaluate(async () => {
      const G = __T.G; G.prog.story = G.prog.story || {}; G.prog.story.pilot = G.prog.story.pilot || {}; G.prog.story.pilot.done = true;
      G.prog.background = 'none'; G.prog.bgDone = true; G.prog.rations = 5000; G.prog.parts = 20; G.prog.fleetRep = 80;
      G.ship.nextFault = 1e9; G.sp.cap.decideT = 1e9; G.sp.ev.nextT = -1; G.sp.battle = null; G.sp.alert = null;
      window.__noSave = true; __T.PACE_RT.sessionT = 1e6; G.prog.rank = 2;
    });

    // ---- Flags: crewSparArt ON, phaserArt ON; hale spar sheet not staged ----
    const F = await p.evaluate(async () => {
      const { PROG } = await import('/js/progression.js');
      const LA = await import('/js/lt-act.js');
      const { CREW_SPAR_SHEETS, PHASER_SHEET } = await import('/js/data.js');
      return {
        crewSparArt: !!PROG.ltAct.crewSparArt, phaserArt: !!PROG.ltAct.phaserArt,
        muzzle: PHASER_SHEET.muzzle_px.down, sheet: PHASER_SHEET.img,
        guestWho: LA.guestSparWho('hale'),
      };
    });
    ok(F.crewSparArt && F.phaserArt && F.guestWho === null, `${tag} crewSparArt/phaserArt ON, missing spar falls back ` + J(F));
    ok(F.muzzle && F.muzzle[0] === 72 && F.sheet === 'lt-phaser-v1', `${tag} PHASER_SHEET muzzle contract ` + J({ muzzle: F.muzzle }));

    // ---- LIVE phaser UI: countdown drops, tap hits, end card, XP once ----
    const Live = await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js'), H = await import('/js/ui/lt-act.js'), G = __T.G;
      const { awardXP } = await import('/js/progression.js');
      G.lt.deck = 'gym'; G.lt.lift = null; G.lt.x = 0.45; G.lt.y = 0.5;
      LA.A().phaser = { d: '', n: 0 }; LA.A().session = null; LA.A().n.phasers = 0;
      const xp0 = G.prog.xp | 0;
      H.openPhaser();
      const title0 = document.getElementById('phaserTitle')?.textContent || '';
      const left0 = LA.phaserView()?.left;
      // Advance sim ~3s via tickLtSession path
      for (let i = 0; i < 60; i++) { LA.tickPhaserRange(0.05); }
      // Force UI refresh (sim would call phaserUI.refresh)
      H.refreshLtAct();
      const title1 = document.getElementById('phaserTitle')?.textContent || '';
      const left1 = LA.phaserView()?.left;
      // Ensure a target exists then tap it through the button
      const s = LA.A().session;
      if (s && s.phase === 'range' && !s.target) { s.target = { x: 50, y: 40, born: s.t }; }
      H.refreshLtAct();
      const btn = document.querySelector('#phaserArena .phaser-tgt');
      const br = btn && btn.getBoundingClientRect();
      const hits0 = LA.phaserView()?.hits | 0;
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 50));
      const hits1 = LA.phaserView()?.hits | 0;
      // Finish the bout
      for (let i = 0; i < 500; i++) {
        LA.tickPhaserRange(0.05);
        if (LA.A().session && LA.A().session.phase === 'done') break;
      }
      H.refreshLtAct();
      const endTitle = document.querySelector('#ltActChat h3')?.textContent || '';
      const endBody = document.querySelector('#ltActChat .mline')?.textContent || '';
      const doneBtn = document.querySelector('#ltActChat [data-ltact-phaser-done], #ltActChat [data-ltact-ans]');
      const xpMid = G.prog.xp | 0;
      // Close via Done
      if (doneBtn) doneBtn.click();
      await new Promise(r => setTimeout(r, 30));
      const xp1 = G.prog.xp | 0;
      const closed = !LA.A().session;
      // XP must not double on second finish
      LA.A().session = { kind: 'phaser', phase: 'done', summary: 'x', xpPaid: 4, hits: 4 };
      const again = LA.answerPhaser();
      const xp2 = G.prog.xp | 0;
      return {
        title0, title1, left0, left1, countdownDrop: left1 < left0,
        tap44: !!(br && br.width >= 43.5), hitRegistered: hits1 === hits0 + 1,
        endTitle, endBody, hasDone: !!doneBtn, closed,
        xpGain: xpMid - xp0, xpAfterClose: xp1 - xp0, xpStable: xp2 === xp1,
        paidOnce: (xpMid - xp0) >= 3 && (xpMid - xp0) <= 5,
      };
    });
    ok(Live.countdownDrop && Live.left1 < Live.left0, `${tag} countdown decreases ` + J({ left0: Live.left0, left1: Live.left1, t0: Live.title0, t1: Live.title1 }));
    ok(Live.tap44 && Live.hitRegistered, `${tag} tap registers hit ` + J({ hits: Live.hitRegistered, tap44: Live.tap44 }));
    ok(/DONE/i.test(Live.endTitle) && /Phaser range|hit/i.test(Live.endBody) && Live.hasDone,
      `${tag} end card shows ` + J({ endTitle: Live.endTitle, endBody: Live.endBody }));
    ok(Live.closed && Live.paidOnce && Live.xpStable, `${tag} XP paid once + Done closes ` + J(Live));

    // ---- mid-fire: draw→aim→fire, deck-muzzle beam, hit text, toast vs LEAVE RANGE ----
    const Fire = await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js'), H = await import('/js/ui/lt-act.js'), G = __T.G;
      const { toast } = await import('/js/bus.js');
      const { PHASER_SHEET, DW, DH, FIG_H, LT2_STAND_H } = await import('/js/data.js');
      const { cam, deckWorldToClient, drawDeck } = await import('/js/render/deck.js');
      G.lt.deck = 'gym'; G.lt.lift = null; G.lt.x = 0.45; G.lt.y = 0.55; G.lt.dir = 'up';
      LA.A().phaser = { d: '', n: 0 }; LA.A().session = null;
      const cv = document.getElementById('deck');
      if (cv && cam) { cam.snap = true; try { drawDeck(cv.getContext('2d'), 0, 0); } catch (e) {} }
      H.openPhaser();
      const pose0 = LA.A().session && LA.A().session.pose;
      const note0 = document.getElementById('phaserNote')?.textContent || '';
      for (let i = 0; i < 3; i++) LA.tickPhaserRange(0.05);
      const poseEarly = LA.A().session && LA.A().session.pose;
      while ((LA.A().session?.t || 0) < 0.6) LA.tickPhaserRange(0.05);
      H.refreshLtAct();
      const poseAim = LA.A().session && LA.A().session.pose;
      const s = LA.A().session;
      if (s) { s.target = { x: 68, y: 32, born: s.t || 0 }; s.art = true; }
      H.refreshLtAct();
      toast('New quarters', 'info');
      const leave = document.querySelector('#ltActChat [data-ltact-dismiss]');
      const leaveR = leave && leave.getBoundingClientRect();
      const toastRs = [...document.querySelectorAll('#toasts .toast')].map(t => t.getBoundingClientRect());
      const overlaps = (a, b) => !!(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
      const toastOverlap = !!(leaveR && toastRs.some(t => t.width && overlaps(t, leaveR)));
      const rangeClass = document.body.classList.contains('phaser-range');
      const btn = document.querySelector('#phaserArena .phaser-tgt');
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 80));
      const poseFire = LA.A().session && LA.A().session.pose;
      const note1 = document.getElementById('phaserNote')?.textContent || '';
      const beam = document.querySelector('#phaserFxLayer .phaser-beam') || document.querySelector('.phaser-beam');
      const hit = document.querySelector('#phaserFxLayer .phaser-hit') || document.querySelector('.phaser-hit');
      const L = G.lt;
      const dir = L.dir || 'down';
      const m = PHASER_SHEET.muzzle_px[dir];
      const C = PHASER_SHEET.cell;
      const sc = FIG_H / LT2_STAND_H;
      const expect = deckWorldToClient(L.x * DW + (m[0] - C.ax) * sc, L.y * DH + (m[1] - C.ay) * sc);
      const ox = beam ? +beam.dataset.ox : NaN, oy = beam ? +beam.dataset.oy : NaN;
      const dist = (beam && Number.isFinite(ox)) ? Math.hypot(ox - expect.x, oy - expect.y) : 999;
      const arena = document.getElementById('phaserArena');
      const ar = arena && arena.getBoundingClientRect();
      const inArena = !!(ar && Number.isFinite(ox) && ox >= ar.left && ox <= ar.right && oy >= ar.top && oy <= ar.bottom);
      return {
        pose0, poseEarly, poseAim, poseFire,
        beam: !!beam, hit: !!hit, dist, inArena, dir, expect, origin: { x: ox, y: oy },
        note0, note1, toastOverlap, rangeClass,
      };
    });
    ok(Fire.pose0 === 'draw' && Fire.poseEarly === 'draw' && Fire.poseAim === 'aim' && Fire.poseFire === 'fire',
      `${tag} draw comes before aim, then fire ` + J({ pose0: Fire.pose0, early: Fire.poseEarly, aim: Fire.poseAim, fire: Fire.poseFire }));
    ok(Fire.beam && Fire.hit && Fire.dist <= 6 && !Fire.inArena,
      `${tag} beam origin at deck Lt muzzle ` + J({ dist: Fire.dist, inArena: Fire.inArena, dir: Fire.dir, origin: Fire.origin, expect: Fire.expect }));
    ok(Fire.rangeClass && Fire.toastOverlap === false,
      `${tag} toast does not overlap LEAVE RANGE ` + J({ rangeClass: Fire.rangeClass, toastOverlap: Fire.toastOverlap }));
    ok(/0 hits/.test(Fire.note0) && /1 hit(?!s)/.test(Fire.note1),
      `${tag} hit text 0 hits / 1 hit ` + J({ note0: Fire.note0, note1: Fire.note1 }));
    if (SHOTS) {
      // Re-flash so the beam is still on screen for the shot
      await p.evaluate(async () => {
        const LA = await import('/js/lt-act.js'), H = await import('/js/ui/lt-act.js');
        const s = LA.A().session;
        if (s && s.phase === 'range') {
          s.target = { x: 68, y: 32, born: s.t || 0 };
          H.refreshLtAct();
          const btn = document.querySelector('#phaserArena .phaser-tgt');
          if (btn) btn.click();
        }
        await new Promise(r => setTimeout(r, 60));
      });
      await p.screenshot({ path: `${OUT}phaser-emitter-${tag}.png` });
      await p.screenshot({ path: `${OUT}phaser-art-on-${tag}.png` });
    }
    await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js');
      if (LA.A().session) { LA.A().session.phase = 'done'; LA.A().session = null; }
      const m = document.getElementById('ltActChat'); if (m) m.hidden = true;
    });

    // ---- away listening-post 'Stun the node' beat ----
    const Away = await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js'), H = await import('/js/ui/lt-act.js'), G = __T.G;
      const today = (await import('/js/progression.js')).localDate();
      G.sp.location = 'ds9'; G.sp.travel = null; G.sp.battle = null; G.sp.alert = null;
      LA.A().away = { d: today, n: 0, invite: { rolls: { hale: true }, nos: 0, guest: 'hale' }, mission: null };
      LA.A().session = null;
      const start = LA.startAway('listen');
      const a0 = LA.answerAway(0); // first beat → stun node
      H.refreshLtAct();
      const stun = document.querySelector('#ltActChat [data-phaser-fx]');
      if (stun) stun.click();
      await new Promise(r => setTimeout(r, 90));
      return {
        startOk: !!(start && start.ok),
        art: start && start.art,
        hasStun: !!stun,
        beam: !!document.querySelector('#ltActChat .phaser-beam'),
        hit: !!document.querySelector('#ltActChat .phaser-hit'),
      };
    });
    ok(Away.startOk && Away.hasStun && Away.beam && Away.hit,
      `${tag} away stun-node FX ` + J(Away));
    if (SHOTS) await p.screenshot({ path: `${OUT}phaser-art-on-away-${tag}.png` });
    await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js'); LA.A().session = null;
      const m = document.getElementById('ltActChat'); if (m) m.hidden = true;
    });

    // ---- sparArt ON must NOT request story/true.webp ----
    const Spar = await p.evaluate(async () => {
      const LA = await import('/js/lt-act.js'), H = await import('/js/ui/lt-act.js'), G = __T.G;
      const { PROG } = await import('/js/progression.js');
      PROG.ltAct.sparArt = true;
      G.lt.deck = 'gym'; G.lt.lift = null;
      LA.A().spar = { d: '', n: 0, invite: { rolls: { hale: true }, nos: 0, guest: 'hale' } };
      LA.A().session = null;
      const chat = document.getElementById('ltActChat');
      if (chat) { chat.innerHTML = ''; chat.hidden = true; }
      const r = LA.startSpar('hale');
      if (r && r.approaching) {
        LA.A().session.phase = 'chat'; LA.A().session.mode = 'near'; LA.A().session.art = true;
        LA.A().session.pose = 'punch';
      }
      H.refreshLtAct();
      const v = LA.sparView();
      const still = document.querySelector('#ltActChat:not([hidden]) .ltact-still');
      const img = still && still.querySelector('img');
      return {
        artField: v && v.art, sparArt: v && v.sparArt, hasStill: !!still,
        imgSrc: img ? img.getAttribute('src') : null,
      };
    });
    ok(Spar.artField == null && !Spar.hasStill && !Spar.imgSrc,
      `${tag} spar chat no story still / no true.webp ` + J(Spar));
    const badReq = reqs.filter(u => /story\/true\.webp/.test(u));
    ok(badReq.length === 0, `${tag} netwatch no true.webp ` + J(badReq));
    // restore sparArt (was already true in PROG defaults for Wave C — leave true)
    if (SHOTS) await p.screenshot({ path: `${OUT}spar-crew-pin-${tag}.png` });

    // ---- shipped phaser assets requested from assets/ and must 200 ----
    const phaserReqs = reqs.filter(u => /\/assets\/(lt-phaser-v1\.webp|fx-phaser-beam\.png|fx-phaser-hit\.png)/.test(u));
    ok(phaserReqs.length >= 3, `${tag} shipped phaser assets requested ` + J(phaserReqs));
    const Loaded = await p.evaluate(async () => {
      const { IMG } = await import('/js/assets.js');
      const { PHASER_SHEET } = await import('/js/data.js');
      const LA = await import('/js/lt-act.js');
      return {
        sheet: !!(IMG[PHASER_SHEET.img] && IMG[PHASER_SHEET.img].width === 640),
        beam: !!(IMG[PHASER_SHEET.beam] && IMG[PHASER_SHEET.beam].width === 512),
        hit: !!(IMG[PHASER_SHEET.hit] && IMG[PHASER_SHEET.hit].width === 288),
        framed: LA.ensureLtPhaserFrames(),
      };
    });
    ok(Loaded.sheet && Loaded.beam && Loaded.hit && Loaded.framed, `${tag} phaser art loaded ` + J(Loaded));

    // LOWs smoke (quest pill + away abort) — keep brief
    const Low = await p.evaluate(async () => {
      const G = __T.G, LA = await import('/js/lt-act.js'), H = await import('/js/ui/hud.js');
      const errs = [];
      window.onerror = (m) => { errs.push(String(m)); return true; };
      G.prog.opinions = G.prog.opinions || {}; G.prog.opinions.diallo = 50;
      LA.A().quest = { active: null, done: {}, offer: null };
      LA.acceptQuest('diallo_array'); G.ship.faults = {}; G.lt.deck = 'lounge';
      H.updateHud(); LA.answerQuest(0); G.lt.deck = 'bridge'; H.updateHud();
      const pill = document.getElementById('alertPill')?.textContent || '';
      const today = (await import('/js/progression.js')).localDate();
      LA.A().away = { d: today, n: 0, invite: { rolls: { hale: true }, nos: 0, guest: 'hale' }, mission: null };
      G.sp.location = 'ds9'; G.sp.travel = null;
      LA.startAway('listen');
      G.sp.travel = { dest: 'convoy', t: 1, dur: 600, from: 'ds9' };
      LA.tickLtAct();
      G.sp.travel = null;
      return { nameErrs: errs.filter(e => /reading 'name'/.test(e)).length, pill, aborted: !LA.A().session };
    });
    ok(Low.nameErrs === 0 && Low.aborted, `${tag} LOWs quest+abort ` + J(Low));
    if (SHOTS) await p.screenshot({ path: `${OUT}lows-quest-pill-${tag}.png` });

    await ctx.close();
  }

  console.log(fails ? `FAILS ${fails}` : `PASS · phaser-check · 3 sizes`);
  console.log(`NETWATCH console=${net.console} failed=${net.failed}`, J(net.errs.slice(0, 8)));
  await b.close();
  process.exit(fails || net.console || net.failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
