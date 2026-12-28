import React from 'react';
import { useLocation } from 'wouter';
import { useLanguage } from '@/contexts/LanguageContext';
import { useDisplayAppSettings } from '@/lib/publicContentCache';
import { useAuth } from '@/contexts/AuthContext';

const FALLBACK_PHONE = '+355688755833';

function digitsOf(phone: string): string {
  return phone.replace(/\D/g, '');
}

function helpCopy(lang: 'sq' | 'en') {
  if (lang === 'sq') {
    return {
      label: 'Dëshironi ndihmë?',
      aria: 'Hap WhatsApp për ndihmë',
      message: 'Përshëndetje! Po shoh faqen e Përgjithmonë dhe kam nevojë për ndihmë.',
    };
  }
  return {
    label: 'Need help?',
    aria: 'Open WhatsApp for help',
    message: "Hi! I'm on the Përgjithmonë website and I need some help.",
  };
}

function hideOnPath(path: string): boolean {
  return path === '/heyadmin' || path.startsWith('/heyadmin/') || path.startsWith('/editor/');
}

export function WhatsAppHelp() {
  const [loc] = useLocation();
  const { lang } = useLanguage();
  const { user } = useAuth();
  const { data: settings } = useDisplayAppSettings();
  if (hideOnPath(loc)) return null;
  const liftForAdminEdit = user?.role === 'admin';

  const copy = helpCopy(lang);
  const phone = digitsOf((settings as { whatsappNumber?: string } | undefined)?.whatsappNumber || FALLBACK_PHONE);
  if (!phone) return null;

  const href = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(copy.message)}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={copy.aria}
      className="fixed z-40 flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 shadow-[0_8px_20px_rgba(18,80,40,0.22)] transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-0"
      style={{
        right: 'max(12px, env(safe-area-inset-right))',
        bottom: liftForAdminEdit
          ? 'max(68px, calc(env(safe-area-inset-bottom) + 52px))'
          : 'max(12px, env(safe-area-inset-bottom))',
        background: 'linear-gradient(180deg, #2BE06E 0%, #1EBE57 100%)',
        color: '#ffffff',
        border: '1px solid rgba(255,255,255,0.28)',
      }}
    >
      <span
        className="flex h-7 w-7 items-center justify-center rounded-full shrink-0"
        style={{ background: 'rgba(255,255,255,0.18)' }}
        aria-hidden="true"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
        </svg>
      </span>
      <span className="text-[12px] font-semibold tracking-tight whitespace-nowrap">
        {copy.label}
      </span>
      <span className="text-[13px] leading-none" aria-hidden="true">🙂</span>
    </a>
  );
}
