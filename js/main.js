import { BODIES, CAMERA, COMET, SCROLL, RENDER } from './config.js';
import { createTimeline, valuesAt } from './timeline.js';
import { applyLanguage, onLanguageChange } from './i18n.js';
import { readScroll, updateScroll, navigate, navigationTarget } from './scroll.js';
import { createWorld, updateWorld } from './world.js';
import { updateCamera } from './camera.js';
import { createStars } from './render/stars.js';
import { createBeltImage } from './render/belt.js';
import { createBackground } from './render/background.js';
import { createBodies, renderBodies } from './render/bodies.js';
import { createPanels, measurePanels, renderPanels, loadScreenshots } from './ui/panels.js';
import { createHotspots, fillCard, closeCard, showCard, updateHotspots } from './ui/hotspots.js';
import { createHud, updateHud } from './ui/hud.js';
import { fillPlanetLabel, updateLabels } from './ui/labels.js';
import { renderComet } from './ui/comet.js';
import { initScreenshotViewer } from './ui/screenshots.js';
import { startPlanetImageUpgrades, refreshPlanetImages } from './ui/planet-images.js';
import { createTouchScroll } from './touch.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(pointer: fine)');
const background = document.getElementById('bg');
const effects = document.getElementById('fx');
const state = {
  reducedMotion: reducedMotion.matches, finePointer: finePointer.matches,
  timeline: createTimeline(), world: createWorld(BODIES), viewport: {},
  scroll: { target: 0, progress: 0, max: 1, navigation: null },
  mouse: { x: -999, y: -999, inside: false, interactive: false, mx: 0, my: 0, targetX: 0, targetY: 0 },
  comet: { trail: [], head: COMET.head },
  canvas: { background, effects, effectsContext: effects.getContext('2d') },
  beltImage: createBeltImage(), card: document.getElementById('card'), openHotspot: null,
  hoverPlanet: null, hoverAsteroid: null, time: performance.now(), sceneTime: performance.now(),
};
const backdrop = createBackground(background, state);
createBodies(state, createHotspots);
createPanels(state);
createHud(state);
document.documentElement.style.setProperty('--track-height', `${state.timeline.trackHeight}vh`);
document.documentElement.style.setProperty('--body-canvas-size', `${RENDER.bodyCanvasSize}px`);

function applyMotionMode() {
  state.reducedMotion = reducedMotion.matches;
  document.body.classList.toggle('rm', state.reducedMotion);
  document.body.classList.toggle('motion', !state.reducedMotion);
  closeCard(state);
  if (state.reducedMotion) {
    for (const overlay of state.overlays) {
      overlay.el.removeAttribute('style');
      overlay.el.classList.remove('off');
      overlay.written = {}; overlay.scrolled = undefined;
      overlay.content?.style.removeProperty('transform');
      if (overlay.body) overlay.el.style.setProperty('--accent', overlay.body.accent);
      overlay.el.inert = false;
    }
    state.mouse.mx = state.mouse.my = state.mouse.targetX = state.mouse.targetY = 0;
    state.scroll.navigation = null;
  }
  refreshPlanetImages();
}
// On mobile the stage is 100lvh tall (see #stage in site.css): it keeps the
// size it has with the browser toolbar collapsed, so the toolbar sliding in
// and out never stretches the canvas or moves the scene.
const largeViewport = document.createElement('div');
largeViewport.setAttribute('aria-hidden', 'true');
largeViewport.style.cssText = 'position:fixed;left:0;top:0;width:0;height:100lvh;visibility:hidden;pointer-events:none';
document.body.append(largeViewport);
const hasLargeViewport = CSS.supports('height', '100lvh');
// The scroll range is measured against the larger of the two heights, so it
// stays constant while the toolbar moves (with lvh support).
function updateScrollRange() {
  const height = Math.max(innerHeight, state.viewport.height);
  state.scroll.max = Math.max(1, document.documentElement.scrollHeight - height);
}
// The comet cursor needs a fine pointer; touch devices keep an empty canvas.
function sizeEffects() {
  const { width, height, dpr } = state.viewport, on = state.finePointer;
  effects.width = on ? Math.round(width * dpr) : 0; effects.height = on ? Math.round(height * dpr) : 0;
  state.canvas.effectsContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  state.comet.box = null; state.comet.resting = null;
}
function resize() {
  // Mobile browsers resize the viewport while the address bar slides; a full
  // canvas rebuild then makes scrolling stutter, so only the range is updated.
  const old = state.viewport;
  if (old?.mobile && innerWidth === old.width && Math.abs(innerHeight - old.height) < 160 && !state.reducedMotion) {
    updateScrollRange();
    readScroll(state);
    return;
  }
  const mobile = innerWidth < CAMERA.mobileBreakpoint;
  const dpr = Math.min(mobile ? CAMERA.mobileDprCap : CAMERA.dprCap, devicePixelRatio || 1);
  const height = mobile && hasLargeViewport ? largeViewport.offsetHeight || innerHeight : innerHeight;
  state.viewport = { width: innerWidth, height, mobile, dpr };
  state.backgroundHeld = false;
  for (const overlay of state.overlays) {
    overlay.range = null;
    if (mobile && !old.mobile && overlay.content) overlay.el.scrollTop = 0;
  }
  sizeEffects();
  updateScrollRange();
  createStars(state);
  backdrop.resize();
  readScroll(state);
  if (state.reducedMotion) frame(performance.now(), 0);
}
function go(id) { closeCard(state); touchScroll.stop(); navigate(id, state); }

