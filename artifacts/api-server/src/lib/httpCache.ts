import type { Response } from "express";

/** Public catalog GETs — short browser cache so repeat visits skip a round trip. */
export function setPublicCatalogCache(res: Response): void {
  res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
}

/**
 * Browser keeps a copy but checks it on every load (a tiny 304 when nothing
 * changed), so admin edits reach customers on their next visit.
 */
export function setRevalidateCache(res: Response): void {
  res.setHeader("Cache-Control", "no-cache");
}

/** Admin-edited catalogs (layouts) must show up as soon as they are saved. */
export function setNoStoreCache(res: Response): void {
  res.setHeader("Cache-Control", "no-store");
}
