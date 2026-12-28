import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { getAdminUploadsDir, getUploadsDir, uploadFilePathCandidates } from "./dataDir";
import { deleteUploadFiles, filterUnreferencedUploads, hasDeviceOnlyImage, moveToAdminUploads } from "./uploadCleanup";

describe("hasDeviceOnlyImage", () => {
  it("spots images that were never uploaded", () => {
    expect(hasDeviceOnlyImage({ designOverrides: { a: { frontElements: [{ src: "blob:https://x/1" }] } } })).toBe(true);
    expect(hasDeviceOnlyImage({ customDesigns: JSON.stringify([{ src: "local-photo:abc" }]) })).toBe(true);
    expect(hasDeviceOnlyImage({ coverImage: "file:///tmp/a.png" })).toBe(true);
  });

  it("allows uploaded images and ordinary text", () => {
    expect(hasDeviceOnlyImage({ src: "/api/uploads/files/a.png", text: "blob: hello" })).toBe(false);
  });
});

describe("admin upload storage", () => {
  const prev = process.env.DATA_DIR;
  let dir = "";
  afterEach(() => {
    if (prev === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prev;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("protects admin images and leaves the original file in place", () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".admin-uploads-test-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getUploadsDir(), { recursive: true });
    const icon = `test-icon-${Date.now()}.png`;
    const photo = `test-photo-${Date.now()}.jpg`;
    fs.writeFileSync(path.join(getUploadsDir(), icon), "icon");
    fs.writeFileSync(path.join(getUploadsDir(), photo), "photo");

    expect(moveToAdminUploads([icon])).toBe(1);
    expect(moveToAdminUploads([icon])).toBe(0);
    expect(fs.readFileSync(path.join(getUploadsDir(), icon), "utf8")).toBe("icon");

    expect(deleteUploadFiles([icon, photo])).toBe(1);
    expect(fs.existsSync(path.join(getAdminUploadsDir(), icon))).toBe(true);
    expect(fs.existsSync(path.join(getUploadsDir(), icon))).toBe(true);
    expect(fs.existsSync(path.join(getUploadsDir(), photo))).toBe(false);
    expect(uploadFilePathCandidates(icon).find((p) => fs.existsSync(p)))
      .toBe(path.join(getAdminUploadsDir(), icon));
  });
});

describe("filterUnreferencedUploads", () => {
  it("keeps admin icons, covers and designs that an album also uses", () => {
    const settings = JSON.stringify([{ id: "el-1", src: "/api/uploads/files/icon.png" }]);
    // Design settings can be JSON stored inside JSON.
    const nested = JSON.stringify({ designs: JSON.stringify([{ src: "/api/uploads/files/design.jpg" }]) });
    const cover = "https://pergjithmone.al/api/uploads/files/cover.png?v=2";
    expect(filterUnreferencedUploads(
      ["icon.png", "design.jpg", "cover.png", "customer.jpg"],
      [settings, nested, cover, null, undefined],
    )).toEqual(["customer.jpg"]);
  });

  it("does not confuse similar names", () => {
    expect(filterUnreferencedUploads(["a.png"], ["/api/uploads/files/aa.png"])).toEqual(["a.png"]);
  });
});
