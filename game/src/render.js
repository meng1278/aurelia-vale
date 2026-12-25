// Canvas 2D renderer for Aurelia Vale. Everything is drawn from code —
// painterly tiles, pseudo-3D buildings, layered trees, dynamic light.
// The same draw() paints live play and the staged screenshot scenes.
import { WORLD, LANDMARKS, ROADS, biomeAt, heightAt, mapColor, bridges, BRIDGE_HALF } from './world.js';
import { hash2, clamp, lerp, fbm } from './noise.js';

const TAU = Math.PI * 2;
const tileCache = new Map();
let mapCanvas = null;

function tileInfo(tx, ty) {
  const key = tx * 4096 + ty;
  let info = tileCache.get(key);
  if (!info) {
    const x = tx * WORLD.tile + 20, y = ty * WORLD.tile + 20;
    info = { biome: biomeAt(x, y), h: heightAt(x, y), v: fbm(x, y, 210, 2, 7), v2: hash2(tx, ty, 13) };
    tileCache.set(key, info);
  }
  return info;
}

const TILE_COLORS = {
  meadow: ['#7ab85a', '#80bc5f', '#76b356', '#84c164'],
  woods: ['#5da24e', '#5a9e4b', '#62a653', '#579a48'],
  forest: ['#417f44', '#3d7a40', '#458548', '#3a753d'],
  snow: ['#eef3f6', '#e6edf2', '#f4f8fa', '#dfe9f0'],
  rock: ['#948b7a', '#877e6d', '#a19885', '#7d7465'],
  desert: ['#e4c48a', '#e0bf82', '#e8c992', '#dcbc7e'],
  road: ['#c9a86a', '#c6a364', '#cdae70', '#c29f61'],
  lake: ['#4185ad', '#4589b0', '#3d81a8', '#488db4'],
  river: ['#4a90b8', '#529abf', '#4286ad', '#5aa3c6'],
  sea: ['#316f98', '#34739c', '#2e6b94', '#3777a0'],
};

