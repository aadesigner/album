import type { CSSProperties } from 'react';

// Lightweight design metadata — shared between the Wizard picker and the Editor.
// Canvas elements live in @/lib/designs DESIGNS, looked up by id at apply-time.

export interface DesignMeta {
  id: string;
  name: { sq: string; en: string };
  category: string;
  thumb: CSSProperties;
  thumbAccents: CSSProperties[];
  /** Real photo URL to show as the card background (overrides thumb CSS) */
  thumbPhoto?: string;
  /** Short bold text overlaid on the photo thumbnail (e.g. "PARIS") */
  thumbLabel?: string;
}

/** Miqësi + Celebration designs are ONE merged pool; 'Friendship' is the canonical key. */
export const MERGED_FRIENDSHIP_CATEGORY = 'Friendship';

/** Map legacy 'Celebration' design categories (admin-saved custom designs) onto the merged pool. */
export function canonicalDesignCategory(raw: string | null | undefined): string {
  const c = String(raw || '').trim();
  const n = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (n === 'celebration' || n === 'celebrations') return MERGED_FRIENDSHIP_CATEGORY;
  return c;
}

export const DESIGN_CATEGORY_LABELS: Record<string, { sq: string; en: string }> = {
  'Wedding':       { sq: 'Dasma',          en: 'Wedding'       },
  'Travel':        { sq: 'Udhëtime',       en: 'Travel'        },
  'Baby & Family': { sq: 'Bebe & Familja', en: 'Baby & Family' },
  // Legacy key kept so any un-normalized admin design still labels correctly.
  'Celebration':   { sq: 'Miqësi & Festa', en: 'Friendship & Celebrations' },
  'Friendship':    { sq: 'Miqësi & Festa', en: 'Friendship & Celebrations' },
  'Modern':        { sq: 'Moderne',        en: 'Modern'        },
  'Portrait':      { sq: 'Portret',        en: 'Portrait'      },
  'Nature':        { sq: 'Natyrë',         en: 'Nature'        },
  'Locations':     { sq: 'Vendndodhje',    en: 'Locations'     },
};

/** Lowercase + strip diacritics so "Ditëlindje" / "Ditelindje" / slug all match. */
export function normalizeCatKey(raw: string | null | undefined): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

// Maps normalized DB category name / slug / English → DESIGNS category key
const DB_CAT_TO_DESIGN_CAT_RAW: Record<string, string> = {
  'Dasmë': 'Wedding', 'Dasëm': 'Wedding', 'Wedding': 'Wedding', 'Dasma': 'Wedding', 'dasme': 'Wedding',
  // Admin often renames Dasmë → Love / Dashuri; must still open Wedding styles.
  'Love': 'Wedding', 'love': 'Wedding', 'Dashuri': 'Wedding', 'Dashuria': 'Wedding',
  'Dashurinë': 'Wedding', 'Romance': 'Wedding', 'Romantic': 'Wedding', 'Romantik': 'Wedding',
  'Romantike': 'Wedding', 'Couple': 'Wedding', 'Couples': 'Wedding',
  'Çifte': 'Wedding', 'Cifte': 'Wedding', 'Portrait': 'Wedding',
  'Udhëtime': 'Travel', 'Udhëtim': 'Travel', 'Travel': 'Travel', 'udhetime': 'Travel',
  'Familje': 'Baby & Family', 'Fëmijë': 'Baby & Family', 'Bebe': 'Baby & Family',
  'Fëmijëri': 'Baby & Family', 'Family': 'Baby & Family', 'Baby': 'Baby & Family', 'familje': 'Baby & Family',
  // Birthday + parties + friendship → ONE merged Friendship pool (Miqësi & Festa)
  'Ditëlindje': 'Friendship', 'ditelindje': 'Friendship',
  'Festash': 'Friendship', 'Festë': 'Friendship', 'Festim': 'Friendship', 'festash': 'Friendship',
  'Birthday': 'Friendship', 'Celebrations': 'Friendship', 'Celebration': 'Friendship',
  'Miqësi & Festa': 'Friendship',
  'Miqësi': 'Friendship', 'miqesi': 'Friendship', 'Friendship': 'Friendship', 'Friends': 'Friendship',
  'Natyrë': 'Travel', 'Peizazh': 'Travel', 'Nature': 'Travel',
  'Sport': 'Travel', 'Arkitekturë': 'Travel', 'Graduim': 'Friendship',
  'Modern': 'Travel',
  'Vendndodhje': 'Travel', 'Locations': 'Travel',
};

