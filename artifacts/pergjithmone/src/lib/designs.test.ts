import { describe, it, expect } from "vitest";
import {
  getCanvasHeight,
  scaleElementsToCanvas,
  fitDesignToCanvas,
  unfitDesignFromCanvas,
  elementsWithCoverWallpaper,
  wallpaperSrc,
  DESIGN_H,
  DESIGN_W,
  normalizeOverride,
  designFrontElements,
  designBackElements,
  designCatalogFace,
  buildDesignCatalog,
  parseCustomDesigns,
  parseDesignDisplay,
  applyDesignDisplay,
  sortDesignsByPriority,
  withCategoryDesignOrder,
  withDesignDisplayMeta,
  applyDesignOverrides,
  restoreCoverGraphics,
  omittedLandmarkSrcs,
  sanitizeImageBlend,
  coverImageBlend,
  applyBlackAsAlpha,
  konvaOpacity,
  clampElementPos,
  boundBoxToPage,
  clampKonvaDragAbs,
  sanitizeElementPos,
  blankCoverElements,
  staticBackCoverElements,
  reorderLayerByVisualIndex,
  DESIGNS,
  TRAVEL_LAYOUT_REV,
  fitAddedTextFrame,
} from "./designs";

// ── getCanvasHeight ────────────────────────────────────────────────────────────

describe("getCanvasHeight", () => {
  it("returns 600 for a square book (21×21 cm)", () => {
    // DESIGN_W=600, 600 * (21/21) = 600
    expect(getCanvasHeight(21, 21)).toBe(600);
  });

  it("returns 800 for the standard 3:4 portrait book (21×28 cm)", () => {
    // 600 * (28/21) = 800
    expect(getCanvasHeight(21, 28)).toBe(800);
  });

  it("returns 400 for a landscape book (21×14 cm)", () => {
    // 600 * (14/21) = 400
    expect(getCanvasHeight(21, 14)).toBe(400);
  });

  it("returns DESIGN_H when width is zero (guard)", () => {
    expect(getCanvasHeight(0, 28)).toBe(DESIGN_H);
  });

  it("returns DESIGN_H when height is zero (guard)", () => {
    expect(getCanvasHeight(21, 0)).toBe(DESIGN_H);
  });

  it("returns DESIGN_H when dimensions are null/undefined (guard)", () => {
    expect(getCanvasHeight(null, null)).toBe(DESIGN_H);
    expect(getCanvasHeight(undefined, undefined)).toBe(DESIGN_H);
  });
});

// ── scaleElementsToCanvas ─────────────────────────────────────────────────────

describe("scaleElementsToCanvas", () => {
  it("is a no-op (same reference) when canvasH equals DESIGN_H", () => {
    const els = [{ y: 100, h: 200 }];
    const result = scaleElementsToCanvas(els, DESIGN_H);
    expect(result).toBe(els);
  });

  it("scales y and h proportionally when projecting 800→600", () => {
    // Elements authored at the reference DESIGN_H (800) for a square book canvasH (600)
    const k = 600 / 800; // 0.75
    const els = [{ y: 400, h: 200 }];
    const [out] = scaleElementsToCanvas(els, 600);
    expect(out.y).toBeCloseTo(400 * k);
    expect(out.h).toBeCloseTo(200 * k);
  });

  it("leaves x, w, and width-relative props untouched", () => {
    type El = { y: number; h: number; x: number; w: number; fontSize: number };
    const els: El[] = [{ y: 200, h: 300, x: 50, w: 400, fontSize: 24 }];
    const [out] = scaleElementsToCanvas(els, 600);
    expect(out.x).toBe(50);
    expect(out.w).toBe(400);
    expect(out.fontSize).toBe(24);
  });

  it("scales elements correctly for a tall book (21×42 cm → canvasH=1200)", () => {
    // 600 * (42/21) = 1200
    const canvasH = getCanvasHeight(21, 42);
    expect(canvasH).toBe(1200);
    const k = 1200 / DESIGN_H; // 1.5
    const els = [{ y: 100, h: 100 }];
    const [out] = scaleElementsToCanvas(els, canvasH);
    expect(out.y).toBeCloseTo(100 * k);
    expect(out.h).toBeCloseTo(100 * k);
  });

  it("does not mutate the original elements", () => {
    const original = { y: 200, h: 100 };
    const els = [original];
    scaleElementsToCanvas(els, 600);
    // Original object must be unchanged
    expect(original.y).toBe(200);
    expect(original.h).toBe(100);
  });
});

