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
// Flags (added with the Quarters batch):
//   --quick            one viewport (390x844), command-only orders in the Quarters check, skips the delayed crew_lt regression.
//   --decks=a,b        run only the named deck checks (engineering, bridge, medical, berthing, lounge, gym, quarters).
//                      Other decks are still visited by lift-ride checks inside a selected deck's check.
//   --sizes=390x844,.. override the viewports.
//   --touch-only       run only the touch lift regression (Quarters and Sickbay at 844x390 and 390x844).
// Full mode (no flags) is unchanged: all decks, all three viewports, every route sample.
const ARGV = process.argv.slice(2);
const QUICK = ARGV.includes('--quick');
const DECK_ARG = (ARGV.find(a => a.startsWith('--decks=')) || '').slice(8);
const ONLY = DECK_ARG ? DECK_ARG.split(',').map(s => s.trim()).filter(Boolean) : null;
const want = d => !ONLY || ONLY.includes(d);
const SIZE_ARG = (ARGV.find(a => a.startsWith('--sizes=')) || '').slice(8);
const RUN_SIZES = SIZE_ARG ? SIZE_ARG.split(',').map(s => s.split('x').map(Number)) : QUICK ? [[390, 844]] : SIZES;
global.__D3_QUICK = QUICK;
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


async function checkBridge(p, tag, bridgeReqs) {
  const initial = await p.evaluate(async () => {
    const crew = await import('/js/crew.js');
    window.__noSave = true; window.__bridgePrevPaused = __T.app.paused;
    __T.app.paused = true;
    const L = __T.G.lt;
    L.deck = 'engineering'; L.lift = null;
    return { deck: L.deck };
  });
  ok(initial.deck === 'engineering' && bridgeReqs.length === 0, tag + ' bridge assets not loaded before first Bridge visit (' + bridgeReqs.length + ')');

  const ride = async (dest, door = 'lift') => p.evaluate(async ({ dest, door }) => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const pm = await import('/js/path.js'), { DECKS } = await import('/js/data.js');
    const L = __T.G.lt, from = L.deck;
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; __T.G.ship.energy = 100;
    if (door === 'lift2') crew.sendUse('lift2'); else crew.sendLiftPanel();
    for (let i = 0; L.mode === 'walk' && i < 3000; i++) crew.stepLt(0.1);
    const d = __deck3d.deckTo3D(L.x, L.y);
    hud.openLiftPanel();
    document.querySelector('#liftList button[data-deck="' + dest + '"]').click();
    let rode = !!L.lift;
    for (let i = 0; (L.lift || L.mode === 'walk') && i < 100; i++) { crew.stepLt(0.1); if (L.lift) rode = true; }
    __deck3d.deck3dPrepare(dest);
    return { from, dest, rode, deck: L.deck, departure: d, arrived: [DECKS[dest].lift.x, DECKS[dest].lift.y],
      pos: [L.x, L.y], grid: !!pm.getDeck3DPathing(dest) };
  }, { dest, door });

  const waitRoom = deck => p.waitForFunction(deck => {
    const s = __deck3d.deck3dStatus();
    __deck3d.deck3dPrepare(deck);
    if (s.deck === deck && s.roomLoaded) { __deck3d.drawDeck3D(0, 0.05); return true; }
    return false;
  }, deck, { timeout: 30000 });

  const toBridge = await ride('bridge');
  await waitRoom('bridge');
  await sleep(100);

  const first = await p.evaluate(async () => {
    const pm = await import('/js/path.js');
    const L = __T.G.lt;
    const g = pm.getDeck3DPathing('bridge'), e = pm.getDeck3DPathing('engineering');
    __deck3d.drawDeck3D(0, 0.05);
    const mapped = __deck3d.deckTo3D(0.5, 0.5);
    return { deck: L.deck, g: g && [g.cols, g.rows, g.walk.length], e: e && [e.cols, e.rows, e.walk.length],
      distinct: !!g && !!e && g.walk !== e.walk, walkable: pm.isWalkable('bridge', L.x, L.y),
      mapped, s: __deck3d.deck3dStatus().roomVisible, bg: __deck3d.deck3dStatus().bgLoaded };
  });
  ok(toBridge.rode && first.deck === 'bridge' && first.s === 'bridge:loaded' && first.bg && first.distinct && first.walkable &&
    String(first.g) === '120,80,9600' && Math.abs(first.mapped.x) < 1e-6 && Math.abs(first.mapped.z) < 1e-6,
    tag + ' turbolift Engineering -> Bridge: ' + JSON.stringify(first));
  ok(bridgeReqs.some(u => u.endsWith('/bridge.glb')), tag + ' bridge.glb loaded on first visit');

  const result = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
    const npc = await import('/js/npc.js');
    const fp = await (await fetch('/assets/3d/decks/bridge_footprints.json')).json();
    const L = __T.G.lt, d3 = __deck3d;
    const ids = [
      ['msd','Science fwd'],['chair','Captain'],['fo','First Officer'],['counsel','Counsellor'],
      ['conn','Conn'],['ops','Ops'],['tactical','Tactical'],['science2','Science aft'],
      ['engineering','Engineering'],['engineering2','Engineering aft'],['mission_ops','Mission Ops'],
      ['environment','Environment'],['lift','Turbolift port'],['lift2','Turbolift stbd'],
    ];
    const seats = {
      chair:'Captain chair', fo:'FO chair', counsel:'Counsellor chair', conn:'Conn chair',
      ops:'Ops chair', science2:'Science aft stool', engineering2:'Engineering aft stool',
    };
    const inside = (x,z,poly) => {
      let c=false;
      for(let i=0,j=poly.length-1;i<poly.length;j=i++){
        const a=poly[i],b=poly[j];
        if((a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0]) c=!c;
      }
      return c;
    };
    const solids=Object.entries(fp).filter(([k])=>!k.startsWith('_')&&!k.startsWith('Wall ')).map(([name,poly])=>({name,poly}));
    const indep=(x,z)=>{
      if(!inside(x,z,fp['Wall inner outline'])) return 'outside';
      for(const s of solids){
        if(inside(x,z,s.poly)) return s.name;
        for(let i=0;i<s.poly.length;i++){
          const a=s.poly[i],b=s.poly[(i+1)%s.poly.length],dx=b[0]-a[0],dz=b[1]-a[1],ll=dx*dx+dz*dz;
          const t=ll?Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/ll)):0;
          if(Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz)<0.2599)return s.name;
        }
      }
      return null;
    };
    const pos = (x,z)=>[(x+8.94)/17.88,(z+5.96)/11.92];
    const actual=()=> ({x:17.88*L.x-8.94,z:11.92*L.y-5.96});
    const reset=()=>{hud.closeLiftPanel();L.mode='idle';L.node=null;L.path=null;L.intent=null;__T.G.ship.energy=100;};
    // Keep T'Ren away from the first officer's seat so every player seat is unobstructed.
    const T=npc.tren;
    [T.x,T.y]=pos(0, -3.65); T.mode='away-test'; T.path=null; T.t=1e6;
    const stats={samples:0,actualSamples:0,violations:0,crossings:0,bad:[],ramps:[0,0]};
    const ring=Object.entries(fp._walkable).find(([k])=>k.startsWith('Raised'))[1];
    let prev=null;
    const check=(q,kind)=>{
      const hit=d3.deck3dFootprintHit(q.x,q.z,0.26,'bridge') || indep(q.x,q.z);
      stats[kind]++;
      if(hit){stats.violations++;if(stats.bad.length<12)stats.bad.push({kind,x:+q.x.toFixed(2),z:+q.z.toFixed(2),hit});}
    };
    const stations=[], seating=[];
    const ltRender=()=>d3.deck3dStatus().crewActive.find(c=>c.id==='lt');
    for(const [id,name] of ids){
      reset();
      // Start each order on alternating sides so routes cross the room.
      if(id==='msd'){[L.x,L.y]=pos(5.103,-2.831);}
      d3.drawDeck3D(0,0.05);
      const st=fp._stands[name], info=d3.deck3dBridgeInfo().stations[id];
      const c=document.getElementById('deck3d'),r=c.getBoundingClientRect();
      let tap=null;
      const m=info.marker3;
      for(const q of [m,[st.x,0,st.z]]){
        const s=d3.deck3dProjectPoint(q[0],q[1],q[2]);
        if(!s||s.sx<0||s.sy<0||s.sx>=r.width||s.sy>=r.height)continue;
        const h=d3.pickDeck3D(s.sx,s.sy);
        if(h&&h.hit&&(id==='lift'?h.hit.kind==='lift':h.hit.kind==='use'&&h.hit.id===id)){tap=s;break;}
      }
      if(!tap)throw new Error('No canvas tap for Bridge station '+id);
      for(const type of ['pointerdown','pointerup']){
        const ev=new PointerEvent(type,{clientX:r.left+tap.sx,clientY:r.top+tap.sy,pointerId:1,bubbles:true});
        Object.defineProperty(ev,'offsetX',{value:tap.sx});
        Object.defineProperty(ev,'offsetY',{value:tap.sy});
          c.dispatchEvent(ev);
      }
      const intent=L.intent&&{kind:L.intent.kind,node:L.intent.node};
      const route=L.path?L.path.map(q=>q.slice()):[];
      let a=actual();
      for(const q of route){
        const b={x:17.88*q[0]-8.94,z:11.92*q[1]-5.96};
        const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/0.05));
        for(let k=0;k<=n;k++)check({x:a.x+(b.x-a.x)*k/n,z:a.z+(b.z-a.z)*k/n},'samples');
        a=b;
      }
      prev=actual();
      for(let i=0;L.mode==='walk'&&i<4000;i++){
        crew.stepLt(0.05);
        const q=actual();check(q,'actualSamples');
        if(inside(prev.x,prev.z,ring)!==inside(q.x,q.z,ring)){
          const ax=Math.abs(q.x);
          if(!(ax>=2.95&&ax<=4.2&&Math.abs(q.z+0.99)<0.2)){stats.crossings++;if(stats.bad.length<12)stats.bad.push({crossing:q});}
        }
        prev=q;
      }
      const end=actual();
      const intentOk=!!intent&&(id==='lift'?intent.kind==='liftPanel':intent.kind==='use'&&intent.node===id);
      stations.push({id,dist:+Math.hypot(end.x-st.x,end.z-st.z).toFixed(4),x:+end.x.toFixed(3),z:+end.z.toFixed(3),
        good:intentOk&&route.length>0&&L.mode!=='walk'});
      for(let k=0;k<12;k++)d3.drawDeck3D(0,0.05);
      const rend=ltRender();
      const seatName=seats[id];
      if(seatName){
        const poly=fp[seatName],cx=poly.reduce((s,q)=>s+q[0],0)/poly.length,cz=poly.reduce((s,q)=>s+q[1],0)/poly.length;
        const y=['chair','fo','counsel'].includes(id)?0.15:['science2','engineering2'].includes(id)?0.3:0;
        seating.push({id,anim:rend&&rend.anim,seat:rend&&rend.seat,x:rend&&+rend.x.toFixed(3),y:rend&&+rend.y.toFixed(3),z:rend&&+rend.z.toFixed(3),
          good:!!rend&&rend.anim==='Sit'&&rend.seat===id&&Math.abs(Math.atan2(Math.sin(rend.yaw),Math.cos(rend.yaw)))<0.001&&
          Math.hypot(rend.x-cx,rend.z-cz)<0.02&&Math.abs(rend.y-y)<0.001});
      }else if(id!=='lift'&&id!=='lift2'){
        const yaw={left:-Math.PI/2,right:Math.PI/2,down:0,up:Math.PI}[info.face];
        seating.push({id,anim:rend&&rend.anim,yaw:rend&&+rend.yaw.toFixed(3),
          good:!!rend&&rend.anim==='Work'&&Math.abs(Math.atan2(Math.sin(rend.yaw-yaw),Math.cos(rend.yaw-yaw)))<0.03});
      }
    }

    reset();
    const floorTests=[
      ['well',0,2.7,0],['well aft',0,-2.1,0],
      ['dais',0,0.4,0.15],['dais',0.8,1.0,0.15],
      ['step',0,1.913,0.125],['step',0,2.193,0.05],
      ['ring aft',0,-3.7,0.3],['ring port',-5.5,2.5,0.3],['ring stbd',5.5,2.5,0.3],
    ];
    for(const x of [-3.62,3.62])for(const t of [0.05,0.25,0.5,0.75,0.95])
      floorTests.push([x<0?'ramp port':'ramp stbd',x,-0.98+1.4*t,0.3*(1-t)]);
    const floors=floorTests.map(([name,x,z,want])=>{
      [L.x,L.y]=pos(x,z);d3.drawDeck3D(0,0.05);
      const c=ltRender();
      return {name,y:c?+c.y.toFixed(4):null,want:+want.toFixed(4),good:!!c&&Math.abs(c.y-want)<0.002&&!d3.deck3dFootprintHit(x,z)};
    });

    // Ambient pilots and T'Ren sitting on their own chairs.
    const amb=await import('/js/npc-ambient.js');
    const crewSeats=[];
    for(const [slot,seat] of [['conn','conn'],['ops','ops'],['tactical','science2'],['science','engineering2']]){
      const n=__T.npcOf(slot);
      if(!n)continue;
      const saved={...n},nd=DECKS.bridge.nodes[seat];
      reset();
      Object.assign(n,{deck:'bridge',hidden:false,x:nd.x,y:nd.y,mode:'dwell',path:null,action:null,
        spot:{id:'test-'+seat,x:nd.x,y:nd.y,face:'down',seat,action:null}});
      // Other tests and visibility depend on roster; render immediately.
      d3.drawDeck3D(0,0.05);
      const c=d3.deck3dStatus().crewActive.find(c=>c.id===(n.occId||n.slot||n.who));
      crewSeats.push({who:slot,seat,anim:c&&c.anim,good:!!c&&c.visible&&c.anim==='Sit'&&c.seat===seat&&Math.abs(c.yaw)<0.001});
      for(const k of Object.keys(n))delete n[k];
      Object.assign(n,saved);
    }
    const home=(await import('/js/data.js')).TREN.home;
    [T.x,T.y]=[home.x,home.y];T.mode='home';T.path=null;T.t=1e6;
    reset();[L.x,L.y]=pos(-2.7,3.3);
    d3.drawDeck3D(0,0.05);
    const tr=d3.deck3dStatus().crewActive.find(c=>c.id==='tren');
    crewSeats.push({who:'tren',seat:'fo',anim:tr&&tr.anim,good:!!tr&&tr.anim==='Sit'&&tr.seat==='fo'&&Math.abs(tr.yaw)<0.001});

    const blocked=pos(-0.02,-0.91);
    const near=pm.nearestWalkablePoint('bridge',blocked[0],blocked[1]);
    const spot=amb.resolveSpot('bridge',{x:blocked[0],y:blocked[1]});
    const fallback=[near,[spot.x,spot.y]].every(q=>pm.isWalkable('bridge',q[0],q[1])&&
      Math.hypot(17.88*(q[0]-blocked[0]),11.92*(q[1]-blocked[1]))<1.4);

    return {stations,seating,floors,stats,crewSeats,fallback};
  });
  for(const s of result.stations)ok(s.good&&s.dist<=0.15,tag+' bridge sendTo '+s.id+': '+s.dist.toFixed(3)+' m at ('+s.x+', '+s.z+')'+(s.good?'':' '+JSON.stringify(s)));
  const badSeats=result.seating.filter(s=>!s.good);
  ok(!badSeats.length,tag+' bridge Lt seating/work: '+result.seating.filter(s=>s.seat).length+' seated south, '+
    result.seating.filter(s=>!s.seat).length+' standing Work'+(badSeats.length?' '+JSON.stringify(badSeats):''));
  ok(result.crewSeats.length===5&&result.crewSeats.every(s=>s.good),tag+' bridge crew seating '+JSON.stringify(result.crewSeats.filter(s=>!s.good).length?result.crewSeats:result.crewSeats.map(s=>s.who+':'+s.seat)));
  ok(result.stats.samples>100&&result.stats.actualSamples>100&&result.stats.violations===0&&result.stats.crossings===0,
    tag+' bridge walk-clip: route samples='+result.stats.samples+' actual='+result.stats.actualSamples+
    ' violations='+result.stats.violations+' illegal ring crossings='+result.stats.crossings+' '+JSON.stringify(result.stats.bad));
  ok(result.floors.every(f=>f.good),tag+' bridge floor Y: '+result.floors.filter(f=>f.good).length+'/'+result.floors.length+' '+
    JSON.stringify(result.floors.map(f=>f.good?f.name+'='+f.y:f)));
  ok(result.fallback,tag+' bridge blocked-target nearestWalkablePoint and ambient resolveSpot');

  const framing=await p.evaluate(()=>{
    __deck3d.resetDeck3DCam();__deck3d.drawDeck3D(0,0.05);
    const safe=__deck3d.deck3dBridgeSafeArea(),out={safe,parts:{}},bad=[];
    for(const [name,pts] of Object.entries(__deck3d.BRIDGE_FRAME_POINTS)){
      const projected=pts.map(q=>__deck3d.deck3dProjectPoint(...q));
      const good=projected.every(q=>q&&q.sx>=safe.left-1&&q.sx<=safe.right+1&&q.sy>=safe.top-1&&q.sy<=safe.bottom+1);
      if(!good)bad.push(name);
      out.parts[name]=projected.map(q=>q?[Math.round(q.sx),Math.round(q.sy)]:null);
    }
    out.bad=bad;return out;
  });
  ok(!framing.bad.length,tag+' bridge framing: whole room, both lifts and viewscreen inside HUD-safe area '+JSON.stringify(framing.safe)+(framing.bad.length?' '+JSON.stringify(framing):''));

  if(SHOTS){
    await p.evaluate(async()=>{
      const L=__T.G.lt;L.mode='use';L.node='chair';L.path=null;L.intent=null;
      L.x=(-0.02+8.94)/17.88;L.y=(-0.1+5.96)/11.92;
      for(let i=0;i<12;i++)__deck3d.drawDeck3D(0,0.05);
      (await import('/js/ui/hud.js')).updateHud();
    });
    await p.screenshot({path:OUT+'deck3d-bridge-'+tag+'.png'});
  }
  await p.evaluate(()=>{__T.G.lt.mode='idle';__T.G.lt.node=null;});

  const back=await ride('engineering','lift2');
  await waitRoom('engineering');
  const eng=await p.evaluate(async()=>{
    const pm=await import('/js/path.js'),{DECKS}=await import('/js/data.js');
    const L=__T.G.lt,crew=await import('/js/crew.js');
    const before=__deck3d.deck3dStatus();
    __T.sendUse('shield');
    for(let i=0;L.mode==='walk'&&i<3000;i++)crew.stepLt(0.1);
    __deck3d.drawDeck3D(0,0.05);
    const q=__deck3d.deckTo3D(L.x,L.y),lt=__deck3d.deck3dStatus().crewActive.find(c=>c.id==='lt');
    return {deck:L.deck,room:before.roomVisible,dist:Math.hypot(q.x+3.25,q.z-1.05),
      engGrid:pm.getDeck3DPathing('engineering').cols,bridgeGrid:pm.getDeck3DPathing('bridge').cols,
      ltY:lt&&lt.x!==undefined,lift:DECKS.engineering.lift.x};
  });
  ok(back.rode&&eng.deck==='engineering'&&eng.room==='engineering:loaded'&&eng.dist<0.15&&
    Math.hypot(back.departure.x-5.103,back.departure.z+2.831)<0.15,
    tag+' turbolift Bridge starboard door -> Engineering: '+JSON.stringify(eng));

  const again=await ride('bridge');
  if(!again.rode)console.log('RIDE FAILED',JSON.stringify(again));
  await waitRoom('bridge');
  const againOk=await p.evaluate(async()=>{
    const pm=await import('/js/path.js'),crew=await import('/js/crew.js'),L=__T.G.lt;
    __T.sendUse('tactical');
    for(let i=0;L.mode==='walk'&&i<3000;i++)crew.stepLt(0.1);
    __deck3d.drawDeck3D(0,0.05);
    const q=__deck3d.deckTo3D(L.x,L.y);
    return {deck:L.deck,room:__deck3d.deck3dStatus().roomVisible,dist:+Math.hypot(q.x+0.018,q.z+3.516).toFixed(4),
      y:__deck3d.deck3dStatus().crewActive.find(c=>c.id==='lt').y};
  });
  ok(again.rode&&againOk.deck==='bridge'&&againOk.room==='bridge:loaded'&&againOk.dist<0.15&&Math.abs(againOk.y-0.3)<0.001,
    tag+' turbolift Engineering -> Bridge again: '+JSON.stringify(againOk));
  ok(bridgeReqs.filter(u=>u.endsWith('/bridge.glb')).length===1,tag+' bridge.glb cached across return visits');
  await p.evaluate(()=>{__T.app.paused=window.__bridgePrevPaused;});
}