// Plank footbridges where the road crosses water (same span waterAt exempts).
function drawBridges(ctx, view) {
  for (const b of bridges) {
    if (b.x < view.x0 || b.x > view.x1 || b.y < view.y0 || b.y > view.y1) continue;
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.angle);
    ctx.fillStyle = '#593e2e'; ctx.fillRect(-8, -BRIDGE_HALF, 16, 2 * BRIDGE_HALF);
    ctx.fillStyle = b.post ? '#b97b47' : '#cf975b'; ctx.fillRect(-6, -42, 12, 84);
    ctx.fillStyle = '#f2c485'; ctx.fillRect(-6, -41, 2, 82);
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#694630'; ctx.fillRect(-8, side * 39 - 2, 16, 4);
      if (b.post) { ellipse(ctx, 0, side * 39, 6, 6, '#573426'); ellipse(ctx, -1, side * 39 - 1, 4, 4, '#eac077'); }
    }
    ctx.restore();
  }
}
// Rising gold motes around an unclaimed Starshard.
function drawMotes(ctx, x, y, time) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 18; i++) {
    const t = (hash2(i, 3, 17) + time * (0.13 + hash2(i, 4, 9) * 0.14)) % 1;
    const a = (hash2(i, 7, 22) - 0.5) * 68 + Math.sin(time * 1.6 + i) * 8;
    ctx.globalAlpha = Math.sin(t * Math.PI) * 0.8;
    ellipse(ctx, x + a, y - 105 * t, 0.9 + hash2(i, 3, 41) * 1.55, 0.9 + hash2(i, 3, 41) * 1.55, '#FFD76A');
  }
  ctx.restore();
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function ellipse(ctx, x, y, rx, ry, color) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); ctx.fill();
}
function shadow(ctx, x, y, rx, ry, a = 0.22) { ellipse(ctx, x, y, rx, ry, `rgba(24,38,28,${a})`); }
function text(ctx, str, x, y, { size = 16, color = '#fff', align = 'center', weight = 600, font = 'Georgia, serif', alpha = 1, shadowBlur = 4 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (shadowBlur) { ctx.shadowColor = 'rgba(10,18,24,0.65)'; ctx.shadowBlur = shadowBlur; ctx.shadowOffsetY = 1; }
  ctx.fillStyle = color; ctx.fillText(str, x, y);
  ctx.restore();
}

/** Sun elevation in [-1,1] from day fraction (0=midnight, 0.5=noon). */
export function sunElev(dayT) { return Math.sin((dayT - 0.25) * TAU); }
function darkness(dayT) { return clamp(0.52 - sunElev(dayT) * 0.95, 0, 0.52); }
function duskAmount(dayT) { const e = sunElev(dayT); return clamp(1 - Math.abs(e) * 1.85, 0, 1); }

function buildMapCanvas() {
  mapCanvas = document.createElement('canvas');
  mapCanvas.width = 760; mapCanvas.height = 560;
  const c = mapCanvas.getContext('2d');
  const step = 20;
  for (let y = 0; y < WORLD.h; y += step) {
    for (let x = 0; x < WORLD.w; x += step) {
      c.fillStyle = mapColor(x + 10, y + 10);
      c.fillRect((x / WORLD.w) * 760, (y / WORLD.h) * 560, (step / WORLD.w) * 760 + 1, (step / WORLD.h) * 560 + 1);
    }
  }
  c.strokeStyle = 'rgba(233,213,164,0.9)'; c.lineWidth = 3; c.lineCap = 'round';
  for (const line of ROADS) {
    c.beginPath();
    line.forEach(([x, y], i) => {
      const mx = (x / WORLD.w) * 760, my = (y / WORLD.h) * 560;
      if (i === 0) c.moveTo(mx, my); else c.lineTo(mx, my);
    });
    c.stroke();
  }
}

// ---------------------------------------------------------------- terrain
function drawTerrain(ctx, cam, W, H, time) {
  const t = WORLD.tile;
  const x0 = Math.max(0, Math.floor((cam.x - W / 2 / cam.zoom) / t) - 1);
  const x1 = Math.min(WORLD.w / t - 1, Math.ceil((cam.x + W / 2 / cam.zoom) / t) + 1);
  const y0 = Math.max(0, Math.floor((cam.y - H / 2 / cam.zoom) / t) - 1);
  const y1 = Math.min(WORLD.h / t - 1, Math.ceil((cam.y + H / 2 / cam.zoom) / t) + 1);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const info = tileInfo(tx, ty);
      const palette = TILE_COLORS[info.biome] || TILE_COLORS.meadow;
      ctx.fillStyle = palette[Math.floor(info.v * 4) % 4];
      ctx.fillRect(tx * t, ty * t, t + 1, t + 1);
      const cx = tx * t, cy = ty * t;
      // Gentle height shading so hills read as relief, not flat colour.
      if (info.h > 0.62) { ctx.fillStyle = `rgba(255,246,220,${(info.h - 0.62) * 0.35})`; ctx.fillRect(cx, cy, t + 1, t + 1); }
      if (info.h < 0.34 && info.biome !== 'lake' && info.biome !== 'sea' && info.biome !== 'river') {
        ctx.fillStyle = `rgba(28,52,34,${(0.34 - info.h) * 0.4})`; ctx.fillRect(cx, cy, t + 1, t + 1);
      }
      const b = info.biome;
      if (b === 'lake' || b === 'river' || b === 'sea') {
        ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1.6;
        const ph = time * 1.4 + info.v * 9;
        ctx.beginPath();
        ctx.arc(cx + 10 + info.v2 * 18, cy + 12 + info.v * 16, 6 + Math.sin(ph) * 1.6, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        if (info.v2 > 0.72) {
          ctx.beginPath();
          ctx.arc(cx + 26, cy + 30, 4.5 + Math.cos(ph) * 1.2, 0.1 * Math.PI, 0.9 * Math.PI);
          ctx.stroke();
        }
      } else if (b === 'road') {
        ctx.fillStyle = 'rgba(120,92,54,0.35)';
        for (let i = 0; i < 3; i++) {
          const px = cx + hash2(tx * 3 + i, ty, 21) * t, py = cy + hash2(tx, ty * 3 + i, 23) * t;
          ellipse(ctx, px, py, 2.6, 1.7, 'rgba(120,92,54,0.35)');
        }
      } else if (b === 'desert') {
        ctx.strokeStyle = 'rgba(180,140,80,0.4)'; ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + 3, cy + 12 + info.v * 14);
        ctx.quadraticCurveTo(cx + 20, cy + 6 + info.v * 14, cx + 37, cy + 13 + info.v * 14);
        ctx.stroke();
      } else if (b === 'snow') {
        if (info.v > 0.6) ellipse(ctx, cx + info.v2 * t, cy + info.v * t, 2, 1.2, 'rgba(255,255,255,0.9)');
      } else if (b !== 'rock') {
        // Grass strokes and the odd wildflower.
        ctx.strokeStyle = b === 'forest' ? 'rgba(24,64,32,0.5)' : 'rgba(46,104,44,0.45)';
        ctx.lineWidth = 1.3;
        for (let i = 0; i < 3; i++) {
          const px = cx + hash2(tx * 5 + i, ty * 2, 31) * t, py = cy + 8 + hash2(tx * 2, ty * 5 + i, 37) * (t - 8);
          const sway = Math.sin(time * 1.8 + px * 0.05 + py * 0.03) * 1.6;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(px + sway, py - 5, px + sway * 1.7, py - 8); ctx.stroke();
        }
        if (info.v2 > 0.86) {
          const cols = ['#f6d365', '#f2a7c3', '#ffffff', '#b79ced'];
          ellipse(ctx, cx + info.v * t, cy + info.v2 * t, 2.4, 2.4, cols[Math.floor(info.v * 40) % 4]);
        }
      }
    }
  }
  // Soft biome edge: a translucent wash of cloud shadow drifting over the land.
  ctx.save();
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = '#1d3550';
  for (let i = 0; i < 5; i++) {
    const cx = ((i * 1730 + time * 26) % (WORLD.w + 900)) - 450;
    const cy = 300 + i * 520 + Math.sin(time * 0.07 + i * 2.1) * 90;
    ctx.beginPath(); ctx.ellipse(cx, cy, 430, 130, 0.2, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + 260, cy + 50, 300, 100, 0.2, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- props
function drawTree(ctx, p, time, palette) {
  const s = p.s, sway = Math.sin(time * 1.1 + p.x * 0.02 + p.y * 0.013) * 2.2 * s;
  shadow(ctx, p.x + 10 * s, p.y + 8 * s, 30 * s, 11 * s, 0.2);
  ctx.fillStyle = '#6b4a2f';
  ctx.fillRect(p.x - 3.4 * s, p.y - 16 * s, 6.8 * s, 20 * s);
  const layers = palette.length;
  for (let i = 0; i < layers; i++) {
    const r = (34 - i * 7.5) * s;
    const cy = p.y - (30 + i * 17) * s;
    const grad = ctx.createRadialGradient(p.x + sway - r * 0.35, cy - r * 0.4, r * 0.15, p.x + sway, cy, r);
    grad.addColorStop(0, palette[i][0]); grad.addColorStop(1, palette[i][1]);
    ellipse(ctx, p.x + sway, cy, r, r * 0.88, grad);
    for (let k = 0; k < 7; k++) {
      const a = hash2(k, Math.floor(p.x) + i * 31, 131) * TAU;
      const rr2 = hash2(k, Math.floor(p.y) + i * 17, 137) * r * 0.78;
      ellipse(ctx, p.x + sway + Math.cos(a) * rr2, cy + Math.sin(a) * rr2 * 0.8,
        r * 0.2, r * 0.16, k % 2 ? 'rgba(255,255,230,0.13)' : 'rgba(20,60,28,0.16)');
    }
  }
  if (p.apple) {
    ctx.fillStyle = '#d64541';
    for (let i = 0; i < 6; i++) {
      const a = hash2(i, Math.floor(p.x), 41) * TAU, r = (13 + hash2(i, Math.floor(p.y), 43) * 17) * s;
      ellipse(ctx, p.x + sway + Math.cos(a) * r, p.y - 38 * s + Math.sin(a) * r * 0.7, 3.1 * s, 3.1 * s, '#d64541');
    }
  }
}
function drawPine(ctx, p, time, snow) {
  const s = p.s, sway = Math.sin(time * 0.9 + p.x * 0.017) * 1.6 * s;
  shadow(ctx, p.x + 9 * s, p.y + 7 * s, 24 * s, 9 * s, 0.2);
  ctx.fillStyle = '#5d4028';
  ctx.fillRect(p.x - 3 * s, p.y - 12 * s, 6 * s, 16 * s);
  const greens = snow ? ['#3d6b5c', '#33594d', '#2b4d42'] : ['#2e6b45', '#275c3b', '#1f4d31'];
  for (let i = 0; i < 3; i++) {
    const w = (30 - i * 7) * s, baseY = p.y - (10 + i * 22) * s, tipY = baseY - 34 * s;
    ctx.fillStyle = greens[i];
    ctx.beginPath();
    ctx.moveTo(p.x + sway * (i + 1) * 0.5, tipY);
    ctx.quadraticCurveTo(p.x + w * 0.55, baseY - 8 * s, p.x + w, baseY);
    ctx.quadraticCurveTo(p.x, baseY + 7 * s, p.x - w, baseY);
    ctx.quadraticCurveTo(p.x - w * 0.55, baseY - 8 * s, p.x + sway * (i + 1) * 0.5, tipY);
    ctx.fill();
    if (snow) {
      ctx.fillStyle = 'rgba(244,248,250,0.85)';
      ctx.beginPath();
      ctx.moveTo(p.x + sway * (i + 1) * 0.5, tipY);
      ctx.quadraticCurveTo(p.x + w * 0.4, baseY - 16 * s, p.x + w * 0.62, baseY - 9 * s);
      ctx.quadraticCurveTo(p.x, baseY - 2 * s, p.x - w * 0.62, baseY - 9 * s);
      ctx.quadraticCurveTo(p.x - w * 0.4, baseY - 16 * s, p.x + sway * (i + 1) * 0.5, tipY);
      ctx.fill();
    }
  }
}
function drawHouse(ctx, p, time, night) {
  const { x, y, w, h } = p;
  shadow(ctx, x + 14, y + h * 0.52, w * 0.62, 17, 0.24);
  // Walls with a hint of depth on the east side.
  ctx.fillStyle = shade(p.wall, -18);
  ctx.fillRect(x + w / 2 - 2, y - h * 0.18, 14, h * 0.72);
  ctx.fillStyle = p.wall;
  rr(ctx, x - w / 2, y - h * 0.24, w, h * 0.78, 5); ctx.fill();
  ctx.strokeStyle = 'rgba(110,82,52,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - w / 2, y + h * 0.18); ctx.lineTo(x + w / 2, y + h * 0.18); ctx.stroke();
  // Roof: two slabs meeting at a ridge, shingle lines, chimney.
  const ridgeY = y - h * 0.86, eaveY = y - h * 0.16;
  ctx.fillStyle = shade(p.roof, 14);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.62, eaveY); ctx.lineTo(x, ridgeY); ctx.lineTo(x + w * 0.62, eaveY);
  ctx.lineTo(x + w * 0.5, eaveY + 12); ctx.lineTo(x - w * 0.5, eaveY + 12); ctx.closePath(); ctx.fill();
  ctx.fillStyle = shade(p.roof, -16);
  ctx.beginPath();
  ctx.moveTo(x, ridgeY); ctx.lineTo(x + w * 0.62, eaveY); ctx.lineTo(x + w * 0.5, eaveY + 12); ctx.lineTo(x, ridgeY + 10);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(60,30,20,0.28)'; ctx.lineWidth = 1.6;
  for (let i = 1; i <= 3; i++) {
    const t = i / 4;
    ctx.beginPath();
    ctx.moveTo(lerp(x - w * 0.62, x, t), lerp(eaveY, ridgeY, t) + 3);
    ctx.lineTo(lerp(x + w * 0.62, x, t), lerp(eaveY, ridgeY, t) + 3);
    ctx.stroke();
  }
  ctx.fillStyle = '#8d8578';
  ctx.fillRect(x + w * 0.26, ridgeY - 16, 15, 30);
  ctx.fillStyle = '#6f675a'; ctx.fillRect(x + w * 0.26 - 2, ridgeY - 19, 19, 6);
  if (p.smoke) {
    for (let i = 0; i < 4; i++) {
      const ph = (time * 0.22 + i * 0.25 + p.hue) % 1;
      ellipse(ctx, x + w * 0.26 + 7 + ph * 26, ridgeY - 26 - ph * 56, 6 + ph * 13, 5 + ph * 10,
        `rgba(240,244,246,${0.34 * (1 - ph)})`);
    }
  }
  // Door and glowing windows.
  ctx.fillStyle = '#6b4a2f';
  rr(ctx, x - 11, y + h * 0.06, 22, h * 0.48, 9); ctx.fill();
  ellipse(ctx, x + 6, y + h * 0.3, 2.2, 2.2, '#e8c96a');
  for (const wx of [x - w * 0.34, x + w * 0.34]) {
    ctx.fillStyle = night > 0.25 ? '#ffd97a' : '#bcd6e2';
    rr(ctx, wx - 10, y - h * 0.02, 20, 20, 3); ctx.fill();
    ctx.strokeStyle = '#6b4a2f'; ctx.lineWidth = 2.4; rr(ctx, wx - 10, y - h * 0.02, 20, 20, 3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wx, y - h * 0.02); ctx.lineTo(wx, y - h * 0.02 + 20);
    ctx.moveTo(wx - 10, y - h * 0.02 + 10); ctx.lineTo(wx + 10, y - h * 0.02 + 10); ctx.stroke();
  }
  // Flower boxes and a stone step.
  ellipse(ctx, x - w * 0.34, y + h * 0.16, 13, 5, '#c95d7b');
  ellipse(ctx, x + w * 0.34, y + h * 0.16, 13, 5, '#c95d7b');
  ellipse(ctx, x, y + h * 0.58, 20, 6, 'rgba(140,132,118,0.8)');
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}

function drawLandmark(ctx, p, time, night, state) {
  const { x, y } = p;
  if (p.kind === 'tower') {
    shadow(ctx, x + 26, y + 52, 92, 22, 0.26);
    ellipse(ctx, x, y + 48, 96, 26, 'rgba(214,196,158,0.85)');           // plaza
    ellipse(ctx, x, y + 48, 70, 18, 'rgba(196,174,132,0.9)');
    const grad = ctx.createLinearGradient(x - 44, 0, x + 44, 0);
    grad.addColorStop(0, '#cfc4ae'); grad.addColorStop(0.5, '#f2ead6'); grad.addColorStop(1, '#b3a68c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x - 42, y + 48); ctx.lineTo(x - 30, y - 190); ctx.lineTo(x + 30, y - 190); ctx.lineTo(x + 42, y + 48);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(120,104,78,0.4)'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const yy = y + 22 - i * 38, ww = 40 - i * 2.2;
      ctx.beginPath(); ctx.moveTo(x - ww, yy); ctx.lineTo(x + ww, yy); ctx.stroke();
    }
    // Spiral windows, lit warmer as the shards return.
    const lit = state.shards;
    for (let i = 0; i < 7; i++) {
      const wy = y - 8 - i * 27, wx = x + Math.sin(i * 1.7) * 17;
      ctx.fillStyle = i < lit ? '#ffd97a' : (night > 0.3 ? '#5a6a86' : '#9fc2d4');
      rr(ctx, wx - 6, wy - 9, 12, 18, 6); ctx.fill();
    }
    // Crown, spire and the altar crystal.
    ctx.fillStyle = '#8c6a3f';
    ctx.beginPath(); ctx.moveTo(x - 46, y - 188); ctx.lineTo(x + 46, y - 188); ctx.lineTo(x + 34, y - 214); ctx.lineTo(x - 34, y - 214); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3f7d8c';
    ctx.beginPath(); ctx.moveTo(x - 34, y - 214); ctx.lineTo(x, y - 292); ctx.lineTo(x + 34, y - 214); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath(); ctx.moveTo(x - 34, y - 214); ctx.lineTo(x, y - 292); ctx.lineTo(x - 6, y - 214); ctx.closePath(); ctx.fill();
    const pulse = 1 + Math.sin(time * 2.2) * 0.12;
    drawCrystal(ctx, x, y - 306, 15 * pulse, '#ffe9a3', time);
    // Banner and door.
    ctx.fillStyle = '#b5542f';
    ctx.beginPath(); ctx.moveTo(x - 24, y - 176); ctx.lineTo(x + 24, y - 176); ctx.lineTo(x + 24, y - 118);
    ctx.lineTo(x, y - 132); ctx.lineTo(x - 24, y - 118); ctx.closePath(); ctx.fill();
    text(ctx, '✦', x, y - 148, { size: 26, color: '#ffe9a3', shadowBlur: 0 });
    ctx.fillStyle = '#5d4028'; rr(ctx, x - 15, y + 2, 30, 46, 14); ctx.fill();
    ellipse(ctx, x + 8, y + 26, 2.6, 2.6, '#e8c96a');
  } else if (p.kind === 'falls') {
    // Cliff, twin falls, plunge pool and a faint rainbow.
    shadow(ctx, x + 18, y + 66, 130, 24, 0.22);
    ctx.fillStyle = '#7d7465';
    ctx.beginPath();
    ctx.moveTo(x - 150, y + 60); ctx.lineTo(x - 118, y - 120); ctx.lineTo(x - 40, y - 168);
    ctx.lineTo(x + 70, y - 150); ctx.lineTo(x + 138, y - 60); ctx.lineTo(x + 150, y + 60);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#948b7a';
    ctx.beginPath();
    ctx.moveTo(x - 118, y - 120); ctx.lineTo(x - 40, y - 168); ctx.lineTo(x + 70, y - 150);
    ctx.lineTo(x + 40, y - 60); ctx.lineTo(x - 70, y - 40); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5da24e';
    ellipse(ctx, x - 30, y - 158, 86, 20, '#5da24e');
    ellipse(ctx, x + 60, y - 140, 52, 15, '#67ab55');
    for (const [fx, fw] of [[x - 26, 40], [x + 44, 26]]) {
      const grad = ctx.createLinearGradient(0, y - 150, 0, y + 58);
      grad.addColorStop(0, 'rgba(214,240,250,0.95)'); grad.addColorStop(1, 'rgba(120,190,220,0.75)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(fx - fw / 2, y - 148); ctx.lineTo(fx + fw / 2, y - 148);
      ctx.lineTo(fx + fw * 0.72, y + 56); ctx.lineTo(fx - fw * 0.72, y + 56);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const lx = fx - fw / 2 + (i + 0.5) * (fw / 4);
        const off = ((time * 190 + i * 47) % 196);
        ctx.beginPath(); ctx.moveTo(lx, y - 146 + off); ctx.lineTo(lx + 2, y - 118 + off); ctx.stroke();
      }
    }
    ellipse(ctx, x + 6, y + 66, 128, 30, 'rgba(90,165,200,0.9)');
    ellipse(ctx, x + 6, y + 62, 104, 23, 'rgba(140,205,230,0.85)');
    for (let i = 0; i < 7; i++) {
      const ph = (time * 0.7 + i * 0.14) % 1;
      ellipse(ctx, x - 40 + i * 16, y + 52 - ph * 26, 7 + ph * 12, 5 + ph * 8, `rgba(255,255,255,${0.4 * (1 - ph)})`);
    }
    if (night < 0.35) {
      const cols = ['rgba(240,110,110,0.35)', 'rgba(246,190,90,0.35)', 'rgba(120,200,130,0.35)', 'rgba(110,160,230,0.35)'];
      cols.forEach((c, i) => {
        ctx.strokeStyle = c; ctx.lineWidth = 7;
        ctx.beginPath(); ctx.arc(x + 6, y + 58, 118 + i * 8, Math.PI * 1.08, Math.PI * 1.72); ctx.stroke();
      });
    }
  } else if (p.kind === 'shrine') {
    shadow(ctx, x + 16, y + 40, 86, 18, 0.22);
    ellipse(ctx, x, y + 38, 92, 22, 'rgba(226,236,242,0.95)');
    for (const px of [-56, -20, 20, 56]) {
      ctx.fillStyle = '#cfd8de'; ctx.fillRect(x + px - 8, y - 74, 16, 106);
      ctx.fillStyle = '#aebac2'; ctx.fillRect(x + px + 3, y - 74, 5, 106);
      ctx.fillStyle = '#eef3f6'; ctx.fillRect(x + px - 11, y - 82, 22, 10);
    }
    ctx.fillStyle = '#7a9db5';
    ctx.beginPath(); ctx.moveTo(x - 84, y - 80); ctx.lineTo(x, y - 138); ctx.lineTo(x + 84, y - 80); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath(); ctx.moveTo(x - 84, y - 80); ctx.lineTo(x, y - 138); ctx.lineTo(x + 30, y - 80); ctx.closePath(); ctx.fill();
    drawCrystal(ctx, x, y - 26 + Math.sin(time * 1.6) * 4, 17, '#bfe6ff', time);
    ellipse(ctx, x, y + 30, 30, 8, 'rgba(150,190,215,0.7)');
    text(ctx, '❄', x, y - 104, { size: 24, color: '#eaf6ff', shadowBlur: 0 });
  } else if (p.kind === 'farm') {
    // Windmill with turning sails, wheat field and hay bales.
    for (let i = 0; i < 26; i++) {
      const wx = x - 190 + hash2(i, 3, 51) * 380, wy = y + 66 + hash2(i, 5, 53) * 120;
      ctx.strokeStyle = 'rgba(216,172,84,0.85)'; ctx.lineWidth = 2;
      const sway = Math.sin(time * 2 + wx * 0.04) * 3;
      ctx.beginPath(); ctx.moveTo(wx, wy); ctx.quadraticCurveTo(wx + sway, wy - 14, wx + sway * 1.6, wy - 24); ctx.stroke();
      ellipse(ctx, wx + sway * 1.6, wy - 26, 3.4, 5, '#e8c96a');
    }
    shadow(ctx, x + 20, y + 52, 70, 16, 0.24);
    const grad = ctx.createLinearGradient(x - 38, 0, x + 38, 0);
    grad.addColorStop(0, '#e6d7b8'); grad.addColorStop(1, '#c4ae86');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.moveTo(x - 40, y + 50); ctx.lineTo(x - 26, y - 120); ctx.lineTo(x + 26, y - 120); ctx.lineTo(x + 40, y + 50); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8c3b2e';
    ctx.beginPath(); ctx.moveTo(x - 34, y - 118); ctx.lineTo(x, y - 168); ctx.lineTo(x + 34, y - 118); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5d4028'; rr(ctx, x - 12, y + 8, 24, 42, 11); ctx.fill();
    ctx.fillStyle = night > 0.25 ? '#ffd97a' : '#bcd6e2'; rr(ctx, x - 8, y - 66, 16, 16, 3); ctx.fill();
    const hubX = x, hubY = y - 128, ang = time * 0.55;
    for (let i = 0; i < 4; i++) {
      const a = ang + i * Math.PI / 2;
      const tipX = hubX + Math.cos(a) * 96, tipY = hubY + Math.sin(a) * 96;
      const px = Math.cos(a + Math.PI / 2), py = Math.sin(a + Math.PI / 2);
      ctx.strokeStyle = '#6b4a2f'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(hubX, hubY); ctx.lineTo(tipX, tipY); ctx.stroke();
      ctx.fillStyle = 'rgba(246,238,220,0.94)';
      ctx.beginPath();
      ctx.moveTo(hubX + Math.cos(a) * 22, hubY + Math.sin(a) * 22);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX + px * 26, tipY + py * 26);
      ctx.lineTo(hubX + Math.cos(a) * 22 + px * 26, hubY + Math.sin(a) * 22 + py * 26);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(140,110,70,0.5)'; ctx.lineWidth = 1.6; ctx.stroke();
    }
    ellipse(ctx, hubX, hubY, 9, 9, '#8c6a3f');
    for (const [bx, by] of [[x - 150, y + 96], [x + 168, y + 78], [x + 120, y + 140]]) {
      shadow(ctx, bx + 6, by + 12, 26, 8, 0.2);
      ellipse(ctx, bx, by, 25, 21, '#e0bc72');
      ctx.strokeStyle = 'rgba(160,120,54,0.7)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(bx, by, 15, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.arc(bx, by, 7, 0, TAU); ctx.stroke();
    }
  } else if (p.kind === 'observ') {
    shadow(ctx, x + 22, y + 48, 86, 19, 0.24);
    ellipse(ctx, x, y + 44, 94, 23, 'rgba(190,182,168,0.9)');
    const grad = ctx.createLinearGradient(x - 52, 0, x + 52, 0);
    grad.addColorStop(0, '#b9b2a4'); grad.addColorStop(0.5, '#e8e2d2'); grad.addColorStop(1, '#9d9688');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.moveTo(x - 52, y + 44); ctx.lineTo(x - 44, y - 62); ctx.lineTo(x + 44, y - 62); ctx.lineTo(x + 52, y + 44); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5d4028'; rr(ctx, x - 13, y + 2, 26, 42, 12); ctx.fill();
    for (const wx of [x - 30, x + 30]) {
      ctx.fillStyle = night > 0.25 ? '#ffd97a' : '#a8c8dc';
      rr(ctx, wx - 7, y - 34, 14, 20, 7); ctx.fill();
    }
    // Dome, slowly tracking the sky, with telescope slit.
    const domeGrad = ctx.createRadialGradient(x - 26, y - 118, 12, x, y - 62, 78);
    domeGrad.addColorStop(0, '#7fa8c4'); domeGrad.addColorStop(1, '#3d6484');
    ctx.fillStyle = domeGrad;
    ctx.beginPath(); ctx.arc(x, y - 62, 58, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(240,248,252,0.55)'; ctx.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath(); ctx.arc(x, y - 62, 58 - i * 13, Math.PI * 1.06, Math.PI * 1.94); ctx.stroke();
    }
    const slit = -0.7 + Math.sin(time * 0.05) * 0.35;
    ctx.save(); ctx.translate(x, y - 62); ctx.rotate(slit);
    ctx.fillStyle = '#22384c'; ctx.fillRect(-7, -62, 14, 62);
    ctx.fillStyle = '#c9a86a'; ctx.fillRect(-4.5, -92, 9, 40);
    ctx.fillStyle = '#8c6a3f'; ctx.fillRect(-6.5, -96, 13, 8);
    ctx.restore();
    drawCrystal(ctx, x, y - 140, 10, '#d8c9ff', time);
  } else if (p.kind === 'arch') {
    shadow(ctx, x + 16, y + 44, 130, 20, 0.2);
    // Ribcage of some ancient sky-beast, half-buried in the grass.
    ctx.strokeStyle = '#efe6d2'; ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const rx = x - 110 + i * 44, hgt = 120 - Math.abs(i - 2.5) * 17;
      ctx.lineWidth = 13 - Math.abs(i - 2.5) * 1.4;
      ctx.beginPath();
      ctx.moveTo(rx, y + 42);
      ctx.quadraticCurveTo(rx + 6, y + 42 - hgt, rx + 58, y + 42 - hgt * 0.72);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190,172,140,0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(rx + 4, y + 40); ctx.quadraticCurveTo(rx + 10, y + 40 - hgt, rx + 58, y + 40 - hgt * 0.72); ctx.stroke();
      ctx.strokeStyle = '#efe6d2';
    }
    // Skull with a long snout and one great horn.
    ctx.fillStyle = '#f4ecd9';
    ctx.beginPath(); ctx.ellipse(x + 168, y + 6, 52, 34, -0.24, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + 196, y - 8); ctx.lineTo(x + 268, y + 16); ctx.lineTo(x + 198, y + 28); ctx.closePath(); ctx.fill();
    ellipse(ctx, x + 156, y - 4, 11, 13, '#4a4234');
    ctx.strokeStyle = '#e2d4b4'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(x + 150, y - 24); ctx.quadraticCurveTo(x + 196, y - 84, x + 252, y - 92); ctx.stroke();
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = '#f8f2e2';
      const tx2 = x + 214 + i * 12;
      ctx.beginPath(); ctx.moveTo(tx2, y + 22); ctx.lineTo(tx2 + 5, y + 38); ctx.lineTo(tx2 + 10, y + 22); ctx.closePath(); ctx.fill();
    }
  } else if (p.kind === 'ruins') {
    shadow(ctx, x + 20, y + 52, 140, 24, 0.26);
    ellipse(ctx, x, y + 46, 150, 34, 'rgba(96,78,66,0.9)');
    ellipse(ctx, x, y + 42, 118, 26, 'rgba(122,98,80,0.9)');
    // Broken colonnade and a fallen lintel.
    const cols = [[-108, 118], [-64, 168], [-18, 92], [34, 178], [82, 132], [122, 64]];
    for (const [off, hgt] of cols) {
      const cx = x + off;
      ctx.fillStyle = '#a89a86'; ctx.fillRect(cx - 13, y + 40 - hgt, 26, hgt);
      ctx.fillStyle = '#8d7f6c'; ctx.fillRect(cx + 4, y + 40 - hgt, 9, hgt);
      ctx.fillStyle = '#bfb09a'; ctx.fillRect(cx - 17, y + 34 - hgt, 34, 10);
      ctx.fillStyle = '#bfb09a'; ctx.fillRect(cx - 17, y + 32, 34, 10);
      ctx.strokeStyle = 'rgba(90,74,58,0.5)'; ctx.lineWidth = 1.6;
      for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(cx - 13, y + 40 - hgt * i / 4); ctx.lineTo(cx + 13, y + 40 - hgt * i / 4); ctx.stroke(); }
    }
    ctx.save(); ctx.translate(x - 40, y + 58); ctx.rotate(0.16);
    ctx.fillStyle = '#a89a86'; ctx.fillRect(-86, -11, 172, 22);
    ctx.fillStyle = '#8d7f6c'; ctx.fillRect(-86, 3, 172, 8);
    ctx.restore();
    // Ember cracks breathing in the dark.
    for (let i = 0; i < 6; i++) {
      const ex = x - 90 + hash2(i, 7, 61) * 190, ey = y + 26 + hash2(i, 9, 67) * 34;
      const glow = 0.45 + Math.sin(time * 2.4 + i * 1.9) * 0.3;
      ellipse(ctx, ex, ey, 15, 5, `rgba(255,110,50,${glow * 0.5})`);
      ellipse(ctx, ex, ey, 7, 2.6, `rgba(255,190,90,${glow})`);
    }
    drawCrystal(ctx, x + 8, y - 66 + Math.sin(time * 1.8) * 4, 14, '#ffb37a', time);
  } else if (p.kind === 'grove') {
    // The great moonpetal tree.
    shadow(ctx, x + 22, y + 26, 96, 22, 0.24);
    ctx.strokeStyle = '#5d4630'; ctx.lineCap = 'round';
    ctx.lineWidth = 26;
    ctx.beginPath(); ctx.moveTo(x, y + 24); ctx.quadraticCurveTo(x - 8, y - 60, x - 4, y - 118); ctx.stroke();
    ctx.lineWidth = 13;
    for (const [bx, by] of [[-88, -158], [84, -166], [-40, -196], [48, -204]]) {
      ctx.beginPath(); ctx.moveTo(x - 4, y - 104);
      ctx.quadraticCurveTo(x + bx * 0.5, y - 140, x + bx, y + by + 30); ctx.stroke();
    }
    const blobs = [[0, -196, 86], [-84, -158, 58], [84, -164, 62], [-38, -228, 56], [44, -234, 58], [0, -150, 66]];
    for (const [ox, oy, r] of blobs) {
      const sway = Math.sin(time * 0.8 + ox * 0.05) * 3;
      const grad = ctx.createRadialGradient(x + ox + sway - r * 0.35, y + oy - r * 0.4, r * 0.12, x + ox + sway, y + oy, r);
      grad.addColorStop(0, '#f6c9dc'); grad.addColorStop(0.65, '#e79ec0'); grad.addColorStop(1, '#c9749c');
      ellipse(ctx, x + ox + sway, y + oy, r, r * 0.82, grad);
      for (let k = 0; k < 9; k++) {
        const a = hash2(k, ox + 200, 139) * TAU, rr2 = hash2(k, oy + 300, 149) * r * 0.8;
        ellipse(ctx, x + ox + sway + Math.cos(a) * rr2, y + oy + Math.sin(a) * rr2 * 0.78,
          5.5, 4, k % 2 ? 'rgba(255,240,248,0.5)' : 'rgba(190,100,145,0.35)');
      }
    }
    for (let i = 0; i < 26; i++) {
      const px = x - 130 + hash2(i, 11, 71) * 260;
      const py = y - 120 + ((hash2(i, 13, 73) * 190 + time * (14 + hash2(i, 17, 79) * 16)) % 190);
      ellipse(ctx, px + Math.sin(time * 1.6 + i) * 9, py, 4.4, 2.8, 'rgba(250,205,226,0.9)');
    }
    ellipse(ctx, x, y + 34, 104, 20, 'rgba(240,190,214,0.4)');
  }
}

