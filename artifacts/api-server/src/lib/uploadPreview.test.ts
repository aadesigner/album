import fs from "fs";
import path from "path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { getUploadsDir } from "./dataDir";
import { getUploadPreview, parsePreviewSize } from "./uploadPreview";

describe("upload previews", () => {
  const prev = process.env.DATA_DIR;
  let dir = "";
  afterEach(() => {
    if (prev === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prev;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("shrinks large images, keeps transparency and leaves the original alone", async () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".preview-test-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getUploadsDir(), { recursive: true });
    const file = path.join(getUploadsDir(), "icon.png");
    await sharp({ create: { width: 1000, height: 1000, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0.5 } } })
      .png({ compressionLevel: 0 }).toFile(file);
    const before = fs.readFileSync(file);

    const preview = await getUploadPreview(file, 240);
    const meta = await sharp(fs.readFileSync(preview)).metadata();
    expect(meta.width).toBe(240);
    expect(meta.hasAlpha).toBe(true);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(await getUploadPreview(file, 1200)).toBe(file);

    expect(await getUploadPreview(file, 240)).toBe(preview);
  });

  it("stores opaque photo previews as JPEG", async () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".preview-jpeg-test-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getUploadsDir(), { recursive: true });
    const file = path.join(getUploadsDir(), "cover.png");
    await sharp({ create: { width: 1200, height: 1200, channels: 3, background: { r: 40, g: 80, b: 120 } } })
      .png({ compressionLevel: 0 }).toFile(file);

    const preview = await getUploadPreview(file, 240);
    expect(preview.endsWith(".jpg")).toBe(true);
    const meta = await sharp(fs.readFileSync(preview)).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(240);
  });

  it("rebuilds an old opaque PNG preview as JPEG", async () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".preview-rebuild-test-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getUploadsDir(), { recursive: true });
    const file = path.join(getUploadsDir(), "old-cover.png");
    await sharp({ create: { width: 900, height: 900, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } })
      .png({ compressionLevel: 0 }).toFile(file);
    const staleDir = path.join(dir, "upload-previews");
    fs.mkdirSync(staleDir, { recursive: true });
    const stalePng = path.join(staleDir, "old-cover.png.240.png");
    await sharp({ create: { width: 240, height: 240, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } })
      .png().toFile(stalePng);

    const preview = await getUploadPreview(file, 240);
    expect(preview.endsWith(".jpg")).toBe(true);
    expect(fs.existsSync(stalePng)).toBe(false);
  });

  it("only accepts the fixed sizes", () => {
    expect(parsePreviewSize("640")).toBe(640);
    expect(parsePreviewSize("641")).toBeNull();
    expect(parsePreviewSize(undefined)).toBeNull();
  });
});