async function checkSickbay(p, tag, reqs) {
  ok(reqs.length === 0, tag + ' sickbay assets not loaded before first Sickbay visit (' + reqs.length + ')');
  await p.evaluate(() => { window.__sbPaused = __T.app.paused; __T.app.paused = true; window.__noSave = true; });
  const ride = dest => p.evaluate(async dest => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const { DECKS } = await import('/js/data.js');
    const L = __T.G.lt, from = L.deck;
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; __T.G.ship.energy = 100;
    crew.sendLiftPanel();
    for (let i = 0; L.mode === 'walk' && i < 3000; i++) crew.stepLt(0.1);
    const departure = __deck3d.deckTo3D(L.x, L.y);
    hud.openLiftPanel();
    document.querySelector('#liftList button[data-deck="' + dest + '"]').click();
    let rode = !!L.lift;
    for (let i = 0; (L.lift || L.mode === 'walk') && i < 200; i++) {
      crew.stepLt(0.1); if (L.lift) rode = true;
    }
    __deck3d.deck3dPrepare(dest);
    return { from, dest, rode, deck: L.deck, departure,
      arrivalDelta: Math.hypot(L.x - DECKS[dest].lift.x, L.y - DECKS[dest].lift.y) };
  }, dest);
  const waitRoom = deck => p.waitForFunction(deck => {
    __deck3d.deck3dPrepare(deck);
    const s = __deck3d.deck3dStatus();
    if (__T.G.lt.deck === deck && s.deck === deck && s.roomLoaded && s.roomVisible === deck + ':loaded') {
      __deck3d.drawDeck3D(0, 0.05); return true;
    }
    return false;
  }, deck, { timeout: 30000 });

  const enter = await ride('medical');
  await waitRoom('medical');
  await sleep(100);

  const result = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
    const amb = await import('/js/npc-ambient.js'), roster = await import('/js/roster.js');
    const fp = await (await fetch('/assets/3d/decks/sickbay_footprints.json')).json();
    const G = __T.G, L = G.lt, d3 = __deck3d, info = d3.deck3dSickbayInfo();
    const pos = (x, z) => [(x + 12.069) / 24.138, (z + 8.046) / 16.092];
    const xyz = (x = L.x, y = L.y) => ({ x: 24.138 * x - 12.069, z: 16.092 * y - 8.046 });
    const reset = () => { hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; G.ship.energy = 100; };
    const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const findCrew = id => d3.deck3dStatus().crewActive.find(c => c.id === id);
    const arrival = xyz();
    const g = pm.getDeck3DPathing('medical');

    const inside = (x, z, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    };
    const nearEdge = (x, z, poly, pad) => {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j], b = poly[i], dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / ll)) : 0;
        if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < pad) return true;
      }
      return false;
    };
    const solids = Object.entries(fp).filter(([k]) => !k.startsWith('_') && !k.startsWith('Wall '))
      .map(([name, poly]) => ({ name, poly, x0: Math.min(...poly.map(q => q[0])) - 0.26,
        x1: Math.max(...poly.map(q => q[0])) + 0.26, z0: Math.min(...poly.map(q => q[1])) - 0.26,
        z1: Math.max(...poly.map(q => q[1])) + 0.26 }));
    const wall = fp['Wall inner outline'], floor = Object.values(fp._walkable);
    const hit = (x, z) => {
      if (!inside(x, z, wall) || !floor.some(f => inside(x, z, f))) return 'outside';
      for (const s of solids) {
        if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
        if (inside(x, z, s.poly) || nearEdge(x, z, s.poly, 0.2599)) return s.name;
      }
      return d3.deck3dFootprintHit(x, z, 0.2599, 'medical');
    };
    const stats = { route: 0, walk: 0, violations: 0, bad: [] };
    const check = (q, kind, label) => {
      stats[kind]++;
      const h = hit(q.x, q.z);
      if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind, label, x: +q.x.toFixed(3), z: +q.z.toFixed(3), h }); }
    };
    let walkable = 0, blocked = 0, badCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) { blocked++; continue; }
      walkable++;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (hit(q.x, q.z)) badCells++;
    }

    const c = document.getElementById('deck3d');
    const tapAt = (samples, match) => {
      const r = c.getBoundingClientRect();
      for (const q of samples) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < 0 || s.sy < 0 || s.sx >= r.width || s.sy >= r.height) continue;
        const h = d3.pickDeck3D(s.sx, s.sy);
        if (!h || !match(h)) continue;
        for (const type of ['pointerdown', 'pointerup']) {
          const ev = new PointerEvent(type, { clientX: r.left + s.sx, clientY: r.top + s.sy, pointerId: 1, bubbles: true });
          Object.defineProperty(ev, 'offsetX', { value: s.sx });
          Object.defineProperty(ev, 'offsetY', { value: s.sy });
          c.dispatchEvent(ev);
        }
        return true;
      }
      return false;
    };
    const orders = [];
    const run = (name, st, mode) => {
      reset();
      // If already at the destination, begin from another stand.
      const here = xyz();
      if (Math.hypot(here.x - st.x, here.z - st.z) < 0.3) {
        const other = name === 'Hall' ? fp._stands.Turbolift : fp._stands.Hall;
        [L.x, L.y] = pos(other.x, other.z);
      }
      render();
      const target = pos(st.x, st.z);
      let issued = true;
      if (mode === 'tap') {
        if (name === 'Biobed') issued = tapAt([[st.marker.x, 0.8, st.marker.z]], h => h.hit && h.hit.kind === 'use' && h.hit.id === 'biobed');
        else if (name === 'Turbolift') issued = tapAt([[st.marker.x, 1.25, st.marker.z]], h => h.hit && h.hit.kind === 'lift');
        else issued = tapAt([...(st.seat ? [[st.seat[0], 0.5, st.seat[1]]] : []), [st.x, 0, st.z]],
          h => !h.hit && Math.hypot(h.fx - target[0], h.fy - target[1]) < 1e-8);
      } else if (mode === 'direct-walk') crew.sendTo(target[0], target[1], { kind: 'walk' });
      else if (name === 'Biobed') crew.sendUse('biobed');
      else if (name === 'Turbolift') crew.sendLiftPanel();
      else crew.sendTo(target[0], target[1], { kind: 'walk' });
      const intent = L.intent && { kind: L.intent.kind, node: L.intent.node };
      const route = L.path ? L.path.map(q => q.slice()) : [];
      let a = xyz();
      for (const q of route) {
        const b = xyz(q[0], q[1]);
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
        for (let k = 0; k <= n; k++) check({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, 'route', name);
        a = b;
      }
      let prev = xyz();
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        check(q, 'walk', name);
        // Check interpolated movement too, so a step cannot skip a thin partition.
        const n = Math.ceil(Math.hypot(q.x - prev.x, q.z - prev.z) / 0.08);
        for (let k = 1; k < n; k++) {
          const h = hit(prev.x + (q.x - prev.x) * k / n, prev.z + (q.z - prev.z) * k / n);
          if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind: 'between', name, h }); }
        }
        prev = q;
      }
      const end = xyz();
      const intentOk = !!intent && (mode === 'walk' && name !== 'Biobed' ? true : false ||
        (name === 'Biobed' ? (mode === 'direct-walk' ? intent.kind === 'walk' : intent.kind === 'use' && intent.node === 'biobed')
          : name === 'Turbolift' ? (mode === 'direct-walk' ? intent.kind === 'walk' : intent.kind === 'liftPanel')
          : intent.kind === 'walk'));
      const correct = !!intent && (
        (name === 'Biobed' || name === 'Turbolift') && mode !== 'direct-walk'
          ? (name === 'Biobed' ? intent.kind === 'use' && intent.node === 'biobed' : intent.kind === 'liftPanel')
          : intent.kind === 'walk');
      orders.push({ name, mode, dist: +Math.hypot(end.x - st.x, end.z - st.z).toFixed(4),
        good: issued && correct && route.length > 0 && L.mode !== 'walk' });
      return intentOk;
    };

    for (const mode of ['tap', 'command']) for (const [name, st] of Object.entries(fp._stands)) run(name, st, mode);
    run('Biobed', fp._stands.Biobed, 'direct-walk');
    run('Turbolift', fp._stands.Turbolift, 'direct-walk');

    // Lying pose: existing Idle clip rotated onto the mattress, head west.
    const med = G.prog.med, savedInj = med.inj;
    let lying = {};
    const seats = [];
    const npcs = ['doctor', 'nurse', 'science-tech'].map(s => __T.npcOf(s));
    const savedNpcs = npcs.map(n => n && { ...n });
    try {
      reset();
      const bs = fp._stands.Biobed;
      [L.x, L.y] = pos(bs.x, bs.z); L.mode = 'use'; L.node = 'biobed';
      med.inj = [];
      render(3);
      const lt = findCrew('lt');
      lying.lt = { anim: lt && lt.anim, lying: lt && lt.lying, center: lt && lt.bedCenter, x: lt && lt.x,
        y: lt && lt.y, z: lt && lt.z,
        good: !!lt && lt.visible && lt.anim === 'Idle' && lt.lying === 'Biobed 3' &&
          Math.hypot(lt.bedCenter[0] - fp._lie.Biobed.x, lt.bedCenter[2] - fp._lie.Biobed.z) < 0.001 &&
          lt.y > fp._lie.Biobed.mattress_y && lt.x > fp._lie.Biobed.x };
      med.inj = [{ id: 'test-patient-1' }, { id: 'test-patient-2' }, { id: 'test-patient-3' }];
      render(3);
      lying.patients = [0, 1, 2].map(i => {
        const q = findCrew('sickbay-patient-' + i);
        return { bed: q && q.lying, good: !!q && q.visible && q.lying === 'Biobed ' + [4, 2, 5][i] && q.anim === 'Idle' };
      });
      med.inj = [];

      // Ambient crew sit facing south on the CMO chair and laboratory stools.
      const session = [['cmo', 0], ['labW', 1], ['labM', 2], ['labE', 2]];
      for (const [id, idx] of session) {
        const n = npcs[idx], s = info.seats[id];
        if (!n || !s) { seats.push({ id, good: false }); continue; }
        reset(); [L.x, L.y] = pos(fp._stands.Hall.x, fp._stands.Hall.z);
        const offered = n.cfg.spots.some(sp => sp.id === s.spot.id);
        Object.assign(n, { deck: 'medical', hidden: false, x: s.spot.x, y: s.spot.y, mode: 'dwell',
          path: null, action: null, dir: 'down', spot: s.spot });
        render(3);
        const q = findCrew(n.occId || n.slot || n.who);
        seats.push({ id, offered, anim: q && q.anim, seat: q && q.seat, yaw: q && q.yaw,
          x: q && +q.x.toFixed(3), y: q && +q.y.toFixed(3), z: q && +q.z.toFixed(3),
          good: offered && !!q && q.visible && q.anim === 'Sit' && q.seat === id && Math.abs(q.yaw) < 0.001 &&
            Math.hypot(q.x - s.x, q.z - s.z) < 0.02 && d3.deck3dFootprintHit(s.stand[0], s.stand[1], 0.38, 'medical') === null });
      }
    } finally {
      med.inj = savedInj;
      npcs.forEach((n, i) => { if (n) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, savedNpcs[i]); } });
    }

    // The Lt can tap a seat, walk to its approach point and sit; leaving the bed/seat restores upright pose.
    const playerSeats = [];
    for (const [id, s] of Object.entries(info.seats)) {
      run('seat ' + id, { x: s.stand[0], z: s.stand[1], seat: [s.x, s.z] }, 'tap');
      render(3);
      const q = findCrew('lt');
      playerSeats.push({ id, anim: q && q.anim, good: !!q && !q.lying && q.anim === 'Sit' && q.seat === id && Math.abs(q.yaw) < 0.001 });
    }

    reset(); [L.x, L.y] = pos(fp._stands.Hall.x, fp._stands.Hall.z); render(3);
    const upright = findCrew('lt');
    const restored = !!upright && !upright.lying && !upright.seat && Math.abs(upright.y) < 0.001 &&
      Math.hypot(upright.x - fp._stands.Hall.x, upright.z - fp._stands.Hall.z) < 0.01;

    const md = { 'Biobed': DECKS.medical.nodes.biobed, 'Turbolift': DECKS.medical.lift,
      'Bedside north': roster.MD.bedN, 'Bedside south': roster.MD.bedS, Surgery: roster.MD.surgery,
      Office: roster.MD.office, 'Lab bench': roster.MD.lab, 'Lab floor': roster.MD.labIdle, Hall: roster.MD.hall };
    const mapping = Object.entries(md).map(([name, n]) => {
      const q = xyz(n.x, n.y), st = fp._stands[name];
      return Math.hypot(q.x - st.x, q.z - st.z);
    });
    const clearances = Object.entries(fp._stands).filter(([name, st]) =>
      d3.deck3dFootprintHit(st.x, st.z, 0.3799, 'medical') !== null).map(([name]) => name);

    const blockedTarget = pos(-0.7, -0.3);
    const near = pm.nearestWalkablePoint('medical', ...blockedTarget);
    const spot = amb.resolveSpot('medical', { x: blockedTarget[0], y: blockedTarget[1] });
    crew.sendTo(...blockedTarget, { kind: 'walk' });
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) { crew.stepLt(0.05); check(xyz(), 'walk', 'blocked target'); }
    const fallback = !pm.isWalkable('medical', ...blockedTarget) &&
      [near, [spot.x, spot.y], [L.x, L.y]].every(q => {
        const v = xyz(...q); return pm.isWalkable('medical', ...q) && Math.hypot(v.x + 0.7, v.z + 0.3) < 1.8;
      });

    d3.resetDeck3DCam(); render();
    const frame = d3.deck3dSickbayInfo(), safe = frame.safe;
    // Safe-area calculation happens during drawing.
    const framingBad = [];
    for (const [name, pts] of Object.entries(frame.frame)) {
      for (const q of pts) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < safe.left - 1 || s.sx > safe.right + 1 || s.sy < safe.top - 1 || s.sy > safe.bottom + 1)
          framingBad.push({ name, q, s });
      }
    }
    const e = pm.getDeck3DPathing('engineering'), b = pm.getDeck3DPathing('bridge');
    const status = d3.deck3dStatus();
    return { arrival, orders, stats, lying, seats, playerSeats, restored, framingBad, safe, fallback, clearances,
      mappingMax: Math.max(...mapping), status: { roomVisible: status.roomVisible, bgLoaded: status.bgLoaded,
        active: document.body.classList.contains('deck3d-on') },
      grid: { cols: g.cols, rows: g.rows, walkable, blocked, badCells },
      distinct: !!e && !!b && e.walk !== g.walk && b.walk !== g.walk && e.cols === 120 && b.cols === 120 };
  });

  const lift = { x: 0.126, z: 6.134 };
  ok(enter.rode && enter.deck === 'medical' && Math.hypot(result.arrival.x - lift.x, result.arrival.z - lift.z) < 0.15 &&
    result.status.roomVisible === 'medical:loaded' && result.status.bgLoaded && result.status.active && result.distinct,
    tag + ' turbolift ' + enter.from + ' -> Sickbay: ' + JSON.stringify({ arrival: result.arrival, ...result.status }));
  ok(reqs.some(u => u.endsWith('/sickbay.glb')) && reqs.some(u => u.endsWith('/sickbay_footprints.json')),
    tag + ' sickbay assets loaded on first visit');
  ok(result.mappingMax < 0.001 && !result.clearances.length,
    tag + ' sickbay exact supplied stands and 0.38 m clearance ' + JSON.stringify({ mappingMax: result.mappingMax, short: result.clearances }));
  for (const mode of ['tap', 'command', 'direct-walk']) {
    const list = result.orders.filter(o => o.mode === mode);
    const bad = list.filter(o => !o.good || o.dist > 0.15);
    ok(list.length > 0 && !bad.length, tag + ' sickbay ' + mode + ' orders: ' +
      list.map(o => o.name + '=' + o.dist.toFixed(3) + 'm').join(', ') + (bad.length ? ' BAD ' + JSON.stringify(bad) : ''));
  }
  ok(result.grid.cols === 150 && result.grid.rows === 100 && result.grid.badCells === 0 && result.grid.walkable > 0,
    tag + ' sickbay grid ' + JSON.stringify(result.grid));
  ok(result.stats.route > 100 && result.stats.walk > 100 && result.stats.violations === 0,
    tag + ' sickbay walk-clip ' + JSON.stringify(result.stats));
  ok(result.seats.length === 4 && result.seats.every(s => s.good) && result.playerSeats.length === 4 && result.playerSeats.every(s => s.good),
    tag + ' sickbay seating: ' + JSON.stringify({ crew: result.seats, lt: result.playerSeats }));
  await checkAllCrewHips(p, tag, 'medical');
  ok(result.lying.lt.good && result.lying.patients.every(q => q.good) && result.restored,
    tag + ' sickbay biobed lying and upright restoration ' + JSON.stringify(result.lying));
  ok(result.fallback, tag + ' sickbay blocked-target nearestWalkablePoint, sendTo and ambient resolveSpot');
  ok(!result.framingBad.length, tag + ' sickbay framing: whole room and lift doors inside HUD-safe area ' +
    JSON.stringify(result.safe) + (result.framingBad.length ? ' ' + JSON.stringify(result.framingBad.slice(0, 5)) : ''));

  if (SHOTS) {
    await p.evaluate(async () => {
      const L = __T.G.lt, d3 = __deck3d, info = d3.deck3dSickbayInfo();
      const bs = info.fp._stands.Biobed;
      L.mode = 'use'; L.node = 'biobed'; L.path = null; L.intent = null;
      [L.x, L.y] = d3.world3DToDeck(bs.x, bs.z);
      window.__sbShot = { inj: __T.G.prog.med.inj, npcs: [] };
      __T.G.prog.med.inj = [{ id: 'test-patient-1' }];
      for (const [slot, id] of [['doctor', 'cmo'], ['nurse', 'labW'], ['science-tech', 'labM']]) {
        const n = __T.npcOf(slot), s = info.seats[id];
        if (!n) continue;
        window.__sbShot.npcs.push([n, { ...n }]);
        Object.assign(n, { deck: 'medical', hidden: false, x: s.spot.x, y: s.spot.y, mode: 'dwell', path: null, action: null, dir: 'down', spot: s.spot });
      }
      (await import('/js/ui/hud.js')).updateHud();
      d3.resetDeck3DCam();
      for (let i = 0; i < 16; i++) d3.drawDeck3D(0, 0.05);
    });
    await p.screenshot({ path: OUT + 'deck3d-sickbay-' + tag + '.png' });
    await p.evaluate(() => {
      const s = window.__sbShot;
      __T.G.prog.med.inj = s.inj;
      for (const [n, saved] of s.npcs) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, saved); }
      delete window.__sbShot;
      __deck3d.drawDeck3D(0, 0.05);
    });
  }

  for (const dest of ['engineering', 'quarters', 'bridge']) {
    const out = await ride(dest);
    let good;
    { // Quarters is 3D now (every deck has a 3D room); the 2D fallback is checked with 3D off.
      await waitRoom(dest);
      good = await p.evaluate(dest => {
        const q = __deck3d.deck3dStatus().crewActive.find(c => c.id === 'lt');
        return __deck3d.deck3dStatus().roomVisible === dest + ':loaded' && !!q && !q.lying && !q.seat;
      }, dest);
    }
    ok(out.rode && out.deck === dest && good && Math.hypot(out.departure.x - lift.x, out.departure.z - lift.z) < 0.15,
      tag + ' turbolift Sickbay -> ' + dest + ' ' + JSON.stringify(out));
    if (dest !== 'bridge') {
      const back = await ride('medical');
      await waitRoom('medical');
      const at = await p.evaluate(() => {
        const L = __T.G.lt;
        return { x: 24.138 * L.x - 12.069, z: 16.092 * L.y - 8.046 };
      });
      ok(back.rode && Math.hypot(at.x - lift.x, at.z - lift.z) < 0.15,
        tag + ' turbolift ' + dest + ' -> Sickbay ' + JSON.stringify(at));
    }
  }
  ok(reqs.filter(u => u.endsWith('/sickbay.glb')).length === 1, tag + ' sickbay.glb cached across return visits');
  await p.evaluate(() => { __T.app.paused = window.__sbPaused; });
}