// One delegated click handler also covers future generated stations.
document.addEventListener('click', event => {
  const hotspot = event.target.closest('.hs');
  if (hotspot) {
    if (state.openHotspot === hotspot) closeCard(state); else showCard(hotspot, state);
    return;
  }
  const language = event.target.closest('[data-lang]');
  if (language) { applyLanguage(language.dataset.lang); return; }
  const destination = event.target.closest('[data-go]');
  if (destination) { event.preventDefault(); go(destination.dataset.go); return; }
  if (event.target === background && state.hoverAsteroid) {
    go(state.world.planets.find(body => body.type === 'asteroid')?.id); return;
  }
  if (state.openHotspot && !event.target.closest('#card')) closeCard(state);
});
for (const body of state.world.planets) {
  const enter = () => { body.hovered = true; state.hoverPlanet = body; fillPlanetLabel(state); };
  const leave = () => { body.hovered = false; if (state.hoverPlanet === body) state.hoverPlanet = null; };
  body.hit.addEventListener('pointerenter', enter); body.hit.addEventListener('pointerleave', leave);
  body.hit.addEventListener('focus', enter); body.hit.addEventListener('blur', leave);
}
// The last user input; the scene renders at full rate while the user interacts.
let lastInput = 0;
const interacted = () => { lastInput = performance.now(); };
addEventListener('pointermove', event => {
  interacted();
  if (event.pointerType !== 'mouse') return;
  const mouse = state.mouse;
  mouse.x = event.clientX; mouse.y = event.clientY; mouse.inside = true;
  mouse.targetX = state.reducedMotion ? 0 : event.clientX / innerWidth * 2 - 1;
  mouse.targetY = state.reducedMotion ? 0 : event.clientY / innerHeight * 2 - 1;
  mouse.interactive = !!event.target.closest('a,button');
}, { passive: true });
document.addEventListener('pointerleave', () => { state.mouse.inside = false; });
const touchScroll = createTouchScroll(state, position => { interacted(); readScroll(state, position); });
addEventListener('scroll', () => { interacted(); if (!touchScroll.owns()) readScroll(state); }, { passive: true });
addEventListener('keydown', event => {
  interacted();
  if (event.key !== 'Escape') return;
  if (document.querySelector('dialog[open]')) return;
  if (state.openHotspot) { const button = state.openHotspot; closeCard(state); button.focus(); }
  else if (state.station !== 'start' && state.station !== 'galaxie') go('galaxie');
});
addEventListener('pointerdown', interacted, { passive: true });
addEventListener('hashchange', () => go(location.hash.slice(1) || 'start'));
addEventListener('resize', () => { interacted(); resize(); });
onLanguageChange(() => { interacted(); fillCard(state); fillPlanetLabel(state); });
finePointer.addEventListener('change', () => { state.finePointer = finePointer.matches; sizeEffects(); });

