import fs from "fs";
import { restoreMissingAdminUploads } from "./adminUploadBackup";
import { uploadFilePathCandidates } from "./dataDir";
import { extractUploadFilenamesFromText } from "./uploadCleanup";

function uploadExists(filename: string): boolean {
  return uploadFilePathCandidates(filename).some((p) => {
    try {
      return fs.statSync(p).size > 0;
    } catch {
      return false;
    }
  });
}

/**
 * Public catalog cover. If the stored upload is gone and cannot be restored,
 * return null so the site can paint the built-in category photo immediately
 * instead of waiting on a 404.
 */
export async function publicCoverImage(cover: string | null | undefined): Promise<string | null> {
  const raw = String(cover || "").trim();
  if (!raw) return null;
  const names = extractUploadFilenamesFromText(raw);
  if (!names.length) return raw;
  if (names.every(uploadExists)) return raw;
  await restoreMissingAdminUploads(names);
  return names.every(uploadExists) ? raw : null;
}
