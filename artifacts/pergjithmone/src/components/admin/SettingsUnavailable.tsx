import React from 'react';
import { ADMIN } from '@/components/layout/AdminLayout';

export const SETTINGS_NOT_LOADED = 'Saved settings have not loaded yet. Refresh the page before saving.';

/** Shown instead of an editor when saved settings could not be loaded. */
export function SettingsUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="py-20 text-center space-y-3">
      <p className="text-sm" style={{ color: ADMIN.ink }}>
        Could not load your saved settings. Editing is paused so nothing gets overwritten.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-xl px-4 py-2 text-xs font-semibold text-white"
        style={{ background: ADMIN.blush }}
      >
        Try again
      </button>
    </div>
  );
}