function frame(time, dt) {
  state.time = time;
  touchScroll.update(time);
  if (!state.reducedMotion) updateScroll(dt, state);
  // Reduced motion shows an unchanging galaxy behind the normal document flow.
  state.values = valuesAt(state.timeline, state.reducedMotion ? state.timeline.gaps[0].anchor : state.scroll.progress);
  // Keep the mobile scene still during fully visible reading holds. Camera
  // transitions keep animating, and the copy continues to follow the document.
  // Planet holds use focus: pixel-rounded deep links can leave panel opacity
  // slightly below 1 even though the planet has already fully arrived.
  state.mobileReading = !state.reducedMotion && state.viewport.mobile && !state.finePointer
    && ((state.values.prolog === 1 && state.values.prologCamera === 1)
      || state.values.stations.some(station => station.focus === 1));
  if (!state.mobileReading) state.sceneTime += dt * 1000;
  measurePanels(state);
  updateWorld(dt, state);
  updateCamera(state);
  if (!state.mobileReading || !state.backgroundHeld) backdrop.render();
  state.backgroundHeld = state.mobileReading;
  const cursor = state.hoverAsteroid ? 'pointer' : '';
  if (state.cursor !== cursor) { state.cursor = cursor; background.style.cursor = cursor; }
  renderBodies(state);
  renderPanels(state); updateHud(state); updateLabels(state); updateHotspots(state); renderComet(dt, state);
}
let previousTime = performance.now();
let frameId = null;
// Ambient motion (twinkle, orbits) looks the same at 60 fps, so displays with
// higher refresh rates skip every other frame unless the user is interacting.
const IDLE_FRAME_MS = 1000 / 60 - 3;
function loop(time) {
  frameId = null;
  const scroll = state.scroll;
  const busy = scroll.navigation || touchScroll.moving() || scroll.progress !== scroll.target || time - lastInput < 500;
  // A mobile reading hold is completely still until the next scroll.
  const skip = !busy && (state.mobileReading || time - previousTime < IDLE_FRAME_MS);
  if (!skip) {
    const dt = Math.min(SCROLL.maxDt, (time - previousTime) / 1000); previousTime = time;
    frame(time, dt);
  }
  if (!state.reducedMotion && !document.hidden) frameId = requestAnimationFrame(loop);
}
function startLoop() {
  if (frameId !== null || state.reducedMotion || document.hidden) return;
  previousTime = performance.now(); frameId = requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && frameId !== null) { cancelAnimationFrame(frameId); frameId = null; }
  else startLoop();
});
reducedMotion.addEventListener('change', () => {
  if (frameId !== null) { cancelAnimationFrame(frameId); frameId = null; }
  applyMotionMode(); resize();
  const id = location.hash.slice(1);
  if (state.timeline.anchors[id] != null) {
    if (state.reducedMotion) document.getElementById(id)?.scrollIntoView();
    else {
      state.scroll.target = state.scroll.progress = navigationTarget(id, state);
      scrollTo({ top: state.scroll.target * state.scroll.max, behavior: 'instant' });
    }
  }
  startLoop();
});
state.beltImage.onload = () => {
  backdrop.imageReady();
  state.backgroundHeld = false;
  if (state.reducedMotion) frame(performance.now(), 0);
};
applyLanguage(); applyMotionMode(); resize();
const initial = location.hash.slice(1);
if (state.timeline.anchors[initial] != null) {
  if (state.reducedMotion) document.getElementById(initial)?.scrollIntoView();
  else {
    state.scroll.target = state.scroll.progress = navigationTarget(initial, state);
    scrollTo({ top: state.scroll.target * state.scroll.max, behavior: 'instant' });
  }
} else readScroll(state);
state.scroll.progress = state.scroll.target;
frame(performance.now(), 0);
document.body.classList.remove('boot');
startLoop();

startPlanetImageUpgrades();
initScreenshotViewer();
// Screenshot thumbnails wait until the page itself has finished loading.
const idle = callback => ('requestIdleCallback' in window ? requestIdleCallback(callback, { timeout: 2000 }) : setTimeout(callback, 200));
if (document.readyState === 'complete') idle(loadScreenshots);
else addEventListener('load', () => idle(loadScreenshots), { once: true });
const imprint = document.getElementById('imprint');
document.getElementById('imprintOpen').addEventListener('click', () => imprint.showModal());
document.getElementById('imprintClose').addEventListener('click', () => imprint.close());
imprint.addEventListener('click', (e) => { if (e.target === imprint) imprint.close(); });