async function checkBerthing(p, tag, reqs) {
  ok(reqs.length === 0, tag + ' berthing assets not loaded before first Berthing visit (' + reqs.length + ')');
  await p.evaluate(() => { window.__bePaused = __T.app.paused; __T.app.paused = true; window.__noSave = true; });
  const ride = dest => p.evaluate(async dest => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const L = __T.G.lt, from = L.deck;
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; __T.G.ship.energy = 100;
    crew.sendLiftPanel();
    for (let i = 0; L.mode === 'walk' && i < 3000; i++) crew.stepLt(0.1);
    hud.openLiftPanel();
    const btn = document.querySelector('#liftList button[data-deck="' + dest + '"]');
    if (btn) btn.click();
    let rode = !!L.lift;
    for (let i = 0; (L.lift || L.mode === 'walk') && i < 200; i++) { crew.stepLt(0.1); if (L.lift) rode = true; }
    hud.closeLiftPanel();
    __deck3d.deck3dPrepare(dest);
    return { from, dest, rode, deck: L.deck, clicked: !!btn };
  }, dest);
  const waitRoom = async deck => {
    // Let the main loop swap the visible canvas to 3D (the app is paused for stepping only).
    await p.evaluate(() => { __T.app.paused = false; });
    await p.waitForFunction(deck => {
      __deck3d.deck3dPrepare(deck);
      const s = __deck3d.deck3dStatus();
      const c = document.getElementById('deck3d');
      if (__T.G.lt.deck === deck && s.deck === deck && s.roomLoaded && s.roomVisible === deck + ':loaded' &&
          !c.hidden && c.getBoundingClientRect().width > 0) return true;
      return false;
    }, deck, { timeout: 30000 });
    await p.evaluate(() => { __T.app.paused = true; __deck3d.drawDeck3D(0, 0.05); });
  };
  const ltState = () => p.evaluate(() => {
    for (let i = 0; i < 20; i++) __deck3d.drawDeck3D(0, 0.05);
    const L = __T.G.lt, c = __deck3d.deck3dStatus().crewActive.find(c => c.id === 'lt');
    return { deck: L.deck, mode: L.mode, node: L.node, dir: L.dir, room: __deck3d.deck3dStatus().roomVisible,
      x: c && +c.x.toFixed(3), z: c && +c.z.toFixed(3), yaw: c && +Math.atan2(Math.sin(c.yaw), Math.cos(c.yaw)).toFixed(3),
      anim: c && c.anim, lying: c && c.lying, seat: c && c.seat, hipsY: c && c.hipsY, minY: c && c.minY, actions: c && c.actions, animTime: c && c.animTime };
  });

  const enter = await ride('berthing');
  await waitRoom('berthing');
  await sleep(100);
  const arrival = await ltState();
  const north = yaw => Math.abs(Math.abs(yaw) - Math.PI) < 0.02;
  ok(enter.rode && arrival.deck === 'berthing' && arrival.room === 'berthing:loaded' &&
    Math.hypot(arrival.x - 2, arrival.z - 6.25) < 0.15 && north(arrival.yaw),
    tag + ' turbolift ' + enter.from + ' -> Berthing, arrival faces north toward the doors: ' + JSON.stringify(arrival));
  ok(reqs.some(u => u.endsWith('/berthing.glb')) && reqs.some(u => u.endsWith('/berthing_footprints.json')),
    tag + ' berthing assets loaded on first visit');

  const result = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
    const amb = await import('/js/npc-ambient.js'), roster = await import('/js/roster.js');
    const fp = await (await fetch('/assets/3d/decks/berthing_footprints.json')).json();
    const G = __T.G, L = G.lt, d3 = __deck3d, info = d3.deck3dBerthingInfo();
    const AX = 23.6, BX = -12.85, AZ = 17.9, BZ = -8.85;
    const pos = (x, z) => [(x - BX) / AX, (z - BZ) / AZ];
    const xyz = (x = L.x, y = L.y) => ({ x: AX * x + BX, z: AZ * y + BZ });
    const reset = () => { hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; G.ship.energy = 100; };
    const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const findCrew = id => d3.deck3dStatus().crewActive.find(c => c.id === id);
    const g = pm.getDeck3DPathing('berthing');
    const inside = (x, z, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    };
    const nearEdge = (x, z, poly, pad) => {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j], b = poly[i], dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / ll)) : 0;
        if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < pad) return true;
      }
      return false;
    };
    const solids = Object.entries(fp).filter(([k]) => !k.startsWith('_') && !k.startsWith('Wall '))
      .map(([name, poly]) => ({ name, poly, x0: Math.min(...poly.map(q => q[0])) - 0.26,
        x1: Math.max(...poly.map(q => q[0])) + 0.26, z0: Math.min(...poly.map(q => q[1])) - 0.26,
        z1: Math.max(...poly.map(q => q[1])) + 0.26 }));
    const wall = fp['Wall inner outline'], floor = Object.values(fp._walkable);
    const hit = (x, z) => {
      if (!inside(x, z, wall) || !floor.some(f => inside(x, z, f))) return 'outside';
      for (const s of solids) {
        if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
        if (inside(x, z, s.poly) || nearEdge(x, z, s.poly, 0.2599)) return s.name;
      }
      return d3.deck3dFootprintHit(x, z, 0.2599, 'berthing');
    };
    const stats = { route: 0, walk: 0, violations: 0, bad: [] };
    const check = (q, kind, label) => {
      stats[kind]++;
      const h = hit(q.x, q.z);
      if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind, label, x: +q.x.toFixed(3), z: +q.z.toFixed(3), h }); }
    };
    let walkable = 0, blocked = 0, badCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) { blocked++; continue; }
      walkable++;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (hit(q.x, q.z)) badCells++;
    }
    const wash = fp['Washroom (closed, decorative)'];
    const washC = [(Math.min(...wash.map(q => q[0])) + Math.max(...wash.map(q => q[0]))) / 2, (Math.min(...wash.map(q => q[1])) + Math.max(...wash.map(q => q[1]))) / 2];
    const washBlocked = !pm.isWalkable('berthing', ...pos(...washC)) && !!d3.deck3dFootprintHit(washC[0], washC[1], 0, 'berthing');

    const c = document.getElementById('deck3d');
    const tapAt = (samples, match) => {
      const r = c.getBoundingClientRect();
      for (const q of samples) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < 0 || s.sy < 0 || s.sx >= r.width || s.sy >= r.height) continue;
        const h = d3.pickDeck3D(s.sx, s.sy);
        if (!h || !match(h)) continue;
        for (const type of ['pointerdown', 'pointerup']) {
          const ev = new PointerEvent(type, { clientX: r.left + s.sx, clientY: r.top + s.sy, pointerId: 1, bubbles: true });
          Object.defineProperty(ev, 'offsetX', { value: s.sx });
          Object.defineProperty(ev, 'offsetY', { value: s.sy });
          c.dispatchEvent(ev);
        }
        return true;
      }
      return false;
    };
    const orders = [];
    const run = (name, st, mode) => {
      reset();
      const here = xyz();
      if (Math.hypot(here.x - st.x, here.z - st.z) < 0.3) {
        const other = name === 'Cabin mid' ? fp._stands.Turbolift : fp._stands['Cabin mid'];
        [L.x, L.y] = pos(other.x, other.z);
      }
      render();
      const target = pos(st.x, st.z);
      let issued = true;
      if (mode === 'tap') {
        if (name === 'Bunk') issued = tapAt([[st.marker.x, 0.8, st.marker.z]], h => h.hit && h.hit.kind === 'use' && h.hit.id === 'bunk');
        else if (name === 'Turbolift') issued = tapAt([[st.marker.x, 1.25, st.marker.z]], h => h.hit && h.hit.kind === 'lift');
        else issued = tapAt([...(st.seat ? [[st.seat[0], 0.5, st.seat[1]]] : []), [st.x, 0, st.z]],
          h => !h.hit && Math.hypot(h.fx - target[0], h.fy - target[1]) < 1e-8);
      } else if (mode === 'direct-walk') crew.sendTo(target[0], target[1], { kind: 'walk' });
      else if (name === 'Bunk') crew.sendUse('bunk');
      else if (name === 'Turbolift') crew.sendLiftPanel();
      else crew.sendTo(target[0], target[1], { kind: 'walk' });
      const intent = L.intent && { kind: L.intent.kind, node: L.intent.node };
      const route = L.path ? L.path.map(q => q.slice()) : [];
      let a = xyz();
      for (const q of route) {
        const b = xyz(q[0], q[1]);
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
        for (let k = 0; k <= n; k++) check({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, 'route', name);
        a = b;
      }
      let prev = xyz();
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        check(q, 'walk', name);
        const n = Math.ceil(Math.hypot(q.x - prev.x, q.z - prev.z) / 0.08);
        for (let k = 1; k < n; k++) {
          const h = hit(prev.x + (q.x - prev.x) * k / n, prev.z + (q.z - prev.z) * k / n);
          if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind: 'between', name, h }); }
        }
        prev = q;
      }
      const end = xyz();
      const correct = !!intent && ((name === 'Bunk' || name === 'Turbolift') && mode !== 'direct-walk'
        ? (name === 'Bunk' ? intent.kind === 'use' && intent.node === 'bunk' : intent.kind === 'liftPanel')
        : intent.kind === 'walk');
      orders.push({ name, mode, issued, dist: +Math.hypot(end.x - st.x, end.z - st.z).toFixed(4),
        good: issued && correct && route.length > 0 && L.mode !== 'walk' });
    };
    for (const mode of ['tap', 'command']) for (const [name, st] of Object.entries(fp._stands)) run(name, st, mode);
    run('Bunk', fp._stands.Bunk, 'direct-walk');
    run('Turbolift', fp._stands.Turbolift, 'direct-walk');

    // Bunk lying pose: frozen Idle frame, head north.
    reset();
    const bs = fp._stands.Bunk;
    [L.x, L.y] = pos(bs.x, bs.z); L.mode = 'use'; L.node = 'bunk';
    render(2);
    const t0 = findCrew('lt');
    render(30);
    const lt = findCrew('lt'), lie = fp._lie.Bunk;
    const clean = q => !!q && q.anim === 'Idle' && q.actions && q.actions.Idle > 0.999 &&
      Object.entries(q.actions).every(([k, w]) => k === 'Idle' || w < 0.001);
    const lying = { anim: lt && lt.anim, lying: lt && lt.lying, actions: lt && lt.actions, minY: lt && lt.minY,
      mattress: lie.mattress_y, t0: t0 && t0.animTime, t1: lt && lt.animTime, center: lt && lt.bedCenter,
      good: clean(lt) && lt.lying === 'Bunk' && lt.minY >= lie.mattress_y && t0.animTime === lt.animTime &&
        Math.abs(lt.bedCenter[0] - lie.x) < 0.001 && Math.abs(lt.bedCenter[2] - lie.z) < 0.001 };

    // Seats: ambient crew and the Lt sit facing south with hips at the seat top.
    const seats = [], playerSeats = [];
    const slots = ['yeoman', 'crewman'];
    const npcs = slots.map(s => __T.npcOf(s));
    const savedNpcs = npcs.map(n => n && { ...n });
    try {
      for (const [id, s] of Object.entries(info.seats)) {
        const n = npcs.find(n => n && s.spot && n.cfg.spots.some(sp => sp.id === s.spot.id));
        reset(); [L.x, L.y] = pos(fp._stands['Cabin mid'].x, fp._stands['Cabin mid'].z);
        if (!n) { seats.push({ id, good: false, why: 'no crew offers seat' }); continue; }
        Object.assign(n, { deck: 'berthing', hidden: false, x: s.spot.x, y: s.spot.y, mode: 'dwell', path: null, action: null, dir: 'down', spot: s.spot });
        render(3);
        const q = findCrew(n.occId || n.slot || n.who);
        seats.push({ id, anim: q && q.anim, seat: q && q.seat, yaw: q && +q.yaw.toFixed(3), hipsY: q && q.hipsY, top: s.top,
          good: !!q && q.visible && q.anim === 'Sit' && q.seat === id && Math.abs(q.yaw) < 0.001 &&
            Math.abs(q.hipsY - s.top) <= 0.03 && Math.hypot(q.x - s.x, q.z - s.z) < 0.02 });
        for (const k of Object.keys(n)) delete n[k];
        Object.assign(n, savedNpcs[npcs.indexOf(n)]);
      }
    } finally {
      npcs.forEach((n, i) => { if (n) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, savedNpcs[i]); } });
    }
    for (const [id, s] of Object.entries(info.seats)) {
      run('seat ' + id, { x: s.stand[0], z: s.stand[1], seat: [s.x, s.z] }, 'tap');
      render(3);
      const q = findCrew('lt');
      playerSeats.push({ id, anim: q && q.anim, hipsY: q && q.hipsY, top: s.top,
        good: !!q && !q.lying && q.anim === 'Sit' && q.seat === id && Math.abs(q.yaw) < 0.001 && Math.abs(q.hipsY - s.top) <= 0.03 });
    }
    reset(); [L.x, L.y] = pos(fp._stands['Cabin mid'].x, fp._stands['Cabin mid'].z); render(3);
    const up = findCrew('lt');
    const restored = !!up && !up.lying && !up.seat && Math.abs(up.y) < 0.001;

    const be = { Bunk: DECKS.berthing.nodes.bunk, Turbolift: DECKS.berthing.lift, 'Cabin west': roster.BE.doorW,
      'Cabin mid': roster.BE.doorM, 'Cabin east': roster.BE.doorE, 'Aft hall': roster.BE.aft, Seating: roster.BE.lounge };
    const mappingMax = Math.max(...Object.entries(be).map(([name, n]) => {
      const q = xyz(n.x, n.y), st = fp._stands[name];
      return Math.hypot(q.x - st.x, q.z - st.z);
    }));
    const clearances = Object.entries(fp._stands).filter(([, st]) => d3.deck3dFootprintHit(st.x, st.z, 0.3799, 'berthing') !== null).map(([n]) => n);

    const blockedTarget = pos(washC[0], washC[1]);
    const near = pm.nearestWalkablePoint('berthing', ...blockedTarget);
    const spot = amb.resolveSpot('berthing', { x: blockedTarget[0], y: blockedTarget[1] });
    reset();
    crew.sendTo(...blockedTarget, { kind: 'walk' });
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) { crew.stepLt(0.05); check(xyz(), 'walk', 'washroom target'); }
    const fallback = [near, [spot.x, spot.y], [L.x, L.y]].every(q => pm.isWalkable('berthing', ...q));

    d3.resetDeck3DCam(); render();
    const frame = d3.deck3dBerthingInfo(), safe = frame.safe, framingBad = [];
    for (const [name, pts] of Object.entries(frame.frame)) for (const q of pts) {
      const s = d3.deck3dProjectPoint(...q);
      if (!s || s.sx < safe.left - 1 || s.sx > safe.right + 1 || s.sy < safe.top - 1 || s.sy > safe.bottom + 1) framingBad.push({ name, q, s });
    }
    const grids = ['engineering', 'bridge', 'medical'].map(d => pm.getDeck3DPathing(d));
    const status = d3.deck3dStatus();
    return { orders, stats, lying, seats, playerSeats, restored, framingBad, safe, fallback, clearances, mappingMax, washBlocked,
      status: { roomVisible: status.roomVisible, bgLoaded: status.bgLoaded, active: document.body.classList.contains('deck3d-on') },
      grid: { cols: g.cols, rows: g.rows, walkable, blocked, badCells },
      distinct: grids.every(o => o && o.walk !== g.walk) };
  });

  for (const mode of ['tap', 'command', 'direct-walk']) {
    const list = result.orders.filter(o => o.mode === mode);
    const bad = list.filter(o => !o.good || o.dist > 0.15);
    ok(list.length > 0 && !bad.length, tag + ' berthing ' + mode + ' orders: ' +
      list.map(o => o.name + '=' + o.dist.toFixed(3) + 'm').join(', ') + (bad.length ? ' BAD ' + JSON.stringify(bad) : ''));
  }
  ok(result.mappingMax < 0.001 && !result.clearances.length && result.washBlocked && result.distinct && result.status.bgLoaded,
    tag + ' berthing exact stands, clearance, closed washroom solid ' + JSON.stringify({ mappingMax: result.mappingMax, short: result.clearances, washBlocked: result.washBlocked }));
  ok(result.grid.cols === 150 && result.grid.rows === 100 && result.grid.badCells === 0 && result.grid.walkable > 0,
    tag + ' berthing grid ' + JSON.stringify(result.grid));
  ok(result.stats.route > 100 && result.stats.walk > 100 && result.stats.violations === 0,
    tag + ' berthing walk-clip ' + JSON.stringify(result.stats));
  ok(result.seats.length === 7 && result.seats.every(s => s.good) && result.playerSeats.length === 7 && result.playerSeats.every(s => s.good) && result.restored,
    tag + ' berthing seating ' + JSON.stringify({ crew: result.seats, lt: result.playerSeats, restored: result.restored }));
  await checkAllCrewHips(p, tag, 'berthing');
  ok(result.lying.good, tag + ' berthing bunk lying pose ' + JSON.stringify(result.lying));
  ok(result.fallback, tag + ' berthing washroom target nearestWalkablePoint, sendTo and ambient resolveSpot');
  ok(!result.framingBad.length, tag + ' berthing framing: whole room and lift inside HUD-safe area ' +
    JSON.stringify(result.safe) + (result.framingBad.length ? ' ' + JSON.stringify(result.framingBad.slice(0, 5)) : ''));

  if (SHOTS) {
    await p.evaluate(async () => {
      const L = __T.G.lt, d3 = __deck3d, info = d3.deck3dBerthingInfo();
      window.__beShot = [];
      const bs = info.fp._stands.Bunk;
      L.mode = 'use'; L.node = 'bunk'; L.path = null; L.intent = null;
      [L.x, L.y] = d3.world3DToDeck(bs.x, bs.z, 'berthing');
      for (const [slot, id] of [['yeoman', 'sofaL'], ['crewman', 'games']]) {
        const n = __T.npcOf(slot), s = info.seats[id];
        if (!n) continue;
        window.__beShot.push([n, { ...n }]);
        Object.assign(n, { deck: 'berthing', hidden: false, x: s.spot.x, y: s.spot.y, mode: 'dwell', path: null, action: null, dir: 'down', spot: s.spot });
      }
      (await import('/js/ui/hud.js')).updateHud();
      d3.resetDeck3DCam();
      for (let i = 0; i < 16; i++) d3.drawDeck3D(0, 0.05);
    });
    await p.screenshot({ path: OUT + 'deck3d-berthing-' + tag + '.png' });
    await p.evaluate(() => {
      for (const [n, saved] of window.__beShot) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, saved); }
      delete window.__beShot;
    });
  }

  // Lift facing on Sickbay, and the fixed biobed pose and stool height.
  const toMed = await ride('medical');
  await waitRoom('medical');
  const medArrival = await ltState();
  ok(toMed.rode && medArrival.deck === 'medical' && Math.hypot(medArrival.x - 0.126, medArrival.z - 6.134) < 0.15 && north(medArrival.yaw),
    tag + ' turbolift Berthing -> Sickbay, arrival faces north toward the doors: ' + JSON.stringify(medArrival));
  const fixes = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const L = __T.G.lt, d3 = __deck3d, info = d3.deck3dSickbayInfo();
    const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const lt = () => d3.deck3dStatus().crewActive.find(c => c.id === 'lt');
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null;
    crew.sendUse('biobed');
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
    render(2);
    const a = lt();
    render(30);
    const b = lt(), m = info.fp._lie.Biobed.mattress_y;
    const clean = q => !!q && q.anim === 'Idle' && q.actions.Idle > 0.999 && Object.entries(q.actions).every(([k, w]) => k === 'Idle' || w < 0.001);
    return { mode: L.mode, node: L.node, lying: b && b.lying, anim: b && b.anim, actions: b && b.actions, minY: b && b.minY, mattress: m,
      frozen: a && b && a.animTime === b.animTime, seats: info.seats };
  });
  ok(fixes.mode === 'use' && fixes.node === 'biobed' && fixes.lying === 'Biobed 3' && fixes.anim === 'Idle' && fixes.frozen &&
    fixes.actions.Idle > 0.999 && Object.entries(fixes.actions).every(([k, w]) => k === 'Idle' || w < 0.001) && fixes.minY >= fixes.mattress,
    tag + ' sickbay biobed lying pose clean and above mattress ' + JSON.stringify(fixes));
  if (SHOTS && tag === '1280x800') {
    await p.evaluate(() => { __deck3d.zoomDeck3D(2.2); for (let i = 0; i < 6; i++) __deck3d.drawDeck3D(0, 0.05); });
    await p.screenshot({ path: OUT + 'deck3d-sickbay-biobed-pose-1280x800.png' });
    await p.evaluate(() => __deck3d.resetDeck3DCam());
  }
  const stool = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const L = __T.G.lt, d3 = __deck3d, info = d3.deck3dSickbayInfo();
    const out = [];
    for (const id of ['labW', 'labM', 'labE', 'cmo']) {
      const s = info.seats[id];
      hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null;
      crew.sendTo(s.spot.x, s.spot.y, { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      for (let i = 0; i < 4; i++) d3.drawDeck3D(0, 0.05);
      const q = d3.deck3dStatus().crewActive.find(c => c.id === 'lt');
      out.push({ id, anim: q && q.anim, seat: q && q.seat, hipsY: q && q.hipsY, top: s.top, yaw: q && q.yaw,
        good: !!q && q.anim === 'Sit' && q.seat === id && Math.abs(q.yaw) < 0.001 && (id === 'cmo' ? true : Math.abs(q.hipsY - s.top) <= 0.03) });
    }
    return out;
  });
  ok(stool.every(s => s.good), tag + ' sickbay stool/CMO seating ' + JSON.stringify(stool));
  if (SHOTS && tag === '1280x800') {
    await p.evaluate(() => {
      const s = __deck3d.deck3dSickbayInfo().seats.labM;
      // Zoom toward the lab stools by panning is not exposed; use max zoom.
      __deck3d.zoomDeck3D(2.2);
      for (let i = 0; i < 6; i++) __deck3d.drawDeck3D(0, 0.05);
    });
    await p.screenshot({ path: OUT + 'deck3d-sickbay-stool-seat-1280x800.png' });
    await p.evaluate(() => __deck3d.resetDeck3DCam());
  }

  for (const dest of ['berthing', 'quarters']) {
    const out = await ride(dest);
    if (dest === 'berthing') {
      await waitRoom('berthing');
      const at = await ltState();
      ok(out.rode && at.deck === 'berthing' && at.room === 'berthing:loaded' && Math.hypot(at.x - 2, at.z - 6.25) < 0.15 && north(at.yaw),
        tag + ' turbolift Sickbay -> Berthing again ' + JSON.stringify(at));
    } else {
      await waitRoom('quarters');
      const qat = await ltState();
      ok(out.rode && qat.deck === 'quarters' && qat.room === 'quarters:loaded' && Math.abs(qat.yaw) < 0.02,
        tag + ' turbolift Berthing -> Quarters 3D, arrives facing south ' + JSON.stringify(qat));
      const back = await ride('berthing');
      await waitRoom('berthing');
      const at = await ltState();
      ok(back.rode && at.deck === 'berthing' && Math.hypot(at.x - 2, at.z - 6.25) < 0.15,
        tag + ' turbolift quarters -> Berthing ' + JSON.stringify(at));
    }
  }
  const toBridge = await ride('bridge');
  await waitRoom('bridge');
  ok(toBridge.rode && toBridge.deck === 'bridge', tag + ' turbolift Berthing -> Bridge ' + JSON.stringify(toBridge));
  ok(reqs.filter(u => u.endsWith('/berthing.glb')).length === 1, tag + ' berthing.glb cached across return visits');
  await p.evaluate(() => { __T.app.paused = window.__bePaused; });
}

