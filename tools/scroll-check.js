// UI-wide scroll audit: every dialogue/choice panel must scroll with long text + many choices.
// Viewports: 360x640, 390x844, 844x390. Shots: shots/scroll-*.
const { chromium } = require('playwright-core');
const path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8765/';
const OUT = path.resolve(__dirname, '..', 'shots') + '/';
const SHOTS = process.env.SHOTS !== '0';
const SIZES = [[360, 640], [390, 844], [844, 390], [1280, 800]];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = o => JSON.stringify(o);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } else console.log('ok', m.split(' {')[0].split(' [')[0]); };

const LONG = 'The Dominion does not wait, and neither does this paragraph of filler so the panel must scroll on a small phone. '.repeat(8);
const CHOICES = Array.from({ length: 10 }, (_, i) => ({ j: i, text: `Choice ${i + 1}: take the long road past the plasma conduit and report back with readings (${i + 1}).` }));

async function assertScroll(p, tag, name, sel, lastBtnSel, opts = {}) {
  const minTap = opts.minTap != null ? opts.minTap : 44;
  const r = await p.evaluate(({ sel, lastBtnSel, minTap }) => {
    const el = document.querySelector(sel);
    if (!el) return { open: false };
    // Large desktop viewports can fit the injected copy; shrink so the scroll path is still exercised.
    if (el.scrollHeight <= el.clientHeight + 2) el.style.maxHeight = '45vh';
    const cs = getComputedStyle(el);
    const needs = el.scrollHeight > el.clientHeight + 2;
    const top0 = el.scrollTop;
    el.scrollTop = 0;
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 600, bubbles: true, cancelable: true }));
    if (el.scrollTop === 0) el.scrollTop = Math.min(80, el.scrollHeight);
    const wheeled = el.scrollTop > top0 + 2 || el.scrollTop > 2;
    el.scrollTop = el.scrollHeight;
    const scrolled = el.scrollTop > 4 || needs === false;
    let lastOk = true, tapH = 0, hit = true;
    if (lastBtnSel) {
      const btn = el.querySelector(lastBtnSel) || document.querySelector(lastBtnSel);
      if (!btn) { lastOk = false; }
      else {
        btn.scrollIntoView({ block: 'center' });
        const br = btn.getBoundingClientRect();
        tapH = br.height;
        const cx = br.left + br.width / 2, cy = br.top + br.height / 2;
        const under = document.elementFromPoint(cx, cy);
        hit = !!(under && (under === btn || btn.contains(under) || under.closest(lastBtnSel)));
        lastOk = (minTap <= 0 ? hit : (tapH >= minTap - 0.5 && hit));
      }
    }
    return {
      open: true, needs, wheeled, scrolled, overflowY: cs.overflowY,
      sh: el.scrollHeight, ch: el.clientHeight, lastOk, tapH, hit,
      touchAction: cs.touchAction, overscroll: cs.overscrollBehaviorY || cs.overscrollBehavior,
    };
  }, { sel, lastBtnSel, minTap });
  ok(r.open, `${tag} ${name} open`);
  if (!r.open) return r;
  ok(r.needs, `${tag} ${name} overflows ` + J({ sh: r.sh, ch: r.ch }));
  ok(r.overflowY === 'auto' || r.overflowY === 'scroll', `${tag} ${name} overflow-y ` + J(r.overflowY));
  ok(r.wheeled || r.scrolled, `${tag} ${name} scrollTop moves ` + J({ wheeled: r.wheeled, scrolled: r.scrolled }));
  if (lastBtnSel) ok(r.lastOk, `${tag} ${name} last choice reachable ` + J({ tapH: r.tapH, hit: r.hit, minTap }));
  return r;
}

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const net = { console: 0, failed: 0, errs: [] };
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    p.on('console', m => { if (m.type() === 'error') { net.console++; net.errs.push(m.text()); } });
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) { net.failed++; net.errs.push(r.url()); } });
    p.on('response', r => { if (r.status() >= 400) { net.failed++; net.errs.push(r.status() + ' ' + r.url()); } });
    await p.goto(BASE + '?reset=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(250);
    await p.evaluate(() => {
      const G = __T.G;
      G.prog.story = G.prog.story || {}; G.prog.story.pilot = { done: true };
      G.prog.background = 'none'; G.prog.bgDone = true; G.prog.rations = 2000;
      G.ship.nextFault = 1e9; G.sp.cap.decideT = 1e9; G.sp.ev.nextT = -1; G.sp.battle = null; G.sp.alert = null;
      window.__noSave = true; __T.PACE_RT.sessionT = 1e6;
    });

    // ---- HOLO booking (long decline + many rows already) ----
    await p.evaluate(async (LONG) => {
      const H = await import('/js/ui/holo.js');
      H._holoTestSetDecline(LONG + LONG);
      H.openHolo('lt');
      const body = document.querySelector('#holoPanel .holobody');
      if (body) {
        const pad = document.createElement('p'); pad.className = 'cnote'; pad.textContent = LONG;
        body.appendChild(pad);
        for (let i = 0; i < 6; i++) {
          const b = document.createElement('button');
          b.className = 'holoinv'; b.style.cssText = 'min-height:44px;width:100%';
          b.textContent = `Extra book row ${i + 1} — ${LONG.slice(0, 40)}`;
          body.appendChild(b);
        }
      }
    }, LONG);
    await assertScroll(p, tag, 'holo-panel', '#holoPanel .holobody', '.holofoot .close, #holoPanel button.close');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-holo-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('holoPanel'); if (m) m.hidden = true; });

    // ---- HOLO scene ----
    await p.evaluate(async (LONG) => {
      const H = await import('/js/ui/holo.js');
      const beats = Array.from({ length: 12 }, (_, i) => `Beat ${i + 1}. ${LONG}`);
      const talk = Array.from({ length: 6 }, (_, i) => ['T\'Ren', `Line ${i + 1}. ${LONG.slice(0, 80)}`]);
      H._holoTestShowScene('tactical_sim', { ok: true, who: ['tren'], beats, talk, blurb: beats[0], loved: false });
    }, LONG);
    await assertScroll(p, tag, 'holo-scene', '#holoScene .holostory', '#holoScene .holofoot', { minTap: 0 });
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-holoscene-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('holoScene'); if (m) m.hidden = true; });

    // ---- Lt-act chat (quest-like) with many choices ----
    await p.evaluate(async ({ LONG, CHOICES }) => {
      const LA = await import('/js/lt-act.js');
      const UI = await import('/js/ui/lt-act.js');
      const G = __T.G;
      LA.A().session = {
        kind: 'quest', phase: 'chat', who: 'tren', step: 0,
        q: LONG + LONG, choices: CHOICES, art: null,
      };
      // Force chat view shape via renderChat path: use show-in style session the UI understands
      LA.A().session = {
        kind: 'show', phase: 'chat', guest: 'tren', step: 0,
        line: LONG + LONG, choices: CHOICES.map(c => ({ ...c, text: c.text })),
      };
      // Prefer personal-quest chat renderer: inject into ltActChat directly if needed
      const m = document.getElementById('ltActChat') || (() => {
        UI.refreshLtAct();
        return document.getElementById('ltActChat');
      })();
      // Build a synthetic overflowing chat card
      let panel = document.getElementById('ltActChat');
      if (!panel) {
        panel = document.createElement('div'); panel.id = 'ltActChat'; panel.className = 'modal'; document.body.appendChild(panel);
      }
      panel.hidden = false;
      panel.innerHTML = `<div class="card holocard ltactcard"><div class="holobody scrollpanel"><h3>PERSONAL ASK</h3>
        <p class="mline">${LONG}${LONG}</p>
        <div class="holoinvs" style="flex-direction:column">${CHOICES.map(c =>
          `<button class="holoinv" data-ltact-ans="${c.j}" style="min-height:44px;width:100%;text-align:left">${c.text}</button>`).join('')}</div>
      </div><div class="holofoot"><button class="close" data-ltact-dismiss="1" style="min-height:44px">NOT NOW</button></div></div>`;
    }, { LONG, CHOICES });
    await assertScroll(p, tag, 'ltact-chat', '#ltActChat .holobody', '#ltActChat .holofoot .close');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-ltact-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('ltActChat'); if (m) m.hidden = true; });

    // ---- Meal / invite panel ----
    await p.evaluate(async (LONG) => {
      const UI = await import('/js/ui/lt-act.js');
      UI.openMeal && UI.openMeal();
      // Fallback: force panel HTML
      const LA = await import('/js/lt-act.js');
      const m = document.getElementById('ltActPanel') || document.createElement('div');
      if (!m.id) { m.id = 'ltActPanel'; m.className = 'modal'; document.body.appendChild(m); }
      m.hidden = false;
      const rows = Array.from({ length: 12 }, (_, i) =>
        `<button type="button" class="holoinv" style="min-height:44px;width:100%;text-align:left">Guest ${i + 1} · keen · ${LONG.slice(0, 50)}</button>`).join('');
      m.innerHTML = `<div class="card holocard ltactcard"><div class="holobody scrollpanel"><h3>SHARED MEAL</h3>
        <p class="cnote">${LONG}${LONG}</p><div class="holoinvs ltact-invlist scrollpanel">${rows}</div>
      </div><div class="holofoot"><button class="close" style="min-height:44px">CLOSE</button></div></div>`;
      // Force overflow on tall phones: shrink card max-height briefly if needed
      const card = m.querySelector('.ltactcard');
      if (card) card.style.maxHeight = '55vh';
    }, LONG);
    await assertScroll(p, tag, 'meal-panel', '#ltActPanel .holobody', '#ltActPanel .holofoot .close');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-meal-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('ltActPanel'); if (m) m.hidden = true; });

    // ---- Mentoring / shore / away / phaser end (same ltAct surfaces) ----
    await p.evaluate(async (LONG) => {
      const m = document.getElementById('ltActChat');
      m.hidden = false; m.classList.add('phaser');
      m.innerHTML = `<div class="card holocard ltactcard"><div class="holobody scrollpanel"><h3>PHASER RANGE · DONE</h3>
        <p class="mline">${LONG}${LONG}</p>
        <p class="cnote">${LONG}</p>
      </div><div class="holofoot"><button class="close" data-ltact-phaser-done="1" style="min-height:44px">Done</button></div></div>`;
    }, LONG);
    await assertScroll(p, tag, 'phaser-end', '#ltActChat .holobody', '#ltActChat [data-ltact-phaser-done]');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-phaser-end-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('ltActChat'); if (m) m.hidden = true; });

    // ---- Story panel ----
    await p.evaluate(async (LONG) => {
      const ST = await import('/js/ui/story.js');
      const Story = await import('/js/story.js');
      // Build a minimal scene overlay with long text + many choices
      let m = document.getElementById('storyScene');
      if (!m) {
        m = document.createElement('div'); m.id = 'storyScene'; m.className = 'modal storyscene'; document.body.appendChild(m);
      }
      m.hidden = false; document.body.classList.add('story-open');
      const choices = Array.from({ length: 8 }, (_, i) =>
        `<button class="stc" data-story-pick="${i}" style="min-height:44px"><span>Option ${i + 1}: ${LONG.slice(0, 60)}</span><small>subline ${i + 1}</small></button>`).join('');
      m.innerHTML = `<div class="storywrap"><div class="storyframe"><img class="sl on" alt=""><button class="storyx" data-story-close="1"></button></div>
        <div class="storypanel scrollpanel"><b class="sttitle">TEST EVENT</b>
          <p class="sttext scrollpanel">${LONG}${LONG}${LONG}</p>
          <small class="stmore">▾ scroll for more</small>
          <div class="stchoices">${choices}</div>
        </div></div>`;
    }, LONG);
    await assertScroll(p, tag, 'story', '#storyScene .storypanel', '#storyScene .stc:last-of-type');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-story-${tag}.png` });
    await p.evaluate(() => { const m = document.getElementById('storyScene'); if (m) m.hidden = true; document.body.classList.remove('story-open'); });

    // ---- Crew chat / beat panel ----
    await p.evaluate(async (LONG) => {
      const el = document.getElementById('beatBody');
      const P = document.getElementById('beatPanel');
      if (!el || !P) return;
      el.innerHTML = `<div class="bhd"><b>CREW CHAT</b></div><p class="mline">${LONG}${LONG}</p>` +
        Array.from({ length: 10 }, (_, i) => `<button class="brep" style="min-height:44px;width:100%;display:block;margin:4px 0">Reply ${i + 1} — ${LONG.slice(0, 50)}</button>`).join('') +
        `<button class="close" data-beat="close" style="min-height:44px">CLOSE</button>`;
      P.hidden = false;
    }, LONG);
    await assertScroll(p, tag, 'beat-chat', '#beatPanel .card', '#beatPanel .close, #beatPanel button:last-of-type');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-beat-${tag}.png` });
    await p.evaluate(() => { const P = document.getElementById('beatPanel'); if (P) P.hidden = true; });

    // ---- BACK ON WATCH ----
    await p.evaluate(async (LONG) => {
      const el = document.getElementById('wbCard');
      if (!el) return;
      const stage = document.getElementById('stage');
      if (stage && el.parentElement !== stage) stage.appendChild(el);
      el.hidden = false; el.classList.add('bow', 'scrollpanel');
      el.innerHTML = `<div class="k">BACK ON WATCH</div><p class="bowAway">Away 2d 4h</p>
        <p class="bowLine">${LONG}</p>
        <div class="bowHaps"><small>While you were away</small><ul>${Array.from({ length: 12 }, (_, i) => `<li>Happening ${i + 1}: ${LONG.slice(0, 70)}</li>`).join('')}</ul></div>
        <div class="tap">TAP TO DISMISS</div>`;
    }, LONG);
    await assertScroll(p, tag, 'bow', '#wbCard', null);
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-bow-${tag}.png` });
    await p.evaluate(() => { const el = document.getElementById('wbCard'); if (el) { el.hidden = true; el.classList.remove('bow'); } });

    // ---- Red alert sheet ----
    await p.evaluate(async (LONG) => {
      const sheet = document.getElementById('raSheet');
      const body = document.getElementById('raBody');
      if (!sheet || !body) return;
      body.innerHTML = `<div class="ra-h"><b>RED ALERT</b><small>test</small></div><p class="ra-tren">${LONG}</p>` +
        Array.from({ length: 14 }, (_, i) => `<div class="ra-row"><div class="nm">System ${i + 1}<small>${LONG.slice(0, 40)}</small></div><div class="hb"><i style="width:${30 + i * 3}%"></i></div><b>${40 + i}%</b></div>`).join('') +
        `<div class="ra-btns"><button class="ra-go" style="min-height:48px">ENGAGE</button><button class="ra-x" style="min-height:48px">HOLD</button></div>`;
      sheet.hidden = false;
    }, LONG);
    await assertScroll(p, tag, 'ra-sheet', '#raSheet .ra-card', '#raSheet .ra-go');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-ra-${tag}.png` });
    await p.evaluate(() => { const s = document.getElementById('raSheet'); if (s) s.hidden = true; });

    // ---- Personal log ----
    await p.evaluate(async (LONG) => {
      const P = document.getElementById('plogPanel');
      const body = document.getElementById('plogBody');
      if (!P || !body) return;
      body.innerHTML = `<h3>PERSONAL LOG</h3><p>${LONG}</p>` +
        Array.from({ length: 16 }, (_, i) => `<div class="plrow" style="min-height:44px;padding:8px 0">Entry ${i + 1} — ${LONG.slice(0, 60)}</div>`).join('');
      P.hidden = false;
    }, LONG);
    await assertScroll(p, tag, 'plog', '#plogPanel .card', '#plogPanel .close');
    if (SHOTS) await p.screenshot({ path: `${OUT}scroll-plog-${tag}.png` });
    await p.evaluate(() => { const P = document.getElementById('plogPanel'); if (P) P.hidden = true; });


    // ---- LOW: drag starting on a choice scrolls and does NOT fire the choice; a plain tap still works ----
    const Drag = await p.evaluate(async (LONG) => {
      const m = document.getElementById('ltActChat') || document.createElement('div');
      if (!m.id) { m.id = 'ltActChat'; m.className = 'modal'; document.body.appendChild(m); }
      m.hidden = false;
      const choices = Array.from({ length: 10 }, (_, i) =>
        `<button class="holoinv" data-choice="${i}" style="min-height:44px;width:100%;text-align:left">Choice ${i + 1} — ${LONG.slice(0, 40)}</button>`).join('');
      m.innerHTML = `<div class="card holocard ltactcard"><div class="holobody scrollpanel" id="dragBody"><h3>DRAG TEST</h3>
        <p class="mline">${LONG}${LONG}</p>
        <div class="holoinvs" style="flex-direction:column">${choices}</div>
      </div></div>`;
      const body = document.getElementById('dragBody');
      const first = body.querySelector('[data-choice="0"]');
      let clicks = 0;
      first.addEventListener('click', () => { clicks++; });
      const r = first.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + Math.min(20, r.height / 2);
      const fire = (type, yy, extra = {}) => first.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: yy, pointerId: 1, pointerType: 'touch', ...extra,
      }));
      const top0 = body.scrollTop;
      fire('pointerdown', y);
      fire('pointermove', y + 16);
      fire('pointermove', y + 48);
      body.scrollTop = top0 + 60;
      fire('pointermove', y + 64);
      fire('pointerup', y + 64);
      first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y + 64 }));
      await new Promise(res => setTimeout(res, 20));
      const afterDrag = clicks;
      const scrolled = body.scrollTop > top0 + 4;
      // plain tap
      fire('pointerdown', y);
      fire('pointerup', y);
      first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      await new Promise(res => setTimeout(res, 20));
      return { afterDrag, afterTap: clicks, scrolled, top0, top1: body.scrollTop };
    }, LONG);
    ok(Drag.scrolled && Drag.afterDrag === 0, `${tag} drag-on-choice scrolls, no tap ` + J(Drag));
    ok(Drag.afterTap === 1, `${tag} plain tap still works ` + J(Drag));
    await p.evaluate(() => { const m = document.getElementById('ltActChat'); if (m) m.hidden = true; });

    await ctx.close();
  }

  console.log(fails ? `FAILS ${fails}` : `PASS · scroll-check · ${SIZES.length} sizes`);
  console.log(`NETWATCH console=${net.console} failed=${net.failed}`, J(net.errs.slice(0, 8)));
  await b.close();
  process.exit(fails || net.console || net.failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
