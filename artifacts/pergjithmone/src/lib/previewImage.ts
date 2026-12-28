import { resolvePublicImageSrc } from './categoryImages';

export type PreviewSize = 240 | 640 | 1200 | 1600;

/** Bump when preview encoding changes so browsers skip year-long cached copies. */
export const PREVIEW_CACHE_VERSION = 2;

const UPLOAD_PATH = /^\/api\/uploads\/files\/[\w.\-]+$/;

/**
 * Smaller on-screen copy of an uploaded image. Only for display:
 * never store this URL, because print must keep using the original.
 */
export function previewImageSrc(src: string | null | undefined, size: PreviewSize): string {
  const url = resolvePublicImageSrc(src) || String(src || '');
  if (!UPLOAD_PATH.test(url)) return url;
  return `${url}?w=${size}&p=${PREVIEW_CACHE_VERSION}`;
}

/** Pick a preview size for an element shown at `cssPx` on screen. */
export function previewSizeFor(cssPx: number): PreviewSize {
  if (cssPx <= 120) return 240;
  if (cssPx <= 360) return 640;
  return 1200;
}
