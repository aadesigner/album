import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { SEOMeta } from '@/components/SEOMeta';
import {
  useListCategories, useListSubcategories, useListBookSizes, useGetAppSettings,
  useCreateProject, useAddProjectPage, getProject,
} from '@workspace/api-client-react-tsconfig';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles, UploadCloud, X, Check, ChevronRight, ArrowLeft, ArrowRight,
  Loader2, ImageOff, Wand2, LayoutTemplate, Palette, BookOpen, PartyPopper,
  Plus, Minus,
} from 'lucide-react';
import { useLocation, Link } from 'wouter';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/contexts/AuthContext';
import { resolveDesignCategory, resolveDesignCategoryFromQuery } from '@/lib/designMeta';
import {
  DESIGNS, buildDesignCatalog, parseCustomDesigns, parseDesignDisplay,
} from '@/lib/designs';
import { generateAlbum, suggestInnerPageCount } from '@/lib/albumGenerator';
import { resolveTopic } from '@/lib/albumTopics';
import { authFetch } from '@/lib/authFetch';
import {
  DRAFT_PROJECT_ID,
  reassignLocalPhotos,
  storeBuilderPhoto,
  isLocalPhotoSrc,
  resolveDisplayUrl,
} from '@/lib/localPhotoStore';
import { LocalPhotoImg } from '@/components/LocalPhotoImg';
import { ACCEPT_SAFE_IMAGES, isSafeImageFile } from '@/lib/acceptedImages';
import { pendingBooksLimitMessage } from '@/lib/projectErrors';
import { SizeCard } from './Wizard';
import { CategoryCoverImg, coverPressable } from '@/components/CategoryCoverImg';
import { DEFAULT_CATEGORIES, dedupeMergedCategories } from '@/lib/categoryImages';
import { usePageFields } from '@/components/marketing/PageContent';
import { LivePageRoot } from '@/components/marketing/LivePageRoot';
import { Editable, EditableSection } from '@/components/marketing/Editable';
import {
  LIFE_PHOTOS, STAGE_PHOTOS,
  WEDDING_PHOTOS, TRAVEL_PHOTOS, FAMILY_PHOTOS, FRIEND_PHOTOS, PARTY_PHOTOS,
} from '@/components/marketing/PhotoStages';

// Minimum photos required before generation is allowed. Kept as a single
// named constant so the UI copy, validation, and progress bar all agree.
const MIN_PHOTOS = 32;
const MAX_PHOTOS = 40;

// Cap on simultaneous in-flight uploads. Firing all 25-80 photos at once
// against a single-file endpoint has no backpressure and tends to trip
// network/proxy limits — a small pool keeps things fast without flooding.
const UPLOAD_CONCURRENCY = 5;

type UploadStatus = 'pending' | 'uploading' | 'done' | 'error';
interface PhotoItem {
  id: string;
  file?: File;
  previewUrl: string;
  status: UploadStatus;
  url?: string;
}

const SS_KEY = 'albumai_pending';

/** Width / height per photo. Unreadable or slow photos are simply left out. */
async function measureAspects(items: PhotoItem[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await Promise.all(items.map((item) => new Promise<void>((resolve) => {
    if (!item.url || !item.previewUrl) { resolve(); return; }
    const img = new Image();
    const timer = setTimeout(resolve, 2500);
    img.onload = () => {
      if (img.naturalWidth && img.naturalHeight) out.set(item.url!, img.naturalWidth / img.naturalHeight);
      clearTimeout(timer);
      resolve();
    };
    img.onerror = () => { clearTimeout(timer); resolve(); };
    img.src = item.previewUrl;
  })));
  return out;
}

// Fixed generation stages, each paired with an icon, so the loading screen
// can render a real stepper instead of a single line of changing text.
const GEN_STAGES = [
  { key: 'project', icon: BookOpen,        sq: 'Duke hapur albumin',      en: 'Creating your project' },
  { key: 'pages',    icon: LayoutTemplate,  sq: 'Duke shtuar faqet',       en: 'Adding your pages' },
  { key: 'design',   icon: Palette,         sq: 'Duke rregulluar çdo faqe', en: 'Designing every page' },
  { key: 'save',     icon: Sparkles,        sq: 'Duke ruajtur albumin',   en: 'Saving your album' },
] as const;

const INK = '#2A2218';
const PAPER = '#f7f4f0';
const DARK = '#1a1410';

const GRAIN =
  'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 200 200\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'3\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\'/%3E%3C/svg%3E")';

function AiAtmosphere({ photo, reduced }: { photo?: string; reduced?: boolean }) {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'radial-gradient(110% 70% at 50% -10%, #3a2c24 0%, #241c16 42%, #1a1410 100%)',
        }}
      />
      {photo && (
        <img
          src={photo}
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
          style={{
            opacity: 0.28,
            filter: 'blur(36px) saturate(0.55) brightness(0.72)',
            transform: 'scale(1.18)',
          }}
        />
      )}
      <div
        aria-hidden
        className={`${reduced ? '' : 'ai-orb-a'} pointer-events-none absolute -top-[12%] left-[8%] h-[58%] w-[52%] rounded-full opacity-70 blur-3xl`}
        style={{ background: 'radial-gradient(circle, rgba(212,168,112,0.28) 0%, transparent 68%)' }}
      />
      <div
        aria-hidden
        className={`${reduced ? '' : 'ai-orb-b'} pointer-events-none absolute -bottom-[18%] right-[-8%] h-[62%] w-[58%] rounded-full opacity-60 blur-3xl`}
        style={{ background: 'radial-gradient(circle, rgba(140,72,64,0.22) 0%, transparent 70%)' }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.11]"
        style={{ backgroundImage: GRAIN, backgroundSize: '180px' }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'radial-gradient(ellipse at 50% 42%, transparent 28%, rgba(12,8,6,0.55) 100%)',
        }}
      />
    </>
  );
}


function L(lang: 'sq' | 'en', sq: string, en: string) {
  return lang === 'sq' ? sq : en;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

function FilmMarquee() {
  const strip = [...LIFE_PHOTOS, ...LIFE_PHOTOS];
  return (
    <div className="relative overflow-hidden border-t border-white/10" aria-hidden>
      <div className="pointer-events-none absolute inset-y-0 left-0 w-16 z-10 bg-gradient-to-r from-[#110e0c] to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 w-16 z-10 bg-gradient-to-l from-[#110e0c] to-transparent" />
      <div className="ai-film flex w-max gap-1.5 py-3 pl-1.5">
        {strip.map((src, i) => (
          <img
            key={`${src}-${i}`}
            src={src}
            alt=""
            className="block h-[84px] w-[64px] sm:h-[104px] sm:w-[78px] object-cover rounded-[2px] opacity-85"
          />
        ))}
      </div>
    </div>
  );
}

function Polaroid({
  src, className, tilt, delay, reduced,
}: { src: string; className: string; tilt: string; delay: string; reduced: boolean }) {
  return (
    <div
      className={`${reduced ? '' : 'ai-polaroid'} absolute z-[1] bg-[#f3eee7] p-[3px] shadow-[0_18px_40px_rgba(0,0,0,0.35)] ${className}`}
      style={{ ['--tilt' as string]: tilt, animationDelay: delay, transform: `rotate(${tilt})` }}
    >
      <img src={src} alt="" className="block w-full aspect-[3/4] object-cover" />
    </div>
  );
}

function AlbumHero() {
  const reduced = usePrefersReducedMotion();
  const p = usePageFields();
  return (
    <section className="relative overflow-hidden text-[#f3eee7]" style={{ background: DARK }}>
      <AiAtmosphere photo={LIFE_PHOTOS[0]} reduced={reduced} />
      {!reduced && (
        <div
          aria-hidden
          className="ai-develop-sweep pointer-events-none absolute inset-y-[8%] left-0 w-[38%] z-[2]"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(255,244,220,0.18), transparent)' }}
        />
      )}

      <Polaroid src={STAGE_PHOTOS[0]} className="top-[7%] left-[2%] sm:left-[5%] w-[68px] sm:w-[100px]" tilt="-13deg" delay="0s" reduced={reduced} />
      <Polaroid src={STAGE_PHOTOS[1]} className="top-[9%] right-[2%] sm:right-[6%] w-[62px] sm:w-[88px]" tilt="10deg" delay="0.7s" reduced={reduced} />
      <Polaroid src={STAGE_PHOTOS[2]} className="hidden md:block top-[38%] left-[2%] w-[78px]" tilt="7deg" delay="1.2s" reduced={reduced} />
      <Polaroid src={STAGE_PHOTOS[3]} className="hidden md:block top-[42%] right-[3%] w-[86px]" tilt="-8deg" delay="1.8s" reduced={reduced} />
      <Polaroid src={STAGE_PHOTOS[4]} className="bottom-[22%] left-[8%] sm:left-[14%] w-[56px] sm:w-[72px]" tilt="-6deg" delay="0.4s" reduced={reduced} />
      <Polaroid src={STAGE_PHOTOS[5]} className="bottom-[20%] right-[8%] sm:right-[15%] w-[58px] sm:w-[76px]" tilt="8deg" delay="1.4s" reduced={reduced} />

      <EditableSection path="hero" className="relative z-10 max-w-3xl mx-auto px-5 pt-16 pb-12 sm:pt-20 md:pt-24 md:pb-16 text-center">
        <motion.p
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          className="text-[10px] sm:text-[11px] uppercase tracking-[0.38em] text-white/40 mb-6"
        >
          <Editable path="hero.eyebrow">{p.txt('hero.eyebrow')}</Editable>
        </motion.p>
        <motion.h1
          initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.06, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
          className="font-serif text-[clamp(2.15rem,6.4vw,4.1rem)] font-medium leading-[1.08] mb-5"
        >
          <Editable path="hero.headline">{p.txt('hero.headline')}</Editable>
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.14 }}
          className="text-white/55 text-[15px] md:text-[16px] leading-relaxed max-w-lg mx-auto mb-8"
        >
          <Editable path="hero.sub">{p.txt('hero.sub')}</Editable>
        </motion.p>
        <motion.div
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="flex flex-wrap items-center justify-center gap-3"
        >
          <a
            href="#fillo"
            className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full text-[13px] font-semibold bg-white text-[#110e0c] hover:bg-[#f3eee7] transition-colors"
          >
            <Editable path="hero.cta">{p.txt('hero.cta')}</Editable>
            <ArrowRight size={14} />
          </a>
          <Link href="/krijo">
            <span className="inline-flex items-center gap-2 px-6 py-3.5 rounded-full text-[13px] font-semibold border border-white/20 text-white/80 hover:bg-white/5 transition-colors">
              <Editable path="hero.secondary">{p.txt('hero.secondary')}</Editable>
            </span>
          </Link>
        </motion.div>
        <p className="mt-8 text-[10px] uppercase tracking-[0.22em] text-white/30">
          <Editable path="hero.note">{p.txt('hero.note')}</Editable>
        </p>
      </EditableSection>
      <FilmMarquee />
    </section>
  );
}

