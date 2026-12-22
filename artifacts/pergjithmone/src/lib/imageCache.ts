import { useEffect, useState } from 'react';
import { resolvePublicImageSrc } from './categoryImages';
import { isLandmarkPng, knockOutBlackToAlpha } from './designs';
import { isLocalPhotoSrc, resolveDisplayUrl } from './localPhotoStore';

/** Konva accepts either decoded <img> or a canvas (landmarks stay as canvas). */
export type CachedBitmap = HTMLImageElement | HTMLCanvasElement;

export function bitmapWidth(img: CachedBitmap): number {
  return ('naturalWidth' in img && img.naturalWidth) ? img.naturalWidth : img.width;
}

export function bitmapHeight(img: CachedBitmap): number {
  return ('naturalHeight' in img && img.naturalHeight) ? img.naturalHeight : img.height;
}

const MAX_ENTRIES = 48;
const inflight = new Map<string, Promise<CachedBitmap>>();
const ready = new Map<string, CachedBitmap>();

function touch(src: string, img: CachedBitmap) {
  ready.delete(src);
  ready.set(src, img);
  while (ready.size > MAX_ENTRIES) {
    const oldest = ready.keys().next().value;
    if (oldest === undefined) break;
    ready.delete(oldest);
    inflight.delete(oldest);
  }
}

export function peekCachedImage(src: string): CachedBitmap | undefined {
  const img = ready.get(src);
  if (!img) return undefined;
  touch(src, img);
  return img;
}

export function imageLoadNeedsCors(url: string): boolean {
  if (!url || typeof window === 'undefined') return false;
  // Relative / same-origin — Konva must NOT set crossOrigin or some browsers
  // paint a solid grey plate instead of the PNG alpha.
  if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) return false;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const u = new URL(url);
    if (u.origin === window.location.origin) return false;
    // Our own upload/design paths on another host still work without CORS for paint.
    if (/^\/(?:api\/)?(?:uploads\/files|designs)\//i.test(u.pathname)) return false;
  } catch {
    return false;
  }
  return true;
}

export function designApiFallback(url: string): string | null {
  const path = url.split('?')[0];
  const m = path.match(/\/designs\/([^/]+)$/i);
  if (!m) return null;
  if (path.includes('/api/designs/')) return null;
  return `/api/designs/${m[1]}`;
}

function decodeHtmlImage(url: string, withCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Same-origin /designs and /api uploads do not need CORS. Forcing
    // anonymous made Konva paint a grey frame when the static server
    // omitted Access-Control-Allow-Origin.
    if (withCors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = url;
  });
}

export function loadCachedImage(src: string): Promise<CachedBitmap> {
  const cacheKey = src;
  const hit = peekCachedImage(cacheKey);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(cacheKey);
  if (pending) return pending;

  const next = (async () => {
    let url = resolvePublicImageSrc(src) || src;
    if (isLocalPhotoSrc(src)) {
      const local = await resolveDisplayUrl(src);
      if (!local) throw new Error('local photo missing on this device');
      url = local;
    }
    // Prefer no-CORS first for paint reliability (transparent PNGs in Konva).
    // Only retry with CORS when the plain load fails (rare cross-origin CDNs).
    const wantsCors = imageLoadNeedsCors(url);
    try {
      return await decodeHtmlImage(url, false);
    } catch (err) {
      if (wantsCors) {
        try { return await decodeHtmlImage(url, true); } catch { /* fall through */ }
      }
      const fallback = designApiFallback(url);
      if (!fallback) throw err;
      try {
        return await decodeHtmlImage(fallback, false);
      } catch {
        return decodeHtmlImage(fallback, imageLoadNeedsCors(fallback));
      }
    }
  })()
    .then((img) => {
      inflight.delete(cacheKey);
      let out: CachedBitmap = img;
      if (isLandmarkPng(src) || isLandmarkPng(cacheKey)) {
        const cut = knockOutBlackToAlpha(img);
        if (cut) out = cut;
      }
      touch(cacheKey, out);
      return out;
    })
    .catch((err) => {
      inflight.delete(cacheKey);
      throw err;
    });
  inflight.set(cacheKey, next);
  return next;
}

const RETRY_DELAYS_MS = [800, 2500, 6000];

/** loadCachedImage, retried: one network hiccup must not leave a hole in the album. */
export async function loadCachedImageWithRetry(
  src: string,
  isCancelled: () => boolean = () => false,
): Promise<CachedBitmap> {
  for (let i = 0; ; i++) {
    try {
      return await loadCachedImage(src);
    } catch (err) {
      const delay = RETRY_DELAYS_MS[i];
      if (delay === undefined || isCancelled()) throw err;
      await new Promise((r) => setTimeout(r, delay));
      if (isCancelled()) throw err;
    }
  }
}

/** Shared decoded bitmap for Konva — same photo is not decoded again per slot. */
export function useCachedImage(src?: string | null): CachedBitmap | undefined {
  const url = src ? (resolvePublicImageSrc(src) || src) : '';
  const [img, setImg] = useState<CachedBitmap | undefined>(() =>
    url ? peekCachedImage(url) : undefined,
  );

  useEffect(() => {
    if (!url) {
      setImg(undefined);
      return;
    }
    const cached = peekCachedImage(url);
    if (cached) {
      setImg(cached);
      return;
    }
    let cancelled = false;
    let failed = false;
    const load = () => {
      failed = false;
      loadCachedImageWithRetry(url, () => cancelled)
        .then((el) => { if (!cancelled) setImg(el); })
        .catch(() => {
          if (cancelled) return;
          failed = true;
          setImg(undefined);
        });
    };
    const onOnline = () => { if (failed) load(); };
    load();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
    };
  }, [url]);

  return img;
}

export function resetImageCacheForTests() {
  inflight.clear();
  ready.clear();
}
