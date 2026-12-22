/**
 * Device-local photo library for the album builder.
 *
 * Photos stay in IndexedDB on this browser until the user orders —
 * then we upload only the images actually used in the album for print/PDF.
 * localStorage is far too small for camera photos; IndexedDB is the right store.
 */

import { compressImageFile } from './imageCompression';
import { uploadImageToApi } from './uploadImage';

export const LOCAL_PHOTO_PREFIX = 'local-photo:';

const DB_NAME = 'pergjithmone-local-photos';
const DB_VERSION = 1;
const STORE = 'photos';

type PhotoRecord = {
  id: string;
  projectId: number;
  blob: Blob;
  mime: string;
  createdAt: number;
};

const blobUrlCache = new Map<string, string>();

// Order-time upload cache: local-photo id → server URL. Persisted (small:
// ≤600 short URLs) so a failed or interrupted album submit resumes instead
// of re-uploading every photo from zero. Device-local only, like the blobs.
const UPLOAD_CACHE_KEY = 'pergjithmone-uploaded-photos-v1';
const UPLOAD_CACHE_MAX = 600;
const uploadCache = new Map<string, string>();
try {
  if (typeof localStorage !== 'undefined') {
    const raw = localStorage.getItem(UPLOAD_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v) uploadCache.set(k, v);
      }
    }
  }
} catch { /* private mode / corrupt value — in-memory only */ }

function persistUploadCache(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UPLOAD_CACHE_KEY, JSON.stringify(Object.fromEntries(uploadCache)));
    }
  } catch { /* quota/private mode — session cache still works */ }
}

function rememberUploadedPhoto(id: string, url: string): void {
  uploadCache.set(id, url);
  while (uploadCache.size > UPLOAD_CACHE_MAX) {
    const oldest = uploadCache.keys().next().value;
    if (oldest === undefined) break;
    uploadCache.delete(oldest);
  }
  persistUploadCache();
}

export function isLocalPhotoSrc(src: string | null | undefined): boolean {
  return !!src && src.startsWith(LOCAL_PHOTO_PREFIX);
}

export function localPhotoIdFromSrc(src: string): string {
  return src.slice(LOCAL_PHOTO_PREFIX.length);
}

