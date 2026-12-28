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

  it("only accepts the fixed sizes", () => {
    expect(parsePreviewSize("640")).toBe(640);
    expect(parsePreviewSize("641")).toBeNull();
    expect(parsePreviewSize(undefined)).toBeNull();
  });
});