function drawCrystal(ctx, x, y, r, color, time) {
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 3.4);
  glow.addColorStop(0, 'rgba(255,240,190,0.55)'); glow.addColorStop(1, 'rgba(255,240,190,0)');
  ellipse(ctx, 0, 0, r * 3.4, r * 3.4, glow);
  ctx.rotate(Math.sin(time * 1.4) * 0.14);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.5); ctx.lineTo(r * 0.72, -r * 0.25); ctx.lineTo(r * 0.42, r * 1.25);
  ctx.lineTo(-r * 0.42, r * 1.25); ctx.lineTo(-r * 0.72, -r * 0.25); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.5); ctx.lineTo(r * 0.3, -r * 0.2); ctx.lineTo(0, r * 1.1); ctx.lineTo(-r * 0.34, -r * 0.28);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawProp(ctx, p, time, night, state) {
  switch (p.kind) {
    case 'oak': drawTree(ctx, p, time, [['#8fce6a', '#5da24e'], ['#a5dc7e', '#6cb457'], ['#bde894', '#7fc465']]); break;
    case 'pine': drawPine(ctx, p, time, false); break;
    case 'snowpine': drawPine(ctx, p, time, true); break;
    case 'house': drawHouse(ctx, p, time, night); break;
    case 'tower': case 'falls': case 'shrine': case 'farm': case 'observ': case 'arch': case 'ruins': case 'grove':
      drawLandmark(ctx, p, time, night, state); break;
    case 'rock': {
      const s = p.s;
      shadow(ctx, p.x + 8 * s, p.y + 8 * s, 24 * s, 9 * s, 0.2);
      ctx.fillStyle = '#8d8578';
      ctx.beginPath();
      ctx.moveTo(p.x - 24 * s, p.y + 10 * s); ctx.lineTo(p.x - 14 * s, p.y - 16 * s);
      ctx.lineTo(p.x + 4 * s, p.y - 26 * s); ctx.lineTo(p.x + 24 * s, p.y - 8 * s); ctx.lineTo(p.x + 20 * s, p.y + 10 * s);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a79d8b';
      ctx.beginPath();
      ctx.moveTo(p.x - 14 * s, p.y - 16 * s); ctx.lineTo(p.x + 4 * s, p.y - 26 * s);
      ctx.lineTo(p.x + 10 * s, p.y - 4 * s); ctx.lineTo(p.x - 6 * s, p.y + 2 * s); ctx.closePath(); ctx.fill();
      if (p.y < 620) ellipse(ctx, p.x, p.y - 22 * s, 13 * s, 5 * s, 'rgba(246,250,252,0.95)');
      break;
    }
    case 'cactus': {
      const s = p.s;
      shadow(ctx, p.x + 7 * s, p.y + 6 * s, 17 * s, 7 * s, 0.2);
      ctx.strokeStyle = '#3f7d4e'; ctx.lineCap = 'round'; ctx.lineWidth = 13 * s;
      ctx.beginPath(); ctx.moveTo(p.x, p.y + 8 * s); ctx.lineTo(p.x, p.y - 40 * s); ctx.stroke();
      ctx.lineWidth = 9 * s;
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 18 * s); ctx.quadraticCurveTo(p.x - 20 * s, p.y - 18 * s, p.x - 20 * s, p.y - 34 * s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 26 * s); ctx.quadraticCurveTo(p.x + 19 * s, p.y - 26 * s, p.x + 19 * s, p.y - 42 * s); ctx.stroke();
      ellipse(ctx, p.x, p.y - 44 * s, 5 * s, 5 * s, '#e77fa2');
      break;
    }
    case 'bones': {
      ctx.strokeStyle = 'rgba(240,230,210,0.9)'; ctx.lineCap = 'round'; ctx.lineWidth = 5 * p.s;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(p.x - 18 * p.s + i * 15 * p.s, p.y + 8 * p.s);
        ctx.quadraticCurveTo(p.x - 12 * p.s + i * 15 * p.s, p.y - 22 * p.s, p.x + 6 * p.s + i * 15 * p.s, p.y - 14 * p.s);
        ctx.stroke();
      }
      break;
    }
    case 'flowers': {
      const cols = ['#f6d365', '#f2a7c3', '#ffffff', '#e77fa2', '#b79ced'];
      for (let i = 0; i < 7; i++) {
        const px = p.x + (hash2(i, Math.floor(p.x), 83) - 0.5) * 44 * p.s;
        const py = p.y + (hash2(i, Math.floor(p.y), 89) - 0.5) * 26 * p.s;
        ellipse(ctx, px, py, 3.2, 3.2, cols[Math.floor(hash2(i, Math.floor(p.x + p.y), 97) * 5) % 5]);
        ellipse(ctx, px, py, 1.3, 1.3, '#fff6d8');
      }
      break;
    }
    case 'tuft': {
      ctx.strokeStyle = 'rgba(52,116,50,0.75)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
      for (let i = -2; i <= 2; i++) {
        const sway = Math.sin(time * 2 + p.x * 0.05 + i) * 2;
        ctx.beginPath(); ctx.moveTo(p.x + i * 4, p.y);
        ctx.quadraticCurveTo(p.x + i * 5 + sway, p.y - 8 * p.s, p.x + i * 6 + sway * 1.6, p.y - 14 * p.s); ctx.stroke();
      }
      break;
    }
    case 'reeds': {
      ctx.strokeStyle = 'rgba(63,125,78,0.9)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      for (let i = -2; i <= 2; i++) {
        const sway = Math.sin(time * 1.7 + p.x * 0.04 + i * 1.3) * 3;
        ctx.beginPath(); ctx.moveTo(p.x + i * 5, p.y + 4);
        ctx.quadraticCurveTo(p.x + i * 6 + sway, p.y - 16 * p.s, p.x + i * 7 + sway * 1.7, p.y - 30 * p.s); ctx.stroke();
      }
      ellipse(ctx, p.x, p.y - 32 * p.s, 3.4, 6.5, '#7a5230');
      break;
    }
    case 'lily': {
      ellipse(ctx, p.x, p.y + Math.sin(time + p.x) * 1.4, 13 * p.s, 9 * p.s, '#3f8a52');
      ellipse(ctx, p.x - 3 * p.s, p.y - 2 * p.s + Math.sin(time + p.x) * 1.4, 8 * p.s, 5.4 * p.s, '#55a468');
      if (p.hue > 0.62) ellipse(ctx, p.x + 5 * p.s, p.y - 4 * p.s, 4.6, 4.6, '#f2a7c3');
      break;
    }
    case 'lamp': {
      shadow(ctx, p.x + 4, p.y + 4, 10, 4, 0.2);
      ctx.fillStyle = '#4a3a28'; ctx.fillRect(p.x - 2.4, p.y - 44, 4.8, 46);
      ctx.fillStyle = '#2e2a26'; rr(ctx, p.x - 8, p.y - 60, 16, 19, 3); ctx.fill();
      const glowA = 0.35 + night * 0.65;
      ellipse(ctx, p.x, p.y - 50, 6, 7.4, `rgba(255,214,120,${glowA})`);
      ctx.fillStyle = '#2e2a26';
      ctx.beginPath(); ctx.moveTo(p.x - 11, p.y - 60); ctx.lineTo(p.x, p.y - 71); ctx.lineTo(p.x + 11, p.y - 60); ctx.closePath(); ctx.fill();
      break;
    }
    case 'sign': {
      shadow(ctx, p.x + 4, p.y + 4, 13, 5, 0.2);
      ctx.fillStyle = '#6b4a2f'; ctx.fillRect(p.x - 2.6, p.y - 34, 5.2, 36);
      ctx.fillStyle = '#a97c4c';
      rr(ctx, p.x - 46, p.y - 58, 92, 25, 4); ctx.fill();
      ctx.strokeStyle = '#7a5a34'; ctx.lineWidth = 2; rr(ctx, p.x - 46, p.y - 58, 92, 25, 4); ctx.stroke();
      text(ctx, p.label, p.x, p.y - 45, { size: 12.5, color: '#fff6e0', weight: 700 });
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------- entities
function drawPerson(ctx, x, y, o) {
  const { cloak, hair, face, moving, time, scale = 1, sword = 0, swim = false, name = null, lantern = false } = o;
  const bob = moving ? Math.abs(Math.sin(time * 10)) * 3.4 : Math.sin(time * 2) * 0.9;
  if (!swim) shadow(ctx, x + 3, y + 4, 15 * scale, 6 * scale, 0.26);
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(scale, scale);
  if (swim) {
    ellipse(ctx, 0, 8, 21, 8, 'rgba(255,255,255,0.4)');
    ellipse(ctx, 0, 8, 14, 5.4, 'rgba(255,255,255,0.45)');
  } else if (moving) {
    const step = Math.sin(time * 10) * 7;
    ctx.strokeStyle = '#4a3a30'; ctx.lineWidth = 5.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-4, -6); ctx.lineTo(-4 + step * face, 4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(4, -6); ctx.lineTo(4 - step * face, 4); ctx.stroke();
  }
  // Cloak: a tapered bell with a lighter front panel and a clasp.
  const grad = ctx.createLinearGradient(-14, 0, 14, 0);
  grad.addColorStop(0, shade(cloak, -26)); grad.addColorStop(0.5, cloak); grad.addColorStop(1, shade(cloak, -34));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -40);
  ctx.quadraticCurveTo(15, -34, 14, -8);
  ctx.quadraticCurveTo(13, 2 + (moving ? Math.sin(time * 10) * 2 : 0), 7, 3);
  ctx.lineTo(-7, 3);
  ctx.quadraticCurveTo(-13, 2, -14, -8);
  ctx.quadraticCurveTo(-15, -34, 0, -40);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,246,220,0.2)';
  ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(6, -4); ctx.lineTo(-6, -4); ctx.closePath(); ctx.fill();
  ellipse(ctx, 0, -33, 3.4, 3.4, '#e8c96a');
  // Arms; the sword arm sweeps when sword>0 (0..1 progress).
  ctx.strokeStyle = shade(cloak, -18); ctx.lineWidth = 5.6; ctx.lineCap = 'round';
  const armSwing = moving ? Math.sin(time * 10) * 5 : Math.sin(time * 2) * 1.4;
  ctx.beginPath(); ctx.moveTo(-10, -30); ctx.lineTo(-15 - armSwing * 0.4, -14); ctx.stroke();
  if (sword > 0) {
    const a = lerp(-2.2, 0.7, sword) * face;
    const hx = 11 + Math.cos(a) * 9, hy = -28 + Math.sin(a) * 9;
    ctx.beginPath(); ctx.moveTo(10, -30); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.strokeStyle = 'rgba(220,238,248,0.95)'; ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + Math.cos(a) * 30, hy + Math.sin(a) * 30); ctx.stroke();
    ctx.strokeStyle = 'rgba(160,220,255,0.4)'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.arc(6, -26, 34, a - 0.85 * face, a, face < 0); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(10, -30); ctx.lineTo(15 + armSwing * 0.4, -14); ctx.stroke();
  }
  if (lantern) {
    ellipse(ctx, -17, -8, 5.4, 6.6, '#ffd97a');
    ctx.strokeStyle = '#4a3a28'; ctx.lineWidth = 2; ctx.strokeRect(-21, -15, 8, 14);
  }
  // Head: hood, face, hair fringe, scarf.
  ellipse(ctx, 0, -46, 12.6, 13.4, shade(cloak, -12));
  ellipse(ctx, face * 1.6, -44.6, 9.2, 9.8, '#f2c9a4');
  ctx.fillStyle = hair;
  ctx.beginPath(); ctx.arc(face * 1.6, -48.6, 9.4, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
  ctx.fillRect(face * 1.6 - 9.4, -49, 4.4, 13);
  ctx.fillRect(face * 1.6 + 5, -49, 4.4, 13);
  ellipse(ctx, face * 4.6 - 2.6, -44, 1.35, 1.7, '#2c2c34');
  ellipse(ctx, face * 4.6 + 3.4, -44, 1.35, 1.7, '#2c2c34');
  ctx.strokeStyle = 'rgba(150,90,70,0.8)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(face * 3.4, -40.6, 2.6, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  ellipse(ctx, face * 4.6 - 5.6, -41.4, 2.4, 1.5, 'rgba(240,150,140,0.55)');
  ellipse(ctx, face * 4.6 + 6.6, -41.4, 2.4, 1.5, 'rgba(240,150,140,0.55)');
  ctx.fillStyle = '#c2453d';
  rr(ctx, -9, -37.5, 18, 6.4, 3.2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-face * 7, -32); ctx.lineTo(-face * 13 - (moving ? 4 : 0), -16 + Math.sin(time * 6) * 2);
  ctx.lineTo(-face * 5, -18); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (name) {
    ctx.save();
    ctx.font = '700 13px Georgia, serif';
    const w = ctx.measureText(name).width + 18;
    ctx.fillStyle = 'rgba(22,32,40,0.62)';
    rr(ctx, x - w / 2, y - 86, w, 21, 10); ctx.fill();
    text(ctx, name, x, y - 75, { size: 13, color: '#fff6e0', shadowBlur: 0 });
    ctx.restore();
  }
}