export function toLocalPhotoSrc(id: string): string {
  return `${LOCAL_PHOTO_PREFIX}${id}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return e.name === 'QuotaExceededError' || /quota/i.test(String(e.message || ''));
}

/** Compress + store on this device. Returns `local-photo:{uuid}` src. Never hits the server. */
export async function storeBuilderPhoto(projectId: number, file: File | Blob): Promise<string> {
  let compressed: Blob;
  try {
    compressed = file instanceof File
      ? await compressImageFile(file)
      : file;
  } catch (err) {
    throw err;
  }

  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const record: PhotoRecord = {
    id,
    projectId,
    blob: compressed,
    mime: compressed.type || 'image/jpeg',
    createdAt: Date.now(),
  };

  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    await waitTx(tx);
  } catch (err) {
    if (isQuotaError(err)) {
      const quotaErr = new Error('DEVICE_STORAGE_FULL');
      quotaErr.name = 'QuotaExceededError';
      throw quotaErr;
    }
    throw err;
  } finally {
    db.close();
  }

  const src = toLocalPhotoSrc(id);
  // Warm the blob URL so the library thumb + Konva paint immediately.
  try {
    const url = URL.createObjectURL(compressed);
    blobUrlCache.set(src, url);
  } catch { /* ignore */ }
  return src;
}

export async function getLocalPhotoBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  try {
    const row = await idbReq<PhotoRecord | undefined>(
      db.transaction(STORE, 'readonly').objectStore(STORE).get(id),
    );
    return row?.blob ?? null;
  } finally {
    db.close();
  }
}

/** Fetch many blobs in ONE IndexedDB transaction (order-time materialization). */
async function getLocalPhotoBlobs(ids: string[]): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>();
  if (!ids.length) return out;
  const db = await openDb();
  try {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    const reqs = ids.map((id) => store.get(id) as IDBRequest<PhotoRecord | undefined>);
    const rows = await Promise.all(reqs.map((r) => idbReq(r)));
    rows.forEach((row, i) => {
      if (row?.blob) out.set(ids[i], row.blob);
    });
  } finally {
    db.close();
  }
  return out;
}

/** Resolve a local-photo: src (or passthrough) to a browser-displayable URL. */
export async function resolveDisplayUrl(src: string): Promise<string | null> {
  if (!isLocalPhotoSrc(src)) return src;
  const cached = blobUrlCache.get(src);
  if (cached) return cached;
  const id = localPhotoIdFromSrc(src);
  // iOS Safari can drop the IndexedDB connection after the tab was in the background.
  const blob = await getLocalPhotoBlob(id).catch(async () => {
    await new Promise((r) => setTimeout(r, 300));
    return getLocalPhotoBlob(id);
  });
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(src, url);
  return url;
}

export async function listLocalPhotoSrcs(projectId: number): Promise<string[]> {
  const db = await openDb();
  try {
    const idx = db.transaction(STORE, 'readonly').objectStore(STORE).index('projectId');
    const rows = await idbReq<PhotoRecord[]>(idx.getAll(projectId));
    return rows
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => toLocalPhotoSrc(r.id));
  } finally {
    db.close();
  }
}

export async function deleteLocalPhotosForProject(projectId: number): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const idx = store.index('projectId');
    const rows = await idbReq<PhotoRecord[]>(idx.getAll(projectId));
    for (const row of rows) {
      const src = toLocalPhotoSrc(row.id);
      const url = blobUrlCache.get(src);
      if (url) {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        blobUrlCache.delete(src);
      }
      uploadCache.delete(row.id);
      store.delete(row.id);
    }
    await waitTx(tx);
    if (rows.length) persistUploadCache();
  } finally {
    db.close();
  }
}

/** Move draft photos (e.g. Album AI pre-project) onto a real project id. */
export async function reassignLocalPhotos(fromProjectId: number, toProjectId: number): Promise<void> {
  if (fromProjectId === toProjectId) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const idx = store.index('projectId');
    const rows = await idbReq<PhotoRecord[]>(idx.getAll(fromProjectId));
    for (const row of rows) {
      store.put({ ...row, projectId: toProjectId });
    }
    await waitTx(tx);
  } finally {
    db.close();
  }
}

/** Draft bucket used before a project id exists (Album AI). */
export const DRAFT_PROJECT_ID = 0;

function collectLocalPhotoSrcsFromValue(value: unknown, into: Set<string>) {
  if (typeof value === 'string') {
    if (isLocalPhotoSrc(value)) into.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) collectLocalPhotoSrcsFromValue(v, into);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectLocalPhotoSrcsFromValue(v, into);
    }
  }
}

/** Prefer IndexedDB; fall back to an in-memory blob URL from this session. */
async function resolveLocalPhotoBlob(src: string): Promise<Blob | null> {
  const id = localPhotoIdFromSrc(src);
  const fromDb = await getLocalPhotoBlob(id);
  if (fromDb) return fromDb;
  const cachedUrl = blobUrlCache.get(src);
  if (!cachedUrl) return null;
  try {
    const res = await fetch(cachedUrl);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

/** False only when the server says the file is gone; a network error is not proof. */
async function uploadStillExists(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return r.status !== 404 && r.status !== 410;
  } catch {
    return true;
  }
}

export class MissingLocalPhotosError extends Error {
  readonly code = 'MISSING_LOCAL_PHOTOS';
  readonly ids: string[];
  constructor(ids: string[]) {
    const short = ids.map((id) => id.slice(0, 8)).join(', ');
    super(
      `Photo missing on this device (${short}…). Re-add it on the device where you built the album.`,
    );
    this.name = 'MissingLocalPhotosError';
    this.ids = ids;
  }
}

/**
 * Upload every `local-photo:` referenced in page content to the server and
 * rewrite srcs to `/api/uploads/files/...` so PDF/print can read them.
 * Only used at order time — not while editing.
 */
export async function materializeLocalPhotosInPages<T extends { src?: string }>(
  pages: Record<number, T[]>,
  opts?: { onProgress?: (done: number, total: number) => void },
): Promise<{ pages: Record<number, T[]>; replacements: Map<string, string> }> {
  const needed = new Set<string>();
  collectLocalPhotoSrcsFromValue(pages, needed);
  if (needed.size === 0) return { pages, replacements: new Map() };

  const srcs = [...needed];

  // Resume support: photos uploaded by an earlier (failed/interrupted)
  // submit attempt this session — or before a reload — are not re-sent.
  // A remembered file may have been deleted on the server since, so check it.
  const uploaded = new Map<string, string>();
  const pending: string[] = [];
  const gone = await Promise.all(srcs.map(async (src) => {
    const cached = uploadCache.get(localPhotoIdFromSrc(src));
    return !!cached && !(await uploadStillExists(cached));
  }));
  srcs.forEach((src, i) => {
    const id = localPhotoIdFromSrc(src);
    if (gone[i]) uploadCache.delete(id);
    const cached = uploadCache.get(id);
    if (cached) uploaded.set(src, cached);
    else pending.push(src);
  });

  // Resolve blobs in one IndexedDB transaction; fall back per-photo to the
  // blob-URL cache for anything the batch read missed.
  const blobs = new Map<string, Blob>();
  const missing: string[] = [];
  if (pending.length) {
    let byId = new Map<string, Blob>();
    try {
      byId = await getLocalPhotoBlobs(pending.map(localPhotoIdFromSrc));
    } catch { /* per-photo fallback below reports missing accurately */ }
    for (const src of pending) {
      let blob = byId.get(localPhotoIdFromSrc(src)) ?? null;
      if (!blob) blob = await resolveLocalPhotoBlob(src);
      if (!blob) missing.push(localPhotoIdFromSrc(src));
      else blobs.set(src, blob);
    }
  }
  if (missing.length) throw new MissingLocalPhotosError(missing);

  // Bounded parallel upload (was strictly sequential — the main submit
  // bottleneck). Blobs are already compressed on-device, so skip the second
  // client-side encode; the server still validates/re-encodes as needed.
  // On failure the pool stops early and every finished upload stays cached,
  // so pressing submit again only sends what is still missing.
  let done = uploaded.size;
  opts?.onProgress?.(done, srcs.length);
  const queue = [...pending];
  let failed = false;
  const WORKERS = 3;
  await Promise.all(
    Array.from({ length: Math.min(WORKERS, queue.length) }, async () => {
      while (!failed && queue.length > 0) {
        const src = queue.shift()!;
        const blob = blobs.get(src)!;
        const id = localPhotoIdFromSrc(src);
        const ext = (blob.type.split('/')[1] || 'jpeg').replace('jpeg', 'jpg');
        const file = new File([blob], `${id}.${ext}`, { type: blob.type || 'image/jpeg' });
        try {
          const serverUrl = await uploadImageToApi(file, null, { skipCompression: true });
          uploaded.set(src, serverUrl);
          rememberUploadedPhoto(id, serverUrl);
          done += 1;
          opts?.onProgress?.(done, srcs.length);
        } catch (err) {
          failed = true;
          throw err;
        }
      }
    }),
  );

  const rewrite = (value: unknown): unknown => {
    if (typeof value === 'string') return uploaded.get(value) ?? value;
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = rewrite(v);
      }
      return out;
    }
    return value;
  };

  return {
    pages: rewrite(pages) as Record<number, T[]>,
    replacements: uploaded,
  };
}
