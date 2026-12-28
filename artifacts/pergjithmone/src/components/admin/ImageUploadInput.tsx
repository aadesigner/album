import React, { useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { Upload, X, Loader2 } from 'lucide-react';
import { uploadErrorMessage, uploadImageToApi } from '@/lib/uploadImage';
import { resolvePublicImageSrc } from '@/lib/categoryImages';
import { previewImageSrc } from '@/lib/previewImage';
import { ACCEPT_SAFE_IMAGES } from '@/lib/acceptedImages';

/** Checker so transparent PNG/WebP icons aren't mistaken for a grey plate. */
const ALPHA_CHECKER =
  'repeating-conic-gradient(#E8E4DC 0% 25%, #FAF7F2 0% 50%) 50% / 14px 14px';

/**
 * Cover-image uploader for admin forms.
 * Shows `value` when set; otherwise optional `fallbackPreview` (e.g. site default).
 */
export function ImageUploadInput({
  value,
  onChange,
  label = 'Cover Image',
  fallbackPreview,
  fallbackHint,
}: {
  value: string;
  onChange: (url: string) => void;
  label?: string;
  /** Shown when value is empty — what customers currently see */
  fallbackPreview?: string;
  fallbackHint?: string;
}) {
  const { getToken } = useAuth();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [broken, setBroken] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const displaySrc = resolvePublicImageSrc(value) || fallbackPreview || '';
  const showingFallback = !value && !!fallbackPreview;

  const handleFile = async (file: File) => {
    setUploading(true);
    setError('');
    setBroken(false);
    try {
      const url = await uploadImageToApi(file, getToken(), { adminAsset: true });
      onChange(url);
    } catch (e: any) {
      setError(uploadErrorMessage(e, 'en'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">{label}</label>
        {showingFallback && (
          <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
            Site default
          </span>
        )}
        {value && (
          <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
            Custom
          </span>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_SAFE_IMAGES}
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
      {displaySrc && !broken ? (
        <div
          className="relative w-full h-36 rounded-xl overflow-hidden border border-neutral-200 group"
          style={{ background: ALPHA_CHECKER }}
        >
          <img
            src={previewImageSrc(displaySrc, 640)}
            alt="Cover preview"
            className="w-full h-full object-contain"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
          />
          {showingFallback && (
            <div className="absolute bottom-0 inset-x-0 px-2.5 py-1.5 bg-black/55 text-[10px] text-white/95">
              {fallbackHint || 'Customers see this default until you upload a custom image.'}
            </div>
          )}
          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-2 transition-opacity">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
              className="px-3 py-1.5 rounded-lg bg-white/95 text-xs font-medium hover:bg-white"
            >
              {uploading ? 'Uploading…' : value ? 'Replace' : 'Upload custom'}
            </button>
            {value && (
              <button
                type="button"
                onClick={() => { onChange(''); setBroken(false); }}
                className="p-1.5 rounded-lg bg-white/95 hover:bg-white text-red-500"
                title="Revert to default"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="w-full h-36 rounded-xl border-2 border-dashed border-neutral-200 flex flex-col items-center justify-center gap-1.5 text-neutral-400 hover:border-rose-300 hover:text-rose-500 transition-colors disabled:opacity-60"
        >
          {uploading ? <Loader2 size={20} className="animate-spin" /> : <Upload size={20} />}
          <span className="text-xs font-medium">{uploading ? 'Uploading…' : broken ? 'Image failed — upload a new one' : 'Click to upload'}</span>
        </button>
      )}
      {error && <p className="text-xs text-red-500 mt-1.5">{error}</p>}
    </div>
  );
}
