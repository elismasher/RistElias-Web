// Opens a screenshot large. The already loaded thumbnail shows instantly; the
// full-size image is downloaded only now and replaces it once decoded.
export function initScreenshotViewer() {
  const dialog = document.getElementById('screenshotViewer');
  const full = dialog.querySelector('img');
  const close = dialog.querySelector('button');
  let request = 0;

  document.addEventListener('click', event => {
    const shot = event.target.closest('button.shot');
    if (!shot || dialog.open) return;
    const preview = shot.querySelector('img');
    const token = ++request;
    full.src = preview.currentSrc || preview.src || preview.dataset.src;
    full.alt = preview.alt;
    dialog.showModal();
    document.body.classList.add('screenshot-open');
    const source = shot.dataset.full;
    if (!source) return;
    const large = new Image();
    large.src = source;
    large.decode().then(() => { if (token === request && dialog.open) full.src = source; }).catch(() => {});
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    request++;
    document.body.classList.remove('screenshot-open');
    full.removeAttribute('src');
    full.alt = '';
  });
}
