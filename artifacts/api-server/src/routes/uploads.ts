import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import sharp from "sharp";
import { logger } from "../lib/logger";
import { getSecuritySettings } from "../lib/securitySettings";
import { requireAdmin } from "../lib/auth";
import { backupAdminUpload, restoreAdminUpload } from "../lib/adminUploadBackup";
import {
  ensureDataDirs,
  getAdminUploadsDir,
  getUploadsDir,
  isAdminUploadPath,
  hasPersistentStorage,
  uploadFilePathCandidates,
  uploadsDir,
} from "../lib/dataDir";
import { sniffImageFormat } from "../lib/imageSniff";
import { getUploadPreview, parsePreviewSize } from "../lib/uploadPreview";
import { moveToAdminUploads } from "../lib/uploadCleanup";

const router: IRouter = Router();

ensureDataDirs();
export { uploadsDir };

function wantsAdminStorage(req: Request): boolean {
  return req.query.scope === "admin";
}

function adminStorageGuard(req: Request, res: Response, next: NextFunction) {
  if (!wantsAdminStorage(req)) {
    next();
    return;
  }
  requireAdmin(req, res, next).catch(next);
}

const storage = multer.diskStorage({
  // Resolve on every upload so we never bake an ephemeral /app path at boot.
  destination: (req, _file, cb) => {
    try {
      ensureDataDirs();
      const dir = wantsAdminStorage(req) && req.user?.role === "admin"
        ? getAdminUploadsDir()
        : getUploadsDir();
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, getUploadsDir());
    }
  },
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const ext = path.extname(file.originalname);
    cb(null, `${unique}${ext}`);
  },
});

// This is a hard safety-net ceiling, not the real limit — multer's own limit
// is static (set once at process start) and can't read admin settings live.
// The actual admin-editable max (Settings → Security & Limits) is enforced
// below, after the file is on disk, where it can be re-read every request.
const HARD_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const upload = multer({
  storage,
  limits: { fileSize: HARD_MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    // Cheap first-pass filter. Phone pickers often send an empty MIME, HEIC,
    // or application/octet-stream — sharp inspects the real bytes later.
    const mime = String(file.mimetype || "").toLowerCase();
    const ext = path.extname(file.originalname || "").toLowerCase();
    const okMime = !mime || mime === "application/octet-stream" || mime.startsWith("image/");
    const okExt = [
      "", ".jpg", ".jpeg", ".jfif", ".png", ".webp", ".gif",
      ".heic", ".heif", ".avif", ".tif", ".tiff", ".bmp",
    ].includes(ext);
    if (okMime || okExt) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

function receiveImage(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    const code = (err as { code?: string }).code;
    if (code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ error: "File exceeds the maximum allowed size of 50MB." });
      return;
    }
    const message = err instanceof Error ? err.message : "Upload failed";
    res.status(400).json({ error: message });
  });
}

// Maps the format sharp actually detected from file bytes to a MIME type.
const SHARP_FORMAT_TO_MIME: Record<string, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heif: "image/heic",
  avif: "image/avif",
  tiff: "image/tiff",
  bmp: "image/bmp",
};

const FORMAT_EXT: Record<string, string> = {
  jpeg: ".jpg", png: ".png", webp: ".webp", gif: ".gif", tiff: ".tiff", bmp: ".bmp",
};

/**
 * Name a file we keep as-is after its real format. Phone pickers send names
 * with no extension, a wrong one, or characters the serve route rejects, and
 * such a file would upload fine but never display.
 */
function withSafeExtension(filePath: string, format: string): string {
  const ext = FORMAT_EXT[format];
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath).split(".")[0];
  const target = path.join(dir, `${stem}${ext ?? ".jpg"}`);
  if (target !== filePath) fs.renameSync(filePath, target);
  return target;
}

/** Source formats we convert to JPEG/PNG for the editor and print PDF. */
const CONVERTIBLE_FORMATS = new Set(Object.keys(SHARP_FORMAT_TO_MIME));

// Uploaded photos only need to look good on screen while editing and be
// sharp enough to print later; nothing in this app needs the original
// multi-megabyte phone-camera file. Capping the longest edge and
// re-encoding keeps disk usage (and later, PDF render time) sane.
// 21×28 cm @ 300 DPI needs ~2480×3307 — keep headroom so full-bleed never upscales.
const MAX_DIMENSION = 3400;
const JPEG_QUALITY = 88;
// JPEGs at/under print size and the client's compressed-size cap need no
// server re-encode (the browser already resized + encoded them at store
// time). Serving them directly also skips the serialized compression queue,
// which dominated album-submit latency on multi-photo orders.
const FAST_PATH_MAX_BYTES = 4 * 1024 * 1024;

type UploadMeta = {
  format?: string;
  width?: number;
  height?: number;
  hasAlpha?: boolean;
  orientation?: number;
};

