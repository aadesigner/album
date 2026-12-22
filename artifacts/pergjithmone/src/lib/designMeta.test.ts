import { describe, it, expect } from "vitest";
import {
  resolveDesignCategory,
  resolveDesignCategoryFromQuery,
  matchDbCategory,
} from "./designMeta";

const CATS = [
  { id: 1, slug: "dasme", nameAl: "Dasmë", nameEn: "Wedding" },
  { id: 2, slug: "udhetime", nameAl: "Udhëtime", nameEn: "Travel" },
];

const DESIGNS = [
  { id: "cream-names", category: "Wedding" },
  { id: "paris-pink", category: "Travel" },
  { id: "party-nights", category: "Celebration" },
];

describe("resolveDesignCategoryFromQuery", () => {
  it("maps homepage Dasmë slug dasme → Wedding", () => {
    expect(resolveDesignCategoryFromQuery("dasme", null, DESIGNS)).toBe("Wedding");
  });

  it("maps dasma / Dasmë aliases → Wedding", () => {
    expect(resolveDesignCategoryFromQuery("dasma", null, DESIGNS)).toBe("Wedding");
    expect(resolveDesignCategoryFromQuery("Dasmë", null, DESIGNS)).toBe("Wedding");
  });

  it("uses the design id when the DB slug is missing", () => {
    expect(resolveDesignCategoryFromQuery("", "cream-names", DESIGNS)).toBe("Wedding");
  });

  it("merges Festash/Celebration into the one Friendship pool", () => {
    expect(resolveDesignCategoryFromQuery("festash", null, DESIGNS)).toBe("Friendship");
    expect(resolveDesignCategoryFromQuery("Festash", null, DESIGNS)).toBe("Friendship");
    expect(resolveDesignCategoryFromQuery("miqesi", null, DESIGNS)).toBe("Friendship");
    expect(resolveDesignCategoryFromQuery("ditelindje", null, DESIGNS)).toBe("Friendship");
    // Legacy admin design saved under category 'Celebration' resolves merged.
    expect(resolveDesignCategoryFromQuery("", "party-nights", DESIGNS)).toBe("Friendship");
  });
});

describe("matchDbCategory", () => {
  it("matches dasme even when comparing against Dasmë", () => {
    expect(matchDbCategory(CATS, "dasme")?.id).toBe(1);
    expect(matchDbCategory(CATS, "dasma")?.id).toBe(1);
  });

  it("matches from a design catalog key when the slug is unknown", () => {
    expect(matchDbCategory(CATS, "nope", "Wedding")?.id).toBe(1);
  });
});

describe("matchDbCategory with Birthday listed before Miqësi & Festa", () => {
  const rows = [
    { id: 4, slug: "ditelindje", nameAl: "Ditëlindje", nameEn: "Birthday" },
    { id: 5, slug: "miqesi", nameAl: "Miqësi & Festa", nameEn: "Friendship & Celebrations" },
  ];
  it("opens the category that was asked for", () => {
    expect(matchDbCategory(rows, "miqesi", "Friendship")?.id).toBe(5);
    expect(matchDbCategory(rows, "ditelindje", "Friendship")?.id).toBe(4);
  });
  it("sends old festash links and friendship designs to the merged category", () => {
    expect(matchDbCategory(rows, "festash", "Friendship")?.id).toBe(5);
    expect(matchDbCategory(rows, "", "Friendship")?.id).toBe(5);
  });
});

describe("resolveDesignCategory", () => {
  it("reads slug, Albanian, or English", () => {
    expect(resolveDesignCategory(CATS[0])).toBe("Wedding");
    expect(resolveDesignCategory({ nameAl: "Dasmë" })).toBe("Wedding");
    expect(resolveDesignCategory({ nameEn: "Wedding" })).toBe("Wedding");
  });

  it("maps Miqësi, Festash and the merged name to one category", () => {
    expect(resolveDesignCategory({ slug: "miqesi", nameAl: "Miqësi & Festa", nameEn: "Friendship & Celebrations" })).toBe("Friendship");
    expect(resolveDesignCategory({ slug: "festash", nameAl: "Festash", nameEn: "Celebrations" })).toBe("Friendship");
    expect(resolveDesignCategory({ nameAl: "Festash" })).toBe("Friendship");
    expect(resolveDesignCategory({ nameEn: "Celebration" })).toBe("Friendship");
  });

  it("matches a legacy festash DB row for the merged miqesi category", () => {
    const legacy = [{ id: 7, slug: "festash", nameAl: "Festash", nameEn: "Celebrations" }];
    expect(matchDbCategory(legacy, "miqesi")?.id).toBe(7);
    expect(matchDbCategory(legacy, "miqesi", "Celebration")?.id).toBe(7);
  });

  it("maps Love / Dashuri admin renames to Wedding styles", () => {
    expect(resolveDesignCategory({ slug: "love", nameEn: "Love", nameAl: "Dashuri" })).toBe("Wedding");
    expect(resolveDesignCategory({ nameEn: "Love" })).toBe("Wedding");
    expect(resolveDesignCategory({ nameAl: "Dashuri" })).toBe("Wedding");
    expect(resolveDesignCategory({ nameEn: "Our Love Story" })).toBe("Wedding");
    expect(resolveDesignCategoryFromQuery("love", null, DESIGNS)).toBe("Wedding");
  });
});
