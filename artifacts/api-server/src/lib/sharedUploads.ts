import { and, eq, isNull, like, notInArray } from "drizzle-orm";
import {
  db,
  appSettingsTable,
  categoriesTable,
  layoutsTable,
  projectPagesTable,
  projectsTable,
  subcategoriesTable,
  templatesTable,
} from "@workspace/db-tsconfig";
import { backedUpAdminUploads, syncAdminUploadBackups } from "./adminUploadBackup";
import { logger } from "./logger";
import { warmUploadPreviews } from "./uploadPreview";
import {
  deleteUploadFiles,
  extractUploadFilenamesFromText,
  filterUnreferencedUploads,
  moveToAdminUploads,
} from "./uploadCleanup";

const HAS_UPLOAD = "%uploads/files/%";

/** Admin-owned content that may point at an upload. */
async function adminUploadReferences(): Promise<Array<string | null>> {
  const [settings, categories, subcategories, templates, layouts] = await Promise.all([
    // Icons, Design Studio covers, wallpapers, homepage images.
    db.select({ v: appSettingsTable.value }).from(appSettingsTable)
      .where(like(appSettingsTable.value, HAS_UPLOAD)),
    db.select({ v: categoriesTable.coverImage }).from(categoriesTable),
    db.select({ v: subcategoriesTable.previewImage }).from(subcategoriesTable),
    db.select({ v: templatesTable.coverImageUrl, b: templatesTable.backCoverImageUrl }).from(templatesTable),
    db.select({ v: layoutsTable.gridDefinitionJson, b: layoutsTable.previewIcon }).from(layoutsTable),
  ]);
  return [
    ...[...settings, ...categories, ...subcategories].map((r) => r.v),
    ...[...templates, ...layouts].flatMap((r) => [r.v, r.b]),
  ];
}

function referencedNames(references: Array<string | null>): Set<string> {
  const names = new Set<string>();
  for (const text of references) {
    for (const name of extractUploadFilenamesFromText(String(text || ""))) names.add(name);
  }
  return names;
}

function protectReferences(references: Array<string | null>): number {
  const moved = moveToAdminUploads(referencedNames(references));
  if (moved) logger.info({ moved }, "Protected admin images");
  return moved;
}

let protecting: Promise<number> | null = null;
let protectAgain = false;

/** Put every image used by admin content into the protected admin folder. */
export function protectAdminUploads(): Promise<number> {
  if (protecting) {
    protectAgain = true;
    return protecting;
  }
  protecting = (async () => {
    let total = 0;
    do {
      protectAgain = false;
      const references = await adminUploadReferences();
      total += protectReferences(references);
      const names = referencedNames(references);
      const { restored } = await syncAdminUploadBackups(names);
      if (restored) moveToAdminUploads(names);
      void warmUploadPreviews(names).catch((err) => logger.warn({ err }, "Preview warm-up failed"));
    } while (protectAgain);
    return total;
  })().finally(() => {
    protecting = null;
  });
  return protecting;
}

let scheduled: ReturnType<typeof setTimeout> | null = null;

/** Run protection shortly after a burst of admin saves. */
export function scheduleAdminUploadProtection(): void {
  if (scheduled) return;
  scheduled = setTimeout(() => {
    scheduled = null;
    void protectAdminUploads().catch((err) => logger.warn({ err }, "Admin upload protection failed"));
  }, 2000);
  scheduled.unref?.();
}

/** Keep admin images protected and backed up, retrying after transient failures. */
export function startAdminUploadProtection(): void {
  const run = () => {
    void protectAdminUploads().catch((err) => logger.error({ err }, "Admin upload protection failed"));
  };
  run();
  setInterval(run, 30 * 60 * 1000).unref?.();
}

/** Every stored text that may point at an upload, except the given albums' own pages. */
async function otherUploadReferences(exceptProjectIds: number[]): Promise<Array<string | null>> {
  const [admin, pages] = await Promise.all([
    adminUploadReferences(),
    db.select({ v: projectPagesTable.contentJson })
      .from(projectPagesTable)
      .innerJoin(projectsTable, eq(projectPagesTable.projectId, projectsTable.id))
      .where(and(
        // Albums whose photos were already wiped no longer keep files alive.
        isNull(projectsTable.printAssetsWipedAt),
        like(projectPagesTable.contentJson, HAS_UPLOAD),
        exceptProjectIds.length ? notInArray(projectPagesTable.projectId, exceptProjectIds) : undefined,
      )),
  ]);
  protectReferences(admin);
  return [...admin, ...pages.map((r) => r.v)];
}

/**
 * Delete an album's upload files, but never one that something else still uses.
 * Album pages reference admin icons and design images by the same
 * /api/uploads/files URL as customer photos, so deleting by album alone broke
 * those images for every customer. If the check fails this throws before
 * deleting anything, so callers can stop or retry.
 */
export async function deleteAlbumUploadFiles(
  filenames: string[],
  exceptProjectIds: number[],
): Promise<number> {
  if (!filenames.length) return 0;
  const references = await otherUploadReferences(exceptProjectIds);
  const unused = filterUnreferencedUploads(filenames, references);
  if (!unused.length) return 0;
  const backedUp = await backedUpAdminUploads(unused);
  return deleteUploadFiles(unused.filter((name) => !backedUp.has(name)));
}