/** Serialize sharp compress so multi-upload bursts don't spike Railway RAM. */
let compressChain: Promise<unknown> = Promise.resolve();
function withCompressLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = compressChain.then(fn, fn);
  compressChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function compressUpload(
  filePath: string,
  detectedFormat: string,
  preMeta?: UploadMeta,
): Promise<{ finalPath: string; width: number; height: number }> {
  // Fast path: already print-ready JPEG (client-compressed at store time).
  // EXIF orientation must already be baked in (orientation 1/absent) —
  // otherwise the rotate() below still needs to run. Anything else falls
  // through to the full serialized compression unchanged.
  if (detectedFormat === "jpeg" && (!preMeta || preMeta.format === "jpeg")) {
    try {
      const meta = preMeta ?? (await sharp(filePath, { failOn: "none" }).metadata());
      const w = meta.width || 0;
      const h = meta.height || 0;
      const orientOk = meta.orientation === undefined || meta.orientation === 1;
      const { size } = fs.statSync(filePath);
      if (
        !meta.hasAlpha
        && orientOk
        && w > 0 && h > 0
        && w <= MAX_DIMENSION && h <= MAX_DIMENSION
        && size <= FAST_PATH_MAX_BYTES
      ) {
        return { finalPath: withSafeExtension(filePath, "jpeg"), width: w, height: h };
      }
    } catch {
      /* fall through to full compression */
    }
  }
  return withCompressLock(async () => {
    const dir = path.dirname(filePath);
    const base = path.basename(filePath, path.extname(filePath));
    const image = sharp(filePath, { failOn: "none", sequentialRead: true }).rotate(); // auto-orient from EXIF, then strip it

    const metadata = await image.metadata();
    const hasAlpha = !!metadata.hasAlpha;
    const format = detectedFormat || metadata.format || "jpeg";

    // Photos → JPEG. Keep PNG only when transparency is required (stickers / art).
    // GIF without alpha stays as-is (animation). Everything else becomes JPEG.
    let outputExt = ".jpg";
    if (format === "gif" && !hasAlpha) {
      return {
        finalPath: withSafeExtension(filePath, "gif"),
        width: metadata.width || 0,
        height: metadata.height || 0,
      };
    }
    if (hasAlpha) outputExt = ".png";
    else outputExt = ".jpg";

    const outputPath = path.join(dir, `${base}${outputExt}`);
    const tmpPath = `${outputPath}.tmp`;

    let pipeline = image.resize({
      width: MAX_DIMENSION,
      height: MAX_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    });
    if (outputExt === ".png") {
      // Never palette-quantize PNGs. sharp's `quality` / palette path can flatten
      // or bake alpha into grey — bad for category icons and mini-template art.
      pipeline = pipeline.png({ compressionLevel: 9 });
    } else {
      pipeline = pipeline.jpeg({ quality: JPEG_QUALITY, mozjpeg: true, chromaSubsampling: "4:2:0" });
    }

    const info = await pipeline.toFile(tmpPath);

    // Only now remove the original and put the compressed file in its place —
    // if compression failed above, the original upload is left untouched.
    if (outputPath !== filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    fs.renameSync(tmpPath, outputPath);

    return { finalPath: outputPath, width: info.width, height: info.height };
  });
}

/** Block uploads onto ephemeral disk in production — otherwise Design Studio /
 *  category covers / album photos look fine until the next Railway build wipes them. */
function requirePersistentUploads(_req: Request, res: Response, next: NextFunction) {
  const deployed = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT);
  if (deployed && !hasPersistentStorage()) {
    logger.error(
      { uploadsDir: getUploadsDir() },
      "Rejecting upload: no persistent volume at /data",
    );
    res.status(503).json({
      error:
        "Photo storage is not mounted. On Railway → api-server → Volumes, attach a volume mounted at /data, then redeploy. Without it every new build deletes Design Studio and album photos.",
    });
    return;
  }
  next();
}

/** Admin images only count as saved once their database backup exists. */
async function ensureAdminBackup(filePath: string, res: Response): Promise<boolean> {
  if (!isAdminUploadPath(filePath)) return true;
  try {
    await backupAdminUpload(filePath);
    moveToAdminUploads([path.basename(filePath)]);
    return true;
  } catch (err) {
    logger.error({ err, filePath }, "Admin image backup failed — rejecting upload");
    fs.unlink(filePath, () => {});
    res.status(503).json({ error: "Could not save a backup of this image. Please try again." });
    return false;
  }
}