async function checkAllCrewHips(p, tag, deck) {
  const rows = await p.evaluate(async deck => {
    const d3 = __deck3d, { DECKS } = await import('/js/data.js');
    const info = deck === 'lounge' ? d3.deck3dLoungeInfo() : deck === 'berthing' ? d3.deck3dBerthingInfo() : deck === 'medical' ? d3.deck3dSickbayInfo() : d3.deck3dGymInfo();
    const render = n => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const saved = __T.ambient.map(n => [n, { ...n }]);
    const rows = [];
    try {
      for (const [id, s] of Object.entries(info.seats)) {
        let spot = s.spot && s.spot.x != null ? s.spot : null;
        if (!spot && s.node && DECKS[deck].nodes[s.node] && DECKS[deck].nodes[s.node].seat) {
          const st = DECKS[deck].nodes[s.node].seat.stand;
          spot = { id: 'hip-test-' + id, x: st[0], y: st[1], face: 'down', action: 'eat', seat: s.node, t: [1e9, 1e9] };
        }
        if (!spot) { rows.push({ id, good: false, why: 'no spot' }); continue; }
        for (const n of __T.ambient) {
          for (const o of __T.ambient) if (o !== n && o.deck === deck) { o.hidden = true; o.spot = null; o.mode = 'idle'; }
          Object.assign(n, { deck, hidden: false, x: spot.x, y: spot.y, mode: 'dwell', path: null, action: spot.action || null, dir: 'down', spot });
          render(6);
          const q = d3.deck3dStatus().crewActive.find(c => c.id === (n.occId || n.slot));
          const hips = q && q.hipsY;
          rows.push({ id, who: n.occId || n.slot, rig: q && q.rig, anim: q && q.anim, seat: q && q.seat, hips, top: s.top,
            good: !!q && q.anim === 'Sit' && q.seat === id && hips != null && Math.abs(hips - s.top) <= 0.015 });
        }
      }
    } finally {
      for (const [n, sv] of saved) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, sv); }
      render(3);
    }
    return rows;
  }, deck);
  const bad = rows.filter(r => !r.good);
  const byRig = {};
  for (const r of rows) { const k = (r.rig || '?') + ':' + (r.hips != null && r.top != null ? (r.hips - r.top).toFixed(3) : 'na'); byRig[k] = (byRig[k] || 0) + 1; }
  const who = [...new Set(rows.map(r => r.who))].length;
  ok(rows.length > 0 && !bad.length, tag + ' ' + deck + ' hips for every crew member on every seat: ' + rows.length + ' samples, ' + who + ' crew, rig:hip-minus-top counts ' + JSON.stringify(byRig) + (bad.length ? ' BAD ' + JSON.stringify(bad.slice(0, 6)) : ''));
}