/** Fuzzy match for admin-renamed categories that missed the alias table. */
function fuzzyDesignCategory(normalized: string): string {
  if (!normalized) return '';
  if (
    normalized.includes('love')
    || normalized.includes('dashuri')
    || normalized.includes('dasm')
    || normalized.includes('wedding')
    || normalized.includes('cift')
    || normalized.includes('couple')
    || normalized.includes('romanc')
    || normalized.includes('romantik')
  ) {
    return 'Wedding';
  }
  if (
    normalized.includes('travel')
    || normalized.includes('udhetim')
    || normalized.includes('trip')
    || normalized.includes('city')
    || normalized.includes('vend')
  ) {
    return 'Travel';
  }
  if (
    normalized.includes('famil')
    || normalized.includes('baby')
    || normalized.includes('bebe')
    || normalized.includes('femij')
  ) {
    return 'Baby & Family';
  }
  if (
    normalized.includes('friend')
    || normalized.includes('miq')
  ) {
    return 'Friendship';
  }
  if (
    normalized.includes('celebr')
    || normalized.includes('birthday')
    || normalized.includes('ditelind')
    || normalized.includes('festa')
    || normalized.includes('party')
  ) {
    return 'Friendship';
  }
  return '';
}

export const DB_CAT_TO_DESIGN_CAT: Record<string, string> = Object.fromEntries(
  Object.entries(DB_CAT_TO_DESIGN_CAT_RAW).flatMap(([k, v]) => [
    [k, v],
    [normalizeCatKey(k), v],
  ]),
);

/** Resolve design category from a DB category row (nameAl / nameEn / slug). */
export function resolveDesignCategory(cat: {
  nameAl?: string | null;
  nameEn?: string | null;
  slug?: string | null;
} | null | undefined): string {
  if (!cat) return '';
  const candidates = [cat.nameAl, cat.nameEn, cat.slug];
  for (const c of candidates) {
    if (!c) continue;
    const hit = DB_CAT_TO_DESIGN_CAT[c] || DB_CAT_TO_DESIGN_CAT[normalizeCatKey(c)];
    if (hit) return canonicalDesignCategory(hit);
  }
  // Last resort: "Love", "Our Love Story", renamed Dasmë, etc.
  for (const c of candidates) {
    const fuzzy = fuzzyDesignCategory(normalizeCatKey(c));
    if (fuzzy) return fuzzy;
  }
  return '';
}

/** Homepage / wizard query — `?category=dasme` or `?design=cream-names`. */
export function resolveDesignCategoryFromQuery(
  slug: string | null | undefined,
  designId: string | null | undefined,
  designs: Array<{ id: string; category: string }> = [],
): string {
  const id = String(designId || '').trim();
  if (id) {
    const hit = designs.find((d) => d.id === id);
    if (hit?.category) return canonicalDesignCategory(hit.category);
  }
  const key = String(slug || '').trim();
  if (!key) return '';
  return (
    DB_CAT_TO_DESIGN_CAT[key]
    || DB_CAT_TO_DESIGN_CAT[normalizeCatKey(key)]
    || fuzzyDesignCategory(normalizeCatKey(key))
    || ''
  );
}

type DbCategoryRow = {
  id?: number | null;
  nameAl?: string | null;
  nameEn?: string | null;
  slug?: string | null;
};

