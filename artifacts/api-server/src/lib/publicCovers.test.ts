import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getAdminUploadsDir } from "./dataDir";

vi.mock("./adminUploadBackup", () => ({
  restoreMissingAdminUploads: async () => {},
}));

import { publicCoverImage } from "./publicCovers";

describe("publicCoverImage", () => {
  const prev = process.env.DATA_DIR;
  let dir = "";

  afterEach(() => {
    if (prev === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prev;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps a cover whose upload is on disk", async () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".public-cover-test-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getAdminUploadsDir(), { recursive: true });
    fs.writeFileSync(path.join(getAdminUploadsDir(), "cover.jpg"), "fake-image");
    await expect(publicCoverImage("/api/uploads/files/cover.jpg")).resolves.toBe(
      "/api/uploads/files/cover.jpg",
    );
  });

  it("drops a cover whose upload is missing so the catalog photo can show", async () => {
    dir = fs.mkdtempSync(path.join(path.dirname(process.cwd()), ".public-cover-miss-"));
    process.env.DATA_DIR = dir;
    fs.mkdirSync(getAdminUploadsDir(), { recursive: true });
    await expect(publicCoverImage("/api/uploads/files/gone.png")).resolves.toBeNull();
  });

  it("leaves non-upload covers alone", async () => {
    await expect(publicCoverImage("/designs/paris-cover-thumb.jpg")).resolves.toBe(
      "/designs/paris-cover-thumb.jpg",
    );
  });
});
