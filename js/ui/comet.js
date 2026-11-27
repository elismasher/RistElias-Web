import { COMET, COLORS } from '../config.js';
import { TAU } from '../math.js';

// Clears only the area painted in the previous frame, and skips painting
// entirely while the pointer rests and the drawing would not change.
function clear(ctx, comet) {
  const box = comet.box;
  if (box) ctx.clearRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
  comet.box = null;
}
export function renderComet(dt, state) {
  const ctx = state.canvas.effectsContext;
  const mouse = state.mouse, comet = state.comet;
  const active = !state.reducedMotion && state.finePointer && mouse.inside;
  if (!active) { if (comet.box) clear(ctx, comet); comet.trail.length = 0; comet.resting = null; return; }
  comet.trail.push({ x: mouse.x, y: mouse.y, time: state.time });
  while (comet.trail.length && state.time - comet.trail[0].time > COMET.duration) comet.trail.shift();
  const head = mouse.interactive || state.hoverAsteroid ? COMET.interactiveHead : COMET.head;
  comet.head += (head - comet.head) * Math.min(1, dt * COMET.smoothing);
  const still = comet.trail.every(point => point.x === mouse.x && point.y === mouse.y);
  const key = still ? `${mouse.x},${mouse.y},${comet.head.toFixed(3)}` : null;
  if (key && key === comet.resting && comet.box) return;
  comet.resting = key;
  clear(ctx, comet);
  let minX = mouse.x, minY = mouse.y, maxX = mouse.x, maxY = mouse.y;
  ctx.lineCap = 'round';
  for (let i = 1; i < comet.trail.length; i++) {
    const a = comet.trail[i - 1], b = comet.trail[i];
    if (a.x === b.x && a.y === b.y) continue; // Canvas prunes zero-length segments anyway.
    const k = 1 - (state.time - b.time) / COMET.duration;
    ctx.strokeStyle = `rgba(${COLORS.cometTrail},${k * k * COMET.trailAlpha})`;
    ctx.lineWidth = Math.max(COMET.minWidth, comet.head * COMET.width * k);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    minX = Math.min(minX, a.x); minY = Math.min(minY, a.y); maxX = Math.max(maxX, a.x); maxY = Math.max(maxY, a.y);
  }
  const radius = comet.head * COMET.glowRadius;
  const gradient = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, radius);
  gradient.addColorStop(0, `rgba(${COLORS.cometGlow},${COMET.glowAlpha})`);
  gradient.addColorStop(1, `rgba(${COLORS.cometTrail},0)`);
  ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, radius, 0, TAU); ctx.fill();
  ctx.fillStyle = COLORS.cometCore; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, comet.head * COMET.coreRadius, 0, TAU); ctx.fill();
  const pad = Math.max(radius, COMET.interactiveHead * COMET.width) + 2;
  comet.box = [Math.floor(minX - pad), Math.floor(minY - pad), Math.ceil(maxX + pad), Math.ceil(maxY + pad)];
}
