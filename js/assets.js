import { IMAGES, WALK_MASKS, PHASER_SHEET } from "./data.js";
export const IMG = {};
export const missing = [];
// Phaser FX are PNG (sheet itself is webp via IMAGES). Preload only these used keys.
const PHASER_PNGS = [PHASER_SHEET.beam, PHASER_SHEET.hit];
export function preload(onProgress) {
  let done = 0;
  const all = [...IMAGES.map(k => [k, "webp"]), ...WALK_MASKS.map(k => [k, "png"]), ...PHASER_PNGS.map(k => [k, "png"])];
  return Promise.all(all.map(([key, ext]) => new Promise(res => {
    const im = new Image();
    im.decoding = "async";
    im.onload = () => { (im.decode ? im.decode().catch(() => {}) : Promise.resolve()).then(() => { IMG[key] = im; done++; onProgress && onProgress(done / all.length); res(); }); };
    im.onerror = () => { IMG[key] = null; missing.push(key); done++; onProgress && onProgress(done / all.length); res(); };
    im.src = `assets/${key}.${ext}`;
  })));
}
