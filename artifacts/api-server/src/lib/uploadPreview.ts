import fs from "fs";
import path from "path";
import sharp from "sharp";
import { getAdminUploadsDir, resolveDataRoot, uploadFilePathCandidates } from "./dataDir";
import { logger } from "./logger";

/** On-screen sizes. The stored original is never modified and is what print uses. */
export const PREVIEW_SIZES = [240, 640, 1200, 1600] as const;
export type PreviewSize = (typeof PREVIEW_SIZES)[number];

export function parsePreviewSize(raw: unknown): PreviewSize | null {
  if (typeof raw !== "string") return null;
  const n = Number(raw);
  return (PREVIEW_SIZES as readonly number[]).includes(n) ? (n as PreviewSize) : null;
}

function previewDir(): string {
  return path.join(resolveDataRoot(), "upload-previews");
}

function previewPaths(filename: string, size: PreviewSize): [string, string] {
  const dir = previewDir();
  return [path.join(dir, `${filename}.${size}.png`), path.join(dir, `${filename}.${size}.jpg`)];
}

const inflight = new Map<string, Promise<string>>();
/** Uploads that are already small enough, so their metadata is read only once. */
const useOriginal = new Set<string>();
/** PNG previews that still need transparency. */
const keepPngPreview = new Set<string>();
let active = 0;
const waiting: Array<() => void> = [];
const MAX_PREVIEW_JOBS = 2;

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  // Two at a time: enough for a catalog page, still safe on a small Railway box.
  if (active >= MAX_PREVIEW_JOBS) await new Promise<void>((r) => waiting.push(r));
  else active += 1;
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

function rememberOriginal(key: string) {
  if (useOriginal.size > 5000) useOriginal.clear();
  useOriginal.add(key);
}

function rememberPng(key: string) {
  if (keepPngPreview.size > 5000) keepPngPreview.clear();
  keepPngPreview.add(key);
}

/** True when the file uses real transparency, not just an unused alpha channel. */
export async function previewNeedsAlpha(filePath: string, hasAlpha: boolean): Promise<boolean> {
  if (!hasAlpha) return false;
  const { channels } = await sharp(filePath, { failOn: "none" }).stats();
  const alpha = channels[3];
  return !!alpha && alpha.min < 255;
}

/**
 * Path of a smaller copy of an upload, or the original when resizing would not help.
 * Rejects when the copy could not be built.
 */
export function getUploadPreview(filePath: string, size: PreviewSize): Promise<string> {
  const filename = path.basename(filePath);
  const key = `${filename}:${size}`;
  if (useOriginal.has(key)) return Promise.resolve(filePath);
  const [pngPath, jpgPath] = previewPaths(filename, size);
  if (fs.existsSync(jpgPath)) return Promise.resolve(jpgPath);
  if (fs.existsSync(pngPath) && keepPngPreview.has(key)) return Promise.resolve(pngPath);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = withSlot(async () => {
    if (fs.existsSync(jpgPath)) return jpgPath;
    const meta = await sharp(filePath, { failOn: "none" }).metadata();
    const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (meta.format === "gif" || (meta.pages ?? 1) > 1 || !longest || longest <= size) {
      rememberOriginal(key);
      return filePath;
    }
    const alpha = await previewNeedsAlpha(filePath, !!meta.hasAlpha);
    if (fs.existsSync(pngPath) && alpha) {
      rememberPng(key);
      return pngPath;
    }
    const target = alpha ? pngPath : jpgPath;
    const pipeline = sharp(filePath, { failOn: "none", sequentialRead: true })
      .rotate()
      .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true });
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
    try {
      const out = alpha
        ? await pipeline.png({ compressionLevel: 9 }).toFile(tmp)
        : await pipeline.jpeg({ quality: 78, mozjpeg: true }).toFile(tmp);
      const { size: originalBytes } = await fs.promises.stat(filePath);
      if (out.size >= originalBytes) {
        await fs.promises.unlink(tmp).catch(() => {});
        rememberOriginal(key);
        return filePath;
      }
      await fs.promises.rename(tmp, target);
      if (!alpha && fs.existsSync(pngPath)) await fs.promises.unlink(pngPath).catch(() => {});
      if (alpha) rememberPng(key);
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw err;
    }
    // The upload may have been deleted while this copy was being made.
    if (!uploadFilePathCandidates(filename).some((p) => fs.existsSync(p))) {
      await fs.promises.unlink(target).catch(() => {});
      throw new Error(`Upload removed during preview: ${filename}`);
    }
    return target;
  }).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

let warming = false;
const warmed = new Set<string>();
const warmQueue = new Set<string>();

/** Build previews ahead of time so visitors never wait for resizing. */
export async function warmUploadPreviews(filenames: Iterable<string>): Promise<void> {
  for (const name of filenames) if (!warmed.has(name)) warmQueue.add(name);
  if (warming) return;
  warming = true;
  try {
    for (const name of warmQueue) {
      warmQueue.delete(name);
      const filePath = path.join(getAdminUploadsDir(), name);
      if (!fs.existsSync(filePath)) continue;
      try {
        for (const size of [240, 640] as const) await getUploadPreview(filePath, size);
        warmed.add(name);
      } catch (err) {
        logger.warn({ err, filename: name }, "Upload preview warm-up failed");
      }
    }
  } finally {
    warming = false;
  }
}