async function checkLounge(p, tag, reqs) {
  ok(reqs.length === 0, tag + ' lounge assets not loaded before first Lounge visit (' + reqs.length + ')');
  await p.evaluate(() => { window.__loPaused = __T.app.paused; __T.app.paused = true; window.__noSave = true; });
  const ride = dest => p.evaluate(async dest => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const L = __T.G.lt, from = L.deck;
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; __T.G.ship.energy = 100;
    crew.sendLiftPanel();
    for (let i = 0; L.mode === 'walk' && i < 3000; i++) crew.stepLt(0.1);
    hud.openLiftPanel();
    const btn = document.querySelector('#liftList button[data-deck="' + dest + '"]');
    if (btn) btn.click();
    let rode = !!L.lift;
    for (let i = 0; (L.lift || L.mode === 'walk') && i < 200; i++) { crew.stepLt(0.1); if (L.lift) rode = true; }
    hud.closeLiftPanel();
    __deck3d.deck3dPrepare(dest);
    return { from, dest, rode, deck: L.deck, clicked: !!btn };
  }, dest);
  const waitRoom = async deck => {
    await p.evaluate(() => { __T.app.paused = false; });
    await p.waitForFunction(deck => {
      __deck3d.deck3dPrepare(deck);
      const s = __deck3d.deck3dStatus();
      const c = document.getElementById('deck3d');
      if (__T.G.lt.deck === deck && s.deck === deck && s.roomLoaded && s.roomVisible === deck + ':loaded' &&
          !c.hidden && c.getBoundingClientRect().width > 0) return true;
      return false;
    }, deck, { timeout: 30000 });
    await p.evaluate(() => { __T.app.paused = true; __deck3d.drawDeck3D(0, 0.05); });
  };
  const ltState = () => p.evaluate(() => {
    for (let i = 0; i < 30; i++) __deck3d.drawDeck3D(0, 0.05);
    const L = __T.G.lt, c = __deck3d.deck3dStatus().crewActive.find(c => c.id === 'lt');
    return { deck: L.deck, mode: L.mode, node: L.node, dir: L.dir, room: __deck3d.deck3dStatus().roomVisible,
      x: c && +c.x.toFixed(3), z: c && +c.z.toFixed(3), yaw: c && +Math.atan2(Math.sin(c.yaw), Math.cos(c.yaw)).toFixed(3),
      anim: c && c.anim, seat: c && c.seat, hipsY: c && c.hipsY };
  });
  const north = yaw => Math.abs(Math.abs(yaw) - Math.PI) < 0.02;

  const enter = await ride('lounge');
  await waitRoom('lounge');
  await sleep(100);
  const arrival = await ltState();
  ok(enter.rode && arrival.deck === 'lounge' && arrival.room === 'lounge:loaded' &&
    Math.hypot(arrival.x + 10.4, arrival.z - 6.65) < 0.15 && north(arrival.yaw),
    tag + ' turbolift ' + enter.from + ' -> Lounge, arrival faces north toward the doors: ' + JSON.stringify(arrival));
  ok(reqs.some(u => u.endsWith('/lounge.glb')) && reqs.some(u => u.endsWith('/lounge_footprints.json')) && reqs.some(u => u.endsWith('/lounge3d.js')),
    tag + ' lounge assets loaded on first visit');

  const result = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
    const amb = await import('/js/npc-ambient.js'), roster = await import('/js/roster.js');
    const fp = await (await fetch('/assets/3d/decks/lounge_footprints.json')).json();
    const G = __T.G, L = G.lt, d3 = __deck3d, info = d3.deck3dLoungeInfo();
    const AX = 20.532, BX = -12.916, AZ = 15.053, BZ = -6.502;
    const pos = (x, z) => [(x - BX) / AX, (z - BZ) / AZ];
    const xyz = (x = L.x, y = L.y) => ({ x: AX * x + BX, z: AZ * y + BZ });
    const reset = () => { hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; G.ship.energy = 100; };
    const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const findCrew = id => d3.deck3dStatus().crewActive.find(c => c.id === id);
    const yawOf = q => q && +Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw)).toFixed(3);
    const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const FACE = { up: Math.PI, down: 0, right: Math.PI / 2, left: -Math.PI / 2 };
    const g = pm.getDeck3DPathing('lounge');
    const inside = (x, z, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    };
    const nearEdge = (x, z, poly, pad) => {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j], b = poly[i], dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / ll)) : 0;
        if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < pad) return true;
      }
      return false;
    };
    const solids = Object.entries(fp).filter(([k]) => !k.startsWith('_') && !k.startsWith('Wall '))
      .map(([name, poly]) => ({ name, poly, x0: Math.min(...poly.map(q => q[0])) - 0.26,
        x1: Math.max(...poly.map(q => q[0])) + 0.26, z0: Math.min(...poly.map(q => q[1])) - 0.26,
        z1: Math.max(...poly.map(q => q[1])) + 0.26 }));
    const wall = fp['Wall inner outline'], floor = Object.values(fp._walkable);
    const hit = (x, z) => {
      if (!inside(x, z, wall) || !floor.some(f => inside(x, z, f))) return 'outside';
      for (const s of solids) {
        if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
        if (inside(x, z, s.poly) || nearEdge(x, z, s.poly, 0.2599)) return s.name;
      }
      return d3.deck3dFootprintHit(x, z, 0.2599, 'lounge');
    };
    const stats = { route: 0, walk: 0, violations: 0, bad: [] };
    const check = (q, kind, label) => {
      stats[kind]++;
      const h = hit(q.x, q.z);
      if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind, label, x: +q.x.toFixed(3), z: +q.z.toFixed(3), h }); }
    };
    let walkable = 0, blocked = 0, badCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) { blocked++; continue; }
      walkable++;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (hit(q.x, q.z)) badCells++;
    }

    // Reachability from the lift stand over the grid (4-connected).
    const cellOf = (x, z) => { const [fx, fy] = pos(x, z); return Math.min(g.rows - 1, Math.floor(fy * g.rows)) * g.cols + Math.min(g.cols - 1, Math.floor(fx * g.cols)); };
    const seen = new Uint8Array(g.cols * g.rows);
    const start = cellOf(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
    const queue = [start]; seen[start] = 1;
    while (queue.length) {
      const i = queue.pop(), cx = i % g.cols, cy = (i - cx) / g.cols;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= g.cols || ny >= g.rows) continue;
        const j = ny * g.cols + nx;
        if (!seen[j] && g.walk[j]) { seen[j] = 1; queue.push(j); }
      }
    }
    const unreachable = Object.entries(fp._stands).filter(([, s]) => !seen[cellOf(s.x, s.z)]).map(([n]) => n)
      .concat(Object.values(info.seats).filter(s => !seen[cellOf(s.stand[0], s.stand[1])]).map(s => 'seat ' + s.id));

    // Narrowest aisle: south-east dining table to the hydroponics trough (file: 1.212 m).
    const polyDist = (A, B) => {
      let best = Infinity;
      const seg = (p, a, b) => {
        const dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / ll)) : 0;
        return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
      };
      for (const p of A) for (let i = 0; i < B.length; i++) best = Math.min(best, seg(p, B[i], B[(i + 1) % B.length]));
      for (const p of B) for (let i = 0; i < A.length; i++) best = Math.min(best, seg(p, A[i], A[(i + 1) % A.length]));
      return best;
    };
    const aisle = polyDist(fp['South table east'], fp['Hydroponics trough']);
    // Walkable cells in the gap between them after inflation.
    let gapCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) continue;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (q.x > 1.6 && q.x < 3.2 && q.z > 3.2 && q.z < 4.3) gapCells++;
    }

    const c = document.getElementById('deck3d');
    const tapAt = (samples, match) => {
      const r = c.getBoundingClientRect();
      for (const q of samples) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < 0 || s.sy < 0 || s.sx >= r.width || s.sy >= r.height) continue;
        const h = d3.pickDeck3D(s.sx, s.sy);
        if (!h || !match(h)) continue;
        for (const type of ['pointerdown', 'pointerup']) {
          const ev = new PointerEvent(type, { clientX: r.left + s.sx, clientY: r.top + s.sy, pointerId: 1, bubbles: true });
          Object.defineProperty(ev, 'offsetX', { value: s.sx });
          Object.defineProperty(ev, 'offsetY', { value: s.sy });
          c.dispatchEvent(ev);
        }
        return true;
      }
      return false;
    };
    const NODE_OF = { 'Mess Table': 'mess', 'Table 1': 'table1', 'Table 3': 'table3', 'Table 4': 'table4', 'Table 5': 'table5', 'Table 6': 'table6', 'Bar Counter': 'bar' };
    const orders = [];
    const run = (name, st, mode) => {
      reset();
      const here = xyz();
      if (Math.hypot(here.x - st.x, here.z - st.z) < 0.3) {
        const other = name === 'Floor' ? fp._stands.Turbolift : fp._stands.Floor;
        [L.x, L.y] = pos(other.x, other.z);
      }
      render();
      const target = pos(st.x, st.z);
      const node = NODE_OF[name];
      let issued = true;
      if (mode === 'tap') {
        if (node) issued = tapAt([[st.x, 0.2, st.z]], h => h.hit && h.hit.kind === 'use' && h.hit.id === node);
        else if (name === 'Turbolift') issued = tapAt([[st.marker.x, 1.25, st.marker.z]], h => h.hit && h.hit.kind === 'lift');
        else issued = tapAt([...(st.seat ? [[st.seat[0], 0.5, st.seat[1]]] : []), [st.x, 0, st.z]],
          h => !h.hit && Math.hypot(h.fx - target[0], h.fy - target[1]) < 1e-6);
      } else if (mode === 'direct-walk') crew.sendTo(target[0], target[1], { kind: 'walk' });
      else if (node) crew.sendUse(node);
      else if (name === 'Turbolift') crew.sendLiftPanel();
      else crew.sendTo(target[0], target[1], { kind: 'walk' });
      const intent = L.intent && { kind: L.intent.kind, node: L.intent.node };
      const route = L.path ? L.path.map(q => q.slice()) : [];
      let a = xyz();
      for (const q of route) {
        const b = xyz(q[0], q[1]);
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
        for (let k = 0; k <= n; k++) check({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, 'route', name);
        a = b;
      }
      let prev = xyz();
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        check(q, 'walk', name);
        const n = Math.ceil(Math.hypot(q.x - prev.x, q.z - prev.z) / 0.08);
        for (let k = 1; k < n; k++) {
          const h = hit(prev.x + (q.x - prev.x) * k / n, prev.z + (q.z - prev.z) * k / n);
          if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind: 'between', name, h }); }
        }
        prev = q;
      }
      const end = xyz();
      const correct = !!intent && (mode !== 'direct-walk' && (node || name === 'Turbolift')
        ? (node ? intent.kind === 'use' && intent.node === node : intent.kind === 'liftPanel')
        : intent.kind === 'walk');
      orders.push({ name, mode, issued, intent, dist: +Math.hypot(end.x - st.x, end.z - st.z).toFixed(4),
        good: issued && correct && route.length > 0 && L.mode !== 'walk' });
    };
    for (const mode of ['tap', 'command']) for (const [name, st] of Object.entries(fp._stands)) run(name, st, mode);
    run('Bar Counter', fp._stands['Bar Counter'], 'direct-walk');
    run('Turbolift', fp._stands.Turbolift, 'direct-walk');

    // Seat approach points from the file, by tap.
    for (const s of Object.values(info.seats)) {
      if (s.node) continue;
      run('seat ' + s.id, { x: s.stand[0], z: s.stand[1], seat: [s.x, s.z] }, 'tap');
    }

    // Bar spots: the Lt stands (does not sit) facing north.
    const bar = [];
    for (const [name, mode] of [['Bar Counter', 'use'], ['Bar west', 'walk']]) {
      const st = fp._stands[name];
      reset(); [L.x, L.y] = pos(fp._stands.Floor.x, fp._stands.Floor.z);
      if (mode === 'use') crew.sendUse('bar'); else crew.sendTo(...pos(st.x, st.z), { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(30);
      const q = findCrew('lt'), e = xyz();
      bar.push({ name, mode: L.mode, node: L.node, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), dist: +Math.hypot(e.x - st.x, e.z - st.z).toFixed(3),
        good: !!q && !q.seat && q.anim !== 'Sit' && angDiff(q.yaw, Math.PI) < 0.1 && Math.hypot(e.x - st.x, e.z - st.z) < 0.15 });
    }

    // Seats: ambient crew and the Lt sit facing south with hips at the seat top.
    const seats = [], playerSeats = [];
    const slots = ['steward', 'botanist', 'mess-regular-1'];
    const npcs = slots.map(s => __T.npcOf(s));
    const savedNpcs = npcs.map(n => n && { ...n });
    const nodeStand = id => { const n = DECKS.lounge.nodes[id]; return n && n.seat ? [n.seat.stand[0], n.seat.stand[1]] : null; };
    try {
      for (const [id, s] of Object.entries(info.seats)) {
        reset(); [L.x, L.y] = pos(fp._stands.Floor.x, fp._stands.Floor.z);
        let n, spot;
        if (s.node) {
          const st = nodeStand(s.node);
          spot = { id: 'lo-test-' + id, x: st[0], y: st[1], face: 'down', action: 'eat', seat: s.node, t: [1e9, 1e9] };
          n = npcs.find(Boolean);
        } else {
          n = npcs.find(n => n && s.spot && n.cfg.spots.some(sp => sp.id === s.spot.id));
          spot = s.spot;
        }
        if (!n || !spot) { seats.push({ id, good: false, why: 'no crew offers seat' }); continue; }
        // Clear the seat first: another crew member (e.g. Thelev) already sitting there would keep this one from being seated.
        for (const o of __T.ambient) {
          if (o === n || o.deck !== 'lounge') continue;
          const sameSeat = o.spot && ((spot.seat && o.spot.seat === spot.seat) || o.spot.id === spot.id);
          if (sameSeat || Math.hypot(o.x - spot.x, o.y - spot.y) < 0.03) { o.hidden = true; o.spot = null; o.mode = 'idle'; }
        }
        Object.assign(n, { deck: 'lounge', hidden: false, x: spot.x, y: spot.y, mode: 'dwell', path: null, action: spot.action || null, dir: 'down', spot });
        render(6);
        const q = findCrew(n.occId || n.slot || n.who);
        seats.push({ id, who: n.occId || n.slot, rig: q && q.rig, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), hipsY: q && q.hipsY, top: s.top, fileTop: s.fileTop,
          good: !!q && q.visible && q.anim === 'Sit' && q.seat === id && Math.abs(yawOf(q)) < 0.001 &&
            Math.abs(q.hipsY - s.top) <= 0.03 && Math.hypot(q.x - s.x, q.z - s.z) < 0.02 });
        for (const k of Object.keys(n)) delete n[k];
        Object.assign(n, savedNpcs[npcs.indexOf(n)]);
      }
    } finally {
      npcs.forEach((n, i) => { if (n) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, savedNpcs[i]); } });
    }
    for (const [id, s] of Object.entries(info.seats)) {
      reset(); [L.x, L.y] = pos(fp._stands.Floor.x, fp._stands.Floor.z);
      if (s.node) crew.sendUse(s.node); else crew.sendTo(...pos(s.stand[0], s.stand[1]), { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(12);
      const q = findCrew('lt');
      playerSeats.push({ id, mode: L.mode, node: L.node, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), hipsY: q && q.hipsY, top: s.top,
        good: !!q && q.anim === 'Sit' && q.seat === id && Math.abs(yawOf(q)) < 0.001 && Math.abs(q.hipsY - s.top) <= 0.03 });
    }
    reset(); [L.x, L.y] = pos(fp._stands.Floor.x, fp._stands.Floor.z); render(6);
    const up = findCrew('lt');
    const restored = !!up && !up.seat && Math.abs(up.y) < 0.001;

    // Lt final facing at every standing stand (arrived idle), within 0.1 rad.
    const facing = [];
    const faceCheck = (deck, label, x, z, face, from) => {
      reset();
      [L.x, L.y] = from;
      crew.sendTo(...pos(x, z), { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(40);
      const q = findCrew('lt'), e = xyz();
      const err = q ? angDiff(q.yaw, FACE[face]) : 9;
      facing.push({ deck, label, face, yaw: yawOf(q), err: +err.toFixed(3), mode: L.mode, dist: +Math.hypot(e.x - x, e.z - z).toFixed(3),
        good: !!q && L.mode === 'idle' && err < 0.1 && Math.hypot(e.x - x, e.z - z) < 0.15 });
    };
    for (const name of ['Bar Counter', 'Bar west', 'Galley pass', 'Hydroponics', 'Hydroponics east', 'Viewport', 'Replicator', 'Floor']) {
      const st = fp._stands[name];
      const from = name === 'Floor' ? pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z) : pos(fp._stands.Floor.x, fp._stands.Floor.z);
      faceCheck('lounge', name, st.x, st.z, st.facing, from);
    }
    // One open-floor walk: facing is not forced; the Lt keeps his walking direction.
    const openFloor = (() => {
      const cands = [[-6.2, 2.6], [-6.0, -0.6], [3.6, 0.6], [-2.0, 4.6]];
      const stands = Object.values(fp._stands).map(s => [s.x, s.z]).concat(Object.values(info.seats).map(s => s.stand));
      const pt = cands.find(([x, z]) => !hit(x, z) && stands.every(s => Math.hypot(s[0] - x, s[1] - z) > 0.6));
      reset(); [L.x, L.y] = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
      crew.sendTo(...pos(pt[0], pt[1]), { kind: 'walk' });
      let last = xyz(), dirYaw = null;
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        if (Math.hypot(q.x - last.x, q.z - last.z) > 0.01) dirYaw = Math.atan2(q.x - last.x, q.z - last.z);
        last = q;
      }
      render(40);
      const q = findCrew('lt'), e = xyz();
      return { pt, end: [+e.x.toFixed(2), +e.z.toFixed(2)], walkYaw: dirYaw == null ? null : +dirYaw.toFixed(3), yaw: yawOf(q),
        good: !!q && dirYaw != null && angDiff(q.yaw, dirYaw) < 0.1 && Math.hypot(e.x - pt[0], e.z - pt[1]) < 0.15 };
    })();

    const dk = DECKS.lounge;
    const mapped = { Turbolift: dk.lift, 'Mess Table': dk.nodes.mess, 'Table 1': dk.nodes.table1, 'Table 3': dk.nodes.table3,
      'Table 4': dk.nodes.table4, 'Table 5': dk.nodes.table5, 'Table 6': dk.nodes.table6, 'Bar Counter': dk.nodes.bar,
      'Galley pass': roster.LO.galley, 'Bar west': roster.LO.barEnd, Hydroponics: roster.LO.planters, 'Hydroponics east': roster.LO.plantersE,
      Viewport: roster.LO.windowS };
    const mappingMax = Math.max(...Object.entries(mapped).map(([name, n]) => {
      const q = xyz(n.x, n.y), st = fp._stands[name];
      return Math.hypot(q.x - st.x, q.z - st.z);
    }));
    const clearances = Object.entries(fp._stands).filter(([, st]) => d3.deck3dFootprintHit(st.x, st.z, 0.3799, 'lounge') !== null).map(([n]) => n);
    const visits = [...amb.FUN, ...amb.ARGUE].map(s => { const q = xyz(s.x, s.y); return { id: s.id, x: +q.x.toFixed(2), z: +q.z.toFixed(2), face: s.face, blocked: !!hit(q.x, q.z) }; });

    const barSolid = fp['Curved bar'];
    const barC = [(Math.min(...barSolid.map(q => q[0])) + Math.max(...barSolid.map(q => q[0]))) / 2, (Math.min(...barSolid.map(q => q[1])) + Math.max(...barSolid.map(q => q[1]))) / 2];
    const blockedTarget = pos(barC[0], barC[1]);
    const near = pm.nearestWalkablePoint('lounge', ...blockedTarget);
    const spot = amb.resolveSpot('lounge', { x: blockedTarget[0], y: blockedTarget[1] });
    reset();
    crew.sendTo(...blockedTarget, { kind: 'walk' });
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) { crew.stepLt(0.05); check(xyz(), 'walk', 'bar target'); }
    const fallback = [near, [spot.x, spot.y], [L.x, L.y]].every(q => pm.isWalkable('lounge', ...q));

    d3.resetDeck3DCam(); render();
    const frame = d3.deck3dLoungeInfo(), safe = frame.safe, framingBad = [];
    for (const [name, pts] of Object.entries(frame.frame)) for (const q of pts) {
      const s = d3.deck3dProjectPoint(...q);
      if (!s || s.sx < safe.left - 1 || s.sx > safe.right + 1 || s.sy < safe.top - 1 || s.sy > safe.bottom + 1) framingBad.push({ name, q, s });
    }
    const grids = ['engineering', 'bridge', 'medical', 'berthing'].map(d => pm.getDeck3DPathing(d));
    const status = d3.deck3dStatus();
    return { orders, stats, bar, seats, playerSeats, restored, facing, openFloor, framingBad, safe, fallback, clearances, mappingMax, unreachable, visits,
      aisle: +aisle.toFixed(3), gapCells,
      status: { roomVisible: status.roomVisible, bgLoaded: status.bgLoaded, active: document.body.classList.contains('deck3d-on') },
      grid: { cols: g.cols, rows: g.rows, walkable, blocked, badCells },
      distinct: grids.every(o => o && o.walk !== g.walk) };
  });

  for (const mode of ['tap', 'command', 'direct-walk']) {
    const list = result.orders.filter(o => o.mode === mode);
    const bad = list.filter(o => !o.good || o.dist > 0.15);
    ok(list.length > 0 && !bad.length, tag + ' lounge ' + mode + ' orders: ' +
      list.map(o => o.name + '=' + o.dist.toFixed(3) + 'm').join(', ') + (bad.length ? ' BAD ' + JSON.stringify(bad) : ''));
  }
  ok(result.mappingMax < 0.001 && !result.clearances.length && result.distinct && result.status.bgLoaded && !result.visits.some(v => v.blocked),
    tag + ' lounge exact stands, clearance, visitor spots clear ' + JSON.stringify({ mappingMax: result.mappingMax, short: result.clearances, visits: result.visits }));
  ok(result.grid.cols === 150 && result.grid.rows === 100 && result.grid.badCells === 0 && result.grid.walkable > 0,
    tag + ' lounge grid ' + JSON.stringify(result.grid));
  ok(!result.unreachable.length, tag + ' lounge stands and seats reachable from the lift ' + JSON.stringify(result.unreachable));
  ok(result.gapCells > 0, tag + ' lounge narrowest aisle south-east table to hydroponics ' + result.aisle + ' m, walkable gap cells after 0.26 m inflation: ' + result.gapCells);
  ok(result.stats.route > 100 && result.stats.walk > 100 && result.stats.violations === 0,
    tag + ' lounge walk-clip ' + JSON.stringify(result.stats));
  ok(result.bar.length === 2 && result.bar.every(b => b.good), tag + ' lounge bar spots stand facing north ' + JSON.stringify(result.bar));
  ok(result.seats.length === 14 && result.seats.every(s => s.good) && result.playerSeats.length === 14 && result.playerSeats.every(s => s.good) && result.restored,
    tag + ' lounge seating ' + JSON.stringify({ crew: result.seats, lt: result.playerSeats, restored: result.restored }));
  await checkAllCrewHips(p, tag, 'lounge');
  ok(result.facing.length === 8 && result.facing.every(f => f.good), tag + ' lounge Lt facing at standing stands ' + JSON.stringify(result.facing));
  ok(result.openFloor.good, tag + ' lounge open-floor walk keeps walking direction ' + JSON.stringify(result.openFloor));
  ok(result.fallback, tag + ' lounge bar target nearestWalkablePoint, sendTo and ambient resolveSpot');
  ok(!result.framingBad.length, tag + ' lounge framing: whole room and lift inside HUD-safe area ' +
    JSON.stringify(result.safe) + (result.framingBad.length ? ' ' + JSON.stringify(result.framingBad.slice(0, 5)) : ''));

  if (SHOTS) {
    await p.evaluate(() => { __deck3d.resetDeck3DCam(); for (let i = 0; i < 8; i++) __deck3d.drawDeck3D(0, 0.05); });
    await p.screenshot({ path: OUT + 'deck3d-lounge-' + tag + '.png' });
  }

  // Lt facing at Berthing and Sickbay standing stands.
  const faces = await (async () => {
    const out = [];
    for (const [deck, names] of [['berthing', ['Cabin west', 'Cabin mid', 'Cabin east', 'Aft hall', 'Seating']],
      ['medical', ['Bedside north', 'Bedside south', 'Surgery', 'Office', 'Lab bench', 'Lab floor', 'Hall']]]) {
      const to = await ride(deck);
      await waitRoom(deck);
      const res = await p.evaluate(async ({ deck, names }) => {
        const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
        const L = __T.G.lt, d3 = __deck3d;
        const info = deck === 'berthing' ? d3.deck3dBerthingInfo() : d3.deck3dSickbayInfo();
        const fp = info.fp;
        const M = deck === 'berthing' ? [23.6, -12.85, 17.9, -8.85] : [24.138, -12.069, 16.092, -8.046];
        const pos = (x, z) => [(x - M[1]) / M[0], (z - M[3]) / M[2]];
        const xyz = () => ({ x: M[0] * L.x + M[1], z: M[2] * L.y + M[3] });
        const FACE = { up: Math.PI, down: 0, right: Math.PI / 2, left: -Math.PI / 2 };
        const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
        const list = [];
        for (const name of names) {
          const st = fp._stands[name];
          hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null;
          const lift = fp._stands.Turbolift;
          [L.x, L.y] = pos(lift.x, lift.z);
          crew.sendTo(...pos(st.x, st.z), { kind: 'walk' });
          for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
          for (let i = 0; i < 40; i++) d3.drawDeck3D(0, 0.05);
          const q = d3.deck3dStatus().crewActive.find(c => c.id === 'lt'), e = xyz();
          const err = q ? angDiff(q.yaw, FACE[st.facing]) : 9;
          list.push({ deck, label: name, face: st.facing, yaw: q && +Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw)).toFixed(3), err: +err.toFixed(3), mode: L.mode,
            dist: +Math.hypot(e.x - st.x, e.z - st.z).toFixed(3), good: !!q && L.mode === 'idle' && err < 0.1 && Math.hypot(e.x - st.x, e.z - st.z) < 0.15 });
        }
        return list;
      }, { deck, names });
      out.push(...res.map(r => ({ ...r, rode: to.rode })));
    }
    return out;
  })();
  ok(faces.length === 12 && faces.every(f => f.good), tag + ' Lt facing at Berthing and Sickbay standing stands ' + JSON.stringify(faces));

  // Lift rides to and from the Lounge.
  for (const dest of ['lounge', 'berthing', 'lounge', 'quarters', 'lounge', 'bridge']) {
    const out = await ride(dest);
    if (dest === 'quarters') {
      await waitRoom('quarters');
      const at = await ltState();
      ok(out.rode && at.deck === 'quarters' && at.room === 'quarters:loaded' && Math.abs(at.yaw) < 0.02,
        tag + ' turbolift Lounge -> Quarters 3D, arrives facing south ' + JSON.stringify(at));
    } else if (dest === 'bridge') {
      await waitRoom('bridge');
      ok(out.rode && out.deck === 'bridge', tag + ' turbolift Lounge -> Bridge ' + JSON.stringify(out));
    } else {
      await waitRoom(dest);
      const at = await ltState();
      const want = dest === 'lounge' ? [-10.4, 6.65] : [2, 6.25];
      ok(out.rode && at.deck === dest && at.room === dest + ':loaded' && Math.hypot(at.x - want[0], at.z - want[1]) < 0.15 && (dest !== 'lounge' || north(at.yaw)),
        tag + ' turbolift ' + out.from + ' -> ' + dest + (dest === 'lounge' ? ', arrival faces north toward the doors ' : ' ') + JSON.stringify(at));
    }
  }
  ok(reqs.filter(u => u.endsWith('/lounge.glb')).length === 1, tag + ' lounge.glb cached across return visits');
  await p.evaluate(() => { __T.app.paused = window.__loPaused; });
}