describe("fitDesignToCanvas", () => {
  it("is a no-op transform on 3:4 besides pinning the background", () => {
    const els = [
      { type: "background", x: 10, y: 10, w: 100, h: 100 },
      { type: "text", x: 80, y: 200, w: 400, h: 60, fontSize: 32 },
    ];
    const out = fitDesignToCanvas(els, DESIGN_H);
    expect(out[0]).toMatchObject({ x: 0, y: 0, w: DESIGN_W, h: DESIGN_H });
    expect(out[1]).toMatchObject({ x: 80, y: 200, w: 400, h: 60, fontSize: 32 });
  });

  it("contain-fits a 3:4 cover onto the square album without cropping", () => {
    const squareH = getCanvasHeight(21, 21);
    expect(squareH).toBe(600);
    const k = 600 / 800;
    const els = [
      { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H },
      { type: "image", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H },
      { type: "text", x: 40, y: 720, w: 520, h: 50, fontSize: 40 },
    ];
    const out = fitDesignToCanvas(els, squareH);
    expect(out[0]).toMatchObject({ x: 0, y: 0, w: DESIGN_W, h: squareH });
    expect(out[1].w).toBeCloseTo(DESIGN_W * k);
    expect(out[1].h).toBeCloseTo(DESIGN_H * k);
    expect(out[1].x).toBeCloseTo((DESIGN_W - DESIGN_W * k) / 2);
    expect(out[1].y).toBeCloseTo(0);
    expect(out[2].y + out[2].h).toBeLessThanOrEqual(squareH + 0.01);
    expect(out[2].fontSize).toBeCloseTo(40 * k);
  });

  it("round-trips through a square canvas", () => {
    const squareH = getCanvasHeight(21, 21);
    const els = [
      { type: "text", x: 80, y: 200, w: 400, h: 60, fontSize: 32 },
    ];
    const back = unfitDesignFromCanvas(fitDesignToCanvas(els, squareH), squareH);
    expect(back[0].x).toBeCloseTo(80);
    expect(back[0].y).toBeCloseTo(200);
    expect(back[0].w).toBeCloseTo(400);
    expect(back[0].h).toBeCloseTo(60);
    expect(back[0].fontSize).toBeCloseTo(32);
  });
});