function drawHorse(ctx, horse, time, rider) {
  const { x, y, face, moving, gallop } = horse;
  const bob = moving ? Math.abs(Math.sin(time * (gallop ? 11 : 7))) * (gallop ? 5 : 3) : Math.sin(time * 1.6) * 0.8;
  shadow(ctx, x + 6, y + 16, 46, 13, 0.26);
  ctx.save(); ctx.translate(x, y - bob); ctx.scale(face, 1);
  // Legs
  ctx.strokeStyle = '#7a4a30'; ctx.lineWidth = 6.4; ctx.lineCap = 'round';
  const ph = time * (gallop ? 11 : 7);
  const legs = moving
    ? [[-26, Math.sin(ph) * 15], [-18, Math.sin(ph + 0.7) * 15], [24, Math.sin(ph + Math.PI) * 15], [32, Math.sin(ph + Math.PI + 0.7) * 15]]
    : [[-26, 0], [-18, 2], [24, 0], [32, 2]];
  for (const [lx, sw] of legs) {
    ctx.beginPath(); ctx.moveTo(lx, 2); ctx.lineTo(lx + sw, 24 - Math.abs(sw) * 0.32); ctx.stroke();
    ellipse(ctx, lx + sw, 25 - Math.abs(sw) * 0.32, 4.2, 2.8, '#4a3220');
  }
  // Tail
  ctx.strokeStyle = '#4a2e1c'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(-40, -14);
  ctx.quadraticCurveTo(-58, -2 + Math.sin(time * 3.2) * 4, -52, 20 + Math.sin(time * 4.1) * 3); ctx.stroke();
  // Body
  const grad = ctx.createLinearGradient(0, -30, 0, 12);
  grad.addColorStop(0, '#a9714b'); grad.addColorStop(0.6, '#8f5a38'); grad.addColorStop(1, '#75482c');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.ellipse(0, -12, 44, 21, 0, 0, TAU); ctx.fill();
  ellipse(ctx, -34, -14, 17, 17, '#96603c');
  ellipse(ctx, 34, -15, 16, 16, '#96603c');
  // Neck and head
  ctx.fillStyle = '#96603c';
  ctx.beginPath();
  ctx.moveTo(30, -26); ctx.quadraticCurveTo(52, -48, 64, -52);
  ctx.lineTo(84, -38); ctx.quadraticCurveTo(88, -30, 80, -27);
  ctx.lineTo(58, -26); ctx.quadraticCurveTo(48, -12, 40, -4);
  ctx.closePath(); ctx.fill();
  ellipse(ctx, 66, -44, 3, 3.6, '#241a12');
  ellipse(ctx, 82, -32, 2.4, 2, '#5d3a24');
  ctx.fillStyle = '#7a4a30';
  ctx.beginPath(); ctx.moveTo(56, -54); ctx.lineTo(60, -68); ctx.lineTo(66, -55); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(66, -55); ctx.lineTo(72, -67); ctx.lineTo(76, -53); ctx.closePath(); ctx.fill();
  // Mane
  ctx.strokeStyle = '#4a2e1c'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(58, -56);
  ctx.quadraticCurveTo(38, -44, 30, -18 + Math.sin(time * 5) * 2); ctx.stroke();
  // Saddle blanket and saddle
  ctx.fillStyle = '#b5542f'; rr(ctx, -17, -30, 36, 22, 5); ctx.fill();
  ctx.fillStyle = '#e8c96a'; ctx.fillRect(-17, -13, 36, 3.4);
  ctx.fillStyle = '#6b4423'; rr(ctx, -12, -36, 27, 11, 5); ctx.fill();
  ctx.restore();
  if (rider) {
    drawPerson(ctx, x - face * 2, y - 34 - bob, { ...rider, x: undefined, y: undefined });
  }
}