function PhotoRiver() {
  const a = [...LIFE_PHOTOS, ...LIFE_PHOTOS];
  const b = [...LIFE_PHOTOS.slice(6), ...LIFE_PHOTOS.slice(0, 6), ...LIFE_PHOTOS.slice(6), ...LIFE_PHOTOS.slice(0, 6)];
  return (
    <div className="relative py-5 md:py-7 overflow-hidden" style={{ background: DARK }} aria-hidden>
      <AiAtmosphere photo={LIFE_PHOTOS[4]} />
      <div className="relative z-[1]">
      <div className="ai-film-slow flex w-max gap-2 md:gap-2.5 mb-2 md:mb-2.5">
        {a.map((src, i) => (
          <img
            key={`a-${i}`}
            src={src}
            alt=""
            className="block h-32 sm:h-44 md:h-56 w-auto aspect-[4/5] object-cover rounded-[2px]"
          />
        ))}
      </div>
      <div className="ai-film-rev flex w-max gap-2 md:gap-2.5">
        {b.map((src, i) => (
          <img
            key={`b-${i}`}
            src={src}
            alt=""
            className="block h-28 sm:h-40 md:h-48 w-auto aspect-[5/4] object-cover rounded-[2px] opacity-90"
          />
        ))}
      </div>
      </div>
    </div>
  );
}