describe("elementsWithCoverWallpaper", () => {
  it("is a no-op without thumbPhoto", () => {
    const els = [{ type: "background" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#111" }];
    expect(elementsWithCoverWallpaper(els)).toBe(els);
  });

  it("bakes wallpaper into background only — never duplicates into placeholders", () => {
    const thumb = "https://images.unsplash.com/photo-x?w=400&q=85&fit=crop";
    const els = [
      { type: "background" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#111", bgGradientFrom: "#000", bgGradientTo: "#fff" },
      { type: "placeholder" as const, x: 10, y: 10, w: 100, h: 100, rotation: 0 },
      { type: "text" as const, x: 0, y: 0, w: 100, h: 40, rotation: 0, text: "Hi" },
    ];
    const out = elementsWithCoverWallpaper(els, thumb);
    expect(out[0].type).toBe("background");
    expect(out[0].src).toBe(wallpaperSrc(thumb));
    expect(out[0].bgGradientFrom).toBeUndefined();
    expect(out[1].type).toBe("placeholder");
    expect(out[1].src).toBeUndefined();
    expect(out[2].type).toBe("text");
  });
});

describe("front/back design helpers", () => {
  it("normalizes legacy DE[] overrides to both sides", () => {
    const els = blankCoverElements("A");
    const norm = normalizeOverride(els);
    expect(norm?.frontElements).toEqual(els);
    expect(norm?.backElements).toEqual(els);
  });

  it("normalizes explicit front/back override objects", () => {
    const front = blankCoverElements("F");
    const back = blankCoverElements("B");
    const norm = normalizeOverride({ frontElements: front, backElements: back });
    expect(norm?.frontElements).toEqual(front);
    expect(norm?.backElements).toEqual(back);
  });

  it("falls back backElements to front when unset for text-only covers", () => {
    const d = DESIGNS[0];
    expect(designBackElements(d)).toEqual(designFrontElements(d));
  });

  it("uses a static full-color plate for photo/city backs when backElements is unset", () => {
    const d = DESIGNS.find((x) => x.id === "vienna")!;
    expect(Array.isArray(d.backElements)).toBe(true);
    const back = designBackElements(d);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ type: "background", bgColor: "#2A2038" });
    expect(back.some((e) => e.type === "image" || e.type === "shape")).toBe(false);
  });

  it("staticBackCoverElements picks the front brand color", () => {
    const d = DESIGNS.find((x) => x.id === "london")!;
    expect(staticBackCoverElements(d)[0].bgColor).toBe("#1B2A4A");
  });

  it("fitDesignToCanvas keeps static backs full-bleed on square albums", () => {
    const squareH = getCanvasHeight(21, 21);
    const back = fitDesignToCanvas(designBackElements(DESIGNS.find((x) => x.id === "vienna")!), squareH);
    expect(back[0]).toMatchObject({ type: "background", x: 0, y: 0, w: DESIGN_W, h: squareH, bgColor: "#2A2038" });
  });

  it("merges custom designs into catalog", () => {
    const customs = parseCustomDesigns([
      {
        id: "custom-test-1",
        name: { en: "Test", sq: "Test" },
        category: "Celebration",
        frontElements: blankCoverElements("FRONT"),
        backElements: blankCoverElements("BACK"),
      },
    ]);
    const catalog = buildDesignCatalog({}, customs);
    expect(catalog.some((d) => d.id === "custom-test-1")).toBe(true);
    const custom = catalog.find((d) => d.id === "custom-test-1")!;
    expect(custom.isCustom).toBe(true);
    // Admin-saved 'Celebration' designs join the merged Friendship pool.
    expect(custom.category).toBe("Friendship");
    expect(catalog.some((d) => d.category === "Celebration")).toBe(false);
    expect(designFrontElements(custom)[1].text).toBe("FRONT");
    expect(designBackElements(custom)[1].text).toBe("BACK");
  });

  it("applies design display rename and priority order", () => {
    const a = DESIGNS[0];
    const b = DESIGNS[1];
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    const display = withCategoryDesignOrder(
      withDesignDisplayMeta({}, a.id, {
        name: { en: "Renamed EN", sq: "Emri AL" },
        thumbLabel: "NEW",
      }),
      [b.id, a.id],
    );
    const catalog = buildDesignCatalog({}, null, display);
    const renamed = catalog.find((d) => d.id === a.id)!;
    expect(renamed.name.en).toBe("Renamed EN");
    expect(renamed.name.sq).toBe("Emri AL");
    expect(renamed.thumbLabel).toBe("NEW");
    const sameCat = sortDesignsByPriority(
      catalog.filter((d) => d.category === a.category && (d.id === a.id || d.id === b.id)),
    );
    expect(sameCat[0].id).toBe(b.id);
    expect(sameCat[1].id).toBe(a.id);
    expect(parseDesignDisplay(display)[a.id]?.name?.en).toBe("Renamed EN");
    expect(applyDesignDisplay([a], display)[0].sortOrder).toBe(1);
  });

  it("applies side overrides onto built-ins", () => {
    const id = DESIGNS[0].id;
    const front = blankCoverElements("OV-F");
    const back = blankCoverElements("OV-B");
    const [patched] = applyDesignOverrides(
      [DESIGNS[0]],
      { [id]: { frontElements: front, backElements: back } },
    );
    expect(designFrontElements(patched)[1].text).toBe("OV-F");
    expect(designBackElements(patched)[1].text).toBe("OV-B");
  });

  it("keeps Design Studio saves even when layoutRev is older or missing", () => {
    const rome = DESIGNS.find((d) => d.id === "rome")!;
    expect(rome.layoutRev).toBe(TRAVEL_LAYOUT_REV);
    const saved = [
      { type: "background" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#111" },
      { type: "text" as const, x: 0, y: 0, w: 100, h: 40, rotation: 0, text: "CUSTOM ROME" },
    ];
    const [patched] = applyDesignOverrides(
      [rome],
      { rome: { frontElements: saved, backElements: saved } },
    );
    expect(designFrontElements(patched)[1].text).toBe("CUSTOM ROME");
    expect(patched.thumbPhoto).toBeUndefined();
  });

  it("applies travel overrides that carry the current layoutRev", () => {
    const rome = DESIGNS.find((d) => d.id === "rome")!;
    const withPhoto = [
      { type: "background" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#000" },
      { type: "image" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, src: "/designs/rome-cover-thumb.jpg" },
      { type: "text" as const, x: 0, y: 0, w: 100, h: 40, rotation: 0, text: "ROME" },
    ];
    const [patched] = applyDesignOverrides(
      [rome],
      { rome: { frontElements: withPhoto, backElements: withPhoto, layoutRev: TRAVEL_LAYOUT_REV } },
    );
    expect(designFrontElements(patched).some((e) => e.src?.includes("cover-thumb"))).toBe(true);
    expect(designFrontElements(patched)[2].text).toBe("ROME");
  });

  it("rejects malformed custom designs", () => {
    expect(parseCustomDesigns([{ id: "nope" }])).toEqual([]);
    expect(parseCustomDesigns("x")).toEqual([]);
  });
});

describe("designCatalogFace", () => {
  it("uses live layers for Vienna so pickers match Design Studio", () => {
    const d = DESIGNS.find((x) => x.id === "vienna")!;
    expect(d.thumbPhoto).toBe("/designs/vienna-cover-thumb.jpg");
    const face = designCatalogFace(d);
    expect(face).toEqual({ kind: "elements", elements: d.elements });
    expect(face.kind === "elements" && face.elements.some((e) => e.text === "VIENNA")).toBe(true);
  });

  it("ignores a partial background-only front save so Barcelona keeps its layers", () => {
    const d = DESIGNS.find((x) => x.id === "barcelona-red")!;
    const [patched] = applyDesignOverrides(
      [d],
      {
        "barcelona-red": {
          frontElements: [
            { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#A83442" },
          ],
        },
      },
    );
    expect(designFrontElements(patched).some((e) => e.text === "BARCELONA")).toBe(true);
    expect(designFrontElements(patched).some((e) => e.src?.includes("sagrada-familia"))).toBe(true);
  });

  it("preserves an explicitly cleared / background-only back cover from Design Studio", () => {
    const d = DESIGNS.find((x) => x.id === "barcelona-red")!;
    const bgOnly = [
      { type: "background" as const, x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#A83442" },
    ];
    const [patched] = applyDesignOverrides(
      [d],
      {
        "barcelona-red": {
          frontElements: d.elements,
          backElements: bgOnly,
        },
      },
    );
    expect(designFrontElements(patched).some((e) => e.text === "BARCELONA")).toBe(true);
    expect(designBackElements(patched)).toEqual(bgOnly);
    expect(designBackElements(patched).some((e) => e.text === "BARCELONA")).toBe(false);
  });

  it("treats an explicit empty backElements array as empty (not front)", () => {
    const d = {
      ...DESIGNS[0],
      backElements: [] as typeof DESIGNS[0]["elements"],
    };
    expect(designBackElements(d)).toEqual([]);
  });

  it("uses live Barcelona layers instead of the baked mockup JPG", () => {
    const d = DESIGNS.find((x) => x.id === "barcelona-red")!;
    expect(d.thumbPhoto).toContain("unsplash.com");
    expect(designCatalogFace(d)).toEqual({ kind: "elements", elements: d.elements });
    expect(designFrontElements(d).some((e) => e.src?.includes("sagrada-familia"))).toBe(true);
    expect(designFrontElements(d).some((e) => e.text === "BARCELONA")).toBe(true);
  });

  it("puts the Eiffel back when an old save dropped it after a deploy", () => {
    const d = DESIGNS.find((x) => x.id === "paris-pink")!;
    expect(designFrontElements(d).some((e) => e.src?.includes("eiffel-tower"))).toBe(true);
    const [patched] = applyDesignOverrides(
      [d],
      {
        "paris-pink": {
          frontElements: [
            { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#FEC5D7" },
            { type: "text", x: 8, y: 22, w: 100, h: 40, rotation: 0, text: "PARIS" },
          ],
        },
      },
    );
    const els = designFrontElements(patched);
    expect(els.some((e) => e.text === "PARIS")).toBe(true);
    expect(els.some((e) => e.src?.includes("eiffel-tower"))).toBe(true);
  });

  it("puts Sagrada back when an old Barcelona save dropped the landmark", () => {
    const d = DESIGNS.find((x) => x.id === "barcelona-red")!;
    const [patched] = applyDesignOverrides(
      [d],
      {
        "barcelona-red": {
          frontElements: [
            { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#A83442" },
            { type: "text", x: 8, y: 22, w: 200, h: 40, rotation: 0, text: "BARCELONA" },
          ],
        },
      },
    );
    const els = designFrontElements(patched);
    expect(els.some((e) => e.text === "BARCELONA")).toBe(true);
    expect(els.some((e) => e.src?.includes("sagrada-familia"))).toBe(true);
  });

  it("records omitted city photos and landmarks when admin removes them", () => {
    const d = DESIGNS.find((x) => x.id === "rome")!;
    const kept = designFrontElements(d).filter((e) => e.type !== "image");
    const omitted = omittedLandmarkSrcs(kept, d.elements);
    expect(omitted.some((s) => s.includes("rome-cover-thumb"))).toBe(true);
  });

  it("does not put the Eiffel back after Design Studio recorded it omitted", () => {
    const d = DESIGNS.find((x) => x.id === "paris-pink")!;
    const [patched] = applyDesignOverrides(
      [d],
      {
        "paris-pink": {
          frontElements: [
            { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#FEC5D7" },
            { type: "text", x: 8, y: 22, w: 100, h: 40, rotation: 0, text: "PARIS" },
          ],
          omittedLandmarkSrcs: ["/designs/eiffel-tower.png"],
        },
      },
    );
    const els = designFrontElements(patched);
    expect(els.some((e) => e.text === "PARIS")).toBe(true);
    expect(els.some((e) => e.src?.includes("eiffel-tower"))).toBe(false);
  });

  it("keeps a cleared city-photo slot empty so admin deletes survive deploys", () => {
    const d = DESIGNS.find((x) => x.id === "rome")!;
    const [patched] = applyDesignOverrides(
      [d],
      {
        rome: {
          frontElements: [
            { type: "background", x: 0, y: 0, w: DESIGN_W, h: DESIGN_H, rotation: 0, bgColor: "#F4EFE6" },
            { type: "text", x: 8, y: 22, w: 200, h: 40, rotation: 0, text: "ROME" },
            { type: "image", x: 32, y: 168, w: DESIGN_W - 64, h: 520, rotation: 0, src: "" },
          ],
          omittedLandmarkSrcs: ["/designs/rome-cover-thumb.jpg"],
        },
      },
    );
    const els = designFrontElements(patched);
    expect(els.some((e) => e.text === "ROME")).toBe(true);
    expect(els.some((e) => e.src?.includes("rome-cover-thumb"))).toBe(false);
  });

  it("strips screen-blend from JPEG city photos so they stay visible", () => {
    const d = DESIGNS.find((x) => x.id === "london")!;
    const [patched] = applyDesignOverrides(
      [d],
      {
        london: {
          frontElements: designFrontElements(d).map((e) =>
            e.type === "image" ? { ...e, mixBlendMode: "screen", objectFit: "contain" } : e,
          ),
        },
      },
    );
    const photo = designFrontElements(patched).find((e) => e.src?.includes("london-cover-thumb"));
    expect(photo).toBeTruthy();
    expect(photo?.mixBlendMode).toBeUndefined();
    expect(photo?.objectFit).toBe("cover");
  });

  it("strips screen-blend from the Eiffel PNG so gold stays opaque", () => {
    const cleaned = sanitizeImageBlend({
      src: "/designs/eiffel-tower.png",
      mixBlendMode: "screen",
      objectFit: "contain",
    });
    expect(cleaned.mixBlendMode).toBeUndefined();
    expect(cleaned.objectFit).toBe("contain");
  });

  it("never applies screen-blend on cover images", () => {
    expect(coverImageBlend({ src: "/designs/eiffel-tower.png" })).toBeUndefined();
    expect(coverImageBlend({ src: "/designs/sagrada-familia.png" })).toBeUndefined();
    expect(coverImageBlend({ src: "/designs/rome-cover-thumb.jpg", mixBlendMode: "screen" })).toBeUndefined();
    expect(coverImageBlend({ src: "/designs/baby-ador-graphic.png" })).toBeUndefined();
  });

  it("turns black landmark pixels into alpha", () => {
    const data = new Uint8ClampedArray([
      0, 0, 0, 255,
      200, 160, 40, 255,
    ]);
    applyBlackAsAlpha(data);
    expect(data[3]).toBe(0);
    expect(data[7]).toBe(200);
  });

  it("omits full Konva opacity so clipped groups stay solid", () => {
    expect(konvaOpacity(undefined)).toBeUndefined();
    expect(konvaOpacity(1)).toBeUndefined();
    expect(konvaOpacity(0.9)).toBe(0.9);
    expect(konvaOpacity(40)).toBe(0.4);
  });

  it("keeps dragged frames on the album page", () => {
    expect(clampElementPos({ x: -40, y: -10 }, 100, 80, 800)).toEqual({ x: 0, y: 0 });
    expect(clampElementPos({ x: 580, y: 10 }, 100, 80, 800)).toEqual({ x: 500, y: 10 });
    expect(clampElementPos({ x: 10, y: 760 }, 100, 80, 800)).toEqual({ x: 10, y: 720 });
  });

  it("allows oversized image frames to hang past the page with a visible sliver", () => {
    const opts = { allowOverflow: true, minOverlap: 48 };
    // Wider than the page — can slide left of 0
    expect(clampElementPos({ x: -200, y: 10 }, 900, 400, 800, 0, opts)).toEqual({ x: -200, y: 10 });
    // Too far left — keep 48px on-page
    expect(clampElementPos({ x: -900, y: 10 }, 900, 400, 800, 0, opts)).toEqual({ x: 48 - 900, y: 10 });
    // Too far right
    expect(clampElementPos({ x: 600, y: 10 }, 200, 100, 800, 0, opts)).toEqual({ x: DESIGN_W - 48, y: 10 });
  });

  it("clamps Konva drag in page space so scaled previews can still move right", () => {
    const node = {
      getStage: () => ({ scaleX: () => 2, scaleY: () => 2 }),
      getLayer: () => ({ x: () => 50, y: () => 20 }),
    };
    // Local (220,80) → abs ((220+50)*2, (80+20)*2)
    const next = clampKonvaDragAbs(node, { x: (220 + 50) * 2 + 80, y: (80 + 20) * 2 }, 160, 40, 800);
    expect(next).toEqual({ x: (260 + 50) * 2, y: (80 + 20) * 2 });
    const pastRight = { x: (520 + 50) * 2, y: (80 + 20) * 2 };
    expect(clampKonvaDragAbs(node, pastRight, 160, 40, 800)).toEqual({
      x: (440 + 50) * 2,
      y: (80 + 20) * 2,
    });
  });

  it("sanitizes non-finite drag positions back onto the page", () => {
    expect(sanitizeElementPos({ x: NaN, y: 40 }, 100, 40, 800)).toEqual({ x: 0, y: 40 });
    expect(sanitizeElementPos({ x: 900, y: Infinity }, 100, 40, 800)).toEqual({ x: 500, y: 0 });
  });

  it("rejects a resize that would leave the page", () => {
    const oldBox = { x: 500, y: 0, width: 80, height: 80 };
    const next = boundBoxToPage(oldBox, { x: 500, y: 0, width: 200, height: 80 }, 800, 16, 16);
    expect(next.x).toBe(500);
    expect(next.width).toBe(100);
    expect(next.x + next.width).toBe(DESIGN_W);
  });

  it("allows image resize past the page when overflow is enabled", () => {
    const oldBox = { x: 100, y: 100, width: 80, height: 80 };
    const next = boundBoxToPage(
      oldBox,
      { x: -50, y: 40, width: 900, height: 700 },
      800, 16, 16,
      { allowOverflow: true, minOverlap: 48 },
    );
    expect(next.width).toBe(900);
    expect(next.height).toBe(700);
    expect(next.x).toBeLessThan(0);
    expect(next.x + next.width).toBeGreaterThan(DESIGN_W);
  });

  it("restoreCoverGraphics does not refill blank city-photo slots", () => {
    const d = DESIGNS.find((x) => x.id === "venice")!;
    const next = restoreCoverGraphics(
      [
        { type: "background", bgColor: "#eee" },
        { type: "image", src: "" },
        { type: "text", text: "VENICE" },
      ],
      d.elements,
    );
    expect(next.some((e) => e.src?.includes("venice-cover-thumb"))).toBe(false);
    expect(next.some((e) => e.text === "VENICE")).toBe(true);
  });

  it("falls back to the mockup only when a design has no layers", () => {
    const face = designCatalogFace({
      thumbPhoto: "/designs/vienna-cover-thumb.jpg",
      elements: [],
    });
    expect(face).toEqual({
      kind: "photo",
      src: "/designs/vienna-cover-thumb.jpg",
    });
  });
});

describe("reorderLayerByVisualIndex", () => {
  it("moves a front layer behind the next one", () => {
    const els = [
      { id: "bg", type: "background" },
      { id: "photo", type: "image" },
      { id: "title", type: "text" },
    ];
    // Visual list is title, photo, bg. Drop title onto photo → photo in front.
    const next = reorderLayerByVisualIndex(els, 0, 1);
    expect(next.map((e) => e.id)).toEqual(["bg", "title", "photo"]);
  });

  it("brings a back layer to the front", () => {
    const els = [
      { id: "bg", type: "background" },
      { id: "a", type: "image" },
      { id: "b", type: "shape" },
      { id: "c", type: "text" },
    ];
    // Visual: c, b, a, bg. Drag a (index 2) to the top.
    const next = reorderLayerByVisualIndex(els, 2, 0);
    expect(next.map((e) => e.id)).toEqual(["bg", "b", "c", "a"]);
  });

  it("keeps the background at the back", () => {
    const els = [
      { id: "bg", type: "background" },
      { id: "photo", type: "image" },
      { id: "title", type: "text" },
    ];
    const next = reorderLayerByVisualIndex(els, 0, 2);
    expect(next[0].id).toBe("bg");
    expect(next.map((e) => e.id)).toEqual(["bg", "title", "photo"]);
  });

  it("does not drag the background plate", () => {
    const els = [
      { id: "bg", type: "background" },
      { id: "photo", type: "image" },
    ];
    expect(reorderLayerByVisualIndex(els, 1, 0)).toEqual(els);
  });
});

describe("fitAddedTextFrame", () => {
  it("hugs short copy instead of spanning the canvas", () => {
    const box = fitAddedTextFrame({ text: "New text", fontSize: 32 });
    expect(box.w).toBeLessThan(DESIGN_W / 2);
    expect(box.h).toBeLessThan(80);
    expect(box.w).toBeGreaterThan(40);
    expect(box.h).toBeGreaterThanOrEqual(24);
  });

  it("grows with font size and stays under the page width", () => {
    const small = fitAddedTextFrame({ text: "Hi", fontSize: 12 });
    const large = fitAddedTextFrame({ text: "Hi", fontSize: 48 });
    expect(large.w).toBeGreaterThan(small.w);
    expect(large.h).toBeGreaterThan(small.h);
    expect(large.w).toBeLessThanOrEqual(DESIGN_W - 24);
  });

  it("grows height for a second paragraph line inside a fixed width", () => {
    const one = fitAddedTextFrame({
      text: "Line one",
      fontSize: 28,
      maxWidth: 220,
    });
    const two = fitAddedTextFrame({
      text: "Line one\nLine two",
      fontSize: 28,
      maxWidth: 220,
    });
    expect(two.h).toBeGreaterThan(one.h);
  });
});
