import fs from "fs";
import path from "path";
import { pool } from "@workspace/db-tsconfig";
import { getAdminUploadsDir, uploadFilePathCandidates } from "./dataDir";
import { logger } from "./logger";

const SAFE_NAME = /^[\w.\-]+$/;

function isBackupName(name: string): boolean {
  return SAFE_NAME.test(name) && !name.includes(".tmp") && !name.startsWith(".");
}

function onDisk(name: string): string | undefined {
  return uploadFilePathCandidates(name).find((p) => {
    try {
      const st = fs.statSync(p);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  });
}

/** Store a copy of one admin image in Postgres. Filenames are never reused. */
export async function backupAdminUpload(filePath: string): Promise<void> {
  const filename = path.basename(filePath);
  if (!isBackupName(filename)) throw new Error(`Invalid admin upload name: ${filename}`);
  const data = await fs.promises.readFile(filePath);
  if (!data.length) throw new Error(`Empty admin upload: ${filename}`);
  await pool.query(
    `INSERT INTO admin_upload_backups (filename, data, size) VALUES ($1, $2, $3)
     ON CONFLICT (filename) DO NOTHING`,
    [filename, data, data.length],
  );
  unknownUntil.delete(filename);
}

const restoring = new Map<string, Promise<string | null>>();
const unknownUntil = new Map<string, number>();

/** Write a backed-up admin image back to disk. Returns its path, or null if unknown. */
export function restoreAdminUpload(filename: string): Promise<string | null> {
  if (!isBackupName(filename)) return Promise.resolve(null);
  if ((unknownUntil.get(filename) ?? 0) > Date.now()) return Promise.resolve(null);
  const pending = restoring.get(filename);
  if (pending) return pending;
  const job = (async () => {
    const existing = onDisk(filename);
    if (existing) return existing;
    const { rows } = await pool.query<{ data: Buffer }>(
      "SELECT data FROM admin_upload_backups WHERE filename = $1",
      [filename],
    );
    const data = rows[0]?.data;
    if (!data?.length) {
      if (unknownUntil.size > 2000) unknownUntil.clear();
      unknownUntil.set(filename, Date.now() + 60_000);
      return null;
    }
    const dir = getAdminUploadsDir();
    await fs.promises.mkdir(dir, { recursive: true });
    const target = path.join(dir, filename);
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
    try {
      await fs.promises.writeFile(tmp, data);
      await fs.promises.rename(tmp, target);
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw err;
    }
    logger.warn({ filename }, "Restored missing admin image from database backup");
    return target;
  })().finally(() => restoring.delete(filename));
  restoring.set(filename, job);
  return job;
}

/** Which of these files have an admin backup. */
export async function backedUpAdminUploads(filenames: string[]): Promise<Set<string>> {
  if (!filenames.length) return new Set();
  const { rows } = await pool.query<{ filename: string }>(
    "SELECT filename FROM admin_upload_backups WHERE filename = ANY($1::text[])",
    [filenames],
  );
  return new Set(rows.map((r) => r.filename));
}

export async function restoreMissingAdminUploads(filenames: Iterable<string>): Promise<void> {
  const missing = [...new Set(filenames)].filter((name) => isBackupName(name) && !onDisk(name));
  if (!missing.length) return;
  let known: string[];
  try {
    const { rows } = await pool.query<{ filename: string }>(
      "SELECT filename FROM admin_upload_backups WHERE filename = ANY($1::text[])",
      [missing],
    );
    known = rows.map((r) => r.filename);
  } catch (err) {
    logger.warn({ err }, "Admin image restore lookup failed");
    return;
  }
  for (const name of known) {
    try {
      await restoreAdminUpload(name);
    } catch (err) {
      logger.warn({ err, filename: name }, "Admin image restore failed");
    }
  }
}

/** Back up admin files missing from Postgres and restore files missing from disk. */
export async function syncAdminUploadBackups(
  referenced: Iterable<string>,
): Promise<{ backedUp: number; restored: number }> {
  const { rows } = await pool.query<{ filename: string }>("SELECT filename FROM admin_upload_backups");
  const saved = new Set(rows.map((r) => r.filename));

  // Only referenced files: an upload still being written is never referenced yet.
  let backedUp = 0;
  for (const name of referenced) {
    if (!isBackupName(name) || saved.has(name)) continue;
    const filePath = onDisk(name);
    if (!filePath) continue;
    try {
      await backupAdminUpload(filePath);
      backedUp += 1;
    } catch (err) {
      logger.warn({ err, filename: name }, "Admin image backup failed");
    }
  }

  let restored = 0;
  for (const name of saved) {
    if (onDisk(name)) continue;
    try {
      if (await restoreAdminUpload(name)) restored += 1;
    } catch (err) {
      logger.warn({ err, filename: name }, "Admin image restore failed");
    }
  }
  if (backedUp || restored) logger.info({ backedUp, restored }, "Admin image backups synced");
  return { backedUp, restored };
}