function drawAnimal(ctx, a, time) {
  const bob = a.moving ? Math.abs(Math.sin(time * 9 + a.seed * 7)) * 2.6 : 0;
  shadow(ctx, a.x + 3, a.y + 5, a.kind === 'deer' ? 22 : 11, 6, 0.2);
  ctx.save(); ctx.translate(a.x, a.y - bob); ctx.scale(a.face, 1);
  if (a.kind === 'deer') {
    ctx.strokeStyle = '#8a6844'; ctx.lineWidth = 4.4; ctx.lineCap = 'round';
    const ph = time * 9 + a.seed * 7;
    for (const [lx, off] of [[-14, 0], [-8, 0.8], [12, Math.PI], [18, Math.PI + 0.8]]) {
      const sw = a.moving ? Math.sin(ph + off) * 8 : 0;
      ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx + sw, 15); ctx.stroke();
    }
    const grad = ctx.createLinearGradient(0, -20, 0, 6);
    grad.addColorStop(0, '#b98a5c'); grad.addColorStop(1, '#96703f');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.ellipse(0, -9, 24, 13, 0, 0, TAU); ctx.fill();
    ellipse(ctx, -8, -12, 3.4, 2.6, 'rgba(255,244,220,0.8)');
    ellipse(ctx, 3, -8, 3, 2.3, 'rgba(255,244,220,0.8)');
    ctx.fillStyle = '#a87c50';
    ctx.beginPath(); ctx.moveTo(16, -16); ctx.quadraticCurveTo(28, -32, 34, -34);
    ctx.lineTo(44, -27); ctx.quadraticCurveTo(45, -21, 38, -20); ctx.lineTo(26, -19);
    ctx.quadraticCurveTo(22, -9, 18, -4); ctx.closePath(); ctx.fill();
    ellipse(ctx, 35, -29, 2.2, 2.6, '#241a12');
    ctx.strokeStyle = '#7a5a38'; ctx.lineWidth = 2.6;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(31 + s * 3, -35);
      ctx.quadraticCurveTo(30 + s * 7, -48, 24 + s * 11, -54); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(29 + s * 5, -44); ctx.lineTo(22 + s * 8, -48); ctx.stroke();
    }
    ellipse(ctx, -24, -13, 5.4, 4, '#f2e6d2');
  } else {
    const hop = a.moving ? Math.abs(Math.sin(time * 10 + a.seed * 9)) * 6 : 0;
    ctx.translate(0, -hop);
    ellipse(ctx, 0, -6, 12, 8.6, '#cfc8bc');
    ellipse(ctx, 10, -11, 7, 6.4, '#ddd6c9');
    ellipse(ctx, 7, -24, 3.2, 9, '#cfc8bc');
    ellipse(ctx, 12, -24, 3.2, 9, '#ddd6c9');
    ellipse(ctx, 7, -24, 1.6, 6, '#f2b8c6');
    ellipse(ctx, 13, -12, 1.7, 2, '#2c2c34');
    ellipse(ctx, -12, -8, 4.6, 4.2, '#ffffff');
  }
  ctx.restore();
}

function drawWisp(ctx, w, time) {
  const bob = Math.sin(time * 3.1 + w.seed * 8) * 6;
  const x = w.x, y = w.y - 26 + bob;
  const glow = ctx.createRadialGradient(x, y, 2, x, y, 44);
  glow.addColorStop(0, 'rgba(190,140,255,0.5)'); glow.addColorStop(1, 'rgba(140,80,220,0)');
  ellipse(ctx, x, y, 44, 44, glow);
  ctx.save(); ctx.translate(x, y);
  if (w.flash > 0) ctx.globalAlpha = 0.55 + Math.sin(time * 40) * 0.4;
  const grad = ctx.createRadialGradient(-4, -8, 3, 0, 0, 24);
  grad.addColorStop(0, '#e6d4ff'); grad.addColorStop(0.55, '#9a6ae0'); grad.addColorStop(1, 'rgba(90,50,160,0.25)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, -24);
  ctx.quadraticCurveTo(17, -12, 14, 4);
  for (let i = 0; i < 4; i++) {
    const fx = 10 - i * 7, fl = 12 + Math.sin(time * 9 + i * 1.7 + w.seed * 5) * 5;
    ctx.quadraticCurveTo(fx - 3, 8 + fl, fx - 7, 3);
  }
  ctx.quadraticCurveTo(-17, -12, 0, -24);
  ctx.fill();
  ellipse(ctx, -5.4, -6, 2.7, 3.8, '#fff2b8');
  ellipse(ctx, 5.4, -6, 2.7, 3.8, '#fff2b8');
  ellipse(ctx, 0, 3, 3.4, 4.6, 'rgba(40,18,70,0.85)');
  ctx.restore();
  if (w.hp < w.maxHp) {
    ctx.fillStyle = 'rgba(22,32,40,0.6)'; rr(ctx, x - 18, y - 40, 36, 6, 3); ctx.fill();
    ctx.fillStyle = '#c99aff'; rr(ctx, x - 17, y - 39, 34 * (w.hp / w.maxHp), 4, 2); ctx.fill();
  }
}

function drawPickup(ctx, p, time) {
  const bob = Math.sin(time * 2.6 + p.x * 0.03) * 3.4;
  if (p.kind === 'shard') {
    shadow(ctx, p.x, p.y + 12, 17, 6, 0.22);
    ellipse(ctx, p.x, p.y + 10, 30 + Math.sin(time * 3) * 4, 10, 'rgba(255,233,163,0.4)');
    drawCrystal(ctx, p.x, p.y - 16 + bob, 17, '#ffe9a3', time);
    text(ctx, '✦', p.x, p.y - 58 + bob, { size: 17, color: '#fff3c4' });
  } else if (p.kind === 'coin') {
    const sq = Math.abs(Math.cos(time * 3.4 + p.x * 0.05));
    shadow(ctx, p.x, p.y + 7, 8, 3, 0.18);
    ellipse(ctx, p.x, p.y - 6 + bob * 0.5, 4 + sq * 5.4, 9.4, '#f2c94c');
    ellipse(ctx, p.x, p.y - 6 + bob * 0.5, 2.4 + sq * 3.2, 6.2, '#ffe9a3');
  } else if (p.kind === 'petal') {
    shadow(ctx, p.x, p.y + 6, 9, 3.4, 0.16);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + time * 0.7;
      ellipse(ctx, p.x + Math.cos(a) * 6.4, p.y - 7 + bob * 0.6 + Math.sin(a) * 4.4, 5.4, 3.8, '#f2a7c3');
    }
    ellipse(ctx, p.x, p.y - 7 + bob * 0.6, 3.6, 3.6, '#fff3c4');
  } else if (p.kind === 'apple') {
    shadow(ctx, p.x, p.y + 6, 8, 3, 0.18);
    ellipse(ctx, p.x, p.y - 5 + bob * 0.4, 8, 7.4, '#d64541');
    ellipse(ctx, p.x - 2.6, p.y - 8 + bob * 0.4, 2.8, 2.2, 'rgba(255,255,255,0.65)');
    ctx.strokeStyle = '#6b4a2f'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y - 11 + bob * 0.4); ctx.quadraticCurveTo(p.x + 2, p.y - 16 + bob * 0.4, p.x + 5, p.y - 17 + bob * 0.4); ctx.stroke();
    ellipse(ctx, p.x + 7, p.y - 15 + bob * 0.4, 4.6, 2.6, '#5da24e');
  }
}

