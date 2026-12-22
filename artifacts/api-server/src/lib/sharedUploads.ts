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
import { deleteUploadFiles, filterUnreferencedUploads } from "./uploadCleanup";

const HAS_UPLOAD = "%uploads/files/%";

/** Every stored text that may point at an upload, except the given albums' own pages. */
async function otherUploadReferences(exceptProjectIds: number[]): Promise<Array<string | null>> {
  const [settings, categories, subcategories, templates, layouts, pages] = await Promise.all([
    // Icons, Design Studio covers, wallpapers, homepage images.
    db.select({ v: appSettingsTable.value }).from(appSettingsTable)
      .where(like(appSettingsTable.value, HAS_UPLOAD)),
    db.select({ v: categoriesTable.coverImage }).from(categoriesTable),
    db.select({ v: subcategoriesTable.previewImage }).from(subcategoriesTable),
    db.select({ v: templatesTable.coverImageUrl, b: templatesTable.backCoverImageUrl }).from(templatesTable),
    db.select({ v: layoutsTable.gridDefinitionJson, b: layoutsTable.previewIcon }).from(layoutsTable),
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
  return [
    ...[...settings, ...categories, ...subcategories, ...pages].map((r) => r.v),
    ...[...templates, ...layouts].flatMap((r) => [r.v, r.b]),
  ];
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
  return deleteUploadFiles(filterUnreferencedUploads(filenames, references));
}
