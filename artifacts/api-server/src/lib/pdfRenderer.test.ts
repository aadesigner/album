import { describe, it, expect, afterEach } from "vitest";
import os from "os";
import path from "path";
import fs from "fs";
import { PDFDocument } from "pdf-lib";
import { renderProjectPdf, parsePageElements, sortPrintPages, printRasterSize, getCanvasHeight, type PdfRenderPage } from "./pdfRenderer";

// ── helpers ───────────────────────────────────────────────────────────────────

const POINTS_PER_CM = 72 / 2.54; // ≈ 28.346

/** A single blank page with only a background element — enough for a render. */
function blankPage(): PdfRenderPage {
  return {
    role: "content",
    pageNumber: 1,
    elements: [
      { id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#FFFFFF" },
    ],
  };
}

const TMP_DIR = os.tmpdir();
const outputFiles: string[] = [];

function tmpPdf(label: string): string {
  const p = path.join(TMP_DIR, `test-pdf-${label}-${Date.now()}.pdf`);
  outputFiles.push(p);
  return p;
}

afterEach(() => {
  for (const f of outputFiles.splice(0)) {
    try { fs.unlinkSync(f); } catch { /* best-effort */ }
  }
});

// ── PDF page dimension assertions ─────────────────────────────────────────────

describe("parsePageElements", () => {
  it("treats the DB default {} as an empty page, not a failed parse", () => {
    expect(parsePageElements("{}")).toEqual([]);
    expect(parsePageElements(null)).toEqual([]);
  });

  it("reads a saved editor array and a wrapped { elements } payload", () => {
    const el = { id: "t", type: "text", x: 0, y: 0, w: 10, h: 10, text: "Hi" };
    expect(parsePageElements(JSON.stringify([el]))).toEqual([el]);
    expect(parsePageElements(JSON.stringify({ elements: [el] }))).toEqual([el]);
    expect(parsePageElements(JSON.stringify(JSON.stringify([el])))).toEqual([el]);
  });
});

describe("printRasterSize", () => {
  it("is square pixels for a 21×21 cm book", () => {
    const r = printRasterSize(21, 21);
    expect(r.canvasH).toBe(600);
    expect(r.outW).toBe(r.outH);
    expect(r.outW).toBe(Math.round(21 / 2.54 * 300));
  });

  it("keeps 21×28 cm at 3:4 in both the editor canvas and the print raster", () => {
    const r = printRasterSize(21, 28);
    expect(r.canvasH).toBe(800);
    expect(r.outH / r.outW).toBeCloseTo(28 / 21, 3);
    expect(getCanvasHeight(21, 28) / 600).toBeCloseTo(28 / 21, 5);
  });

  it("does not squash a landscape 21×14 cm book onto a 3:4 raster", () => {
    const r = printRasterSize(21, 14);
    expect(r.canvasH).toBe(400);
    expect(r.outW).toBeGreaterThan(r.outH);
    expect(r.outH / r.outW).toBeCloseTo(14 / 21, 3);
  });
});

describe("renderProjectPdf – page dimensions", () => {
  it("produces 595×595 pt pages for a square book (21×21 cm)", async () => {
    const output = tmpPdf("square");
    await renderProjectPdf({
      pages: [blankPage()],
      bookWidthCm: 21,
      bookHeightCm: 21,
      uploadsDir: TMP_DIR,
      outputPath: output,
    });

    const bytes = fs.readFileSync(output);
    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPages();
    expect(pages).toHaveLength(1);

    const { width, height } = pages[0].getSize();
    const expectedPts = Math.round(21 * POINTS_PER_CM * 100) / 100;

    // Allow ±1 pt rounding tolerance
    expect(width).toBeCloseTo(expectedPts, 0);
    expect(height).toBeCloseTo(expectedPts, 0);

    // Assert the ratio is truly square (1:1) regardless of rounding
    expect(width / height).toBeCloseTo(1, 3);
  }, 30_000);

  it("produces ~595×794 pt pages for a portrait book (21×28 cm)", async () => {
    const output = tmpPdf("portrait");
    await renderProjectPdf({
      pages: [blankPage()],
      bookWidthCm: 21,
      bookHeightCm: 28,
      uploadsDir: TMP_DIR,
      outputPath: output,
    });

    const bytes = fs.readFileSync(output);
    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPages();
    expect(pages).toHaveLength(1);

    const { width, height } = pages[0].getSize();
    const expectedW = 21 * POINTS_PER_CM;
    const expectedH = 28 * POINTS_PER_CM;

    expect(width).toBeCloseTo(expectedW, 0);
    expect(height).toBeCloseTo(expectedH, 0);

    // Ratio must be 3:4
    expect(width / height).toBeCloseTo(21 / 28, 3);
  }, 30_000);

  it("keeps inside covers so duplex order matches the bound book", async () => {
    const output = tmpPdf("multi");
    const pages: PdfRenderPage[] = [
      { role: "locked_left",  pageNumber: 1, elements: [] },
      { role: "inner",        pageNumber: 2, elements: [{ id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#FFF" }] },
      { role: "inner",        pageNumber: 3, elements: [{ id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#EEE" }] },
      { role: "locked_right", pageNumber: 4, elements: [] },
      { role: "front_cover",  pageNumber: 0, elements: [{ id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#111" }] },
      { role: "back_cover",   pageNumber: 5, elements: [{ id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#222" }] },
    ];

    await renderProjectPdf({
      pages,
      bookWidthCm: 21,
      bookHeightCm: 28,
      uploadsDir: TMP_DIR,
      outputPath: output,
    });

    const bytes = fs.readFileSync(output);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPages()).toHaveLength(6);
  }, 30_000);

  it("keeps Paris landmark cutouts on the cover color instead of a white plate", async () => {
    const output = tmpPdf("paris-landmark");
    await renderProjectPdf({
      pages: [{
        role: "front_cover",
        pageNumber: 0,
        elements: [
          { id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#FEC5D7" },
          { id: "icon", type: "image", x: 36, y: 148, w: 528, h: 620, rotation: 0, src: "/designs/eiffel-tower.png", objectFit: "contain" },
        ],
      }],
      bookWidthCm: 21,
      bookHeightCm: 28,
      uploadsDir: TMP_DIR,
      outputPath: output,
    });

    const bytes = fs.readFileSync(output);
    const jpegStart = bytes.indexOf(Buffer.from([0xff, 0xd8]));
    const jpegEnd = bytes.lastIndexOf(Buffer.from([0xff, 0xd9]));
    expect(jpegStart).toBeGreaterThan(0);
    expect(jpegEnd).toBeGreaterThan(jpegStart);
    const sharp = (await import("sharp")).default;
    const { data, info } = await sharp(bytes.subarray(jpegStart, jpegEnd + 2))
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Top-left of the landmark frame sits under the title, in the transparent cutout.
    const x = Math.round((48 / 600) * info.width);
    const y = Math.round((168 / 800) * info.height);
    const i = (y * info.width + x) * info.channels;
    expect(data[i]).toBeGreaterThan(220);
    expect(data[i + 1]).toBeGreaterThan(160);
    expect(data[i + 1]).toBeLessThan(220);
    expect(data[i + 2]).toBeGreaterThan(180);
    expect(data[i + 2]).toBeLessThan(230);
  }, 30_000);

  it("keeps transparent design elements on the cover color", async () => {
    const sharp = (await import("sharp")).default;
    const name = `sticker-${Date.now()}.png`;
    const file = path.join(TMP_DIR, name);
    outputFiles.push(file);
    await sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png().toFile(file);
    const output = tmpPdf("sticker");
    await renderProjectPdf({
      pages: [{
        role: "front_cover",
        pageNumber: 0,
        elements: [
          { id: "bg", type: "background", x: 0, y: 0, w: 600, h: 800, rotation: 0, bgColor: "#A83442" },
          { id: "stk", type: "image", x: 100, y: 100, w: 200, h: 200, rotation: 0, src: `/api/uploads/files/${name}`, objectFit: "contain", sticker: true },
        ],
      }],
      bookWidthCm: 21,
      bookHeightCm: 28,
      uploadsDir: TMP_DIR,
      outputPath: output,
    });
    const bytes = fs.readFileSync(output);
    const jpeg = bytes.subarray(bytes.indexOf(Buffer.from([0xff, 0xd8])), bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2);
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const i = (Math.round((200 / 800) * info.height) * info.width + Math.round((200 / 600) * info.width)) * info.channels;
    expect(data[i]).toBeGreaterThan(150);
    expect(data[i + 1]).toBeLessThan(80);
  }, 30_000);

  it("puts the back cover last even when its pageNumber collides with an inner page", async () => {
    const ordered = sortPrintPages([
      { role: "back_cover", pageNumber: 33 },
      { role: "inner", pageNumber: 33 },
      { role: "front_cover", pageNumber: 0 },
      { role: "locked_left", pageNumber: 1 },
      { role: "inner", pageNumber: 2 },
    ]);
    expect(ordered.map((p) => p.role)).toEqual([
      "front_cover", "locked_left", "inner", "inner", "back_cover",
    ]);
  });
});
