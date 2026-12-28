/**
 * Site-wide safety net for <img>. A failed image is hidden at once (iPhones
 * otherwise draw a "?" box, other browsers a broken icon), retried a few times,
 * and shown again as soon as it loads. A 404 is permanent: retrying it only
 * delays the fallback photo.
 */
export const IMAGE_RETRY_DELAYS_MS = [800, 2500, 6000];
export const FAILED_ATTR = 'data-img-failed';
export const MISSING_ATTR = 'data-img-missing';

const attempts = new WeakMap<HTMLImageElement, { src: string; tries: number }>();

export function isMissingImageStatus(status: number): boolean {
  return status === 404 || status === 410;
}

function reload(img: HTMLImageElement, src: string) {
  // Skip if it was removed or a component already switched to a fallback.
  if (!img.isConnected || img.getAttribute('src') !== src) return;
  img.setAttribute('src', src);
}

async function imageIsGone(src: string): Promise<boolean> {
  if (!src || src.startsWith('data:') || src.startsWith('blob:')) return false;
  try {
    const head = await fetch(src, { method: 'HEAD', cache: 'no-store' });
    if (head.status !== 405 && head.status !== 501) return isMissingImageStatus(head.status);
    const get = await fetch(src, {
      method: 'GET',
      cache: 'no-store',
      headers: { Range: 'bytes=0-0' },
    });
    return isMissingImageStatus(get.status);
  } catch {
    return false;
  }
}

function scheduleRetry(img: HTMLImageElement, src: string) {
  const prev = attempts.get(img);
  const tries = prev?.src === src ? prev.tries : 0;
  attempts.set(img, { src, tries: tries + 1 });
  const delay = IMAGE_RETRY_DELAYS_MS[tries];
  if (delay !== undefined) window.setTimeout(() => reload(img, src), delay);
}

function onError(e: Event) {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const src = img.getAttribute('src');
  if (!src) return;
  img.setAttribute(FAILED_ATTR, '');
  void imageIsGone(src).then((gone) => {
    if (!img.isConnected || img.getAttribute('src') !== src) return;
    if (gone) {
      img.setAttribute(MISSING_ATTR, '');
      return;
    }
    scheduleRetry(img, src);
  });
}

function onLoad(e: Event) {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  attempts.delete(img);
  img.removeAttribute(FAILED_ATTR);
  img.removeAttribute(MISSING_ATTR);
}

/** Connection back, or the visitor returned to the tab: give failures a new chance. */
function retryFailed() {
  if (document.visibilityState === 'hidden') return;
  document.querySelectorAll<HTMLImageElement>(`img[${FAILED_ATTR}]`).forEach((img) => {
    if (img.hasAttribute(MISSING_ATTR)) return;
    const src = img.getAttribute('src');
    if (!src) return;
    attempts.delete(img);
    reload(img, src);
  });
}

export function installImageGuard(): void {
  // load/error do not bubble, but they can be captured.
  document.addEventListener('error', onError, true);
  document.addEventListener('load', onLoad, true);
  window.addEventListener('online', retryFailed);
  document.addEventListener('visibilitychange', retryFailed);
}
