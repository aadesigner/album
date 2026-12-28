/** First-touch + last non-direct touch, kept in this browser until signup. */

const KEY = 'pm_acq_v1';

export type AcquisitionTouch = {
  landingPath: string;
  referrer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  msclkid: string | null;
  gbraid: string | null;
  wbraid: string | null;
  capturedAt: string;
};

type Store = { first: AcquisitionTouch; last: AcquisitionTouch | null };

function param(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  return value && value.trim() ? value.trim().slice(0, 180) : null;
}

function ownHost(hostname: string): boolean {
  const host = hostname.replace(/^www\./, '').toLowerCase();
  return host === window.location.hostname.replace(/^www\./, '').toLowerCase()
    || host.endsWith('pergjithmone.al')
    || host === 'localhost';
}

function currentTouch(): AcquisitionTouch {
  const params = new URLSearchParams(window.location.search);
  let referrer: string | null = document.referrer || null;
  if (referrer) {
    try {
      if (ownHost(new URL(referrer).hostname)) referrer = null;
    } catch {
      referrer = null;
    }
  }
  return {
    landingPath: `${window.location.pathname}${window.location.search}`.slice(0, 200),
    referrer: referrer ? referrer.slice(0, 300) : null,
    utmSource: param(params, 'utm_source'),
    utmMedium: param(params, 'utm_medium'),
    utmCampaign: param(params, 'utm_campaign'),
    utmContent: param(params, 'utm_content'),
    utmTerm: param(params, 'utm_term'),
    gclid: param(params, 'gclid'),
    fbclid: param(params, 'fbclid'),
    ttclid: param(params, 'ttclid'),
    msclkid: param(params, 'msclkid'),
    gbraid: param(params, 'gbraid'),
    wbraid: param(params, 'wbraid'),
    capturedAt: new Date().toISOString(),
  };
}

function meaningful(touch: AcquisitionTouch): boolean {
  return Boolean(
    touch.utmSource || touch.utmMedium || touch.utmCampaign || touch.referrer ||
    touch.gclid || touch.fbclid || touch.ttclid || touch.msclkid || touch.gbraid || touch.wbraid,
  );
}

function readStore(): Store | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Store;
    if (!parsed?.first?.landingPath) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStore(store: Store) {
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode */ }
}

/** Call on every public page. Cheap: one localStorage read/write, no network. */
export function captureAcquisition() {
  if (typeof window === 'undefined') return;
  if (window.location.pathname === '/heyadmin' || window.location.pathname.startsWith('/heyadmin/')) return;
  const touch = currentTouch();
  const store = readStore();
  if (!store) {
    writeStore({ first: touch, last: meaningful(touch) ? touch : null });
    return;
  }
  if (meaningful(touch)) writeStore({ first: store.first, last: touch });
}

export function acquisitionPayload(): { first: AcquisitionTouch; last: AcquisitionTouch | null } | null {
  captureAcquisition();
  return readStore();
}