function drawBrazier(ctx, b, time, night) {
  shadow(ctx, b.x + 4, b.y + 12, 20, 7, 0.24);
  ctx.fillStyle = '#5d554c';
  ctx.beginPath(); ctx.moveTo(b.x - 8, b.y + 12); ctx.lineTo(b.x - 4, b.y - 12); ctx.lineTo(b.x + 4, b.y - 12); ctx.lineTo(b.x + 8, b.y + 12); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#7d7465';
  ctx.beginPath(); ctx.ellipse(b.x, b.y - 14, 21, 8, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#4a4238';
  ctx.beginPath(); ctx.ellipse(b.x, b.y - 15, 16, 5.6, 0, 0, TAU); ctx.fill();
  if (b.lit) {
    for (let i = 0; i < 3; i++) {
      const fl = 1 + Math.sin(time * 11 + i * 2.2 + b.x) * 0.16;
      const cols = ['rgba(255,110,50,0.85)', 'rgba(255,170,70,0.9)', 'rgba(255,226,150,0.95)'];
      ctx.fillStyle = cols[i];
      ctx.beginPath();
      ctx.moveTo(b.x - (13 - i * 3.6), b.y - 15);
      ctx.quadraticCurveTo(b.x, b.y - (52 - i * 9) * fl, b.x + (13 - i * 3.6), b.y - 15);
      ctx.quadraticCurveTo(b.x, b.y - 6, b.x - (13 - i * 3.6), b.y - 15);
      ctx.fill();
    }
  } else {
    text(ctx, '◇', b.x, b.y - 36 + Math.sin(time * 2.4) * 2.4, { size: 16, color: 'rgba(255,246,224,0.9)' });
  }
  void night;
}

// ---------------------------------------------------------------- HUD
function heart(ctx, x, y, s, filled) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = filled ? '#e04a56' : 'rgba(70,80,92,0.55)';
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.bezierCurveTo(-11, -2, -8, -11, -3.4, -11);
  ctx.bezierCurveTo(-0.8, -11, 0, -8.6, 0, -7);
  ctx.bezierCurveTo(0, -8.6, 0.8, -11, 3.4, -11);
  ctx.bezierCurveTo(8, -11, 11, -2, 0, 7);
  ctx.fill();
  if (filled) ellipse(ctx, -3.6, -6.4, 2.6, 1.8, 'rgba(255,255,255,0.65)');
  ctx.restore();
}

function panel(ctx, x, y, w, h, alpha = 0.72) {
  ctx.save();
  ctx.shadowColor = 'rgba(8,16,22,0.45)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 3;
  ctx.fillStyle = `rgba(24,36,44,${alpha})`;
  rr(ctx, x, y, w, h, 14); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(233,213,164,0.5)'; ctx.lineWidth = 1.6;
  rr(ctx, x, y, w, h, 14); ctx.stroke();
  ctx.restore();
}

function drawMinimap(ctx, state, cx, cy, r) {
  if (!mapCanvas) buildMapCanvas();
  ctx.save();
  ctx.shadowColor = 'rgba(8,16,22,0.5)'; ctx.shadowBlur = 14;
  ellipse(ctx, cx, cy, r + 5, r + 5, 'rgba(24,36,44,0.78)');
  ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
  const scale = (r * 2) / 1150; // world units shown across the minimap
  const sx = (state.player.x - 575) / WORLD.w * 760, sy = (state.player.y - 575) / WORLD.h * 560;
  ctx.drawImage(mapCanvas, sx, sy, (1150 / WORLD.w) * 760, (1150 / WORLD.h) * 560, cx - r, cy - r, r * 2, r * 2);
  const toMap = (x, y) => [cx + (x - state.player.x) * scale, cy + (y - state.player.y) * scale];
  // Dashed route to the objective.
  if (state.objective) {
    const [ox, oy] = toMap(state.objective.x, state.objective.y);
    ctx.strokeStyle = 'rgba(255,233,163,0.95)'; ctx.lineWidth = 2.6; ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -state.time * 26;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ox, oy); ctx.stroke();
    ctx.setLineDash([]);
    const pulse = 1 + Math.sin(state.time * 4) * 0.25;
    ellipse(ctx, ox, oy, 7 * pulse, 7 * pulse, 'rgba(255,233,163,0.4)');
    text(ctx, '✦', ox, oy, { size: 17, color: '#fff3c4', shadowBlur: 2 });
  }
  for (const l of LANDMARKS) {
    const [lx, ly] = toMap(l.x, l.y);
    if (Math.hypot(lx - cx, ly - cy) < r - 8) {
      ellipse(ctx, lx, ly, 5, 5, 'rgba(24,36,44,0.75)');
      text(ctx, l.icon, lx, ly + 0.5, { size: 10, color: '#fff6e0', shadowBlur: 0 });
    }
  }
  const [hx, hy] = toMap(state.horse.x, state.horse.y);
  if (!state.player.mounted && Math.hypot(hx - cx, hy - cy) < r - 6) text(ctx, '♞', hx, hy, { size: 14, color: '#ffd9a3' });
  ctx.restore();
  ctx.strokeStyle = 'rgba(233,213,164,0.85)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, TAU); ctx.stroke();
  // Player arrow.
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(state.player.angle + Math.PI / 2);
  ctx.fillStyle = '#fff6e0';
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(6.4, 7); ctx.lineTo(0, 3.6); ctx.lineTo(-6.4, 7); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#b5542f'; ctx.lineWidth = 1.8; ctx.stroke();
  ctx.restore();
  text(ctx, 'N', cx, cy - r - 13, { size: 14, color: '#fff6e0', weight: 800 });
}

function drawHUD(ctx, W, H, state) {
  const p = state.player;
  // Hearts, stamina, shards (top-left card).
  panel(ctx, 16, 16, 252, 86);
  for (let i = 0; i < p.maxHp; i++) heart(ctx, 42 + i * 30, 44, 1.25, i < p.hp);
  ctx.fillStyle = 'rgba(255,255,255,0.18)'; rr(ctx, 30, 64, 150, 9, 4.5); ctx.fill();
  const stamGrad = ctx.createLinearGradient(30, 0, 180, 0);
  stamGrad.addColorStop(0, '#7fd08a'); stamGrad.addColorStop(1, '#b8e986');
  ctx.fillStyle = stamGrad; rr(ctx, 30, 64, 150 * clamp(p.stamina, 0, 1), 9, 4.5); ctx.fill();
  text(ctx, '✦', 204, 42, { size: 21, color: '#ffe9a3' });
  text(ctx, `${state.shards} / 7`, 234, 43, { size: 18, color: '#fff6e0', weight: 800 });
  text(ctx, `● ${state.coins}`, 62, 88, { size: 15, color: '#f2c94c', align: 'left', weight: 800 });
  text(ctx, `✿ ${state.petals} / 12`, 132, 88, { size: 15, color: '#f2a7c3', align: 'left', weight: 800 });
  text(ctx, `♨ ${state.braziersLit} / 5`, 212, 88, { size: 15, color: '#ffb37a', align: 'left', weight: 800 });
  // Quest card.
  panel(ctx, 16, 114, 300, 76, 0.66);
  text(ctx, state.questTitle, 32, 136, { size: 16.5, color: '#ffe9a3', align: 'left', weight: 800 });
  wrapText(ctx, state.questText, 32, 158, 270, 19, { size: 14.5, color: '#f4ecd9', align: 'left' });
  // Compass (top-centre) with the objective bearing.
  const cw = 340, cx0 = W / 2 - cw / 2;
  panel(ctx, cx0, 16, cw, 40, 0.6);
  const heading = ((p.angle * 180 / Math.PI) + 90 + 360) % 360; // 0 = north
  const dirs = [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']];
  for (const [deg, label] of dirs) {
    let rel = ((deg - heading + 540) % 360) - 180;
    if (Math.abs(rel) < 78) {
      text(ctx, label, W / 2 + rel * 2.05, 37, {
        size: label.length === 1 ? 17 : 13,
        color: label === 'N' ? '#ffb37a' : '#f4ecd9', weight: 800,
      });
    }
  }
  if (state.objective) {
    const bearing = ((Math.atan2(state.objective.y - p.y, state.objective.x - p.x) * 180 / Math.PI) + 90 + 360) % 360;
    let rel = clamp(((bearing - heading + 540) % 360) - 180, -80, 80);
    text(ctx, '✦', W / 2 + rel * 2.05, 20, { size: 15, color: '#ffe9a3' });
    const d = Math.round(Math.hypot(state.objective.x - p.x, state.objective.y - p.y) / 10);
    text(ctx, `${state.objective.name} · ${d}m`, W / 2, 74, { size: 14.5, color: '#fff6e0', weight: 700 });
  }
  // Minimap, clock, weather (top-right).
  drawMinimap(ctx, state, W - 104, 104, 82);
  const dayNames = ['Midnight', 'Dawn', 'Morning', 'Midday', 'Afternoon', 'Dusk', 'Night'];
  const phase = state.dayT < 0.2 ? 0 : state.dayT < 0.3 ? 1 : state.dayT < 0.44 ? 2 : state.dayT < 0.58 ? 3 : state.dayT < 0.72 ? 4 : state.dayT < 0.82 ? 5 : 6;
  const weatherIcon = state.weather === 'rain' ? '☂ Rain' : state.weather === 'cloud' ? '☁ Cloudy' : '☀ Clear';
  panel(ctx, W - 196, 202, 180, 40, 0.6);
  text(ctx, `${phase === 0 || phase === 6 ? '☾' : '☀'} ${dayNames[phase]}  ·  ${weatherIcon}`, W - 106, 223, { size: 14.5, color: '#fff6e0', weight: 700 });
  // Current biome / place name, bottom-left.
  if (state.placeName) {
    text(ctx, state.placeName, 26, H - 30, { size: 21, color: '#fff6e0', align: 'left', weight: 800, font: 'Georgia, serif' });
  }
  // Controls hint, bottom-right.
  text(ctx, 'WASD move · Shift sprint · E interact · Click/F swing · M map · H help',
    W - 22, H - 24, { size: 13.5, color: 'rgba(255,246,224,0.92)', align: 'right', weight: 600 });
  // Interact prompt.
  if (state.prompt && !state.dialogue && state.screen === 'play') {
    ctx.font = '700 16px Georgia, serif';
    const w = ctx.measureText(state.prompt).width + 52;
    panel(ctx, W / 2 - w / 2, H - 104, w, 42, 0.8);
    ctx.fillStyle = '#e8c96a'; rr(ctx, W / 2 - w / 2 + 12, H - 96, 26, 26, 6); ctx.fill();
    text(ctx, 'E', W / 2 - w / 2 + 25, H - 82, { size: 16, color: '#3a2c18', weight: 900, shadowBlur: 0 });
    text(ctx, state.prompt, W / 2 + 16, H - 82, { size: 16, color: '#fff6e0', weight: 700 });
  }
  // Toast.
  if (state.toastT > 0 && (state.screen === 'play' || state.screen === 'map')) {
    const a = clamp(state.toastT, 0, 1);
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = '800 21px Georgia, serif';
    const w = ctx.measureText(state.toast).width + 56;
    panel(ctx, W / 2 - w / 2, 104, w, 48, 0.82);
    text(ctx, state.toast, W / 2, 129, { size: 21, color: '#ffe9a3', weight: 800 });
    ctx.restore();
  }
  // Dialogue box.
  if (state.dialogue) {
    const d = state.dialogue;
    panel(ctx, W / 2 - 380, H - 168, 760, 132, 0.88);
    ellipse(ctx, W / 2 - 316, H - 102, 34, 34, 'rgba(233,213,164,0.22)');
    drawPerson(ctx, W / 2 - 316, H - 66, {
      cloak: d.npc.cloak, hair: d.npc.hair, face: 1, moving: false, time: state.time, scale: 0.92,
    });
    text(ctx, d.npc.name, W / 2 - 258, H - 138, { size: 19, color: '#ffe9a3', align: 'left', weight: 800 });
    wrapText(ctx, (d.lines || d.npc.lines)[d.idx], W / 2 - 258, H - 108, 590, 25, { size: 17.5, color: '#fbf4e2', align: 'left' });
    text(ctx, d.idx + 1 < (d.lines || d.npc.lines).length ? 'E / Click ▸' : 'E / Click — close', W / 2 + 348, H - 52,
      { size: 13.5, color: 'rgba(255,246,224,0.85)', align: 'right', weight: 700 });
  }
}

function wrapText(ctx, str, x, y, maxW, lineH, opts = {}) {
  const words = str.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    ctx.font = `${opts.weight || 600} ${opts.size || 15}px Georgia, serif`;
    if (ctx.measureText(test).width > maxW && line) {
      text(ctx, line, x, yy, opts); line = word; yy += lineH;
    } else line = test;
  }
  if (line) text(ctx, line, x, yy, opts);
  return yy;
}

