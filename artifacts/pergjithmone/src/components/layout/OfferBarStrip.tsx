import { Link } from 'wouter';
import { mixHex, offerBarBackground } from '@/lib/offerBar';

export function OfferBarStrip({
  text,
  button,
  href,
  bg,
  textColor,
  buttonBg,
  buttonText,
  langTag,
}: {
  text: string;
  button?: string;
  href?: string;
  bg: string;
  textColor: string;
  buttonBg: string;
  buttonText: string;
  langTag?: string;
}) {
  const btn = button ? (
    <span
      className="inline-flex items-center whitespace-nowrap px-3 sm:px-3.5 py-[7px] sm:py-[6px] rounded-full text-[10.5px] sm:text-[11.5px] font-semibold uppercase tracking-[0.08em] sm:tracking-[0.14em] transition-transform hover:-translate-y-px active:translate-y-0"
      style={{
        background: buttonBg,
        color: buttonText,
        boxShadow: `inset 0 1px 0 ${mixHex(buttonBg, '#FFFFFF', 0.55)}, 0 1px 2px rgba(0,0,0,0.12)`,
      }}
    >
      {button}
    </span>
  ) : null;

  return (
    <div
      style={{
        background: offerBarBackground(bg),
        color: textColor,
        boxShadow: `inset 0 1px 0 ${mixHex(textColor, '#FFFFFF', 0.35)}40, 0 1px 0 rgba(0,0,0,0.12)`,
      }}
    >
      <div className="max-w-7xl mx-auto px-4 py-1.5 sm:py-[9px] flex items-center justify-center gap-3 sm:gap-3.5 sm:flex-wrap text-left sm:text-center">
        {langTag && (
          <span className="text-[9.5px] font-semibold tracking-[0.16em] uppercase opacity-50">
            {langTag}
          </span>
        )}
        <span aria-hidden className="hidden sm:inline text-[9px] tracking-[0.28em] opacity-60">
          ✦
        </span>
        <span className="min-w-0 text-[12.5px] sm:text-[14px] font-medium sm:tracking-[0.015em] leading-[1.3] sm:leading-snug">
          {text}
        </span>
        {button && (href ? <Link href={href} className="shrink-0">{btn}</Link> : btn)}
      </div>
    </div>
  );
}