// POST /uploads/image
// Intentionally not behind requireAuth: the AI-album flow lets a visitor
// pick a category and upload photos before they've registered, so they
// don't have to redo that work after signing up. Uploaded files aren't
// tied to a user record here — they're only ever referenced by URL once
// attached to a project, at which point that project itself is auth-gated.
router.post(
  "/uploads/image",
  requirePersistentUploads,
  adminStorageGuard,
  receiveImage,
  async (req, res): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "No file uploaded" });
      return;
    }

    const settings = await getSecuritySettings();
    const maxBytes = settings.maxUploadFileSizeMb * 1024 * 1024;
    if (req.file.size > maxBytes) {
      fs.unlink(req.file.path, () => {});
      res.status(400).json({
        error: `File exceeds the maximum allowed size of ${settings.maxUploadFileSizeMb}MB.`,
      });
      return;
    }

    // Real content-type sniffing: trust file bytes, not the client MIME.
    // Saving Settings used to JSON-encode the allowlist; splitting that
    // string on commas made `image/jpeg` never match, so every photo failed.
    let detectedFormat: string | undefined;
    let detectedMime: string | undefined;
    let detectedMeta: UploadMeta | undefined;
    try {
      const metadata = await sharp(req.file.path, { failOn: "none" }).metadata();
      detectedFormat = metadata.format;
      detectedMeta = metadata;
      detectedMime = detectedFormat ? SHARP_FORMAT_TO_MIME[detectedFormat] : undefined;
    } catch {
      detectedFormat = undefined;
      detectedMime = undefined;
      detectedMeta = undefined;
    }
    if (!detectedFormat) {
      try {
        const head = Buffer.alloc(16);
        const fd = fs.openSync(req.file.path, "r");
        const n = fs.readSync(fd, head, 0, 16, 0);
        fs.closeSync(fd);
        detectedFormat = sniffImageFormat(head.subarray(0, n));
        detectedMime = detectedFormat ? SHARP_FORMAT_TO_MIME[detectedFormat] : undefined;
      } catch {
        /* keep undefined */
      }
    }
    if (!detectedFormat || !CONVERTIBLE_FORMATS.has(detectedFormat) || !detectedMime) {
      logger.warn(
        { size: req.file.size, mime: req.file.mimetype, name: req.file.originalname, detectedFormat },
        "Rejected upload: could not identify image bytes",
      );
      fs.unlink(req.file.path, () => {});
      res.status(400).json({ error: "This file is not a valid or allowed image type." });
      return;
    }

    try {
      const { finalPath, width, height } = await compressUpload(
        req.file.path,
        detectedFormat,
        detectedMeta,
      );
      const filename = path.basename(finalPath);
      if (!(await ensureAdminBackup(finalPath, res))) return;
      res.json({
        url: `/api/uploads/files/${filename}`,
        filename,
        width,
        height,
      });
    } catch (err) {
      logger.error({ err, format: detectedFormat }, "Image compression failed");
      if (detectedFormat === "heif" || detectedFormat === "avif") {
        fs.unlink(req.file.path, () => {});
        res.status(400).json({
          error: "This photo format needs conversion. Please try JPG, PNG, or WebP.",
        });
        return;
      }
      // Fall back to the untouched original rather than losing the upload.
      const keptPath = withSafeExtension(req.file.path, detectedFormat);
      const kept = path.basename(keptPath);
      if (!(await ensureAdminBackup(keptPath, res))) return;
      res.json({
        url: `/api/uploads/files/${kept}`,
        filename: kept,
        width: null,
        height: null,
      });
    }
  },
);

// Serve uploaded files
router.get("/uploads/files/:filename", async (req, res): Promise<void> => {
  const raw = Array.isArray(req.params.filename)
    ? req.params.filename[0]
    : req.params.filename;
  // Sanitize: only alphanumeric, dash, dot, underscore
  if (!/^[\w.\-]+$/.test(raw)) {
    res.status(400).json({ error: "Invalid filename" });
    return;
  }
  let filePath = uploadFilePathCandidates(raw).find((p) => {
    try {
      return fs.statSync(p).size > 0;
    } catch {
      return false;
    }
  });
  if (!filePath) {
    filePath = (await restoreAdminUpload(raw).catch((err) => {
      logger.warn({ err, filename: raw }, "Admin image restore failed");
      return null;
    })) ?? undefined;
  }
  if (!filePath) {
    // Never let a CDN or browser remember a miss.
    res.setHeader("Cache-Control", "no-store");
    res.status(404).json({ error: "File not found" });
    return;
  }
  const previewSize = parsePreviewSize(req.query.w);
  let served = filePath;
  // Only admin artwork is resized; customer photos keep their original file.
  let cacheControl = "public, max-age=31536000, immutable";
  if (previewSize && isAdminUploadPath(filePath)) {
    try {
      served = await getUploadPreview(filePath, previewSize);
    } catch (err) {
      logger.warn({ err, filename: raw, size: previewSize }, "Upload preview failed — serving original");
      cacheControl = "no-store";
    }
  } else if (previewSize) {
    // It may become admin artwork later, so do not pin the original forever.
    cacheControl = "public, max-age=86400";
  }
  // Filenames are content-addressed (timestamp + random suffix) and never
  // reused for different content, so it's safe to cache these aggressively.
  res.setHeader("Cache-Control", cacheControl);
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.sendFile(served);
});

export default router;
