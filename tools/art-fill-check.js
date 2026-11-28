// 2026-11-28 art fill: crew light batch A (walk/talk/eat/punch+block) at 2x + staged stills, no 404s.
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
    const tag = `${w}x${h}`, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const bad = [];
    p.on('console', m => { if (m.type() === 'error') { net.console++; net.errs.push(m.text()); } });
    p.on('pageerror', e => { net.console++; net.errs.push(e.message); });
    p.on('requestfailed', r => { const f = r.failure() && r.failure().errorText; if (!/ERR_ABORTED/.test(f || '')) { net.failed++; net.errs.push('fail:' + r.url()); } });
    p.on('response', r => { if (r.status() >= 400) { net.failed++; bad.push(r.status() + ' ' + r.url()); net.errs.push(r.status() + ' ' + r.url()); } });
    await p.goto(BASE + '?reset=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await sleep(200);

    const Info = await p.evaluate(async () => {
      const { PROG } = await import('/js/progression.js');
      const { IMG } = await import('/js/assets.js');
      const { CHAR_FRAMES, OWN_SHEETS, LT2_STAND_H, CREW_SPAR_SHEETS, DIR_SCALE } = await import('/js/data.js');
      const LA = await import('/js/lt-act.js');
      const H = 384;
      const crew = ['diallo', 'kovac', 'grevv'].map(id => {
        const F = CHAR_FRAMES[id] || {};
        const imgKey = id + '-light-v1';
        const im = IMG[imgKey];
        const row = { walk: 0, talk: 3, eat: 6, punch: 9, block: 12 };
        const acts = {};
        for (const [act, r0] of Object.entries(row)) {
          const fr = F[act] && F[act].down;
          const scale = (DIR_SCALE[imgKey] && DIR_SCALE[imgKey][act] && DIR_SCALE[imgKey][act].down) || 1;
          const refH = LT2_STAND_H / scale;
          acts[act] = !!(fr && fr[0] && fr[0].img === imgKey
            && fr[0].y === r0 * H && fr[1].y === (r0 + 1) * H && fr[2].y === (r0 + 2) * H
            && fr[0].ax === 80 && fr[0].ay === 376 && Math.abs(fr[0].refH - refH) < 0.02);
        }
        return {
          id, own: OWN_SHEETS[id], sparKey: CREW_SPAR_SHEETS[id],
          img: !!(im && im.width === 640 && im.height === 5760),
          guest: LA.guestSparWho(id),
          genericBody: !!(F.walk && F.walk.down && F.walk.down[0] && /crew-(fe)?male-v1/.test(F.walk.down[0].img)),
          ...acts,
        };
      });
      return {
        flags: {
          phaserArt: !!PROG.ltAct.phaserArt,
          crewSparArt: !!PROG.ltAct.crewSparArt,
          awayArt: !!PROG.ltAct.awayArt,
          ds9Art: !!PROG.ltAct.ds9Art,
          questsArt: !!PROG.ltAct.questsArt,
        },
        staged: [...LA.STAGED_STILLS],
        temple: LA.shoreArtKey('temple'),
        listen: LA.awayArtKey('listen'),
        supply: LA.awayArtKey('supply'),
        courtesy: LA.awayArtKey('courtesy'),
        crew,
        haleSpar: LA.guestSparWho('hale'),
      };
    });
    ok(Info.flags.phaserArt && Info.flags.crewSparArt && Info.flags.awayArt && Info.flags.ds9Art && !Info.flags.questsArt,
      `${tag} flags ON (questsArt OFF, no quest stills) ` + J(Info.flags));
    ok(Info.temple === 'story_promenade' && Info.listen === 'story_generic_space',
      `${tag} missing stills reuse, no artNew request ` + J({ temple: Info.temple, listen: Info.listen, supply: Info.supply, courtesy: Info.courtesy }));
    ok(Info.crew.every(c => c.img && c.walk && c.talk && c.eat && c.punch && c.block && !c.genericBody && c.guest === c.id && c.sparKey === c.id + '-light-v1'),
      `${tag} light sheets walk/talk/eat/spar, no generic body ` + J(Info.crew));
    ok(Info.haleSpar == null, `${tag} hale still falls back (no personal spar sheet) ` + J({ hale: Info.haleSpar }));

    // 2x render: one overlay per action (all three crew), shot as crew-light-{act}-{size}.png
    const acts = [
      { name: 'walk', act: 'walk', fi: 0 },
      { name: 'talk', act: 'talk', fi: 0 },
      { name: 'eat', act: 'eat', fi: 0 },
      { name: 'spar', act: 'punch', fi: 1 }, // punchM mid-swing
    ];
    for (const A of acts) {
      await p.evaluate(() => {
        const prev = document.getElementById('artFillStage'); if (prev) prev.remove();
        const box = document.createElement('div');
        box.id = 'artFillStage';
        box.style.cssText = 'position:fixed;inset:0;z-index:80;background:#0a1220;display:flex;align-items:flex-end;justify-content:space-around;padding:8px;pointer-events:none';
        document.body.appendChild(box);
      });
      const Drawn = await p.evaluate(async ({ act, fi, name }) => {
        const { IMG } = await import('/js/assets.js');
        const { CHAR_FRAMES } = await import('/js/data.js');
        const box = document.getElementById('artFillStage');
        const out = {};
        for (const id of ['diallo', 'kovac', 'grevv']) {
          const fr = CHAR_FRAMES[id][act].down[fi];
          const im = IMG[fr.img];
          const c = document.createElement('canvas');
          c.width = fr.w * 2; c.height = fr.h * 2;
          const disp = Math.min(fr.w, Math.floor((window.innerWidth - 32) / 3) - 8);
          c.style.cssText = 'width:' + disp + 'px;height:' + Math.round(fr.h * disp / fr.w) + 'px;image-rendering:pixelated';
          const ctx = c.getContext('2d');
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(im, fr.x, fr.y, fr.w, fr.h, 0, 0, fr.w * 2, fr.h * 2);
          const lab = document.createElement('div');
          lab.style.cssText = 'display:flex;flex-direction:column;align-items:center;color:#cfe6ff;font:12px sans-serif';
          lab.innerHTML = '<canvas></canvas><span></span>';
          lab.querySelector('canvas').replaceWith(c);
          lab.querySelector('span').textContent = id + ' ' + name + ' ×2';
          box.appendChild(lab);
          out[id] = { w: c.width, h: c.height, drawn: !!(im && im.width), y: fr.y, img: fr.img };
        }
        return out;
      }, A);
      ok(Object.values(Drawn).every(d => d.w === 320 && d.h === 768 && d.drawn),
        `${tag} ${A.name} 2x canvases ` + J(Drawn));
      if (SHOTS) await p.screenshot({ path: `${OUT}crew-light-${A.name}-${tag}.png` });
    }
    await p.evaluate(() => { const el = document.getElementById('artFillStage'); if (el) el.remove(); });

    // Grevv talk vs idle (walkM) at the game scale, same feet — no jump
    const Grevv = await p.evaluate(async () => {
      const { IMG } = await import('/js/assets.js');
      const { CHAR_FRAMES, FIG_H } = await import('/js/data.js');
      const box = document.createElement('div');
      box.id = 'artFillStage';
      box.style.cssText = 'position:fixed;inset:0;z-index:80;background:#0a1220;display:flex;align-items:flex-end;justify-content:space-around;padding:8px 8px 28px;pointer-events:none';
      document.body.appendChild(box);
      const crown = (im, fr) => {
        const c = document.createElement('canvas'); c.width = fr.w; c.height = fr.h;
        const x = c.getContext('2d'); x.drawImage(im, fr.x, fr.y, fr.w, fr.h, 0, 0, fr.w, fr.h);
        const data = x.getImageData(0, 0, fr.w, fr.h).data;
        for (let y = 0; y < fr.h; y++) {
          let n = 0; for (let i = 0; i < fr.w; i++) if (data[(y * fr.w + i) * 4 + 3] >= 3) n++;
          if (n >= 3) return { top: y, toFeet: fr.ay - y };
        }
        return { top: 0, toFeet: 0 };
      };
      const out = {};
      const drawPair = (id) => {
        const idleFr = CHAR_FRAMES[id].walk.down[1]; // walkM = idle
        const talkFr = CHAR_FRAMES[id].talk.down[0];
        const imI = IMG[idleFr.img], imT = IMG[talkFr.img];
        const iC = crown(imI, idleFr), tC = crown(imT, talkFr);
        const idleDisp = iC.toFeet * (FIG_H / idleFr.refH);
        const talkDisp = tC.toFeet * (FIG_H / talkFr.refH);
        const W = 200, H = 420, base = 390, mid = 100;
        const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
        c.style.cssText = 'width:' + W + 'px;height:' + H + 'px;image-rendering:pixelated';
        const ctx = c.getContext('2d'); ctx.scale(2, 2); ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = '#152033'; ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#3a6a8a'; ctx.beginPath(); ctx.moveTo(10, base); ctx.lineTo(W - 10, base); ctx.stroke();
        const blit = (im, fr, cx) => {
          const s = FIG_H / fr.refH * 2; // 2× design scale about the feet
          ctx.drawImage(im, fr.x, fr.y, fr.w, fr.h, cx - fr.ax * s, base - fr.ay * s, fr.w * s, fr.h * s);
        };
        blit(imI, idleFr, 52); blit(imT, talkFr, 148);
        ctx.fillStyle = '#cfe6ff'; ctx.font = '11px sans-serif';
        ctx.fillText(id + ' idle', 20, 16); ctx.fillText(id + ' talk', 116, 16);
        const lab = document.createElement('div');
        lab.style.cssText = 'display:flex;flex-direction:column;align-items:center;color:#cfe6ff;font:12px sans-serif';
        const cap = document.createElement('span');
        cap.textContent = id + ' idle ' + idleDisp.toFixed(2) + ' / talk ' + talkDisp.toFixed(2) + ' px';
        lab.appendChild(c); lab.appendChild(cap); box.appendChild(lab);
        return { idleSheet: iC.toFeet, talkSheet: tC.toFeet, idleDisp, talkDisp, refHIdle: idleFr.refH, refHTalk: talkFr.refH, d: Math.abs(idleDisp - talkDisp) };
      };
      out.grevv = drawPair('grevv');
      out.diallo = { d: 0 }; out.kovac = { d: 0 };
      // numbers only for the others (no extra canvases — this shot is Grevv)
      const extra = (id) => {
        const idleFr = CHAR_FRAMES[id].walk.down[1], talkFr = CHAR_FRAMES[id].talk.down[0];
        const iC = crown(IMG[idleFr.img], idleFr), tC = crown(IMG[talkFr.img], talkFr);
        return { idleSheet: iC.toFeet, talkSheet: tC.toFeet,
          idleDisp: iC.toFeet * (FIG_H / idleFr.refH), talkDisp: tC.toFeet * (FIG_H / talkFr.refH),
          d: Math.abs(iC.toFeet * (FIG_H / idleFr.refH) - tC.toFeet * (FIG_H / talkFr.refH)) };
      };
      out.diallo = extra('diallo'); out.kovac = extra('kovac');
      return out;
    });
    ok(Grevv.grevv.d < 0.75, `${tag} grevv talk vs idle height ` + J(Grevv));
    if (SHOTS) await p.screenshot({ path: `${OUT}grevv-talk-${tag}.png` });
    await p.evaluate(() => { const el = document.getElementById('artFillStage'); if (el) el.remove(); });

    // Reuse stills load (no 404); confirm artNew keys were not requested
    const Stills = await p.evaluate(async () => {
      const keys = ['story_quarks', 'story_promenade', 'story_generic_space', 'story_kestrel_b'];
      const load = k => new Promise(res => {
        const i = new Image();
        i.onload = () => res({ k, ok: true, w: i.width });
        i.onerror = () => res({ k, ok: false });
        i.src = 'assets/story/' + k + '.webp';
      });
      return Promise.all(keys.map(load));
    });
    ok(Stills.every(s => s.ok), `${tag} reuse stills load ` + J(Stills));
    if (SHOTS) await p.screenshot({ path: `${OUT}art-fill-stills-${tag}.png` });
    const artNew404 = bad.filter(u => /story_(away_|temple|quest)/.test(u));
    ok(artNew404.length === 0, `${tag} no artNew 404s ` + J(artNew404));

    await ctx.close();
  }
  console.log(fails ? `FAILS ${fails}` : `PASS · art-fill-check · ${SIZES.length} sizes`);
  console.log(`NETWATCH console=${net.console} failed=${net.failed}`, J(net.errs.slice(0, 8)));
  await b.close();
  process.exit(fails || net.console || net.failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
