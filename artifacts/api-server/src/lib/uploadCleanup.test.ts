import { describe, expect, it } from "vitest";
import { filterUnreferencedUploads } from "./uploadCleanup";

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