/** Find the DB category row for a homepage slug and/or a design catalog key. */
export function matchDbCategory(
  categories: DbCategoryRow[] | null | undefined,
  slug?: string | null,
  designCat?: string | null,
): DbCategoryRow | undefined {
  const list = Array.isArray(categories) ? categories : [];
  const slugNorm = normalizeCatKey(slug);
  const slugKey = slugNorm
    ? canonicalDesignCategory(DB_CAT_TO_DESIGN_CAT[String(slug || '')] || DB_CAT_TO_DESIGN_CAT[slugNorm] || '')
    : '';
  const wantedDesignCat = designCat ? canonicalDesignCategory(designCat) : '';
  const names = (c: DbCategoryRow) => [c.slug, c.nameAl, c.nameEn].map((v) => normalizeCatKey(v));
  // The category that was actually asked for always wins.
  const exact = slugNorm ? list.find((c) => names(c).includes(slugNorm)) : undefined;
  if (exact) return exact;
  const sharesDesigns = list.filter((c) => {
    const key = resolveDesignCategory(c);
    return !!key && (key === slugKey || key === wantedDesignCat);
  });
  // Birthday shares the merged pool but is its own category: a Miqësi & Festa
  // link or design must not land there just because Birthday is listed first.
  const isBirthday = (c: DbCategoryRow) => names(c).some((n) => n.includes('ditelind') || n.includes('birthday'));
  return sharesDesigns.find((c) => !isBirthday(c)) ?? sharesDesigns[0];
}

const cityAccent: CSSProperties[] = [
  { position: 'absolute', bottom: 0, left: 0, right: 0, height: '32%', background: 'linear-gradient(to top,rgba(0,0,0,0.55) 0%,transparent 100%)' },
];

