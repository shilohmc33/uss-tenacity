// LOW: a drag/scroll that starts on a choice button must not count as a tap.
// Shared pointerdown/move/up guard (~9px) for buttons inside scroll panels.
const THRESH = 9;
const PANEL = ".scrollpanel,#panels,.card,.holobody,.holostory,.holodecline,.storypanel,.sttext,.stchoices,.holocard,.ra-card,.dcpanel,#wbCard,#promCard,#bcCard,#ltActPanel,#ltActChat,#holoPanel,#holoScene,#beatPanel,#medPanel,#romPanel,#plogPanel,#boardPanel,#specPanel,#decorPanel,#liftPanel,#safetyPanel,#bgPanel,#namePanel,#raSheet";
const CHOICE = "button,[role=button],.holoinv,.stc,.dcc,.brep,.pcb,.assist,.bgopt,a[href],[data-ltact-ans],[data-story-pick],[data-story-continue],[data-holo-book],[data-holo-solo]";

let pid = null, x0 = 0, y0 = 0, moved = false, scrollEl = null, scroll0 = 0;

function panelOf(t) { return t && t.closest && t.closest(PANEL); }
function choiceOf(t) { return t && t.closest && t.closest(CHOICE); }

document.addEventListener("pointerdown", e => {
  const btn = choiceOf(e.target), pan = panelOf(e.target);
  if (!btn || !pan) { pid = null; moved = false; return; }
  pid = e.pointerId; x0 = e.clientX; y0 = e.clientY; moved = false;
  scrollEl = pan; scroll0 = pan.scrollTop || 0;
}, true);

document.addEventListener("pointermove", e => {
  if (pid == null || e.pointerId !== pid) return;
  if (Math.hypot(e.clientX - x0, e.clientY - y0) >= THRESH) moved = true;
  if (scrollEl && Math.abs((scrollEl.scrollTop || 0) - scroll0) >= 2) moved = true;
}, true);

function clearSoon() {
  // click fires after pointerup; keep `moved` through the click, then drop
  setTimeout(() => { pid = null; moved = false; scrollEl = null; }, 0);
}
document.addEventListener("pointerup", clearSoon, true);
document.addEventListener("pointercancel", () => { pid = null; moved = false; scrollEl = null; }, true);

document.addEventListener("click", e => {
  if (!moved) return;
  if (choiceOf(e.target) && panelOf(e.target)) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }
}, true);

export const scrollTapGuard = { threshold: THRESH };
