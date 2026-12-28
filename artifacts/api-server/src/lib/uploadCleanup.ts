import fs from "fs";
import path from "path";
import { getAdminUploadsDir, getUploadsDir, isAdminUploadPath, uploadFilePathCandidates } from "./dataDir";
import { logger } from "./logger";

const UPLOAD_FILE_RE = /\/(?:api\/)?uploads\/files\/([\w.\-]+)/gi;

/** Pull upload filenames referenced in page/content JSON strings. */
export function extractUploadFilenamesFromText(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  const re = new RegExp(UPLOAD_FILE_RE.source, "gi");
  while ((m = re.exec(text)) !== null) {
    const name = m[1];
    if (name && /^[\w.\-]+$/.test(name)) found.add(name);
  }
  return [...found];
}

export function extractUploadFilenamesFromPages(
  pages: Array<{ contentJson?: string | null }>,
): string[] {
  const found = new Set<string>();
  for (const p of pages) {
    for (const name of extractUploadFilenamesFromText(String(p.contentJson || ""))) {
      found.add(name);
    }
  }
  return [...found];
}

const DEVICE_ONLY_SRC = /"(?:src|coverImage|previewImage|coverImageUrl|backCoverImageUrl|previewIcon|image|imageUrl|url|photo|thumbPhoto)\\?"\s*:\s*\\?"(?:blob:|local-photo:|file:)/i;

/** True when admin content would save an image that only exists in one browser. */
export function hasDeviceOnlyImage(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  return DEVICE_ONLY_SRC.test(JSON.stringify(body));
}

/** Names from `filenames` that none of the given stored texts point at. */
export function filterUnreferencedUploads(
  filenames: string[],
  references: Iterable<string | null | undefined>,
): string[] {
  const used = new Set<string>();
  for (const text of references) {
    for (const name of extractUploadFilenamesFromText(String(text || ""))) used.add(name);
  }
  return filenames.filter((name) => !used.has(name));
}

/**
 * Delete uploaded image files from disk (best-effort). For album photos use
 * deleteAlbumUploadFiles, which protects files shared with the rest of the site.
 */
export function deleteUploadFiles(filenames: string[]): number {
  let removed = 0;
  for (const name of filenames) {
    if (!/^[\w.\-]+$/.test(name)) continue;
    if (uploadFilePathCandidates(name).some((p) => isAdminUploadPath(p) && fs.existsSync(p))) continue;
    for (const filePath of uploadFilePathCandidates(name)) {
      if (isAdminUploadPath(filePath)) continue;
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          removed += 1;
        }
      } catch (err) {
        logger.warn({ err, filePath }, "Failed to delete upload file");
      }
    }
  }
  return removed;
}

function fileSize(filePath: string): number {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

/** Make `target` hold the same bytes as `source`, leaving `source` untouched. */
function linkOrCopy(source: string, target: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  try {
    try {
      // A hard link takes no extra disk space.
      fs.linkSync(source, tmp);
    } catch {
      fs.copyFileSync(source, tmp);
    }
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * Put admin artwork into the protected admin-uploads folder. The file also
 * stays in uploads/, so an older build after a rollback still finds it.
 */
export function moveToAdminUploads(filenames: Iterable<string>): number {
  const dir = getAdminUploadsDir();
  const uploads = getUploadsDir();
  let protectedCount = 0;
  for (const name of filenames) {
    if (!/^[\w.\-]+$/.test(name)) continue;
    const target = path.join(dir, name);
    const legacy = path.join(uploads, name);
    try {
      if (!fileSize(target)) {
        const source = uploadFilePathCandidates(name).find((p) => p !== target && fileSize(p) > 0);
        if (!source) continue;
        linkOrCopy(source, target);
        protectedCount += 1;
      }
      if (!fileSize(legacy)) linkOrCopy(target, legacy);
    } catch (err) {
      logger.warn({ err, filename: name }, "Failed to protect admin upload");
    }
  }
  return protectedCount;
}

/** Wipe every file in the uploads directory (user photos). Returns count. */
export function clearAllUploadFiles(): number {
  let removed = 0;
  try {
    const dir = getUploadsDir();
    if (!fs.existsSync(dir)) return 0;
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      if (fs.existsSync(path.join(getAdminUploadsDir(), name))) continue;
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch (err) {
        logger.warn({ err, full }, "Failed to clear upload file");
      }
    }
  } catch (err) {
    logger.error({ err }, "clearAllUploadFiles failed");
  }
  return removed;
}
