import { compressImageFile, ImageTooLargeError, ImageUndecodableError } from './imageCompression';
import { authFetch } from './authFetch';

export class UploadFailedError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'UploadFailedError';
  }
}

function parseErrorBody(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  try {
    const data = JSON.parse(text) as { error?: string; message?: string };
    return String(data.error || data.message || '').trim();
  } catch {
    return text.slice(0, 180);
  }
}

/**
 * Upload a photo through the same path the builder, AI album, and studio use.
 * `skipCompression` is for order-time materialization: those blobs already went
 * through compressImageFile when stored on-device, so re-decoding/re-encoding
 * every 3400px photo here only adds minutes to album submit. Oversized or
 * non-JPEG/PNG/WebP files still get compressed as before.
 */
export async function uploadImageToApi(
  file: File,
  _token?: string | null,
  opts?: { skipCompression?: boolean; adminAsset?: boolean },
): Promise<string> {
  const alreadyCompressed = !!opts?.skipCompression
    && file.size <= 4 * 1024 * 1024
    && /image\/(jpeg|png|webp)/i.test(file.type || '');
  const compressed = alreadyCompressed ? file : await compressImageFile(file);
  const fd = new FormData();
  fd.append('file', compressed);
  // authFetch attaches a fresh access token (and retries once after refresh).
  const endpoint = opts?.adminAsset ? '/api/uploads/image?scope=admin' : '/api/uploads/image';
  const r = await authFetch(endpoint, {
    method: 'POST',
    body: fd,
    ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? { signal: AbortSignal.timeout(120_000) }
      : {}),
  });
  const raw = await r.text().catch(() => '');
  if (!r.ok) {
    throw new UploadFailedError(parseErrorBody(raw) || `Upload failed (${r.status})`, r.status);
  }
  let data: { url?: string } = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw new UploadFailedError('Upload returned an invalid response', r.status);
  }
  if (!data.url) throw new UploadFailedError('Upload returned no URL', r.status);
  return data.url;
}

export function uploadErrorMessage(err: unknown, lang: 'sq' | 'en'): string {
  if (err instanceof ImageTooLargeError) {
    const mb = (err.sizeBytes / (1024 * 1024)).toFixed(1);
    return lang === 'sq'
      ? `Fotoja është ${mb}MB edhe pas ngjeshjes (limiti 4MB). Provoni një foto më të vogël.`
      : `Photo is ${mb}MB even after compression (limit 4MB). Try a smaller photo.`;
  }
  if (err instanceof ImageUndecodableError) {
    return lang === 'sq'
      ? 'Kjo foto nuk u lexua në telefon/kompjuter. Provoni ta ruani si JPG dhe shtojeni përsëri.'
      : 'This photo could not be read on this device. Save it as JPG and add it again.';
  }
  const raw = err instanceof Error ? err.message : '';
  const name = err instanceof Error ? err.name : '';
  if (name === 'QuotaExceededError' || /DEVICE_STORAGE_FULL|quota/i.test(raw)) {
    return lang === 'sq'
      ? 'Memoria e shfletuesit është e mbushur. Fshini foto të vjetra ose hapni hapësirë dhe provoni përsëri.'
      : 'Browser storage is full. Free some space or remove old photos, then try again.';
  }
  if (/IndexedDB/i.test(raw)) {
    return lang === 'sq'
      ? 'Ruajtja lokale e fotove dështoi. Çaktivizoni mënyrën private dhe provoni përsëri.'
      : 'Could not save photos on this device. Turn off private/incognito mode and try again.';
  }
  if (/Photo storage is not mounted/i.test(raw)) {
    return lang === 'sq'
      ? 'Hapësira e përhershme e ruajtjes nuk është e lidhur. Fotoja nuk u ruajt.'
      : 'Permanent photo storage is not connected, so this image was not saved.';
  }
  if (/too many uploads|slow down|429/i.test(raw)) {
    return lang === 'sq'
      ? 'Shumë ngarkime njëherësh. Pritni pak dhe provoni përsëri.'
      : 'Too many uploads at once. Wait a moment and try again.';
  }
  if (/not a valid or allowed|only image/i.test(raw)) {
    return lang === 'sq'
      ? 'Ky format fotoje nuk u pranua. Provoni JPG, PNG, WebP, GIF ose HEIC nga telefoni.'
      : 'That photo format was rejected. Try JPG, PNG, WebP, GIF, or a phone HEIC.';
  }
  if (/too large|exceeds the maximum/i.test(raw)) {
    return lang === 'sq'
      ? 'Fotoja është shumë e madhe. Provoni një version më të vogël.'
      : 'That photo is too large. Try a smaller version.';
  }
  if (
    /abort|timeout|timed out/i.test(raw)
    || (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'TimeoutError')
  ) {
    return lang === 'sq'
      ? 'Ngarkimi zgjati shumë. Provoni një foto më të vogël ose lidhjen e rrjetit.'
      : 'Upload timed out. Try a smaller photo or check your connection.';
  }
  return lang === 'sq'
    ? 'Ngarkimi dështoi. Provoni përsëri ose një foto tjetër (JPG, PNG, WebP).'
    : 'Upload failed. Try again or pick another photo (JPG, PNG, WebP).';
}
