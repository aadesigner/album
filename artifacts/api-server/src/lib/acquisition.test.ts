import { describe, expect, it } from "vitest";
import { classifyTouch, resolveAcquisition, sanitizeTouch } from "./acquisition";

describe("classifyTouch", () => {
  it("reads Instagram ads from UTM and paid medium", () => {
    expect(classifyTouch({ utmSource: "instagram", utmMedium: "paid_social" }).source).toBe("Instagram Ad");
    expect(classifyTouch({ utmSource: "ig", utmMedium: "cpc" }).source).toBe("Instagram Ad");
  });

  it("reads organic Instagram and Facebook from the referrer", () => {
    expect(classifyTouch({ referrer: "https://l.instagram.com/" }).source).toBe("Instagram");
    expect(classifyTouch({ referrer: "https://m.facebook.com/" }).source).toBe("Facebook");
  });

  it("treats Google click ids as Google Ads", () => {
    expect(classifyTouch({ gclid: "abc" }).source).toBe("Google Ads");
    expect(classifyTouch({ referrer: "https://www.google.com/" }).source).toBe("Google");
  });

  it("uses fbclid as a Meta ad, Instagram when the referrer is Instagram", () => {
    expect(classifyTouch({ fbclid: "xyz" }).source).toBe("Facebook Ad");
    expect(classifyTouch({ fbclid: "xyz", referrer: "https://instagram.com/" }).source).toBe("Instagram Ad");
  });

  it("falls back to Direct", () => {
    expect(classifyTouch(null).source).toBe("Direct");
    expect(classifyTouch({ landingPath: "/" }).source).toBe("Direct");
  });
});

describe("resolveAcquisition", () => {
  it("prefers the last non-direct touch over a later direct visit", () => {
    const resolved = resolveAcquisition({
      first: { referrer: "https://www.google.com/", landingPath: "/" },
      last: { utmSource: "instagram", utmMedium: "paid", utmCampaign: "wedding" },
    });
    expect(resolved.source).toBe("Instagram Ad");
    expect(resolved.campaign).toBe("wedding");
    expect(resolved.firstSource).toBe("Google");
  });

  it("strips own-site referrers", () => {
    const touch = sanitizeTouch({ referrer: "https://pergjithmone.al/cmime", landingPath: "/regjistrohu" });
    expect(touch?.referrer).toBeNull();
  });
});