// ---------------------------------------------------------------- screens
export function layoutButtons(W, H, state) {
  const buttons = [];
  if (state.screen === 'title') {
    buttons.push({ id: 'play', label: state.hasSave ? '▶  Continue the pilgrimage' : '▶  Begin the pilgrimage', x: W / 2 - 190, y: H * 0.62, w: 380, h: 58 });
    if (state.hasSave) buttons.push({ id: 'new', label: state.confirmNew ? 'Erase save? Sure?' : 'Start anew', x: W / 2 - 190, y: H * 0.62 + 70, w: 182, h: 46 });
    buttons.push({ id: 'help', label: 'How to play', x: state.hasSave ? W / 2 + 8 : W / 2 - 91, y: H * 0.62 + 70, w: 182, h: 46 });
  } else if (state.screen === 'win') {
    buttons.push({ id: 'roam', label: 'Keep wandering the vale', x: W / 2 - 190, y: H * 0.68, w: 380, h: 54 });
    buttons.push({ id: 'new', label: state.confirmNew ? 'Erase save? Click again' : 'New pilgrimage', x: W / 2 - 130, y: H * 0.68 + 66, w: 260, h: 46 });
  } else if (state.screen === 'pause' || state.screen === 'help' || state.screen === 'map') {
    buttons.push({ id: 'close', label: state.screen === 'map' ? 'Close map  (M)' : 'Back to the vale', x: W / 2 - 130, y: H - 78, w: 260, h: 48 });
  }
  return buttons;
}

function drawButtons(ctx, W, H, state) {
  for (const b of layoutButtons(W, H, state)) {
    const hover = state.mouse.x >= b.x && state.mouse.x <= b.x + b.w && state.mouse.y >= b.y && state.mouse.y <= b.y + b.h;
    ctx.save();
    ctx.shadowColor = 'rgba(8,16,22,0.5)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 4;
    const grad = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
    if (b.id === 'play' || b.id === 'roam') {
      grad.addColorStop(0, hover ? '#e8a34c' : '#d98e35'); grad.addColorStop(1, hover ? '#c97a28' : '#b56a22');
    } else {
      grad.addColorStop(0, hover ? 'rgba(52,76,92,0.95)' : 'rgba(36,54,68,0.92)');
      grad.addColorStop(1, hover ? 'rgba(38,58,72,0.95)' : 'rgba(26,40,52,0.92)');
    }
    ctx.fillStyle = grad; rr(ctx, b.x, b.y, b.w, b.h, 14); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,233,163,0.75)'; ctx.lineWidth = 1.8; rr(ctx, b.x, b.y, b.w, b.h, 14); ctx.stroke();
    text(ctx, b.label, b.x + b.w / 2, b.y + b.h / 2 + 1, { size: b.h > 50 ? 20 : 16.5, color: '#fff8e8', weight: 800 });
    ctx.restore();
  }
}

function drawTitle(ctx, W, H, state) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(18,30,48,0.42)');
  grad.addColorStop(0.42, 'rgba(18,30,48,0.05)');
  grad.addColorStop(1, 'rgba(14,24,36,0.62)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  text(ctx, '✦  A U R E L I A   V A L E  ✦', W / 2, H * 0.16, { size: 21, color: '#ffe9a3', weight: 800 });
  ctx.save();
  ctx.font = '900 92px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(10,20,30,0.75)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 5;
  const tg = ctx.createLinearGradient(0, H * 0.2, 0, H * 0.36);
  tg.addColorStop(0, '#fff8e2'); tg.addColorStop(0.55, '#f6d98c'); tg.addColorStop(1, '#d9a44c');
  ctx.fillStyle = tg;
  ctx.fillText('The Seven Starshards', W / 2, H * 0.285);
  ctx.restore();
  text(ctx, 'A boy has forgotten his mother’s name.', W / 2, H * 0.4, { size: 22, color: '#ffe9a3', weight: 800, font: 'Georgia, serif' });
  text(ctx, 'Cross the vale on foot or horseback, gather the seven fallen shards,', W / 2, H * 0.4 + 32, { size: 20, color: '#fff6e0', weight: 600 });
  text(ctx, 'and wake the Sunspire so dawn remembers her.', W / 2, H * 0.4 + 60, { size: 20, color: '#fff6e0', weight: 600 });
  drawButtons(ctx, W, H, state);
  const chips = ['✦  9 landmarks · 7 Starshards', '♞  Horseback, swimming & sword', '☀☾  Day, night & weather', '✿  6 villagers · 12 petals · 5 braziers'];
  ctx.font = '700 15px Georgia, serif';
  const widths = chips.map((c) => ctx.measureText(c).width + 34);
  let cx = W / 2 - widths.reduce((a, b) => a + b + 12, -12) / 2;
  chips.forEach((chip, i) => {
    panel(ctx, cx, H - 92, widths[i], 40, 0.62);
    text(ctx, chip, cx + widths[i] / 2, H - 71, { size: 15, color: '#fff6e0', weight: 700 });
    cx += widths[i] + 12;
  });
  text(ctx, 'WASD / arrows to move · mouse to aim & swing · E to talk, mount and gather · M for the map',
    W / 2, H - 28, { size: 14.5, color: 'rgba(255,246,224,0.94)', weight: 600 });
}

function drawMapScreen(ctx, W, H, state) {
  ctx.fillStyle = 'rgba(14,24,36,0.72)'; ctx.fillRect(0, 0, W, H);
  if (!mapCanvas) buildMapCanvas();
  const mh = Math.min(H - 262, 600), mw = mh * (760 / 560);
  const mx = W / 2 - mw / 2, my = Math.max(64, H / 2 - mh / 2 - 8);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#e9d9b4'; rr(ctx, mx - 18, my - 18, mw + 36, mh + 36, 18); ctx.fill();
  ctx.restore();
  ctx.save();
  rr(ctx, mx, my, mw, mh, 10); ctx.clip();
  ctx.drawImage(mapCanvas, mx, my, mw, mh);
  const toMap = (x, y) => [mx + (x / WORLD.w) * mw, my + (y / WORLD.h) * mh];
  if (state.objective) {
    const [px, py] = toMap(state.player.x, state.player.y);
    const [ox, oy] = toMap(state.objective.x, state.objective.y);
    ctx.strokeStyle = 'rgba(255,248,220,0.95)'; ctx.lineWidth = 3.4; ctx.setLineDash([9, 8]);
    ctx.lineDashOffset = -state.time * 30;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ox, oy); ctx.stroke(); ctx.setLineDash([]);
    const pulse = 1 + Math.sin(state.time * 4) * 0.22;
    ctx.strokeStyle = '#ffe9a3'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(ox, oy, 17 * pulse, 0, TAU); ctx.stroke();
    text(ctx, '★', ox, oy - 26, { size: 22, color: '#ffe9a3', weight: 900, shadowBlur: 0 });
  }
  for (const l of LANDMARKS) {
    const [lx, ly] = toMap(l.x, l.y);
    const got = l.shard && state.shardIds.has(l.id);
    ellipse(ctx, lx, ly, 13, 13, got ? 'rgba(120,170,90,0.92)' : 'rgba(24,36,44,0.85)');
    ctx.strokeStyle = '#e9d5a4'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(lx, ly, 13, 0, TAU); ctx.stroke();
    text(ctx, got ? '✓' : l.icon, lx, ly + 0.5, { size: 14, color: '#fff6e0', shadowBlur: 0 });
    text(ctx, l.name, lx, ly + 25, { size: 14.5, color: '#2e3a30', weight: 800, shadowBlur: 0 });
    if (l.shard && !got) text(ctx, '✦ shard', lx, ly + 42, { size: 12, color: '#8a6a1f', weight: 800, shadowBlur: 0 });
  }
  const [hx, hy] = toMap(state.horse.x, state.horse.y);
  text(ctx, '♞', hx, hy, { size: 19, color: '#6b4423', shadowBlur: 0 });
  const [px, py] = toMap(state.player.x, state.player.y);
  ctx.save(); ctx.translate(px, py); ctx.rotate(state.player.angle + Math.PI / 2);
  ctx.fillStyle = '#fff6e0';
  ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(8.4, 9); ctx.lineTo(0, 4.6); ctx.lineTo(-8.4, 9); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#b5542f'; ctx.lineWidth = 2.2; ctx.stroke();
  ctx.restore();
  ctx.restore();
  ctx.strokeStyle = 'rgba(122,90,52,0.8)'; ctx.lineWidth = 2.4; rr(ctx, mx, my, mw, mh, 10); ctx.stroke();
  text(ctx, '✦  Aurelia Vale — the pilgrim road  ✦', W / 2, my - 40, { size: 27, color: '#ffe9a3', weight: 900 });
  text(ctx, `Starshards ${state.shards}/7   ·   Moonpetals ${state.petals}/12   ·   Braziers lit ${state.braziersLit}/5   ·   Coins ${state.coins}`,
    W / 2, my + mh + 44, { size: 16.5, color: '#fff6e0', weight: 700 });
  drawButtons(ctx, W, H, state);
}

function drawHelp(ctx, W, H, state) {
  ctx.fillStyle = 'rgba(14,24,36,0.68)'; ctx.fillRect(0, 0, W, H);
  const pw = 720, ph = 520, px = W / 2 - pw / 2, py = H / 2 - ph / 2 - 16;
  panel(ctx, px, py, pw, ph, 0.94);
  text(ctx, 'How to play', W / 2, py + 46, { size: 34, color: '#ffe9a3', weight: 900 });
  const rows = [
    ['Move', 'WASD or arrow keys — the vale is one connected world'],
    ['Sprint / swim', 'Hold Shift (stamina) · water slows you, horses refuse it'],
    ['Interact', 'E — talk, gather shards, light braziers, mount Ember'],
    ['Swing', 'Mouse click or F — two hits scatter a shadow wisp'],
    ['Map', 'M or Tab — landmarks, the pilgrim road, your route'],
    ['Zoom', 'Mouse wheel · P pauses · N mutes the music'],
    ['The task', 'Seven Starshards fell at seven landmarks. Elder Mira in'],
    ['', 'Port Lumen knows the story. Return them to the Sunspire.'],
    ['Side paths', '12 moonpetals for Bram’s daughter · 5 road braziers ·'],
    ['', 'coins, apples, deer, fireflies — and whatever you find.'],
  ];
  rows.forEach(([k, v], i) => {
    text(ctx, k, px + 196, py + 104 + i * 38, { size: 16.5, color: '#ffe9a3', align: 'right', weight: 800 });
    text(ctx, v, px + 220, py + 104 + i * 38, { size: 16.5, color: '#fbf4e2', align: 'left', weight: 600 });
  });
  drawButtons(ctx, W, H, state);
}

