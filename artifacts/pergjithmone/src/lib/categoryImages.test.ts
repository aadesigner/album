import { describe, it, expect } from "vitest";
import {
  getCategoryImage,
  getCatalogCover,
  resolvePublicImageSrc,
  isUnusableCoverSrc,
  CAT_IMG_BY_SLUG,
  DEFAULT_CATEGORIES,
  dedupeMergedCategories,
} from "./categoryImages";

describe("resolvePublicImageSrc", () => {
  it("turns localhost upload URLs into same-origin paths for phones", () => {
    expect(resolvePublicImageSrc("http://localhost:8787/api/uploads/files/a.jpg")).toBe(
      "/api/uploads/files/a.jpg",
    );
    expect(resolvePublicImageSrc("http://127.0.0.1:4173/api/uploads/files/a.jpg")).toBe(
      "/api/uploads/files/a.jpg",
    );
  });

  it("prefixes legacy /uploads paths with /api", () => {
    expect(resolvePublicImageSrc("/uploads/files/a.jpg")).toBe("/api/uploads/files/a.jpg");
  });

  it("keeps relative API urls and upgrades http remotes", () => {
    expect(resolvePublicImageSrc("/api/uploads/files/a.jpg")).toBe("/api/uploads/files/a.jpg");
    expect(resolvePublicImageSrc("http://cdn.example.com/a.jpg")).toBe(
      "https://cdn.example.com/a.jpg",
    );
  });

  it("adds a jpeg hint to Unsplash urls", () => {
    const out = resolvePublicImageSrc("https://images.unsplash.com/photo-x?w=700");
    expect(out).toContain("fm=jpg");
    expect(out).toContain("images.unsplash.com");
  });
});

describe("isUnusableCoverSrc", () => {
  it("rejects localhost and blob urls that phones cannot load", () => {
    expect(isUnusableCoverSrc("http://localhost:8787/api/uploads/files/a.jpg")).toBe(true);
    expect(isUnusableCoverSrc("blob:https://x/1")).toBe(true);
    expect(isUnusableCoverSrc("/api/uploads/files/a.jpg")).toBe(false);
  });
});

describe("merged Miqësi & Festa category", () => {
  it("seeds exactly one miqesi category and no festash", () => {
    const slugs = DEFAULT_CATEGORIES.map((c) => c.slug);
    expect(slugs).toContain("miqesi");
    expect(slugs).not.toContain("festash");
    const merged = DEFAULT_CATEGORIES.find((c) => c.slug === "miqesi");
    expect(merged?.nameAl).toBe("Miqësi & Festa");
    expect(merged?.nameEn).toBe("Friendship & Celebrations");
  });

  it("serves the same cover/spine for legacy festash slugs", () => {
    expect(CAT_IMG_BY_SLUG.festash).toBe(CAT_IMG_BY_SLUG.miqesi);
    expect(getCategoryImage("Festash", null, "festash")).toBe(getCategoryImage("Miqësi & Festa", null, "miqesi"));
  });

  it("dedupes a stale API list that still contains both rows", () => {
    const stale = [
      { id: 1, slug: "dasme", nameAl: "Dasmë", nameEn: "Wedding" },
      { id: 5, slug: "miqesi", nameAl: "Miqësi", nameEn: "Friendship" },
      { id: 6, slug: "festash", nameAl: "Festash", nameEn: "Celebrations" },
    ];
    expect(dedupeMergedCategories(stale).map((c) => c.id)).toEqual([1, 5]);
    // A lone festash row (miqesi deleted by admin) is kept, not dropped.
    expect(dedupeMergedCategories([stale[2]]).map((c) => c.id)).toEqual([6]);
    expect(dedupeMergedCategories([])).toEqual([]);
    expect(dedupeMergedCategories(null)).toEqual([]);
  });
});

describe("getCategoryImage", () => {
  it("prefers a stored cover, then slug, then name", () => {
    expect(getCategoryImage("Dasmë", "/api/uploads/files/x.jpg", "dasme")).toBe(
      "/api/uploads/files/x.jpg",
    );
    expect(getCategoryImage("Dasmë", "http://localhost:8787/api/uploads/files/x.jpg", "dasme")).toBe(
      "/api/uploads/files/x.jpg",
    );
    expect(getCategoryImage("Dasmë", null, "dasme")).toBe(getCatalogCover("Dasmë", "dasme"));
    expect(getCatalogCover("Dasmë", "dasme")).toContain("/designs/");
    expect(CAT_IMG_BY_SLUG.dasme).toContain("wedding-spin");
    expect(getCategoryImage("Dasmë", "https://images.unsplash.com/photo-x", "dasme")).toBe(
      getCatalogCover("Dasmë", "dasme"),
    );
  });
});
