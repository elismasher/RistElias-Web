import { clamp } from './math.js';

// Touch scrolling runs on the main thread, in step with the scene.
//
// Everything visible on this page is position: fixed and moved from JS. On iOS
// the browser scrolls in a separate process and the page only samples scrollY
// once per frame, out of phase with that process. The scene then advances in
// uneven steps and visibly judders, however cheap each frame is. Here the
// finger and the momentum are tracked in JS instead, so the scene and the
// scroll position always come from the same frame. The document still scrolls
// along (scrollTo), so anchors, keyboard and assistive scrolling keep working.
//
// Add ?nativescroll to the URL to compare with the browser's own scrolling.

const DECELERATION = 0.998; // per millisecond, the rate of iOS's UIScrollView
const LOG_DECELERATION = Math.log(DECELERATION);
const VELOCITY_WINDOW = 100; // ms of touch samples used for the release velocity
const REST_DELAY = 60; // a finger that rested this long before lifting does not fling
const MIN_FLING = 0.05; // px/ms
const MAX_FLING = 8; // px/ms
const BOOST_WINDOW = 300; // a quick flick during a fling adds the fling's speed, as on iOS

export function createTouchScroll(state, onChange) {
  const native = new URLSearchParams(location.search).has('nativescroll');
  let touch = null; // { id, y, samples, start, boost }
  let fling = null; // { from, velocity, start }
  let position = 0;
  let synced = -1;

  const enabled = () => !native && !state.reducedMotion && !state.finePointer;
  const limit = () => Math.max(0, Math.min(state.scroll.max, document.documentElement.scrollHeight - innerHeight));
  function apply(next) {
    position = clamp(next, 0, limit());
    synced = Math.round(position);
    scrollTo(0, position);
    onChange(position);
  }
  // Panels that scroll on their own (iPad layout) keep native scrolling.
  function scrollsItself(target) {
    for (let el = target; el && el !== document.body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return true;
    }
    return false;
  }

  addEventListener('touchstart', event => {
    const boost = fling ? fling.velocity * Math.pow(DECELERATION, performance.now() - fling.start) : 0;
    fling = null; // a finger on the screen stops the momentum, as with native scrolling
    touch = null;
    if (!enabled() || event.touches.length !== 1 || document.querySelector('dialog[open]') || scrollsItself(event.target)) return;
    const point = event.touches[0];
    position = scrollY;
    touch = { id: point.identifier, y: point.clientY, samples: [{ t: event.timeStamp, y: point.clientY }], start: event.timeStamp, boost };
  }, { passive: true });

  addEventListener('touchmove', event => {
    if (!touch) return;
    if (event.touches.length !== 1) { touch = null; return; } // pinch zoom stays native
    const point = [...event.changedTouches].find(p => p.identifier === touch.id);
    if (!point) return;
    event.preventDefault();
    const dy = touch.y - point.clientY;
    touch.y = point.clientY;
    touch.samples.push({ t: event.timeStamp, y: point.clientY });
    while (touch.samples.length > 2 && event.timeStamp - touch.samples[0].t > VELOCITY_WINDOW) touch.samples.shift();
    if (dy) apply(position + dy);
  }, { passive: false });

  function release(event) {
    if (!touch) return;
    const { samples, start, boost } = touch;
    touch = null;
    const first = samples[0], last = samples.at(-1);
    if (event.type === 'touchcancel' || event.timeStamp - last.t > REST_DELAY || last.t - first.t <= 0) return;
    let velocity = (first.y - last.y) / (last.t - first.t);
    if (boost && Math.sign(boost) === Math.sign(velocity) && event.timeStamp - start < BOOST_WINDOW) velocity += boost;
    velocity = clamp(velocity, -MAX_FLING, MAX_FLING);
    if (Math.abs(velocity) >= MIN_FLING) fling = { from: position, velocity, start: performance.now() };
  }
  addEventListener('touchend', release, { passive: true });
  addEventListener('touchcancel', release, { passive: true });
  addEventListener('blur', () => { fling = null; touch = null; });

  return {
    // True while touch input or momentum drives the scroll position, and for
    // the browser's echo of the last position this module set.
    owns() { return !!(touch || fling) || (synced >= 0 && Math.abs(scrollY - synced) <= 1); },
    moving() { return !!(touch || fling); },
    stop() { fling = null; touch = null; synced = -1; },
    // Advances the momentum; called at the start of every frame.
    update(time) {
      if (!fling) return;
      const elapsed = Math.max(0, time - fling.start);
      const decay = Math.pow(DECELERATION, elapsed);
      const next = fling.from + fling.velocity * (decay - 1) / LOG_DECELERATION;
      apply(next);
      // Stop once less than half a pixel of travel remains, or at either end.
      const remaining = Math.abs(fling.velocity * decay / LOG_DECELERATION);
      if (remaining < 0.5 || position <= 0 || position >= limit()) fling = null;
    },
  };
}