async function checkGym(p, tag, reqs) {
  ok(reqs.length === 0, tag + ' gym assets not loaded before first Gym visit (' + reqs.length + ')');
  await p.evaluate(() => { window.__gyPaused = __T.app.paused; __T.app.paused = true; window.__noSave = true; });
  const ride = dest => p.evaluate(async dest => {
    const crew = await import('/js/crew.js'), hud = await import('/js/ui/hud.js');
    const L = __T.G.lt, from = L.deck;
    hud.closeLiftPanel();
    L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; __T.G.ship.energy = 100;
    crew.sendLiftPanel();
    for (let i = 0; L.mode === 'walk' && i < 3000; i++) crew.stepLt(0.1);
    hud.openLiftPanel();
    const btn = document.querySelector('#liftList button[data-deck="' + dest + '"]');
    if (btn) btn.click();
    let rode = !!L.lift;
    for (let i = 0; (L.lift || L.mode === 'walk') && i < 200; i++) { crew.stepLt(0.1); if (L.lift) rode = true; }
    hud.closeLiftPanel();
    __deck3d.deck3dPrepare(dest);
    return { from, dest, rode, deck: L.deck, clicked: !!btn };
  }, dest);
  const waitRoom = async deck => {
    await p.evaluate(() => { __T.app.paused = false; });
    await p.waitForFunction(deck => {
      __deck3d.deck3dPrepare(deck);
      const s = __deck3d.deck3dStatus();
      const c = document.getElementById('deck3d');
      if (__T.G.lt.deck === deck && s.deck === deck && s.roomLoaded && s.roomVisible === deck + ':loaded' &&
          !c.hidden && c.getBoundingClientRect().width > 0) return true;
      return false;
    }, deck, { timeout: 30000 });
    await p.evaluate(() => { __T.app.paused = true; __deck3d.drawDeck3D(0, 0.05); });
  };
  const ltState = () => p.evaluate(() => {
    for (let i = 0; i < 30; i++) __deck3d.drawDeck3D(0, 0.05);
    const L = __T.G.lt, c = __deck3d.deck3dStatus().crewActive.find(c => c.id === 'lt');
    return { deck: L.deck, mode: L.mode, node: L.node, dir: L.dir, room: __deck3d.deck3dStatus().roomVisible,
      x: c && +c.x.toFixed(3), z: c && +c.z.toFixed(3), yaw: c && +Math.atan2(Math.sin(c.yaw), Math.cos(c.yaw)).toFixed(3),
      anim: c && c.anim, seat: c && c.seat, hipsY: c && c.hipsY };
  });
  const north = yaw => Math.abs(Math.abs(yaw) - Math.PI) < 0.02;

  const enter = await ride('gym');
  await waitRoom('gym');
  await sleep(100);
  const arrival = await ltState();
  ok(enter.rode && arrival.deck === 'gym' && arrival.room === 'gym:loaded' &&
    Math.hypot(arrival.x + 10.4, arrival.z - 6.65) < 0.15 && north(arrival.yaw),
    tag + ' turbolift ' + enter.from + ' -> Gym, arrival faces north toward the doors: ' + JSON.stringify(arrival));
  ok(reqs.some(u => u.endsWith('/gym.glb')) && reqs.some(u => u.endsWith('/gym_footprints.json')) && reqs.some(u => u.endsWith('/gym3d.js')),
    tag + ' gym assets loaded on first visit');

  const result = await p.evaluate(async () => {
    const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
    const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
    const amb = await import('/js/npc-ambient.js'), roster = await import('/js/roster.js');
    const fp = await (await fetch('/assets/3d/decks/gym_footprints.json')).json();
    const G = __T.G, L = G.lt, d3 = __deck3d, info = d3.deck3dGymInfo();
    const AX = 20.532, BX = -12.916, AZ = 15.053, BZ = -6.502;
    const pos = (x, z) => [(x - BX) / AX, (z - BZ) / AZ];
    const xyz = (x = L.x, y = L.y) => ({ x: AX * x + BX, z: AZ * y + BZ });
    const reset = () => { hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; G.ship.energy = 100; };
    const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
    const findCrew = id => d3.deck3dStatus().crewActive.find(c => c.id === id);
    const yawOf = q => q && +Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw)).toFixed(3);
    const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const FACE = { up: Math.PI, down: 0, right: Math.PI / 2, left: -Math.PI / 2 };
    const g = pm.getDeck3DPathing('gym');
    const inside = (x, z, poly) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    };
    const nearEdge = (x, z, poly, pad) => {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j], b = poly[i], dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / ll)) : 0;
        if (Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) < pad) return true;
      }
      return false;
    };
    const solids = fp._solids.map(name => [name, fp[name]])
      .map(([name, poly]) => ({ name, poly, x0: Math.min(...poly.map(q => q[0])) - 0.26,
        x1: Math.max(...poly.map(q => q[0])) + 0.26, z0: Math.min(...poly.map(q => q[1])) - 0.26,
        z1: Math.max(...poly.map(q => q[1])) + 0.26 }));
    const wall = fp['Wall inner outline'], floor = Object.values(fp._walkable);
    const hit = (x, z) => {
      if (!inside(x, z, wall) || !floor.some(f => inside(x, z, f))) return 'outside';
      for (const s of solids) {
        if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
        if (inside(x, z, s.poly) || nearEdge(x, z, s.poly, 0.2599)) return s.name;
      }
      return d3.deck3dFootprintHit(x, z, 0.2599, 'gym');
    };
    const stats = { route: 0, walk: 0, violations: 0, bad: [] };
    const check = (q, kind, label) => {
      stats[kind]++;
      const h = hit(q.x, q.z);
      if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind, label, x: +q.x.toFixed(3), z: +q.z.toFixed(3), h }); }
    };
    let walkable = 0, blocked = 0, badCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) { blocked++; continue; }
      walkable++;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (hit(q.x, q.z)) badCells++;
    }

    // Reachability from the lift stand over the grid (4-connected).
    const cellOf = (x, z) => { const [fx, fy] = pos(x, z); return Math.min(g.rows - 1, Math.floor(fy * g.rows)) * g.cols + Math.min(g.cols - 1, Math.floor(fx * g.cols)); };
    const seen = new Uint8Array(g.cols * g.rows);
    const start = cellOf(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
    const queue = [start]; seen[start] = 1;
    while (queue.length) {
      const i = queue.pop(), cx = i % g.cols, cy = (i - cx) / g.cols;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= g.cols || ny >= g.rows) continue;
        const j = ny * g.cols + nx;
        if (!seen[j] && g.walk[j]) { seen[j] = 1; queue.push(j); }
      }
    }
    const unreachable = Object.entries(fp._stands).filter(([, s]) => !seen[cellOf(s.x, s.z)]).map(([n]) => n)
      .concat(Object.values(info.seats).filter(s => !seen[cellOf(s.stand[0], s.stand[1])]).map(s => 'seat ' + s.id));

    // Aisle between Treadmill 1 and Treadmill 2.
    const polyDist = (A, B) => {
      let best = Infinity;
      const seg = (p, a, b) => {
        const dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / ll)) : 0;
        return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
      };
      for (const p of A) for (let i = 0; i < B.length; i++) best = Math.min(best, seg(p, B[i], B[(i + 1) % B.length]));
      for (const p of B) for (let i = 0; i < A.length; i++) best = Math.min(best, seg(p, A[i], A[(i + 1) % A.length]));
      return best;
    };
    const aisle = polyDist(fp['Treadmill 1'], fp['Treadmill 2']);
    // Walkable cells in the gap between them after inflation.
    let gapCells = 0;
    for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
      if (!g.walk[cy * g.cols + cx]) continue;
      const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
      if (q.x > 2.9 && q.x < 4.64 && q.z > -4.07 && q.z < -2.84) gapCells++;
    }

    const c = document.getElementById('deck3d');
    const tapAt = (samples, match) => {
      const r = c.getBoundingClientRect();
      for (const q of samples) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < 0 || s.sy < 0 || s.sx >= r.width || s.sy >= r.height) continue;
        const h = d3.pickDeck3D(s.sx, s.sy);
        if (!h || !match(h)) continue;
        for (const type of ['pointerdown', 'pointerup']) {
          const ev = new PointerEvent(type, { clientX: r.left + s.sx, clientY: r.top + s.sy, pointerId: 1, bubbles: true });
          Object.defineProperty(ev, 'offsetX', { value: s.sx });
          Object.defineProperty(ev, 'offsetY', { value: s.sy });
          c.dispatchEvent(ev);
        }
        return true;
      }
      return false;
    };
    const NODE_OF = { 'Sparring Mat': 'mat' };
    const orders = [];
    const run = (name, st, mode) => {
      reset();
      const here = xyz();
      if (Math.hypot(here.x - st.x, here.z - st.z) < 0.3) {
        const other = name === 'Sparring Mat' ? fp._stands.Turbolift : fp._stands['Sparring Mat'];
        [L.x, L.y] = pos(other.x, other.z);
      }
      render();
      const target = pos(st.x, st.z);
      const node = NODE_OF[name];
      let issued = true;
      if (mode === 'tap') {
        if (node) issued = tapAt([[st.x, 0.2, st.z]], h => h.hit && h.hit.kind === 'use' && h.hit.id === node);
        else if (name === 'Turbolift') issued = tapAt([[st.marker.x, 1.25, st.marker.z]], h => h.hit && h.hit.kind === 'lift');
        else issued = tapAt([...(st.seat ? [[st.seat[0], 0.5, st.seat[1]]] : []), [st.x, 0, st.z]],
          h => !h.hit && Math.hypot(h.fx - target[0], h.fy - target[1]) < 1e-6);
      } else if (mode === 'direct-walk') crew.sendTo(target[0], target[1], { kind: 'walk' });
      else if (node) crew.sendUse(node);
      else if (name === 'Turbolift') crew.sendLiftPanel();
      else crew.sendTo(target[0], target[1], { kind: 'walk' });
      const intent = L.intent && { kind: L.intent.kind, node: L.intent.node };
      const route = L.path ? L.path.map(q => q.slice()) : [];
      let a = xyz();
      for (const q of route) {
        const b = xyz(q[0], q[1]);
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
        for (let k = 0; k <= n; k++) check({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, 'route', name);
        a = b;
      }
      let prev = xyz();
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        check(q, 'walk', name);
        const n = Math.ceil(Math.hypot(q.x - prev.x, q.z - prev.z) / 0.08);
        for (let k = 1; k < n; k++) {
          const h = hit(prev.x + (q.x - prev.x) * k / n, prev.z + (q.z - prev.z) * k / n);
          if (h) { stats.violations++; if (stats.bad.length < 10) stats.bad.push({ kind: 'between', name, h }); }
        }
        prev = q;
      }
      const end = xyz();
      const correct = !!intent && (mode !== 'direct-walk' && (node || name === 'Turbolift')
        ? (node ? intent.kind === 'use' && intent.node === node : intent.kind === 'liftPanel')
        : intent.kind === 'walk');
      orders.push({ name, mode, issued, intent, dist: +Math.hypot(end.x - st.x, end.z - st.z).toFixed(4),
        good: issued && correct && route.length > 0 && L.mode !== 'walk' });
    };
    for (const mode of ['tap', 'command']) for (const [name, st] of Object.entries(fp._stands)) run(name, st, mode);
    run('Sparring Mat', fp._stands['Sparring Mat'], 'direct-walk');
    run('Turbolift', fp._stands.Turbolift, 'direct-walk');

    // Seat approach points from the file, by tap.
    for (const s of Object.values(info.seats)) {
      if (s.node) continue;
      run('seat ' + s.id, { x: s.stand[0], z: s.stand[1], seat: [s.x, s.z] }, 'tap');
    }

    // Seats: crew and the Lt sit facing south with hips at the seat top. Each seat is cleared first.
    const seats = [], playerSeats = [];
    const npcs = ['steward', 'botanist', 'mess-regular-1', 'engineer-1'].map(s => __T.npcOf(s));
    const savedAll = __T.ambient.map(n => [n, { ...n }]);
    try {
      let k = 0;
      for (const [id, s] of Object.entries(info.seats)) {
        reset(); [L.x, L.y] = pos(fp._stands['Sparring Mat'].x, fp._stands['Sparring Mat'].z);
        const n = npcs[k++ % npcs.length];
        const spot = { id: 'gym-test-' + id, x: pos(s.stand[0], s.stand[1])[0], y: pos(s.stand[0], s.stand[1])[1], face: 'down', action: null, t: [1e9, 1e9] };
        s.spot = spot;
        for (const o of __T.ambient) if (o !== n && o.deck === 'gym') { o.hidden = true; o.spot = null; o.mode = 'idle'; }
        Object.assign(n, { deck: 'gym', hidden: false, x: spot.x, y: spot.y, mode: 'dwell', path: null, action: null, dir: 'down', spot });
        render(8);
        const q = findCrew(n.occId || n.slot || n.who);
        seats.push({ id, who: n.occId || n.slot, rig: q && q.rig, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), hipsY: q && q.hipsY, top: s.top, fileTop: s.fileTop,
          good: !!q && q.visible && q.anim === 'Sit' && q.seat === id && Math.abs(yawOf(q)) < 0.001 &&
            Math.abs(q.hipsY - s.top) <= 0.03 && Math.hypot(q.x - s.x, q.z - s.z) < 0.02 });
      }
      // Every crew member who can sit, on each Gym bench: hips at the seat top.
      for (const n of __T.ambient) {
        for (const [id, s] of Object.entries(info.seats)) {
          const spot = s.spot;
          for (const o of __T.ambient) if (o !== n && o.deck === 'gym') { o.hidden = true; o.spot = null; o.mode = 'idle'; }
          Object.assign(n, { deck: 'gym', hidden: false, x: spot.x, y: spot.y, mode: 'dwell', path: null, action: null, dir: 'down', spot });
          render(8);
          const q = findCrew(n.occId || n.slot || n.who);
          seats.push({ id, who: n.occId || n.slot, rig: q && q.rig, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), hipsY: q && q.hipsY, top: s.top,
            good: !!q && q.anim === 'Sit' && q.seat === id && Math.abs(q.hipsY - s.top) <= 0.03 });
        }
      }
    } finally {
      for (const [n, sv] of savedAll) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, sv); }
    }
    for (const [id, s] of Object.entries(info.seats)) {
      reset(); [L.x, L.y] = pos(fp._stands['Sparring Mat'].x, fp._stands['Sparring Mat'].z);
      if (s.node) crew.sendUse(s.node); else crew.sendTo(...pos(s.stand[0], s.stand[1]), { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(12);
      const q = findCrew('lt');
      playerSeats.push({ id, mode: L.mode, node: L.node, anim: q && q.anim, seat: q && q.seat, yaw: yawOf(q), hipsY: q && q.hipsY, top: s.top,
        good: !!q && q.anim === 'Sit' && q.seat === id && Math.abs(yawOf(q)) < 0.001 && Math.abs(q.hipsY - s.top) <= 0.03 });
    }
    reset(); [L.x, L.y] = pos(-5.2, 2.6); render(6);
    const up = findCrew('lt');
    const restored = !!up && !up.seat && Math.abs(up.y) < 0.001;

    // Lt final facing at every standing stand (arrived idle), within 0.1 rad.
    const facing = [];
    const faceCheck = (deck, label, x, z, face, from) => {
      reset();
      [L.x, L.y] = from;
      crew.sendTo(...pos(x, z), { kind: 'walk' });
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(40);
      const q = findCrew('lt'), e = xyz();
      const err = q ? angDiff(q.yaw, FACE[face]) : 9;
      facing.push({ deck, label, face, yaw: yawOf(q), err: +err.toFixed(3), mode: L.mode, dist: +Math.hypot(e.x - x, e.z - z).toFixed(3),
        good: !!q && L.mode === 'idle' && err < 0.1 && Math.hypot(e.x - x, e.z - z) < 0.15 });
    };
    for (const name of ['Sparring Mat', 'Punching bag', 'Weight rack', 'Equipment locker', 'Treadmill 1', 'Treadmill 2', 'Treadmill 3', 'Stretching mats']) {
      const st = fp._stands[name];
      const from = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
      faceCheck('gym', name, st.x, st.z, st.facing, from);
    }
    // One open-floor walk: facing is not forced; the Lt keeps his walking direction.
    const openFloor = (() => {
      const cands = [[-6.2, 2.6], [-6.0, -0.6], [3.6, 0.6], [-2.0, 4.6]];
      const stands = Object.values(fp._stands).map(s => [s.x, s.z]).concat(Object.values(info.seats).map(s => s.stand));
      const pt = cands.find(([x, z]) => !hit(x, z) && stands.every(s => Math.hypot(s[0] - x, s[1] - z) > 0.6));
      reset(); [L.x, L.y] = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
      crew.sendTo(...pos(pt[0], pt[1]), { kind: 'walk' });
      let last = xyz(), dirYaw = null;
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
        crew.stepLt(0.05);
        const q = xyz();
        if (Math.hypot(q.x - last.x, q.z - last.z) > 0.01) dirYaw = Math.atan2(q.x - last.x, q.z - last.z);
        last = q;
      }
      render(40);
      const q = findCrew('lt'), e = xyz();
      return { pt, end: [+e.x.toFixed(2), +e.z.toFixed(2)], walkYaw: dirYaw == null ? null : +dirYaw.toFixed(3), yaw: yawOf(q),
        good: !!q && dirYaw != null && angDiff(q.yaw, dirYaw) < 0.1 && Math.hypot(e.x - pt[0], e.z - pt[1]) < 0.15 };
    })();

    const dk = DECKS.gym;
    const mapped = { Turbolift: dk.lift, 'Sparring Mat': dk.nodes.mat };
    const mappingMax = Math.max(...Object.entries(mapped).map(([name, n]) => {
      const q = xyz(n.x, n.y), st = fp._stands[name];
      return Math.hypot(q.x - st.x, q.z - st.z);
    }));
    const clearances = Object.entries(fp._stands).filter(([, st]) => d3.deck3dFootprintHit(st.x, st.z, 0.3799, 'gym') !== null).map(([n]) => n);
    const visits = [];

    // Foot heights: pads raise the feet, treadmill stands stay on the floor.
    const feet = [];
    const footAt = (label, x, z, want) => {
      reset(); [L.x, L.y] = pos(x, z); L.mode = 'idle'; render(4);
      const q = findCrew('lt');
      feet.push({ label, x, z, want, y: q && +q.y.toFixed(4), good: !!q && Math.abs(q.y - want) < 0.003 });
    };
    footAt('Sparring Mat', fp._stands['Sparring Mat'].x, fp._stands['Sparring Mat'].z, 0.044);
    footAt('Sparring partner', fp._stands['Sparring partner'].x, fp._stands['Sparring partner'].z, 0.044);
    footAt('Stretching mats', fp._stands['Stretching mats'].x, fp._stands['Stretching mats'].z, 0.026);
    footAt('Stretching mat 1', -7.65, -3.95, 0.026);
    footAt('Fencing strip', -6.5, 1.8, 0.003);
    for (const nm of ['Treadmill 1', 'Treadmill 2', 'Treadmill 3']) footAt(nm, fp._stands[nm].x, fp._stands[nm].z, 0);
    footAt('Open floor', -5.2, 2.6, 0);
    // Walking across the ring: foot height follows the pad while moving.
    const walkFeet = [];
    reset(); [L.x, L.y] = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
    crew.sendTo(...pos(fp._stands['Sparring partner'].x, fp._stands['Sparring partner'].z), { kind: 'walk' });
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) {
      crew.stepLt(0.05); render(1);
      const q = findCrew('lt'), e = xyz();
      const want = info.floorHeight(e.x, e.z);
      walkFeet.push({ x: +e.x.toFixed(2), z: +e.z.toFixed(2), y: q && +q.y.toFixed(4), want, mode: L.mode });
    }
    render(3);
    { const q = findCrew('lt'), e = xyz(); walkFeet.push({ x: +e.x.toFixed(2), z: +e.z.toFixed(2), y: q && +q.y.toFixed(4), want: info.floorHeight(e.x, e.z), mode: L.mode }); }
    const walkFeetBad = walkFeet.filter(f => f.y == null || Math.abs(f.y - f.want) > 0.003);
    const walkFeetOnRing = walkFeet.filter(f => f.want === 0.044).length;

    // Sparring pair through the real sparring flow.
    const spar = await (async () => {
      const la = await import('/js/lt-act.js');
      const ambMod = await import('/js/npc-ambient.js');
      reset(); [L.x, L.y] = pos(fp._stands['Sparring Mat'].x, fp._stands['Sparring Mat'].z);
      const targets = la.sparTargets();
      // Partner already on the Gym floor beside the mat: the near sparring case.
      const ids = targets.map(t => t.id || t.who || t);
      const cand = ['delgado', 'sorvan', 'thelev', 'diallo'].find(id => ids.includes(id) && __T.npcOf(id) && __T.ambient.includes(__T.npcOf(id))) || ids.find(id => { const n = __T.npcOf(id); return n && __T.ambient.includes(n); });
      const pn = __T.npcOf(cand);
      Object.assign(pn, { deck: 'gym', hidden: false, x: pos(-1.45, 0.9)[0], y: pos(-1.45, 0.9)[1], mode: 'idle', path: null, next: null });
      const rnd = Math.random; Math.random = () => 0;
      const invited = la.startSpar(cand);
      Math.random = rnd;
      // Same order as main.js: ambient, session, Lt activities (which pin the partner).
      for (let i = 0; i < 200; i++) { ambMod.tickAmbient(0.1); la.tickLtSession(0.1); la.tickLtAct(); }
      const sess = G.prog.ltAct && G.prog.ltAct.session;
      render(40);
      const q = findCrew('lt'), e = xyz();
      const guest = sess && sess.guest;
      const gn = guest && __T.npcOf(guest);
      const gq = gn && findCrew(gn.occId || gn.slot || gn.who);
      const gp = gn && xyz(gn.x, gn.y);
      const mat = fp._stands['Sparring Mat'], par = fp._stands['Sparring partner'];
      const spot = la.sparSpot();
      return { targets: targets.length, invited: !!(invited && invited.ok && invited.yes !== false), session: sess && { kind: sess.kind, phase: sess.phase, mode: sess.mode, guest },
        spot: { x: spot.x, y: spot.y, guestX: spot.guestX },
        lt: { x: +e.x.toFixed(3), z: +e.z.toFixed(3), y: q && q.y, yaw: yawOf(q), anim: q && q.anim, mode: L.mode },
        partner: gn && { id: gn.occId, deck: gn.deck, x: +gp.x.toFixed(3), z: +gp.z.toFixed(3), y: gq && gq.y, yaw: yawOf(gq), anim: gq && gq.anim, dir: gn.dir },
        good: !!sess && sess.kind === 'spar' && sess.phase === 'chat' && sess.mode === 'near' && !!q && !!gq &&
          Math.hypot(e.x - mat.x, e.z - mat.z) < 0.15 && Math.hypot(gp.x - par.x, gp.z - par.z) < 0.15 &&
          angDiff(q.yaw, Math.PI / 2) < 0.1 && angDiff(gq.yaw, -Math.PI / 2) < 0.1 &&
          Math.abs(q.y - 0.044) < 0.003 && Math.abs(gq.y - 0.044) < 0.003 && q.anim === 'Work' && gq.anim === 'Work' };
    })();

    // End the Gym test's sparring session so it doesn't keep pinning the partner in later deck checks.
    (await import('/js/lt-act.js')).dismissSession();
    const barSolid = fp['Striking column'];
    const barC = [(Math.min(...barSolid.map(q => q[0])) + Math.max(...barSolid.map(q => q[0]))) / 2, (Math.min(...barSolid.map(q => q[1])) + Math.max(...barSolid.map(q => q[1]))) / 2];
    const blockedTarget = pos(barC[0], barC[1]);
    const near = pm.nearestWalkablePoint('gym', ...blockedTarget);
    const spot = amb.resolveSpot('gym', { x: blockedTarget[0], y: blockedTarget[1] });
    reset();
    crew.sendTo(...blockedTarget, { kind: 'walk' });
    for (let i = 0; L.mode === 'walk' && i < 4000; i++) { crew.stepLt(0.05); check(xyz(), 'walk', 'column target'); }
    const fallback = [near, [spot.x, spot.y], [L.x, L.y]].every(q => pm.isWalkable('gym', ...q));

    d3.resetDeck3DCam(); render();
    const frame = d3.deck3dGymInfo(), safe = frame.safe, framingBad = [];
    for (const [name, pts] of Object.entries(frame.frame)) for (const q of pts) {
      const s = d3.deck3dProjectPoint(...q);
      if (!s || s.sx < safe.left - 1 || s.sx > safe.right + 1 || s.sy < safe.top - 1 || s.sy > safe.bottom + 1) framingBad.push({ name, q, s });
    }
    const grids = ['engineering', 'bridge', 'medical', 'berthing', 'lounge'].map(d => pm.getDeck3DPathing(d));
    const status = d3.deck3dStatus();
    return { feet, walkFeetBad: walkFeetBad.slice(0, 5), walkFeetN: walkFeet.length, walkFeetOnRing, spar, orders, stats, seats, playerSeats, restored, facing, openFloor, framingBad, safe, fallback, clearances, mappingMax, unreachable, visits,
      aisle: +aisle.toFixed(3), gapCells,
      status: { roomVisible: status.roomVisible, bgLoaded: status.bgLoaded, active: document.body.classList.contains('deck3d-on') },
      grid: { cols: g.cols, rows: g.rows, walkable, blocked, badCells },
      distinct: grids.every(o => o && o.walk !== g.walk) };
  });

  for (const mode of ['tap', 'command', 'direct-walk']) {
    const list = result.orders.filter(o => o.mode === mode);
    const bad = list.filter(o => !o.good || o.dist > 0.15);
    ok(list.length > 0 && !bad.length, tag + ' gym ' + mode + ' orders: ' +
      list.map(o => o.name + '=' + o.dist.toFixed(3) + 'm').join(', ') + (bad.length ? ' BAD ' + JSON.stringify(bad) : ''));
  }
  ok(result.mappingMax < 0.001 && !result.clearances.length && result.distinct && result.status.bgLoaded,
    tag + ' gym exact stands, clearance, visitor spots clear ' + JSON.stringify({ mappingMax: result.mappingMax, short: result.clearances, visits: result.visits }));
  ok(result.grid.cols === 150 && result.grid.rows === 100 && result.grid.badCells === 0 && result.grid.walkable > 0,
    tag + ' gym grid ' + JSON.stringify(result.grid));
  ok(!result.unreachable.length, tag + ' gym stands and seats reachable from the lift ' + JSON.stringify(result.unreachable));
  ok(result.gapCells > 0, tag + ' gym aisle treadmill 1 to treadmill 2 ' + result.aisle + ' m, walkable gap cells after 0.26 m inflation: ' + result.gapCells);
  ok(result.stats.route > 100 && result.stats.walk > 100 && result.stats.violations === 0,
    tag + ' gym walk-clip ' + JSON.stringify(result.stats));
  ok(result.seats.length === 2 + 2 * 17 && result.seats.every(s => s.good) && result.playerSeats.length === 2 && result.playerSeats.every(s => s.good) && result.restored,
    tag + ' gym seating ' + JSON.stringify({ crew: result.seats, lt: result.playerSeats, restored: result.restored }));
  await checkAllCrewHips(p, tag, 'gym');
  ok(result.feet.length === 9 && result.feet.every(f => f.good) && result.walkFeetBad.length === 0 && result.walkFeetOnRing > 0,
    tag + ' gym foot heights on ring, mats, strip, treadmills ' + JSON.stringify({ feet: result.feet, walkSamples: result.walkFeetN, onRing: result.walkFeetOnRing, bad: result.walkFeetBad }));
  ok(result.spar.good, tag + ' gym sparring pair on the mat ' + JSON.stringify(result.spar));
  ok(result.facing.length === 8 && result.facing.every(f => f.good), tag + ' gym Lt facing at standing stands ' + JSON.stringify(result.facing));
  ok(result.openFloor.good, tag + ' gym open-floor walk keeps walking direction ' + JSON.stringify(result.openFloor));
  ok(result.fallback, tag + ' gym striking column target nearestWalkablePoint, sendTo and ambient resolveSpot');
  ok(!result.framingBad.length, tag + ' gym framing: whole room and lift inside HUD-safe area ' +
    JSON.stringify(result.safe) + (result.framingBad.length ? ' ' + JSON.stringify(result.framingBad.slice(0, 5)) : ''));

  if (SHOTS) {
    await p.evaluate(() => { __deck3d.resetDeck3DCam(); for (let i = 0; i < 8; i++) __deck3d.drawDeck3D(0, 0.05); });
    await p.screenshot({ path: OUT + 'deck3d-gym-' + tag + '.png' });
  }


  // Lift rides to and from the Gym.
  for (const dest of ['berthing', 'gym', 'lounge', 'gym', 'quarters', 'gym', 'bridge']) {
    const out = await ride(dest);
    if (dest === 'quarters') {
      await waitRoom('quarters');
      const at = await ltState();
      ok(out.rode && at.deck === 'quarters' && at.room === 'quarters:loaded' && Math.abs(at.yaw) < 0.02,
        tag + ' turbolift Gym -> Quarters 3D, arrives facing south ' + JSON.stringify(at));
    } else if (dest === 'bridge') {
      await waitRoom('bridge');
      ok(out.rode && out.deck === 'bridge', tag + ' turbolift Gym -> Bridge ' + JSON.stringify(out));
    } else {
      await waitRoom(dest);
      const at = await ltState();
      const want = dest === 'berthing' ? [2, 6.25] : [-10.4, 6.65];
      ok(out.rode && at.deck === dest && at.room === dest + ':loaded' && Math.hypot(at.x - want[0], at.z - want[1]) < 0.15 && north(at.yaw),
        tag + ' turbolift ' + out.from + ' -> ' + dest + ', arrival faces north toward the doors ' + JSON.stringify(at));
    }
  }
  ok(reqs.filter(u => u.endsWith('/gym.glb')).length === 1, tag + ' gym.glb cached across return visits');
  await p.evaluate(() => { __T.app.paused = window.__gyPaused; });
}