function drawWin(ctx, W, H, state) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(60,40,10,0.34)'); grad.addColorStop(1, 'rgba(14,24,36,0.66)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  text(ctx, '✦  THE SUNSPIRE WAKES  ✦', W / 2, H * 0.2, { size: 22, color: '#ffe9a3', weight: 800 });
  ctx.save();
  ctx.font = '900 76px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(10,20,30,0.8)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 5;
  const tg = ctx.createLinearGradient(0, H * 0.24, 0, H * 0.4);
  tg.addColorStop(0, '#fff8e2'); tg.addColorStop(1, '#e8b45c');
  ctx.fillStyle = tg; ctx.fillText('Dawn returns to Aurelia', W / 2, H * 0.315);
  ctx.restore();
  const mins = Math.floor(state.stats.time / 60), secs = Math.floor(state.stats.time % 60);
  panel(ctx, W / 2 - 300, H * 0.42, 600, 150, 0.78);
  const lines = [
    `Pilgrimage time   ${mins}:${String(secs).padStart(2, '0')}`,
    `Starshards 7/7   ·   Moonpetals ${state.petals}/12   ·   Braziers ${state.braziersLit}/5`,
    `Coins gathered ${state.coins}   ·   Wisps scattered ${state.stats.wisps}   ·   Distance ${Math.round(state.stats.distance / 10)}m`,
  ];
  lines.forEach((line, i) => text(ctx, line, W / 2, H * 0.42 + 38 + i * 38, { size: 18.5, color: '#fff6e0', weight: 700 }));
  drawButtons(ctx, W, H, state);
}

// ---------------------------------------------------------------- frame
export function draw(ctx, W, H, state) {
  const cam = state.cam, time = state.time;
  const night = darkness(state.dayT);
  ctx.fillStyle = '#2f6d96'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);
  drawTerrain(ctx, cam, W, H, time);
  const bridgeView = { x0: cam.x - W / 2 / cam.zoom - 120, x1: cam.x + W / 2 / cam.zoom + 120, y0: cam.y - H / 2 / cam.zoom - 120, y1: cam.y + H / 2 / cam.zoom + 120 };
  drawBridges(ctx, bridgeView);
  for (const pk of state.world.pickups) {
    if (!pk.taken && pk.kind === 'shard' && pk.x > bridgeView.x0 && pk.x < bridgeView.x1 && pk.y > bridgeView.y0 && pk.y < bridgeView.y1) {
      drawMotes(ctx, pk.x, pk.y - 14, time);
    }
  }

  // Objective beacon: a column of light you can navigate by.
  if (state.objective && state.screen !== 'title') {
    const o = state.objective;
    const grad = ctx.createLinearGradient(0, o.y - 330, 0, o.y + 30);
    grad.addColorStop(0, 'rgba(255,233,163,0)');
    grad.addColorStop(1, `rgba(255,233,163,${0.34 + night * 0.3})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(o.x - 15, o.y + 26); ctx.lineTo(o.x - 34, o.y - 330);
    ctx.lineTo(o.x + 34, o.y - 330); ctx.lineTo(o.x + 15, o.y + 26); ctx.closePath(); ctx.fill();
    text(ctx, '✦', o.x, o.y - 96 + Math.sin(time * 2.6) * 7, { size: 30, color: '#fff3c4' });
  }

  // Everything standing in the world, painter-sorted by feet position.
  const view = { x0: cam.x - W / 2 / cam.zoom - 240, x1: cam.x + W / 2 / cam.zoom + 240, y0: cam.y - H / 2 / cam.zoom - 320, y1: cam.y + H / 2 / cam.zoom + 200 };
  const items = [];
  for (const p of state.world.pickups) if (!p.taken && p.x > view.x0 && p.x < view.x1 && p.y > view.y0 && p.y < view.y1) items.push({ y: p.y, fn: () => drawPickup(ctx, p, time) });
  for (const b of state.world.braziers) if (b.x > view.x0 && b.x < view.x1 && b.y > view.y0 && b.y < view.y1) items.push({ y: b.y, fn: () => drawBrazier(ctx, b, time, night) });
  for (const p of state.world.props) {
    if (p.x < view.x0 || p.x > view.x1 || p.y < view.y0 - 160 || p.y > view.y1) continue;
    items.push({ y: p.y, fn: () => drawProp(ctx, p, time, night, state) });
  }
  for (const a of state.animals) items.push({ y: a.y, fn: () => drawAnimal(ctx, a, time) });
  for (const n of state.npcs) {
    const near = Math.hypot(n.x - state.player.x, n.y - state.player.y) < 300;
    items.push({ y: n.y, fn: () => drawPerson(ctx, n.x, n.y, {
      cloak: n.cloak, hair: n.hair, face: n.face, moving: n.moving, time: time + n.seed * 3,
      name: near && state.screen !== 'title' ? n.name : null, lantern: night > 0.3,
    }) });
  }
  for (const w of state.wisps) items.push({ y: w.y, fn: () => drawWisp(ctx, w, time) });
  const p = state.player;
  if (!p.mounted) {
    items.push({ y: state.horse.y, fn: () => drawHorse(ctx, state.horse, time, null) });
    items.push({ y: p.y, fn: () => drawPerson(ctx, p.x, p.y, {
      cloak: '#2d7d8c', hair: '#3a2a1c', face: p.face, moving: p.moving, time,
      sword: p.swingT > 0 ? 1 - p.swingT / 0.28 : 0, swim: p.swim, lantern: night > 0.34 && !p.swim,
    }) });
  } else {
    items.push({ y: p.y, fn: () => drawHorse(ctx, state.horse, time, {
      cloak: '#2d7d8c', hair: '#3a2a1c', face: p.face, moving: false, time,
      sword: p.swingT > 0 ? 1 - p.swingT / 0.28 : 0, scale: 0.96,
    }) });
  }
  items.sort((a, b) => a.y - b.y);
  for (const item of items) item.fn();

  // Particles and floating text.
  for (const pt of state.particles) {
    const a = clamp(pt.life / pt.maxLife, 0, 1);
    ellipse(ctx, pt.x, pt.y, pt.r * (pt.grow ? 2 - a : 1), pt.r * (pt.grow ? 2 - a : 1) * 0.8,
      pt.color.replace('A', String(a * (pt.alpha ?? 0.9))));
  }
  for (const f of state.floaters) {
    text(ctx, f.str, f.x, f.y, { size: f.size || 17, color: f.color, weight: 800, alpha: clamp(f.life, 0, 1) });
  }
  // Floating E badge bobbing over the current interactable.
  if (state.prompt && state.promptPos && !state.dialogue && state.screen === 'play') {
    const bob = Math.sin(time * 3.4) * 5;
    const ex = state.promptPos.x, ey = state.promptPos.y - 92 + bob;
    ctx.save();
    ctx.shadowColor = 'rgba(8,16,22,0.5)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#e8c96a'; rr(ctx, ex - 15, ey - 15, 30, 30, 8); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,248,232,0.9)'; ctx.lineWidth = 1.6; rr(ctx, ex - 15, ey - 15, 30, 30, 8); ctx.stroke();
    text(ctx, 'E', ex, ey + 1, { size: 17, color: '#3a2c18', weight: 900, shadowBlur: 0 });
    ctx.restore();
  }
  // Birds: bodies high above, shadows on the ground.
  for (const bird of state.birds) {
    ellipse(ctx, bird.x + 46, bird.y + 88, 13, 4.6, 'rgba(24,38,28,0.2)');
    const flap = Math.sin(time * 9 + bird.seed * 9) * 7;
    ctx.strokeStyle = 'rgba(38,48,60,0.92)'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bird.x - 15, bird.y - flap);
    ctx.quadraticCurveTo(bird.x - 5, bird.y + 3, bird.x, bird.y);
    ctx.quadraticCurveTo(bird.x + 5, bird.y + 3, bird.x + 15, bird.y - flap);
    ctx.stroke();
    ellipse(ctx, bird.x, bird.y, 5.4, 3.6, '#3c4a5c');
  }
  ctx.restore();

  // ---- light and weather, in screen space
  const dusk = duskAmount(state.dayT);
  if (dusk > 0.03) {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, `rgba(255,140,60,${dusk * 0.15})`);
    grad.addColorStop(1, `rgba(120,70,140,${dusk * 0.12})`);
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  }
  if (night > 0.02) {
    ctx.fillStyle = `rgba(20,30,80,${Math.min(0.25, night * 0.48)})`;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = `rgba(16,24,52,${night * 0.72})`;
    ctx.fillRect(0, 0, W, H);
    // Warm pools of light around lamps, braziers, windows and the player.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const light = (x, y, r, a) => {
      const sx = (x - cam.x) * cam.zoom + W / 2, sy = (y - cam.y) * cam.zoom + H / 2;
      if (sx < -r || sx > W + r || sy < -r || sy > H + r) return;
      const g = ctx.createRadialGradient(sx, sy, 4, sx, sy, r * cam.zoom);
      g.addColorStop(0, `rgba(255,196,110,${a})`); g.addColorStop(1, 'rgba(255,196,110,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(sx, sy, r * cam.zoom, 0, TAU); ctx.fill();
    };
    for (const prop of state.world.props) {
      if (prop.kind === 'lamp') light(prop.x, prop.y - 50, 120, 0.34 * night + 0.1);
      else if (prop.kind === 'house') light(prop.x, prop.y, 150, 0.2 * night);
    }
    for (const b of state.world.braziers) if (b.lit) light(b.x, b.y - 26, 165, 0.42 * night + 0.12);
    for (const pk of state.world.pickups) if (!pk.taken && pk.kind === 'shard') light(pk.x, pk.y - 16, 130, 0.36);
    light(p.x, p.y - 20, 150, 0.3 * night + 0.06);
    ctx.restore();
    // Fireflies.
    if (night > 0.3) {
      for (let i = 0; i < 42; i++) {
        const fx = ((hash2(i, 3, 101) * W + Math.sin(time * 0.4 + i * 2.3) * 60 + W) % W);
        const fy = ((hash2(i, 5, 103) * H + Math.cos(time * 0.33 + i * 1.7) * 44 + H) % H);
        const tw = 0.35 + Math.abs(Math.sin(time * 1.7 + i * 2.9)) * 0.65;
        ellipse(ctx, fx, fy, 2.4, 2.4, `rgba(255,240,170,${tw * night})`);
      }
    }
  }
  if (state.weather === 'rain') {
    ctx.strokeStyle = 'rgba(190,220,245,0.5)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 150; i++) {
      const rx = ((hash2(i, 7, 107) * (W + 200) + time * 260) % (W + 200)) - 100;
      const ry = ((hash2(i, 11, 109) * (H + 120) + time * 780) % (H + 120)) - 60;
      ctx.moveTo(rx, ry); ctx.lineTo(rx - 5, ry + 17);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(70,100,130,0.13)'; ctx.fillRect(0, 0, W, H);
  } else if (state.weather === 'cloud') {
    ctx.fillStyle = 'rgba(90,110,130,0.1)'; ctx.fillRect(0, 0, W, H);
  }
  // Vignette.
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.74);
  vg.addColorStop(0, 'rgba(10,18,26,0)'); vg.addColorStop(1, 'rgba(10,18,26,0.34)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,233,171,${Math.min(0.24, state.flash * 0.38)})`;
    ctx.fillRect(0, 0, W, H);
  }
  // Hurt flash.
  if (p.invulnT > 0.55) {
    ctx.fillStyle = `rgba(200,50,50,${(p.invulnT - 0.55) * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }

  if (state.screen === 'title') drawTitle(ctx, W, H, state);
  else if (state.screen === 'map') { drawHUD(ctx, W, H, state); drawMapScreen(ctx, W, H, state); }
  else if (state.screen === 'help') { drawHUD(ctx, W, H, state); drawHelp(ctx, W, H, state); }
  else if (state.screen === 'win') { drawHUD(ctx, W, H, state); drawWin(ctx, W, H, state); }
  else if (state.screen === 'pause') {
    drawHUD(ctx, W, H, state);
    ctx.fillStyle = 'rgba(14,24,36,0.55)'; ctx.fillRect(0, 0, W, H);
    text(ctx, 'Paused', W / 2, H / 2 - 30, { size: 52, color: '#ffe9a3', weight: 900 });
    text(ctx, 'The vale waits for you.', W / 2, H / 2 + 16, { size: 19, color: '#fff6e0' });
    drawButtons(ctx, W, H, state);
  } else drawHUD(ctx, W, H, state);
}
