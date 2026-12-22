/**
 * Open a WhatsApp click-to-chat URL reliably even after async work (uploads,
 * order creation).
 *
 * - On mobile, `window.open(..., '_blank')` is blocked by popup blockers once
 *   the user gesture expires, whereas `window.location.assign` hands off
 *   directly to the WhatsApp app without being blocked.
 * - On desktop, try a new tab first (without `noopener` in the features string
 *   so we can detect whether the popup was blocked, then clear `win.opener`).
 *   If the popup is blocked, navigate the current tab so WhatsApp still opens.
 */
export function openWhatsAppUrl(url: string): boolean {
  if (!url || typeof window === 'undefined') return false;
  const isMobile =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');

  if (isMobile) {
    window.location.assign(url);
    return true;
  }

  try {
    const win = window.open(url, '_blank');
    if (win) {
      try { win.opener = null; } catch { /* cross-origin */ }
      return true;
    }
  } catch {
    /* fall through to location.assign */
  }

  window.location.assign(url);
  return true;
}