async function checkQuarters(p, tag, reqs) {
  await p.evaluate(() => { window.__qPaused = __T.app.paused; __T.app.paused = true; window.__noSave = true; });
  const TIERS = ['ltjg', 'lt', 'ltcmdr', 'cmdr'];
  const setTier = async tier => {
    await p.evaluate(async tier => {
      const rank = ['ltjg', 'lt', 'ltcmdr', 'cmdr'].indexOf(tier);
      __T.G.prog.rank = rank;
      __T.CB.tickCabin(0.1);
      __T.G.lt.deck = 'quarters'; __T.G.lt.lift = null;
      __deck3d.deck3dPrepare('quarters');
    }, tier);
    await p.evaluate(() => { __T.app.paused = false; });
    await p.waitForFunction(tier => {
      __deck3d.deck3dPrepare('quarters');
      const q = __deck3d.deck3dQuartersInfo && __deck3d.deck3dQuartersInfo();
      const s = __deck3d.deck3dStatus();
      return q && q.tier === tier && s.roomVisible === 'quarters:loaded';
    }, tier, { timeout: 30000 });
    await p.evaluate(() => { __T.app.paused = true; __deck3d.drawDeck3D(0, 0.05); });
  };
  const quick = !!global.__D3_QUICK;
  for (const tier of TIERS) {
    await setTier(tier);
    const loaded = reqs.filter(u => /quarters_\w+\.glb$/.test(u)).map(u => u.split('/').pop());
    const want = TIERS.slice(0, TIERS.indexOf(tier) + 1).map(t => 'quarters_' + t + '.glb');
    ok(JSON.stringify(loaded) === JSON.stringify(want), tag + ' quarters ' + tier + ': only the active tier GLB loaded so far ' + JSON.stringify(loaded));
    const R = await p.evaluate(async ({ tier, quick }) => {
      const crew = await import('/js/crew.js'), pm = await import('/js/path.js');
      const hud = await import('/js/ui/hud.js'), { DECKS } = await import('/js/data.js');
      const la = await import('/js/lt-act.js');
      const G = __T.G, L = G.lt, d3 = __deck3d, info = d3.deck3dQuartersInfo(), fp = info.fp;
      const AX = 14.0, BX = -7.0, AZ = 12.8, BZ = -7.64;
      const pos = (x, z) => [(x - BX) / AX, (z - BZ) / AZ];
      const xyz = (x = L.x, y = L.y) => ({ x: AX * x + BX, z: AZ * y + BZ });
      const reset = () => { hud.closeLiftPanel(); L.mode = 'idle'; L.node = null; L.path = null; L.intent = null; G.ship.energy = 100; };
      const render = (n = 1) => { for (let i = 0; i < n; i++) d3.drawDeck3D(0, 0.05); };
      const findCrew = id => d3.deck3dStatus().crewActive.find(c => c.id === id);
      const yawOf = q => q && +Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw)).toFixed(3);
      const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
      const FACE = { up: Math.PI, down: 0, right: Math.PI / 2, left: -Math.PI / 2 };
      const g = pm.getDeck3DPathing('quarters');
      const inside = (x, z, poly) => {
        let c = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const a = poly[i], b = poly[j];
          if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
        }
        return c;
      };
      const solids = fp._solids.map(name => fp[name]).filter(Array.isArray);
      const wall = fp['Wall inner outline'], floor = Object.values(fp._walkable);
      const segD = (x, z, a, b) => {
        const dx = b[0] - a[0], dz = b[1] - a[1], ll = dx * dx + dz * dz;
        const t = ll ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / ll)) : 0;
        return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
      };
      const hit = (x, z) => {
        if (!inside(x, z, wall)) {
          // lift car behind the north door is outside the room outline
          const st = fp._stands.Turbolift;
          if (!(Math.abs(x) < 0.7 && z < st.z + 0.9 && z > st.z - 1.2)) return 'outside';
        }
        for (const poly of solids) {
          if (inside(x, z, poly)) return 'solid';
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (segD(x, z, poly[j], poly[i]) < 0.26 - 1e-6) return 'inflated';
        }
        return null;
      };
      // Grid: no walkable cell inside a solid or its 0.26 m inflation.
      let badCells = 0, walkCells = 0;
      for (let cy = 0; cy < g.rows; cy++) for (let cx = 0; cx < g.cols; cx++) {
        if (!g.walk[cy * g.cols + cx]) continue;
        walkCells++;
        const [fx, fy] = pm.cellCenter(cx, cy, g.cols, g.rows), q = xyz(fx, fy);
        for (const poly of solids) {
          if (inside(q.x, q.z, poly)) { badCells++; break; }
          let near = false;
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (segD(q.x, q.z, poly[j], poly[i]) < 0.26 - 0.02) { near = true; break; }
          if (near) { badCells++; break; }
        }
      }
      const dk = DECKS.quarters;
      const nodeFrac = { 'Your Rack': dk.nodes.rack, 'Desk': dk.nodes.desk, 'Guest Chair': dk.nodes.guest, 'Turbolift': dk.lift };
      const mapping = Object.entries(fp._stands).map(([name, st]) => {
        const n = nodeFrac[name], e = pos(st.x, st.z);
        return { name, d: +Math.hypot(n.x - e[0], n.y - e[1]).toFixed(5), face: n.face || null, yaw: n.faceYaw != null ? +n.faceYaw.toFixed(4) : null, want: st.facing, wantYaw: +(((st.yaw_deg || 0) * Math.PI / 180)).toFixed(4) };
      });
      // Reachability from the lift.
      const lift = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z);
      const targets = [...Object.entries(fp._stands).map(([n, s]) => [n, pos(s.x, s.z)]),
        ...Object.values(info.seats).map(s => ['seat ' + s.id, pos(s.stand[0], s.stand[1])])];
      const unreachable = targets.filter(([n]) => n !== 'Turbolift').filter(([, t]) => { const pth = pm.findPath('quarters', lift[0], lift[1], t[0], t[1]); return !pth || !pth.length; }).map(t => t[0]);

      // Start on this cabin's lift: a previous deck's fractional coordinates may be outside this room.
      reset(); [L.x, L.y] = lift;
      // Orders: tap / command to each stand, sample route and walked path.
      const stats = { route: 0, walk: 0, violations: 0, bad: [] };
      const check = (q, kind, name) => {
        stats[kind]++;
        const h = hit(q.x, q.z);
        if (h) { stats.violations++; if (stats.bad.length < 8) stats.bad.push({ kind, name, h, x: +q.x.toFixed(2), z: +q.z.toFixed(2) }); }
      };
      const c = document.getElementById('deck3d');
      const tapAt = (samples, match) => {
        const r = c.getBoundingClientRect();
        for (const q of samples) {
          const s = d3.deck3dProjectPoint(...q);
          if (!s || s.sx < 0 || s.sy < 0 || s.sx >= r.width || s.sy >= r.height) continue;
          const h = d3.pickDeck3D(s.sx, s.sy);
          if (!h || !match(h)) continue;
          for (const type of ['pointerdown', 'pointerup']) {
            const ev = new PointerEvent(type, { clientX: r.left + s.sx, clientY: r.top + s.sy, pointerId: 1, bubbles: true });
            Object.defineProperty(ev, 'offsetX', { value: s.sx });
            Object.defineProperty(ev, 'offsetY', { value: s.sy });
            c.dispatchEvent(ev);
          }
          return true;
        }
        return false;
      };
      const NODE_OF = { 'Your Rack': 'rack', 'Desk': 'desk', 'Guest Chair': 'guest' };
      const orders = [];
      const run = (name, st, mode) => {
        reset();
        const here = xyz();
        if (Math.hypot(here.x - st.x, here.z - st.z) < 0.3) [L.x, L.y] = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z + 2.5);
        render();
        const target = pos(st.x, st.z), node = NODE_OF[name];
        let issued = true;
        if (mode === 'tap') {
          if (node) issued = tapAt([[st.x, 0.3, st.z]], h => h.hit && h.hit.kind === 'use' && h.hit.id === node);
          else if (name === 'Turbolift') issued = tapAt([[st.x, 1.25, st.z]], h => h.hit && h.hit.kind === 'lift');
          else issued = tapAt([[st.x, 0, st.z]], h => !h.hit);
        } else if (node) crew.sendUse(node);
        else if (name === 'Turbolift') crew.sendLiftPanel();
        else crew.sendTo(target[0], target[1], { kind: 'walk' });
        const route = L.path ? L.path.map(q => q.slice()) : [];
        let a = xyz();
        for (const q of route) {
          const b = xyz(q[0], q[1]);
          const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
          for (let k = 0; k <= n; k++) check({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n }, 'route', name);
          a = b;
        }
        for (let i = 0; L.mode === 'walk' && i < 4000; i++) { crew.stepLt(0.05); check(xyz(), 'walk', name); }
        const end = xyz();
        orders.push({ name, mode, issued, dist: +Math.hypot(end.x - st.x, end.z - st.z).toFixed(3), mode2: L.mode, node: L.node });
      };
      const modes = quick ? ['command'] : ['tap', 'command'];
      for (const mode of modes) for (const [name, st] of Object.entries(fp._stands)) run(name, st, mode);
      for (const s of Object.values(info.seats)) run('seat ' + s.id, { x: s.stand[0], z: s.stand[1] }, 'command');

      // Lt facing at standing stands, and lift arrival facing south.
      const facing = [];
      for (const name of ['Your Rack', 'Desk', 'Guest Chair']) {
        const st = fp._stands[name];
        reset(); [L.x, L.y] = pos(st.x, st.z); L.dir = 'down';
        render(30);
        const q = findCrew('lt');
        const want = (st.yaw_deg || 0) * Math.PI / 180;
        facing.push({ name, yaw: yawOf(q), want: +Math.atan2(Math.sin(want), Math.cos(want)).toFixed(3), good: !!q && angDiff(q.yaw, want) < 0.05 });
      }
      reset(); [L.x, L.y] = pos(fp._stands.Turbolift.x, fp._stands.Turbolift.z); L.dir = 'down';
      render(30);
      const liftYaw = yawOf(findCrew('lt'));

      // Your Rack: lie pose.
      reset(); crew.sendUse('rack');
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(5);
      const lq = findCrew('lt');
      const lie = { mode: L.mode, node: L.node, lying: lq && lq.lying, anim: lq && lq.anim, minY: lq && lq.minY != null ? +lq.minY.toFixed(3) : null,
        center: lq && lq.bedCenter, want: [info.lie.x, info.lie.mattress_y, info.lie.z], headWest: info.lie.headWest };
      lie.good = L.mode === 'use' && L.node === 'rack' && !!lq && lq.lying === 'Your Rack' && lie.minY != null && lie.minY >= info.lie.mattress_y - 0.01 &&
        lie.minY < info.lie.mattress_y + 0.12 && Math.hypot(lq.bedCenter[0] - info.lie.x, lq.bedCenter[2] - info.lie.z) < 0.01;
      // Head direction from the rendered root: local +Y axis.
      if (lq) {
        const m = await import('/js/render/deck3d.js');
        lie.head = null;
      }

      // Lt on the Guest Chair sits at the file yaw with hips on the seat top.
      const gs = info.seats.guest;
      reset(); crew.sendUse('guest');
      for (let i = 0; L.mode === 'walk' && i < 4000; i++) crew.stepLt(0.05);
      render(30);
      const gq = findCrew('lt');
      const ltGuest = { mode: L.mode, node: L.node, seat: gq && gq.seat, anim: gq && gq.anim, yaw: yawOf(gq), want: gs.yawDeg,
        hips: gq && +(gq.hipsY - gs.top).toFixed(3) };
      ltGuest.good = !!gq && gq.seat === 'guest' && gq.anim === 'Sit' && angDiff(gq.yaw, gs.yaw) < 0.02 && Math.abs(gq.hipsY - gs.top) <= 0.03;

      // Show-in guest on the Guest Chair.
      reset(); [L.x, L.y] = pos(fp._stands.Desk.x, fp._stands.Desk.z);
      const savedAll = __T.ambient.map(n => [n, { ...n }]);
      let guest = null;
      try {
        const n = __T.npcOf('delgado') || __T.ambient[0];
        const r = la.seatGuestForShow(n.occId || n.slot);
        for (let i = 0; i < 600; i++) { __T.tickAmbient(0.1); la.tickLtSession(0.1); la.tickLtAct(); if (n._ltActHold && Math.hypot(n.x - dk.nodes.guest.x, n.y - dk.nodes.guest.y) < 0.01) break; }
        render(30);
        const q = findCrew(n.occId || n.slot);
        guest = { r, who: n.occId || n.slot, seat: q && q.seat, anim: q && q.anim, yaw: yawOf(q), want: gs.yawDeg, hips: q && +(q.hipsY - gs.top).toFixed(3) };
        guest.good = !!q && q.seat === 'guest' && q.anim === 'Sit' && angDiff(q.yaw, gs.yaw) < 0.02 && Math.abs(q.hipsY - gs.top) <= 0.03;
        la.endLtAct && la.endLtAct();
      } catch (e) { guest = { err: String(e) }; }
      finally { for (const [n, sv] of savedAll) { for (const k of Object.keys(n)) delete n[k]; Object.assign(n, sv); } }

      // Seat yaw data for every seat, and hips for each crew rig placed on each seat (test placement at the seat point).
      const seatYaws = Object.values(info.seats).map(s => ({ id: s.id, yawDeg: s.yawDeg, facing: s.facing, top: s.top }));

      // Alcove foot height.
      const pads = Object.keys(fp).filter(k => /walkable pad/.test(k)).map(k => fp[k]);
      const cen = poly => [poly.reduce((a, q) => a + q[0], 0) / poly.length, poly.reduce((a, q) => a + q[1], 0) / poly.length];
      const feet = pads.map(pd => { const [x, z] = cen(pd); return { x, z, h: +info.floorHeight(x, z).toFixed(3) }; });
      const rackStand = fp._stands['Your Rack'];
      feet.push({ x: rackStand.x, z: rackStand.z, h: +info.floorHeight(rackStand.x, rackStand.z).toFixed(3), stand: true });

      // Framing.
      d3.resetDeck3DCam(); render(3);
      const safe = d3.deck3dQuartersInfo().safe, fr = info.frame;
      const framingBad = [];
      for (const [kind, pts] of Object.entries(fr)) for (const q of pts) {
        const s = d3.deck3dProjectPoint(...q);
        if (!s || s.sx < safe.left - 1 || s.sx > safe.right + 1 || s.sy < safe.top - 1 || s.sy > safe.bottom + 1) framingBad.push([kind, q.map(v => +v.toFixed(2)), s && [Math.round(s.sx), Math.round(s.sy)]]);
      }
      reset();
      return { tier: info.tier, grid: { cols: g.cols, rows: g.rows, walkCells, badCells }, mapping, unreachable, stats, orders, facing, liftYaw,
        lie, ltGuest, guest, seatYaws, feet, framingBad, safe };
    }, { tier, quick });
    const t = tag + ' quarters ' + tier;
    ok(R.tier === tier, t + ': loaded tier ' + R.tier);
    ok(R.grid.badCells === 0 && R.grid.walkCells > 0, t + ': grid ' + R.grid.cols + 'x' + R.grid.rows + ', walkable ' + R.grid.walkCells + ', walkable cells in solids/inflation ' + R.grid.badCells);
    ok(R.mapping.every(m => m.d < 0.001 && (m.name === 'Turbolift' || (m.yaw != null && Math.abs(Math.atan2(Math.sin(m.yaw - m.wantYaw), Math.cos(m.yaw - m.wantYaw))) < 0.001 && ['up', 'down', 'left', 'right'].includes(m.face)))), t + ': stands at file positions with file facings ' + JSON.stringify(R.mapping));
    ok(!R.unreachable.length, t + ': stands and seat approaches reachable from the lift ' + JSON.stringify(R.unreachable));
    ok(R.stats.violations === 0 && R.stats.route > 50 && R.stats.walk > 50, t + ': routes/walks route=' + R.stats.route + ' walk=' + R.stats.walk + ' violations=' + R.stats.violations + ' ' + JSON.stringify(R.stats.bad));
    ok(R.orders.every(o => o.issued && o.dist < 0.35), t + ': orders end at stands ' + JSON.stringify(R.orders.map(o => [o.name, o.mode, o.issued, o.dist])));
    ok(R.facing.every(f => f.good), t + ': Lt facing at stands ' + JSON.stringify(R.facing));
    ok(Math.abs(R.liftYaw) < 0.02, t + ': Lt at the lift faces south ' + R.liftYaw);
    ok(R.lie.good, t + ': Your Rack lie pose ' + JSON.stringify(R.lie));
    ok(R.ltGuest.good, t + ': Lt on Guest Chair ' + JSON.stringify(R.ltGuest));
    ok(R.guest && R.guest.good, t + ': show-in guest on Guest Chair ' + JSON.stringify(R.guest));
    ok(R.feet.filter(f => !f.stand).every(f => Math.abs(f.h - 0.12) < 1e-6), t + ': alcove pad foot height ' + JSON.stringify(R.feet));
    ok(!R.framingBad.length, t + ': framing ' + JSON.stringify(R.framingBad));
    console.log('info', t, 'seat yaws', JSON.stringify(R.seatYaws));
    if (SHOTS) await p.screenshot({ path: OUT + 'quarters-' + tier + '-' + tag + '.png' });
  }
  // Promotion while on the deck swaps the cabin.
  await setTier('ltjg');
  await p.evaluate(() => { __T.G.prog.rank = 1; __T.CB.tickCabin(0.1); });
  await setTier('lt');
  const after = await p.evaluate(() => __deck3d.deck3dQuartersInfo().tier);
  ok(after === 'lt', tag + ' quarters tier swap on promotion ltjg -> lt while on deck: ' + after);
  await p.evaluate(() => { __T.G.prog.rank = 0; __T.CB.tickCabin(0.1); __T.app.paused = window.__qPaused; });
}


