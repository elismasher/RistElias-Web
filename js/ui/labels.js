import { UI, RENDER } from '../config.js';
import { t } from '../i18n.js';
import { projectX, projectY } from '../camera.js';

const labels = {};
const written = {};
function element(id) { return labels[id] ??= document.getElementById(id); }
// Writes the label's state only when it changed since the previous frame.
function show(id, transform) {
  const el = element(id), on = transform != null;
  if (on && written[`${id}t`] !== transform) { written[`${id}t`] = transform; el.style.transform = transform; }
  if (written[id] !== on) { written[id] = on; el.classList.toggle('on', on); }
}
let filled = null;
export function fillPlanetLabel(state) {
  const body = state.hoverPlanet;
  if (!body) return;
  filled = `${body.id}|${state.explored.has(body.id)}`;
  const label = element('plabel');
  label.querySelector('b').textContent = t(body.copy.name);
  const small = label.querySelector('small');
  small.replaceChildren();
  if (body.type === 'asteroid') small.textContent = t(body.copy.hint ?? 'asteroid.hint');
  else if (state.explored.has(body.id)) {
    const done = document.createElement('span'); done.className = 'done'; done.textContent = t('explored'); small.append(done);
  } else small.textContent = t('land');
}
export function updateLabels(state) {
  const body = state.hoverPlanet;
  if (body && state.world.amount < RENDER.hoverFocus && !state.reducedMotion) {
    if (filled !== `${body.id}|${state.explored.has(body.id)}`) fillPlanetLabel(state);
    show('plabel', `translate(${projectX(body.wx, state)}px,${projectY(body.wy, state) - body.size * body.depth * state.camera.z * UI.labelSize - UI.labelGap}px) translate(-50%,-100%)`);
  } else show('plabel', null);
  const asteroid = state.hoverAsteroid;
  if (asteroid && !state.reducedMotion) {
    show('alabel', `translate(${asteroid.x}px,${asteroid.y - asteroid.size * UI.asteroidLabelSize - UI.asteroidLabelGap}px) translate(-50%,-100%)`);
  } else show('alabel', null);
}