function ChaosToOrder({ lang }: { lang: 'sq' | 'en' }) {
  const p = usePageFields();
  const pile = [
    WEDDING_PHOTOS[0], TRAVEL_PHOTOS[1], FAMILY_PHOTOS[1], FRIEND_PHOTOS[0],
    WEDDING_PHOTOS[4], PARTY_PHOTOS[0], TRAVEL_PHOTOS[3], FAMILY_PHOTOS[2],
  ];
  const page = WEDDING_PHOTOS.slice(0, 6);
  return (
    <section className="relative py-16 md:py-24 overflow-hidden" style={{ background: DARK }}>
      <AiAtmosphere photo={LIFE_PHOTOS[6]} />
      <div className="relative z-[1] max-w-6xl mx-auto px-5 md:px-8">
        <div className="grid lg:grid-cols-2 gap-10 lg:gap-16 items-center">
          <EditableSection path="story">
            <p className="text-[11px] uppercase tracking-[0.3em] text-white/35 mb-3">
              <Editable path="story.kicker">{p.txt('story.kicker')}</Editable>
            </p>
            <h2 className="font-serif text-[clamp(1.85rem,3.4vw,2.8rem)] font-medium leading-[1.12] text-[#f3eee7] mb-4">
              <Editable path="story.title">{p.txt('story.title')}</Editable>
            </h2>
            <p className="text-white/50 text-[15px] leading-relaxed max-w-md">
              <Editable path="story.body">{p.txt('story.body')}</Editable>
            </p>
          </EditableSection>
          <div className="grid sm:grid-cols-2 gap-6 sm:gap-8">
            <figure className="m-0" aria-hidden>
              <div className="relative aspect-[4/5]">
                {pile.map((src, i) => (
                  <motion.img
                    key={src}
                    src={src}
                    alt=""
                    className="absolute left-1/2 top-1/2 w-[46%] h-[58%] object-cover rounded-[2px] border border-white/70 shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
                    style={{ zIndex: i }}
                    initial={{ x: '-50%', y: '-50%', rotate: 0, opacity: 0 }}
                    whileInView={{
                      x: `calc(-50% + ${(i - 3.5) * 10}%)`,
                      y: `calc(-50% + ${(i % 4) * 6 - 8}%)`,
                      rotate: (i - 3.5) * 8,
                      opacity: 1,
                    }}
                    viewport={{ once: true, margin: '-40px' }}
                    transition={{ delay: i * 0.05, type: 'spring', stiffness: 160, damping: 16 }}
                  />
                ))}
              </div>
              <figcaption className="mt-3 text-center text-[10px] uppercase tracking-[0.18em] text-white/30">
                {L(lang, 'në telefon', 'on the phone')}
              </figcaption>
            </figure>
            <figure className="m-0" aria-hidden>
              <div className="relative aspect-[4/5] rounded-[2px] shadow-[0_24px_60px_rgba(0,0,0,0.4)] overflow-hidden bg-[#1a120c]">
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 gap-[3px] p-[3px]">
                  {page.map((src, i) => (
                    <motion.div
                      key={`g-${src}`}
                      className={`relative overflow-hidden ${i === 0 ? 'col-span-2 row-span-2' : ''}`}
                      initial={{ opacity: 0, y: 18 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, margin: '-40px' }}
                      transition={{ delay: 0.2 + i * 0.08, duration: 0.45 }}
                    >
                      <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
                    </motion.div>
                  ))}
                </div>
              </div>
              <figcaption className="mt-3 text-center text-[10px] uppercase tracking-[0.18em] text-white/30">
                {L(lang, 'në album', 'in the album')}
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}

const SPREADS = [
  { cover: WEDDING_PHOTOS[0], a: WEDDING_PHOTOS[2], b: WEDDING_PHOTOS[4], c: WEDDING_PHOTOS[3], by: { sq: 'Ana & Erjon · Dasmë', en: 'Ana & Erjon · Wedding' } },
  { cover: FAMILY_PHOTOS[0], a: FAMILY_PHOTOS[1], b: FAMILY_PHOTOS[2], c: FAMILY_PHOTOS[3], by: { sq: 'Familja · Tiranë', en: 'Family · Tirana' } },
  { cover: TRAVEL_PHOTOS[3], a: TRAVEL_PHOTOS[1], b: TRAVEL_PHOTOS[4], c: TRAVEL_PHOTOS[5], by: { sq: 'Vera në jug', en: 'Summer in the south' } },
  { cover: FRIEND_PHOTOS[0], a: FRIEND_PHOTOS[1], b: FRIEND_PHOTOS[2], c: FRIEND_PHOTOS[3], by: { sq: 'Miqësi', en: 'Friendship' } },
];

function LivingAlbum({ lang }: { lang: 'sq' | 'en' }) {
  const reduced = usePrefersReducedMotion();
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => setIdx(i => (i + 1) % SPREADS.length), 3400);
    return () => window.clearInterval(t);
  }, [reduced]);
  const s = SPREADS[idx];
  return (
    <section className="relative py-16 md:py-24 overflow-hidden" style={{ background: DARK }}>
      <AiAtmosphere photo={LIFE_PHOTOS[8]} reduced={reduced} />
      <div className="relative z-[1] max-w-5xl mx-auto px-5 md:px-8 text-center mb-8 md:mb-12">
        <p className="text-[11px] uppercase tracking-[0.3em] text-white/35 mb-3">
          {L(lang, 'albumi i hapur', 'the open album')}
        </p>
        <h2 className="font-serif text-[clamp(1.85rem,3.4vw,2.8rem)] font-medium leading-[1.12] text-[#f3eee7]">
          {L(lang, 'Faqet hapen vetë. Pastaj i rregulloni ju.', 'The pages turn themselves. You touch them after.')}
        </h2>
      </div>
      <div className="relative z-[1] max-w-[920px] mx-auto px-4" style={{ perspective: 1600 }}>
        <AnimatePresence mode="wait">
          <motion.div
            key={s.by.en}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="flex aspect-[3/2] items-stretch shadow-[0_30px_80px_rgba(0,0,0,0.45)]"
            style={{ transformStyle: 'preserve-3d' }}
          >
            <div
              className="relative w-[46%] min-h-0 overflow-hidden bg-[#1a1209]"
              style={{ transform: 'rotateY(5deg)', transformOrigin: 'right center' }}
            >
              <img src={s.cover} alt="" className={`${reduced ? '' : 'ai-ken'} absolute inset-0 w-full h-full object-cover`} />
              <p className="absolute bottom-4 left-3 right-3 font-serif italic text-white/90 text-[12px] sm:text-[14px] text-center drop-shadow">
                {L(lang, s.by.sq, s.by.en)}
              </p>
            </div>
            <div className="w-px bg-black/30 shrink-0" />
            <div
              className="relative w-[54%] min-h-0 overflow-hidden bg-[#f6f1ea]"
              style={{ transform: 'rotateY(-5deg)', transformOrigin: 'left center' }}
            >
              <div className="absolute inset-[4.5%] grid grid-rows-[minmax(0,1.2fr)_minmax(0,0.8fr)] gap-[4.5%] min-h-0">
                <div className="relative min-h-0 overflow-hidden">
                  <img src={s.a} alt="" className={`${reduced ? '' : 'ai-ken'} absolute inset-0 w-full h-full object-cover`} />
                </div>
                <div className="grid grid-cols-2 gap-[5%] min-h-0">
                  <div className="relative min-h-0 overflow-hidden">
                    <img src={s.b} alt="" className="absolute inset-0 w-full h-full object-cover" />
                  </div>
                  <div className="relative min-h-0 overflow-hidden">
                    <img src={s.c} alt="" className="absolute inset-0 w-full h-full object-cover" />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
        <div className="flex justify-center gap-2 mt-6">
          {SPREADS.map((sp, i) => (
            <button
              key={sp.by.en}
              type="button"
              aria-label={L(lang, sp.by.sq, sp.by.en)}
              onClick={() => setIdx(i)}
              className="h-1.5 rounded-full transition-all"
              style={{
                width: i === idx ? 22 : 8,
                background: i === idx ? '#f3eee7' : 'rgba(255,255,255,0.25)',
              }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function SlottingDemo({ lang }: { lang: 'sq' | 'en' }) {
  const slots = [
    { src: WEDDING_PHOTOS[0], label: { sq: 'Kopertina', en: 'Cover' }, className: 'col-span-2 row-span-2' },
    { src: WEDDING_PHOTOS[2], label: { sq: 'Faqja 02', en: 'Page 02' }, className: '' },
    { src: WEDDING_PHOTOS[4], label: { sq: 'Faqja 03', en: 'Page 03' }, className: '' },
    { src: WEDDING_PHOTOS[3], label: { sq: 'Faqja 04', en: 'Page 04' }, className: '' },
    { src: WEDDING_PHOTOS[5], label: { sq: 'Faqja 05', en: 'Page 05' }, className: '' },
    { src: WEDDING_PHOTOS[6], label: { sq: 'Faqja 06', en: 'Page 06' }, className: '' },
  ];
  return (
    <section className="py-16 md:py-24 bg-[#f7f4f0]">
      <div className="max-w-6xl mx-auto px-5 md:px-8">
        <div className="grid lg:grid-cols-[0.85fr_1.15fr] gap-10 lg:gap-14 items-center">
          <div>
            <p className="text-[11px] uppercase tracking-[0.3em] text-neutral-400 mb-3">
              {L(lang, 'si i vendosim', 'how we place them')}
            </p>
            <h2 className="font-serif text-[clamp(1.85rem,3.4vw,2.8rem)] font-medium leading-[1.12] mb-4" style={{ color: INK }}>
              {L(lang, 'E para bëhet kopertina. E fundit e mbyll. Të tjerat shkojnë në faqe.', 'The first opens. The last closes. The rest find a page.')}
            </h2>
            <p className="text-neutral-500 text-[15px] leading-relaxed mb-6">
              {L(
                lang,
                'Radhitini fotot si ka ndodhur. Ne i vendosim në faqe. Ju i ndryshoni para se t’i printojmë.',
                'Drag the photos into story order. We place them on the pages. You change anything before we print.',
              )}
            </p>
            <a href="#fillo" className="inline-flex items-center gap-2 text-[13px] font-semibold" style={{ color: INK }}>
              {L(lang, 'Provoni me fotot tuaja', 'Try it with your photos')}
              <ArrowRight size={14} />
            </a>
          </div>
          <div className="relative">
            <div className="relative aspect-[4/5] sm:aspect-[5/4] rounded-[2px] shadow-[0_28px_70px_rgba(42,34,24,0.14)] overflow-hidden bg-[#2A2218]">
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 gap-[3px] p-[3px]">
                {slots.map((s, i) => (
                  <motion.div
                    key={s.label.en}
                    className={`relative overflow-hidden bg-[#1a1410] ${s.className}`}
                    initial={{ opacity: 0, scale: 0.88, y: 28 }}
                    whileInView={{ opacity: 1, scale: 1, y: 0 }}
                    viewport={{ once: true, margin: '-50px' }}
                    transition={{ delay: 0.1 + i * 0.12, type: 'spring', stiffness: 180, damping: 18 }}
                  >
                    <img src={s.src} alt="" className="absolute inset-0 w-full h-full object-cover" />
                    <span className="absolute bottom-1.5 left-1.5 text-[9px] uppercase tracking-[0.16em] text-white/90 drop-shadow">
                      {L(lang, s.label.sq, s.label.en)}
                    </span>
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function PageRiver({ lang }: { lang: 'sq' | 'en' }) {
  const pages = [
    [WEDDING_PHOTOS[0], WEDDING_PHOTOS[2]],
    [WEDDING_PHOTOS[4], WEDDING_PHOTOS[3]],
    [FAMILY_PHOTOS[0], FAMILY_PHOTOS[1]],
    [TRAVEL_PHOTOS[1], TRAVEL_PHOTOS[3]],
    [FRIEND_PHOTOS[0], FRIEND_PHOTOS[1]],
    [TRAVEL_PHOTOS[4], TRAVEL_PHOTOS[5]],
    [FAMILY_PHOTOS[2], FAMILY_PHOTOS[3]],
    [WEDDING_PHOTOS[5], WEDDING_PHOTOS[6]],
  ];
  const strip = [...pages, ...pages];
  return (
    <section className="py-12 md:py-16 overflow-hidden bg-white">
      <p className="text-center text-[11px] uppercase tracking-[0.3em] text-neutral-400 mb-8">
        {L(lang, 'faqet, si kur e mbani albumin në dorë', 'pages that move, like the album in your hands')}
      </p>
      <div className="ai-film-slow flex w-max gap-4 md:gap-5 px-2" aria-hidden>
        {strip.map((pair, i) => (
          <div
            key={i}
            className="flex w-[240px] sm:w-[300px] md:w-[360px] aspect-[8/5] bg-[#2A2218] p-[3px] shadow-[0_16px_40px_rgba(42,34,24,0.1)]"
          >
            <div className="relative w-1/2 min-h-0 overflow-hidden">
              <img src={pair[0]} alt="" className="absolute inset-0 w-full h-full object-cover" />
            </div>
            <div className="w-px bg-black/40 shrink-0" />
            <div className="relative w-1/2 min-h-0 overflow-hidden">
              <img src={pair[1]} alt="" className="absolute inset-0 w-full h-full object-cover" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function WizardRail({ step, lang }: { step: 1 | 2 | 3; lang: 'sq' | 'en' }) {
  const items = [
    { n: '01', sq: 'Rasti', en: 'Memory' },
    { n: '02', sq: 'Fotot', en: 'Photos' },
    { n: '03', sq: 'Albumi', en: 'Album' },
  ];
  return (
    <ol className="flex items-center justify-center gap-0 mb-8 md:mb-10">
      {items.map((it, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        const on = step === n;
        const done = step > n;
        return (
          <React.Fragment key={it.n}>
            <li className="flex flex-col items-center gap-1 min-w-[68px]">
              <span className={`font-serif text-[13px] ${on || done ? 'text-[#2A2218]' : 'text-neutral-300'}`}>{it.n}</span>
              <span className={`text-[10px] uppercase tracking-[0.16em] font-semibold ${on ? 'text-[#2A2218]' : done ? 'text-neutral-500' : 'text-neutral-300'}`}>
                {lang === 'sq' ? it.sq : it.en}
              </span>
            </li>
            {i < 2 && (
              <div className={`h-px w-8 md:w-16 mb-3 ${step > n ? 'bg-[#2A2218]' : 'bg-neutral-200'}`} />
            )}
          </React.Fragment>
        );
      })}
    </ol>
  );
}

export default function AlbumAI() {
  return (
    <LivePageRoot slug="album-ai">
      <AlbumAIView />
    </LivePageRoot>
  );
}

function AlbumAIView() {
  const { t, lang } = useLanguage();
  const p = usePageFields();
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [topic, setTopic] = useState<string>('');
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [selectedSizeId, setSelectedSizeId] = useState<number | null>(null);
  const sizeTouchedRef = useRef(false);
  const [generating, setGenerating] = useState(false);
  const [genStageIndex, setGenStageIndex] = useState(0);
  const [genDone, setGenDone] = useState(false);
  const [genReveal, setGenReveal] = useState(false);
  const [revealPhotos, setRevealPhotos] = useState<string[]>([]);
  const [genError, setGenError] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const resumedRef = useRef(false);
  /** Sync lock — React state alone can miss a double-tap before re-render. */
  const genLockRef = useRef(false);
  /** Project from a failed attempt, reused on retry instead of leaving a duplicate. */
  const draftProjectRef = useRef<{ id: number; key: string } | null>(null);

  const { data: categories, isLoading: loadingCat } = useListCategories();
  const { data: subcategories } = useListSubcategories(categoryId ?? 0, {
    query: { enabled: categoryId != null } as any,
  });
  const { data: bookSizes } = useListBookSizes();
  const { data: settings } = useGetAppSettings();
  const createProject = useCreateProject();
  const addProjectPage = useAddProjectPage();

  const siteSettings = settings as any;
  const bookCreationEnabled = siteSettings?.bookCreationEnabled !== false;

  const doneCount = photos.filter(p => p.status === 'done').length;
  const uploadingCount = photos.filter(p => p.status === 'uploading').length;
  const errorCount = photos.filter(p => p.status === 'error').length;
  const canGenerate = doneCount >= MIN_PHOTOS && categoryId !== null && uploadingCount === 0 && bookCreationEnabled;

  // Auto-pick the smallest size whose minPages fits the desired inner-page
  // count for the current photo tally — same heuristic used at generation
  // time, but surfaced here so the user can see and override it up front.
  const recommendedSize = React.useMemo(() => {
    const desiredInner = suggestInnerPageCount(doneCount, 4);
    const sizes = ((bookSizes as any[]) || []).slice().sort((a, b) => a.minPages - b.minPages);
    return sizes.filter(s => s.minPages <= desiredInner).pop() || sizes[0] || null;
  }, [bookSizes, doneCount]);

  // Keep the selection pinned to the recommendation as photo count changes,
  // unless the user has explicitly picked a different size.
  useEffect(() => {
    if (sizeTouchedRef.current) return;
    if (recommendedSize) setSelectedSizeId(recommendedSize.id);
  }, [recommendedSize]);

  const selectedSize = ((bookSizes as any[]) || []).find(s => s.id === selectedSizeId) || recommendedSize || null;

  // ── Upload handling ──────────────────────────────────────────────────────
  // A small worker pool: items are pushed onto a queue and drained up to
  // UPLOAD_CONCURRENCY at a time, instead of firing every fetch at once.
  const uploadQueueRef = useRef<PhotoItem[]>([]);
  const activeUploadsRef = useRef(0);

  const uploadOne = useCallback(async (item: PhotoItem) => {
    if (!item.file) return;
    setPhotos(prev => prev.map(p => p.id === item.id ? { ...p, status: 'uploading' } : p));
    try {
      // Keep AI-builder photos on-device until order (same as the editor).
      const url = await storeBuilderPhoto(DRAFT_PROJECT_ID, item.file);
      setPhotos(prev => prev.map(p => p.id === item.id ? { ...p, status: 'done', url } : p));
    } catch (e) {
      console.error('Photo upload failed', e);
      setPhotos(prev => prev.map(p => p.id === item.id ? { ...p, status: 'error' } : p));
    }
  }, []);

  // Pulls queued items until the concurrency cap is hit; each finished slot
  // re-triggers itself so the queue keeps draining without ever exceeding
  // UPLOAD_CONCURRENCY simultaneous requests.
  const pumpQueue = useCallback(() => {
    while (activeUploadsRef.current < UPLOAD_CONCURRENCY && uploadQueueRef.current.length > 0) {
      const item = uploadQueueRef.current.shift()!;
      activeUploadsRef.current += 1;
      uploadOne(item).finally(() => {
        activeUploadsRef.current -= 1;
        pumpQueue();
      });
    }
  }, [uploadOne]);

  const enqueueUpload = useCallback((item: PhotoItem) => {
    uploadQueueRef.current.push(item);
    pumpQueue();
  }, [pumpQueue]);

  const addFiles = useCallback((files: FileList | File[]) => {
    // Accept HEIC/empty MIME from phones — same gate as the editor.
    const imgFiles = Array.from(files).filter(f => isSafeImageFile(f));
    if (!imgFiles.length) return;
    setPhotos(prev => {
      const room = MAX_PHOTOS - prev.length;
      const toAdd = imgFiles.slice(0, Math.max(0, room)).map(file => ({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'pending' as UploadStatus,
      }));
      // Queue uploads for the newly added items (outside setState, next tick);
      // the pool drains them at UPLOAD_CONCURRENCY at a time.
      setTimeout(() => toAdd.forEach(item => enqueueUpload(item)), 0);
      return [...prev, ...toAdd];
    });
  }, [enqueueUpload]);

  const removePhoto = useCallback((id: string) => {
    setPhotos(prev => {
      const item = prev.find(p => p.id === id);
      if (item) URL.revokeObjectURL(item.previewUrl);
      return prev.filter(p => p.id !== id);
    });
  }, []);

  const movePhoto = useCallback((from: number, to: number) => {
    setPhotos((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }, []);
  const dragPhotoIndex = useRef<number | null>(null);

  const retryPhoto = useCallback((id: string) => {
    setPhotos(prev => {
      const item = prev.find(p => p.id === id);
      if (item) setTimeout(() => enqueueUpload(item), 0);
      return prev;
    });
  }, [enqueueUpload]);

  // Aggregate retry for when several uploads fail at once (e.g. a network
  // blip mid-batch) — re-queues every item currently in 'error' status.
  const retryAllFailed = useCallback(() => {
    setPhotos(prev => {
      const failed = prev.filter(p => p.status === 'error');
      setTimeout(() => failed.forEach(item => enqueueUpload(item)), 0);
      return prev;
    });
  }, [enqueueUpload]);

  useEffect(() => () => { photos.forEach(p => URL.revokeObjectURL(p.previewUrl)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Generation ───────────────────────────────────────────────────────────
  const runGeneration = useCallback(async (catId: number, photoUrls: string[], sizeId: number) => {
    if (genLockRef.current) return;
    genLockRef.current = true;
    setGenerating(true);
    setGenDone(false);
    setGenReveal(false);
    // Prefer blob preview URLs — `local-photo:` cannot paint in a raw <img>.
    const previewForReveal = photos
      .filter((p) => p.status === 'done' && (p.previewUrl || p.url))
      .slice(0, 12)
      .map((p) => p.previewUrl || p.url!);
    setRevealPhotos(previewForReveal.length ? previewForReveal : photoUrls.slice(0, 12));
    setGenStageIndex(0);
    setGenError(null);
    try {
      const cat = (categories as any[])?.find((c: any) => c.id === catId);
      const designCatalog = buildDesignCatalog(
        siteSettings?.designOverrides,
        parseCustomDesigns(siteSettings?.customDesigns),
        parseDesignDisplay(siteSettings?.designDisplay),
      );
      // Designs the admin hid must not come back through the AI.
      const hiddenIds = new Set<string>(siteSettings?.hiddenDesignIds || []);
      const visibleDesigns = designCatalog.filter((d) => !hiddenIds.has(d.id));
      const designCategoryKey =
        resolveDesignCategory(cat)
        || resolveDesignCategoryFromQuery(cat?.slug, null, designCatalog.length ? designCatalog : DESIGNS)
        || 'Modern';

      if (!photoUrls.length) {
        throw new Error('NO_PHOTOS');
      }

      setGenStageIndex(0); // project
      const chosenSize = ((bookSizes as any[]) || []).find(s => s.id === sizeId);
      if (!chosenSize) throw new Error('No album sizes available');
      // Dense enough to fill every page with a layout (meets book minPages).
      const desiredInner = suggestInnerPageCount(photoUrls.length, chosenSize.minPages || 4);
      const finalInner = Math.max(desiredInner, chosenSize.minPages || 4);

      const cleanTopic = topic.trim().slice(0, 60);
      const title = resolveTopic(cleanTopic, lang as 'sq' | 'en', designCategoryKey)?.title
        || (lang === 'sq' ? 'Albumi im me AI' : 'My AI Album');
      const aspectsPromise = measureAspects(photos.filter((p) => p.status === 'done'));
      const draftKey = `${chosenSize.id}|${title}`;
      let project: { id: number };
      if (draftProjectRef.current?.key === draftKey) {
        project = { id: draftProjectRef.current.id };
      } else {
        project = await createProject.mutateAsync({ data: { bookSizeId: chosenSize.id, title } });
        draftProjectRef.current = { id: project.id, key: draftKey };
      }
      try {
        await reassignLocalPhotos(DRAFT_PROJECT_ID, project.id);
      } catch { /* non-fatal — photos still resolve by id */ }

      setGenStageIndex(1); // pages
      let fresh = await getProject(project.id);
      let innerPages = (fresh.pages as any[]).filter(p => p.pageType === 'inner');
      let maxPageNumber = Math.max(0, ...(fresh.pages as any[]).map(p => p.pageNumber ?? 0));
      const missing = finalInner - innerPages.length;
      if (missing > 0) {
        // Small concurrent batches — sequential adds were slow; unbounded
        // parallel adds hammered the API on large albums.
        const ADD_BATCH = 4;
        for (let i = 0; i < missing; ) {
          const chunk = Math.min(ADD_BATCH, missing - i);
          const ops = [];
          for (let j = 0; j < chunk; j++) {
            maxPageNumber += 1;
            ops.push(addProjectPage.mutateAsync({
              projectId: project.id,
              data: { pageNumber: maxPageNumber, pageType: 'inner' },
            }));
          }
          await Promise.all(ops);
          i += chunk;
        }
        fresh = await getProject(project.id);
        innerPages = (fresh.pages as any[]).filter(p => p.pageType === 'inner');
      }
      innerPages = innerPages.slice().sort((a, b) => (a.pageNumber ?? 0) - (b.pageNumber ?? 0));

      setGenStageIndex(2); // design
      const aspects = await aspectsPromise;
      const album = generateAlbum(
        designCategoryKey,
        photoUrls,
        innerPages.length,
        lang as 'sq' | 'en',
        {
          widthCm: Number(chosenSize.widthCm),
          heightCm: Number(chosenSize.heightCm),
        },
        visibleDesigns.length ? visibleDesigns : designCatalog,
        { topic: cleanTopic, aspects },
      );

      const frontCoverPage = (fresh.pages as any[]).find(p => p.pageType === 'front_cover');
      const insideCoverPage = (fresh.pages as any[]).find(
        p => p.pageType === 'inside_cover' || p.pageType === 'inside_front_cover',
      );
      const insideBackPage = (fresh.pages as any[]).find(
        p => p.pageType === 'inside_back_cover',
      );
      const backCoverPage = (fresh.pages as any[]).find(p => p.pageType === 'back_cover');

      setGenStageIndex(3); // save
      // The editor's bulk save: a whole album in a few requests, not one per page.
      const savePages = async (jobs: { pageId: number; elements: any[] }[], attempts = 3) => {
        const body = JSON.stringify({
          pagesJson: JSON.stringify(jobs.map((j) => ({ id: j.pageId, contentJson: JSON.stringify(j.elements) }))),
        });
        for (let attempt = 1; ; attempt++) {
          let failure: Error;
          let retryable = true;
          try {
            const r = await authFetch(`/api/projects/${project.id}/auto-save`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body,
            });
            if (r.ok) return;
            const text = await r.text().catch(() => '');
            failure = new Error(`Save failed (${r.status}): ${text.slice(0, 160)}`);
            retryable = r.status >= 500 || r.status === 429 || r.status === 408;
          } catch (err) {
            failure = err instanceof Error ? err : new Error(String(err));
          }
          if (!retryable || attempt >= attempts) throw failure;
          await new Promise(r => setTimeout(r, 400 * attempt));
        }
      };

      const saveJobs: { pageId: number; elements: any[] }[] = [];
      if (frontCoverPage) saveJobs.push({ pageId: frontCoverPage.id, elements: album.frontCover });
      // Inside linings stay locked endpapers — clear any leftover editable content.
      if (insideCoverPage) saveJobs.push({ pageId: insideCoverPage.id, elements: [] });
      if (insideBackPage) saveJobs.push({ pageId: insideBackPage.id, elements: [] });
      if (backCoverPage) saveJobs.push({ pageId: backCoverPage.id, elements: album.backCover });
      innerPages.forEach((page, i) => {
        if (album.innerPages[i]) saveJobs.push({ pageId: page.id, elements: album.innerPages[i] });
      });

      const BATCH = 20;
      for (let i = 0; i < saveJobs.length; i += BATCH) {
        await savePages(saveJobs.slice(i, i + BATCH));
      }
      draftProjectRef.current = null;

      sessionStorage.removeItem(SS_KEY);
      setGenDone(true);
      setGenReveal(true);
      // Reveal collage plays, then hand off to the editor.
      await new Promise(r => setTimeout(r, 1200));
      setLocation(`/editor/${project.id}`);
    } catch (e: any) {
      console.error('Album generation failed', e);
      if (e?.status === 403 || e?.status === 404) draftProjectRef.current = null;
      const isAuthError = e?.message?.includes('401') || /token|unauthor/i.test(String(e?.message ?? ''));
      const isLimitError = e?.data?.code === 'PENDING_BOOKS_LIMIT_REACHED';
      const isNoPhotos = e?.message === 'NO_PHOTOS';
      setGenError(isLimitError
        ? pendingBooksLimitMessage(lang, Number(e?.data?.limit) || 10)
        : isNoPhotos
        ? (lang === 'sq'
          ? 'Shto të paktën disa foto, pastaj krijo albumin.'
          : 'Upload some photos before generating your album.')
        : isAuthError
        ? (lang === 'sq'
          ? 'Sesioni ka skaduar. Hyni përsëri dhe provoni sërish.'
          : 'Your session expired. Please log in again and retry.')
        : (lang === 'sq'
          ? 'Albumi nuk u krijua. Provoni përsëri.'
          : 'Album generation failed. Please try again.'));
      setGenerating(false);
      setGenDone(false);
      setGenReveal(false);
    } finally {
      genLockRef.current = false;
    }
  }, [categories, bookSizes, createProject, addProjectPage, lang, setLocation, siteSettings, photos, topic]);

  /** Keep the wizard in view when the step changes (Continue is often at the bottom). */
  const scrollWizardIntoView = useCallback(() => {
    const run = () => {
      const el = document.getElementById('fillo');
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY - 72;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    };
    // Wait for AnimatePresence to swap the step panel before scrolling.
    requestAnimationFrame(() => {
      setTimeout(run, 80);
    });
  }, []);

  // Step 2 "Continue" → move to the size-confirmation step instead of
  // generating immediately, so the user sees (and can change) the size/price
  // before the project is created.
  const handleContinueToSize = useCallback(() => {
    if (!canGenerate || categoryId === null || generating) return;
    if (!isAuthenticated) {
      const donePhotos = photos
        .filter(p => p.status === 'done' && p.url)
        .map(p => ({ id: p.id, url: p.url }));
      sessionStorage.setItem(SS_KEY, JSON.stringify({ categoryId, topic, photos: donePhotos }));
      setLocation('/regjistrohu?next=/album-ai');
      return;
    }
    setStep(3);
    scrollWizardIntoView();
  }, [canGenerate, categoryId, generating, isAuthenticated, photos, topic, setLocation, scrollWizardIntoView]);

  const handleGenerate = useCallback(() => {
    if (!canGenerate || categoryId === null || generating || !selectedSize) return;
    const photoUrls = photos.filter(p => p.status === 'done' && p.url).map(p => p.url!);
    runGeneration(categoryId, photoUrls, selectedSize.id);
  }, [canGenerate, categoryId, photos, generating, runGeneration, selectedSize]);

  // Category pick and photo upload both work for a signed-out visitor —
  // uploads hit an anonymous endpoint — so we let them browse the whole
  // flow first and only ask them to register once they try to move past
  // the upload step, with everything they've already done preserved.
  const handleCategorySelect = useCallback((catId: number) => {
    // A theme picked for another category would carry the wrong text over.
    if (catId !== categoryId) setTopic('');
    setCategoryId(catId);
    setStep(2);
    scrollWizardIntoView();
  }, [categoryId, scrollWizardIntoView]);

  // Resume after a login/register redirect: restore the chosen category
  // AND the already-uploaded photos (by URL — no need to re-upload), then
  // jump straight to the size step so nothing has to be redone.
  useEffect(() => {
    if (!isAuthenticated || resumedRef.current) return;
    const raw = sessionStorage.getItem(SS_KEY);
    if (!raw) return;
    resumedRef.current = true;
    sessionStorage.removeItem(SS_KEY);
    try {
      const { categoryId: catId, topic: savedTopic, photos: savedPhotos } = JSON.parse(raw);
      if (typeof savedTopic === 'string') setTopic(savedTopic);
      if (typeof catId === 'number') setCategoryId(catId);
      if (Array.isArray(savedPhotos) && savedPhotos.length > 0) {
        void (async () => {
          const restored: PhotoItem[] = await Promise.all(
            savedPhotos.map(async (p: any) => {
              const url = String(p.url || '');
              let previewUrl = url;
              if (isLocalPhotoSrc(url)) {
                previewUrl = (await resolveDisplayUrl(url)) || url;
              }
              return {
                id: String(p.id || url),
                previewUrl,
                status: 'done' as UploadStatus,
                url,
              };
            }),
          );
          setPhotos(restored);
        })();
      }
      setStep(3);
      scrollWizardIntoView();
    } catch (e) { console.error('Failed to resume album selection', e); }
  }, [isAuthenticated, scrollWizardIntoView]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragActive(false);
    if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
  }, [addFiles]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <MarketingLayout>
      <SEOMeta
        title={p.txtAll('seo.title')}
        description={p.txtAll('seo.description')}
        path="/album-ai"
      />

      <div style={{ background: PAPER }} className="min-h-[calc(100dvh-48px)] md:min-h-[calc(100dvh-54px)]">

        <AlbumHero />

        {!bookCreationEnabled && (
          <div className="max-w-3xl mx-auto px-4 mb-6">
            <div className="flex items-center gap-3 px-5 py-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm">
              {lang === 'sq' ? 'Për momentin nuk mund të krijoni albume.' : 'Album creation is temporarily unavailable.'}
            </div>
          </div>
        )}

        <div id="fillo" className="max-w-4xl mx-auto px-4 md:px-8 py-12 md:py-16">
          <div className="rounded-[1.75rem] border border-neutral-200/80 bg-white/75 shadow-[0_18px_50px_rgba(42,34,24,0.06)] px-4 py-8 sm:px-8 md:px-10 md:py-11">
          {!generating && <WizardRail step={step} lang={lang} />}
          {step > 1 && !generating && (
            <button
              onClick={() => {
                setStep(s => (s - 1) as 1 | 2);
                scrollWizardIntoView();
              }}
              className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] font-semibold text-neutral-400 hover:text-neutral-800 mb-6 transition-colors group"
            >
              <ArrowLeft size={13} className="transition-transform group-hover:-translate-x-0.5" />
              {lang === 'sq' ? 'Kthehu' : 'Back'}
            </button>
          )}

          <AnimatePresence mode="wait" initial={false}>
            {generating ? (
              <motion.div
                key="generating"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="relative flex flex-col items-center justify-center py-16 md:py-20 text-center overflow-hidden min-h-[420px]"
              >
                {/* Soft vignette + drifting orbs */}
                <div className="absolute inset-0 pointer-events-none overflow-hidden">
                  <motion.div
                    className="absolute -top-24 left-1/2 -translate-x-1/2 w-[520px] h-[520px] rounded-full"
                    style={{ background: 'radial-gradient(circle, rgba(23,23,23,0.06) 0%, transparent 68%)' }}
                    animate={{ scale: [1, 1.08, 1], opacity: [0.55, 0.9, 0.55] }}
                    transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  {[0, 1, 2].map(i => (
                    <motion.div
                      key={i}
                      className="absolute left-1/2 top-1/2 rounded-full"
                      style={{
                        width: 200 + i * 100, height: 200 + i * 100,
                        marginLeft: -(100 + i * 50), marginTop: -(100 + i * 50),
                        border: '1px solid rgba(23,23,23,0.07)',
                      }}
                      animate={{ rotate: i % 2 === 0 ? 360 : -360 }}
                      transition={{ duration: 18 + i * 7, repeat: Infinity, ease: 'linear' }}
                    />
                  ))}
                </div>

                <AnimatePresence mode="wait">
                  {genReveal ? (
                    <motion.div
                      key="reveal"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="relative z-10 w-full max-w-lg mx-auto"
                    >
                      {/* Photo bloom — user's photos fan in before the editor opens */}
                      <div className="relative h-56 md:h-64 mb-8">
                        {(revealPhotos.length ? revealPhotos : photos.filter(p => p.previewUrl).slice(0, 9).map(p => p.previewUrl))
                          .slice(0, 9)
                          .map((src, i) => {
                            const angle = (i - 4) * 7;
                            const x = (i - 4) * 28;
                            const y = Math.abs(i - 4) * 4;
                            return (
                              <motion.div
                                key={`${src}-${i}`}
                                className="absolute left-1/2 top-1/2 w-20 h-28 md:w-24 md:h-32 rounded-lg overflow-hidden shadow-lg border border-white/80"
                                style={{ zIndex: i }}
                                initial={{ opacity: 0, scale: 0.5, x: '-50%', y: '-40%', rotate: 0 }}
                                animate={{
                                  opacity: 1,
                                  scale: 1,
                                  x: `calc(-50% + ${x}px)`,
                                  y: `calc(-50% + ${y}px)`,
                                  rotate: angle,
                                }}
                                transition={{
                                  type: 'spring',
                                  stiffness: 220,
                                  damping: 18,
                                  delay: 0.05 + i * 0.06,
                                }}
                              >
                                <LocalPhotoImg
                                  src={src}
                                  className="w-full h-full object-cover"
                                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                  draggable={false}
                                />
                              </motion.div>
                            );
                          })}
                      </div>

                      <motion.div
                        initial={{ scale: 0.7, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 260, damping: 16, delay: 0.35 }}
                        className="mx-auto w-14 h-14 rounded-full bg-emerald-500 flex items-center justify-center mb-4 shadow-md"
                      >
                        <PartyPopper size={22} className="text-white" />
                      </motion.div>
                      <motion.h2
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.45 }}
                        className="font-serif text-xl md:text-2xl font-medium text-neutral-900 mb-2"
                      >
                        {L(lang, 'Albumi juaj është gati', 'Your album is ready')}
                      </motion.h2>
                      <motion.p
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 0.55 }}
                        className="text-sm text-neutral-500"
                      >
                        {lang === 'sq' ? 'Duke hapur albumin…' : 'Opening your album…'}
                      </motion.p>
                    </motion.div>
                  ) : genDone ? (
                    <motion.div
                      key="done"
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ type: 'spring', stiffness: 260, damping: 16 }}
                      className="relative z-10 flex flex-col items-center"
                    >
                      <div className="w-16 h-16 rounded-full bg-emerald-500 flex items-center justify-center mb-6">
                        <PartyPopper size={26} className="text-white" />
                      </div>
                      <h2 className="font-serif text-xl font-medium text-neutral-900 mb-6">
                        {L(lang, 'Albumi u përgatit.', 'Your album is ready.')}
                      </h2>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="working"
                      initial={{ scale: 0.9, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      className="relative z-10 flex flex-col items-center w-full"
                    >
                      {/* Mini photo orbit while designing */}
                      <div className="relative w-28 h-28 mb-6">
                        <motion.div
                          className="absolute inset-0 rounded-full flex items-center justify-center shadow-xl"
                          style={{ background: INK }}
                          animate={{ rotate: [0, -5, 5, 0] }}
                          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                        >
                          <Wand2 size={26} className="text-white" />
                        </motion.div>
                        {photos.filter(p => p.status === 'done' && (p.url || p.previewUrl)).slice(0, 6).map((p, i) => {
                          const a = (i / 6) * Math.PI * 2;
                          const r = 58;
                          return (
                            <motion.div
                              key={p.id}
                              className="absolute w-9 h-9 rounded-md overflow-hidden border-2 border-white shadow-md"
                              style={{ left: '50%', top: '50%', marginLeft: -18, marginTop: -18 }}
                              initial={{ opacity: 0, scale: 0.4 }}
                              animate={{
                                opacity: 1,
                                scale: 1,
                                x: Math.cos(a) * r,
                                y: Math.sin(a) * r,
                              }}
                              transition={{ delay: i * 0.08, type: 'spring', stiffness: 200, damping: 16 }}
                            >
                              <LocalPhotoImg
                                src={p.previewUrl || p.url!}
                                className="w-full h-full object-cover"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                draggable={false}
                              />
                            </motion.div>
                          );
                        })}
                      </div>

                      <h2 className="font-serif text-xl font-medium mb-2" style={{ color: INK }}>
                        {L(lang, 'Duke përgatitur albumin…', 'Preparing your album…')}
                      </h2>
                      <p className="text-sm text-neutral-500 mb-8 max-w-xs">
                        {L(
                          lang,
                          'Po zgjedhim kopertinën dhe i vendosim fotot — pastaj i prekni ju.',
                          'Choosing the cover and placing your photos — then you touch them.',
                        )}
                      </p>

                      {/* Stage stepper */}
                      <div className="flex items-center gap-1.5">
                        {GEN_STAGES.map((stg, i) => {
                          const StageIcon = stg.icon;
                          const state = genDone || i < genStageIndex ? 'done' : i === genStageIndex ? 'active' : 'pending';
                          return (
                            <React.Fragment key={stg.key}>
                              <div className="flex flex-col items-center gap-1.5 w-[76px]">
                                <div
                                  className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors duration-300 ${
                                    state === 'done' ? 'bg-neutral-900 border-neutral-900 text-white'
                                      : state === 'active' ? 'bg-white border-neutral-900 text-neutral-900'
                                      : 'bg-white border-neutral-200 text-neutral-300'
                                  }`}
                                >
                                  {state === 'done' ? <Check size={13} /> : state === 'active'
                                    ? <Loader2 size={13} className="animate-spin" />
                                    : <StageIcon size={13} />}
                                </div>
                                <span className={`text-[9.5px] uppercase tracking-[0.06em] leading-tight text-center ${
                                  state === 'pending' ? 'text-neutral-300' : 'text-neutral-500'
                                }`}>
                                  {lang === 'sq' ? stg.sq : stg.en}
                                </span>
                              </div>
                              {i < GEN_STAGES.length - 1 && (
                                <div className={`h-px w-4 -mt-4 transition-colors duration-300 ${
                                  i < genStageIndex || genDone ? 'bg-neutral-900' : 'bg-neutral-200'
                                }`} />
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            ) : step === 1 ? (
              <motion.div
                key="s1"
                initial={{ y: 10 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
              >
                <h2 className="text-xl md:text-2xl font-serif font-medium leading-tight mb-2 text-center" style={{ color: INK }}>
                  {L(lang, 'Për cilin kujtim e bëjmë albumin?', 'Which memory becomes the album?')}
                </h2>
                <p className="text-sm text-neutral-500 text-center mb-7 max-w-md mx-auto">
                  {L(lang, 'Ngjyrat, shkronjat dhe kopertina dalin nga ajo që zgjidhni — dasmë, udhëtim, familje.', 'Palette, type and cover follow the story you pick — wedding, travel, family.')}
                </p>

                {loadingCat ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {DEFAULT_CATEGORIES.map((c) => (
                      <div
                        key={c.slug}
                        className="relative rounded-2xl overflow-hidden"
                        style={{ aspectRatio: '3/4', minHeight: 168, WebkitTransform: 'translateZ(0)' }}
                      >
                        <CategoryCoverImg nameAl={c.nameAl} slug={c.slug} alt={c.nameAl} />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/18 to-transparent" />
                        <p className="absolute bottom-3 left-3 right-3 text-white font-serif text-sm">
                          {lang === 'en' ? c.nameEn : c.nameAl}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {dedupeMergedCategories(categories as any[]).map((cat: any, i: number) => {
                      return (
                        <motion.div
                          key={cat.id}
                          {...coverPressable(() => handleCategorySelect(cat.id), lang === 'en' ? (cat.nameEn || cat.nameAl) : cat.nameAl)}
                          className="group relative w-full rounded-2xl overflow-hidden cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900"
                          style={{ aspectRatio: '3/4', minHeight: 168, WebkitTransform: 'translateZ(0)', opacity: 1 }}
                          initial={false}
                          whileHover={{ y: -3 }}
                          whileTap={{ scale: 0.97 }}
                        >
                          <CategoryCoverImg
                            nameAl={cat.nameAl}
                            coverImage={cat.coverImage}
                            slug={cat.slug}
                            alt={cat.nameAl}
                            className="absolute inset-0 transition-transform duration-500 ease-out group-hover:scale-105"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/18 to-transparent" />
                          <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300 ring-1 ring-inset ring-white/40 rounded-2xl" />
                          <div className="absolute bottom-0 left-0 right-0 p-3.5 text-left">
                            <span className="text-xl block mb-1 leading-none">{cat.iconEmoji}</span>
                            <h3 className="text-white font-serif text-sm font-medium leading-tight">
                              {lang === 'en' ? (cat.nameEn || cat.nameAl) : cat.nameAl}
                            </h3>
                          </div>
                          <div className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                            <ChevronRight size={13} className="text-white" />
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
            ) : step === 2 ? (
              <motion.div
                key="s2"
                initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
              >
                <h2 className="text-xl md:text-2xl font-serif font-medium leading-tight mb-2 text-center" style={{ color: INK }}>
                  {L(lang, 'Radhitini fotot si ka ndodhur', 'Lay the photos in story order')}
                </h2>
                <p className="text-sm text-neutral-500 text-center mb-6 max-w-md mx-auto">
                  {L(
                    lang,
                    `Të paktën ${MIN_PHOTOS} foto. E para bëhet kopertina, e fundit e mbyll. Tërhiqini për t’i rregulluar.`,
                    `At least ${MIN_PHOTOS} photos. The first becomes the cover, the last closes the album. Drag to reorder.`,
                  )}
                </p>

                {genError && (
                  <div className="mb-4 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm text-center">
                    {genError}
                  </div>
                )}

                {errorCount > 0 && (
                  <div className="mb-4 flex flex-wrap items-center justify-center gap-3 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm text-center">
                    <span>
                      {lang === 'sq'
                        ? (errorCount === 1
                          ? '1 foto nuk u ngarkua.'
                          : `${errorCount} foto nuk u ngarkuan.`)
                        : (errorCount === 1
                          ? '1 photo failed to upload.'
                          : `${errorCount} photos failed to upload.`)}
                    </span>
                    <button
                      onClick={retryAllFailed}
                      className="px-3 py-1 rounded-full bg-red-700 text-white text-[11px] uppercase tracking-[0.08em] font-semibold hover:bg-red-800 active:scale-95 transition-all"
                    >
                      {lang === 'sq' ? 'Provo përsëri' : 'Retry all'}
                    </button>
                  </div>
                )}

                {/* Mini-category / destination / theme picker */}
                {(() => {
                  const selectedCatObj = (categories as any[])?.find((c: any) => c.id === categoryId);
                  const catKey = resolveDesignCategory(selectedCatObj) || 'Travel';
                  const presetsByCat: Record<string, { sq: string[]; en: string[] }> = {
                    Travel: {
                      sq: ['Lefkada', 'Ksamil', 'Sarandë', 'Santorini', 'Paris', 'Romë', 'Amalfi', 'Theth'],
                      en: ['Lefkada', 'Ksamil', 'Saranda', 'Santorini', 'Paris', 'Rome', 'Amalfi', 'Theth'],
                    },
                    Wedding: {
                      sq: ['Dasma jonë', 'Fejesa', 'Muaji i mjaltit', 'Dashuri'],
                      en: ['Our Wedding', 'Engagement', 'Honeymoon', 'Love Story'],
                    },
                    'Baby & Family': {
                      sq: ['Pushime verore', 'Vitet e vogla', 'Familja jonë', 'Krishtlindje'],
                      en: ['Summer Holiday', 'Little Years', 'Our Family', 'Christmas'],
                    },
                    Friendship: {
                      sq: ['Pushime me shoqëri', 'Ditëlindje', 'Festë', 'Aventurë'],
                      en: ['Trip with Friends', 'Birthday', 'Party', 'Adventure'],
                    },
                  };
                  const dbSubs = ((subcategories as any[]) || [])
                    .map((s: any) => String(lang === 'en' ? (s.nameEn || s.nameAl || '') : (s.nameAl || s.nameEn || '')).trim())
                    .filter(Boolean);
                  const presets = (presetsByCat[catKey]?.[lang] || presetsByCat.Travel[lang]);
                  const chips = Array.from(new Set([...dbSubs, ...presets])).slice(0, 10);
                  return (
                    <div className="mb-5 rounded-2xl border border-neutral-200/80 bg-[#FAF7F2] p-4">
                      <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-neutral-600 mb-2">
                        {L(
                          lang,
                          'Destinacioni ose tema (opsionale)',
                          'Destination or theme (optional)',
                        )}
                      </label>
                      <input
                        type="text"
                        value={topic}
                        onChange={(e) => setTopic(e.target.value)}
                        maxLength={60}
                        placeholder={L(
                          lang,
                          'p.sh. Lefkada, Pushime në Jug, Dasma jonë…',
                          'e.g. Lefkada, Summer in Greece, Our Wedding…',
                        )}
                        className="w-full rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/20"
                      />
                      {chips.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {chips.map((chip) => {
                            const active = topic.trim().toLowerCase() === chip.toLowerCase();
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() => setTopic(active ? '' : chip)}
                                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                                  active
                                    ? 'bg-neutral-900 text-white'
                                    : 'bg-white text-neutral-700 border border-neutral-200 hover:border-neutral-400'
                                }`}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <p className="mt-2 text-[11px] text-neutral-500">
                        {L(
                          lang,
                          'Titulli i kopertinës, tekstet dhe ritmi i fotove përshtaten automatikisht me këtë temë.',
                          'Cover title, texts, and photo layout rhythm automatically adapt to this theme.',
                        )}
                      </p>
                    </div>
                  );
                })()}

                {/* Dropzone */}
                <div
                  onDragOver={e => { if (bookCreationEnabled) { e.preventDefault(); setDragActive(true); } }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={bookCreationEnabled ? handleDrop : undefined}
                  onClick={() => bookCreationEnabled && photos.length < MAX_PHOTOS && fileInputRef.current?.click()}
                  aria-disabled={!bookCreationEnabled}
                  className={`rounded-[1.35rem] border-2 border-dashed transition-colors duration-150 flex flex-col items-center justify-center text-center py-12 px-6 mb-6 ${
                    !bookCreationEnabled ? 'cursor-not-allowed opacity-50 border-neutral-200 bg-neutral-50'
                      : photos.length >= MAX_PHOTOS ? 'cursor-default border-neutral-200 bg-[#f7f4f0]'
                      : dragActive ? 'cursor-pointer border-[#2A2218] bg-[#f7f4f0]' : 'cursor-pointer border-neutral-300 bg-[#f7f4f0]/60 hover:border-[#2A2218]/50'
                  }`}
                >
                  <input
                    ref={fileInputRef} type="file" accept={ACCEPT_SAFE_IMAGES} multiple className="hidden"
                    disabled={!bookCreationEnabled}
                    onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }}
                  />
                  <UploadCloud size={28} className="text-neutral-400 mb-3" />
                  <p className="text-sm font-medium text-neutral-700 mb-1">
                    {photos.length >= MAX_PHOTOS
                      ? (lang === 'sq' ? `Mjaft — deri në ${MAX_PHOTOS} foto` : `You've reached the ${MAX_PHOTOS}-photo limit`)
                      : (lang === 'sq' ? 'Shto fotot këtu, ose prek për t’i zgjedhur' : 'Drag photos here, or click to browse')}
                  </p>
                  <p className="text-[11px] text-neutral-400">
                    {lang === 'sq' ? `JPG/PNG · deri në ${MAX_PHOTOS} foto` : `JPG/PNG · up to ${MAX_PHOTOS} photos`}
                  </p>
                </div>

                {/* Progress + count */}
                <div className="flex items-center justify-between mb-4">
                  <span className={`text-sm font-semibold ${doneCount >= MIN_PHOTOS ? 'text-emerald-600' : 'text-neutral-500'}`}>
                    {doneCount} / {MIN_PHOTOS} {lang === 'sq' ? 'foto' : 'photos uploaded'}
                    {uploadingCount > 0 && (
                      <span className="text-neutral-400 font-normal"> · {uploadingCount} {lang === 'sq' ? 'duke u ngarkuar...' : 'uploading...'}</span>
                    )}
                  </span>
                  {photos.length > 0 && (
                    <button
                      onClick={() => { photos.forEach(p => URL.revokeObjectURL(p.previewUrl)); setPhotos([]); }}
                      className="text-[11px] uppercase tracking-[0.1em] text-neutral-400 hover:text-neutral-800"
                    >
                      {lang === 'sq' ? 'Fshi të gjitha' : 'Clear all'}
                    </button>
                  )}
                </div>
                <div className="h-1.5 rounded-full bg-neutral-200 overflow-hidden mb-6">
                  <motion.div
                    className="h-full bg-neutral-900"
                    animate={{ width: `${Math.min(100, (doneCount / MIN_PHOTOS) * 100)}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>

                {/* Thumbnails — order is the album story */}
                {photos.length > 0 && (
                  <>
                    <p className="text-[11px] text-neutral-500 mb-3">
                      {lang === 'sq'
                        ? 'E para është kopertina, e fundit kapaku i pasëm. Tërhiqi për t’i rregulluar.'
                        : 'The first photo is the cover, the last is the back. Drag to reorder.'}
                    </p>
                    <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 gap-2 mb-8">
                      {photos.map((p, index) => {
                        const isCover = index === 0;
                        const isBack = photos.length >= 3 && index === photos.length - 1;
                        return (
                          <div
                            key={p.id}
                            draggable
                            onDragStart={() => { dragPhotoIndex.current = index; }}
                            onDragOver={(e) => { e.preventDefault(); }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (dragPhotoIndex.current != null) movePhoto(dragPhotoIndex.current, index);
                              dragPhotoIndex.current = null;
                            }}
                            onDragEnd={() => { dragPhotoIndex.current = null; }}
                            className="relative rounded-lg overflow-hidden cursor-grab active:cursor-grabbing"
                            style={{ aspectRatio: '1/1' }}
                            title={
                              isCover
                                ? (lang === 'sq' ? 'Kopertina' : 'Cover')
                                : isBack
                                  ? (lang === 'sq' ? 'Kapaku i pasëm' : 'Back cover')
                                  : undefined
                            }
                          >
                            <LocalPhotoImg
                              src={p.previewUrl || p.url || ''}
                              className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }}
                              draggable={false}
                            />
                            {p.status === 'uploading' && (
                              <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                                <Loader2 size={16} className="text-white animate-spin" />
                              </div>
                            )}
                            {p.status === 'error' && (
                              <button
                                onClick={() => retryPhoto(p.id)}
                                className="absolute inset-0 bg-red-900/60 flex flex-col items-center justify-center text-white"
                                title={lang === 'sq' ? 'Provo sërish' : 'Click to retry'}
                              >
                                <ImageOff size={14} />
                              </button>
                            )}
                            <span className="absolute bottom-1 left-1 px-1.5 h-4 rounded bg-black/65 text-white text-[9px] font-semibold leading-4">
                              {isCover ? (lang === 'sq' ? 'Kopertinë' : 'Cover') : isBack ? (lang === 'sq' ? 'Mbrapa' : 'Back') : index + 1}
                            </span>
                            {p.status === 'done' && (
                              <div className="absolute top-1 left-1 w-4 h-4 rounded-full bg-emerald-500 flex items-center justify-center">
                                <Check size={9} className="text-white" />
                              </div>
                            )}
                            <button
                              onClick={() => removePhoto(p.id)}
                              className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 hover:bg-black/80 flex items-center justify-center text-white transition-colors"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                <div className="flex justify-center">
                  <button
                    onClick={handleContinueToSize}
                    disabled={!canGenerate}
                    className="flex items-center gap-2 px-8 py-3.5 rounded-full bg-neutral-900 text-white text-[12px] uppercase tracking-[0.16em] font-semibold hover:bg-neutral-700 active:scale-95 transition-all disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-neutral-900"
                  >
                    {L(lang, 'Vazhdo te madhësia', 'Continue to the album')}
                    <ChevronRight size={15} />
                  </button>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="s3"
                initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
              >
                <h2 className="text-xl md:text-2xl font-serif font-medium leading-tight mb-2 text-center" style={{ color: INK }}>
                  {L(lang, 'Sa i madh ta doni albumin?', 'How will you hold it?')}
                </h2>
                <p className="text-sm text-neutral-500 text-center mb-6 max-w-md mx-auto">
                  {L(
                    lang,
                    `Nga ${doneCount} fotot tuaja, kemi zgjedhur madhësinë që i rri më mirë. Ndryshojeni nëse doni — çmimi varet nga faqet, jo nga AI.`,
                    `From your ${doneCount} photos, we chose the size that fits. Change it if you like — price follows pages, not AI.`,
                  )}
                </p>

                {genError && (
                  <div className="mb-4 px-4 py-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm text-center max-w-md mx-auto">
                    {genError}
                  </div>
                )}

                {!bookSizes ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 md:gap-4 max-w-xl mx-auto">
                    {[1, 2, 3].map(i => <div key={i} className="h-64 bg-neutral-200 animate-pulse rounded-2xl" />)}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 md:gap-4 max-w-xl mx-auto">
                    {((bookSizes as any[]) || []).slice().sort((a, b) => a.minPages - b.minPages).map((s: any, idx: number) => (
                      <motion.div
                        key={s.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: idx * 0.06, duration: 0.28 }}
                        className="relative"
                      >
                        {recommendedSize && s.id === recommendedSize.id && (
                          <span className="absolute -top-2 left-1/2 -translate-x-1/2 z-10 px-2 py-0.5 rounded-full bg-neutral-900 text-white text-[9px] uppercase tracking-[0.1em] font-semibold whitespace-nowrap">
                            {lang === 'sq' ? 'Më e kërkuara' : 'Recommended'}
                          </span>
                        )}
                        <SizeCard
                          size={s}
                          isSelected={selectedSizeId === s.id}
                          onClick={() => { sizeTouchedRef.current = true; setSelectedSizeId(s.id); }}
                          lang={lang}
                          t={t}
                        />
                      </motion.div>
                    ))}
                  </div>
                )}

                <div className="flex justify-center mt-8">
                  <button
                    onClick={handleGenerate}
                    disabled={!canGenerate || !selectedSize}
                    className="flex items-center gap-2 px-8 py-3.5 rounded-full bg-neutral-900 text-white text-[12px] uppercase tracking-[0.16em] font-semibold hover:bg-neutral-700 active:scale-95 transition-all disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-neutral-900"
                  >
                    <Wand2 size={15} />
                    {L(lang, 'Krijo albumin', 'Create the album')}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </div>
        </div>

        {!generating && (
          <>
            <PhotoRiver />
            <ChaosToOrder lang={lang} />
            <LivingAlbum lang={lang} />
            <SlottingDemo lang={lang} />
            <PageRiver lang={lang} />

            <section className="py-16 md:py-24 bg-white">
              <div className="max-w-5xl mx-auto px-5 md:px-8 grid lg:grid-cols-[1fr_1.15fr] gap-10 lg:gap-16 items-start">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.3em] text-neutral-400 mb-3">
                    {L(lang, 'para se t’i shtoni fotot', 'before you drop the photos')}
                  </p>
                  <h2 className="font-serif text-[clamp(1.85rem,3.2vw,2.7rem)] font-medium leading-[1.12] mb-4" style={{ color: INK }}>
                    {L(lang, 'Albumi mbetet i juaji. Printojmë vetëm kur jeni gati.', 'It stays yours. We print only when you say yes.')}
                  </h2>
                  <p className="text-neutral-500 text-[15px] leading-relaxed">
                    {L(
                      lang,
                      'E nisim ne. Ju e mbaroni. Printojmë kur jeni gati. I njëjti printim, e njëjta letër premium 170gsm, kudo në Shqipëri.',
                      'We start it. You finish it. We print when you are ready. The same print, the same premium 170gsm paper, anywhere in Albania.',
                    )}
                  </p>
                </div>
                <div className="space-y-px bg-neutral-200/80">
                  {[
                    {
                      q: { sq: 'A mund t’i ndryshoj faqet pastaj?', en: 'Does the album stay editable?' },
                      a: {
                        sq: 'Po. I hapni dhe i ndryshoni — çdo faqe, foto apo tekst — para se ta porositni.',
                        en: 'Yes. You open it and change anything — every page, photo or caption — before you order.',
                      },
                    },
                    {
                      q: { sq: 'Sa foto më duhen?', en: 'How many photos do I need?' },
                      a: {
                        sq: `Të paktën ${MIN_PHOTOS}, më së shumti ${MAX_PHOTOS}. E para bëhet kopertina, e fundit kapaku i pasëm.`,
                        en: `At least ${MIN_PHOTOS}, up to ${MAX_PHOTOS}. The first is the cover, the last is the back.`,
                      },
                    },
                    {
                      q: { sq: 'A paguaj më shumë me AI?', en: 'Does it cost more because AI started it?' },
                      a: {
                        sq: 'Jo. Çmimi varet nga madhësia dhe faqet — njësoj, qoftë me AI apo i bërë me dorë.',
                        en: 'No. Price follows size and pages — the same print, whether AI started it or you did.',
                      },
                    },
                    {
                      q: { sq: 'Po sikur të mos më pëlqejnë faqet?', en: 'What if I do not like the layout?' },
                      a: {
                        sq: 'Ndryshojini faqe për faqe, ose shtoni fotot sërish. Printojmë vetëm kur jeni të kënaqur.',
                        en: 'Change it page by page, or upload again. We print only when you are happy.',
                      },
                    },
                  ].map((item, i) => (
                    <div key={item.q.en} className="bg-white overflow-hidden">
                      <button
                        onClick={() => setOpenFaq(openFaq === i ? null : i)}
                        className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-[#f7f4f0]/80 transition-colors"
                      >
                        <span className="font-serif text-[17px]" style={{ color: INK }}>
                          {L(lang, item.q.sq, item.q.en)}
                        </span>
                        {openFaq === i
                          ? <Minus size={15} className="text-neutral-400 shrink-0" />
                          : <Plus size={15} className="text-neutral-400 shrink-0" />}
                      </button>
                      <AnimatePresence initial={false}>
                        {openFaq === i && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.22 }}
                            className="overflow-hidden"
                          >
                            <p className="px-5 pb-4 text-[13.5px] text-neutral-500 leading-relaxed">
                              {L(lang, item.a.sq, item.a.en)}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="relative overflow-hidden py-20 md:py-28" style={{ background: PAPER }}>
              <div className="relative max-w-xl mx-auto px-5 text-center">
                <div className="relative h-36 sm:h-40 mb-10" aria-hidden>
                  {LIFE_PHOTOS.slice(0, 7).map((src, i) => (
                    <motion.img
                      key={src}
                      src={src}
                      alt=""
                      className="absolute left-1/2 top-0 w-[84px] h-[112px] sm:w-[96px] sm:h-[128px] object-cover rounded-[2px] border-2 border-white shadow-lg"
                      style={{ zIndex: i }}
                      initial={{ x: '-50%', y: 24, rotate: 0, opacity: 0 }}
                      whileInView={{ x: `calc(-50% + ${(i - 3) * 26}px)`, y: Math.abs(i - 3) * 5, rotate: (i - 3) * 7, opacity: 1 }}
                      viewport={{ once: true }}
                      transition={{ delay: i * 0.06, type: 'spring', stiffness: 200, damping: 16 }}
                    />
                  ))}
                </div>
                <h2 className="font-serif text-[clamp(1.9rem,3.6vw,2.9rem)] font-medium leading-[1.12] mb-4" style={{ color: INK }}>
                  {L(lang, 'Shtoni fotot. Ne i radhitim.', 'Drop them. We place them.')}
                </h2>
                <p className="text-neutral-500 text-[15px] leading-relaxed mb-8">
                  {L(
                    lang,
                    'Filloni pa pagesë. Paguani kur jeni të kënaqur — me kartë, ose me para në dorëzim.',
                    'Start free. Pay when you are happy — card or cash on delivery.',
                  )}
                </p>
                <a
                  href="#fillo"
                  className="inline-flex items-center gap-2 px-8 py-3.5 rounded-full text-[13px] font-semibold text-white"
                  style={{ background: INK }}
                >
                  {L(lang, 'Shtoni fotot këtu', 'Drop photos here')}
                  <ArrowRight size={15} />
                </a>
                <p className="text-[11px] uppercase tracking-[0.16em] text-neutral-400 mt-5">
                  {L(lang, 'Nga 3.000 LEK · dërgesë 10–16 ditë', 'From 3,000 LEK · 10–16 day delivery')}
                </p>
              </div>
            </section>
          </>
        )}
      </div>
    </MarketingLayout>
  );
}