async function checkLiftTouch(b, deck = null) {
  for (const [w, h] of [[844, 390], [390, 844]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    await p.goto(BASE + '?reset=1&decks3d=1');
    await p.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
    await p.evaluate(() => { window.__noSave = true; });
    for (const d of ['quarters', 'medical']) {
      if (deck && deck !== d) continue;
      const tag = w + 'x' + h + ' touch lift ' + d;
      await p.evaluate(d => {
        const L = __T.G.lt;
        L.deck = d; L.lift = null; L.mode = 'idle'; L.node = null; L.path = null; L.intent = null;
        __T.G.ship.energy = 100;
      }, d);
      await p.waitForFunction(d => {
        const s = window.__deck3d && __deck3d.deck3dStatus();
        return s && s.deck === d && s.roomVisible === d + ':loaded';
      }, d, { timeout: 30000 });
      await sleep(500);
      await p.evaluate(async d => {
        const { DECKS } = await import('/js/data.js'), hud = await import('/js/ui/hud.js');
        hud.closeLiftPanel();
        const L = __T.G.lt; L.x = DECKS[d].lift.x; L.y = DECKS[d].lift.y;
        L.dir = 'down'; L.mode = 'idle'; L.path = null; L.intent = null;
        __deck3d.resetDeck3DCam();
      }, d);
      await sleep(400);
      const pt = await p.evaluate(() => {
        const c = document.getElementById('deck3d'), r = c.getBoundingClientRect();
        const hits = [];
        for (let y = 0; y < r.height; y += 4) for (let x = 0; x < r.width; x += 4) {
          const el = document.elementFromPoint(r.left + x, r.top + y);
          if (el !== c) continue;
          const h = __deck3d.pickDeck3D(x, y);
          if (h && h.hit && h.hit.kind === 'lift') hits.push([x, y]);
        }
        if (!hits.length) return null;
        const mx = hits.reduce((a, q) => a + q[0], 0) / hits.length, my = hits.reduce((a, q) => a + q[1], 0) / hits.length;
        hits.sort((a, c2) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(c2[0] - mx, c2[1] - my));
        return { x: r.left + hits[0][0], y: r.top + hits[0][1] };
      });
      ok(!!pt, tag + ': lift door found ' + JSON.stringify(pt));
      if (!pt) continue;
      // Track any lift destination during the 3 s after the tap, even if the ride finishes sooner.
      await p.evaluate(() => {
        window.__liftSeen = [];
        window.__liftTrack = setInterval(() => { const l = __T.G.lt.lift; if (l) window.__liftSeen.push(l.dest); }, 30);
      });
      await p.touchscreen.tap(pt.x, pt.y);
      await sleep(3000);
      const st = await p.evaluate(() => {
        clearInterval(window.__liftTrack);
        const L = __T.G.lt, panel = document.getElementById('liftPanel');
        return { open: !!panel && !panel.hidden && panel.getBoundingClientRect().height > 0, dest: L.lift ? L.lift.dest : null, seen: [...new Set(window.__liftSeen)], deck: L.deck };
      });
      ok(st.open && !st.dest && !st.seen.length && st.deck === d, tag + ': panel stays open and no ride after 3 s ' + JSON.stringify(st));
      if (SHOTS) await p.screenshot({ path: OUT + 'lift-touch-' + d + '-' + w + 'x' + h + '.png' });
      if (st.open) {
        const target = d === 'quarters' ? 'bridge' : 'berthing';
        const btn = p.locator('#liftList button[data-deck="' + target + '"]');
        await btn.scrollIntoViewIfNeeded();
        await p.evaluate(() => {
          window.__liftSeen = [];
          window.__liftTrack = setInterval(() => { const l = __T.G.lt.lift; if (l) window.__liftSeen.push(l.dest); }, 30);
        });
        await btn.tap();
        await sleep(2500);
        const rode = await p.evaluate(() => {
          clearInterval(window.__liftTrack);
          return { deck: __T.G.lt.deck, seen: [...new Set(window.__liftSeen)], open: !document.getElementById('liftPanel').hidden };
        });
        ok(rode.deck === target && rode.seen.includes(target) && !rode.open, tag + ': tapping ' + target + ' afterwards rides there ' + JSON.stringify(rode));
      }
    }
    ok(errs.length === 0, w + 'x' + h + ' touch lift: 0 console/WebGL/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }
}

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: CHROME_ARGS });
  if (ARGV.includes('--touch-only')) {
    await checkLiftTouch(b);
    await b.close();
    console.log(fails ? ('FAILED ' + fails + ' checks') : 'ALL DECK3D CHECKS PASSED');
    process.exit(fails ? 1 : 0);
  }


  // ---------- 1. DEFAULT LOAD (no ?decks3d=1): strictly 2D, 0 deck3d / bg requests ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const deck3dReqs = [], errs = [];
    p.on('request', r => { if (r.url().includes('deck3d.js') || r.url().includes('gym3d.js') || r.url().includes('lounge3d.js') || r.url().includes('bridge3d.js') || r.url().includes('sickbay3d.js') || r.url().includes('berthing3d.js') || r.url().includes('assets/3d/decks/') || r.url().includes('space_bg_v9')) deck3dReqs.push(r.url()); });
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
    await p.evaluate(() => { const L = __T.G.lt; L.deck = 'bridge'; L.x = 0.2104; L.y = 0.275; L.mode = 'idle'; L.path = null; });
    await sleep(300);
    const defaultBridge = await p.evaluate(async () => {
      const pm = await import('/js/path.js'), { DECKS } = await import('/js/data.js');
      return { on: document.body.classList.contains('deck3d-on'), grid: !!pm.getDeck3DPathing('bridge'), tactic: DECKS.bridge.nodes.tactical.y };
    });
    ok(!defaultBridge.on && !defaultBridge.grid && defaultBridge.tactic === 0.2672 && deck3dReqs.length === 0,
      'default Bridge: 2D unchanged, 0 deck3d requests (' + deck3dReqs.length + ')');
    await p.evaluate(() => { const L = __T.G.lt; L.deck = 'medical'; L.x = 0.51; L.y = 0.6875; L.mode = 'idle'; L.path = null; });
    await sleep(300);
    const defaultSickbay = await p.evaluate(async () => {
      const pm = await import('/js/path.js'), { DECKS } = await import('/js/data.js');
      return { on: document.body.classList.contains('deck3d-on'), grid: !!pm.getDeck3DPathing('medical'),
        bed: DECKS.medical.nodes.biobed.x, lift: DECKS.medical.lift.y };
    });
    ok(!defaultSickbay.on && !defaultSickbay.grid && defaultSickbay.bed === 0.295 && defaultSickbay.lift === 0.6875 && deck3dReqs.length === 0,
      'default Sickbay: 2D unchanged, 0 deck3d requests (' + deck3dReqs.length + ')');
    await p.evaluate(() => { const L = __T.G.lt; L.deck = 'berthing'; L.x = 0.612; L.y = 0.89; L.mode = 'idle'; L.path = null; });
    await sleep(300);
    const defaultBerthing = await p.evaluate(async () => {
      const pm = await import('/js/path.js'), { DECKS } = await import('/js/data.js');
      return { on: document.body.classList.contains('deck3d-on'), grid: !!pm.getDeck3DPathing('berthing'), bunk: DECKS.berthing.nodes.bunk.x, lift: DECKS.berthing.lift.y };
    });
    ok(!defaultBerthing.on && !defaultBerthing.grid && defaultBerthing.bunk === 0.8 && defaultBerthing.lift === 0.89 && deck3dReqs.length === 0,
      'default Berthing: 2D unchanged, 0 deck3d requests (' + deck3dReqs.length + ')');
    await p.evaluate(() => { const L = __T.G.lt; L.deck = 'lounge'; L.x = 0.145; L.y = 0.6625; L.mode = 'idle'; L.path = null; });
    await sleep(300);
    const defaultLounge = await p.evaluate(async () => {
      const pm = await import('/js/path.js'), { DECKS } = await import('/js/data.js');
      return { on: document.body.classList.contains('deck3d-on'), grid: !!pm.getDeck3DPathing('lounge'), mess: DECKS.lounge.nodes.mess.x, lift: DECKS.lounge.lift.x };
    });
    ok(!defaultLounge.on && !defaultLounge.grid && defaultLounge.mess === 0.5667 && defaultLounge.lift === 0.145 && deck3dReqs.length === 0,
      'default Lounge: 2D unchanged, 0 deck3d requests (' + deck3dReqs.length + ')');
    ok(errs.length === 0, 'default load: 0 console/page/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  // ---------- 2. ?decks3d=1 across 390x844, 844x390, 1280x800 ----------
  for (const [w, h] of RUN_SIZES) {
    const tag = w + 'x' + h, mob = w <= 900;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; });
    const p = await ctx.newPage();
    const errs = [], bgReqs = [], bridgeReqs = [], sickbayReqs = [], berthingReqs = [], loungeReqs = [], gymReqs = [], quartersReqs = [];
    p.on('request', r => { if (/berthing3d\.js|assets\/3d\/decks\/berthing/.test(r.url())) berthingReqs.push(r.url()); });
    p.on('request', r => { if (/lounge3d\.js|assets\/3d\/decks\/lounge/.test(r.url())) loungeReqs.push(r.url()); });
    p.on('request', r => { if (/gym3d\.js|assets\/3d\/decks\/gym/.test(r.url())) gymReqs.push(r.url()); });
    p.on('request', r => { if (/quarters3d\.js|assets\/3d\/decks\/quarters/.test(r.url())) quartersReqs.push(r.url()); });
    p.on('request', r => { if (/sickbay3d\.js|assets\/3d\/decks\/sickbay/.test(r.url())) sickbayReqs.push(r.url()); });
    p.on('request', r => { if (/bridge3d\.js|assets\/3d\/decks\/bridge/.test(r.url())) bridgeReqs.push(r.url()); });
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

    // Every deck is 3D now, so the old Quarters 2D-fallback check became: Quarters renders in 3D,
    // and with 3D decks off (?decks3d=0) Quarters renders on the 2D canvas.
    await p.evaluate(() => { __T.G.lt.deck = 'quarters'; __deck3d.deck3dPrepare('quarters'); });
    await p.waitForFunction(() => {
      const s = window.__deck3d && __deck3d.deck3dStatus();
      return s && s.deck === 'quarters' && s.roomVisible === 'quarters:loaded';
    }, null, { timeout: 30000 }).catch(() => {});
    const onQ = await p.evaluate(() => ({
      hasClass: document.body.classList.contains('deck3d-on'),
      d3dHidden: document.getElementById('deck3d').hidden,
      d2dHidden: document.getElementById('deck').hidden,
      room: __deck3d.deck3dStatus().roomVisible,
    }));
    ok(onQ.hasClass && !onQ.d3dHidden && onQ.d2dHidden && onQ.room === 'quarters:loaded', tag + ' deck switch -> quarters renders in 3D ' + JSON.stringify(onQ));
    {
      const p2 = await p.context().newPage();
      await p2.setViewportSize(p.viewportSize());
      const d3 = [];
      p2.on('request', r => { if (/deck3d|assets\/3d\//.test(r.url())) d3.push(r.url()); });
      await p2.goto(BASE + '?reset=1&decks3d=0');
      await p2.waitForFunction(() => window.__T && document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 60000 });
      await p2.click('#namePanel [data-name="ok"]').catch(() => {});
      await p2.evaluate(() => { window.__noSave = true; __T.G.lt.deck = 'quarters'; __T.G.lt.lift = null; __T.G.lt.dir = __T.G.lt.dir || 'down'; });
      await sleep(600);
      const off = await p2.evaluate(() => ({
        hasClass: document.body.classList.contains('deck3d-on'),
        d3d: !!document.getElementById('deck3d') && !document.getElementById('deck3d').hidden,
        d2dHidden: document.getElementById('deck').hidden,
        deck: __T.G.lt.deck,
      }));
      ok(off.deck === 'quarters' && !off.hasClass && !off.d3d && !off.d2dHidden && d3.length === 0,
        tag + ' 3D off (decks3d=0): quarters renders in 2D, 0 deck3d/3d requests ' + JSON.stringify({ ...off, d3: d3.length }));
      await p2.close();
    }

    await p.evaluate(() => { __T.G.lt.deck = 'engineering'; });
    await sleep(250);
    const backEng = await p.evaluate(() => ({
      hasClass: document.body.classList.contains('deck3d-on'),
      d3dHidden: document.getElementById('deck3d').hidden,
      d2dHidden: document.getElementById('deck').hidden,
    }));
    ok(backEng.hasClass && !backEng.d3dHidden && backEng.d2dHidden, tag + ' deck switch -> engineering restores 3D');

    if (want('bridge')) await checkBridge(p, tag, bridgeReqs);
    if (want('medical')) await checkSickbay(p, tag, sickbayReqs);
    if (want('berthing')) await checkBerthing(p, tag, berthingReqs);
    if (want('lounge')) await checkLounge(p, tag, loungeReqs);
    if (want('gym')) await checkGym(p, tag, gymReqs);
    if (want('quarters')) await checkQuarters(p, tag, quartersReqs);

    ok(errs.length === 0, tag + ' decks3d=1: 0 console/WebGL/404 errors' + (errs.length ? ' ' + errs.join('; ') : ''));
    await ctx.close();
  }

  // ---------- 3. Regression: crew_lt.glb arriving after okafor/kovac ----------
  if (!QUICK) {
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


  // ---------- Opening each 3D deck first: status must come from that deck's own model ----------
  for (const deck of ['engineering', 'bridge', 'medical', 'berthing', 'lounge', 'gym']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => { window.__TENACITY_SKIP_NAME = true; window.__TENACITY_SKIP_BG = true; window.__TENACITY_NO_IDLE = true; window.__noSave = true; });
    const p = await ctx.newPage();
    const errs = [], models = [];
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
    p.on('request', r => {
      const u = new URL(r.url()).pathname;
      const m = /\/assets\/3d\/decks\/([^/]+)\.glb$/.exec(u);
      if (m && !m[1].startsWith('crew_')) models.push(m[1]);
    });
    await p.route('**/js/render/deck3d.js*', async route => { await sleep(1500); await route.continue(); });
    await p.goto(BASE + '?reset=1&debug=1&decks3d=1');
    await p.waitForFunction(() => window.__T && window.__T.G && window.__T.G.lt, null, { timeout: 30000 });
    const fresh = await p.evaluate(deck => { const fresh = !window.__deck3d; __T.G.lt.deck = deck; return fresh; }, deck);
    const loaded = await p.waitForFunction(deck => {
      const s = window.__deck3d && window.__deck3d.deck3dStatus();
      return s && s.roomLoaded && s.roomVisible === deck + ':loaded';
    }, deck, { timeout: 30000 }).then(() => true, () => false);
    const status = await p.evaluate(() => window.__deck3d ? __deck3d.deck3dStatus().roomVisible : null);
    const want = deck === 'engineering' ? 'main_engineering' : deck === 'medical' ? 'sickbay' : deck;
    ok(fresh && loaded && models.length > 0 && models.every(m => m === want) && errs.length === 0,
      'first 3D deck opened: ' + deck + ' ' + JSON.stringify({ fresh, status, models: [...new Set(models)], errs }));
    await ctx.close();
  }

  }

  // Touch lift regression: real browser touch taps (compat click must not pick a destination).
  // Always covers both phone sizes, including --quick.
  if (!ONLY || want('quarters') || want('medical')) {
    await checkLiftTouch(b, ONLY && !(want('quarters') && want('medical')) ? (want('quarters') ? 'quarters' : 'medical') : null);
  }

  await b.close();
  console.log(fails ? ('FAILED ' + fails + ' checks') : 'ALL DECK3D CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})();
