const previews = [];
const upgrades = [];
const fullImages = new Map();
let ready = false;

function loadFullImage(source) {
  if (!fullImages.has(source)) {
    const image = new Image();
    image.decoding = 'async';
    image.fetchPriority = 'low';
    image.src = source;
    fullImages.set(source, image.decode().then(() => image));
  }
  return fullImages.get(source);
}

export function createPlanetImage(body, className) {
  const container = document.createElement('span');
  container.className = `progressive-image ${className}`;
  container.setAttribute('aria-hidden', 'true');
  const preview = new Image();
  preview.alt = '';
  preview.className = 'planet-image-preview';
  preview.decoding = 'async';
  preview.src = body.preview ?? body.image;
  container.append(preview);
  previews.push(preview.decode().catch(() => {}));
  if (body.preview) upgrades.push({ container, preview, source: body.image, reduced: className === 'rm-planet', started: false });
  return container;
}

function upgrade(entry) {
  entry.started = true;
  loadFullImage(entry.source).then(async image => {
    const full = image.cloneNode();
    full.alt = '';
    full.className = 'planet-image-full';
    await full.decode();
    entry.container.append(full);
    // Paint the decoded image at opacity 0 before starting the crossfade.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      entry.container.classList.add('is-sharp');
      // The hidden preview is no longer needed once the crossfade has finished.
      full.addEventListener('transitionend', () => entry.preview.remove(), { once: true });
    }));
  }).catch(() => {
    // A failed full-size download leaves the usable preview in place.
  });
}
// Copies for the reduced-motion layout stay hidden (display: none) in the
// animated page, so they are upgraded only once that layout is shown.
function upgradeShown() {
  const reduced = document.body?.classList.contains('rm');
  for (const entry of upgrades) if (!entry.started && (!entry.reduced || reduced)) upgrade(entry);
}

export function startPlanetImageUpgrades() {
  // Let all small previews finish before the larger images compete for bandwidth.
  Promise.all(previews).then(() => {
    const start = () => { ready = true; upgradeShown(); };
    if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 1500 });
    else setTimeout(start, 300);
  });
}
export function refreshPlanetImages() {
  if (ready) upgradeShown();
}
