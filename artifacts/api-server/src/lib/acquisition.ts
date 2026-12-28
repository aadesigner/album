/** First-party signup attribution. Client sends raw signals; this file classifies them. */

export type AcquisitionTouch = {
  landingPath?: string | null;
  referrer?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  capturedAt?: string | null;
};

export type AcquisitionPayload = {
  first?: AcquisitionTouch | null;
  last?: AcquisitionTouch | null;
};

export type ClassifiedAcquisition = {
  source: string;
  medium: string | null;
  campaign: string | null;
  referrer: string | null;
  landing: string | null;
  detail: string | null;
  firstSource: string | null;
  capturedAt: Date | null;
};

const PAID_MEDIUM = /^(cpc|ppc|paid|ads?|paidsocial|paid[_-]?social|social[_-]?paid|display|retargeting|remarketing)$/i;

function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function hostOf(referrer: string | null): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

function isOwnHost(host: string | null): boolean {
  if (!host) return false;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith("pergjithmone.al") ||
    host.endsWith("railway.app")
  );
}

function norm(value: string | null): string {
  return (value || "").trim().toLowerCase();
}

function isPaid(medium: string | null, touch: AcquisitionTouch): boolean {
  if (touch.gclid || touch.gbraid || touch.wbraid || touch.fbclid || touch.ttclid || touch.msclkid) return true;
  return PAID_MEDIUM.test(medium || "");
}

export function sanitizeTouch(raw: unknown): AcquisitionTouch | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  const touch: AcquisitionTouch = {
    landingPath: clip(t.landingPath, 200),
    referrer: clip(t.referrer, 300),
    utmSource: clip(t.utmSource, 80),
    utmMedium: clip(t.utmMedium, 80),
    utmCampaign: clip(t.utmCampaign, 120),
    utmContent: clip(t.utmContent, 120),
    utmTerm: clip(t.utmTerm, 120),
    gclid: clip(t.gclid, 180),
    fbclid: clip(t.fbclid, 180),
    ttclid: clip(t.ttclid, 180),
    msclkid: clip(t.msclkid, 180),
    gbraid: clip(t.gbraid, 180),
    wbraid: clip(t.wbraid, 180),
    capturedAt: clip(t.capturedAt, 40),
  };
  const host = hostOf(touch.referrer ?? null);
  if (isOwnHost(host)) touch.referrer = null;
  const hasSignal = Boolean(
    touch.utmSource || touch.utmMedium || touch.utmCampaign || touch.referrer ||
    touch.gclid || touch.fbclid || touch.ttclid || touch.msclkid || touch.gbraid || touch.wbraid,
  );
  if (!hasSignal && !touch.landingPath) return null;
  return touch;
}

export function classifyTouch(touch: AcquisitionTouch | null): { source: string; medium: string | null } {
  if (!touch) return { source: "Direct", medium: null };

  const src = norm(touch.utmSource ?? null);
  const medium = clip(touch.utmMedium, 80);
  const host = hostOf(touch.referrer ?? null);
  const paid = isPaid(medium, touch);

  const fromUtm = (): string | null => {
    if (!src) return null;
    if (/(^|[._-])(instagram|insta|ig)([._-]|$)/.test(src) || src === "ig") {
      return paid || /ad/.test(src) ? "Instagram Ad" : "Instagram";
    }
    if (/(facebook|fb|meta)/.test(src)) return paid || /ad/.test(src) ? "Facebook Ad" : "Facebook";
    if (src.includes("google")) return paid || Boolean(touch.gclid || touch.gbraid || touch.wbraid) ? "Google Ads" : "Google";
    if (src.includes("tiktok") || src === "tt") return paid || Boolean(touch.ttclid) ? "TikTok Ad" : "TikTok";
    if (src.includes("whatsapp") || src === "wa") return "WhatsApp";
    if (src.includes("youtube") || src === "yt") return paid ? "YouTube Ad" : "YouTube";
    if (src.includes("bing") || Boolean(touch.msclkid)) return paid ? "Bing Ads" : "Bing";
    if (/(email|newsletter|mail)/.test(src)) return "Email";
    if (src.includes("twitter") || src === "x") return "X";
    return touch.utmSource!.slice(0, 40);
  };

  const utmSource = fromUtm();
  if (utmSource) return { source: utmSource, medium };

  if (touch.gclid || touch.gbraid || touch.wbraid) return { source: "Google Ads", medium: medium || "cpc" };
  if (touch.ttclid) return { source: "TikTok Ad", medium: medium || "paid" };
  if (touch.msclkid) return { source: "Bing Ads", medium: medium || "cpc" };
  if (touch.fbclid) {
    if (host && host.includes("instagram")) return { source: "Instagram Ad", medium: medium || "paid" };
    return { source: "Facebook Ad", medium: medium || "paid" };
  }

  if (host) {
    if (host.includes("instagram")) return { source: "Instagram", medium: medium || "social" };
    if (host.includes("facebook") || host === "fb.com" || host.endsWith(".fb.com")) {
      return { source: "Facebook", medium: medium || "social" };
    }
    if (host.includes("google.")) return { source: "Google", medium: medium || "organic" };
    if (host.includes("tiktok")) return { source: "TikTok", medium: medium || "social" };
    if (host.includes("whatsapp") || host === "wa.me") return { source: "WhatsApp", medium: medium || "social" };
    if (host.includes("youtube") || host === "youtu.be") return { source: "YouTube", medium: medium || "social" };
    if (host.includes("bing.")) return { source: "Bing", medium: medium || "organic" };
    if (host === "t.co" || host.includes("twitter.") || host === "x.com") return { source: "X", medium: medium || "social" };
    return { source: "Referral", medium: medium || host };
  }

  return { source: "Direct", medium: medium };
}

function meaningful(touch: AcquisitionTouch | null): boolean {
  if (!touch) return false;
  const { source } = classifyTouch(touch);
  return source !== "Direct";
}

function detailOf(touch: AcquisitionTouch | null, source: string): string | null {
  if (!touch) return source === "Direct" ? "Direct visit" : null;
  const bits = [
    touch.utmSource && `utm ${touch.utmSource}`,
    touch.utmMedium,
    touch.utmCampaign,
    touch.referrer && hostOf(touch.referrer),
    touch.gclid && "gclid",
    touch.fbclid && "fbclid",
    touch.ttclid && "ttclid",
  ].filter(Boolean);
  return bits.length ? bits.join(" · ").slice(0, 240) : source;
}

/** Last non-direct touch wins; otherwise first touch; otherwise Direct. */
export function resolveAcquisition(raw: unknown): ClassifiedAcquisition {
  const body = raw && typeof raw === "object" ? (raw as AcquisitionPayload) : {};
  const first = sanitizeTouch(body.first);
  const last = sanitizeTouch(body.last);
  const chosen = meaningful(last) ? last : meaningful(first) ? first : last || first;
  const classified = classifyTouch(chosen);
  const firstClass = classifyTouch(first);
  const captured = chosen?.capturedAt ? new Date(chosen.capturedAt) : null;
  return {
    source: classified.source,
    medium: classified.medium,
    campaign: chosen?.utmCampaign ?? null,
    referrer: chosen?.referrer ?? null,
    landing: chosen?.landingPath ?? first?.landingPath ?? null,
    detail: detailOf(chosen, classified.source),
    firstSource: first ? firstClass.source : classified.source,
    capturedAt: captured && !Number.isNaN(captured.getTime()) ? captured : new Date(),
  };
}