export const DESIGN_METAS: DesignMeta[] = [

  // ── WEDDING ──────────────────────────────────────────────────────────────
  { id: 'cream-names', name: { sq: 'Emrat Tanë', en: 'Our Names' }, category: 'Wedding',
    thumb: { background: '#F3EEE6' },
    thumbLabel: 'EMRAT',
    thumbAccents: [
      { position: 'absolute', top: '18%', left: '12%', right: '12%', height: 1, background: '#C4B5A2' },
      { position: 'absolute', bottom: '18%', left: '12%', right: '12%', height: 1, background: '#C4B5A2' },
    ] },
  { id: 'forever-vows', name: { sq: 'Përjetë', en: 'Forever' }, category: 'Wedding',
    thumb: { background: '#1C1814' }, thumbLabel: 'FOREVER',
    thumbAccents: [
      { position: 'absolute', top: '42%', left: '28%', right: '28%', height: 1, background: '#C9B59A' },
    ] },
  { id: 'ivory-union', name: { sq: 'Bashkimi', en: 'Union' }, category: 'Wedding',
    thumb: { background: '#FAF7F2' }, thumbLabel: '&',
    thumbAccents: [] },
  { id: 'rose-day', name: { sq: 'Dita Jonë', en: 'Our Day' }, category: 'Wedding',
    thumb: { background: '#E8D5D0' }, thumbLabel: 'OUR DAY',
    thumbAccents: [
      { position: 'absolute', bottom: 0, left: 0, right: 0, height: '28%', background: 'linear-gradient(to top,rgba(180,140,130,0.25),transparent)' },
    ] },

  // ── TRAVEL — landmark + real cities ──────────────────────────────────────
  { id: 'paris-pink', name: { sq: 'Paris', en: 'Paris' }, category: 'Travel',
    thumb: { background: '#FEC5D7' },
    thumbPhoto: 'https://images.unsplash.com/photo-1502602898657-3e91760cbb34?w=900&q=84&fit=crop',
    thumbLabel: 'PARIS',
    thumbAccents: [
      { position: 'absolute', bottom: 0, left: 0, right: 0, height: '28%', background: 'linear-gradient(to top,rgba(254,197,215,0.55) 0%,transparent 100%)' },
    ] },
  { id: 'barcelona-red', name: { sq: 'Barcelona', en: 'Barcelona' }, category: 'Travel',
    thumb: { background: '#A83442' },
    thumbPhoto: 'https://images.unsplash.com/photo-1583422409516-2895a77efded?w=900&q=84&fit=crop',
    thumbLabel: 'BARCELONA',
    thumbAccents: [
      { position: 'absolute', bottom: 0, left: 0, right: 0, height: '28%', background: 'linear-gradient(to top,rgba(168,52,66,0.55) 0%,transparent 100%)' },
    ] },

  { id: 'rome', name: { sq: 'Romë', en: 'Rome' }, category: 'Travel',
    thumb: { background: '#5C4030' }, thumbPhoto: '/designs/rome-cover-thumb.jpg', thumbLabel: 'ROME', thumbAccents: cityAccent },
  { id: 'london', name: { sq: 'Londër', en: 'London' }, category: 'Travel',
    thumb: { background: '#1A2A3A' }, thumbPhoto: '/designs/london-cover-thumb.jpg', thumbLabel: 'LONDON', thumbAccents: cityAccent },
  { id: 'venice', name: { sq: 'Venecia', en: 'Venice' }, category: 'Travel',
    thumb: { background: '#1A3A4A' }, thumbPhoto: '/designs/venice-cover-thumb.jpg', thumbLabel: 'VENICE', thumbAccents: cityAccent },
  { id: 'newyork', name: { sq: 'New York', en: 'New York' }, category: 'Travel',
    thumb: { background: '#0D1B2A' }, thumbPhoto: '/designs/newyork-cover-thumb.jpg', thumbLabel: 'NEW YORK', thumbAccents: cityAccent },
  { id: 'istanbul', name: { sq: 'Stamboll', en: 'Istanbul' }, category: 'Travel',
    thumb: { background: '#3A2010' }, thumbPhoto: '/designs/istanbul-cover-thumb.jpg', thumbLabel: 'ISTANBUL', thumbAccents: cityAccent },
  { id: 'tokyo', name: { sq: 'Tokio', en: 'Tokyo' }, category: 'Travel',
    thumb: { background: '#1A1020' }, thumbPhoto: '/designs/tokyo-cover-thumb.jpg', thumbLabel: 'TOKYO', thumbAccents: cityAccent },
  { id: 'amsterdam', name: { sq: 'Amsterdam', en: 'Amsterdam' }, category: 'Travel',
    thumb: { background: '#1A3040' }, thumbPhoto: '/designs/amsterdam-cover-thumb.jpg', thumbLabel: 'AMSTERDAM', thumbAccents: cityAccent },
  { id: 'athens', name: { sq: 'Athinë', en: 'Athens' }, category: 'Travel',
    thumb: { background: '#4A3A28' }, thumbPhoto: '/designs/athens-cover-thumb.jpg', thumbLabel: 'ATHENS', thumbAccents: cityAccent },
  { id: 'prague', name: { sq: 'Pragë', en: 'Prague' }, category: 'Travel',
    thumb: { background: '#2A1A18' }, thumbPhoto: '/designs/prague-cover-thumb.jpg', thumbLabel: 'PRAGUE', thumbAccents: cityAccent },
  { id: 'vienna', name: { sq: 'Vjenë', en: 'Vienna' }, category: 'Travel',
    thumb: { background: '#2A2030' }, thumbPhoto: '/designs/vienna-cover-thumb.jpg', thumbLabel: 'VIENNA', thumbAccents: cityAccent },
  { id: 'tirana', name: { sq: 'Tiranë', en: 'Tirana' }, category: 'Travel',
    thumb: { background: '#1A3048' }, thumbPhoto: '/designs/tirana-cover-thumb.jpg', thumbLabel: 'TIRANA', thumbAccents: cityAccent },
  { id: 'dubrovnik', name: { sq: 'Dubrovnik', en: 'Dubrovnik' }, category: 'Travel',
    thumb: { background: '#0A3048' }, thumbPhoto: '/designs/dubrovnik-cover-thumb.jpg', thumbLabel: 'DUBROVNIK', thumbAccents: cityAccent },
  { id: 'santorini', name: { sq: 'Santorini', en: 'Santorini' }, category: 'Travel',
    thumb: { background: '#1A4A6A' }, thumbPhoto: '/designs/santorini-cover-thumb.jpg', thumbLabel: 'SANTORINI', thumbAccents: cityAccent },
  { id: 'amalfi', name: { sq: 'Amalfi', en: 'Amalfi' }, category: 'Travel',
    thumb: { background: '#1A4060' }, thumbPhoto: '/designs/amalfi-cover-thumb.jpg', thumbLabel: 'AMALFI', thumbAccents: cityAccent },
  { id: 'berlin', name: { sq: 'Berlin', en: 'Berlin' }, category: 'Travel',
    thumb: { background: '#1A1A1A' }, thumbPhoto: '/designs/berlin-cover-thumb.jpg', thumbLabel: 'BERLIN', thumbAccents: cityAccent },
  { id: 'lisbon', name: { sq: 'Lisbonë', en: 'Lisbon' }, category: 'Travel',
    thumb: { background: '#4A2818' }, thumbPhoto: '/designs/lisbon-cover-thumb.jpg', thumbLabel: 'LISBON', thumbAccents: cityAccent },
  { id: 'florence', name: { sq: 'Firence', en: 'Florence' }, category: 'Travel',
    thumb: { background: '#3A2818' }, thumbPhoto: '/designs/florence-cover-thumb.jpg', thumbLabel: 'FLORENCE', thumbAccents: cityAccent },

  // ── FRIENDSHIP & CELEBRATION — one merged pool (Miqësi & Festa) ──────────
  { id: 'friends-forever', name: { sq: 'Miqësi', en: 'Friends' }, category: 'Friendship',
    thumb: { background: '#1A3A42' }, thumbLabel: 'FRIENDS',
    thumbAccents: [
      { position: 'absolute', top: '48%', left: '28%', right: '28%', height: 2, background: '#7EC8C4' },
    ] },
  { id: 'us-together', name: { sq: 'Ne', en: 'Us' }, category: 'Friendship',
    thumb: { background: '#F0E6D8' }, thumbLabel: 'US',
    thumbAccents: [] },
  { id: 'since-day-one', name: { sq: 'Nga fillimi', en: 'Day One' }, category: 'Friendship',
    thumb: { background: '#2A1F3D' }, thumbLabel: 'DAY ONE',
    thumbAccents: [
      { position: 'absolute', top: '52%', left: '26%', right: '26%', height: 2, background: '#A78BFA' },
    ] },
  { id: 'always-crew', name: { sq: 'Ekipi', en: 'Crew' }, category: 'Friendship',
    thumb: { background: '#E85D4C' }, thumbLabel: 'CREW',
    thumbAccents: [
      { position: 'absolute', top: '52%', left: '28%', right: '28%', height: 2, background: '#FFE8A3' },
    ] },
  { id: 'good-times', name: { sq: 'Kohë të mira', en: 'Good Times' }, category: 'Friendship',
    thumb: { background: '#0F2A24' }, thumbLabel: 'GOOD TIMES',
    thumbAccents: [
      { position: 'absolute', top: '52%', left: '28%', right: '28%', height: 2, background: '#A8E6CF' },
    ] },

  // ── CELEBRATION designs — same merged Friendship pool ────────────────────
  { id: 'birthday-bloom', name: { sq: 'Ditëlindje', en: 'Birthday' }, category: 'Friendship',
    thumb: { background: '#FF6B8A' }, thumbLabel: 'BIRTHDAY',
    thumbAccents: [
      { position: 'absolute', bottom: 0, left: 0, right: 0, height: '30%', background: 'linear-gradient(to top,#FF8E5355,transparent)' },
    ] },
  { id: 'party-nights', name: { sq: 'Festë', en: 'Party Night' }, category: 'Friendship',
    thumb: { background: '#1A0A2E' }, thumbLabel: 'PARTY',
    thumbAccents: [
      { position: 'absolute', bottom: 0, left: 0, right: 0, height: '40%', background: 'linear-gradient(to top,#7C3AED55,transparent)' },
    ] },
  { id: 'cheers-gold', name: { sq: 'Gëzuar', en: 'Cheers' }, category: 'Friendship',
    thumb: { background: '#1A120C' }, thumbLabel: 'CHEERS',
    thumbAccents: [
      { position: 'absolute', top: '42%', left: '14%', right: '14%', height: 2, background: '#C9A227' },
    ] },
  { id: 'celebrate-confetti', name: { sq: 'Festojmë', en: 'Celebrate' }, category: 'Friendship',
    thumb: { background: '#FF8A3D' }, thumbLabel: 'YAY',
    thumbAccents: [
      { position: 'absolute', top: '48%', left: '28%', right: '28%', height: 2, background: '#FFF' },
    ] },

  // ── BABY & FAMILY ────────────────────────────────────────────────────────
  { id: 'baby-ador', name: { sq: 'ADOR', en: 'ADOR' }, category: 'Baby & Family',
    thumb: { background: '#BCC9D1' },
    thumbPhoto: '/designs/baby-ador-thumb.jpg',
    thumbLabel: 'ADOR',
    thumbAccents: [] },
  { id: 'family-us', name: { sq: 'Familja', en: 'Family' }, category: 'Baby & Family',
    thumb: { background: '#E8EEF2' }, thumbLabel: 'FAMILJA',
    thumbAccents: [
      { position: 'absolute', top: '50%', left: '28%', right: '28%', height: 2, background: '#7A9AAC' },
    ] },
  { id: 'little-years', name: { sq: 'Vitet e vogla', en: 'Little Years' }, category: 'Baby & Family',
    thumb: { background: '#F5EFE6' }, thumbLabel: 'LITTLE YEARS',
    thumbAccents: [] },
  { id: 'our-home', name: { sq: 'Shtëpia', en: 'Home' }, category: 'Baby & Family',
    thumb: { background: '#3A2E28' }, thumbLabel: 'HOME',
    thumbAccents: [
      { position: 'absolute', top: '52%', left: '28%', right: '28%', height: 2, background: '#C9B59A' },
    ] },
  { id: 'first-chapter', name: { sq: 'Kapitulli I', en: 'Chapter One' }, category: 'Baby & Family',
    thumb: { background: '#D8E4EC' }, thumbLabel: 'CHAPTER ONE',
    thumbAccents: [
      { position: 'absolute', top: '52%', left: '28%', right: '28%', height: 2, background: '#5A7A90' },
    ] },
];

/** Merge built-in DESIGN_METAS with admin custom designs for wizard/settings pickers. */
export function mergeDesignMetas(
  customs: Array<{
    id: string;
    name: { sq: string; en: string };
    category: string;
    thumbLabel?: string;
    thumbColor?: string;
    thumbPhoto?: string;
  }> = [],
): DesignMeta[] {
  const builtInIds = new Set(DESIGN_METAS.map((d) => d.id));
  const extras: DesignMeta[] = [];
  for (const c of customs) {
    if (!c?.id || builtInIds.has(c.id)) continue;
    extras.push({
      id: c.id,
      name: c.name,
      category: canonicalDesignCategory(c.category),
      thumb: { background: c.thumbColor || '#2A2A2A' },
      thumbAccents: [],
      thumbPhoto: c.thumbPhoto,
      thumbLabel: c.thumbLabel || c.name.en?.slice(0, 12).toUpperCase(),
    });
  }
  return [...DESIGN_METAS, ...extras];
}
