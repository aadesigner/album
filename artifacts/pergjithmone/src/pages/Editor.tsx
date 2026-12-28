import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, startTransition } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Stage, Layer, Rect, Text as KonvaText, Image as KonvaImage, Transformer, Line, Group, Path as KonvaPath } from 'react-konva';
import { useGetProject, useCreateOrder, useListBookSizes, useGetAppSettings, useListLayouts, getGetProjectQueryKey, getListProjectsQueryKey } from '@workspace/api-client-react-tsconfig';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, ShoppingBag, LayoutTemplate, Image as ImageIcon, Type,
  Trash2, Check, X, Plus, Camera, Lock, Loader2, Wand2, Box, Undo2,
  Palette, Droplets, Sticker,
} from 'lucide-react';
import { Link, useRoute } from 'wouter';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/contexts/AuthContext';
import { motion, AnimatePresence } from 'framer-motion';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
const Book3DViewer = React.lazy(() =>
  import('./Book3DViewer').then(m => ({ default: m.Book3DViewer }))
);

/** Keeps Editor alive if 3D crashes — without this, app ErrorBoundary remounts
 *  the whole builder and can wipe/re-apply covers. */
function Book3DCrashFallback({ onClose, lang }: { onClose: () => void; lang: 'sq' | 'en' }) {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 px-6"
      style={{ background: 'rgba(20,16,12,0.88)' }}
    >
      <p className="text-white/90 text-sm text-center max-w-sm">
        {lang === 'sq'
          ? 'Pamja 3D nuk u hap. Dizajni yt në builder është i paprekur.'
          : '3D view failed to open. Your builder design is unchanged.'}
      </p>
      <button
        type="button"
        onClick={onClose}
        className="px-5 py-2.5 rounded-full bg-white text-neutral-900 text-sm font-medium"
      >
        {lang === 'sq' ? 'Mbyll' : 'Close'}
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared design/layout data — moved to @/lib/designs so it can also be
// imported by the Wizard's design picker (and any other preview surface)
// without pulling in this whole (heavy) Editor module. This is the single
// source of truth: never re-derive design visuals elsewhere.
// ─────────────────────────────────────────────────────────────────────────────

export {
  DESIGN_W, DESIGN_H, LAYOUTS, DESIGNS, CATEGORY_LABELS, LAYOUT_CATEGORY_LABELS,
  getCanvasHeight, scaleElementsToCanvas, elementsWithCoverWallpaper,
  BLANK_STARTER_ID, blankFrontCoverElements, blankBackCoverElements,
  coverCropRect,
  type EditorElement, type DE, type DesignDef, type LayoutZone, type LayoutDef,
} from '@/lib/designs';
import {
  DESIGN_W, DESIGN_H, LAYOUTS, DESIGNS, CATEGORY_LABELS, LAYOUT_CATEGORY_LABELS,
  getCanvasHeight, scaleElementsToCanvas, fitDesignToCanvas,
  BLANK_STARTER_ID, blankFrontCoverElements, blankBackCoverElements,
  coverCropRect, imageFrameCoverFit, imageFrameContainFit, imageFrameFocusFromOffset, zoomPhotoCrop, PHOTO_MAX_ZOOM, fitAddedTextFrame,
  designFrontElements, designBackElements, buildDesignCatalog, parseCustomDesigns,
  parseDesignDisplay, sortDesignsByPriority,
  coverImageBlend, coverImageLetterbox, konvaOpacity, clampElementPos, boundBoxToPage,
  konvaAbsToLocal, konvaLocalToAbs, pageBoxFromStageBox, stageBoxFromPageBox,
  type EditorElement, type DE, type DesignDef, type LayoutZone, type LayoutDef, type DesignOverrides,
} from '@/lib/designs';
import { parseEditorElements, makeStickerElement, type EditorElementAsset } from '@/lib/editorElements';
import { previewImageSrc } from '@/lib/previewImage';
import { mergeEditorLayouts, layoutZoneToElement, isLayoutSlotFrame, stripLayoutSlots } from '@/lib/editorLayouts';
import { isStrokeOnlyShape, shapePathForElement } from '@/lib/shapes';
import { getEmptyInnerPageNumbers } from '@/lib/pageContent';
import { albumPriceBreakdown } from '@/lib/albumPricing';
import { PageThumb, DesignCatalogThumb } from '@/components/PageThumb';
import { uploadErrorMessage } from '@/lib/uploadImage';
import {
  listLocalPhotoSrcs,
  materializeLocalPhotosInPages,
  MissingLocalPhotosError,
  storeBuilderPhoto,
} from '@/lib/localPhotoStore';
import { LocalPhotoImg } from '@/components/LocalPhotoImg';
import { ACCEPT_SAFE_IMAGES, dataTransferHasImageFiles, imageFilesFromDataTransfer } from '@/lib/acceptedImages';
import { applyCoverBackground, coverBgMode, type CoverBgMode } from '@/lib/coverBackground';
import { useEditorFontsReady, ensureEditorFonts, normalizeEditorFont, isEditorSingleCutFont } from '@/lib/editorFonts';
import { FontPicker } from '@/components/FontPicker';
import { useCachedImage, bitmapWidth, bitmapHeight } from '@/lib/imageCache';
import { authFetch } from '@/lib/authFetch';
import { openWhatsAppUrl } from '@/lib/openWhatsApp';

const PAPER_COLOR = '#FFFFFF';
const SPINE_W = 1;
const PAPER_TEXTURE = `url("data:image/svg+xml,<svg viewBox='0 0 300 300' xmlns='http://www.w3.org/2000/svg'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.75' numOctaves='4' stitchTiles='stitch'/></filter><rect width='300' height='300' filter='url(%23n)'/></svg>")`;

function liningLockCopy(role: string, lang: 'sq' | 'en'): { title: string; sub: string } {
  if (role === 'locked_right') {
    return lang === 'sq'
      ? { title: 'Kopertina e pasme e brendshme', sub: 'E bllokuar' }
      : { title: 'Inside back cover', sub: 'Not editable' };
  }
  return lang === 'sq'
    ? { title: 'Kopertina e brendshme', sub: 'E bllokuar' }
    : { title: 'Inside cover', sub: 'Not editable' };
}

/** Survives React Strict Mode remount so wizard design isn't applied twice / lost. */
const consumedWizardDesignKeys = new Set<string>();

type OverflowOpts = { allowOverflow?: boolean; minOverlap?: number };

function dragBoundBox(
  pos: { x: number; y: number },
  w = 0, h = 0, canvasH = DESIGN_H, rotation = 0,
  opts?: OverflowOpts,
) {
  return clampElementPos(pos, w, h, canvasH, rotation, opts);
}

const GUIDE_SNAP_PX = 5;

/** Snap element center to page midlines, then keep the frame on the page. */
function dragBoundWithGuides(
  pos: { x: number; y: number },
  w: number, h: number, canvasH: number, rotation = 0,
  opts?: OverflowOpts,
): { x: number; y: number; guideV: boolean; guideH: boolean } {
  let { x, y } = pos;
  const midX = DESIGN_W / 2;
  const midY = canvasH / 2;
  let guideV = false;
  let guideH = false;
  if (Math.abs(x + w / 2 - midX) <= GUIDE_SNAP_PX) {
    x = midX - w / 2;
    guideV = true;
  }
  if (Math.abs(y + h / 2 - midY) <= GUIDE_SNAP_PX) {
    y = midY - h / 2;
    guideH = true;
  }
  const c = clampElementPos({ x, y }, w, h, canvasH, rotation, opts);
  return { x: c.x, y: c.y, guideV, guideH };
}

function pageDragBound(
  node: any,
  absPos: { x: number; y: number },
  w: number, h: number, canvasH: number, rotation = 0,
  onGuides?: (g: GuideState) => void,
  opts?: OverflowOpts,
) {
  const local = konvaAbsToLocal(node, absPos);
  const b = dragBoundWithGuides(local, w, h, canvasH, rotation, opts);
  onGuides?.({ v: b.guideV, h: b.guideH });
  return konvaLocalToAbs(node, { x: b.x, y: b.y });
}

/** Free photos & stickers may hang off / grow past the page. */
const IMG_OVERFLOW: OverflowOpts = { allowOverflow: true };
const FREE_PHOTO_OVERFLOW: OverflowOpts = { allowOverflow: true, minOverlap: 48 };

type GuideState = { v: boolean; h: boolean } | null;

function isOuterCoverRole(role: PageRole | string | null | undefined): boolean {
  return role === 'front_cover' || role === 'back_cover';
}

/** Movable uploaded photo on front/back cover (not a layout slot). */
function makeFreePhotoElement(
  url: string,
  canvasH: number,
  at?: { x: number; y: number },
): EditorElement {
  const w = 500;
  const h = Math.max(160, Math.round(340 * canvasH / DESIGN_H));
  let x = at ? Math.round(at.x - w / 2) : Math.round((DESIGN_W - w) / 2);
  let y = at ? Math.round(at.y - h / 2) : Math.round(canvasH * 0.18);
  const b = clampElementPos({ x, y }, w, h, canvasH, 0, FREE_PHOTO_OVERFLOW);
  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'image',
    src: url,
    x: b.x,
    y: b.y,
    w,
    h,
    rotation: 0,
    cropFocusX: 0.5,
    cropFocusY: 0.5,
    cropZoom: 1,
    opacity: 1,
  };
}

/** MIME used when dragging a library photo onto a layout slot. */
const PHOTO_DRAG_MIME = 'application/x-album-photo';
/** MIME used when dragging an admin decoration onto the page. */
const ELEMENT_DRAG_MIME = 'application/x-album-element';

/** Topmost placeholder/image frame under a design-space point (AABB). */
function findPhotoDropTarget(els: EditorElement[], x: number, y: number): EditorElement | null {
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.sticker) continue;
    if (e.type !== 'placeholder' && e.type !== 'image') continue;
    if (x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h) return e;
  }
  return null;
}

/** Top-most free element under the pointer (for right-click remove). */
function findRemovableAt(els: EditorElement[], x: number, y: number): EditorElement | null {
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (e.type === 'background' || e.type === 'placeholder') continue;
    if (isLayoutSlotFrame(e)) continue;
    if (x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h) return e;
  }
  return null;
}

/** Layout slot under pointer (placeholder or locked photo/text cell). */
function findLayoutSlotAt(els: EditorElement[], x: number, y: number): EditorElement | null {
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i];
    if (!isLayoutSlotFrame(e)) continue;
    if (x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h) return e;
  }
  return null;
}

/** True when the page already has a photo layout (slots / placeholders). */
function pageHasPhotoLayout(els: EditorElement[]): boolean {
  return els.some(e =>
    e.type === 'placeholder'
    || (e.type === 'image' && !e.sticker && isLayoutSlotFrame(e)),
  );
}

const DEFAULT_TEXT_SEEDS = new Set([
  'Your text here...',
  'Shto tekstin tënd...',
]);

function dataTransferHasPhoto(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types);
  if (types.includes(ELEMENT_DRAG_MIME)) return false;
  if (dataTransferHasImageFiles(dt)) return true;
  return types.some(t => t === PHOTO_DRAG_MIME || t === 'text/uri-list');
}

function dataTransferHasElement(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types).includes(ELEMENT_DRAG_MIME);
}

function readPhotoDragUrl(dt: DataTransfer): string {
  return dt.getData(PHOTO_DRAG_MIME) || dt.getData('text/uri-list') || dt.getData('text/plain') || '';
}

function readElementDragUrl(dt: DataTransfer): string {
  return dt.getData(ELEMENT_DRAG_MIME) || '';
}


// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type PageRole = 'front_cover' | 'back_cover' | 'locked_left' | 'inner' | 'locked_right';
// locked_left / locked_right = inside front/back cover linings (never editable).

function isInsideLiningRole(role: PageRole | string | null | undefined): boolean {
  return role === 'locked_left' || role === 'locked_right';
}

/** Editable content pages only — linings stay locked endpapers. */
function isEditablePaperRole(role: PageRole | string | null | undefined): boolean {
  return role === 'inner';
}

/** Text and design elements can go on inner pages and both outer covers. */
function canAddFreeContent(role: PageRole | string | null | undefined): boolean {
  return role === 'inner' || role === 'front_cover' || role === 'back_cover';
}

export interface PageDef { dbId: number; role: PageRole; pageNumber?: number; contentJson?: string | null }
interface SpreadDef { id: string; navLabel: string; left: PageDef | null; right: PageDef | null; isSolo: boolean }
type SideTab = 'designs' | 'layouts' | 'photos' | 'text';

// ─────────────────────────────────────────────────────────────────────────────
// (Layouts/Designs data now lives in @/lib/designs — imported above)
// ─────────────────────────────────────────────────────────────────────────────


// ─────────────────────────────────────────────────────────────────────────────
// Fonts
// ─────────────────────────────────────────────────────────────────────────────

function canvasFontStyle(ff?: string | null, fs?: string | null): string {
  const bold = !!fs?.includes('bold');
  if (isEditorSingleCutFont(ff)) return bold ? 'bold' : 'normal';
  return fs || 'normal';
}

// Preset text colours shown in the inline toolbar
const TEXT_COLORS = [
  '#FFFFFF','#1A1A1A','#555555','#AAAAAA',
  '#D4AF37','#FCB426','#E63946','#F878C3','#457B9D','#2A9D8F','#F4A261',
];

/** Quick size chips — common photobook body / title steps. */
const TEXT_SIZE_PRESETS = [18, 24, 30, 36, 48, 64, 80];

const TEXT_TOOL_BTN: React.CSSProperties = {
  height: 36,
  minWidth: 36,
  padding: '0 10px',
  borderRadius: 10,
  border: 'none',
  cursor: 'pointer',
  fontSize: 13,
  fontWeight: 600,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  transition: 'background 0.12s, color 0.12s',
};

/** Mobile text dock — keep controls usable without eating half the screen. */
const TEXT_TOOL_BTN_SM: React.CSSProperties = {
  ...TEXT_TOOL_BTN,
  height: 28,
  minWidth: 28,
  padding: '0 7px',
  borderRadius: 8,
  fontSize: 12,
};

const TEXT_SIZE_PRESETS_MOBILE = [18, 24, 30, 36, 48, 64];

// ─────────────────────────────────────────────────────────────────────────────
// Build spreads
// ─────────────────────────────────────────────────────────────────────────────

function buildSpreads(pages: any[], lang: 'sq'|'en' = 'sq'): SpreadDef[] {
  if (!pages?.length) return [];
  const s = [...pages].sort((a,b) => a.pageNumber - b.pageNumber);
  const front  = s.find(p => p.pageType==='front_cover');
  const inside = s.find(p => p.pageType==='inside_cover');
  const insideBack = s.find(p => p.pageType==='inside_back_cover');
  const back   = s.find(p => p.pageType==='back_cover');
  const inner  = s.filter(p => p.pageType==='inner');
  const spreads: SpreadDef[] = [];

  if (front) spreads.push({id:'cover',navLabel:lang==='sq'?'Para':'Cover',isSolo:true,left:null,
    right:{dbId:front.id,role:'front_cover',contentJson:front.contentJson}});

  spreads.push({id:'sp1',navLabel:'1',isSolo:false,
    left: inside?{dbId:inside.id,role:'locked_left',contentJson:inside.contentJson}:null,
    right: inner[0]?{dbId:inner[0].id,role:'inner',pageNumber:1,contentJson:inner[0].contentJson}:null});

  for (let i=1; i<inner.length; i+=2) {
    const L=inner[i], R=inner[i+1];
    spreads.push({id:`sp${i+1}`,navLabel:`${i+1}${R?`–${i+2}`:''}`,isSolo:false,
      left:  L?{dbId:L.id,role:'inner',pageNumber:i+1,contentJson:L.contentJson}:null,
      right: R?{dbId:R.id,role:'inner',pageNumber:i+2,contentJson:R.contentJson}:null});
  }

  // Inside back cover: locked lining. Mirrors how the inside front pairs with
  // the first inner. With an even inner-page count it fills the trailing empty
  // right slot; otherwise it gets its own trailing spread.
  if (insideBack) {
    const insideBackPage = {dbId:insideBack.id,role:'locked_right' as PageRole,contentJson:insideBack.contentJson};
    const lastSpread = spreads[spreads.length-1];
    if (lastSpread && !lastSpread.isSolo && lastSpread.right===null) {
      lastSpread.right = insideBackPage;
    } else {
      spreads.push({id:'inside-back-cover',navLabel:lang==='sq'?'Pas e brendshme':'Inside back',isSolo:false,
        left:null,right:insideBackPage});
    }
  }

  // Back cover: always its own solo spread at the end — page on left, spine on right
  if (back) spreads.push({id:'back-cover',navLabel:lang==='sq'?'Pas':'Back',isSolo:true,
    left:{dbId:back.id,role:'back_cover',contentJson:back.contentJson},right:null});

  return spreads;
}

// ─────────────────────────────────────────────────────────────────────────────
// Konva element renderers
// ─────────────────────────────────────────────────────────────────────────────

/** Host element above the mobile tab bar that selection controls portal into. */
const MOBILE_DOCK_ID = 'editor-mobile-dock';

type PhotoCrop = { cropFocusX: number; cropFocusY: number; cropZoom: number };
type PhotoCropTarget = {
  node: any; background: boolean;
  naturalW: number; naturalH: number; frameW: number; frameH: number;
};

function rotateVec(x: number, y: number, deg: number): { x: number; y: number } {
  if (!deg) return { x, y };
  const r = (deg * Math.PI) / 180;
  return { x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) };
}

function canZoomPhoto(el: EditorElement): boolean {
  if (!el.src) return false;
  if (el.type === 'background') return true;
  return el.type === 'image' && !el.sticker && !coverImageLetterbox(el);
}

/** The painted bitmap of a photo, so zoom can be previewed without re-rendering React. */
function photoCropTarget(
  stage: any, shapes: Record<string, any>, el: EditorElement, canvasH: number,
): PhotoCropTarget | null {
  const background = el.type === 'background';
  const node = background
    ? stage?.findOne?.('.cover-bg-photo')
    : shapes[el.id]?.getChildren?.((c: any) => c.getClassName() === 'Image')?.[0];
  const bmp = node?.image?.();
  if (!bmp) return null;
  return {
    node, background,
    naturalW: bitmapWidth(bmp), naturalH: bitmapHeight(bmp),
    frameW: background ? DESIGN_W : el.w, frameH: background ? canvasH : el.h,
  };
}

/** Crop as painted now (a pan may have ended before React committed it). */
function readPhotoCrop(t: PhotoCropTarget, el: EditorElement): PhotoCrop {
  const cropZoom = Math.max(1, el.cropZoom ?? 1);
  const fit = imageFrameCoverFit(t.naturalW, t.naturalH, t.frameW, t.frameH, 0.5, 0.5, cropZoom);
  const c = t.background ? t.node.crop() : null;
  const f = imageFrameFocusFromOffset(
    c ? -c.x * fit.scale : t.node.x(), c ? -c.y * fit.scale : t.node.y(), fit.maxOffX, fit.maxOffY,
  );
  return { cropFocusX: f.cropFocusX, cropFocusY: f.cropFocusY, cropZoom };
}

function paintPhotoCrop(t: PhotoCropTarget, c: PhotoCrop): void {
  if (t.background) {
    const r = coverCropRect(t.naturalW, t.naturalH, t.frameW, t.frameH, c.cropFocusX, c.cropFocusY, c.cropZoom);
    t.node.crop({ x: r.x, y: r.y, width: r.width, height: r.height });
  } else {
    const f = imageFrameCoverFit(t.naturalW, t.naturalH, t.frameW, t.frameH, c.cropFocusX, c.cropFocusY, c.cropZoom);
    t.node.size({ width: f.iw, height: f.ih });
    t.node.position({ x: -f.offX, y: -f.offY });
  }
  t.node.getLayer()?.batchDraw();
}

/** Text this light is unreadable on the white mobile editing field. */
function isLightColor(color?: string): boolean {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((color || '').trim());
  if (!m) return false;
  const hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165;
}

/**
 * Zoom slider with − / + and tap-to-reset. Dragging only repaints the canvas;
 * the change is saved once on release, so one drag is one undo step.
 */
function PhotoZoomControl({ zoom, touch, lang, readoutRef, onPreview, onCommit }: {
  zoom: number; touch: boolean; lang: 'sq' | 'en';
  /** Lets a pinch on the canvas move this slider while it happens. */
  readoutRef: React.MutableRefObject<((z: number | null) => void) | null>;
  onPreview: (z: number) => void; onCommit: (z: number) => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const shown = live ?? zoom;
  const pct = Math.round(shown * 100);

  useEffect(() => {
    readoutRef.current = setLive;
    return () => { if (readoutRef.current === setLive) readoutRef.current = null; };
  }, [readoutRef]);

  // React's onChange fires on every step; the native event fires on release.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const done = () => {
      commitRef.current(Number(input.value) / 100);
      setLive(null);
    };
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);

  const step = (d: number) => {
    const next = Math.min(PHOTO_MAX_ZOOM, Math.max(1, Math.round((zoom + d) * 100) / 100));
    if (next !== zoom) onCommit(next);
  };
  const size = touch ? 40 : 26;
  const btn = (disabled: boolean): React.CSSProperties => ({
    width: size, height: size, borderRadius: 999, border: 'none', flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: '#f3f1ed', color: '#1a1a1a', fontSize: touch ? 20 : 15, fontWeight: 600, lineHeight: 1,
    opacity: disabled ? 0.4 : 1, cursor: disabled ? 'default' : 'pointer',
  });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: touch ? 8 : 5, ...(touch ? { width: '100%' } : {}) }}>
      <button type="button" disabled={pct <= 100} onClick={() => step(-0.2)} style={btn(pct <= 100)}
        aria-label={lang === 'sq' ? 'Zvogëlo foton' : 'Zoom out'}>−</button>
      <input
        ref={inputRef}
        type="range" min={100} max={PHOTO_MAX_ZOOM * 100} step={1}
        value={pct}
        aria-label={lang === 'sq' ? 'Zmadho foton' : 'Zoom photo'}
        onChange={e => {
          const z = Number(e.target.value) / 100;
          setLive(z);
          onPreview(z);
        }}
        style={touch
          ? { flex: 1, minWidth: 0, height: 40, accentColor: '#0D9488' }
          : { width: 84, accentColor: '#0D9488' }}
      />
      <button type="button" disabled={pct >= PHOTO_MAX_ZOOM * 100} onClick={() => step(0.2)}
        style={btn(pct >= PHOTO_MAX_ZOOM * 100)}
        aria-label={lang === 'sq' ? 'Zmadho foton' : 'Zoom in'}>+</button>
      <button type="button" onClick={() => { if (zoom !== 1) onCommit(1); }}
        title={lang === 'sq' ? 'Kthe në 100%' : 'Reset to 100%'}
        style={{
          minWidth: touch ? 52 : 40, height: size, border: 'none', background: 'transparent', cursor: 'pointer',
          fontSize: touch ? 13 : 11, fontWeight: 700, color: pct > 100 ? '#0D9488' : '#777',
          fontVariantNumeric: 'tabular-nums', padding: 0, flexShrink: 0,
        }}>
        {pct}%
      </button>
    </div>
  );
}

/** Desktop floating toolbar: measures itself so it always fits on the page. */
function SelectionBar({ x, y, h, pageW, pageH, hiddenRef, children }: {
  x: number; y: number; h: number; pageW: number; pageH: number;
  hiddenRef: React.RefObject<HTMLDivElement | null>; children: React.ReactNode;
}) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const node = hiddenRef.current;
    if (!node) return;
    const measure = () => setSize(p => (
      p.w === node.offsetWidth && p.h === node.offsetHeight ? p : { w: node.offsetWidth, h: node.offsetHeight }
    ));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [hiddenRef]);
  const below = y + h + 8;
  const above = y - size.h - 8;
  const top = below + size.h <= pageH - 4 ? below : above >= 4 ? above : pageH - size.h - 6;
  return (
    <div
      ref={hiddenRef}
      style={{
        position: 'absolute', zIndex: 45, pointerEvents: 'all',
        left: Math.max(4, Math.min(x, pageW - size.w - 4)), top: Math.max(4, top),
        width: 'max-content', maxWidth: pageW - 8, boxSizing: 'border-box',
        display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center',
        padding: '4px 10px', borderRadius: 18,
        background: 'rgba(255,255,255,0.97)',
        border: '1px solid rgba(0,0,0,0.08)',
        boxShadow: '0 4px 16px rgba(0,0,0,0.14)',
      }}
      onMouseDown={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

function KBgEl({el,canvasH,interactive,isSelected,onChange,onGestureStart}: {
  el: EditorElement; canvasH:number;
  interactive?: boolean; isSelected?: boolean;
  onChange?: (c: Partial<EditorElement>) => void;
  onGestureStart?: () => void;
}) {
  const img = useCachedImage(el.src);
  const panStartRef=useRef<{focusX:number;focusY:number;px:number;py:number}|null>(null);

  const focusX = el.cropFocusX ?? 0.5;
  const focusY = el.cropFocusY ?? 0.5;
  const cropZoom = Math.max(1, el.cropZoom ?? 1);
  const cover = (el.src && img)
    ? coverCropRect(bitmapWidth(img), bitmapHeight(img), DESIGN_W, canvasH, focusX, focusY, cropZoom)
    : null;
  // Only listen when already selected (for photo pan). Never steal clicks from
  // text/shapes/images — cover bg is selected via the Background chip only.
  const canPan = !!(interactive && isSelected && cover && onChange && (cover.maxX > 1 || cover.maxY > 1));
  // Listen even when there is nothing to pan yet, so touching the photo to
  // pinch it does not fall through to the stage and deselect it.
  const listen = !!(interactive && isSelected && cover && onChange);

  let fillNode: React.ReactNode;
  if (el.src && img && cover) {
    fillNode = <KonvaImage name="cover-bg-photo" image={img} x={0} y={0} width={DESIGN_W} height={canvasH}
      crop={{ x: cover.x, y: cover.y, width: cover.width, height: cover.height }}
      listening={listen}
      draggable={listen}
      dragDistance={3}
      dragBoundFunc={() => ({ x: 0, y: 0 })}
      onDragStart={(e: any) => {
        if (!canPan || !cover) return;
        onGestureStart?.();
        const p = e.target.getStage()?.getRelativePointerPosition() ?? e.target.getStage()?.getPointerPosition();
        panStartRef.current = {
          focusX: el.cropFocusX ?? 0.5,
          focusY: el.cropFocusY ?? 0.5,
          px: p?.x ?? 0,
          py: p?.y ?? 0,
        };
      }}
      onDragMove={(e: any) => {
        if (!canPan || !cover || !panStartRef.current) return;
        e.target.position({ x: 0, y: 0 });
        const p = e.target.getStage()?.getRelativePointerPosition() ?? e.target.getStage()?.getPointerPosition();
        if (!p) return;
        const dx = p.x - panStartRef.current.px;
        const dy = p.y - panStartRef.current.py;
        const startCropX = panStartRef.current.focusX * cover.maxX;
        const startCropY = panStartRef.current.focusY * cover.maxY;
        const newCropX = Math.min(cover.maxX, Math.max(0, startCropX - dx / cover.scale));
        const newCropY = Math.min(cover.maxY, Math.max(0, startCropY - dy / cover.scale));
        e.target.crop({ x: newCropX, y: newCropY, width: cover.width, height: cover.height });
        e.target.getLayer()?.batchDraw();
      }}
      onDragEnd={(e: any) => {
        e.target.position({ x: 0, y: 0 });
        if (!canPan || !cover || !panStartRef.current) return;
        const p = e.target.getStage()?.getRelativePointerPosition() ?? e.target.getStage()?.getPointerPosition();
        let fx = el.cropFocusX ?? 0.5;
        let fy = el.cropFocusY ?? 0.5;
        if (p) {
          const dx = p.x - panStartRef.current.px;
          const dy = p.y - panStartRef.current.py;
          const startCropX = panStartRef.current.focusX * cover.maxX;
          const startCropY = panStartRef.current.focusY * cover.maxY;
          const newCropX = Math.min(cover.maxX, Math.max(0, startCropX - dx / cover.scale));
          const newCropY = Math.min(cover.maxY, Math.max(0, startCropY - dy / cover.scale));
          fx = cover.maxX <= 0 ? 0.5 : newCropX / cover.maxX;
          fy = cover.maxY <= 0 ? 0.5 : newCropY / cover.maxY;
        }
        onChange?.({ cropFocusX: fx, cropFocusY: fy });
        panStartRef.current = null;
      }}
    />;
  } else if (el.bgGradientFrom) {
    const ep = el.bgGradientDir==='lr' ? {x:DESIGN_W,y:0}
             : el.bgGradientDir==='diag' ? {x:DESIGN_W,y:canvasH}
             : {x:0,y:canvasH};
    fillNode = <Rect x={0} y={0} width={DESIGN_W} height={canvasH}
      fillLinearGradientStartPoint={{x:0,y:0}} fillLinearGradientEndPoint={ep}
      fillLinearGradientColorStops={[0,el.bgGradientFrom,1,el.bgGradientTo||'#fff']}
      listening={false}/>;
  } else {
    fillNode = <Rect x={0} y={0} width={DESIGN_W} height={canvasH}
      fill={el.bgColor||PAPER_COLOR}
      listening={false}/>;
  }

  return <>
    {fillNode}
    {isSelected && interactive && (
      <Rect x={0} y={0} width={DESIGN_W} height={canvasH}
        stroke="#2563EB" strokeWidth={3} dash={[10, 6]} listening={false}/>
    )}
  </>;
}

function KShapeEl({el,isSelected,onSelect,onChange,onGestureStart,onDragActive,onGuides,shapeRefs,canvasH}: {
  el: EditorElement; isSelected: boolean; onSelect:()=>void;
  onChange:(c:Partial<EditorElement>)=>void; onGestureStart?:()=>void;
  onDragActive?:(active:boolean, opts?: { keepTransformer?: boolean })=>void; onGuides?:(g:GuideState)=>void;
  shapeRefs:React.MutableRefObject<Record<string,any>>; canvasH:number;
}) {
  const kind = el.shapeKind || 'rect';
  const strokeOnly = isStrokeOnlyShape(kind);
  const transformStartRef = useRef({ w: el.w, h: el.h });
  const gestureActiveRef = useRef(false);
  const livePos = useRef({ x: el.x, y: el.y });
  const liveSize = useRef({ w: el.w, h: el.h, rotation: el.rotation || 0 });
  if (!gestureActiveRef.current) {
    livePos.current = { x: el.x, y: el.y };
    liveSize.current = { w: el.w, h: el.h, rotation: el.rotation || 0 };
  }
  const path = shapePathForElement(kind, liveSize.current.w, liveSize.current.h, el.cornerRadius);
  // Soft scrims / overlays (city cover vignettes) — visible but not selectable.
  const decorative = (el.opacity ?? 1) < 0.5 && !(el.strokeWidth);
  // Transparent fills must still hit-test — otherwise clicks fall through to the cover bg.
  const visualFill = el.fill && el.fill !== 'transparent' ? el.fill : undefined;
  const hitFill = visualFill || 'rgba(0,0,0,0.001)';
  const endGesture = useCallback(() => {
    requestAnimationFrame(() => {
      gestureActiveRef.current = false;
      onDragActive?.(false);
      onGuides?.(null);
    });
  }, [onDragActive, onGuides]);
  return (
    <Group
      ref={(n:any)=>{if(n && !decorative) shapeRefs.current[el.id]=n;}}
      x={livePos.current.x} y={livePos.current.y}
      width={liveSize.current.w} height={liveSize.current.h}
      rotation={liveSize.current.rotation} opacity={konvaOpacity(el.opacity)}
      perfectDrawEnabled={false}
      listening={!decorative}
      onMouseDown={(e:any)=>{ if (decorative) return; e.cancelBubble=true; onSelect(); }}
      onTouchStart={(e:any)=>{ if (decorative) return; e.cancelBubble=true; onSelect(); }}
      onClick={(e:any)=>{ if (decorative) return; e.cancelBubble=true; onSelect(); }}
      onTap={(e:any)=>{ if (decorative) return; e.cancelBubble=true; onSelect(); }}
      draggable={isSelected && !decorative}
      dragDistance={4}
      dragBoundFunc={function (this: any, pos: any) {
        const { w, h, rotation } = liveSize.current;
        return pageDragBound(this, pos, w, h, canvasH, rotation, onGuides);
      }}
      onDragStart={()=>{
        gestureActiveRef.current = true;
        onGestureStart?.();
        onDragActive?.(true,{keepTransformer:true});
      }}
      onDragMove={(e:any)=>{
        livePos.current = { x: e.target.x(), y: e.target.y() };
      }}
      onDragEnd={(e:any)=>{
        const { w, h, rotation } = liveSize.current;
        const b=dragBoundWithGuides({x:e.target.x(),y:e.target.y()},w,h,canvasH,rotation);
        e.target.position({x:b.x,y:b.y});
        livePos.current = { x: b.x, y: b.y };
        onChange({x:b.x,y:b.y});
        endGesture();
      }}
      onTransformStart={()=>{
        gestureActiveRef.current = true;
        transformStartRef.current={w:liveSize.current.w,h:liveSize.current.h};
        onGestureStart?.();onDragActive?.(true,{keepTransformer:true});
      }}
      onTransformEnd={(e:any)=>{
        const n=e.target;
        const sx = Math.abs(n.scaleX()) || 1;
        const sy = Math.abs(n.scaleY()) || 1;
        n.scaleX(1); n.scaleY(1);
        const nw=Math.max(10, transformStartRef.current.w * sx);
        const nh=Math.max(10, transformStartRef.current.h * sy);
        const b=dragBoundBox({x:n.x(),y:n.y()},nw,nh,canvasH,n.rotation());
        n.position(b); n.width(nw); n.height(nh);
        livePos.current = { x: b.x, y: b.y };
        liveSize.current = { w: nw, h: nh, rotation: n.rotation() };
        onChange({...b,w:nw,h:nh,rotation:n.rotation()});
        endGesture();
      }}
    >
      <Rect width={liveSize.current.w} height={liveSize.current.h} fill="rgba(0,0,0,0.001)" listening={!decorative} perfectDrawEnabled={false}/>
      <KonvaPath
        data={path}
        fill={strokeOnly ? undefined : hitFill}
        fillRule="evenodd"
        stroke={el.strokeColor}
        strokeWidth={el.strokeWidth||0}
        dash={el.strokeDash}
        lineCap="round"
        listening={false}
        perfectDrawEnabled={false}
      />
    </Group>
  );
}

function KImgEl({el,isSelected,isDropTarget,onSelect,onChange,onGestureStart,onDragActive,onGuides,shapeRefs,canvasH,photoAdjust,onTogglePhotoAdjust,onExitPhotoAdjust,onCanPanChange}: {
  el: EditorElement; isSelected:boolean; isDropTarget?: boolean; onSelect:()=>void;
  onChange:(c:Partial<EditorElement>)=>void; onGestureStart?:()=>void;
  onDragActive?:(active:boolean, opts?: { keepTransformer?: boolean })=>void; onGuides?:(g:GuideState)=>void;
  shapeRefs:React.MutableRefObject<Record<string,any>>; canvasH:number;
  /** When true, drag pans the photo inside the frame; when false, drag moves the frame. */
  photoAdjust?: boolean;
  onTogglePhotoAdjust?: () => void;
  onExitPhotoAdjust?: () => void;
  onCanPanChange?: (canPan: boolean) => void;
}) {
  const img = useCachedImage(el.sticker && el.src ? previewImageSrc(el.src, 1200) : el.src);
  const transformStartRef = useRef({ w: el.w, h: el.h });
  // Live geometry — parent re-renders mid-drag must not snap Konva back to stale props.
  const gestureActiveRef = useRef(false);
  const livePos = useRef({ x: el.x, y: el.y });
  const liveSize = useRef({ w: el.w, h: el.h, rotation: el.rotation || 0 });
  if (!gestureActiveRef.current) {
    livePos.current = { x: el.x, y: el.y };
    liveSize.current = { w: el.w, h: el.h, rotation: el.rotation || 0 };
  }
  const overflowOpts = isLayoutSlotFrame(el) ? IMG_OVERFLOW : FREE_PHOTO_OVERFLOW;

  // Sticky focus while / right after pan — avoids snap-back when React commits lag behind Konva.
  const [liveFocus, setLiveFocus] = useState<{ x: number; y: number } | null>(null);
  const focusX = liveFocus?.x ?? el.cropFocusX ?? 0.5;
  const focusY = liveFocus?.y ?? el.cropFocusY ?? 0.5;
  const cropZoom = Math.max(1, el.cropZoom ?? 1);

  useEffect(() => {
    setLiveFocus(null);
  }, [el.cropFocusX, el.cropFocusY, el.cropZoom, el.src]);

  const letterbox = coverImageLetterbox(el);
  const frameW = liveSize.current.w;
  const frameH = liveSize.current.h;
  const fit = img
    ? (letterbox
        ? imageFrameContainFit(bitmapWidth(img), bitmapHeight(img), frameW, frameH)
        : imageFrameCoverFit(bitmapWidth(img), bitmapHeight(img), frameW, frameH, focusX, focusY, cropZoom))
    : null;
  // Any cover-fit photo can enter Adjust; zooming in adds room to pan.
  const canPan = letterbox ? false : (img ? true : !!fit?.canPan);

  const onCanPanChangeRef = useRef(onCanPanChange);
  onCanPanChangeRef.current = onCanPanChange;
  useEffect(() => {
    if (!img) return;
    onCanPanChangeRef.current?.(canPan);
  }, [img, canPan]);

  const onExitPhotoAdjustRef = useRef(onExitPhotoAdjust);
  onExitPhotoAdjustRef.current = onExitPhotoAdjust;
  useEffect(() => {
    if (photoAdjust && img && letterbox) onExitPhotoAdjustRef.current?.();
  }, [photoAdjust, img, letterbox]);

  const frameLocked = isLayoutSlotFrame(el);
  const panInside = isSelected && canPan && (!!photoAdjust || frameLocked);
  const moveFrame = isSelected && !panInside && !frameLocked;
  const adjustingVisual = panInside;
  // While panning, omit x/y props so React re-renders (autosave, chrome, etc.)
  // don't fight Konva and snap the photo back to the last committed focus.
  const [panning, setPanning] = useState(false);
  const panMaxRef = useRef({ maxOffX: 0, maxOffY: 0 });
  const imgNodeRef = useRef<any>(null);
  // Frame-local pan (not dragging the oversized bitmap) — keeps hit-testing inside
  // the slot so 2/3-photo layouts don't steal events from neighbors.
  const panStartRef = useRef<{
    focusX: number; focusY: number; px: number; py: number;
    maxOffX: number; maxOffY: number;
  } | null>(null);

  const setStageCursor = (cursor: string) => {
    const stage = shapeRefs.current[el.id]?.getStage?.();
    const container = stage?.container?.() as HTMLElement | undefined;
    if (container) container.style.cursor = cursor;
  };

  const endGesture = useCallback(() => {
    // Let React commit size/pos before unlocking — avoids one-frame snap to old props.
    requestAnimationFrame(() => {
      gestureActiveRef.current = false;
      onDragActive?.(false);
      onGuides?.(null);
    });
  }, [onDragActive, onGuides]);

  const bakeImageFrame = (n: any, sx: number, sy: number) => {
    const nw = Math.max(20, transformStartRef.current.w * sx);
    const nh = Math.max(20, transformStartRef.current.h * sy);
    n.scaleX(1);
    n.scaleY(1);
    n.width(nw);
    n.height(nh);
    n.clip({ x: 0, y: 0, width: nw, height: nh });
    // Keep the photo cover-fit in sync while resizing — otherwise the KonvaImage
    // stays at the old iw/ih until transformEnd and the crop snaps.
    const live = img
      ? (letterbox
          ? imageFrameContainFit(bitmapWidth(img), bitmapHeight(img), nw, nh)
          : imageFrameCoverFit(
              bitmapWidth(img), bitmapHeight(img), nw, nh,
              focusX, focusY, cropZoom,
            ))
      : null;
    n.getChildren().forEach((c: any) => {
      const name = typeof c.getClassName === 'function' ? c.getClassName() : '';
      if (name === 'Rect') {
        c.width(nw);
        c.height(nh);
      } else if (name === 'Image' && live) {
        c.width(live.iw);
        c.height(live.ih);
        c.x(-live.offX);
        c.y(-live.offY);
      }
    });
    return { nw, nh };
  };

  // If adjust mode ends mid-pan, release the uncontrolled lock.
  useEffect(() => {
    if (!panInside && panning) setPanning(false);
  }, [panInside, panning]);

  /** Transformer must size the frame — not the oversized cover-fit bitmap. */
  const bindImageNode = (n: any) => {
    if (!n) return;
    shapeRefs.current[el.id] = n;
    n.getSelfRect = () => ({
      x: 0,
      y: 0,
      width: Math.max(1, n.width() || liveSize.current.w || 1),
      height: Math.max(1, n.height() || liveSize.current.h || 1),
    });
  };

  if (!img || !fit) return (
    <Group
      ref={bindImageNode}
      x={livePos.current.x} y={livePos.current.y}
      width={liveSize.current.w} height={liveSize.current.h}
      rotation={liveSize.current.rotation}
      draggable={isSelected && !frameLocked}
      dragDistance={3}
      dragBoundFunc={function (this: any, pos: any) {
        const { w, h, rotation } = liveSize.current;
        return pageDragBound(this, pos, w, h, canvasH, rotation, onGuides, overflowOpts);
      }}
      onMouseDown={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onTouchStart={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onClick={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onTap={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onDragStart={() => {
        gestureActiveRef.current = true;
        onGestureStart?.();
        onDragActive?.(true, { keepTransformer: true });
      }}
      onDragMove={(e: any) => {
        livePos.current = { x: e.target.x(), y: e.target.y() };
      }}
      onDragEnd={(e: any) => {
        const { w, h, rotation } = liveSize.current;
        const b = dragBoundWithGuides({ x: e.target.x(), y: e.target.y() }, w, h, canvasH, rotation, overflowOpts);
        e.target.position({ x: b.x, y: b.y });
        livePos.current = { x: b.x, y: b.y };
        onChange({ x: b.x, y: b.y });
        endGesture();
      }}
    >
      {/* Transparent while loading — never a solid grey plate (looked like baked PNG bg). */}
      <Rect width={liveSize.current.w} height={liveSize.current.h} fill="rgba(0,0,0,0.001)" cornerRadius={2} />
      {isSelected && (
        <Rect width={liveSize.current.w} height={liveSize.current.h} stroke="#2563EB" strokeWidth={2.5} listening={false} cornerRadius={2} />
      )}
    </Group>
  );

  const { iw, ih, maxOffX, maxOffY, offX, offY } = fit;
  panMaxRef.current = { maxOffX, maxOffY };

  const landmarkBlend = coverImageBlend(el);
  return (
    <Group
      ref={bindImageNode}
      x={livePos.current.x}
      y={livePos.current.y}
      width={liveSize.current.w}
      height={liveSize.current.h}
      rotation={liveSize.current.rotation}
      clipX={0}
      clipY={0}
      clipWidth={liveSize.current.w}
      clipHeight={liveSize.current.h}
      opacity={konvaOpacity(el.opacity)}
      {...(landmarkBlend ? { globalCompositeOperation: landmarkBlend } : {})}
      onMouseDown={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onTouchStart={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onClick={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onTap={(e: any) => { e.cancelBubble = true; onSelect(); }}
      onDblClick={(e: any) => {
        e.cancelBubble = true;
        if (canPan) onTogglePhotoAdjust?.();
      }}
      onDblTap={(e: any) => {
        e.cancelBubble = true;
        if (canPan) onTogglePhotoAdjust?.();
      }}
      onMouseEnter={() => { if (moveFrame) setStageCursor('move'); }}
      onMouseLeave={() => setStageCursor('default')}
      draggable={moveFrame}
      dragDistance={3}
      dragBoundFunc={function (this: any, pos: any) {
        const { w, h, rotation } = liveSize.current;
        return pageDragBound(this, pos, w, h, canvasH, rotation, onGuides, overflowOpts);
      }}
      onDragStart={() => {
        gestureActiveRef.current = true;
        setStageCursor('move');
        onGestureStart?.();
        onDragActive?.(true, { keepTransformer: true });
      }}
      onDragMove={(e: any) => {
        livePos.current = { x: e.target.x(), y: e.target.y() };
      }}
      onDragEnd={(e: any) => {
        const { w, h, rotation } = liveSize.current;
        const b = dragBoundWithGuides({ x: e.target.x(), y: e.target.y() }, w, h, canvasH, rotation, overflowOpts);
        e.target.position({ x: b.x, y: b.y });
        livePos.current = { x: b.x, y: b.y };
        onChange({ x: b.x, y: b.y });
        setStageCursor(moveFrame ? 'move' : 'default');
        endGesture();
      }}
      onTransformStart={() => {
        gestureActiveRef.current = true;
        transformStartRef.current = { w: liveSize.current.w, h: liveSize.current.h };
        onGestureStart?.();
        onDragActive?.(true, { keepTransformer: true });
      }}
      // Let Konva scale the group live — baking w/h every tick fights the
      // Transformer and causes the resize stutter.
      onTransformEnd={(e: any) => {
        const n = e.target;
        const sx = Math.abs(n.scaleX()) || 1;
        const sy = Math.abs(n.scaleY()) || 1;
        const { nw, nh } = bakeImageFrame(n, sx, sy);
        const b = dragBoundBox({ x: n.x(), y: n.y() }, nw, nh, canvasH, n.rotation(), overflowOpts);
        n.position(b);
        livePos.current = { x: b.x, y: b.y };
        liveSize.current = { w: nw, h: nh, rotation: n.rotation() };
        onChange({ ...b, w: nw, h: nh, rotation: n.rotation() });
        endGesture();
      }}
    >
      <Rect
        width={liveSize.current.w}
        height={liveSize.current.h}
        fill="rgba(0,0,0,0.001)"
        listening={true}
        draggable={panInside}
        dragDistance={2}
        dragBoundFunc={() => ({ x: 0, y: 0 })}
        onMouseEnter={() => { if (panInside) setStageCursor('grab'); }}
        onMouseLeave={() => setStageCursor(moveFrame ? 'move' : 'default')}
        onDragStart={(e: any) => {
          if (!panInside) return;
          e.cancelBubble = true;
          gestureActiveRef.current = true;
          setPanning(true);
          setStageCursor('grabbing');
          onGestureStart?.();
          onDragActive?.(true, { keepTransformer: true });
          const { maxOffX: mx, maxOffY: my } = panMaxRef.current;
          const p = e.target.getStage()?.getRelativePointerPosition();
          panStartRef.current = {
            focusX,
            focusY,
            px: p?.x ?? 0,
            py: p?.y ?? 0,
            maxOffX: mx,
            maxOffY: my,
          };
        }}
        onDragMove={(e: any) => {
          if (!panInside || !panStartRef.current) return;
          e.cancelBubble = true;
          e.target.position({ x: 0, y: 0 });
          const p = e.target.getStage()?.getRelativePointerPosition();
          if (!p) return;
          const s = panStartRef.current;
          // Pointer moves in page space; the photo pans along the frame's axes.
          const { x: dx, y: dy } = rotateVec(p.x - s.px, p.y - s.py, -(liveSize.current.rotation || 0));
          const startOffX = s.maxOffX * s.focusX;
          const startOffY = s.maxOffY * s.focusY;
          const newOffX = Math.min(s.maxOffX, Math.max(0, startOffX - dx));
          const newOffY = Math.min(s.maxOffY, Math.max(0, startOffY - dy));
          const node = imgNodeRef.current;
          if (node) {
            node.position({ x: -newOffX, y: -newOffY });
            node.getLayer()?.batchDraw();
          }
        }}
        onDragEnd={(e: any) => {
          if (!panInside) return;
          e.cancelBubble = true;
          e.target.position({ x: 0, y: 0 });
          const s = panStartRef.current;
          panStartRef.current = null;
          const node = imgNodeRef.current;
          const mx = s?.maxOffX ?? panMaxRef.current.maxOffX;
          const my = s?.maxOffY ?? panMaxRef.current.maxOffY;
          const pos = node ? { x: node.x(), y: node.y() } : { x: -offX, y: -offY };
          const next = imageFrameFocusFromOffset(pos.x, pos.y, mx, my);
          if (node) node.position({ x: next.x, y: next.y });
          setLiveFocus({ x: next.cropFocusX, y: next.cropFocusY });
          onChange({
            cropFocusX: next.cropFocusX,
            cropFocusY: next.cropFocusY,
          });
          setPanning(false);
          setStageCursor(panInside ? 'grab' : 'default');
          endGesture();
        }}
      />
      <KonvaImage
        ref={(n: any) => { imgNodeRef.current = n; }}
        image={img}
        {...(!panning ? { x: -offX, y: -offY } : {})}
        width={iw}
        height={ih}
        perfectDrawEnabled={false}
        listening={false}
        imageSmoothingEnabled
      />
      {/* Stroke inside the group so it tracks during drag/resize.
          Stickers skip it — Transformer already draws the box, and a second
          rect at stale el.w/el.h flickers while scaling. */}
      {(isSelected || isDropTarget) && !el.sticker && (
        <Rect
          width={liveSize.current.w}
          height={liveSize.current.h}
          stroke={isDropTarget ? '#0D9488' : adjustingVisual ? '#0D9488' : '#2563EB'}
          strokeWidth={2.5}
          listening={false}
          cornerRadius={2}
          dash={isDropTarget || adjustingVisual ? [8, 5] : undefined}
        />
      )}
    </Group>
  );
}

function KTxtEl({el,onSelect,onChange,onStartEdit,onGestureStart,onDragActive,onGuides,isEditing,isSelected,shapeRefs,canvasH,fontEpoch}: {
  el: EditorElement; onSelect:()=>void; onChange:(c:Partial<EditorElement>)=>void;
  onStartEdit:()=>void; onGestureStart?:()=>void;
  onDragActive?:(active:boolean, opts?: { keepTransformer?: boolean })=>void;
  onGuides?:(g:GuideState)=>void;
  isEditing:boolean; isSelected:boolean;
  shapeRefs:React.MutableRefObject<Record<string,any>>; canvasH:number;
  /** Bumps when webfonts finish loading so Konva remounts text with the real face. */
  fontEpoch?: number;
}) {
  const family = normalizeEditorFont(el.fontFamily);
  const style = canvasFontStyle(el.fontFamily, el.fontStyle);
  const minH = Math.max(24, (el.fontSize || 20) * (el.lineHeight ?? 1.2) + 12);
  // Snapshot at transform start — never live-bake mid-drag (that fights Transformer on mobile).
  const transformStartRef = useRef({ w: el.w, h: el.h, fontSize: el.fontSize || 20 });
  const gestureActiveRef = useRef(false);
  const lastTapRef = useRef(0);
  const livePos = useRef({ x: el.x, y: el.y });
  const liveSize = useRef({ w: el.w, h: el.h, rotation: el.rotation || 0 });
  if (!gestureActiveRef.current) {
    livePos.current = { x: el.x, y: el.y };
    liveSize.current = { w: el.w, h: el.h, rotation: el.rotation || 0 };
  }

  const handleTap = (e: any) => {
    e.cancelBubble = true;
    if (isEditing) return;
    onSelect();
    // Manual double-tap — Konva dblTap is unreliable on mobile (keyboard never opens).
    const now = Date.now();
    if (now - lastTapRef.current < 340) {
      lastTapRef.current = 0;
      onStartEdit();
    } else {
      lastTapRef.current = now;
    }
  };

  const endGesture = useCallback(() => {
    requestAnimationFrame(() => {
      gestureActiveRef.current = false;
      onDragActive?.(false);
      onGuides?.(null);
    });
  }, [onDragActive, onGuides]);

  // Group + invisible hit rect: whole box is clickable (not just glyph pixels).
  // Scale visually during drag; bake width/height/fontSize only on end (stable on touch).
  return (
    <Group
      ref={(n: any) => { if (n) shapeRefs.current[el.id] = n; }}
      x={livePos.current.x}
      y={livePos.current.y}
      width={liveSize.current.w}
      height={liveSize.current.h}
      rotation={liveSize.current.rotation}
      draggable={isSelected && !isEditing}
      dragDistance={3}
      onMouseDown={(e: any) => { e.cancelBubble = true; if (!isEditing) onSelect(); }}
      onTouchStart={(e: any) => { e.cancelBubble = true; if (!isEditing) onSelect(); }}
      onClick={(e: any) => { e.cancelBubble = true; if (!isEditing) onSelect(); }}
      onTap={handleTap}
      onDblClick={(e: any) => { e.cancelBubble = true; onStartEdit(); }}
      onDblTap={(e: any) => { e.cancelBubble = true; onStartEdit(); }}
      dragBoundFunc={function (this: any, pos: any) {
        const { w, h, rotation } = liveSize.current;
        return pageDragBound(this, pos, w, h, canvasH, rotation, onGuides);
      }}
      onDragStart={() => {
        gestureActiveRef.current = true;
        lastTapRef.current = 0;
        onGestureStart?.();
        onDragActive?.(true, { keepTransformer: true });
      }}
      onDragMove={(e: any) => {
        livePos.current = { x: e.target.x(), y: e.target.y() };
      }}
      onDragEnd={(e: any) => {
        const { w, h, rotation } = liveSize.current;
        const b = dragBoundWithGuides({ x: e.target.x(), y: e.target.y() }, w, h, canvasH, rotation);
        e.target.position({ x: b.x, y: b.y });
        livePos.current = { x: b.x, y: b.y };
        onChange({ x: b.x, y: b.y });
        endGesture();
      }}
      onTransformStart={() => {
        gestureActiveRef.current = true;
        transformStartRef.current = {
          w: liveSize.current.w,
          h: liveSize.current.h,
          fontSize: el.fontSize || 20,
        };
        onGestureStart?.();
        onDragActive?.(true, { keepTransformer: true });
      }}
      onTransformEnd={(e: any) => {
        const n = e.target;
        const sx = Math.abs(n.scaleX()) || 1;
        const sy = Math.abs(n.scaleY()) || 1;
        n.scaleX(1);
        n.scaleY(1);
        const start = transformStartRef.current;
        // Corners ≈ uniform → scale typeface; side handles → reflow box only.
        const uniform = Math.abs(sx - sy) < 0.14;
        let nw: number;
        let nh: number;
        let fs = start.fontSize;
        if (uniform) {
          const s = Math.max(0.2, (sx + sy) / 2);
          nw = Math.max(40, start.w * s);
          nh = Math.max(minH, start.h * s);
          fs = Math.max(6, Math.min(200, Math.round(start.fontSize * s)));
        } else {
          nw = Math.max(40, start.w * sx);
          nh = Math.max(minH, start.h * sy);
        }
        n.width(nw);
        n.height(nh);
        n.getChildren().forEach((c: any) => {
          if (typeof c.width === 'function') {
            c.width(nw);
            c.height(nh);
          }
          if (typeof c.fontSize === 'function') c.fontSize(fs);
        });
        const b = dragBoundBox({ x: n.x(), y: n.y() }, nw, nh, canvasH, n.rotation());
        n.position(b);
        livePos.current = { x: b.x, y: b.y };
        liveSize.current = { w: nw, h: nh, rotation: n.rotation() };
        onChange({ ...b, w: nw, h: nh, rotation: n.rotation(), fontSize: fs });
        endGesture();
      }}
    >
      <Rect width={liveSize.current.w} height={liveSize.current.h} fill="rgba(0,0,0,0.001)" />
      <KonvaText
        key={`txt-${el.id}-f${fontEpoch ?? 0}`}
        text={el.text || 'Double-tap to edit'}
        x={0}
        y={0}
        width={liveSize.current.w}
        height={liveSize.current.h}
        fontSize={el.fontSize || 20}
        fontFamily={family}
        fill={el.fill || '#1a1a1a'}
        align={el.align || 'center'}
        verticalAlign={el.verticalAlign || 'top'}
        fontStyle={style}
        lineHeight={el.lineHeight ?? 1.2}
        letterSpacing={el.letterSpacing ?? 0}
        padding={6}
        opacity={isEditing ? 0 : (el.opacity ?? 1)}
        wrap="word"
        ellipsis={false}
        perfectDrawEnabled={false}
        shadowForStrokeEnabled={false}
        listening={false}
      />
    </Group>
  );
}

function KPlaceholderEl({el,isSelected,isDropTarget,onSelect,onOpenPhotos,shapeRefs}: {
  el: EditorElement; isSelected:boolean; isDropTarget?: boolean; onSelect:()=>void; onOpenPhotos?:()=>void;
  shapeRefs:React.MutableRefObject<Record<string,any>>;
}) {
  const handleTap=(e?: any)=>{ if (e) e.cancelBubble = true; onSelect(); onOpenPhotos?.(); };
  const active = isSelected || !!isDropTarget;
  return <>
    <Rect ref={(n:any)=>{if(n) shapeRefs.current[el.id]=n;}}
      x={el.x} y={el.y} width={el.w} height={el.h} rotation={el.rotation}
      fill={isDropTarget ? '#D4EDE8' : isSelected ? '#E8E0D5' : '#EDE8E0'}
      stroke={isDropTarget ? '#0D9488' : isSelected ? '#8B7355' : '#C8BDA8'}
      strokeWidth={active ? 2.5 : 1.5} dash={isDropTarget ? [8, 5] : [10, 6]} cornerRadius={3}
      onMouseDown={(e:any)=>{ e.cancelBubble=true; onSelect(); }}
      onTouchStart={(e:any)=>{ e.cancelBubble=true; onSelect(); }}
      onClick={handleTap} onTap={handleTap}/>
    <KonvaText x={el.x} y={el.y+el.h/2-16} width={el.w}
      text={isDropTarget ? 'Drop photo here' : '📷  tap or drop photo'} fontSize={12}
      fill={isDropTarget ? '#0D9488' : '#A09080'} align="center" listening={false}/>
  </>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Page Canvas
// ─────────────────────────────────────────────────────────────────────────────

function PageCanvas({page,elements,selectedId,onSelectId,onChangeEl,onOpenPhotos,onDelete,onClearLayout,onClearSlotPhoto,onGestureStart,onElementDragActive,onPageSwipe,onDropPhoto,onDropFiles,onDropSticker,onRequestLayout,needsLayout,isActive,pageW,pageH,canvasH,shapeRefs,side,isMobile}: {
  page:PageDef; elements:EditorElement[]; selectedId:string|null;
  onSelectId:(id:string|null)=>void; onChangeEl:(id:string,c:Partial<EditorElement>)=>void;
  onOpenPhotos?:()=>void; onDelete?:(id?: string)=>void;
  /** Remove the whole photo layout grid from this page. */
  onClearLayout?:()=>void;
  /** Empty a filled layout photo slot back to placeholder. */
  onClearSlotPhoto?:(id:string)=>void;
  onGestureStart?:()=>void;
  onElementDragActive?:(active:boolean)=>void;
  onPageSwipe?:(dir:1|-1)=>void;
  /** Place a library photo into a layout slot only (targetId required for photos). */
  onDropPhoto?:(url:string, targetId:string|null, at:{x:number;y:number})=>void;
  /** Desktop / Finder drop — upload then place into a layout slot. */
  onDropFiles?:(files:File[], targetId:string|null, at:{x:number;y:number})=>void;
  onDropSticker?:(url:string, x:number, y:number)=>void;
  /** Inner blank page — prompt user to pick a layout. */
  onRequestLayout?:()=>void;
  needsLayout?:boolean;
  isActive:boolean; pageW:number; pageH:number; canvasH:number;
  shapeRefs:React.MutableRefObject<Record<string,any>>; side:'left'|'right'|'solo'; isMobile?:boolean;
}) {
  const trRef = useRef<any>(null);
  const stageRef = useRef<any>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scX = pageW/DESIGN_W, scY = pageH/canvasH;
  // Extra stage margin so resize handles can drag past the page edge.
  // Keep it modest on mobile so the paper doesn't feel like it "slides away".
  const PAGE_BLEED = isMobile ? 36 : 96;
  const bleedPxX = PAGE_BLEED * scX;
  const bleedPxY = PAGE_BLEED * scY;
  const stageW = pageW + 2 * bleedPxX;
  const stageH = pageH + 2 * bleedPxY;
  const {lang: chipLang} = useLanguage();
  const textSeedRef = useRef(false);
  const [dropTargetId, setDropTargetId] = useState<string|null>(null);

  const [editId,setEditId]=useState<string|null>(null);
  const [editText,setEditText]=useState('');
  // Image dual-mode: null = move/resize frame; id = pan photo inside that frame.
  const [photoAdjustId,setPhotoAdjustId]=useState<string|null>(null);
  const [imgCanPan,setImgCanPan]=useState<Record<string,boolean>>({});
  const reportImgCanPan=useCallback((id:string, can:boolean)=>{
    setImgCanPan(prev => prev[id] === can ? prev : { ...prev, [id]: can });
  },[]);
  // Konva paints with fallback faces until webfonts are ready — remount text when loaded.
  const fontsReady = useEditorFontsReady();
  const fontEpoch = fontsReady ? 1 : 0;
  const guidesRef=useRef<GuideState>(null);
  const guideVRef=useRef<any>(null);
  const guideHRef=useRef<any>(null);
  // Imperative guides — never setState mid-drag (that re-renders Konva from stale
  // React x/y and causes the scratched/ghosted text while moving).
  const reportGuides=useCallback((g:GuideState)=>{
    const prev=guidesRef.current;
    if ((!prev && !g) || (prev && g && prev.v===g.v && prev.h===g.h)) return;
    guidesRef.current=g;
    if (guideVRef.current) guideVRef.current.visible(!!g?.v);
    if (guideHRef.current) guideHRef.current.visible(!!g?.h);
    (guideVRef.current || guideHRef.current)?.getLayer()?.batchDraw();
  },[]);
  const textareaRef=useRef<HTMLTextAreaElement>(null);
  const deleteBtnRef=useRef<HTMLDivElement>(null);
  const selBarRef=useRef<HTMLDivElement>(null);
  const zoomReadoutRef=useRef<((z:number|null)=>void)|null>(null);
  const [dockOpacity,setDockOpacity]=useState(false);
  const draggingRef=useRef(false);
  const onPageSwipeRef=useRef(onPageSwipe);
  onPageSwipeRef.current=onPageSwipe;
  // The box never shrinks below whatever height it started editing at
  // (the template's design height), but grows to fit longer text.
  const editMinHRef=useRef(0);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; id: string | null; kind: 'element' | 'layout' } | null>(null);
  const hasLayout = pageHasPhotoLayout(elements);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', close);
    };
  }, [ctxMenu]);

  // Hide delete chip without detaching the Transformer mid-gesture — detaching
  // during drag was aborting transforms and leaving a scratched preview.
  const setDragActive=useCallback((active:boolean, _opts?: { keepTransformer?: boolean })=>{
    draggingRef.current=active;
    onElementDragActive?.(active);
    for (const r of [deleteBtnRef, selBarRef]) {
      if (r.current) r.current.style.visibility=active?'hidden':'visible';
    }
    if (!active) {
      guidesRef.current=null;
      if (guideVRef.current) guideVRef.current.visible(false);
      if (guideHRef.current) guideHRef.current.visible(false);
      (guideVRef.current || guideHRef.current)?.getLayer()?.batchDraw();
    }
  },[onElementDragActive]);

  const startEdit=useCallback((el:EditorElement)=>{
    // Persist a Konva/toolbar-safe font stack so canvas + HTML editor match
    // (legacy designs used long stacks + italic on script fonts → visible jump).
    const family = normalizeEditorFont(el.fontFamily);
    const style = canvasFontStyle(el.fontFamily, el.fontStyle);
    const patch: Partial<EditorElement> = {};
    if (family !== el.fontFamily) patch.fontFamily = family;
    if (style !== (el.fontStyle || 'normal')) patch.fontStyle = style;
    const isSeed = DEFAULT_TEXT_SEEDS.has((el.text || '').trim());
    // Clear premade copy immediately so the first keystroke starts from empty
    // (mobile select-all is unreliable).
    if (isSeed) patch.text = '';
    if (Object.keys(patch).length) onChangeEl(el.id, patch);
    textSeedRef.current = isSeed;
    setEditId(el.id);
    setEditText(isSeed ? '' : (el.text || ''));
    editMinHRef.current = el.h;
    onSelectId(el.id);
  },[onSelectId,onChangeEl]);

  /** Mount textarea + focus in the same user gesture so mobile keyboards open. */
  const beginEdit=useCallback((el:EditorElement)=>{
    flushSync(() => { startEdit(el); });
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    try {
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    } catch { /* some mobile WebViews reject selection APIs */ }
  },[startEdit]);

  const commitEdit=useCallback(()=>{
    setEditId(prev=>{
      if(prev) onChangeEl(prev,{text:editText});
      return null;
    });
    textSeedRef.current = false;
  },[editText,onChangeEl]);

  /** Shared textarea change handler. Desktop grows the on-page box from its own
   *  scrollHeight; mobile grows the fixed field above the dock and estimates the
   *  design-box height from how the text wraps inside the *page* box width. */
  const onEditTextChange=(e:React.ChangeEvent<HTMLTextAreaElement>)=>{
    if (textSeedRef.current) textSeedRef.current = false;
    const next = e.target.value;
    setEditText(next);
    const ta=e.target;
    if (isMobile) {
      ta.style.height='auto';
      const minPx=Math.max(52, Math.min(132, (editEl?.h ?? 40)*scY));
      ta.style.height=`${Math.min(132, Math.max(minPx, ta.scrollHeight))}px`;
      if (editEl && editId) {
        const fs=editEl.fontSize||20;
        const lh=editEl.lineHeight??1.2;
        const charsPerLine=Math.max(4, Math.floor((editEl.w-12)/(fs*0.52)));
        let lines=0;
        for (const para of next.split('\n')) lines += Math.max(1, Math.ceil((para.length || 1)/charsPerLine));
        const newH=Math.max(editMinHRef.current, lines*fs*lh + 14);
        if (Math.abs(newH-editEl.h)>0.5) onChangeEl(editId,{h:newH});
      }
      return;
    }
    ta.style.height='auto'; ta.style.height=ta.scrollHeight+'px';
    const newH=Math.max(editMinHRef.current,ta.scrollHeight/scY);
    if (editEl && editId && Math.abs(newH-editEl.h)>0.5) onChangeEl(editId,{h:newH});
  };

  useEffect(()=>{ setDockOpacity(false); },[selectedId]);

  // Leaving an image clears photo-adjust mode.
  useEffect(()=>{
    if (photoAdjustId && photoAdjustId !== selectedId) setPhotoAdjustId(null);
  },[selectedId,photoAdjustId]);

  // Esc exits Adjust → back to Move (frame stays selected).
  useEffect(()=>{
    if (!photoAdjustId || !isActive) return;
    const onKey=(e:KeyboardEvent)=>{
      if (e.key === 'Escape') {
        e.preventDefault();
        setPhotoAdjustId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return ()=>window.removeEventListener('keydown', onKey);
  },[photoAdjustId,isActive]);

  // Page swipe on Konva's own container — attaches after the stage paints.
  useEffect(()=>{
    if(!isMobile||!onPageSwipe) return;
    let cancelled=false;
    let el:HTMLElement|null=null;
    let start:{x:number;y:number;t:number}|null=null;

    const onStart=(e:TouchEvent)=>{
      // Don't steal swipes while editing text, dragging, or panning a photo inside a frame.
      if(e.touches.length!==1||draggingRef.current||editId||photoAdjustId){ start=null; return; }
      // A selected cover background is being positioned — drags belong to it.
      const cur=pinchSelRef.current;
      if(cur.elements.find(x=>x.id===cur.selectedId)?.type==='background'){ start=null; return; }
      start={x:e.touches[0].clientX,y:e.touches[0].clientY,t:Date.now()};
    };
    const onEnd=(e:TouchEvent)=>{
      if(!start||draggingRef.current||photoAdjustId){ start=null; return; }
      const dx=e.changedTouches[0].clientX-start.x;
      const dy=e.changedTouches[0].clientY-start.y;
      const dt=Math.max(1,Date.now()-start.t);
      start=null;
      if(Math.abs(dx)<=Math.abs(dy)) return;
      const vel=Math.abs(dx)/dt;
      if(Math.abs(dx)<24 && vel<0.2) return;
      onPageSwipeRef.current?.(dx<0 ? 1 : -1);
    };
    const onCancel=()=>{ start=null; };

    const attach=()=>{
      if(cancelled) return;
      const stage=stageRef.current;
      el=(stage?.container?.() as HTMLElement|undefined)??null;
      if(!el){ requestAnimationFrame(attach); return; }
      // none — browser page pan while dragging photos was moving the whole paper.
      el.style.touchAction='none';
      el.style.background='transparent';
      el.style.userSelect='none';
      el.style.webkitUserSelect='none';
      el.addEventListener('touchstart',onStart,{passive:true});
      el.addEventListener('touchend',onEnd,{passive:true});
      el.addEventListener('touchcancel',onCancel,{passive:true});
    };
    attach();
    return ()=>{
      cancelled=true;
      if(!el) return;
      el.removeEventListener('touchstart',onStart);
      el.removeEventListener('touchend',onEnd);
      el.removeEventListener('touchcancel',onCancel);
    };
  },[isMobile,onPageSwipe,editId,photoAdjustId,pageW,pageH]);

  // Two-finger pinch: zooms a photo inside its frame, or resizes the selected
  // free photo / sticker / text. Touch only, so tablets get it too.
  // Everything the listeners need is read through this ref: the callbacks are new
  // on every render, and re-binding mid-gesture would drop the pinch.
  const pinchSelRef = useRef({ selectedId, editId, photoAdjustId, elements, canvasH, scX, scY, onChangeEl, onSelectId });
  pinchSelRef.current = { selectedId, editId, photoAdjustId, elements, canvasH, scX, scY, onChangeEl, onSelectId };
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    let el: HTMLElement | null = null;
    type PinchState = {
      id: string;
      type: string;
      startDist: number;
      lastScale: number;
      w: number; h: number; x: number; y: number;
      fontSize?: number;
    };
    let pinch: PinchState | null = null;

    const toPage = (clientX: number, clientY: number) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      const { scX: sx, scY: sy } = pinchSelRef.current;
      return { x: (clientX - (rect?.left ?? 0)) / sx, y: (clientY - (rect?.top ?? 0)) / sy };
    };

    const touchDist = (a: Touch, b: Touch) => {
      const dx = a.clientX - b.clientX;
      const dy = a.clientY - b.clientY;
      return Math.hypot(dx, dy);
    };

    const clampScale = (state: PinchState, scale: number) => {
      const minW = state.type === 'text' ? 40 : 20;
      const minH = state.type === 'text' ? 24 : 20;
      const maxEdge = Math.max(DESIGN_W, pinchSelRef.current.canvasH) * 4;
      const maxByW = maxEdge / Math.max(1, state.w);
      const maxByH = maxEdge / Math.max(1, state.h);
      const minByW = minW / Math.max(1, state.w);
      const minByH = minH / Math.max(1, state.h);
      return Math.min(maxByW, maxByH, Math.max(minByW, minByH, scale));
    };

    const paintPinch = (state: PinchState, rawScale: number, commit: boolean) => {
      const scale = clampScale(state, rawScale);
      const nw = state.w * scale;
      const nh = state.h * scale;
      const nx = state.x + state.w / 2 - nw / 2;
      const ny = state.y + state.h / 2 - nh / 2;
      const node = shapeRefs.current[state.id];
      if (node) {
        if (!commit) {
          // Live preview: scale the group (keeps photo/sticker children in sync).
          node.scaleX(scale);
          node.scaleY(scale);
          node.position({ x: nx, y: ny });
        } else {
          node.scaleX(1);
          node.scaleY(1);
          node.position({ x: nx, y: ny });
          if (typeof node.width === 'function') node.width(nw);
          if (typeof node.height === 'function') node.height(nh);
          if (typeof node.clip === 'function') node.clip({ x: 0, y: 0, width: nw, height: nh });
          node.getChildren?.().forEach((c: any) => {
            const name = typeof c.getClassName === 'function' ? c.getClassName() : '';
            if (name === 'Rect' || name === 'Text') {
              if (typeof c.width === 'function') c.width(nw);
              if (typeof c.height === 'function') c.height(nh);
            }
          });
        }
        node.getLayer()?.batchDraw();
        trRef.current?.forceUpdate?.();
        trRef.current?.getLayer()?.batchDraw();
      }
      if (commit) {
        const patch: Partial<EditorElement> = { x: nx, y: ny, w: nw, h: nh };
        if (state.type === 'text' && state.fontSize) {
          patch.fontSize = Math.max(6, Math.min(200, Math.round(state.fontSize * scale)));
        }
        pinchSelRef.current.onChangeEl(state.id, patch);
      }
    };

    // Pinch inside the frame (layout slots, Adjust mode, cover background):
    // zooms the photo around the fingers instead of resizing its frame.
    type CropPinch = {
      el: EditorElement; target: PhotoCropTarget; startDist: number;
      anchor: { x: number; y: number }; start: PhotoCrop; last: PhotoCrop;
    };
    let crop: CropPinch | null = null;
    // After a pinch, ignore the finger still down until every finger lifts.
    let tail = false;

    const midInFrame = (e: TouchEvent, frame: EditorElement) => {
      const p = toPage(
        (e.touches[0].clientX + e.touches[1].clientX) / 2,
        (e.touches[0].clientY + e.touches[1].clientY) / 2,
      );
      if (frame.type === 'background') return p;
      return rotateVec(p.x - frame.x, p.y - frame.y, -(frame.rotation || 0));
    };

    const onStart = (e: TouchEvent) => {
      if (crop || pinch) { e.stopPropagation(); return; }
      if (e.touches.length !== 2) return;
      const cur = pinchSelRef.current;
      if (cur.editId) return;
      let sel = cur.elements.find(x => x.id === cur.selectedId);
      if (!sel) {
        // Both fingers landed at once — nothing got selected by a first tap.
        const p = toPage(
          (e.touches[0].clientX + e.touches[1].clientX) / 2,
          (e.touches[0].clientY + e.touches[1].clientY) / 2,
        );
        const slot = findLayoutSlotAt(cur.elements, p.x, p.y);
        if (!slot || slot.type !== 'image' || !slot.src) return;
        sel = slot;
        cur.onSelectId(slot.id);
      }
      const zoomsPhoto = canZoomPhoto(sel)
        && (sel.type === 'background' || isLayoutSlotFrame(sel) || cur.photoAdjustId === sel.id);
      if (!zoomsPhoto && ((sel.type !== 'image' && sel.type !== 'text') || isLayoutSlotFrame(sel))) return;

      const target = zoomsPhoto ? photoCropTarget(stageRef.current, shapeRefs.current, sel, cur.canvasH) : null;
      if (zoomsPhoto && !target) return;

      // Konva must not see the second finger: it would select a neighbour or
      // keep dragging with the first one.
      e.preventDefault();
      e.stopPropagation();
      tail = true;
      if (trRef.current?.isTransforming?.()) trRef.current.stopTransform();
      const node = sel.type === 'background' ? target?.node : shapeRefs.current[sel.id];
      node?.stopDrag?.();
      node?.getChildren?.().forEach((c: any) => c.stopDrag?.());

      const startDist = Math.max(1, touchDist(e.touches[0], e.touches[1]));
      if (target) {
        const start = readPhotoCrop(target, sel);
        crop = { el: sel, target, startDist, anchor: midInFrame(e, sel), start, last: start };
      } else {
        // stopDrag may have just moved the frame — start from where it is now.
        pinch = {
          id: sel.id,
          type: sel.type,
          startDist,
          lastScale: 1,
          w: sel.w, h: sel.h, x: node?.x?.() ?? sel.x, y: node?.y?.() ?? sel.y,
          fontSize: sel.type === 'text' ? (sel.fontSize || 20) : undefined,
        };
      }
      setDragActive(true, { keepTransformer: true });
      onGestureStart?.();
    };

    const onMove = (e: TouchEvent) => {
      if (!crop && !pinch && !tail) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.touches.length !== 2) return;
      const dist = touchDist(e.touches[0], e.touches[1]);
      if (crop) {
        crop.last = zoomPhotoCrop({
          ...crop.target,
          focusX: crop.start.cropFocusX, focusY: crop.start.cropFocusY, zoom: crop.start.cropZoom,
          nextZoom: crop.start.cropZoom * dist / crop.startDist,
          anchor: crop.anchor, to: midInFrame(e, crop.el),
        });
        paintPhotoCrop(crop.target, crop.last);
        zoomReadoutRef.current?.(crop.last.cropZoom);
      } else if (pinch) {
        pinch.lastScale = dist / pinch.startDist;
        paintPinch(pinch, pinch.lastScale, false);
      }
    };

    const onEnd = (e: TouchEvent) => {
      if (!crop && !pinch && !tail) return;
      e.stopPropagation();
      if (e.touches.length < 2) {
        if (crop) {
          pinchSelRef.current.onChangeEl(crop.el.id, crop.last);
          zoomReadoutRef.current?.(null);
          crop = null;
          setDragActive(false);
        } else if (pinch) {
          paintPinch(pinch, pinch.lastScale, true);
          pinch = null;
          setDragActive(false);
        }
      }
      if (e.touches.length === 0) tail = false;
    };

    // Capture phase: runs before Konva's own handlers on the inner canvas.
    const attach = () => {
      if (cancelled) return;
      const stage = stageRef.current;
      el = (stage?.container?.() as HTMLElement | undefined) ?? null;
      if (!el) { requestAnimationFrame(attach); return; }
      el.addEventListener('touchstart', onStart, { passive: false, capture: true });
      el.addEventListener('touchmove', onMove, { passive: false, capture: true });
      el.addEventListener('touchend', onEnd, { passive: true, capture: true });
      el.addEventListener('touchcancel', onEnd, { passive: true, capture: true });
    };
    attach();
    return () => {
      cancelled = true;
      if (!el) return;
      el.removeEventListener('touchstart', onStart, true);
      el.removeEventListener('touchmove', onMove, true);
      el.removeEventListener('touchend', onEnd, true);
      el.removeEventListener('touchcancel', onEnd, true);
    };
  }, [isActive, setDragActive, onGestureStart, shapeRefs, pageW, pageH]);

  useEffect(()=>{
    if (!fontsReady || !stageRef.current) return;
    stageRef.current.getLayers?.().forEach((layer: any) => layer.batchDraw?.());
  }, [fontsReady]);

  const selectedMeta = selectedId ? elements.find(e => e.id === selectedId) : null;
  const selectedType = selectedMeta?.type ?? null;
  const positioningBg = !!isMobile && selectedType === 'background' && !!selectedMeta?.src;
  const selectedIsSticker = !!selectedMeta?.sticker;
  const selectedSlotLocked = !!selectedMeta && isLayoutSlotFrame(selectedMeta);
  useEffect(()=>{
    if (!trRef.current) return;
    // Backgrounds use their own dock panel — never attach the Transformer.
    // While Adjust-photo is active, detach too: Transformer would still move the
    // frame even though Group.draggable is false (classic builder crop mode).
    const adjusting = !!(photoAdjustId && photoAdjustId === selectedId);
    const node = (isActive && selectedId && selectedId !== editId && selectedType && selectedType !== 'background' && !adjusting && !selectedSlotLocked)
      ? shapeRefs.current[selectedId]
      : null;
    trRef.current.nodes(node ? [node] : []);
    trRef.current.getLayer()?.batchDraw();
    // Do not depend on the full `elements` array — re-attaching on every
    // resize commit is what made stickers flicker while scaling.
  },[isActive,selectedId,selectedType,editId,shapeRefs,photoAdjustId,imgCanPan,selectedSlotLocked]);

  const editEl=editId?elements.find(e=>e.id===editId):null;

  const toolbarEl=editEl?elements.find(e=>e.id===editId):null;
  const toolbarStyle=canvasFontStyle(toolbarEl?.fontFamily, toolbarEl?.fontStyle);
  const isBold=toolbarStyle.includes('bold');
  const isItalic=toolbarStyle.includes('italic');
  const scriptFont = isEditorSingleCutFont(toolbarEl?.fontFamily);
  // Fixed portal dock — compact on mobile so it stays above the keyboard, not on the glyphs.
  const TEXT_DOCK_H = isMobile ? 150 : 200;
  const textDockRef = useRef<HTMLDivElement>(null);
  const [textDock, setTextDock] = useState({ left: 8, top: 8, width: 320 });
  // Mobile editing field: fixed directly ABOVE the dock (portaled), so the
  // text being written is never covered by its own settings or the keyboard.
  const [mobileTaDock, setMobileTaDock] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!editId || !editEl) return;
    const place = () => {
      const ta = textareaRef.current;
      const vv = window.visualViewport;
      const viewTop = vv?.offsetTop ?? 0;
      const viewLeft = vv?.offsetLeft ?? 0;
      const viewW = vv?.width ?? window.innerWidth;
      const viewH = vv?.height ?? window.innerHeight;
      const viewBottom = viewTop + viewH;
      const GAP = 10;
      const measured = textDockRef.current?.getBoundingClientRect().height;
      const dockCap = isMobile ? 176 : TEXT_DOCK_H + 24;
      const dockH = Math.max(isMobile ? 110 : 160, Math.min(measured || TEXT_DOCK_H, dockCap));
      // Mobile: pin just above the soft keyboard; the editing field sits
      // directly above the dock so settings never cover the text being written.
      if (isMobile) {
        const width = Math.max(240, viewW - 12);
        const top = Math.max(viewTop + 6, viewBottom - dockH - 6);
        setTextDock({ left: viewLeft + 6, top, width });
        const taH = Math.round(textareaRef.current?.getBoundingClientRect().height || 0) || 64;
        const taTop = Math.max(viewTop + 6, top - taH - 8);
        setMobileTaDock(prev => {
          const next = { left: viewLeft + 14, top: taTop, width: Math.max(220, width - 16) };
          return prev && prev.left === next.left && prev.top === next.top && prev.width === next.width ? prev : next;
        });
        return;
      }
      const width = Math.min(340, Math.max(280, viewW - 24));
      if (!ta) {
        setTextDock({
          left: viewLeft + 8,
          top: Math.max(viewTop + 8, viewBottom - dockH - 8),
          width,
        });
        return;
      }
      const r = ta.getBoundingClientRect();
      // Prefer right of text, then left, then below, then above — never overlap glyphs.
      let left = r.right + GAP;
      let top = r.top;
      if (left + width <= viewLeft + viewW - 8) {
        top = Math.max(viewTop + 8, Math.min(r.top, viewBottom - dockH - 8));
      } else if (r.left - GAP - width >= viewLeft + 8) {
        left = r.left - GAP - width;
        top = Math.max(viewTop + 8, Math.min(r.top, viewBottom - dockH - 8));
      } else {
        left = Math.max(viewLeft + 8, Math.min(r.left, viewLeft + viewW - width - 8));
        const below = r.bottom + GAP;
        const above = r.top - GAP - dockH;
        if (below + dockH <= viewBottom - 8) top = below;
        else if (above >= viewTop + 8) top = above;
        else top = Math.max(viewTop + 8, viewBottom - dockH - 8);
      }
      setTextDock({ left, top, width });
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' && textareaRef.current
      ? new ResizeObserver(place)
      : null;
    if (textareaRef.current && ro) ro.observe(textareaRef.current);
    const dockRo = typeof ResizeObserver !== 'undefined' && textDockRef.current
      ? new ResizeObserver(place)
      : null;
    if (textDockRef.current && dockRo) dockRo.observe(textDockRef.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      ro?.disconnect();
      dockRo?.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [editId, editEl, editText, isMobile, TEXT_DOCK_H, pageW, pageH, scX, scY]);
  const coverInteractive = page.role === 'front_cover' || page.role === 'back_cover';

  const clientToDesign = useCallback((clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left) / scX,
      y: (clientY - rect.top) / scY,
    };
  }, [scX, scY]);

  const updateDropHighlight = useCallback((clientX: number, clientY: number) => {
    if (!onDropPhoto) return;
    const { x, y } = clientToDesign(clientX, clientY);
    const hit = findPhotoDropTarget(elements, x, y);
    setDropTargetId(hit?.id ?? null);
  }, [clientToDesign, elements, onDropPhoto]);

  // Inline editor field. Desktop: overlays the glyphs on the page (unchanged).
  // Mobile: portaled fixed field directly above the format dock with a ≥16px
  // font (no iOS focus-zoom, never hidden under dock/keyboard).
  const textareaNode = (editEl && editId) ? (
    <textarea ref={textareaRef} value={editText}
      placeholder={chipLang==='sq'?'Shto tekstin tënd...':'Your text here...'}
      onChange={onEditTextChange}
      onKeyDown={e=>{
        if(e.key==='Escape'){e.preventDefault();setEditId(null);textSeedRef.current=false;}
        if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();commitEdit();}
      }}
      onBlur={e=>{
        // Commit only when focus leaves both the field and the portaled dock.
        const next = e.relatedTarget as Node | null;
        const dock = document.getElementById('editor-text-dock');
        if (dock && next && dock.contains(next)) return;
        setTimeout(() => {
          const active = document.activeElement;
          if (active && (active === textareaRef.current || dock?.contains(active))) return;
          commitEdit();
        }, 10);
      }}
      enterKeyHint="done"
      autoCapitalize="sentences"
      autoCorrect="on"
      style={{
        position: isMobile ? 'fixed' : 'absolute',
        pointerEvents:'all',
        ...(isMobile ? {
          left: mobileTaDock?.left ?? 8,
          top: mobileTaDock?.top ?? '52dvh',
          width: mobileTaDock?.width ?? 'calc(100vw - 16px)',
          // Below the dock (z80) so its upward-opening font panel paints over
          // the field instead of under it; they never overlap by construction.
          zIndex: 79,
        } : {
          left: editEl.x*scX, top: editEl.y*scY,
          width: editEl.w*scX,
        }),
        minHeight: isMobile ? Math.max(52, Math.min(132, editEl.h*scY)) : Math.max(editEl.h*scY,32),
        fontSize: isMobile ? Math.max(16, (editEl.fontSize||20)*scX) : (editEl.fontSize||20)*scX,
        fontFamily:normalizeEditorFont(editEl.fontFamily),
        fontStyle:canvasFontStyle(editEl.fontFamily, editEl.fontStyle).includes('italic')?'italic':'normal',
        fontWeight:canvasFontStyle(editEl.fontFamily, editEl.fontStyle).includes('bold')?'bold':'normal',
        color:editEl.fill||'#1a1a1a',
        textAlign:(editEl.align||'center') as any,
        lineHeight:editEl.lineHeight??1.2,
        letterSpacing:`${editEl.letterSpacing??0}px`,
        background: isMobile ? (isLightColor(editEl.fill) ? '#2b2b2b' : '#ffffff') : 'rgba(255,255,255,0.06)',
        border:'2px solid rgba(59,130,246,0.88)',
        borderRadius: isMobile ? 12 : 4,
        padding:Math.round(6*scX),
        opacity: isMobile ? 1 : (editEl.opacity ?? 1),
        resize:'none', outline:'none',
        boxSizing:'border-box',
        overflowX:'hidden', overflowY: isMobile ? 'auto' : 'hidden',
        maxHeight: isMobile ? 'min(132px, 26dvh)' : undefined,
        boxShadow: isMobile ? '0 10px 30px rgba(0,0,0,0.18)' : undefined,
        WebkitUserSelect:'text', userSelect:'text',
        WebkitOverflowScrolling:'touch',
        caretColor: editEl.fill || '#1a1a1a',
      }}
    />
  ) : null;

  // Clip stage bleed so (1) mobile scroll parents don't pan the "paper" sideways
  // and (2) desktop left-page canvas can't paint a dark band over the spine/right page.
  return (
    <div
      ref={wrapRef}
      style={{position:'relative',width:pageW,height:pageH,flexShrink:0,overflow:'hidden',touchAction:'none',isolation:'isolate'}}
      onContextMenu={(onDelete || onClearLayout) ? (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { x, y } = clientToDesign(e.clientX, e.clientY);
        if (editId) commitEdit();
        setPhotoAdjustId(null);
        const free = onDelete ? findRemovableAt(elements, x, y) : null;
        if (free) {
          onSelectId(free.id);
          setCtxMenu({ x: e.clientX, y: e.clientY, id: free.id, kind: 'element' });
          return;
        }
        const slot = onClearLayout ? findLayoutSlotAt(elements, x, y) : null;
        if (slot || (onClearLayout && hasLayout)) {
          if (slot) onSelectId(slot.id);
          setCtxMenu({ x: e.clientX, y: e.clientY, id: slot?.id ?? null, kind: 'layout' });
          return;
        }
        setCtxMenu(null);
      } : undefined}
      onDragOver={(onDropPhoto || onDropFiles || onDropSticker) ? (e) => {
        if (dataTransferHasElement(e.dataTransfer)) {
          if (!onDropSticker) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          return;
        }
        if (onDropFiles && dataTransferHasImageFiles(e.dataTransfer)) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          updateDropHighlight(e.clientX, e.clientY);
          return;
        }
        if (!onDropPhoto || !dataTransferHasPhoto(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        updateDropHighlight(e.clientX, e.clientY);
      } : undefined}
      onDragLeave={(onDropPhoto || onDropFiles) ? (e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node)) setDropTargetId(null);
      } : undefined}
      onDrop={(onDropPhoto || onDropFiles || onDropSticker) ? (e) => {
        if (dataTransferHasElement(e.dataTransfer)) {
          e.preventDefault();
          e.stopPropagation();
          setDropTargetId(null);
          const url = readElementDragUrl(e.dataTransfer).trim();
          if (!url || !onDropSticker) return;
          const { x, y } = clientToDesign(e.clientX, e.clientY);
          onDropSticker(url, x, y);
          return;
        }
        if (onDropFiles && dataTransferHasImageFiles(e.dataTransfer)) {
          e.preventDefault();
          e.stopPropagation();
          const files = imageFilesFromDataTransfer(e.dataTransfer);
          setDropTargetId(null);
          if (!files.length) return;
          const { x, y } = clientToDesign(e.clientX, e.clientY);
          const hit = findPhotoDropTarget(elements, x, y);
          onDropFiles(files, hit?.id ?? null, { x, y });
          return;
        }
        if (!onDropPhoto || !dataTransferHasPhoto(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        const url = readPhotoDragUrl(e.dataTransfer).trim();
        setDropTargetId(null);
        if (!url) return;
        const { x, y } = clientToDesign(e.clientX, e.clientY);
        const hit = findPhotoDropTarget(elements, x, y);
        onDropPhoto(url, hit?.id ?? null, { x, y });
      } : undefined}
    >
      <Stage
        ref={stageRef}
        width={stageW}
        height={stageH}
        scaleX={scX}
        scaleY={scY}
        style={{ position: 'absolute', left: -bleedPxX, top: -bleedPxY, background: 'transparent' }}
        pixelRatio={Math.min(window.devicePixelRatio ?? 1, 2)}
        onMouseDown={(e:any)=>{if(e.target===e.target.getStage()){if(editId)commitEdit();onSelectId(null);}}}
        onTouchStart={(e:any)=>{if(e.target===e.target.getStage()){if(editId)commitEdit();onSelectId(null);}}}>
        <Layer x={PAGE_BLEED} y={PAGE_BLEED}>
          {/* Paper only inside the page — bleed stays transparent (avoids a dark spine strip). */}
          <Rect x={0} y={0} width={DESIGN_W} height={canvasH} fill={PAPER_COLOR} listening={false}/>
          {elements.map(el => {
            // One stable wrapper per element: while a cover background is being
            // positioned on mobile, touches pass through whatever sits on top.
            const node = (() => {
            if (el.type === 'background') {
              return (
                <KBgEl key={el.id} el={el} canvasH={canvasH}
                  interactive={coverInteractive}
                  isSelected={selectedId === el.id}
                  onChange={coverInteractive ? (c => onChangeEl(el.id, c)) : undefined}
                  onGestureStart={onGestureStart}
                />
              );
            }
            if (el.type === 'shape') {
              return (
                <KShapeEl key={el.id} el={el} isSelected={selectedId===el.id}
                  onSelect={()=>{if(editId)commitEdit();onSelectId(el.id);}}
                  onChange={c=>onChangeEl(el.id,c)} onGestureStart={onGestureStart} onDragActive={setDragActive}
                  onGuides={reportGuides}
                  shapeRefs={shapeRefs} canvasH={canvasH}/>
              );
            }
            if (el.type === 'placeholder') {
              return (
                <KPlaceholderEl key={el.id} el={el} isSelected={selectedId===el.id}
                  isDropTarget={dropTargetId===el.id}
                  onSelect={()=>{if(editId)commitEdit();onSelectId(el.id);}} onOpenPhotos={onOpenPhotos} shapeRefs={shapeRefs}/>
              );
            }
            if (el.type === 'image') {
              return (
                <KImgEl key={el.id} el={el} isSelected={selectedId===el.id}
                  isDropTarget={dropTargetId===el.id}
                  onSelect={()=>{if(editId)commitEdit();onSelectId(el.id);}}
                  onChange={c=>onChangeEl(el.id,c)} onGestureStart={onGestureStart} onDragActive={setDragActive}
                  onGuides={reportGuides}
                  shapeRefs={shapeRefs} canvasH={canvasH}
                  photoAdjust={photoAdjustId===el.id}
                  onTogglePhotoAdjust={()=>{
                    // Layout slots always pan the photo — no mode to toggle.
                    if (coverImageLetterbox(el) || el.sticker || isLayoutSlotFrame(el)) return;
                    setPhotoAdjustId(cur => cur===el.id ? null : el.id);
                    onSelectId(el.id);
                  }}
                  onExitPhotoAdjust={()=>setPhotoAdjustId(cur => cur===el.id ? null : cur)}
                  onCanPanChange={(can)=>reportImgCanPan(el.id, can)}
                />
              );
            }
            if (el.type === 'text') {
              return (
                <KTxtEl key={el.id} el={el} isEditing={editId===el.id}
                  isSelected={selectedId===el.id}
                  onSelect={()=>{if(editId&&editId!==el.id)commitEdit();onSelectId(el.id);}}
                  onChange={c=>onChangeEl(el.id,c)} onGestureStart={onGestureStart} onDragActive={setDragActive}
                  onGuides={reportGuides}
                  onStartEdit={()=>beginEdit(el)} shapeRefs={shapeRefs} canvasH={canvasH}
                  fontEpoch={fontEpoch}
                />
              );
            }
            return null;
            })();
            return node && (
              <Group key={el.id} listening={el.type === 'background' || !positioningBg}>{node}</Group>
            );
          })}
          {page.pageNumber!==undefined && (
            <KonvaText x={0} y={canvasH-26} width={DESIGN_W} text={String(page.pageNumber)}
              align="center" fontSize={9} fill="#C0B8B0" fontFamily="Georgia, serif" listening={false}/>
          )}
          {/* Center alignment guides while dragging (visibility toggled imperatively) */}
          <Line ref={guideVRef} points={[DESIGN_W/2, 0, DESIGN_W/2, canvasH]} stroke="#C09A55" strokeWidth={1}
            dash={[6,5]} listening={false} opacity={0.9} visible={false}/>
          <Line ref={guideHRef} points={[0, canvasH/2, DESIGN_W, canvasH/2]} stroke="#C09A55" strokeWidth={1}
            dash={[6,5]} listening={false} opacity={0.9} visible={false}/>
          <Transformer ref={trRef} rotateEnabled resizeEnabled flipEnabled={false}
            rotationSnaps={[0,45,90,135,180,225,270,315]}
            keepRatio={selectedIsSticker}
            enabledAnchors={
              selectedType === 'text'
                // Corners = scale typeface; side handles = reflow box width/height.
                ? ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right']
                : selectedIsSticker
                  ? ['top-left','top-right','bottom-left','bottom-right']
                : ['top-left','top-center','top-right','middle-left','middle-right','bottom-left','bottom-center','bottom-right']
            }
            boundBoxFunc={(old:any,nw:any)=>{
              const sel = selectedId ? elements.find(e => e.id === selectedId) : null;
              const isText = sel?.type === 'text';
              const minW = isText ? 40 : 10;
              const minH = isText ? 24 : 10;
              const localOld = pageBoxFromStageBox(old, scX, PAGE_BLEED, PAGE_BLEED, scY);
              const localNew = pageBoxFromStageBox(nw, scX, PAGE_BLEED, PAGE_BLEED, scY);
              // Images / text: only enforce min/max mid-gesture. Live clamp of x/y
              // while scaling fought the Transformer (especially on touch).
              if (sel?.type === 'image' || isText) {
                const maxEdge = Math.max(DESIGN_W, canvasH) * 4;
                if (localNew.width < minW || localNew.height < minH) return old;
                if (localNew.width > maxEdge || localNew.height > maxEdge) return old;
                return nw;
              }
              return stageBoxFromPageBox(
                boundBoxToPage(localOld, localNew, canvasH, minW, minH),
                scX, PAGE_BLEED, PAGE_BLEED, scY,
              );
            }}
            padding={isMobile ? 6 : 4}
            borderStroke="#2563EB" borderStrokeWidth={2.5} borderDash={undefined}
            anchorFill="#FFFFFF" anchorStroke="#2563EB" anchorStrokeWidth={2.5}
            anchorSize={isMobile ? 22 : 14} anchorCornerRadius={isMobile ? 11 : 7}
            rotateAnchorOffset={isMobile ? 36 : 28} rotationSnapTolerance={6}
            ignoreStroke
            anchorStyleFunc={(anchor:any)=>{
              // Soft drop-shadow so handles read clearly on any page background.
              anchor.shadowColor('rgba(15,23,42,0.35)'); anchor.shadowBlur(4);
              anchor.shadowOffsetY(1); anchor.shadowOpacity(1);
              if (anchor.hasName('rotater')) {
                const s = isMobile ? 24 : 18;
                anchor.fill('#2563EB'); anchor.stroke('#FFFFFF'); anchor.strokeWidth(2);
                anchor.width(s); anchor.height(s); anchor.cornerRadius(s / 2); anchor.offsetX(s / 2); anchor.offsetY(s / 2);
              }
            }}/>
        </Layer>
      </Stage>

      {/* ── Inline text editor — desktop overlays the page; mobile is a fixed
          field above the format dock (see textareaNode). Format dock portaled. ── */}
      {editEl && editId && (isMobile
        ? createPortal(textareaNode, document.body)
        : (
          <div
            style={{position:'absolute',inset:0,zIndex:28,pointerEvents:'none'}}
          >
            {textareaNode}
          </div>
        ))}

      {editEl && editId && createPortal(
          <div
            ref={textDockRef}
            id="editor-text-dock"
            style={{
              position: 'fixed',
              left: textDock.left,
              top: textDock.top,
              width: textDock.width,
              maxHeight: isMobile ? 'min(176px, 38dvh)' : 'min(240px, 46dvh)',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              boxSizing: 'border-box',
              background: '#ffffff',
              borderRadius: isMobile ? 12 : 14,
              border: '1px solid rgba(0,0,0,0.08)',
              boxShadow: isMobile
                ? '0 8px 28px rgba(0,0,0,0.16)'
                : '0 16px 48px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.08)',
              padding: isMobile
                ? '5px 8px calc(6px + env(safe-area-inset-bottom, 0px))'
                : '8px 10px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: isMobile ? 4 : 7,
              zIndex: 80,
              pointerEvents: 'all',
            }}
            onMouseDown={e => {
              const t = e.target as HTMLElement;
              if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
              // Keep the page textarea focused when tapping style chips.
              e.preventDefault();
            }}
            onPointerDown={e => e.stopPropagation()}
          >
            {(() => {
              const btn = isMobile ? TEXT_TOOL_BTN_SM : TEXT_TOOL_BTN;
              const sizePresets = isMobile ? TEXT_SIZE_PRESETS_MOBILE : TEXT_SIZE_PRESETS;
              const swatch = isMobile ? 18 : 22;
              return (
                <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{
                fontSize: isMobile ? 10 : 11,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: '#888',
              }}>
                {chipLang === 'sq' ? 'Teksti' : 'Text'}
              </span>
              <button
                type="button"
                onMouseDown={e => { e.preventDefault(); commitEdit(); }}
                style={{
                  ...btn,
                  height: isMobile ? 26 : 30,
                  background: '#1a1a1a',
                  color: '#fff',
                  fontSize: isMobile ? 11 : 12,
                  fontWeight: 700,
                  padding: isMobile ? '0 10px' : '0 14px',
                }}
              >
                {chipLang === 'sq' ? 'Gati' : 'Done'}
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, minWidth: 0 }}>
              <FontPicker
                compact={!!isMobile}
                value={toolbarEl?.fontFamily}
                onChange={fontFamily => {
                  onChangeEl(editId, { fontFamily });
                  setTimeout(() => textareaRef.current?.focus(), 20);
                }}
              />
              <button
                type="button"
                onMouseDown={e => {
                  e.preventDefault();
                  const nextItalic = scriptFont ? false : isItalic;
                  const fs = [(!isBold ? 'bold' : ''), (nextItalic ? 'italic' : '')].filter(Boolean).join(' ') || 'normal';
                  onChangeEl(editId, { fontStyle: fs });
                }}
                style={{
                  ...btn,
                  fontWeight: 800,
                  background: isBold ? '#1a1a1a' : '#f2f2f2',
                  color: isBold ? '#fff' : '#444',
                }}
              >B</button>
              <button
                type="button"
                disabled={scriptFont}
                onMouseDown={e => {
                  e.preventDefault();
                  if (scriptFont) return;
                  const fs = [(isBold ? 'bold' : ''), (!isItalic ? 'italic' : '')].filter(Boolean).join(' ') || 'normal';
                  onChangeEl(editId, { fontStyle: fs });
                }}
                style={{
                  ...btn,
                  fontStyle: 'italic',
                  fontFamily: 'Georgia, serif',
                  background: isItalic ? '#1a1a1a' : '#f2f2f2',
                  color: isItalic ? '#fff' : '#444',
                  opacity: scriptFont ? 0.35 : 1,
                  cursor: scriptFont ? 'default' : 'pointer',
                }}
              >I</button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, minWidth: 0 }}>
              <button
                type="button"
                onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { fontSize: Math.max(6, (toolbarEl?.fontSize || 30) - 2) }); }}
                style={{ ...btn, background: '#f2f2f2', color: '#444', fontSize: isMobile ? 15 : 18 }}
              >−</button>
              <input
                type="number"
                min={6}
                max={200}
                step={1}
                value={toolbarEl?.fontSize || 30}
                onChange={e => {
                  const v = parseInt(e.target.value, 10);
                  if (!isNaN(v) && v >= 6 && v <= 200) onChangeEl(editId, { fontSize: v });
                }}
                onBlur={() => setTimeout(() => textareaRef.current?.focus(), 15)}
                style={{
                  width: isMobile ? 44 : 52,
                  height: isMobile ? 32 : 36,
                  textAlign: 'center',
                  // ≥16px on mobile: iOS Safari zooms the page on focus below that.
                  fontSize: isMobile ? 16 : 14,
                  fontWeight: 700,
                  border: '1px solid #e6e6e6',
                  borderRadius: isMobile ? 8 : 10,
                  outline: 'none',
                  background: '#fafafa',
                  flexShrink: 0,
                }}
              />
              <button
                type="button"
                onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { fontSize: Math.min(200, (toolbarEl?.fontSize || 30) + 2) }); }}
                style={{ ...btn, background: '#f2f2f2', color: '#444', fontSize: isMobile ? 15 : 18 }}
              >+</button>
              <div style={{ flex: 1, display: 'flex', gap: 3, overflowX: 'auto', minWidth: 0, paddingBottom: 1 }}>
                {sizePresets.map(sz => {
                  const on = (toolbarEl?.fontSize || 30) === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { fontSize: sz }); }}
                      style={{
                        ...btn,
                        minWidth: isMobile ? 30 : 40,
                        height: isMobile ? 26 : 32,
                        fontSize: isMobile ? 10 : 11,
                        background: on ? '#1a1a1a' : '#f6f6f6',
                        color: on ? '#fff' : '#555',
                      }}
                    >{sz}</button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 6, minWidth: 0 }}>
              {(['left', 'center', 'right'] as const).map(al => {
                const on = (toolbarEl?.align || 'center') === al;
                return (
                  <button
                    key={al}
                    type="button"
                    onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { align: al }); }}
                    title={al}
                    style={{
                      ...btn,
                      background: on ? '#1a1a1a' : '#f2f2f2',
                      color: on ? '#fff' : '#555',
                    }}
                  >
                    <svg width={isMobile ? 12 : 14} height={isMobile ? 10 : 12} viewBox="0 0 13 11" fill="currentColor">
                      {al === 'left' && <><rect x="0" y="0" width="13" height="2" rx="1"/><rect x="0" y="4.5" width="9" height="2" rx="1"/><rect x="0" y="9" width="11" height="2" rx="1"/></>}
                      {al === 'center' && <><rect x="0" y="0" width="13" height="2" rx="1"/><rect x="2" y="4.5" width="9" height="2" rx="1"/><rect x="1" y="9" width="11" height="2" rx="1"/></>}
                      {al === 'right' && <><rect x="0" y="0" width="13" height="2" rx="1"/><rect x="4" y="4.5" width="9" height="2" rx="1"/><rect x="2" y="9" width="11" height="2" rx="1"/></>}
                    </svg>
                  </button>
                );
              })}
              <span style={{ width: 1, height: isMobile ? 18 : 22, background: '#ececec', flexShrink: 0 }} />
              {(['top', 'middle', 'bottom'] as const).map(va => {
                const on = (toolbarEl?.verticalAlign || 'top') === va;
                const label = va === 'top' ? 'T' : va === 'middle' ? 'M' : 'B';
                return (
                  <button
                    key={va}
                    type="button"
                    onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { verticalAlign: va }); }}
                    title={chipLang === 'sq'
                      ? (va === 'top' ? 'Sipër' : va === 'middle' ? 'Mes' : 'Poshtë')
                      : (va === 'top' ? 'Top' : va === 'middle' ? 'Middle' : 'Bottom')}
                    style={{
                      ...btn,
                      minWidth: isMobile ? 26 : 34,
                      fontSize: isMobile ? 10 : 11,
                      background: on ? '#1a1a1a' : '#f2f2f2',
                      color: on ? '#fff' : '#555',
                    }}
                  >{label}</button>
                );
              })}
              <div style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                gap: isMobile ? 5 : 7,
                overflowX: 'auto',
                minWidth: 0,
                paddingLeft: 2,
              }}>
                {TEXT_COLORS.map(c => {
                  const on = (toolbarEl?.fill || '#1a1a1a').toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { fill: c }); }}
                      title={c}
                      style={{
                        width: swatch,
                        height: swatch,
                        borderRadius: '50%',
                        cursor: 'pointer',
                        flexShrink: 0,
                        background: c,
                        boxSizing: 'border-box',
                        border: on ? '2px solid #2563EB' : c === '#FFFFFF' ? '1.5px solid #ddd' : '1.5px solid transparent',
                        boxShadow: on ? '0 0 0 1px rgba(37,99,235,0.25)' : undefined,
                      }}
                    />
                  );
                })}
                <div style={{ position: 'relative', width: swatch, height: swatch, flexShrink: 0 }}>
                  <div style={{
                    position: 'absolute', inset: 0, borderRadius: '50%',
                    background: 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)',
                    border: '1.5px solid #ddd', pointerEvents: 'none',
                  }} />
                  <input
                    type="color"
                    key={`col-${editId}-${toolbarEl?.fill}`}
                    defaultValue={toolbarEl?.fill || '#1a1a1a'}
                    onChange={e => onChangeEl(editId, { fill: e.target.value })}
                    onBlur={() => setTimeout(() => textareaRef.current?.focus(), 15)}
                    style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer', padding: 0, border: 'none' }}
                  />
                </div>
              </div>
            </div>

            {!isMobile && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: 8, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 10, color: '#999', flexShrink: 0 }} title={chipLang === 'sq' ? 'Hapësira e rreshtave' : 'Line height'}>↕</span>
                <button type="button" onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { lineHeight: Math.max(0.8, parseFloat(((toolbarEl?.lineHeight ?? 1.2) - 0.1).toFixed(1))) }); }}
                  style={{ ...TEXT_TOOL_BTN, height: 30, minWidth: 30, background: '#f6f6f6', color: '#555' }}>−</button>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#444', minWidth: 24, textAlign: 'center' }}>{(toolbarEl?.lineHeight ?? 1.2).toFixed(1)}</span>
                <button type="button" onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { lineHeight: Math.min(3.0, parseFloat(((toolbarEl?.lineHeight ?? 1.2) + 0.1).toFixed(1))) }); }}
                  style={{ ...TEXT_TOOL_BTN, height: 30, minWidth: 30, background: '#f6f6f6', color: '#555' }}>+</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                <span style={{ fontSize: 10, color: '#999', flexShrink: 0, fontFamily: 'Georgia, serif' }} title={chipLang === 'sq' ? 'Hapësira e shkronjave' : 'Letter spacing'}>AV</span>
                <button type="button" onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { letterSpacing: Math.max(-8, (toolbarEl?.letterSpacing ?? 0) - 1) }); }}
                  style={{ ...TEXT_TOOL_BTN, height: 30, minWidth: 30, background: '#f6f6f6', color: '#555' }}>−</button>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#444', minWidth: 18, textAlign: 'center' }}>{toolbarEl?.letterSpacing ?? 0}</span>
                <button type="button" onMouseDown={e => { e.preventDefault(); onChangeEl(editId, { letterSpacing: Math.min(24, (toolbarEl?.letterSpacing ?? 0) + 1) }); }}
                  style={{ ...TEXT_TOOL_BTN, height: 30, minWidth: 30, background: '#f6f6f6', color: '#555' }}>+</button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <span style={{ fontSize: 10, color: '#999', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {Math.round((toolbarEl?.opacity ?? 1) * 100)}%
                </span>
                <input
                  type="range" min={0} max={100} step={5}
                  value={Math.round((toolbarEl?.opacity ?? 1) * 100)}
                  onChange={e => onChangeEl(editId, { opacity: Math.max(0, Math.min(1, parseInt(e.target.value, 10) / 100)) })}
                  onBlur={() => setTimeout(() => textareaRef.current?.focus(), 15)}
                  style={{ flex: 1, minWidth: 0, accentColor: '#1a1a1a' }}
                />
              </div>
            </div>
            )}
                </>
              );
            })()}
          </div>,
          document.body,
      )}

      {/* Soft CTA for photos only — must NOT block text / icon stickers on blank inners */}
      {isActive && needsLayout && onRequestLayout && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRequestLayout(); }}
          className="absolute left-1/2 z-20 -translate-x-1/2 px-4 py-2 rounded-full text-[11px] md:text-xs font-medium tracking-wide shadow-sm"
          style={{
            bottom: 14,
            background: 'rgba(255,255,255,0.92)',
            color: 'rgba(80,70,60,0.75)',
            border: '1px solid rgba(0,0,0,0.08)',
            pointerEvents: 'auto',
          }}
        >
          {chipLang === 'sq' ? 'Shto paraqitje për foto' : 'Add a layout for photos'}
        </button>
      )}

      {/* Remove layout — top-right X when a photo layout is on the page */}
      {isActive && hasLayout && onClearLayout && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onClearLayout();
            setCtxMenu(null);
            onSelectId(null);
          }}
          title={chipLang === 'sq' ? 'Hiq paraqitjen' : 'Remove layout'}
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            zIndex: 46,
            width: 28,
            height: 28,
            borderRadius: '50%',
            border: '2px solid rgba(255,255,255,0.95)',
            background: 'rgba(220,38,38,0.9)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: '0 2px 10px rgba(0,0,0,0.28)',
            pointerEvents: 'auto',
          }}
        >
          <X size={14} strokeWidth={2.5} />
        </button>
      )}

      {/* ── Image / text chrome — delete + opacity + Move / Adjust-photo ── */}
      {isActive && selectedId && !editId && (()=>{
        const sel=elements.find(e=>e.id===selectedId&&(e.type==='image'||e.type==='text'||e.type==='placeholder'||e.type==='shape'||(e.type==='background'&&!!e.src)));
        if (!sel) return null;
        const bx=Math.min(Math.max((sel.x+sel.w)*scX, 28), pageW-4);
        const by=Math.max(sel.y*scY-14, 4);
        const slotLocked = isLayoutSlotFrame(sel);
        const isPhoto = sel.type === 'image' && !!sel.src && !sel.sticker;
        const zoomable = canZoomPhoto(sel);
        const isBg = sel.type === 'background';
        const adjusting = photoAdjustId === sel.id;
        const sq = chipLang === 'sq';
        const opacityPct = Math.round((sel.opacity ?? 1) * 100);

        const editBtn = sel.type === 'text' && (
          <button
            type="button"
            onClick={() => beginEdit(sel)}
            style={{
              padding: isMobile ? '0 16px' : '6px 12px', height: isMobile ? 36 : undefined,
              borderRadius: 999, border: 'none', cursor: 'pointer',
              fontSize: isMobile ? 13 : 11, fontWeight: 700, background: '#1a1a1a', color: '#fff',
              whiteSpace: 'nowrap', flexShrink: 0,
            }}
          >
            {sq ? 'Ndrysho' : 'Edit'}
          </button>
        );
        const modeBtn = (on: boolean, color: string): React.CSSProperties => ({
          padding: isMobile ? '0 14px' : '5px 10px', height: isMobile ? 32 : undefined,
          borderRadius: 999, border: 'none', cursor: 'pointer',
          fontSize: isMobile ? 12 : 11, fontWeight: 600, whiteSpace: 'nowrap',
          background: on ? color : 'transparent', color: on ? '#fff' : '#555',
        });
        // Free cover photos: drag moves the frame, or the photo inside it.
        const modes = zoomable && !slotLocked && !isBg && (
          <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 999, background: '#f3f1ed', flexShrink: 0 }}>
            <button type="button" onClick={() => setPhotoAdjustId(null)} style={modeBtn(!adjusting, '#1a1a1a')}
              title={sq ? 'Lëviz kornizën në faqe' : 'Move the frame on the page'}>
              {sq ? 'Lëviz' : 'Move'}
            </button>
            <button type="button" onClick={() => setPhotoAdjustId(sel.id)} style={modeBtn(adjusting, '#0D9488')}
              title={sq ? 'Tërhiq foton brenda kornizës (dyklik / Esc)' : 'Drag photo inside the frame (double-click / Esc)'}>
              {sq ? 'Rregullo foton' : 'Adjust photo'}
            </button>
          </div>
        );
        const cropAt = (z: number) => {
          const target = photoCropTarget(stageRef.current, shapeRefs.current, sel, canvasH);
          if (!target) return null;
          return { target, crop: zoomPhotoCrop({
            ...target, focusX: sel.cropFocusX, focusY: sel.cropFocusY, zoom: sel.cropZoom, nextZoom: z,
          }) };
        };
        const zoomControl = zoomable && (
          <PhotoZoomControl
            key={sel.id}
            zoom={sel.cropZoom ?? 1}
            touch={!!isMobile}
            lang={sq ? 'sq' : 'en'}
            readoutRef={zoomReadoutRef}
            onPreview={z => { const r = cropAt(z); if (r) paintPhotoCrop(r.target, r.crop); }}
            onCommit={z => {
              onChangeEl(sel.id, cropAt(z)?.crop ?? { cropZoom: z });
              // Zoomed free photo: dragging should now move the photo itself.
              if (!slotLocked && !isBg && z > 1) setPhotoAdjustId(sel.id);
            }}
          />
        );
        const opacityControl = !isBg && (
          <label
            style={{
              display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
              fontSize: isMobile ? 12 : 10, fontWeight: 600, color: '#555',
              ...(isMobile ? { flex: 1, minWidth: 0, height: 40 } : {}),
            }}
          >
            {sq ? 'Tejduk.' : 'Opacity'}
            <input
              type="range" min={0} max={100} step={5}
              value={opacityPct}
              onChange={e => onChangeEl(sel.id, { opacity: Math.max(0, Math.min(1, Number(e.target.value) / 100)) })}
              style={isMobile
                ? { flex: 1, minWidth: 0, height: 40, accentColor: '#1a1a1a' }
                : { width: 78, accentColor: '#1a1a1a' }}
            />
            <span style={{ minWidth: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{opacityPct}%</span>
          </label>
        );

        const deleteChip = !slotLocked && !isBg && (
          <div ref={deleteBtnRef} style={{position:'absolute',inset:0,zIndex:45,pointerEvents:'none'}}>
            <div style={{position:'absolute',left:bx-14,top:by-14,pointerEvents:'all',display:'flex',gap:5}}>
              <button
                onMouseDown={e=>{e.stopPropagation();e.preventDefault();onDelete?.();}}
                title={sq?'Fshi':'Delete'}
                style={{
                  width:28,height:28,borderRadius:'50%',border:'2px solid rgba(255,255,255,0.9)',
                  background:'rgba(220,38,38,0.88)',color:'white',
                  fontSize:13,lineHeight:1,cursor:'pointer',
                  display:'flex',alignItems:'center',justifyContent:'center',
                  boxShadow:'0 2px 10px rgba(0,0,0,0.32)',
                }}
              >✕</button>
            </div>
          </div>
        );

        // Mobile: controls live in a dock above the tab bar, never on the page.
        if (isMobile) {
          const host = document.getElementById(MOBILE_DOCK_ID);
          if (!host || (sel.type === 'placeholder')) return deleteChip || null;
          const showOpacity = !zoomable || (dockOpacity && !isBg);
          return (
            <>
              {deleteChip}
              {createPortal(
                <div
                  style={{
                    position: 'absolute', left: 0, right: 0, bottom: 0,
                    padding: '8px 12px', background: '#fff',
                    borderTop: '1px solid rgba(0,0,0,0.08)', borderRadius: '16px 16px 0 0',
                    boxShadow: '0 -6px 20px rgba(0,0,0,0.10)',
                    display: 'flex', flexDirection: 'column', gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 36 }}>
                    {editBtn}
                    {modes}
                    {zoomable && !modes && (
                      <span style={{ fontSize: 12, color: '#777', minWidth: 0, lineHeight: 1.25 }}>
                        {sq ? 'Tërhiq për ta lëvizur, me dy gishta zmadho' : 'Drag to move, pinch to zoom'}
                      </span>
                    )}
                    <span style={{ flex: 1 }} />
                    {zoomable && !isBg && (
                      <button type="button" onClick={() => setDockOpacity(v => !v)}
                        aria-pressed={showOpacity}
                        aria-label={sq ? 'Tejdukshmëria' : 'Opacity'}
                        style={{
                          width: 36, height: 36, borderRadius: 999, border: 'none', flexShrink: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: showOpacity ? '#1a1a1a' : '#f3f1ed', color: showOpacity ? '#fff' : '#555',
                        }}>
                        <Droplets size={16} />
                      </button>
                    )}
                    <button type="button" onClick={() => onSelectId(null)}
                      style={{
                        height: 36, padding: '0 14px', borderRadius: 999, border: 'none', flexShrink: 0,
                        background: '#f3f1ed', color: '#1a1a1a', fontSize: 13, fontWeight: 700,
                      }}>
                      {sq ? 'Gati' : 'Done'}
                    </button>
                  </div>
                  {showOpacity ? opacityControl : zoomControl}
                </div>,
                host,
              )}
            </>
          );
        }

        // Desktop backgrounds use their own side dock.
        if (isBg) return null;
        return (
          <>
            {deleteChip}
            <SelectionBar x={sel.x * scX} y={sel.y * scY} h={sel.h * scY} pageW={pageW} pageH={pageH} hiddenRef={selBarRef}>
              {editBtn}
              {opacityControl}
              {isPhoto && zoomable && (
                <>
                  <span style={{width:1,height:16,background:'#e8e8e8',flexShrink:0}}/>
                  {modes}
                  {zoomControl}
                </>
              )}
            </SelectionBar>
          </>
        );
      })()}

      {/* Cover: quick entry to edit background (when nothing else is selected) */}
      {isActive && (page.role === 'front_cover' || page.role === 'back_cover') && (() => {
        const bg = elements.find(e => e.type === 'background');
        if (!bg) return null;
        // Hide whenever anything is selected — the chip sits bottom-left and was
        // stealing taps meant for text, shapes, or transform handles.
        if (selectedId) return null;
        return (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); if (editId) commitEdit(); onSelectId(bg.id); }}
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: 10,
              bottom: 10,
              zIndex: 40,
              pointerEvents: 'all',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 999,
              border: '1px solid rgba(0,0,0,0.08)',
              background: 'rgba(255,255,255,0.94)',
              boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
              fontSize: 11,
              fontWeight: 600,
              color: '#333',
              letterSpacing: '0.02em',
            }}
          >
            <span style={{
              width: 14, height: 14, borderRadius: 4, flexShrink: 0,
              overflow: 'hidden',
              background: bg.bgGradientFrom
                  ? `linear-gradient(135deg, ${bg.bgGradientFrom}, ${bg.bgGradientTo || '#fff'})`
                  : (bg.bgColor || '#EEE'),
              border: '1px solid rgba(0,0,0,0.12)',
            }}>
              {bg.src && <LocalPhotoImg src={bg.src} className="w-full h-full object-cover" />}
            </span>
            {chipLang === 'sq' ? 'Sfondi' : 'Background'}
          </button>
        );
      })()}

      {isActive && <div style={{position:'absolute',inset:0,pointerEvents:'none',
        outline:'2.5px solid rgba(59,130,246,0.65)',outlineOffset:'-1px'}}/>}

      {ctxMenu && (onDelete || onClearLayout) && (() => {
        const hit = ctxMenu.id ? elements.find((e) => e.id === ctxMenu.id) : null;
        const isLayoutMenu = ctxMenu.kind === 'layout';
        const filledSlot = !!(hit && hit.type === 'image' && hit.src && isLayoutSlotFrame(hit));
        const label = isLayoutMenu
          ? (chipLang === 'sq' ? 'Paraqitje' : 'Layout')
          : hit?.type === 'text'
            ? (chipLang === 'sq' ? 'Tekst' : 'Text')
            : hit?.type === 'image'
              ? (chipLang === 'sq' ? 'Foto' : 'Photo')
              : hit?.type === 'shape'
                ? (chipLang === 'sq' ? 'Formë' : 'Shape')
                : (chipLang === 'sq' ? 'Element' : 'Element');
        const menuBtn = (opts: {
          onClick: () => void;
          children: React.ReactNode;
          danger?: boolean;
        }) => (
          <button
            type="button"
            onMouseDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setCtxMenu(null);
              opts.onClick();
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
              color: opts.danger ? '#B91C1C' : '#1a1a1a',
              textAlign: 'left',
            }}
          >
            {opts.children}
          </button>
        );
        return (
          <div
            style={{
              position: 'fixed',
              left: Math.max(8, Math.min(ctxMenu.x, (typeof window !== 'undefined' ? window.innerWidth : 400) - 168)),
              top: Math.max(8, Math.min(ctxMenu.y, (typeof window !== 'undefined' ? window.innerHeight : 400) - 96)),
              zIndex: 80,
              minWidth: 168,
              borderRadius: 12,
              padding: '4px 0',
              background: '#FFFFFF',
              border: '1px solid rgba(0,0,0,0.08)',
              boxShadow: '0 8px 28px rgba(0,0,0,0.16)',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <p style={{
              margin: 0,
              padding: '6px 12px 4px',
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#9A9188',
            }}>
              {label}
            </p>
            {isLayoutMenu ? (
              <>
                {filledSlot && onClearSlotPhoto && ctxMenu.id && menuBtn({
                  onClick: () => onClearSlotPhoto(ctxMenu.id!),
                  children: (<><X size={14} />{chipLang === 'sq' ? 'Hiq foton' : 'Clear photo'}</>),
                })}
                {onClearLayout && menuBtn({
                  danger: true,
                  onClick: () => onClearLayout(),
                  children: (<><Trash2 size={14} />{chipLang === 'sq' ? 'Hiq paraqitjen' : 'Remove layout'}</>),
                })}
              </>
            ) : (
              onDelete && ctxMenu.id && menuBtn({
                danger: true,
                onClick: () => onDelete(ctxMenu.id!),
                children: (<><Trash2 size={14} />{chipLang === 'sq' ? 'Hiq' : 'Remove'}</>),
              })
            )}
          </div>
        );
      })()}
    </div>
  );
}

function LockedPageView({
  pageW, pageH, role, side, lang,
}: {
  pageW: number; pageH: number; role: string; side: 'left' | 'right' | 'solo'; lang: 'sq' | 'en';
}) {
  const { title, sub } = liningLockCopy(role, lang);
  const patternId = `locked-hatch-${side}-${role}`;
  return (
    <div
      style={{
        position: 'relative', width: pageW, height: pageH, flexShrink: 0,
        background: '#FFFFFF', overflow: 'hidden',
      }}
      aria-label={`${title} — ${sub}`}
    >
      <div style={{
        position: 'absolute', inset: 0, pointerEvents: 'none',
        backgroundImage: PAPER_TEXTURE, backgroundSize: '256px 256px',
        opacity: 0.04, mixBlendMode: 'multiply' as any,
      }} />
      <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }} aria-hidden>
        <defs>
          <pattern id={patternId} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="14" stroke="rgba(120,120,120,0.14)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      <div style={{
        position: 'absolute', inset: 0, pointerEvents: 'none',
        background: 'linear-gradient(180deg, rgba(255,255,255,0.35) 0%, rgba(248,248,248,0.15) 50%, rgba(255,255,255,0.40) 100%)',
      }} />
      <div style={{
        position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 10, pointerEvents: 'none',
      }}>
        <div style={{
          width: 44, height: 44, borderRadius: '50%',
          background: 'rgba(255,255,255,0.92)',
          border: '1px solid rgba(0,0,0,0.08)',
          boxShadow: '0 4px 14px rgba(0,0,0,0.06)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Lock size={16} color="#9A9A9A" />
        </div>
        <p style={{
          fontSize: 10, color: '#8A8A8A', textTransform: 'uppercase',
          letterSpacing: '0.14em', fontWeight: 500, margin: 0, textAlign: 'center', padding: '0 12px',
        }}>
          {title}
        </p>
        <p style={{ fontSize: 9, color: '#B0B0B0', letterSpacing: '0.04em', margin: 0 }}>
          {sub}
        </p>
      </div>
    </div>
  );
}

function LockedThumbHatch({ w, h }: { w: number; h: number }) {
  return (
    <div
      style={{
        width: w, height: h, flexShrink: 0, background: '#FFFFFF',
        backgroundImage: 'repeating-linear-gradient(45deg,transparent,transparent 3px,rgba(0,0,0,0.06) 3px,rgba(0,0,0,0.06) 4px)',
      }}
      aria-hidden
    />
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Spread View — realistic book
// ─────────────────────────────────────────────────────────────────────────────

const SpreadView = React.memo(function SpreadView({spread,spreadContent,selectedId,activeSide,onActiveSide,onSelectId,onChangeEl,onOpenPhotos,onDelete,onClearLayout,onClearSlotPhoto,onGestureStart,onElementDragActive,onPageSwipe,onDropPhoto,onDropFiles,onDropSticker,onRequestLayout,pageW,pageH,canvasH,shapeRefs,isMobile,readOnly,lang}: {
  spread:SpreadDef; spreadContent:Record<number,EditorElement[]>;
  selectedId:string|null; activeSide:'left'|'right'; onActiveSide:(s:'left'|'right')=>void;
  onSelectId:(id:string|null)=>void; onChangeEl:(pid:number,eid:string,c:Partial<EditorElement>)=>void;
  onOpenPhotos?:()=>void; onDelete?:(id?: string)=>void;
  onClearLayout?:(pageId:number)=>void;
  onClearSlotPhoto?:(pageId:number, id:string)=>void;
  onGestureStart?:()=>void;
  onElementDragActive?:(active:boolean)=>void;
  onPageSwipe?:(dir:1|-1)=>void;
  onDropPhoto?:(pageId:number, url:string, targetId:string|null, at:{x:number;y:number})=>void;
  onDropFiles?:(pageId:number, files:File[], targetId:string|null, at:{x:number;y:number})=>void;
  onDropSticker?:(pageId:number, url:string, x:number, y:number)=>void;
  onRequestLayout?:()=>void;
  pageW:number; pageH:number; canvasH:number;
  shapeRefs:React.MutableRefObject<Record<string,any>>; isMobile?:boolean;
  readOnly?:boolean;
  lang?: 'sq' | 'en';
}) {
  const lockLang = lang === 'en' ? 'en' : 'sq';
  const effectiveSpineW = SPINE_W;
  // DOM swipe for locked/empty pages (no Konva stage). Editable pages swipe via PageCanvas.
  const swipeStartRef=useRef<{x:number;y:number;t:number}|null>(null);
  const onDomSwipeStart=(e:React.TouchEvent)=>{
    if(!onPageSwipe) return;
    swipeStartRef.current={x:e.touches[0].clientX,y:e.touches[0].clientY,t:Date.now()};
  };
  const onDomSwipeEnd=(e:React.TouchEvent)=>{
    if(!onPageSwipe||!swipeStartRef.current) return;
    const dx=e.changedTouches[0].clientX-swipeStartRef.current.x;
    const dy=e.changedTouches[0].clientY-swipeStartRef.current.y;
    const dt=Math.max(1,Date.now()-swipeStartRef.current.t);
    swipeStartRef.current=null;
    if(Math.abs(dx)<=Math.abs(dy)) return;
    const vel=Math.abs(dx)/dt;
    if(Math.abs(dx)<24 && vel<0.2) return;
    onPageSwipe(dx<0 ? 1 : -1);
  };

  const renderSide=(page:PageDef|null,side:'left'|'right')=>{
    if (!page) return <div style={{width:pageW,height:pageH,flexShrink:0,background:'#EAE5DC'}}/>;
    if (isInsideLiningRole(page.role)) {
      return (
        <div
          style={{ cursor: 'default' }}
          onClick={() => { onActiveSide(side); onSelectId(null); }}
          onTouchStart={onDomSwipeStart}
          onTouchEnd={onDomSwipeEnd}
        >
          <LockedPageView pageW={pageW} pageH={pageH} role={page.role} side={side} lang={lockLang} />
        </div>
      );
    }
    const pageEls = spreadContent[page.dbId]??[];
    const needsLayout = !readOnly && isEditablePaperRole(page.role) && !pageHasPhotoLayout(pageEls);
    return <div style={{cursor:'default'}} onClick={()=>{
      onActiveSide(side);
      // Do not force the layout modal on blank click — text/icons are free;
      // photos still require a layout (chip + photo placement prompts).
    }}>
      <PageCanvas page={page} elements={pageEls}
        selectedId={readOnly ? null : selectedId}
        onSelectId={readOnly ? ()=>{} : (id)=>{ onActiveSide(side); onSelectId(id); }}
        onChangeEl={readOnly ? ()=>{} : (eid,c)=>onChangeEl(page.dbId,eid,c)}
        onOpenPhotos={readOnly ? undefined : onOpenPhotos}
        onDelete={readOnly ? undefined : onDelete}
        onClearLayout={readOnly || !onClearLayout ? undefined : () => onClearLayout(page.dbId)}
        onClearSlotPhoto={readOnly || !onClearSlotPhoto ? undefined : (id) => onClearSlotPhoto(page.dbId, id)}
        onGestureStart={readOnly ? undefined : onGestureStart}
        onElementDragActive={readOnly ? undefined : onElementDragActive}
        onPageSwipe={onPageSwipe}
        onDropPhoto={readOnly || !onDropPhoto ? undefined : (url, targetId, at) => {
          onActiveSide(side);
          onDropPhoto(page.dbId, url, targetId, at);
        }}
        onDropFiles={readOnly || !onDropFiles ? undefined : (files, targetId, at) => {
          onActiveSide(side);
          onDropFiles(page.dbId, files, targetId, at);
        }}
        onDropSticker={readOnly || !onDropSticker ? undefined : (url, x, y) => {
          onActiveSide(side);
          onDropSticker(page.dbId, url, x, y);
        }}
        onRequestLayout={readOnly ? undefined : onRequestLayout}
        needsLayout={needsLayout}
        isActive={activeSide===side} pageW={pageW} pageH={pageH} canvasH={canvasH} shapeRefs={shapeRefs} side={side} isMobile={isMobile}/>
    </div>;
  };

  if (spread.isSolo) {
    const isBackCover = spread.id === 'back-cover';
    const soloPage = isBackCover ? spread.left! : spread.right!;

    return (
      <div className="flex items-center justify-center" style={{ overflow: 'visible' }}>
        <div style={{
          boxShadow: '0 12px 40px rgba(40,32,20,0.12), 0 2px 8px rgba(40,32,20,0.06)',
          outline: '1px solid rgba(0,0,0,0.08)',
          outlineOffset: 0,
          overflow: 'hidden',
        }}>
          <div style={{cursor:'default', overflow: 'hidden'}} onClick={()=>onActiveSide(isBackCover ? 'left' : 'right')}>
            <PageCanvas page={soloPage} elements={spreadContent[soloPage.dbId]??[]}
              selectedId={readOnly ? null : selectedId}
              onSelectId={readOnly ? ()=>{} : onSelectId}
              onChangeEl={readOnly ? ()=>{} : (eid,c)=>onChangeEl(soloPage.dbId,eid,c)}
              onOpenPhotos={readOnly ? undefined : onOpenPhotos}
              onDelete={readOnly ? undefined : onDelete}
              onClearLayout={readOnly || !onClearLayout ? undefined : () => onClearLayout(soloPage.dbId)}
              onClearSlotPhoto={readOnly || !onClearSlotPhoto ? undefined : (id) => onClearSlotPhoto(soloPage.dbId, id)}
              onGestureStart={readOnly ? undefined : onGestureStart}
              onElementDragActive={readOnly ? undefined : onElementDragActive}
              onPageSwipe={onPageSwipe}
              onDropPhoto={readOnly || !onDropPhoto ? undefined : (url, targetId, at) => {
                onDropPhoto(soloPage.dbId, url, targetId, at);
              }}
              onDropFiles={readOnly || !onDropFiles ? undefined : (files, targetId, at) => {
                onDropFiles(soloPage.dbId, files, targetId, at);
              }}
              onDropSticker={readOnly || !onDropSticker ? undefined : (url, x, y) => {
                onDropSticker(soloPage.dbId, url, x, y);
              }}
              isActive={true} pageW={pageW} pageH={pageH} canvasH={canvasH} shapeRefs={shapeRefs} side="solo" isMobile={isMobile}/>
          </div>
        </div>
      </div>
    );
  }

  // Mobile: show one page at a time using activeSide as the selector
  if (isMobile) {
    const page = activeSide === 'left' ? spread.left : spread.right;
    if (!page) {
      return (
        <div style={{width:pageW,height:pageH,background:'#EAE5DC',touchAction:'none'}}
          onTouchStart={onDomSwipeStart} onTouchEnd={onDomSwipeEnd}/>
      );
    }
    if (isInsideLiningRole(page.role)) {
      return (
        <div
          className="flex items-center justify-center"
          style={{ overflow: 'hidden', touchAction: 'none' }}
          onTouchStart={onDomSwipeStart}
          onTouchEnd={onDomSwipeEnd}
          onClick={() => { onActiveSide(activeSide); onSelectId(null); }}
        >
          <div style={{
            boxShadow: '0 12px 40px rgba(40,32,20,0.12), 0 2px 8px rgba(40,32,20,0.06)',
            outline: '1px solid rgba(0,0,0,0.08)',
            outlineOffset: 0,
            overflow: 'hidden',
          }}>
            <LockedPageView pageW={pageW} pageH={pageH} role={page.role} side={activeSide} lang={lockLang} />
          </div>
        </div>
      );
    }
    const pageEls = spreadContent[page.dbId]??[];
    const needsLayout = !readOnly && isEditablePaperRole(page.role) && !pageHasPhotoLayout(pageEls);
    return (
      <div className="flex items-center justify-center" style={{ overflow:'hidden', touchAction:'none' }}>
        <div style={{
          boxShadow: '0 12px 40px rgba(40,32,20,0.12), 0 2px 8px rgba(40,32,20,0.06)',
          outline: '1px solid rgba(0,0,0,0.08)',
          outlineOffset: 0,
          overflow: 'hidden',
        }}>
          <PageCanvas page={page} elements={pageEls}
            selectedId={readOnly ? null : selectedId}
            onSelectId={readOnly ? ()=>{} : id=>{ onActiveSide(activeSide); onSelectId(id); }}
            onChangeEl={readOnly ? ()=>{} : (eid,c)=>onChangeEl(page.dbId,eid,c)}
            onOpenPhotos={readOnly ? undefined : onOpenPhotos}
            onDelete={readOnly ? undefined : onDelete}
            onClearLayout={readOnly || !onClearLayout ? undefined : () => onClearLayout(page.dbId)}
            onClearSlotPhoto={readOnly || !onClearSlotPhoto ? undefined : (id) => onClearSlotPhoto(page.dbId, id)}
            onGestureStart={readOnly ? undefined : onGestureStart}
            onElementDragActive={readOnly ? undefined : onElementDragActive}
            onPageSwipe={onPageSwipe}
            onDropPhoto={readOnly || !onDropPhoto ? undefined : (url, targetId, at) => {
              onActiveSide(activeSide);
              onDropPhoto(page.dbId, url, targetId, at);
            }}
            onDropFiles={readOnly || !onDropFiles ? undefined : (files, targetId, at) => {
              onActiveSide(activeSide);
              onDropFiles(page.dbId, files, targetId, at);
            }}
            onDropSticker={readOnly || !onDropSticker ? undefined : (url, x, y) => {
              onActiveSide(activeSide);
              onDropSticker(page.dbId, url, x, y);
            }}
            onRequestLayout={readOnly ? undefined : onRequestLayout}
            needsLayout={needsLayout}
            isActive={true} pageW={pageW} pageH={pageH} canvasH={canvasH} shapeRefs={shapeRefs} side="solo" isMobile={true}/>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center" style={{ overflow: 'hidden' }}>
      <div style={{
        boxShadow: '0 12px 40px rgba(40,32,20,0.12), 0 2px 8px rgba(40,32,20,0.06)',
        overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'stretch',
          outline: '1px solid rgba(0,0,0,0.08)',
          outlineOffset: 0,
          overflow: 'hidden',
          isolation: 'isolate',
        }}>
          {renderSide(spread.left,'left')}
          {/* Centre page divider — hairline only (no bleed bleed-through) */}
          <div style={{width:effectiveSpineW,flexShrink:0,background:'#E8E4DC',position:'relative',zIndex:2}}/>
          {renderSide(spread.right,'right')}
        </div>
      </div>
    </div>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Mobile page view
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Inline Photo Picker — floating overlay triggered by tapping a placeholder
// ─────────────────────────────────────────────────────────────────────────────
function InlinePhotoPicker({photos,onSelect,onUploadAndPlace,uploading,onClose,lang}: {
  photos: string[];
  onSelect: (url: string) => void;
  onUploadAndPlace: (file: File) => void;
  uploading: boolean;
  onClose: () => void;
  lang: 'sq'|'en';
}) {
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  return (
    <div style={{position:'fixed',inset:0,zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
      {/* Backdrop */}
      <div onClick={onClose} style={{position:'absolute',inset:0,background:'rgba(0,0,0,0.38)',backdropFilter:'blur(3px)'}}/>

      {/* Card */}
      <div style={{
        position:'relative',zIndex:1,
        width:'min(440px, calc(100vw - 28px))',
        maxHeight:'min(540px, calc(100dvh - 130px))',
        background:'#fff',borderRadius:18,
        boxShadow:'0 16px 56px rgba(0,0,0,0.24)',
        display:'flex',flexDirection:'column',overflow:'hidden',
      }}>
        {/* Header */}
        <div style={{
          display:'flex',alignItems:'center',justifyContent:'space-between',
          padding:'14px 16px 12px',borderBottom:'1px solid #F0ECE6',flexShrink:0,
        }}>
          <span style={{fontSize:13,fontWeight:700,color:'#1a1a1a',letterSpacing:'-0.01em'}}>
            {lang==='sq'?'Zgjidh ose ngarko foto':'Choose or upload a photo'}
          </span>
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            <button
              onClick={()=>fileRef.current?.click()}
              disabled={uploading}
              style={{
                padding:'7px 15px',borderRadius:20,border:'none',
                background:uploading?'#C8C0B8':'#1a1a1a',color:'white',
                fontSize:12,fontWeight:600,cursor:uploading?'default':'pointer',
                display:'flex',alignItems:'center',gap:5,transition:'background 0.15s',
              }}
            >
              {uploading
                ? <><Loader2 size={11} className="animate-spin"/>{lang==='sq'?'Duke ngarkuar…':'Uploading…'}</>
                : <span>{lang==='sq'?'+ Ngarko':'+ Upload'}</span>
              }
            </button>
            <button onClick={onClose} style={{
              width:30,height:30,borderRadius:'50%',border:'none',
              background:'#F0EDE8',color:'#666',fontSize:15,lineHeight:1,
              cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',
            }}>✕</button>
          </div>
        </div>

        {/* Photo grid */}
        <div style={{overflowY:'auto',padding:12,flex:1}}>
          {photos.length===0 ? (
            <div style={{textAlign:'center',padding:'44px 20px',color:'#B0A898'}}>
              <div style={{fontSize:34,marginBottom:12}}>📷</div>
              <p style={{fontSize:13,lineHeight:1.6,whiteSpace:'pre-line'}}>
                {lang==='sq'
                  ? 'Nuk ka foto të ngarkuara.\nKliko "+ Ngarko" për të shtuar.'
                  : 'No photos yet.\nClick "+ Upload" to add one.'}
              </p>
            </div>
          ) : (
            <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:6}}>
              {photos.map((url,i)=>(
                <button key={i} onClick={()=>{onSelect(url);onClose();}} style={{
                  aspectRatio:'3/4',border:'2.5px solid transparent',borderRadius:8,
                  overflow:'hidden',cursor:'pointer',padding:0,background:'#F4F0EB',
                  transition:'border-color 0.12s,transform 0.12s',
                }}
                  onMouseEnter={e=>{(e.currentTarget as HTMLButtonElement).style.borderColor='#1a1a1a';(e.currentTarget as HTMLButtonElement).style.transform='scale(1.05)';}}
                  onMouseLeave={e=>{(e.currentTarget as HTMLButtonElement).style.borderColor='transparent';(e.currentTarget as HTMLButtonElement).style.transform='scale(1)';}}
                >
                  <LocalPhotoImg src={url} style={{width:'100%',height:'100%',objectFit:'cover',display:'block',pointerEvents:'none'}} draggable={false}/>
                </button>
              ))}
            </div>
          )}
        </div>

        <input ref={fileRef} type="file" accept={ACCEPT_SAFE_IMAGES} style={{display:'none'}}
          onChange={e=>{if(e.target.files?.[0]){onUploadAndPlace(e.target.files[0]);e.target.value='';}}}/>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Scaled page thumbnail — renders actual page content at thumb size.
// Moved to @/components/PageThumb so it can be shared with the Wizard's
// design picker without pulling in this whole (heavy) Editor module.
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Spread Navigator
// ─────────────────────────────────────────────────────────────────────────────

const SpreadNav = React.memo(function SpreadNav({spreads,current,onChange,onAddSpread,addingSpread,onReorder,onDeleteSpread,deletingSpread,pagesContent,canvasH,lang,readOnly}: {
  spreads:SpreadDef[];current:number;onChange:(i:number)=>void;
  onAddSpread:()=>void;addingSpread:boolean;
  onReorder:(from:number,to:number)=>Promise<void>;
  onDeleteSpread?:(i:number)=>void;deletingSpread?:boolean;
  pagesContent:Record<number,EditorElement[]>;
  canvasH:number;
  lang:'sq'|'en';
  readOnly?:boolean;
}) {
  const scrollRef=useRef<HTMLDivElement>(null);
  const [dragIdx,setDragIdx]=useState<number|null>(null);
  const [overIdx,setOverIdx]=useState<number|null>(null);
  const [reordering,setReordering]=useState(false);
  // HTML5 drag breaks overflow-x scroll on iOS — only enable for mouse pointers
  const [allowMouseDrag,setAllowMouseDrag]=useState(false);
  // Refs for touch drag (need stable values in passive-false listener)
  const dragIdxRef=useRef<number|null>(null);
  const overIdxRef=useRef<number|null>(null);
  // Long-press to reorder — immediate drag was blocking horizontal scroll
  const longPressTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pendingDragIdx=useRef<number|null>(null);
  const touchOrigin=useRef<{x:number;y:number}|null>(null);
  // Refs for swipe-to-navigate gesture (only when the strip itself didn't scroll)
  const swipeRef=useRef<{x:number;y:number;t:number;scrollLeft:number}|null>(null);

  useEffect(()=>{
    const mq=window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync=()=>setAllowMouseDrag(mq.matches);
    sync();
    mq.addEventListener?.('change',sync);
    return ()=>mq.removeEventListener?.('change',sync);
  },[]);

  useEffect(()=>{
    const el=scrollRef.current?.querySelector('[data-cur="true"]') as HTMLElement|null;
    if(!el||!scrollRef.current) return;
    // Prefer manual scroll so we don't get clipped by justify/center quirks
    const parent=scrollRef.current;
    const target=el.offsetLeft - (parent.clientWidth - el.offsetWidth) / 2;
    parent.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  },[current]);

  // A spread is draggable if it's an inner spread (not solo, not sp1 which has the locked inside-cover)
  const canMove=(i:number)=>!readOnly && !spreads[i].isSolo && i>=2;
  // Extra spreads the client added can be deleted (both sides must be editable inners)
  const canDelete=(i:number)=>{
    if (readOnly) return false;
    const sp=spreads[i];
    if(!sp||sp.isSolo||i<2) return false;
    const leftOk=!sp.left||sp.left.role==='inner';
    const rightOk=!sp.right||sp.right.role==='inner';
    return leftOk&&rightOk&&(!!sp.left||!!sp.right);
  };

  const clearLongPress=()=>{
    if(longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current=null;
    pendingDragIdx.current=null;
    touchOrigin.current=null;
  };

  const doReorder=async(from:number,to:number)=>{
    if (from===to||!canMove(from)||!canMove(to)||reordering) return;
    setReordering(true);
    try { await onReorder(from,to); } finally { setReordering(false); }
  };

  // Touch drag — only preventDefault once a long-press reorder is active
  useEffect(()=>{
    const el=scrollRef.current; if(!el) return;
    const onTouchMove=(e:TouchEvent)=>{
      const touch=e.touches[0];
      // Cancel pending long-press if the finger moved (user is scrolling)
      if(pendingDragIdx.current!==null&&touchOrigin.current){
        const dx=touch.clientX-touchOrigin.current.x;
        const dy=touch.clientY-touchOrigin.current.y;
        if(Math.abs(dx)>10||Math.abs(dy)>10) clearLongPress();
      }
      if(dragIdxRef.current===null) return;
      e.preventDefault();
      const hit=document.elementFromPoint(touch.clientX,touch.clientY);
      const node=hit?.closest('[data-si]');
      if(node){
        const idx=Number((node as HTMLElement).dataset.si);
        if(!isNaN(idx)&&canMove(idx)&&idx!==dragIdxRef.current){
          overIdxRef.current=idx;
          setOverIdx(idx);
        }
      }
    };
    el.addEventListener('touchmove',onTouchMove,{passive:false});
    return ()=>el.removeEventListener('touchmove',onTouchMove);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[spreads]);

  useEffect(()=>()=>clearLongPress(),[]);

  const handleItemTouchStart=(i:number,e:React.TouchEvent)=>{
    if(!canMove(i)) return;
    const t=e.touches[0];
    touchOrigin.current={x:t.clientX,y:t.clientY};
    pendingDragIdx.current=i;
    if(longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current=setTimeout(()=>{
      if(pendingDragIdx.current!==i) return;
      dragIdxRef.current=i; overIdxRef.current=null;
      setDragIdx(i); setOverIdx(null);
      pendingDragIdx.current=null;
      try { navigator.vibrate?.(10); } catch { /* ignore */ }
    }, 450);
  };
  const handleItemTouchEnd=()=>{
    const wasDragging=dragIdxRef.current!==null;
    const from=dragIdxRef.current; const to=overIdxRef.current;
    clearLongPress();
    if(wasDragging){
      if(from!==null&&to!==null&&from!==to) doReorder(from,to);
      dragIdxRef.current=null; overIdxRef.current=null;
      setDragIdx(null); setOverIdx(null);
    }
  };

  const onNavTouchStart=(e:React.TouchEvent)=>{
    if(dragIdxRef.current!==null) return;
    swipeRef.current={
      x:e.touches[0].clientX,
      y:e.touches[0].clientY,
      t:Date.now(),
      scrollLeft:scrollRef.current?.scrollLeft ?? 0,
    };
  };

  const onNavTouchEnd=(e:React.TouchEvent)=>{
    if(!swipeRef.current||dragIdxRef.current!==null){swipeRef.current=null;return;}
    const start=swipeRef.current;
    swipeRef.current=null;
    // If the strip scrolled, this was a scroll — don't also change page
    const scrolled=Math.abs((scrollRef.current?.scrollLeft ?? 0) - start.scrollLeft);
    if(scrolled>6) return;
    const dx=e.changedTouches[0].clientX-start.x;
    const dy=e.changedTouches[0].clientY-start.y;
    const dt=Math.max(1,Date.now()-start.t);
    if(Math.abs(dx)<=Math.abs(dy)) return;
    const velocity=Math.abs(dx)/dt;
    if(Math.abs(dx)<36&&velocity<0.28) return;
    if(dx<0&&current<spreads.length-1) onChange(current+1);
    else if(dx>0&&current>0)           onChange(current-1);
  };

  return (
    <div ref={scrollRef}
      className="spread-nav-scroll flex items-center gap-2 overflow-x-auto px-3 py-2.5 border-t border-neutral-200 flex-shrink-0"
      style={{
        minHeight:68,
        background:'#F5F2EE',
        scrollbarWidth:'none',
        // Critical: allow native horizontal pan. justify-center was removed —
        // ::before/::after below center content when it fits, without clipping scroll.
        touchAction:'pan-x',
        WebkitOverflowScrolling:'touch',
        overscrollBehaviorX:'contain',
      }}
      onTouchStart={onNavTouchStart}
      onTouchEnd={onNavTouchEnd}
      onTouchCancel={()=>{ clearLongPress(); swipeRef.current=null; }}
    >
      {/* Flex spacers: center when content is short; collapse when overflowing so ends are reachable */}
      <style>{`
        .spread-nav-scroll::-webkit-scrollbar { display: none; }
        /* margin:auto spacers center when content fits; collapse to 0 when overflowing so first/last thumbs are fully reachable */
        .spread-nav-scroll::before,
        .spread-nav-scroll::after { content: ''; margin: auto; }
      `}</style>
      {spreads.map((sp,i)=>{
        const movable=canMove(i);
        const isCurrent=i===current;
        const isDragging=dragIdx===i;
        const isOver=overIdx===i&&dragIdx!==null&&dragIdx!==i&&movable;
        const insertAfter=isOver&&dragIdx!==null&&dragIdx<i;
        const insertBefore=isOver&&dragIdx!==null&&dragIdx>i;

        const renderPageThumb=(page:PageDef|null,w:number,h:number)=>{
          if(!page) return <div style={{width:w,height:h,background:'#EAE5DC',flexShrink:0}}/>;
          if (isInsideLiningRole(page.role)) return <LockedThumbHatch w={w} h={h} />;
          return (
            <PageThumb
              elements={pagesContent[page.dbId]??[]}
              width={w}
              height={h}
              canvasH={canvasH}
              fit="cover"
              priority={isCurrent}
            />
          );
        };

        const ring=insertBefore
          ? 'inset 3px 0 0 0 #3b82f6, 0 1px 3px rgba(0,0,0,0.12)'
          : insertAfter
          ? 'inset -3px 0 0 0 #3b82f6, 0 1px 3px rgba(0,0,0,0.12)'
          : isCurrent
          ? '0 0 0 2px #C09A55, 0 4px 14px rgba(192,154,85,0.32)'
          : '0 1px 3px rgba(0,0,0,0.12)';

        const scale=isCurrent?'scale(1.08)':'scale(1)';

        // Small but readable — enough to see photos/layouts in the strip.
        const THUMB_SOLO_W=40, THUMB_PAIR_W=34;
        const thumbH=Math.round((sp.isSolo?THUMB_SOLO_W:THUMB_PAIR_W)*(canvasH/DESIGN_W));
        const thumbContainerW=sp.isSolo?THUMB_SOLO_W:THUMB_SOLO_W+2+THUMB_PAIR_W;

        return (
          <div
            key={sp.id}
            data-si={i}
            className="flex-shrink-0 flex flex-col items-center gap-0.5 select-none"
            style={{opacity:isDragging?0.18:1,transition:'opacity 0.15s'}}
            draggable={movable && allowMouseDrag}
            onDragStart={movable && allowMouseDrag ? e=>{e.dataTransfer.effectAllowed='move';setDragIdx(i);dragIdxRef.current=i;} : undefined}
            onDragOver={movable && allowMouseDrag ? e=>{if(dragIdxRef.current!==null&&dragIdxRef.current!==i){e.preventDefault();e.dataTransfer.dropEffect='move';setOverIdx(i);}} : undefined}
            onDragLeave={movable && allowMouseDrag ? ()=>setOverIdx(o=>o===i?null:o) : undefined}
            onDrop={movable && allowMouseDrag ? e=>{e.preventDefault();if(dragIdxRef.current!==null&&dragIdxRef.current!==i)doReorder(dragIdxRef.current,i);setDragIdx(null);setOverIdx(null);dragIdxRef.current=null;} : undefined}
            onDragEnd={allowMouseDrag ? ()=>{setDragIdx(null);setOverIdx(null);dragIdxRef.current=null;} : undefined}
            onTouchStart={movable ? (e)=>handleItemTouchStart(i,e) : undefined}
            onTouchEnd={movable ? handleItemTouchEnd : undefined}
            onTouchCancel={movable ? handleItemTouchEnd : undefined}
          >
            <button
              data-cur={String(isCurrent)}
              onClick={()=>onChange(i)}
              style={{
                background:'none',border:'none',padding:0,
                cursor:movable?(isDragging?'grabbing':'grab'):'pointer',
                opacity:isCurrent?1:0.40,
                transition:'opacity 0.20s ease',
                WebkitTapHighlightColor:'transparent',
              }}
              onMouseEnter={e=>{if(!isCurrent)(e.currentTarget as HTMLButtonElement).style.opacity='0.70';}}
              onMouseLeave={e=>{if(!isCurrent)(e.currentTarget as HTMLButtonElement).style.opacity='0.40';}}
            >
              <div style={{
                width:thumbContainerW,height:thumbH,borderRadius:3,
                overflow:'hidden',
                boxShadow:ring,
                transform:scale,
                transition:'transform 0.24s cubic-bezier(0.34,1.56,0.64,1), box-shadow 0.22s ease',
                transformOrigin:'center bottom',
                position:'relative',
                display:'flex',flexShrink:0,
              }}>
                {sp.isSolo
                  ? renderPageThumb(sp.right??sp.left,THUMB_SOLO_W,thumbH)
                  : <>{renderPageThumb(sp.left,THUMB_PAIR_W,thumbH)}<div style={{width:2,flexShrink:0,background:'rgba(0,0,0,0.22)'}}/>{renderPageThumb(sp.right,THUMB_PAIR_W,thumbH)}</>
                }
                {movable && (
                  <div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,0.15)',pointerEvents:'none'}}>
                    <span style={{fontSize:9,color:'rgba(255,255,255,0.9)',letterSpacing:'0.04em',lineHeight:1}}>⠿</span>
                  </div>
                )}
              </div>
            </button>

            <span style={{
              fontSize:7,letterSpacing:'0.09em',textTransform:'uppercase',
              color:isCurrent?'#B8904A':'#B0A898',
              fontWeight:isCurrent?700:400,
              transition:'color 0.20s ease',
            }}>{sp.navLabel}</span>

            {canDelete(i) && onDeleteSpread && (
              <button
                type="button"
                title={lang==='sq'?'Fshi këto faqe':'Delete these pages'}
                disabled={deletingSpread}
                onClick={(e)=>{ e.stopPropagation(); onDeleteSpread(i); }}
                style={{
                  marginTop:2, width:18, height:18, borderRadius:9,
                  border:'none', padding:0, cursor:deletingSpread?'wait':'pointer',
                  background:isCurrent?'rgba(220,38,38,0.12)':'rgba(0,0,0,0.06)',
                  color:isCurrent?'#DC2626':'#A39A8E',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  WebkitTapHighlightColor:'transparent',
                }}
              >
                <Trash2 size={10} strokeWidth={2}/>
              </button>
            )}

            <div style={{
              width:isCurrent?14:0,height:2,borderRadius:1,
              background:'linear-gradient(90deg,#C09A55,#E0BB7A)',
              transition:'width 0.28s cubic-bezier(0.34,1.56,0.64,1)',
              overflow:'hidden',flexShrink:0,
            }}/>
          </div>
        );
      })}

      {!readOnly && (
      <button onClick={onAddSpread} disabled={addingSpread}
        title="Add 2 pages (1 spread)"
        className={`flex-shrink-0 flex flex-col items-center gap-0.5 transition-opacity ${addingSpread?'opacity-30':'opacity-50 hover:opacity-100'}`}>
        <div style={{
          width:50,height:42,borderRadius:3,
          border:'1.5px dashed #AAA098',background:'transparent',
          display:'flex',alignItems:'center',justifyContent:'center',
        }}>
          {addingSpread
            ? <span style={{fontSize:11,color:'#888'}}>…</span>
            : <span style={{fontSize:20,color:'#888',lineHeight:1,fontWeight:300}}>+</span>}
        </div>
        <span style={{fontSize:7,color:'#999',textTransform:'uppercase',letterSpacing:'0.09em'}}>
          {addingSpread?'…':'Add'}
        </span>
      </button>
      )}
    </div>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Design thumbnail
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Layout thumbnail — auto-generated from zones
// ─────────────────────────────────────────────────────────────────────────────

function LayoutThumb({ zones }: { zones: LayoutZone[] }) {
  const W = 48, H = 64;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{display:'block',flexShrink:0}}>
      <rect width={W} height={H} fill="#F2EFE9" rx={2}/>
      {zones.map((z, i) => {
        const rx=z.x*W+1.5, ry=z.y*H+1.5, rw=Math.max(1,z.w*W-3), rh=Math.max(1,z.h*H-3);
        const cx=rx+rw/2, cy=ry+rh/2;
        return (
          <rect key={i}
            x={rx} y={ry} width={rw} height={rh}
            fill={z.type === 'photo' ? '#C8C0B8' : '#E2DDD6'}
            rx={1}
            transform={z.rotation ? `rotate(${z.rotation} ${cx} ${cy})` : undefined}
          />
        );
      })}
    </svg>
  );
}

function DesignThumb({design,lang,onApply,width=72,height=96}: {
  design:DesignDef; lang:'sq'|'en'; onApply:()=>void; width?:number; height?:number;
}) {
  return (
    <button onClick={onApply}
      className="flex flex-col items-center gap-1.5 group transition-transform hover:scale-105 active:scale-95 outline-none w-full">
      <div
        className="relative overflow-hidden rounded-md border border-neutral-200 group-hover:border-neutral-700 shadow-sm transition-all group-hover:shadow-md bg-[#FEFDF9]"
        style={{ width, height }}
      >
        <DesignCatalogThumb design={design} width={width} height={height} />
      </div>
      <span className="text-[9px] text-neutral-500 group-hover:text-neutral-800 transition-colors text-center leading-tight w-full truncate px-1">
        {design.name[lang]}
      </span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Cover background (front / back outside covers)
// ─────────────────────────────────────────────────────────────────────────────

const COVER_SWATCHES = [
  '#FFFFFF', '#FEFDF9', '#F8F6F0', '#ECE7E1', '#E0D8C8',
  '#BCC9D1', '#FEC5D7', '#A83442', '#2D0A18', '#1A2A1A',
  '#1C2E1A', '#0D4F6C', '#0C1E3C', '#2A1A08', '#111111', '#080808',
];

const COVER_GRADIENT_PRESETS: { from: string; to: string; dir: 'tb' | 'lr' | 'diag' }[] = [
  { from: '#1C1408', to: '#2C1E10', dir: 'diag' },
  { from: '#0D4F6C', to: '#1A7A9E', dir: 'tb' },
  { from: '#F5EEFE', to: '#FEF5F8', dir: 'diag' },
  { from: '#2A1A08', to: '#5C3A18', dir: 'tb' },
  { from: '#0A1929', to: '#1A3A5C', dir: 'lr' },
  { from: '#FBF5E8', to: '#E8D5B5', dir: 'tb' },
  { from: '#2D0A18', to: '#5A1A30', dir: 'tb' },
  { from: '#1A2A1A', to: '#3A4A3A', dir: 'lr' },
];

function CoverBackgroundPanel({
  bg, photos, uploading, lang, compact,
  onSetColor, onSetGradient, onSetPhoto, onUploadPhoto, onChangeCrop, onPositionOnPage,
}: {
  /** Mobile: the sheet hides the page, so positioning happens after closing it. */
  onPositionOnPage?: () => void;
  bg?: EditorElement | null;
  photos: string[];
  uploading: boolean;
  lang: 'sq' | 'en';
  compact?: boolean;
  onSetColor: (color: string, opts?: { live?: boolean }) => void;
  onSetGradient: (from: string, to: string, dir: 'tb' | 'lr' | 'diag', opts?: { live?: boolean }) => void;
  onSetPhoto: (url: string | null) => void;
  onUploadPhoto: (file: File) => void;
  onChangeCrop?: (patch: Partial<EditorElement>) => void;
}) {
  const mode = coverBgMode(bg);
  const [uiMode, setUiMode] = useState<CoverBgMode>(mode);
  const fileRef = useRef<HTMLInputElement>(null);
  const from = bg?.bgGradientFrom || bg?.bgColor || '#1A1A1A';
  const to = bg?.bgGradientTo || '#555555';
  const dir = bg?.bgGradientDir || 'tb';

  useEffect(() => { setUiMode(mode); }, [mode]);

  const modes: { id: CoverBgMode; label: string; Icon: typeof Palette }[] = [
    { id: 'color', label: lang === 'sq' ? 'Ngjyrë' : 'Color', Icon: Palette },
    { id: 'gradient', label: lang === 'sq' ? 'Gradient' : 'Gradient', Icon: Droplets },
    { id: 'photo', label: lang === 'sq' ? 'Foto' : 'Photo', Icon: ImageIcon },
  ];

  return (
    <div className={compact ? 'space-y-3' : 'space-y-3 px-3 pt-3 pb-2 border-b border-neutral-100'}>
      {!compact && (
        <div>
          <p className="text-[9px] uppercase tracking-widest text-neutral-500 font-semibold">
            {lang === 'sq' ? 'Sfondi i kopertinës' : 'Cover background'}
          </p>
          <p className="text-[10px] text-neutral-400 mt-0.5 leading-snug">
            {lang === 'sq'
              ? 'Ngjyrë, gradient ose foto juaj — vetëm për këtë kopertinë'
              : 'Color, gradient, or your photo — this cover only'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-neutral-100">
        {modes.map(({ id, label, Icon }) => (
          <button key={id} type="button" onClick={() => setUiMode(id)}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-[10px] text-[10px] font-semibold transition-all ${
              uiMode === id ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-700'
            }`}>
            <Icon size={12} />{label}
          </button>
        ))}
      </div>

      {uiMode === 'color' && (
        <div className="space-y-2">
          <div className="grid grid-cols-8 gap-1.5">
            {COVER_SWATCHES.map(c => {
              const active = mode === 'color' && !bg?.src && (bg?.bgColor || '').toLowerCase() === c.toLowerCase();
              return (
                <button key={c} type="button" onClick={() => onSetColor(c)} title={c}
                  className={`aspect-square rounded-md border transition-transform hover:scale-110 ${
                    active ? 'border-neutral-900 ring-1 ring-neutral-900 scale-105' : 'border-neutral-200'
                  }`}
                  style={{ background: c }} />
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-[11px] text-neutral-500">
            <span className="flex-shrink-0">{lang === 'sq' ? 'Tjetër' : 'Custom'}</span>
            <input type="color" value={bg?.bgColor || '#FFFFFF'}
              onInput={e => onSetColor((e.target as HTMLInputElement).value, { live: true })}
              onChange={e => onSetColor(e.target.value)}
              className="h-7 w-full cursor-pointer rounded-md border border-neutral-200 bg-white p-0.5" />
          </label>
        </div>
      )}

      {uiMode === 'gradient' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-4 gap-1.5">
            {COVER_GRADIENT_PRESETS.map((g, i) => {
              const cssDir = g.dir === 'lr' ? 'to right' : g.dir === 'diag' ? '135deg' : 'to bottom';
              const active = mode === 'gradient' && bg?.bgGradientFrom === g.from && bg?.bgGradientTo === g.to;
              return (
                <button key={i} type="button" onClick={() => onSetGradient(g.from, g.to, g.dir)}
                  className={`aspect-[3/4] rounded-lg border transition-transform hover:scale-105 ${
                    active ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200'
                  }`}
                  style={{ background: `linear-gradient(${cssDir}, ${g.from}, ${g.to})` }} />
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <label className="flex-1 flex flex-col gap-1 text-[9px] uppercase tracking-wider text-neutral-400">
              {lang === 'sq' ? 'Nga' : 'From'}
              <input type="color" value={from}
                onInput={e => onSetGradient((e.target as HTMLInputElement).value, to, dir, { live: true })}
                onChange={e => onSetGradient(e.target.value, to, dir)}
                className="h-8 w-full cursor-pointer rounded-md border border-neutral-200 p-0.5" />
            </label>
            <label className="flex-1 flex flex-col gap-1 text-[9px] uppercase tracking-wider text-neutral-400">
              {lang === 'sq' ? 'Te' : 'To'}
              <input type="color" value={to}
                onInput={e => onSetGradient(from, (e.target as HTMLInputElement).value, dir, { live: true })}
                onChange={e => onSetGradient(from, e.target.value, dir)}
                className="h-8 w-full cursor-pointer rounded-md border border-neutral-200 p-0.5" />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {([
              { id: 'tb' as const, label: lang === 'sq' ? 'Lart↓' : 'Vertical' },
              { id: 'lr' as const, label: lang === 'sq' ? 'Anash' : 'Horizontal' },
              { id: 'diag' as const, label: lang === 'sq' ? 'Diag.' : 'Diagonal' },
            ]).map(d => (
              <button key={d.id} type="button" onClick={() => onSetGradient(from, to, d.id)}
                className={`py-1.5 rounded-lg text-[10px] font-medium border transition-colors ${
                  dir === d.id && mode === 'gradient'
                    ? 'border-neutral-900 bg-neutral-900 text-white'
                    : 'border-neutral-200 text-neutral-600 hover:border-neutral-400'
                }`}>
                {d.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {uiMode === 'photo' && (
        <div className="space-y-2">
          <input ref={fileRef} type="file" accept={ACCEPT_SAFE_IMAGES} className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) onUploadPhoto(f);
              e.target.value = '';
            }} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
            className="w-full py-2 border-2 border-dashed border-neutral-300 rounded-xl text-[11px] text-neutral-500 hover:border-neutral-600 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60">
            {uploading ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            {lang === 'sq' ? 'Ngarko sfond' : 'Upload background'}
          </button>
          {bg?.src && (
            <>
              {onPositionOnPage && (
                <button type="button" onClick={onPositionOnPage}
                  className="w-full h-11 rounded-xl bg-neutral-900 text-white text-[13px] font-semibold">
                  {lang === 'sq' ? 'Pozicionoje dhe zmadhoje në faqe' : 'Position and zoom on page'}
                </button>
              )}
              {!onPositionOnPage && <p className="text-[10px] text-neutral-500 leading-snug">
                {lang === 'sq'
                  ? 'Tërhiq sfondin në faqe për ta pozicionuar. Rrit zoom për më shumë lëvizje.'
                  : 'Drag the background on the page to reposition. Increase zoom for more room to pan.'}
              </p>}
              {onChangeCrop && !onPositionOnPage && (
                <label className="block text-[10px] font-medium text-neutral-500">
                  {lang === 'sq' ? 'Zoom' : 'Zoom'} {Math.round((bg.cropZoom ?? 1) * 100)}%
                  <input type="range" min={100} max={300} step={5} className="w-full mt-1 accent-neutral-900"
                    value={Math.round((bg.cropZoom ?? 1) * 100)}
                    onChange={e => onChangeCrop({ cropZoom: Math.max(1, Number(e.target.value) / 100) })}
                    onPointerDown={() => { /* keep current zoom — never bump to 120% */ }}
                  />
                </label>
              )}
              <button type="button" onClick={() => onSetPhoto(null)}
                className="w-full py-1.5 text-[10px] text-neutral-500 hover:text-neutral-800 rounded-lg hover:bg-neutral-50 transition-colors">
                {lang === 'sq' ? 'Hiq foton e sfondit' : 'Remove background photo'}
              </button>
            </>
          )}
          {photos.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
              {photos.map((url, i) => {
                const active = mode === 'photo' && bg?.src === url;
                return (
                  <button key={i} type="button" onClick={() => onSetPhoto(url)}
                    className={`aspect-square rounded-lg overflow-hidden border transition-all ${
                      active ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200 hover:border-neutral-600'
                    }`}>
                    <LocalPhotoImg src={url} className="w-full h-full object-cover" />
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[10px] text-neutral-400 text-center py-2">
              {lang === 'sq' ? 'Ngarkoni një foto për sfond' : 'Upload a photo for the background'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const CoverBackgroundDock = React.forwardRef<HTMLElement, {
  side: 'left' | 'right';
  bg?: EditorElement | null;
  photos: string[];
  uploading: boolean;
  lang: 'sq' | 'en';
  onClose: () => void;
  onSetColor: (color: string, opts?: { live?: boolean }) => void;
  onSetGradient: (from: string, to: string, dir: 'tb' | 'lr' | 'diag', opts?: { live?: boolean }) => void;
  onSetPhoto: (url: string | null) => void;
  onUploadPhoto: (file: File) => void;
  onChangeCrop?: (patch: Partial<EditorElement>) => void;
}>(function CoverBackgroundDock({
  side, bg, photos, uploading, lang, onClose,
  onSetColor, onSetGradient, onSetPhoto, onUploadPhoto, onChangeCrop,
}, ref) {
  return (
    <motion.aside
      ref={ref as any}
      initial={{ opacity: 0, x: side === 'left' ? -16 : 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: side === 'left' ? -16 : 16 }}
      transition={{ duration: 0.18, ease: [0.4, 0, 0.2, 1] }}
      className={`w-[248px] flex-shrink-0 bg-white flex flex-col min-h-0 ${
        side === 'left' ? 'border-r border-neutral-200' : 'border-l border-neutral-200'
      }`}
    >
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-neutral-100 flex-shrink-0">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-neutral-800 truncate">
            {lang === 'sq' ? 'Sfondi i kopertinës' : 'Cover background'}
          </p>
          <p className="text-[10px] text-neutral-400 mt-0.5 truncate">
            {side === 'left'
              ? (lang === 'sq' ? 'Faqja majtas' : 'Left page')
              : (lang === 'sq' ? 'Faqja djathtas' : 'Right page')}
          </p>
        </div>
        <button type="button" onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-neutral-100 transition-colors flex-shrink-0" aria-label="Close">
          <X size={15} className="text-neutral-400" />
        </button>
      </div>
      <div className="overflow-y-auto flex-1 min-h-0 p-3">
        <CoverBackgroundPanel
          bg={bg}
          photos={photos}
          uploading={uploading}
          lang={lang}
          compact
          onSetColor={onSetColor}
          onSetGradient={onSetGradient}
          onSetPhoto={onSetPhoto}
          onUploadPhoto={onUploadPhoto}
          onChangeCrop={onChangeCrop}
        />
      </div>
    </motion.aside>
  );
});

function CoverBgMobileSheet({
  show, onClose, bg, photos, uploading, lang,
  onSetColor, onSetGradient, onSetPhoto, onUploadPhoto, onChangeCrop, onPositionOnPage,
}: {
  show: boolean;
  onPositionOnPage: () => void;
  onClose: () => void;
  bg?: EditorElement | null;
  photos: string[];
  uploading: boolean;
  lang: 'sq' | 'en';
  onSetColor: (color: string, opts?: { live?: boolean }) => void;
  onSetGradient: (from: string, to: string, dir: 'tb' | 'lr' | 'diag', opts?: { live?: boolean }) => void;
  onSetPhoto: (url: string | null) => void;
  onUploadPhoto: (file: File) => void;
  onChangeCrop?: (patch: Partial<EditorElement>) => void;
}) {
  return (
    <AnimatePresence>
      {show && <>
        <motion.div key="cover-bg-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-40" style={{ background: 'rgba(0,0,0,0.42)' }} onClick={onClose} />
        <motion.div key="cover-bg-sheet"
          initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 34, stiffness: 400 }}
          className="fixed bottom-0 left-0 right-0 z-50 bg-white rounded-t-2xl flex flex-col"
          style={{ maxHeight: '72vh' }}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-100 flex-shrink-0">
            <span className="text-sm font-semibold text-neutral-900">
              {lang === 'sq' ? 'Sfondi i kopertinës' : 'Cover background'}
            </span>
            <button type="button" onClick={onClose} aria-label="Close">
              <X size={18} className="text-neutral-400" />
            </button>
          </div>
          <div className="overflow-y-auto flex-1 p-4">
            <CoverBackgroundPanel
              bg={bg}
              photos={photos}
              uploading={uploading}
              lang={lang}
              compact
              onSetColor={onSetColor}
              onSetGradient={onSetGradient}
              onSetPhoto={onSetPhoto}
              onUploadPhoto={onUploadPhoto}
              onChangeCrop={onChangeCrop}
              onPositionOnPage={onPositionOnPage}
            />
          </div>
        </motion.div>
      </>}
    </AnimatePresence>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Designs Panel
// ─────────────────────────────────────────────────────────────────────────────

function DesignsPanel({onApply, lang, designs}: {
  onApply: (d: DesignDef) => void;
  lang: 'sq' | 'en';
  designs: DesignDef[];
}) {
  const categories = useMemo(() => [...new Set(designs.map(d => d.category))], [designs]);
  return (
    <div className="overflow-y-auto flex-1 flex flex-col min-h-0">
      <p className="text-[9px] uppercase tracking-widest text-neutral-400 px-3 pt-2 pb-1">
        {lang === 'sq'
          ? 'Kliko një stil — ndryshon vetëm pjesët e jashtme'
          : 'Click a style — changes outer covers only'}
      </p>
      {categories.map(cat => (
        <div key={cat} className="px-3 pb-4">
          <p className="text-[9px] uppercase tracking-widest text-neutral-500 font-semibold mb-2.5 mt-2">
            {(CATEGORY_LABELS[cat]?.[lang]) ?? cat}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {sortDesignsByPriority(designs.filter(d => d.category === cat)).map(d => (
              <DesignThumb key={d.id} design={d} lang={lang} onApply={() => onApply(d)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Desktop Sidebar
// ─────────────────────────────────────────────────────────────────────────────

function EditorArtGrid({
  items, lang, onAdd, cols = 3, onPicked,
}: {
  items: EditorElementAsset[];
  lang: 'sq' | 'en';
  onAdd: (url: string) => void;
  cols?: number;
  onPicked?: () => void;
}) {
  if (items.length === 0) {
    return (
      <p className="text-[11px] text-neutral-400 leading-snug py-2">
        {lang === 'sq'
          ? 'Nuk ka ende dekorime. Administratori i ngarkon nga paneli.'
          : 'No decorations yet. An admin uploads them from the dashboard.'}
      </p>
    );
  }
  return (
    <div className={`grid gap-1.5 ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {items.map(it => (
        <button
          key={it.id}
          type="button"
          title={it.name || undefined}
          onClick={() => { onAdd(it.src); onPicked?.(); }}
          draggable
          onDragStart={e => {
            e.dataTransfer.setData(ELEMENT_DRAG_MIME, it.src);
            e.dataTransfer.effectAllowed = 'copy';
          }}
          className="aspect-square rounded-lg overflow-hidden border border-neutral-200 hover:border-neutral-700 hover:scale-105 transition-all cursor-grab active:cursor-grabbing"
          style={{ background: 'repeating-conic-gradient(#F3F0EA 0% 25%, #FAF8F4 0% 50%) 50% / 12px 12px' }}
        >
          <img
            src={previewImageSrc(it.src, 240)}
            alt={it.name || ''}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-contain p-1 pointer-events-none"
            draggable={false}
          />
        </button>
      ))}
    </div>
  );
}

function Sidebar({tab,onTab,photos,onUpload,uploading,onAddPhoto,onAddText,onAddSticker,editorElements,onLayout,onApplyDesign,selectedId,onDelete,lang,designs,layouts,showDesigns,photosOnCover}: {
  tab:SideTab; onTab:(t:SideTab)=>void; photos:string[]; onUpload:(f:File|File[])=>void; uploading:boolean;
  onAddPhoto:(url:string)=>void; onAddText:(s?:{fontSize?:number;fontStyle?:string;align?:'left'|'center'|'right'})=>void;
  onAddSticker:(url:string)=>void; editorElements: EditorElementAsset[];
  onLayout:(id:string)=>void;
  onApplyDesign:(d:DesignDef)=>void; selectedId:string|null; onDelete:(id?: string)=>void; lang:'sq'|'en';
  designs: DesignDef[];
  layouts: LayoutDef[];
  /** Designs apply to outer covers only — hide on inner pages. */
  showDesigns?: boolean;
  /** True on front/back cover — free photo placement allowed. */
  photosOnCover?: boolean;
}) {
  const fileRef=useRef<HTMLInputElement>(null);
  const tabs = ([
    ...(showDesigns ? [{id:'designs' as const, Icon:Wand2, label:lang==='sq'?'Dizajne':'Designs'}] : []),
    {id:'layouts' as const, Icon:LayoutTemplate, label:lang==='sq'?'Paraqitje':'Layout'},
    {id:'photos' as const, Icon:ImageIcon, label:lang==='sq'?'Foto':'Photos'},
    {id:'text' as const, Icon:Type, label:lang==='sq'?'Tekst / Art':'Text / Art'},
  ]);
  return (
    <div className="w-64 flex-shrink-0 bg-white border-r border-neutral-200 flex flex-col h-full">
      <div className={`grid border-b border-neutral-100 flex-shrink-0 ${showDesigns ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {tabs.map(({id,Icon,label})=>(
          <button key={id} onClick={()=>onTab(id)}
            className={`flex flex-col items-center gap-1 py-2.5 text-[9px] font-semibold transition-colors border-b-2 ${tab===id?'text-neutral-900 border-neutral-900':'text-neutral-400 border-transparent hover:text-neutral-600'}`}>
            <Icon size={15}/>{label}
          </button>
        ))}
      </div>
      <div className="flex flex-col flex-1 overflow-hidden min-h-0">
        {showDesigns && tab==='designs' && <DesignsPanel onApply={onApplyDesign} lang={lang} designs={designs}/>}
        {tab==='layouts' && (
          <div className="overflow-y-auto flex-1 p-3">
            <p className="text-[9px] uppercase tracking-widest text-neutral-400 mb-3">
              {lang==='sq'
                ? 'Apliko në faqen aktive — fotot në kuadratë; teksti/ikonat lirisht'
                : 'Apply to the active page — photos in slots; text/icons freely'}
            </p>
            {[...new Set(layouts.map(l=>l.category))].map(cat=>(
              <div key={cat} className="pb-4">
                <p className="text-[9px] uppercase tracking-widest text-neutral-500 font-semibold mb-2.5">
                  {(LAYOUT_CATEGORY_LABELS[cat]?.[lang]) ?? cat}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {layouts.filter(l=>l.category===cat).map(l=>(
                    <button key={l.id} onClick={()=>onLayout(l.id)}
                      className="flex flex-col items-center gap-1.5 p-2 rounded-xl border border-neutral-200 hover:border-neutral-700 hover:bg-neutral-50 transition-all group outline-none">
                      <LayoutThumb zones={l.zones}/>
                      <span className="text-[9px] text-neutral-400 group-hover:text-neutral-700 text-center leading-tight w-full">{l.label[lang]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {tab==='photos' && (
          <div className="overflow-y-auto flex-1 p-3 space-y-3"
            onDragOver={e=>{
              if (!dataTransferHasImageFiles(e.dataTransfer)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect='copy';
            }}
            onDrop={e=>{
              if (!dataTransferHasImageFiles(e.dataTransfer)) return;
              e.preventDefault();
              const files=imageFilesFromDataTransfer(e.dataTransfer);
              if (files.length) onUpload(files);
            }}>
            <input ref={fileRef} type="file" accept={ACCEPT_SAFE_IMAGES} multiple className="hidden"
              onChange={e=>{const files=Array.from(e.target.files||[]); e.target.value=''; if(files.length) onUpload(files);}}/>
            <button onClick={()=>fileRef.current?.click()} disabled={uploading}
              className="w-full py-2.5 border-2 border-dashed border-neutral-300 rounded-xl text-xs text-neutral-500 hover:border-neutral-600 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60">
              {uploading?<Loader2 size={13} className="animate-spin"/>:<Plus size={13}/>}
              {lang==='sq'?'Shto foto · ose tërhiq këtu':'Add photos · or drop here'}
            </button>
            <p className="text-[10px] text-neutral-400 leading-snug">
              {photosOnCover
                ? (lang==='sq'
                  ? 'Kliko për të shtuar foton në kopertinë — lëviz dhe ndrysho madhësinë lirisht.'
                  : 'Tap to place on the cover — move and resize freely.')
                : (lang==='sq'
                  ? 'Fotot shkojnë vetëm në kuadratë paraqitjeje. Teksti dhe ikonat — lirisht.'
                  : 'Photos go only in layout slots. Text and icons can be placed freely.')}
            </p>
            {photos.length===0 ? (
              <div className="text-center py-8 text-neutral-300">
                <Camera size={26} className="mx-auto mb-1.5"/><p className="text-[11px]">{lang==='sq'?'Ende pa foto':'No photos yet'}</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {photos.map((url,i)=>(
                  <button key={url || i} onClick={()=>onAddPhoto(url)}
                    draggable
                    onDragStart={e=>{
                      e.dataTransfer.setData(PHOTO_DRAG_MIME, url);
                      e.dataTransfer.setData('text/uri-list', url);
                      e.dataTransfer.setData('text/plain', url);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="aspect-square rounded-lg overflow-hidden border border-neutral-200 hover:border-neutral-700 hover:scale-105 transition-all cursor-grab active:cursor-grabbing">
                      <LocalPhotoImg src={url} className="w-full h-full object-cover pointer-events-none" draggable={false}/>
                  </button>
                ))}
              </div>
            )}
            {photos.length > 0 && (
              <p className="text-[9px] text-neutral-400 leading-snug px-0.5 pt-1">
                {lang==='sq'
                  ? 'Fotot rrinë në këtë pajisje derisa të porosisësh.'
                  : 'Photos stay on this device until you place an order.'}
              </p>
            )}
          </div>
        )}
        {tab==='text' && (
          <div className="overflow-y-auto flex-1 p-3 space-y-2">
            <p className="text-[9px] uppercase tracking-widest text-neutral-400 mb-2.5">{lang==='sq'?'Shto tekst':'Add text block'}</p>
            {([
              {lbl:lang==='sq'?'Titull':'Title',      size:36, fs:'bold',   al:'center' as const, desc:lang==='sq'?'36px · trashë':'36px · bold'},
              {lbl:lang==='sq'?'Nëntitull':'Subtitle', size:22, fs:'italic', al:'center' as const, desc:lang==='sq'?'22px · kursiv':'22px · italic'},
              {lbl:lang==='sq'?'Paragraf':'Body',      size:16, fs:'normal', al:'left'   as const, desc:lang==='sq'?'16px · normal':'16px · normal'},
              {lbl:lang==='sq'?'Titull i vogël':'Caption',size:11,fs:'normal',al:'center' as const, desc:lang==='sq'?'11px · i vogël':'11px · small'},
            ]).map(t=>(
              <button key={t.lbl} onClick={()=>onAddText({fontSize:t.size,fontStyle:t.fs,align:t.al})}
                className="w-full flex items-center gap-3 px-3 py-2.5 border border-neutral-200 rounded-xl hover:border-neutral-800 hover:bg-neutral-50 transition-all group">
                <span className="text-neutral-800 w-10 text-center leading-none flex-shrink-0"
                  style={{fontSize:Math.min(t.size,26),fontStyle:t.fs==='italic'?'italic':'normal',fontWeight:t.fs==='bold'?'bold':'normal',fontFamily:'Georgia, serif'}}>
                  Aa
                </span>
                <div className="text-left min-w-0">
                  <p className="text-[11px] font-semibold text-neutral-700 group-hover:text-neutral-900">{t.lbl}</p>
                  <p className="text-[9px] text-neutral-400 mt-0.5">{t.desc}</p>
                </div>
              </button>
            ))}
            <p className="text-[9px] uppercase tracking-widest text-neutral-400 pt-3 mb-2.5 flex items-center gap-1.5">
              <Sticker size={11}/>{lang==='sq'?'Elemente':'Elements'}
            </p>
            <EditorArtGrid items={editorElements} lang={lang} onAdd={onAddSticker}/>
          </div>
        )}
      </div>
      {selectedId && (
        <div className="px-3 py-2.5 border-t border-neutral-100 flex-shrink-0">
          <button onClick={() => onDelete()}
            className="w-full py-2 flex items-center justify-center gap-1.5 text-red-500 hover:bg-red-50 rounded-xl text-xs font-medium transition-colors">
            <Trash2 size={13}/>{lang==='sq'?'Fshi elementin':'Delete element'}
          </button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Mobile Bottom Sheet
// ─────────────────────────────────────────────────────────────────────────────

function MobileSheet({tab,show,onClose,photos,onUpload,uploading,onAddPhoto,onLayout,onAddText,onAddSticker,editorElements,onApplyDesign,lang,designs,layouts,showDesigns,photosOnCover}: {
  tab:SideTab; show:boolean; onClose:()=>void; photos:string[]; onUpload:(f:File|File[])=>void; uploading:boolean;
  onAddPhoto:(url:string)=>void; onLayout:(id:string)=>void; onAddText:(s?:{fontSize?:number;fontStyle?:string;align?:'left'|'center'|'right'})=>void;
  onAddSticker:(url:string)=>void; editorElements: EditorElementAsset[];
  onApplyDesign:(d:DesignDef)=>void; lang:'sq'|'en';
  designs: DesignDef[];
  layouts: LayoutDef[];
  showDesigns?: boolean;
  photosOnCover?: boolean;
}) {
  const fileRef=useRef<HTMLInputElement>(null);
  const sheetTitle =
    tab==='designs'  ? (lang==='sq'?'Dizajne':'Designs')   :
    tab==='layouts'  ? (lang==='sq'?'Paraqitje':'Layouts') :
    tab==='photos'   ? (lang==='sq'?'Foto':'Photos')       :
    (lang==='sq'?'Tekst / Art':'Text / Art');
  return (
    <AnimatePresence>
      {show && <>
        <div className="fixed inset-0 z-40" style={{background:'rgba(0,0,0,0.42)'}} onClick={onClose}/>
        <motion.div initial={{y:'100%'}} animate={{y:0}} exit={{y:'100%'}}
          transition={{type:'spring',damping:34,stiffness:400}}
          className="fixed bottom-0 left-0 right-0 z-50 bg-white rounded-t-2xl flex flex-col" style={{maxHeight:'72vh'}}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-100 flex-shrink-0">
            <span className="text-sm font-semibold capitalize">{sheetTitle}</span>
            <button onClick={onClose}><X size={18} className="text-neutral-400"/></button>
          </div>
          <div className="overflow-y-auto flex-1 p-4">
            {showDesigns && tab==='designs' && (
              <div className="space-y-4">
                <p className="text-[10px] text-neutral-400 leading-snug">
                  {lang === 'sq'
                    ? 'Kliko një stil — ndryshon vetëm pjesët e jashtme. Faqet e brendshme mbeten siç janë.'
                    : 'Click a style — changes outer covers only. Inside pages stay the same.'}
                </p>
                {[...new Set(designs.map(d=>d.category))].map(cat=>(
                  <div key={cat}>
                    <p className="text-[9px] uppercase tracking-widest text-neutral-400 font-semibold mb-2">
                      {(CATEGORY_LABELS[cat]?.[lang]) ?? cat}
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      {designs.filter(d=>d.category===cat).map(d=>(
                        <DesignThumb
                          key={d.id}
                          design={d}
                          lang={lang}
                          width={140}
                          height={187}
                          onApply={()=>{ onApplyDesign(d); onClose(); }}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {tab==='layouts' && (
              <div className="space-y-4">
                {[...new Set(layouts.map(l=>l.category))].map(cat=>(
                  <div key={cat}>
                    <p className="text-[9px] uppercase tracking-widest text-neutral-400 font-semibold mb-2">
                      {(LAYOUT_CATEGORY_LABELS[cat]?.[lang]) ?? cat}
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {layouts.filter(l=>l.category===cat).map(l=>(
                        <button key={l.id} onClick={()=>{onLayout(l.id);onClose();}}
                          className="flex flex-col items-center gap-1.5 p-2 rounded-xl border border-neutral-200 hover:border-neutral-700 hover:bg-neutral-50 transition-all outline-none">
                          <LayoutThumb zones={l.zones}/>
                          <span className="text-[9px] text-neutral-500 text-center leading-tight w-full">{l.label[lang]}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {tab==='photos' && (
              <div className="space-y-3"
                onDragOver={e=>{
                  if (!dataTransferHasImageFiles(e.dataTransfer)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect='copy';
                }}
                onDrop={e=>{
                  if (!dataTransferHasImageFiles(e.dataTransfer)) return;
                  e.preventDefault();
                  const files=imageFilesFromDataTransfer(e.dataTransfer);
                  if (files.length) onUpload(files);
                }}>
                <input ref={fileRef} type="file" accept={ACCEPT_SAFE_IMAGES} multiple className="hidden"
                  onChange={e=>{const files=Array.from(e.target.files||[]); e.target.value=''; if(files.length) onUpload(files);}}/>
                <button onClick={()=>fileRef.current?.click()} disabled={uploading}
                  className="w-full py-3 border-2 border-dashed border-neutral-300 rounded-xl text-sm flex items-center justify-center gap-2 text-neutral-500 disabled:opacity-60">
                  {uploading?<Loader2 size={15} className="animate-spin"/>:<Plus size={15}/>}
                  {lang==='sq'?'Shto foto · ose tërhiq këtu':'Add photos · or drop here'}
                </button>
                <p className="text-[11px] text-neutral-400 leading-snug px-0.5">
                  {photosOnCover
                    ? (lang==='sq'
                      ? 'Trokit për ta vendosur në kopertinë — lëviz dhe ndrysho madhësinë lirisht.'
                      : 'Tap to place on the cover — move and resize freely.')
                    : (lang==='sq'
                      ? 'Fotot shkojnë vetëm në kuadratë paraqitjeje. Teksti dhe ikonat — lirisht.'
                      : 'Photos go only in layout slots. Text and icons can be placed freely.')}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {photos.map((url,i)=>(
                    <button key={i} onClick={()=>{onAddPhoto(url);onClose();}}
                      draggable
                      onDragStart={e=>{
                        e.dataTransfer.setData(PHOTO_DRAG_MIME, url);
                        e.dataTransfer.setData('text/uri-list', url);
                        e.dataTransfer.setData('text/plain', url);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      className="aspect-square rounded-xl overflow-hidden border border-neutral-200 cursor-grab active:cursor-grabbing">
                      <LocalPhotoImg src={url} className="w-full h-full object-cover pointer-events-none" draggable={false}/>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {tab==='text' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  {([
                    {lbl:lang==='sq'?'Titull':'Title',       size:36, fs:'bold',   al:'center' as const},
                    {lbl:lang==='sq'?'Nëntitull':'Subtitle', size:22, fs:'italic', al:'center' as const},
                    {lbl:lang==='sq'?'Paragraf':'Body',      size:16, fs:'normal', al:'left'   as const},
                    {lbl:lang==='sq'?'Epigraf':'Caption',    size:11, fs:'normal', al:'center' as const},
                  ]).map(t=>(
                    <button key={t.lbl} onClick={()=>{onAddText({fontSize:t.size,fontStyle:t.fs,align:t.al});onClose();}}
                      className="flex flex-col items-center gap-1.5 px-2 py-3 border border-neutral-200 rounded-xl active:bg-neutral-50 transition-all">
                      <span className="text-neutral-800"
                        style={{fontSize:Math.min(t.size,28),fontStyle:t.fs==='italic'?'italic':'normal',fontWeight:t.fs==='bold'?'bold':'normal',fontFamily:'Georgia, serif',lineHeight:1}}>Aa</span>
                      <span className="text-[10px] text-neutral-500 font-medium">{t.lbl}</span>
                    </button>
                  ))}
                </div>
                <div>
                  <p className="text-[9px] uppercase tracking-widest text-neutral-400 mb-2">{lang==='sq'?'Elemente':'Elements'}</p>
                  <EditorArtGrid items={editorElements} lang={lang} onAdd={onAddSticker} cols={3} onPicked={onClose}/>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </>}
    </AnimatePresence>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Order Modal
// ─────────────────────────────────────────────────────────────────────────────

/** The order is already saved here, so quietly ride out short network drops. */
async function fetchWhatsAppLink(orderId:number,lang:'sq'|'en'):Promise<string>{
  for (let attempt=1;;attempt++) {
    try {
      const res=await authFetch(`/api/orders/${orderId}/whatsapp?lang=${lang}`);
      if (!res.ok) throw new Error(`WhatsApp link failed (${res.status})`);
      const {url}=await res.json() as {url?:string};
      if (!url) throw new Error('WhatsApp link missing');
      return url;
    } catch(err) {
      if (attempt>=3) throw err;
      await new Promise(r=>setTimeout(r,500*attempt));
    }
  }
}

function OrderModal({project,onClose,lang,flushSave,prepareForPrint,bookSize,fallbackPricing}: {
  project:any; onClose:()=>void; lang:'sq'|'en';
  flushSave?:()=>Promise<void>;
  /** Upload device-local photos to the server and rewrite page srcs for PDF. */
  prepareForPrint?: (onProgress?: (done: number, total: number) => void) => Promise<void>;
  bookSize?: { priceBase?: number; minPages?: number; pricePerExtraSpread?: number } | null;
  fallbackPricing?: { basePriceLek?: number; minPages?: number; extraSpreadPriceLek?: number } | null;
}) {
  const createOrder=useCreateOrder();
  const queryClient=useQueryClient();
  const [st,setSt]=useState<'idle'|'loading'|'done'|'error'>('idle');
  const [errMsg,setErrMsg]=useState<string>('');
  const [uploadProgress,setUploadProgress]=useState<{done:number;total:number}|null>(null);
  /** Tappable WhatsApp URL — browsers often block auto-open after long uploads. */
  const [waUrl,setWaUrl]=useState<string|null>(null);
  const [waOpened,setWaOpened]=useState(false);
  const [orderId,setOrderId]=useState<number|null>(null);
  /** Set once the order exists: a retry then only fetches the WhatsApp link. */
  const savedOrderId=useRef<number|null>(null);
  const goLock=useRef(false);
  const busy = st === 'loading';

  const priceBreakdown = useMemo(() => {
    const fromPages = Array.isArray(project?.pages)
      ? project.pages.filter((p: any) => p?.pageType === 'inner').length
      : 0;
    const innerPages = fromPages || Number(project?.pageCount) || 30;
    const base = Number(bookSize?.priceBase)
      || Number(fallbackPricing?.basePriceLek)
      || 3000;
    const minPages = Number(bookSize?.minPages)
      || Number(fallbackPricing?.minPages)
      || 30;
    const perExtra = Number(bookSize?.pricePerExtraSpread)
      || Number(fallbackPricing?.extraSpreadPriceLek)
      || 50;
    return albumPriceBreakdown(innerPages, base, minPages, perExtra);
  }, [project, bookSize, fallbackPricing]);

  // Stay on this page while photos upload — no blank tab, no dismiss, warn on leave.
  useEffect(() => {
    if (!busy) return;
    const blockUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const blockKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', blockUnload);
    window.addEventListener('keydown', blockKey, true);
    return () => {
      window.removeEventListener('beforeunload', blockUnload);
      window.removeEventListener('keydown', blockKey, true);
    };
  }, [busy]);

  // Auto-open WhatsApp as soon as the order and WhatsApp URL are ready.
  // Uses location.assign on mobile (and when desktop popups are blocked) so
  // browsers don't silently drop it after photo uploads.
  useEffect(() => {
    if (st !== 'done' || !waUrl || waOpened) return;
    setWaOpened(true);
    openWhatsAppUrl(waUrl);
  }, [st, waUrl, waOpened]);

  const go=async()=>{
    if (goLock.current) return;
    goLock.current=true;
    setSt('loading');
    setErrMsg('');
    setWaUrl(null);
    setWaOpened(false);
    setOrderId(null);
    setUploadProgress(null);
    try{
      if (savedOrderId.current==null) {
        // Stay in this modal — never open a blank WhatsApp tab first. After a long
        // upload the browser blocks popups; we open the real link only once ready.
        if (flushSave) await flushSave();
        if (prepareForPrint) {
          await prepareForPrint((done, total) => setUploadProgress({ done, total }));
        }
        if (flushSave) await flushSave();

        setUploadProgress(null);
        let newId: number|undefined;
        try {
          const o=await createOrder.mutateAsync({data:{projectId:project.id}});
          newId=(o as any)?.id;
        } catch(err:any) {
          // The order went through earlier but its reply was lost: carry on with it.
          if (err?.data?.code!=='ALREADY_ORDERED' || !err?.data?.orderId) throw err;
          newId=Number(err.data.orderId);
        }
        if (!newId) throw new Error('Order created but no id returned');
        savedOrderId.current=newId;

        // Keep project lists / album status in sync for this client immediately.
        void queryClient.invalidateQueries({queryKey:getGetProjectQueryKey(project.id)});
        void queryClient.invalidateQueries({queryKey:getListProjectsQueryKey()});
        void queryClient.invalidateQueries({queryKey:['/api/orders']});
      }
      const id=savedOrderId.current;

      const url=await fetchWhatsAppLink(id,lang);
      setWaUrl(url);
      setOrderId(id);
      setSt('done');
    }catch(e:any){
      const status=e?.status;
      const emptyPages=Array.isArray(e?.data?.emptyPages)?e.data.emptyPages as number[]:null;
      const apiErr=typeof e?.data?.error==='string'?e.data.error:null;
      let msg:string;
      if (savedOrderId.current!=null) {
        msg = lang==='sq'
          ? 'Porosia u ruajt, por WhatsApp nuk u hap. Provo përsëri për ta dërguar mesazhin.'
          : 'Your order is saved, but WhatsApp did not open. Try again to send the message.';
      } else if (e instanceof MissingLocalPhotosError || e?.code === 'MISSING_LOCAL_PHOTOS') {
        const ids = Array.isArray(e?.ids) ? e.ids as string[] : [];
        const short = ids.slice(0, 3).map((id: string) => id.slice(0, 8)).join(', ');
        msg = lang==='sq'
          ? `Mungon një foto në këtë pajisje${short ? ` (${short}…)` : ''}. Shtoje përsëri këtu — fotot ruhen vetëm në telefonin/kompjuterin ku u ndërtua albumi.`
          : `Photo missing on this device${short ? ` (${short}…)` : ''}. Re-add it here — photos stay on the device where you built the album.`;
      } else if (emptyPages && emptyPages.length>0) {
        msg = lang==='sq'
          ? (emptyPages.length===1
              ? `Faqja ${emptyPages[0]} është ende bosh. Shto foto ose tekst përpara se të porosisësh.`
              : `Faqet ${emptyPages.join(', ')} janë ende bosh. Shto foto ose tekst përpara se të porosisësh.`)
          : (emptyPages.length===1
              ? `Page ${emptyPages[0]} is still empty. Add a photo or text before ordering.`
              : `Pages ${emptyPages.join(', ')} are still empty. Add photos or text before ordering.`);
      } else {
        msg=apiErr
          || (typeof e?.message==='string'?e.message:null)
          || (lang==='sq'?'Ndodhi një gabim.':'An error occurred.');
      }
      setErrMsg(status===429
        ? (lang==='sq'?'Shumë kërkesa — provo përsëri pas pak.':'Too many requests — try again shortly.')
        : msg);
      setSt('error');
      setUploadProgress(null);
    } finally {
      goLock.current=false;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center"
      style={{background:'rgba(0,0,0,0.55)'}}
      onClick={busy ? (e) => e.stopPropagation() : undefined}
    >
      <motion.div initial={{y:60,opacity:0}} animate={{y:0,opacity:1}} exit={{y:60,opacity:0}}
        className="bg-white w-full md:max-w-sm md:rounded-2xl rounded-t-2xl p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between mb-5">
          <h3 className="font-serif text-lg font-medium">{lang==='sq'?'Konfirmo Porosinë':'Confirm Order'}</h3>
          {!busy && (
            <button type="button" onClick={onClose} aria-label="Close">
              <X size={18} className="text-neutral-400"/>
            </button>
          )}
        </div>
        <div className="bg-neutral-50 rounded-xl p-4 mb-5 space-y-2.5 text-sm">
          <div className="flex justify-between">
            <span className="text-neutral-400">Album</span>
            <span className="font-medium text-neutral-800 text-right max-w-[60%] truncate">{project.title||'My Album'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-400">{lang==='sq'?'Faqe':'Pages'}</span>
            <span className="font-medium text-neutral-800">{priceBreakdown.innerPages}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-400">{lang==='sq'?'Çmimi bazë':'Base price'}</span>
            <span className="font-medium text-neutral-800">{priceBreakdown.basePriceLek.toLocaleString()} LEK</span>
          </div>
          {priceBreakdown.extraPages > 0 && (
            <div className="flex justify-between">
              <span className="text-neutral-400">
                {lang==='sq'
                  ? `+${priceBreakdown.extraPages} faqe × ${priceBreakdown.pricePerExtraPageLek}`
                  : `+${priceBreakdown.extraPages} pages × ${priceBreakdown.pricePerExtraPageLek}`}
              </span>
              <span className="font-medium text-neutral-800">{priceBreakdown.extraTotalLek.toLocaleString()} LEK</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-neutral-400">{lang==='sq'?'Dërgesa':'Delivery'}</span>
            <span className="font-medium text-neutral-800">{lang==='sq'?'10–16 ditë pune':'10–16 working days'}</span>
          </div>
          <div className="pt-2 mt-1 border-t border-neutral-200 flex justify-between items-baseline gap-3">
            <span className="text-neutral-700 font-semibold text-[13px]">
              {lang==='sq'?'Paguaj me dorëzim':'Pay on delivery'}
            </span>
            <span className="font-semibold text-neutral-900 text-base tabular-nums">
              {priceBreakdown.totalPriceLek.toLocaleString()} LEK
            </span>
          </div>
        </div>
        {st==='done'?(
          <div className="text-center py-3 space-y-3">
            <div className="w-11 h-11 rounded-full bg-green-100 flex items-center justify-center mx-auto"><Check size={22} className="text-green-600"/></div>
            <p className="font-medium text-green-700 text-sm">
              {lang==='sq'?'Porosia u ruajt — dërgoje në WhatsApp':'Order saved — send it on WhatsApp'}
            </p>
            <p className="text-xs text-neutral-500 leading-relaxed px-1">
              {waOpened
                ? (lang==='sq'
                    ? 'Nëse WhatsApp nuk u hap, prek butonin e gjelbër më poshtë.'
                    : 'If WhatsApp did not open, tap the green button below.')
                : (lang==='sq'
                    ? 'Hapi i fundit: prek butonin e gjelbër për të dërguar mesazhin e porosisë në WhatsApp. Pa këtë hap studioja nuk e sheh porosinë tënde.'
                    : 'Last step: tap the green button to send your order message on WhatsApp. Without this, the studio won’t see your request.')}
            </p>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  setWaOpened(true);
                  if (orderId != null) {
                    void fetch('/api/analytics/track',{
                      method:'POST',
                      headers:{'Content-Type':'application/json'},
                      body:JSON.stringify({event:'wp_click',path:`/orders/${orderId}`}),
                    }).catch(()=>{});
                  }
                }}
                className="w-full py-3.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 text-white shadow-md"
                style={{background:'#25D366'}}
              >
                <span>📱</span>
                <span>{lang==='sq'?'Dërgo në WhatsApp':'Send on WhatsApp'}</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="mt-1 px-6 py-2 text-neutral-400 hover:text-neutral-600 text-xs underline underline-offset-2"
            >
              {waOpened
                ? (lang==='sq'?'Mbyll':'Close')
                : (lang==='sq'?'Mbyll pa dërguar':'Close without sending')}
            </button>
          </div>
        ):st==='error'?(
          <div className="text-center py-2 space-y-3">
            <p className="text-red-500 text-sm leading-relaxed">{errMsg||(lang==='sq'?'Ndodhi një gabim.':'An error occurred.')}</p>
            <button type="button" onClick={go} className="px-5 py-2 rounded-full text-sm bg-neutral-900 text-white">
              {lang==='sq'?'Provo përsëri':'Try again'}
            </button>
            <button type="button" onClick={onClose} className="block mx-auto text-xs text-neutral-400 underline">
              {lang==='sq'?'Mbyll':'Close'}
            </button>
          </div>
        ):(
          <>
            <button type="button" onClick={go} disabled={busy}
              className="w-full py-3.5 rounded-xl font-medium text-sm flex items-center justify-center gap-2 text-white disabled:opacity-60"
              style={{background:'#25D366'}}>
              {busy?<Loader2 size={18} className="animate-spin"/>:<span>📱</span>}
              <span>
                {busy
                  ? (lang==='sq'?'Duke përgatitur…':'Preparing…')
                  : (lang==='sq'?'Porosit via WhatsApp':'Order via WhatsApp')}
              </span>
            </button>
            {busy && (
              <div className="mt-3 space-y-2">
                <p className="text-[11px] text-neutral-500 text-center leading-relaxed">
                  {uploadProgress && uploadProgress.total > 0
                    ? (lang==='sq'
                        ? `Duke ngarkuar fotot ${uploadProgress.done}/${uploadProgress.total}… Mos e mbyllni këtë faqe.`
                        : `Uploading photos ${uploadProgress.done}/${uploadProgress.total}… Keep this page open.`)
                    : (lang==='sq'
                        ? 'Ju lutem prisni — po përgatitim porosinë. Mos e mbyllni këtë faqe.'
                        : 'Please wait — preparing your order. Keep this page open.')}
                </p>
                {uploadProgress && uploadProgress.total > 0 && (
                  <div className="h-1.5 rounded-full bg-neutral-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.round((uploadProgress.done / uploadProgress.total) * 100)}%`,
                        background: '#25D366',
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </motion.div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Editor
// ─────────────────────────────────────────────────────────────────────────────

export default function Editor() {
  const [,params]=useRoute('/editor/:id');
  const projectId=Number(params?.id);
  const {lang,t}=useLanguage();
  const {getToken,isLoading:authLoading,isAuthenticated}=useAuth();
  const queryClient=useQueryClient();

  // Wait for the access-token refresh (or login) before fetching — otherwise the
  // first /projects/:id call goes out without a Bearer header, 401s, and the
  // editor sticks on a dead error state until a full page reload.
  const projectQueryEnabled=!!projectId&&!isNaN(projectId)&&!authLoading&&isAuthenticated;
  const {data:project,isLoading,isError,refetch:refetchProject}=useGetProject(projectId,{query:{queryKey:getGetProjectQueryKey(projectId),enabled:projectQueryEnabled}});
  const {data:bookSizes}=useListBookSizes();
  const {data:dbLayouts}=useListLayouts();
  const editorLayouts=useMemo(()=>mergeEditorLayouts(dbLayouts as any),[dbLayouts]);
  // The project's real book size determines the logical canvas height
  // (DESIGN_W stays fixed across all book sizes — see getCanvasHeight).
  // Falls back to the 3:4 reference height until book sizes/project load.
  const bookSize=useMemo(()=>(bookSizes as any[]|undefined)?.find(s=>s.id===project?.bookSizeId),[bookSizes,project?.bookSizeId]);
  const canvasH=useMemo(()=>getCanvasHeight(
    bookSize?.widthCm!==undefined?Number(bookSize.widthCm):undefined,
    bookSize?.heightCm!==undefined?Number(bookSize.heightCm):undefined,
  ),[bookSize]);

  // Flush pending cover/page edits before the list refetches — otherwise
  // leaving right after applying a design can show a blank/stale cover on
  // "Projektet e mia" while the editor still looks correct.
  const flushSaveRef=useRef<()=>Promise<void>>(async()=>{});
  useEffect(()=>{
    return ()=>{
      void (async()=>{
        try { await flushSaveRef.current(); } catch { /* leave-path best effort */ }
        queryClient.invalidateQueries({queryKey:getListProjectsQueryKey()});
      })();
    };
  },[queryClient]);
  const spreads=useMemo(()=>buildSpreads(project?.pages||[],lang),[project?.pages,lang]);
  const isOrdered = project?.status === 'ordered';

  const [spreadIdx,setSpreadIdx]=useState(0);
  const currentSpread=spreads[spreadIdx];

  const [pagesContent,setPagesContent]=useState<Record<number,EditorElement[]>>({});
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [activeSide,setActiveSide]=useState<'left'|'right'>('right');
  const [tab,setTab]=useState<SideTab>('designs');
  const [photos,setPhotos]=useState<string[]>([]);
  const [uploading,setUploading]=useState(false);
  const [showOrder,setShowOrder]=useState(false);
  const [emptyPagesWarn,setEmptyPagesWarn]=useState<number[]>([]);
  const [show3D,setShow3D]=useState(false);
  const [showSheet,setShowSheet]=useState(false);
  const [layoutGateOpen,setLayoutGateOpen]=useState(false);
  const [addingSpread,setAddingSpread]=useState(false);
  const [pickerOpen,setPickerOpen]=useState(false);
  const [saveStatus,setSaveStatus]=useState<'saved'|'saving'|'unsaved'>('saved');
  const [designToast,setDesignToast]=useState<string|null>(null);
  const [pendingDesign,setPendingDesign]=useState<DesignDef|null>(null);

  // Webfonts start in main.tsx; keep a subscribe here so first paint after
  // navigation still remounts Konva text once faces are ready.
  useEditorFontsReady();
  useEffect(() => { void ensureEditorFonts(); }, []);

  const shapeRefs=useRef<Record<string,any>>({});
  const canvasRef=useRef<HTMLDivElement>(null);
  const headerSwipeRef=useRef<{y:number}|null>(null);
  const [headerCollapsed,setHeaderCollapsed]=useState(false);
  const saveTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const dirtyPages=useRef(new Set<number>());
  // Stable ref so the keyboard handler can call undo without it being in deps
  // (undo is defined later in the file, after triggerSave).
  const undoRef=useRef<()=>void>(()=>{});
  const autoAppliedRef=useRef(false);

  // ── Undo history ────────────────────────────────────────────────────────────
  const MAX_HISTORY=5;
  const historyKey=`editor_undo_${projectId}`;
  const redoKey=`editor_redo_${projectId}`;
  const historyRef=useRef<Record<number,EditorElement[]>[]>([]);
  const [historyLen,setHistoryLen]=useState(0);
  // Redo stack: states popped off by undo land here so the user can step
  // forward again — cleared the moment a fresh edit is made, since that
  // invalidates the "future" the redo stack was pointing to.
  const redoRef=useRef<Record<number,EditorElement[]>[]>([]);
  const [redoLen,setRedoLen]=useState(0);
  // Mirror of pagesContent for synchronous snapshot capture (avoids reading
  // stale closure state at the time updatePage/changeEl is called).
  const liveContent=useRef<Record<number,EditorElement[]>>({});

  // Load persisted history from localStorage on first mount.
  useEffect(()=>{
    try {
      const raw=localStorage.getItem(historyKey);
      if (raw) {
        const parsed=JSON.parse(raw);
        if (Array.isArray(parsed)) { historyRef.current=parsed; setHistoryLen(parsed.length); }
      }
      const rawRedo=localStorage.getItem(redoKey);
      if (rawRedo) {
        const parsedRedo=JSON.parse(rawRedo);
        if (Array.isArray(parsedRedo)) { redoRef.current=parsedRedo; setRedoLen(parsedRedo.length); }
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[historyKey,redoKey]);

  const persistHistory=useCallback((stack: Record<number,EditorElement[]>[])=>{
    // Defer the JSON.stringify + localStorage write off the main thread so it
    // never blocks a keystroke or drag interaction.
    setTimeout(()=>{ try { localStorage.setItem(historyKey,JSON.stringify(stack)); } catch {} },0);
  },[historyKey]);

  const persistRedo=useCallback((stack: Record<number,EditorElement[]>[])=>{
    setTimeout(()=>{ try { localStorage.setItem(redoKey,JSON.stringify(stack)); } catch {} },0);
  },[redoKey]);

  const clearRedo=useCallback(()=>{
    if (!redoRef.current.length) return;
    redoRef.current=[]; setRedoLen(0);
    try { localStorage.removeItem(redoKey); } catch {}
  },[redoKey]);

  const pushHistory=useCallback((opts?:{silent?:boolean})=>{
    // Clone page arrays (element objects are replaced immutably on edit, never mutated).
    const cur=liveContent.current;
    const snap:Record<number,EditorElement[]>={};
    for (const key of Object.keys(cur)) {
      const pid=Number(key);
      snap[pid]=cur[pid].slice();
    }
    const stack=[...historyRef.current,snap].slice(-MAX_HISTORY);
    historyRef.current=stack;
    persistHistory(stack);
    // Clear redo stack in refs; UI update can wait until after the gesture.
    if (redoRef.current.length) {
      redoRef.current=[];
      try { localStorage.removeItem(redoKey); } catch {}
      if (!opts?.silent) setRedoLen(0);
    }
    // Silent mode (drag start): skip setState so Konva isn't interrupted mid-gesture.
    // UI counters are synced when the gesture commits in changeEl.
    if (!opts?.silent) setHistoryLen(stack.length);
  },[persistHistory,redoKey]);

  // Drag/transform: snapshot undo once at gesture start without a React re-render.
  const gestureHistoryRef=useRef(false);
  const beginHistoryGesture=useCallback(()=>{
    if (gestureHistoryRef.current) return;
    gestureHistoryRef.current=true;
    pushHistory({silent:true});
  },[pushHistory]);


  const [isMobile,setIsMobile]=useState(false);
  const [pageW,setPageW]=useState(460);
  const pageH=Math.round(pageW*(canvasH/DESIGN_W));

  useEffect(()=>{
    const measure=()=>{
      const mob=window.innerWidth<768; setIsMobile(mob);
      const area=canvasRef.current; if(!area) return;
      const avail=area.clientWidth;
      if (mob) {
        // Single-page view on mobile — maximise the canvas so edits are easy.
        // Subtract the container's actual padding (16px top/bottom, 12px left/right)
        // so the page never overflows and clips on the right edge.
        const areaH = area.clientHeight;
        const byH = Math.floor((areaH - 32) * (DESIGN_W / canvasH));
        const byW = Math.floor(avail - 24);
        setPageW(Math.max(160, Math.min(byH, byW, 520)));
      }
      else {
        const areaH = area.clientHeight;
        const half = Math.floor((avail - SPINE_W - 64) / 2);
        const byW = Math.min(half, 580);
        const byH = Math.floor((Math.max(160, areaH) - 28) * (DESIGN_W / canvasH));
        setPageW(Math.max(160, Math.min(byW, byH, 580)));
      }
    };
    measure();
    let rafId=0;
    const ro=new ResizeObserver(()=>{ cancelAnimationFrame(rafId); rafId=requestAnimationFrame(measure); });
    if (canvasRef.current) ro.observe(canvasRef.current);
    return ()=>{ ro.disconnect(); cancelAnimationFrame(rafId); };
    // Re-run after project load so we observe the real canvas (not the skeleton).
  },[canvasH, isLoading, project?.id]);

  useEffect(()=>{
    if (!project?.pages) return;
    // Rebuild from server data. Only preserve pages that have unsaved in-memory
    // edits (dirty). All other pages — including any from a previous project —
    // are replaced with the server copy so there is zero cross-project bleed.
    setPagesContent(prev=>{
      const next: Record<number,EditorElement[]>={};
      for (const p of project.pages) {
        if (dirtyPages.current.has(p.id) && p.id in prev) {
          next[p.id]=prev[p.id]; // keep unsaved edits
        } else {
          try { const parsed=p.contentJson?JSON.parse(p.contentJson):[];
            next[p.id]=Array.isArray(parsed)?parsed:[];
          } catch { next[p.id]=[]; }
        }
      }
      liveContent.current=next;
      return next;
    });
  },[project?.pages]);

  // Restore this device's photo library for the open album (IndexedDB).
  useEffect(() => {
    let cancelled = false;
    void listLocalPhotoSrcs(projectId).then((srcs) => {
      if (!cancelled && srcs.length) setPhotos(srcs);
    }).catch(() => { /* IndexedDB unavailable — empty library */ });
    return () => { cancelled = true; };
  }, [projectId]);

  /** Upload on-device photos used in the album so server PDF/print can read them. */
  const prepareForPrint = useCallback(async (
    onProgress?: (done: number, total: number) => void,
  ) => {
    const before = liveContent.current;
    const { pages, replacements } = await materializeLocalPhotosInPages(
      before,
      { onProgress },
    );
    liveContent.current = pages;
    if (replacements.size > 0) {
      setPagesContent(pages);
      setPhotos((prev) => prev.map((s) => replacements.get(s) ?? s));
    }
    // Only pages whose photo srcs were actually rewritten need re-saving —
    // re-sending the whole album JSON on every order was a large chunk of
    // submit time. The order's flushSave still persists everything pending.
    for (const pid of Object.keys(pages)) {
      const prevJson = JSON.stringify(before[Number(pid)] || []);
      const nextJson = JSON.stringify(pages[Number(pid)] || []);
      if (prevJson !== nextJson) dirtyPages.current.add(Number(pid));
    }
  }, []);

  useEffect(()=>{
    const h=(e:KeyboardEvent)=>{
      if (e.key==='Escape') setSelectedId(null);
      if ((e.key==='Delete'||e.key==='Backspace')&&selectedId&&
        !(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)) deleteSelected();
      if (e.key==='z'&&(e.ctrlKey||e.metaKey)&&!e.shiftKey) { e.preventDefault(); undoRef.current(); }
      if ((e.key==='y'&&(e.ctrlKey||e.metaKey))||(e.key==='z'&&(e.ctrlKey||e.metaKey)&&e.shiftKey)) { e.preventDefault(); redoRefFn.current(); }
    };
    window.addEventListener('keydown',h); return ()=>window.removeEventListener('keydown',h);
  },[selectedId]); // eslint-disable-line

  const activePageId=useMemo(()=>{
    if (!currentSpread) return null;
    if (currentSpread.isSolo) return (currentSpread.right??currentSpread.left)?.dbId??null;
    const p=activeSide==='left'?currentSpread.left:currentSpread.right;
    return p?.dbId ?? null;
  },[currentSpread,activeSide]);

  const activePageRole=useMemo((): PageRole | null => {
    if (!currentSpread) return null;
    if (currentSpread.isSolo) return (currentSpread.right??currentSpread.left)?.role??null;
    const p=activeSide==='left'?currentSpread.left:currentSpread.right;
    return p?.role ?? null;
  },[currentSpread,activeSide]);

  const isCoverPage = activePageRole === 'front_cover' || activePageRole === 'back_cover';

  const activeNeedsLayout = useMemo(() => {
    if (isOrdered || !activePageId || !isEditablePaperRole(activePageRole)) return false;
    return !pageHasPhotoLayout(pagesContent[activePageId] ?? []);
  }, [isOrdered, activePageId, activePageRole, pagesContent]);

  // Inner pages have no Designs tab, so leave Designs → Layouts when moving
  // off an outer cover. Outer covers support both Designs and Layouts.
  useEffect(() => {
    if (!activePageRole) return;
    if (activePageRole !== 'front_cover' && activePageRole !== 'back_cover') {
      setTab(prev => (prev === 'designs' ? 'layouts' : prev));
    }
  }, [activePageRole]);

  // Blank inner pages show a faded “Shto paraqitje” CTA only — open the
  // layout picker (desktop gate / mobile sheet) after the user clicks the page.
  useEffect(() => {
    if (isOrdered || !activeNeedsLayout) setLayoutGateOpen(false);
  }, [activeNeedsLayout, isOrdered]);

  const activeCoverBg = useMemo(() => {
    if (!isCoverPage || !activePageId) return null;
    return (pagesContent[activePageId] ?? []).find(e => e.type === 'background') ?? null;
  }, [isCoverPage, activePageId, pagesContent]);

  // Mobile: background sheet closed so the photo can be positioned on the page.
  const [bgOnPage, setBgOnPage] = useState(false);
  const selectedIsBackground = !!(activeCoverBg && selectedId === activeCoverBg.id);
  const selectedIsLayoutSlot = useMemo(() => {
    if (!selectedId || !activePageId) return false;
    const el = (pagesContent[activePageId] ?? []).find(e => e.id === selectedId);
    return !!el && isLayoutSlotFrame(el);
  }, [selectedId, activePageId, pagesContent]);

  // Dock beside the page that owns the cover: back/left → left, front/right → right.
  const coverBgDockSide: 'left' | 'right' =
    activePageRole === 'back_cover' || activeSide === 'left' ? 'left' : 'right';

  // Don't stack the tools sheet over the cover-background sheet on mobile.
  useEffect(() => {
    if (selectedIsBackground) setShowSheet(false);
    else setBgOnPage(false);
  }, [selectedIsBackground]);

  // Only pass the 2 pages of the current spread to SpreadView so React.memo
  // can short-circuit re-renders caused by edits on other spreads.
  const spreadContent=useMemo(()=>{
    if (!currentSpread) return {};
    const out: Record<number,EditorElement[]>={};
    const add=(p:PageDef|null)=>{ if(p) out[p.dbId]=pagesContent[p.dbId]??[]; };
    add(currentSpread.left); add(currentSpread.right);
    return out;
  },[currentSpread,pagesContent]);

  const onSpreadChange=useCallback((i:number)=>{
    setSpreadIdx(i); setSelectedId(null); setActiveSide('right');
  },[]);

  // Imperative scroll lock — React state here re-rendered the whole canvas mid-drag
  // and snapped Konva nodes back to stale x/y (stutter).
  const elementDraggingRef = useRef(false);
  const touchBlockCleanupRef = useRef<(() => void) | null>(null);
  const onElementDragActive=useCallback((active:boolean)=>{
    if (elementDraggingRef.current === active) return;
    elementDraggingRef.current = active;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.style.overflowX = 'hidden';
      canvas.style.overflowY = active ? 'hidden' : 'auto';
      canvas.style.touchAction = active ? 'none' : 'pan-y';
    }
    if (active) {
      if (touchBlockCleanupRef.current) return;
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      const block = (e: TouchEvent) => { e.preventDefault(); };
      document.addEventListener('touchmove', block, { passive: false });
      touchBlockCleanupRef.current = () => {
        document.body.style.overflow = prevOverflow;
        document.removeEventListener('touchmove', block);
        touchBlockCleanupRef.current = null;
      };
    } else {
      touchBlockCleanupRef.current?.();
    }
  },[]);
  useEffect(() => () => { touchBlockCleanupRef.current?.(); }, []);

  const openLayoutPicker = useCallback(() => {
    if (isOrdered) return;
    setTab('layouts');
    if (isMobile) setShowSheet(true);
    else setLayoutGateOpen(true);
  }, [isOrdered, isMobile]);

  // Flat page steps so mobile swipe walks cover → every page → back cover.
  const pageSteps=useMemo(()=>{
    const steps:{spreadIdx:number;side:'left'|'right'}[]=[];
    spreads.forEach((sp,i)=>{
      if(sp.isSolo){
        steps.push({spreadIdx:i,side:sp.left?'left':'right'});
      } else {
        if(sp.left) steps.push({spreadIdx:i,side:'left'});
        if(sp.right) steps.push({spreadIdx:i,side:'right'});
      }
    });
    return steps;
  },[spreads]);

  const pageNavRef=useRef({pageSteps,spreadIdx,activeSide});
  pageNavRef.current={pageSteps,spreadIdx,activeSide};

  const onPageSwipe=useCallback((dir:1|-1)=>{
    const {pageSteps:steps,spreadIdx:si,activeSide:side}=pageNavRef.current;
    if(!steps.length) return;
    const cur=steps.findIndex(s=>s.spreadIdx===si && s.side===side);
    const from=cur>=0 ? cur : steps.findIndex(s=>s.spreadIdx===si);
    if(from<0) return;
    const next=from+dir;
    if(next<0||next>=steps.length) return;
    const step=steps[next];
    setSpreadIdx(step.spreadIdx);
    setActiveSide(step.side);
    setSelectedId(null);
  },[]);

  // The actual network save, shared by the debounced auto-save and by
  // flushSave (used to force-persist pending edits — e.g. a just-applied
  // design — before anything reads contentJson from the DB, like placing
  // an order that triggers server-side PDF generation).
  // Serialize saves so an in-flight autosave cannot overwrite newer content
  // (e.g. prepareForPrint rewrote local-photo → /api/uploads, then stale
  // autosave put the device refs back and print PDF pages went blank).
  const saveChainRef = useRef(Promise.resolve());
  const performSave=useCallback(async()=>{
    if (isOrdered) { dirtyPages.current.clear(); setSaveStatus('saved'); return; }
    const run = async () => {
      const toSave = Array.from(dirtyPages.current);
      if (!toSave.length) { setSaveStatus('saved'); return; }
      setSaveStatus('saving');
      // Read live content at send time — not a stale snapshot from queue time.
      const cur = liveContent.current;
      const pagesPayload = toSave.map(pid => ({ id: pid, contentJson: JSON.stringify(cur[pid] || []) }));
      try {
        const body = JSON.stringify({ pagesJson: JSON.stringify(pagesPayload) });
        // Browsers reject keepalive bodies over 64KB, so only small saves use it.
        const keepalive = body.length < 60_000 && new Blob([body]).size < 60_000;
        const r = await authFetch(`/api/projects/${projectId}/auto-save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive,
        });
        if (!r.ok) {
          const errBody = await r.json().catch(() => ({}));
          throw Object.assign(
            new Error((errBody as any)?.error || `Save failed (${r.status})`),
            { status: r.status },
          );
        }
        // Only clear pages that are still identical to what we just saved —
        // edits during the request stay dirty for the next save.
        for (const pid of toSave) {
          const sent = pagesPayload.find(p => p.id === pid)?.contentJson;
          if (sent && JSON.stringify(liveContent.current[pid] || []) === sent) {
            dirtyPages.current.delete(pid);
          }
        }
        setSaveStatus(dirtyPages.current.size ? 'unsaved' : 'saved');
      } catch (e) {
        console.error('auto-save failed', e);
        toSave.forEach(pid => dirtyPages.current.add(pid));
        setSaveStatus('unsaved');
        throw e;
      }
    };
    const queued = saveChainRef.current.then(run, run);
    saveChainRef.current = queued.catch(() => {});
    return queued;
  },[projectId,isOrdered]);

  const triggerSave=useCallback(()=>{
    if (isOrdered) return;
    const schedule=(delay:number,failures:number)=>{
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current=setTimeout(()=>{
        saveTimer.current=undefined;
        performSave().catch((e:any)=>{
          // Retry dropped connections and server hiccups, not real rejections.
          const s=e?.status;
          const temporary=!s||s>=500||s===429||s===408;
          // A newer edit or a manual save already owns the timer.
          if (!temporary||failures>=6||saveTimer.current||!dirtyPages.current.size) return;
          schedule(Math.min(30000,2000*2**failures),failures+1);
        });
      },delay);
    };
    setSaveStatus('unsaved');
    schedule(1500,0);
  },[performSave,isOrdered]);

  // Cancels any pending debounce and saves immediately, awaited. Call this
  // before any action whose result depends on the DB's contentJson being
  // current — most importantly placing an order, since that triggers
  // server-side PDF rendering straight from the database.
  const flushSave=useCallback(async()=>{
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current=undefined; }
    // Always await the save chain so in-flight work finishes before callers
    // (prepareForPrint / order) continue — even when dirty is currently empty.
    await saveChainRef.current.catch(() => {});
    if (!dirtyPages.current.size) return;
    await performSave();
  },[performSave]);
  flushSaveRef.current=flushSave;

  const undo=useCallback(()=>{
    if (isOrdered) return;
    if (!historyRef.current.length) return;
    const stack=[...historyRef.current];
    const restored=stack.pop()!;
    historyRef.current=stack; setHistoryLen(stack.length); persistHistory(stack);
    // Stash what's currently on the canvas so redo can bring it back.
    const redoStack=[...redoRef.current,liveContent.current].slice(-MAX_HISTORY);
    redoRef.current=redoStack; setRedoLen(redoStack.length); persistRedo(redoStack);
    liveContent.current=restored;
    setPagesContent(restored);
    // Mark all restored pages dirty so they get saved to the server.
    Object.keys(restored).forEach(pid=>dirtyPages.current.add(Number(pid)));
    triggerSave();
  },[persistHistory,persistRedo,triggerSave,isOrdered]);
  // Keep the stable keyboard-handler ref in sync every render.
  undoRef.current=undo;

  // Stable ref so the keyboard handler can call redo without it being in deps.
  const redoRefFn=useRef<()=>void>(()=>{});

  const redo=useCallback(()=>{
    if (isOrdered) return;
    if (!redoRef.current.length) return;
    const stack=[...redoRef.current];
    const restored=stack.pop()!;
    redoRef.current=stack; setRedoLen(stack.length); persistRedo(stack);
    // Put the state we're leaving back onto the undo stack, so undo can
    // reverse this redo too.
    const undoStack=[...historyRef.current,liveContent.current].slice(-MAX_HISTORY);
    historyRef.current=undoStack; setHistoryLen(undoStack.length); persistHistory(undoStack);
    liveContent.current=restored;
    setPagesContent(restored);
    Object.keys(restored).forEach(pid=>dirtyPages.current.add(Number(pid)));
    triggerSave();
  },[persistHistory,persistRedo,triggerSave,isOrdered]);
  redoRefFn.current=redo;

  const updatePage=useCallback((pid:number,els:EditorElement[])=>{
    if (isOrdered) return;
    pushHistory();
    const next={...liveContent.current,[pid]:els};
    liveContent.current=next;
    setPagesContent(next); dirtyPages.current.add(pid); triggerSave();
  },[triggerSave,pushHistory,isOrdered]);

  // Batch-update multiple pages in one history entry + one save tick.
  const batchUpdatePages=useCallback((updates:Record<number,EditorElement[]>)=>{
    if (isOrdered) return;
    pushHistory();
    const next={...liveContent.current,...updates};
    liveContent.current=next;
    setPagesContent(next);
    Object.keys(updates).forEach(pid=>dirtyPages.current.add(Number(pid)));
    triggerSave();
  },[triggerSave,pushHistory,isOrdered]);

  const changeEl=useCallback((pid:number,eid:string,changes:Partial<EditorElement>)=>{
    if (isOrdered) return;
    const wasGesture=gestureHistoryRef.current;
    if (wasGesture) gestureHistoryRef.current=false;
    else pushHistory();
    const prev=liveContent.current;
    const els=prev[pid]??[];
    const next={...prev,[pid]:els.map(e=>e.id===eid?{...e,...changes}:e)};
    liveContent.current=next;
    dirtyPages.current.add(pid);
    // Position/size commits after drag: sync update (node already at final place).
    // Opacity/type sliders must be sync too — startTransition left the canvas
    // stuck at 100% while the range thumb moved.
    const isLive='x' in changes||'y' in changes||'w' in changes||'h' in changes||'rotation' in changes
      ||'cropFocusX' in changes||'cropFocusY' in changes||'cropZoom' in changes
      ||'opacity' in changes||'fill' in changes||'fontSize' in changes
      ||'fontFamily' in changes||'fontStyle' in changes||'align' in changes
      ||'letterSpacing' in changes||'lineHeight' in changes||'text' in changes;
    if (isLive||wasGesture) setPagesContent(next);
    else startTransition(()=>setPagesContent(next));
    // Sync undo/redo button counts deferred from silent drag-start snapshot.
    if (wasGesture) {
      setHistoryLen(historyRef.current.length);
      setRedoLen(redoRef.current.length);
    }
    triggerSave();
  },[triggerSave,pushHistory,isOrdered]);

  const deleteSelected=useCallback((id?: string)=>{
    if (isOrdered || !activePageId) return;
    const targetId = id || selectedId;
    if (!targetId) return;
    // Read from the live ref so pagesContent is not in the dep array — otherwise
    // this callback would be recreated on every element edit, breaking memo.
    const els = liveContent.current[activePageId]??[];
    const target = els.find(e => e.id === targetId);
    if (!target || target.type === 'background') return;
    // Layout photo cells stay — clients can't remove one slot from a 2/3-up grid.
    if (isLayoutSlotFrame(target)) return;
    updatePage(activePageId, els.filter(e=>e.id!==targetId));
    setSelectedId(null);
  },[selectedId,activePageId,updatePage,isOrdered]);

  /** Cache photos on this device only — server upload happens at order time. */
  const upload=useCallback(async(input:File|File[])=>{
    if (isOrdered) return;
    const files = Array.isArray(input) ? input : [input];
    if (!files.length) return;
    setUploading(true);
    try {
      // Small worker pool (was strictly sequential): compress+store up to 3
      // photos at a time, keep the user's chosen order, stop starting new
      // work after the first failure and surface exactly that error.
      const results: (string | null)[] = new Array(files.length).fill(null);
      let firstError: unknown = null;
      let nextIdx = 0;
      await Promise.all(
        Array.from({ length: Math.min(3, files.length) }, async () => {
          while (!firstError && nextIdx < files.length) {
            const myIdx = nextIdx++;
            try {
              results[myIdx] = await storeBuilderPhoto(projectId, files[myIdx]);
            } catch (e) {
              if (!firstError) firstError = e;
            }
          }
        }),
      );
      const added = results.filter((r): r is string => !!r);
      if (added.length) setPhotos(prev => [...added, ...prev]);
      if (firstError) {
        console.error('Local photo cache failed', firstError);
        alert(uploadErrorMessage(firstError, lang==='sq'?'sq':'en'));
      }
    } finally {
      setUploading(false);
    }
  },[projectId,lang,isOrdered]);

  const pageRoleById = useMemo(() => {
    const m = new Map<number, PageRole>();
    for (const s of spreads) {
      if (s.left) m.set(s.left.dbId, s.left.role);
      if (s.right) m.set(s.right.dbId, s.right.role);
    }
    return m;
  }, [spreads]);

  const addPhoto=useCallback((url:string)=>{
    if (isOrdered || !activePageId) return;
    const els=liveContent.current[activePageId]??[];
    const onCover = isOuterCoverRole(activePageRole);

    // Replace selected photo (cover free frame, or layout slot on inners).
    const selImg=els.find(e=>e.id===selectedId&&e.type==='image'&&!!e.src&&!e.sticker);
    if (selImg){
      if (!onCover && !isLayoutSlotFrame(selImg)) {
        alert(lang==='sq'
          ? 'Në faqet e brendshme fotot vendosen vetëm në kuadratë të paraqitjes.'
          : 'On inside pages, photos go only into layout slots.');
        return;
      }
      updatePage(activePageId,els.map(e=>e.id===selImg.id
        ?{...e,src:url,cropFocusX:0.5,cropFocusY:0.5,cropZoom:1,
          ...(isLayoutSlotFrame(selImg) ? {slotLocked:true as const} : {})}
        :e));
      return;
    }
    const ph=els.find(e=>e.id===selectedId&&e.type==='placeholder')
           ??els.find(e=>e.type==='placeholder');
    if (ph){
      updatePage(activePageId,els.map(e=>e.id===ph.id
        ?{...e,type:'image' as const,src:url,cropFocusX:0.5,cropFocusY:0.5,cropZoom:1,slotLocked:true}
        :e));
      setSelectedId(ph.id);
      return;
    }
    // Front / back cover: place a free movable photo.
    if (onCover) {
      const el = makeFreePhotoElement(url, canvasH);
      updatePage(activePageId, [...els, el]);
      setSelectedId(el.id);
      return;
    }
    // Inner page without layout slots — open picker (text/icons stay free).
    if (!pageHasPhotoLayout(els)) {
      openLayoutPicker();
      return;
    }
    alert(lang==='sq'
      ? 'Zgjidhni një kuadrat të paraqitjes për të vendosur foton.'
      : 'Select a layout slot to place the photo.');
  },[activePageId,activePageRole,selectedId,updatePage,isOrdered,lang,canvasH,openLayoutPicker]);

  /** Drop a library photo — free on covers; layout slots only on inner pages. */
  const placePhotoInTarget=useCallback((
    pageId: number,
    url: string,
    targetId: string | null,
    at: { x: number; y: number },
  )=>{
    if (isOrdered || !url) return;
    const role = pageRoleById.get(pageId);
    if (isInsideLiningRole(role)) return;
    const els=liveContent.current[pageId]??[];
    const onCover = isOuterCoverRole(role);

    if (targetId) {
      const target=els.find(e=>e.id===targetId);
      if (!target || target.sticker) return;
      if (target.type === 'placeholder' || (target.type === 'image' && (onCover || isLayoutSlotFrame(target)))) {
        updatePage(pageId, els.map(e=>e.id===targetId
          ?{...e, type:'image' as const, src:url, cropFocusX:0.5, cropFocusY:0.5, cropZoom:1,
            ...(isLayoutSlotFrame(target) || target.type === 'placeholder' ? {slotLocked: true as const} : {})}
          :e));
        setSelectedId(targetId);
        return;
      }
    }

    if (onCover) {
      const el = makeFreePhotoElement(url, canvasH, at);
      updatePage(pageId, [...els, el]);
      setSelectedId(el.id);
      return;
    }

    if (!pageHasPhotoLayout(els)) {
      openLayoutPicker();
      return;
    }

    alert(lang==='sq'
      ? 'Lëshoni foton mbi një kuadrat të paraqitjes.'
      : 'Drop the photo onto a layout slot.');
  },[isOrdered, updatePage, pageRoleById, canvasH, lang, openLayoutPicker]);

  const applyCoverPatch = useCallback((
    patch: Parameters<typeof applyCoverBackground>[2],
    opts?: { live?: boolean },
  ) => {
    if (isOrdered || !activePageId) return;
    if (opts?.live) {
      beginHistoryGesture();
    } else {
      if (gestureHistoryRef.current) {
        gestureHistoryRef.current = false;
        setHistoryLen(historyRef.current.length);
        setRedoLen(redoRef.current.length);
      } else {
        pushHistory();
      }
    }
    const els = liveContent.current[activePageId] ?? [];
    const nextEls = applyCoverBackground(els, canvasH, patch);
    const next = { ...liveContent.current, [activePageId]: nextEls };
    liveContent.current = next;
    dirtyPages.current.add(activePageId);
    setPagesContent(next);
    triggerSave();
  }, [activePageId, canvasH, beginHistoryGesture, pushHistory, triggerSave, isOrdered]);

  const setCoverColor = useCallback((color: string, opts?: { live?: boolean }) => {
    applyCoverPatch({ mode: 'color', bgColor: color }, opts);
  }, [applyCoverPatch]);

  const setCoverGradient = useCallback((
    from: string, to: string, dir: 'tb' | 'lr' | 'diag', opts?: { live?: boolean },
  ) => {
    applyCoverPatch({
      mode: 'gradient', bgGradientFrom: from, bgGradientTo: to, bgGradientDir: dir,
    }, opts);
  }, [applyCoverPatch]);

  const setCoverPhoto = useCallback((url: string | null) => {
    if (!activePageId) return;
    const els = liveContent.current[activePageId] ?? [];
    if (url === null) {
      const bg = els.find(e => e.type === 'background');
      applyCoverPatch({ mode: 'color', bgColor: bg?.bgColor || '#FFFFFF' });
      return;
    }
    applyCoverPatch({ mode: 'photo', src: url });
  }, [activePageId, applyCoverPatch]);

  const uploadCoverPhoto = useCallback(async (file: File) => {
    if (isOrdered) return;
    setUploading(true);
    try {
      const url = await storeBuilderPhoto(projectId, file);
      setPhotos(prev => [url, ...prev]);
      setCoverPhoto(url);
    } catch (e) {
      console.error('Cover bg upload failed', e);
      alert(uploadErrorMessage(e, lang === 'sq' ? 'sq' : 'en'));
    } finally {
      setUploading(false);
    }
  }, [projectId, setCoverPhoto, lang, isOrdered]);

  // Store on-device and immediately place (used by InlinePhotoPicker)
  const uploadAndPlace=useCallback(async(file:File)=>{
    if (isOrdered) return;
    setUploading(true);
    try {
      const url=await storeBuilderPhoto(projectId, file);
      setPhotos(prev=>[url,...prev]);
      addPhoto(url);
      setPickerOpen(false);
    } catch(e){
      console.error('Upload failed',e);
      alert(uploadErrorMessage(e, lang==='sq'?'sq':'en'));
    } finally{setUploading(false);}
  },[projectId,addPhoto,lang,isOrdered]);

  /** Desktop drop: free place on covers; layout slots only on inner pages. */
  const dropDesktopFiles=useCallback(async(
    pageId: number,
    files: File[],
    targetId: string | null,
    at: { x: number; y: number },
  )=>{
    if (isOrdered || !files.length) return;
    const onCover = isOuterCoverRole(pageRoleById.get(pageId));
    if (!onCover && !targetId) {
      alert(lang === 'sq'
        ? 'Lëshoni foton mbi një kuadrat të paraqitjes.'
        : 'Drop the photo onto a layout slot.');
      return;
    }
    setUploading(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const url = await storeBuilderPhoto(projectId, files[i]);
        setPhotos(prev => [url, ...prev]);
        const pos = { x: at.x + i * 28, y: at.y + i * 28 };
        placePhotoInTarget(pageId, url, i === 0 ? targetId : null, pos);
      }
    } catch (e) {
      console.error('Desktop drop upload failed', e);
      alert(uploadErrorMessage(e, lang === 'sq' ? 'sq' : 'en'));
    } finally {
      setUploading(false);
    }
  }, [projectId, placePhotoInTarget, lang, isOrdered, pageRoleById]);

  const reorderSpreads=useCallback(async(fromIdx:number,toIdx:number)=>{
    if (isOrdered || fromIdx===toIdx||!project?.pages) return;
    // Only inner spreads at index>=2 are reorderable
    if (fromIdx<2||toIdx<2) return;

    // Draggable spreads: all non-solo spreads starting at index 2
    const draggable=spreads.filter((_,i)=>!spreads[i].isSolo&&i>=2);
    const fromDrag=fromIdx-2;
    const toDrag=toIdx-2;
    if (fromDrag<0||fromDrag>=draggable.length||toDrag<0||toDrag>=draggable.length) return;

    // Reorder the draggable array
    const newOrder=[...draggable];
    const [moved]=newOrder.splice(fromDrag,1);
    newOrder.splice(toDrag,0,moved);

    // Assign new pageNumbers starting from 2 (sp1's inner page keeps pageNumber=1)
    const patches:{dbId:number;pageNumber:number}[]=[];
    let pNum=2;
    for (const sp of newOrder) {
      for (const page of [sp.left,sp.right]) {
        if (page?.role==='inner') patches.push({dbId:page.dbId,pageNumber:pNum++});
      }
    }

    // Skip pages that don't change
    const currentNums=Object.fromEntries(
      project.pages.filter((p:any)=>p.pageType==='inner').map((p:any)=>[p.id,p.pageNumber])
    );
    const changed=patches.filter(p=>currentNums[p.dbId]!==p.pageNumber);
    if (!changed.length) return;

    const token=getToken();
    const headers:Record<string,string>={'Content-Type':'application/json'};
    if (token) headers['Authorization']=`Bearer ${token}`;

    await Promise.all(changed.map(p=>
      fetch(`/api/projects/${projectId}/pages/${p.dbId}`,{
        method:'PATCH',headers,body:JSON.stringify({pageNumber:p.pageNumber}),
      })
    ));

    // Keep the viewport following the moved spread
    setSpreadIdx(si=>{
      if (si===fromIdx) return toIdx;
      if (fromIdx<toIdx&&si>fromIdx&&si<=toIdx) return si-1;
      if (fromIdx>toIdx&&si>=toIdx&&si<fromIdx) return si+1;
      return si;
    });

    await refetchProject();
  },[project,spreads,projectId,getToken,refetchProject,isOrdered]);

  const addSpread=useCallback(async()=>{
    if (isOrdered || !project?.pages||addingSpread) return;
    setAddingSpread(true);
    try {
      const token=getToken();
      const headers:Record<string,string>={'Content-Type':'application/json'};
      if (token) headers['Authorization']=`Bearer ${token}`;
      const innerPages=project.pages.filter((p:any)=>p.pageType==='inner');
      const maxInner=innerPages.reduce((m:number,p:any)=>Math.max(m,p.pageNumber),0);
      const nextA=maxInner+1;
      const nextB=maxInner+2;
      const insideBack=project.pages.find((p:any)=>p.pageType==='inside_back_cover');
      const back=project.pages.find((p:any)=>p.pageType==='back_cover');
      // Move linings/back past the new inners so PDF sort never collides.
      if (insideBack) {
        await fetch(`/api/projects/${projectId}/pages/${insideBack.id}`,{
          method:'PATCH',headers,body:JSON.stringify({pageNumber:nextB+1}),
        });
      }
      if (back) {
        await fetch(`/api/projects/${projectId}/pages/${back.id}`,{
          method:'PATCH',headers,body:JSON.stringify({pageNumber:nextB+2}),
        });
      }
      await Promise.all([
        fetch(`/api/projects/${projectId}/pages`,{method:'POST',headers,body:JSON.stringify({pageNumber:nextA,pageType:'inner'})}),
        fetch(`/api/projects/${projectId}/pages`,{method:'POST',headers,body:JSON.stringify({pageNumber:nextB,pageType:'inner'})}),
      ]);
      const result = await refetchProject();
      // Build spreads from freshly fetched data so we jump to the correct index
      // without relying on a setTimeout racing against React's state update.
      const freshPages = (result.data as any)?.pages ?? [];
      const freshSpreads = buildSpreads(freshPages, lang);
      setSpreadIdx(Math.max(0, freshSpreads.length - 2));
    } catch(e){console.error('Add spread failed',e);}
    finally{setAddingSpread(false);}
  },[project,addingSpread,getToken,projectId,lang,refetchProject,isOrdered]);

  const [deletingSpread,setDeletingSpread]=useState(false);
  const {data:appSettings}=useGetAppSettings();
  const designOverrides = ((appSettings as any)?.designOverrides || {}) as DesignOverrides;
  const customDesigns = parseCustomDesigns((appSettings as any)?.customDesigns);
  const designDisplay = parseDesignDisplay((appSettings as any)?.designDisplay);
  const hiddenDesignIds: string[] = (appSettings as any)?.hiddenDesignIds || [];
  const catalogElements = useMemo(
    () => parseEditorElements((appSettings as any)?.editorElements),
    [appSettings],
  );
  // Warm the small icon previews so the Text / Art tab opens instantly.
  useEffect(() => {
    if (!catalogElements.length) return;
    const t = window.setTimeout(() => {
      for (const it of catalogElements.slice(0, 24)) {
        const img = new Image();
        img.decoding = 'async';
        img.src = previewImageSrc(it.src, 240);
      }
    }, 1500);
    return () => window.clearTimeout(t);
  }, [catalogElements]);
  const designsCatalog = useMemo(() => {
    const all = buildDesignCatalog(designOverrides, customDesigns, designDisplay);
    if (!hiddenDesignIds.length) return all;
    return all.filter(d => !hiddenDesignIds.includes(d.id));
  }, [designOverrides, customDesigns, designDisplay, hiddenDesignIds]);
  const minInnerPages=Number(bookSize?.minPages)
    || Number((appSettings as any)?.minPages)
    || 30;

  const deleteSpread=useCallback(async(spreadIdx:number)=>{
    if(isOrdered || !project?.pages||deletingSpread) return;
    const sp=spreads[spreadIdx];
    if(!sp||sp.isSolo||spreadIdx<2) return;
    const ids=[sp.left,sp.right].filter((p):p is PageDef=>!!p&&p.role==='inner').map(p=>p.dbId);
    if(!ids.length) return;
    const innerCount=project.pages.filter((p:any)=>p.pageType==='inner').length;
    if(innerCount-ids.length<minInnerPages){
      window.alert(lang==='sq'
        ?`Nuk mund të fshini më shumë — minimumi është ${minInnerPages} faqe.`
        :`Can't delete more — minimum is ${minInnerPages} pages.`);
      return;
    }
    const ok=window.confirm(lang==='sq'
      ?'Fshi këto faqe ekstra?'
      :'Delete these extra pages?');
    if(!ok) return;
    setDeletingSpread(true);
    try{
      const token=getToken();
      const headers:Record<string,string>={};
      if(token) headers['Authorization']=`Bearer ${token}`;
      for(const pageId of ids){
        const r=await fetch(`/api/projects/${projectId}/pages/${pageId}`,{method:'DELETE',headers});
        if(!r.ok) throw new Error(`delete page ${pageId} failed`);
      }
      // Renumber remaining inners so page numbers stay contiguous
      const remaining=project.pages
        .filter((p:any)=>p.pageType==='inner'&&!ids.includes(p.id))
        .sort((a:any,b:any)=>a.pageNumber-b.pageNumber);
      const patchHeaders={...headers,'Content-Type':'application/json'};
      await Promise.all(remaining.map((p:any,i:number)=>
        fetch(`/api/projects/${projectId}/pages/${p.id}`,{
          method:'PATCH',headers:patchHeaders,
          body:JSON.stringify({pageNumber:i+2}),
        })
      ));
      const lastInner=remaining.length+1;
      const insideBack=project.pages.find((p:any)=>p.pageType==='inside_back_cover');
      const back=project.pages.find((p:any)=>p.pageType==='back_cover');
      if (insideBack) {
        await fetch(`/api/projects/${projectId}/pages/${insideBack.id}`,{
          method:'PATCH',headers:patchHeaders,body:JSON.stringify({pageNumber:lastInner+1}),
        });
      }
      if (back) {
        await fetch(`/api/projects/${projectId}/pages/${back.id}`,{
          method:'PATCH',headers:patchHeaders,body:JSON.stringify({pageNumber:lastInner+2}),
        });
      }
      const result=await refetchProject();
      const freshPages=(result.data as any)?.pages??[];
      const freshSpreads=buildSpreads(freshPages,lang);
      setSpreadIdx(si=>Math.min(si,Math.max(0,freshSpreads.length-1)));
      setSelectedId(null);
    }catch(e){
      console.error('Delete spread failed',e);
      window.alert(lang==='sq'?'Fshirja e faqeve dështoi.':'Failed to delete pages.');
    }finally{
      setDeletingSpread(false);
    }
  },[project,spreads,deletingSpread,minInnerPages,getToken,projectId,lang,refetchProject,isOrdered]);

  const addText=useCallback((style?:{fontSize?:number;fontStyle?:string;align?:'left'|'center'|'right'})=>{
    if (isOrdered || !activePageId || !canAddFreeContent(activePageRole)) return;
    const els=liveContent.current[activePageId]??[];
    const coverBg = activePageRole === 'inner' ? undefined : els.find(e => e.type === 'background');
    const coverColor = coverBg && !coverBg.src ? (coverBg.bgGradientFrom || coverBg.bgColor) : undefined;
    const darkCover = !!coverColor && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(coverColor.trim()) && !isLightColor(coverColor);
    const text=lang==='sq'?'Shto tekstin tënd...':'Your text here...';
    const fontSize=style?.fontSize??30;
    const fontFamily='Georgia, serif';
    const fontStyle=style?.fontStyle??'normal';
    const box=fitAddedTextFrame({text,fontSize,fontFamily,fontStyle});
    const el:EditorElement={id:`txt-${Date.now()}`,type:'text',
      text,x:Math.round((DESIGN_W-box.w)/2),y:Math.round(canvasH/2-box.h/2),
      w:box.w,h:box.h,rotation:0,
      fontSize,fontFamily,fill:darkCover?'#FFFFFF':'#1a1a1a',
      align:style?.align??'center',fontStyle,opacity:1};
    updatePage(activePageId,[...els,el]);
    // Select only — double-tap opens the keyboard / inline editor.
    setSelectedId(el.id);
  },[activePageId,activePageRole,lang,updatePage,canvasH,isOrdered]);

  const addSticker=useCallback((url:string, at?: {x:number;y:number})=>{
    if (isOrdered || !activePageId || !url || !canAddFreeContent(activePageRole)) return;
    const els=liveContent.current[activePageId]??[];
    const el=makeStickerElement(url, canvasH, at);
    updatePage(activePageId,[...els,el]);
    setSelectedId(el.id);
  },[activePageId,activePageRole,updatePage,canvasH,isOrdered]);

  const placeStickerOnPage=useCallback((pageId:number, url:string, x:number, y:number)=>{
    if (isOrdered || !url) return;
    const page = spreads.flatMap(s => [s.left, s.right]).find(p => p?.dbId === pageId);
    if (!page || !canAddFreeContent(page.role)) return;
    const els=liveContent.current[pageId]??[];
    const el=makeStickerElement(url, canvasH, { x, y });
    updatePage(pageId,[...els,el]);
    setSelectedId(el.id);
  },[updatePage,canvasH,isOrdered,spreads]);

  const applyLayout=useCallback((layoutId:string)=>{
    if (isOrdered || !activePageId || !activePageRole || isInsideLiningRole(activePageRole)) return;
    const layout=editorLayouts.find(l=>l.id===layoutId); if(!layout) return;
    const ts=Date.now();
    const cur=liveContent.current[activePageId]??[];
    // Keep cover background underneath + free text / icon stickers / shapes on top.
    // Drop previous layout slots / locked layout text so replace is clean.
    const isCover=activePageRole==='front_cover'||activePageRole==='back_cover';
    const keepBg=isCover?cur.filter(e=>e.type==='background'):[];
    const keepFree=cur.filter(e=>
      e.sticker || e.type==='shape' || (e.type==='text' && !isLayoutSlotFrame(e)) || (e.type==='image' && !isLayoutSlotFrame(e) && !e.sticker && (e.id||'').startsWith('img-')),
    );
    const newEls:EditorElement[]=layout.zones.map((z,i)=>layoutZoneToElement(z,canvasH,{
      id:`${layoutId}-${i}-${ts}`,
      lang,
    }));
    updatePage(activePageId,[...keepBg, ...newEls, ...keepFree]);
    setSelectedId(null);
    setLayoutGateOpen(false);
    setShowSheet(false);
  },[activePageId,activePageRole,lang,updatePage,canvasH,editorLayouts,isOrdered]);

  const clearLayout=useCallback((pageId:number)=>{
    if (isOrdered) return;
    if (isInsideLiningRole(pageRoleById.get(pageId))) return;
    const els = liveContent.current[pageId] ?? [];
    if (!pageHasPhotoLayout(els)) return;
    updatePage(pageId, stripLayoutSlots(els));
    setSelectedId(null);
  }, [isOrdered, updatePage, pageRoleById]);

  const clearSlotPhoto=useCallback((pageId:number, id:string)=>{
    if (isOrdered) return;
    const els = liveContent.current[pageId] ?? [];
    const target = els.find(e => e.id === id);
    if (!target || !isLayoutSlotFrame(target) || target.type !== 'image') return;
    updatePage(pageId, els.map(e => e.id === id
      ? { ...e, type: 'placeholder' as const, src: undefined, cropFocusX: undefined, cropFocusY: undefined, cropZoom: undefined, slotLocked: true }
      : e));
  }, [isOrdered, updatePage]);

  const applyDesign=useCallback((design:DesignDef)=>{
    if (isOrdered) return;
    // Designs only paint outer covers (+ keep inners white). Linings stay locked.
    // Collect all page defs from spreads
    const allPages=(spreads.flatMap(s=>[s.left,s.right]).filter(Boolean) as PageDef[]);
    const ts=Date.now();
    const updates:Record<number,EditorElement[]>={};

    const projectSide = (sideEls: typeof design.elements) =>
      // Live Design Studio layers only — never swap in the catalog mockup JPG.
      fitDesignToCanvas(sideEls, canvasH);

    const frontProjected = projectSide(designFrontElements(design));
    const backProjected = projectSide(designBackElements(design));

    // Inner pages stay white paper — never inherit the cover color.
    // Inside linings are locked endpapers (never written here).
    const whiteBg: DE = {
      type: "background",
      x: 0,
      y: 0,
      w: DESIGN_W,
      h: canvasH,
      rotation: 0,
      bgColor: "#FFFFFF",
    };

    for (const page of allPages) {
      if (isInsideLiningRole(page.role)) continue;
      if (page.role === "front_cover") {
        updates[page.dbId] = frontProjected.map((el, i) => ({
          ...el,
          id: `${design.id}-front-${page.dbId}-${i}-${ts}`,
        }));
      } else if (page.role === "back_cover") {
        updates[page.dbId] = backProjected.map((el, i) => ({
          ...el,
          id: `${design.id}-back-${page.dbId}-${i}-${ts}`,
        }));
      } else if (page.role === "inner") {
        const current = liveContent.current[page.dbId] ?? [];
        const withoutBg = current.filter((e) => e.type !== "background");
        updates[page.dbId] = [
          { ...whiteBg, id: `${design.id}-${page.dbId}-bg-${ts}` },
          ...withoutBg,
        ];
      }
    }

    batchUpdatePages(updates);
    setSelectedId(null);
    // Persist immediately — don't wait for the 1.5s debounce (user often
    // leaves right after picking a cover like Santorini).
    void flushSave();

    // Brief toast
    const name=design.name[lang]??design.id;
    setDesignToast(name);
    setTimeout(()=>setDesignToast(null),2800);
  },[spreads,batchUpdatePages,lang,canvasH,flushSave,isOrdered]);

  /** Blank-canvas starter: white pages everywhere; gentle cover prompts only. */
  const applyBlankStarter=useCallback(()=>{
    if (isOrdered) return;
    const allPages=(spreads.flatMap(s=>[s.left,s.right]).filter(Boolean) as PageDef[]);
    const ts=Date.now();
    const updates:Record<number,EditorElement[]>={};
    const whiteBg: DE = {
      type: "background", x: 0, y: 0, w: DESIGN_W, h: canvasH, rotation: 0, bgColor: "#FFFFFF",
    };
    const front = fitDesignToCanvas(blankFrontCoverElements(lang as 'sq'|'en'), canvasH);
    const back = fitDesignToCanvas(blankBackCoverElements(lang as 'sq'|'en'), canvasH);

    for (const page of allPages) {
      if (page.role === "front_cover") {
        updates[page.dbId] = front.map((el, i) => ({ ...el, id: `blank-front-${page.dbId}-${i}-${ts}` }));
      } else if (page.role === "back_cover") {
        updates[page.dbId] = back.map((el, i) => ({ ...el, id: `blank-back-${page.dbId}-${i}-${ts}` }));
      } else {
        updates[page.dbId] = [
          { ...whiteBg, id: `blank-${page.dbId}-bg-${ts}` },
        ];
      }
    }

    batchUpdatePages(updates);
    setSelectedId(null);
    void flushSave();
  },[spreads,batchUpdatePages,lang,canvasH,flushSave,isOrdered]);

  // Auto-apply a design chosen in the Wizard (first open of a fresh project).
  const pagesLoadedOnce=useRef(false);
  useEffect(()=>{
    if (isOrdered) return;
    if (pagesLoadedOnce.current||autoAppliedRef.current) return;
    if (Object.keys(pagesContent).length===0) return;
    if (!bookSize) return;
    pagesLoadedOnce.current=true;
    // Key by project only — if we include designId, a remount after clearing
    // sessionStorage becomes `${id}:none` and can wrongly apply the blank starter.
    const consumeKey = String(projectId);
    if (consumedWizardDesignKeys.has(consumeKey)) {
      autoAppliedRef.current=true;
      return;
    }
    consumedWizardDesignKeys.add(consumeKey);
    const designId=sessionStorage.getItem('wizard_initial_design');
    sessionStorage.removeItem('wizard_initial_design');
    autoAppliedRef.current=true;
    const allEmpty=Object.values(pagesContent).every(els=>!els?.length);
    if (!allEmpty) return;
    if (!designId || designId === BLANK_STARTER_ID) {
      applyBlankStarter();
      return;
    }
    const design=designsCatalog.find(d=>d.id===designId);
    if (design) applyDesign(design);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[Object.keys(pagesContent).length,projectId,bookSize]);

  // Stable callback for MobileSheet — avoids an inline arrow in JSX that would
  // defeat React.memo on MobileSheet and recreate it on every render.
  const requestApplyDesign=useCallback((d:DesignDef)=>{
    if (isOrdered) return;
    setPendingDesign(d);
  },[isOrdered]);

  const confirmApplyDesign=useCallback(()=>{
    if (isOrdered || !pendingDesign) return;
    applyDesign(pendingDesign);
    setPendingDesign(null);
    setShowSheet(false);
  },[pendingDesign,applyDesign,isOrdered]);

  const openPhotos=useCallback(()=>{
    setPickerOpen(true);
  },[]);

  if (authLoading || isLoading || (projectQueryEnabled && !project && !isError)) return (
    <div className="flex flex-col" style={{height:'100dvh',overflow:'hidden',background:'#F4F1EC'}}>
      {/* Header skeleton */}
      <div className="flex items-center justify-between px-3 md:px-5 bg-white border-b border-neutral-200 flex-shrink-0" style={{height:64}}>
        <div className="flex items-center gap-2.5">
          <div style={{width:32,height:32,borderRadius:8,background:'#E8E5E0'}}/>
          <div style={{width:110,height:13,borderRadius:6,background:'#E8E5E0'}}/>
        </div>
        <div className="flex items-center gap-2">
          {[72,56,56].map((w,i)=><div key={i} style={{width:w,height:32,borderRadius:999,background:'#E8E5E0'}}/>)}
        </div>
      </div>
      {/* Canvas skeleton */}
      <div className="flex-1 flex items-center justify-center" style={{padding:'24px 16px'}}>
        <div style={{
          width:'min(340px,90vw)',aspectRatio:'3/4',borderRadius:4,
          background:'linear-gradient(135deg,#E8E5E0 0%,#EDE9E3 50%,#E8E5E0 100%)',
          boxShadow:'0 20px 60px rgba(0,0,0,0.18)',
          animation:'skelPulse 1.6s ease-in-out infinite',
        }}/>
      </div>
      {/* Bottom nav skeleton */}
      <div className="flex items-center gap-2 border-t border-neutral-200 flex-shrink-0" style={{height:68,background:'#F5F2EE',padding:'0 12px'}}>
        {[28,...Array(5).fill(50),28].map((w,i)=><div key={i} style={{width:w,height:42,borderRadius:3,background:'#E4E0D8',flexShrink:0}}/>)}
      </div>
      <style>{`@keyframes skelPulse{0%,100%{opacity:1}50%{opacity:0.6}}`}</style>
    </div>
  );
  if (!isAuthenticated || isError||!project) return (
    <div className="h-screen flex items-center justify-center" style={{background:'#F4F1EC'}}>
      <div className="text-center">
        <p className="text-neutral-500 mb-4">{lang==='sq'?'Albumi nuk u gjet.':'Project not found.'}</p>
        <Link href="/projektet"><button className="px-4 py-2 bg-neutral-900 text-white rounded-full text-sm">← {lang==='sq'?'Mbrapa':'Back'}</button></Link>
      </div>
    </div>
  );

  const saveLabel=saveStatus==='saving'?'⏳ Saving…':saveStatus==='unsaved'?'● Unsaved':'✓ Saved';

  return (
    <div className="flex flex-col relative" style={{height:'100dvh',overflow:'hidden',background:'#F4F1EC'}}>
      {/* Design-applied toast */}
      {designToast && (
        <div style={{
          position:'fixed',bottom:28,left:'50%',transform:'translateX(-50%)',
          background:'rgba(20,18,14,0.92)',color:'rgba(255,255,255,0.90)',
          padding:'9px 20px',borderRadius:40,fontSize:12,letterSpacing:'0.04em',
          pointerEvents:'none',zIndex:9999,whiteSpace:'nowrap',
          boxShadow:'0 4px 24px rgba(0,0,0,0.28)',backdropFilter:'blur(8px)',
        }}>
          ✓&ensp;{lang==='sq'?`"${designToast}" u aplikua`:`"${designToast}" applied`}
        </div>
      )}

      <AlertDialog open={!!pendingDesign} onOpenChange={(open)=>{ if (!open) setPendingDesign(null); }}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('editor.designConfirm.title')}</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">{t('editor.designConfirm.body')}</span>
              {pendingDesign && (
                <span className="block text-neutral-700 font-medium">
                  {pendingDesign.name[lang] ?? pendingDesign.id}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('editor.designConfirm.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmApplyDesign}>
              {t('editor.designConfirm.apply')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* ── Collapsible header (mobile overlays the canvas: clear at the top, fade at the bottom) ── */}
      <div
        className={isMobile ? 'overflow-hidden' : 'flex-shrink-0 overflow-hidden'}
        style={isMobile ? {
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 40,
          height: headerCollapsed ? 0 : 'calc(64px + env(safe-area-inset-top, 0px))',
          transition: 'height 0.22s cubic-bezier(0.4,0,0.2,1)',
          pointerEvents: headerCollapsed ? 'none' : 'auto',
        } : {
          height: 54,
          transition: 'height 0.22s cubic-bezier(0.4,0,0.2,1)',
          background: '#fff',
        }}
      >
      {isMobile && !headerCollapsed && (
        <div
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            background: 'linear-gradient(180deg, rgba(244,241,236,0) 0%, rgba(244,241,236,0.28) 38%, rgba(244,241,236,0.82) 78%, rgba(244,241,236,0.96) 100%)',
            WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.35) 28%, #000 72%)',
            maskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.35) 28%, #000 72%)',
            backdropFilter: 'blur(16px) saturate(1.15)',
            WebkitBackdropFilter: 'blur(16px) saturate(1.15)',
          }}
        />
      )}
      <div className={`flex items-center justify-between px-3 md:px-5 ${isMobile ? '' : 'bg-white border-b border-neutral-200'}`}
        style={{
          position: 'relative',
          height: isMobile ? '100%' : 54,
          paddingTop: isMobile ? 'env(safe-area-inset-top, 0px)' : undefined,
        }}
        onTouchStart={isMobile ? e=>{headerSwipeRef.current={y:e.touches[0].clientY};} : undefined}
        onTouchEnd={isMobile ? e=>{
          if(!headerSwipeRef.current) return;
          const dy=e.changedTouches[0].clientY-headerSwipeRef.current.y;
          headerSwipeRef.current=null;
          if(dy<-28) setHeaderCollapsed(true);
        } : undefined}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Link href="/projektet">
            <button className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 flex-shrink-0"><ArrowLeft size={18}/></button>
          </Link>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-neutral-900 truncate leading-tight">{project.title||'My Album'}</p>
            <p className="text-[10px] text-neutral-400 leading-tight">{saveLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={undo}
            disabled={isOrdered || historyLen===0}
            title={lang==='sq'?`Zhbëj (${historyLen} hapa)`:`Undo (${historyLen} steps)`}
            className={`flex items-center gap-1.5 px-2.5 py-2 rounded-full text-xs font-medium border transition-all ${
              historyLen>0
                ? 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400 hover:bg-neutral-50'
                : 'bg-white text-neutral-300 border-neutral-100 cursor-not-allowed'
            }`}>
            <Undo2 size={13}/>
            {historyLen>0 && <span className="hidden md:inline tabular-nums">{historyLen}</span>}
          </button>
          <button
            onClick={redo}
            disabled={isOrdered || redoLen===0}
            title={lang==='sq'?`Ribëj (${redoLen} hapa)`:`Redo (${redoLen} steps)`}
            className={`flex items-center gap-1.5 px-2.5 py-2 rounded-full text-xs font-medium border transition-all ${
              redoLen>0
                ? 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400 hover:bg-neutral-50'
                : 'bg-white text-neutral-300 border-neutral-100 cursor-not-allowed'
            }`}>
            <Undo2 size={13} className="scale-x-[-1]"/>
            {redoLen>0 && <span className="hidden md:inline tabular-nums">{redoLen}</span>}
          </button>
          <button
            onClick={()=>setShow3D(v=>!v)}
            title={lang==='sq'?'Pamje 3D':'3D View'}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-medium border transition-all ${
              show3D
                ? 'bg-neutral-900 text-white border-neutral-900'
                : 'bg-white text-neutral-600 border-neutral-200 hover:border-neutral-400'
            }`}>
            <Box size={13}/><span>3D</span>
          </button>
          {isOrdered ? (
            <div
              className="flex items-center gap-2 px-3 md:px-4 py-2 rounded-full text-xs md:text-sm font-medium bg-emerald-50 text-emerald-800 border border-emerald-200"
              title={lang==='sq'?'Ky album është porositur — vetëm pamje':'This album is ordered — view only'}
            >
              <Lock size={13}/>
              <span>{lang==='sq'?'Porositur':'Ordered'}</span>
            </div>
          ) : (
          <button
            onClick={()=>{
              // Use live canvas state so a just-filled page isn't missed.
              const empty = getEmptyInnerPageNumbers(
                project?.pages as any,
                liveContent.current,
              );
              if (empty.length > 0) {
                setEmptyPagesWarn(empty);
                return;
              }
              // The order itself saves first and reports any problem in the modal.
              setShowOrder(true);
            }}
            title={lang==='sq'?'Porosit albumin':'Order album'}
            className="flex items-center gap-2 px-4 md:px-5 py-2 rounded-full text-xs md:text-sm font-medium transition-colors shadow-sm bg-neutral-900 text-white hover:bg-neutral-700">
            <ShoppingBag size={14}/><span>{lang==='sq'?'Porosit':'Order'}</span>
          </button>
          )}
        </div>
      </div>
      </div>{/* end collapsible header wrapper */}

      {isOrdered && (
        <div className="flex-shrink-0 px-3 md:px-5 py-2 text-center text-[11px] md:text-xs bg-amber-50 text-amber-900 border-b border-amber-100">
          {lang==='sq'
            ? 'Ky album është porositur. Ndryshimet nuk lejohen — mund ta shikoni vetëm.'
            : 'This album has been ordered. Editing is locked — view only.'}
        </div>
      )}

      {/* Pull-down handle — slides in when header is hidden on mobile */}
      {isMobile && (
        <div
          className="flex items-center justify-center cursor-pointer overflow-hidden"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 40,
            height: headerCollapsed ? 'calc(20px + env(safe-area-inset-top, 0px))' : 0,
            paddingTop: headerCollapsed ? 'env(safe-area-inset-top, 0px)' : 0,
            background: headerCollapsed
              ? 'linear-gradient(180deg, rgba(244,241,236,0.2) 0%, rgba(244,241,236,0.78) 100%)'
              : 'transparent',
            transition: 'height 0.22s cubic-bezier(0.4,0,0.2,1)',
          }}
          onClick={()=>setHeaderCollapsed(false)}
          onTouchStart={e=>{headerSwipeRef.current={y:e.touches[0].clientY};}}
          onTouchEnd={e=>{
            if(!headerSwipeRef.current) return;
            const dy=e.changedTouches[0].clientY-headerSwipeRef.current.y;
            headerSwipeRef.current=null;
            if(dy>18) setHeaderCollapsed(false);
          }}
        >
          <div style={{width:34,height:3,borderRadius:2,background:'#C8C4BB'}}/>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden min-h-0">
        {!isMobile && !isOrdered && (
          <Sidebar tab={tab} onTab={setTab} photos={photos} onUpload={upload} uploading={uploading}
            onAddPhoto={addPhoto} onAddText={addText} onAddSticker={addSticker} editorElements={catalogElements}
            onLayout={applyLayout} onApplyDesign={requestApplyDesign}
            selectedId={selectedIsBackground ? null : selectedId} onDelete={deleteSelected} lang={lang}
            designs={designsCatalog} layouts={editorLayouts} showDesigns={isCoverPage} photosOnCover={isCoverPage}/>
        )}
        <div
          className="flex-1 flex flex-col overflow-hidden min-w-0"
          style={isMobile ? {
            paddingTop: headerCollapsed
              ? 'env(safe-area-inset-top, 0px)'
              : 'calc(64px + env(safe-area-inset-top, 0px))',
          } : undefined}
        >

          {/* Mini spread — open-book preview on mobile + desktop; tap a side to edit it */}
          {currentSpread && !currentSpread.isSolo && (
            <div
              className="flex-shrink-0 flex items-center justify-center"
              style={{
                padding: isMobile ? '6px 12px 8px' : '8px 16px 10px',
                background: 'linear-gradient(180deg, rgba(244,241,236,0.35) 0%, rgba(247,244,239,0.92) 100%)',
              }}
            >
              {(() => {
                const thumbH = isMobile ? 52 : 64;
                const thumbW = Math.round(thumbH * (DESIGN_W / canvasH));
                const sides = (['left', 'right'] as const).map((side) => {
                  const page = side === 'left' ? currentSpread.left : currentSpread.right;
                  // Numbers only under the art — no "Left/Right" overlay on the thumb
                  const label = page?.pageNumber != null
                    ? String(page.pageNumber)
                    : isInsideLiningRole(page?.role)
                      ? (page?.role === 'locked_left' ? (lang === 'sq' ? 'Brenda' : 'In') : (lang === 'sq' ? 'Pas' : 'IB'))
                      : '·';
                  return { side, page, label, active: activeSide === side };
                });
                return (
                  <div
                    role="tablist"
                    aria-label={lang === 'sq' ? 'Faqet e hapura' : 'Open spread'}
                    style={{
                      display: 'flex',
                      alignItems: 'stretch',
                      borderRadius: 6,
                      boxShadow: '0 1px 2px rgba(40,32,20,0.06), 0 6px 16px rgba(40,32,20,0.08)',
                      background: '#EDE8E0',
                      padding: 3,
                    }}
                  >
                    {sides.map(({ side, page, label, active }, i) => (
                      <button
                        key={side}
                        type="button"
                        role="tab"
                        disabled={!page}
                        aria-selected={active}
                        aria-label={
                          isInsideLiningRole(page?.role)
                            ? (page?.role === 'locked_left'
                              ? (lang === 'sq' ? 'Kopertina e brendshme' : 'Inside cover')
                              : (lang === 'sq' ? 'Pas e brendshme' : 'Inside back'))
                            : page?.pageNumber != null
                              ? (lang === 'sq' ? `Faqja ${page.pageNumber}` : `Page ${page.pageNumber}`)
                              : side === 'left'
                                ? (lang === 'sq' ? 'Faqja majtas' : 'Left page')
                                : (lang === 'sq' ? 'Faqja djathtas' : 'Right page')
                        }
                        onClick={() => {
                          if (!page) return;
                          setActiveSide(side);
                          setSelectedId(null);
                        }}
                        className="flex flex-col items-center disabled:opacity-40 active:opacity-90"
                        style={{
                          width: thumbW + 6,
                          padding: '2px 3px 4px',
                          border: 'none',
                          background: active ? '#FFFFFF' : 'transparent',
                          borderRadius: i === 0 ? '4px 1px 1px 4px' : '1px 4px 4px 1px',
                          boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                          transition: 'background 0.18s ease, box-shadow 0.18s ease',
                          WebkitTapHighlightColor: 'transparent',
                          cursor: page ? 'pointer' : 'default',
                        }}
                      >
                        <div
                          style={{
                            width: thumbW,
                            height: thumbH,
                            borderRadius: side === 'left' ? '2px 0 0 2px' : '0 2px 2px 0',
                            overflow: 'hidden',
                            position: 'relative',
                            opacity: active ? 1 : 0.55,
                            outline: active ? '1.5px solid #C09A55' : '1px solid rgba(0,0,0,0.08)',
                            outlineOffset: -1,
                            transition: 'opacity 0.18s ease',
                            background: '#F3EEE6',
                          }}
                        >
                          {!page ? null : isInsideLiningRole(page.role) ? (
                            <LockedThumbHatch w={thumbW} h={thumbH} />
                          ) : (
                            <PageThumb
                              elements={spreadContent[page.dbId] ?? []}
                              width={thumbW}
                              height={thumbH}
                              canvasH={canvasH}
                              fit="cover"
                              priority={active}
                            />
                          )}
                        </div>
                        <span
                          style={{
                            marginTop: 4,
                            minHeight: 9,
                            fontSize: 9,
                            lineHeight: 1,
                            fontWeight: active ? 700 : 500,
                            letterSpacing: '0.02em',
                            color: active ? '#9A7A3E' : '#A39A8E',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {label || '\u00A0'}
                        </span>
                        <span
                          aria-hidden
                          style={{
                            marginTop: 3,
                            width: active ? 12 : 0,
                            height: 2,
                            borderRadius: 1,
                            background: 'linear-gradient(90deg,#C09A55,#E0BB7A)',
                            transition: 'width 0.22s cubic-bezier(0.34,1.56,0.64,1)',
                          }}
                        />
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Canvas area — page swipe handled on Konva stage (PageCanvas) */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            <AnimatePresence initial={false}>
              {!isMobile && !isOrdered && selectedIsBackground && coverBgDockSide === 'left' && (
                <CoverBackgroundDock
                  key="cover-bg-dock-left"
                  side="left"
                  bg={activeCoverBg}
                  photos={photos}
                  uploading={uploading}
                  lang={lang}
                  onClose={() => setSelectedId(null)}
                  onSetColor={setCoverColor}
                  onSetGradient={setCoverGradient}
                  onSetPhoto={setCoverPhoto}
                  onUploadPhoto={uploadCoverPhoto}
                  onChangeCrop={(patch) => {
                    if (activeCoverBg?.id && activePageId) changeEl(activePageId, activeCoverBg.id, patch);
                  }}
                />
              )}
            </AnimatePresence>
            <div ref={canvasRef}
              className="flex-1 min-h-0 flex items-center justify-center min-w-0 relative"
              style={isMobile
                ? {
                    overflowX: 'hidden',
                    overflowY: 'auto',
                    padding: '16px 12px',
                    touchAction: 'pan-y',
                    overscrollBehavior: 'none',
                  }
                : {
                    padding: '56px 64px',
                    overflowX: 'hidden',
                    overflowY: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    touchAction: 'pan-y',
                    overscrollBehavior: 'contain',
                  }}>
              {currentSpread ? (
                <SpreadView spread={currentSpread} spreadContent={spreadContent}
                  selectedId={selectedId} activeSide={activeSide}
                  onActiveSide={setActiveSide}
                  onSelectId={setSelectedId} onChangeEl={changeEl} onOpenPhotos={openPhotos} onDelete={deleteSelected}
                  onClearLayout={isOrdered ? undefined : clearLayout}
                  onClearSlotPhoto={isOrdered ? undefined : clearSlotPhoto}
                  onGestureStart={beginHistoryGesture}
                  onElementDragActive={onElementDragActive}
                  onPageSwipe={isMobile ? onPageSwipe : undefined}
                  onDropPhoto={isOrdered ? undefined : placePhotoInTarget}
                  onDropFiles={isOrdered ? undefined : dropDesktopFiles}
                  onDropSticker={isOrdered ? undefined : placeStickerOnPage}
                  onRequestLayout={isOrdered ? undefined : openLayoutPicker}
                  pageW={pageW} pageH={pageH} canvasH={canvasH} shapeRefs={shapeRefs} isMobile={isMobile}
                  readOnly={isOrdered} lang={lang}/>
              ) : <p className="text-neutral-400 text-sm">No pages found</p>}

              {/* Desktop: dim canvas until an inner page has a layout */}
              {!isMobile && !isOrdered && layoutGateOpen && activeNeedsLayout && (
                <div
                  className="absolute inset-0 z-40 flex items-center justify-center p-6"
                  style={{ background: 'rgba(20,16,12,0.55)', backdropFilter: 'blur(2px)' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div
                    className="w-full max-w-lg max-h-[min(72vh,560px)] overflow-y-auto rounded-2xl bg-white shadow-2xl p-5"
                    style={{ border: '1px solid rgba(0,0,0,0.06)' }}
                  >
                    <p className="text-[10px] uppercase tracking-[0.16em] text-neutral-400 font-semibold mb-1">
                      {lang === 'sq' ? 'Paraqitje' : 'Layout'}
                    </p>
                    <h3 className="text-lg font-semibold text-neutral-900 mb-1">
                      {lang === 'sq' ? 'Zgjidhni një paraqitje' : 'Choose a layout'}
                    </h3>
                    <p className="text-xs text-neutral-500 mb-4 leading-relaxed">
                      {lang === 'sq'
                        ? 'Paraqitja nevojitet për foto. Teksti dhe ikonat mund të shtohen lirisht pa paraqitje.'
                        : 'A layout is required for photos. Text and icons can be added freely without one.'}
                    </p>
                    {[...new Set(editorLayouts.map(l => l.category))].map(cat => (
                      <div key={cat} className="mb-4">
                        <p className="text-[9px] uppercase tracking-widest text-neutral-400 font-semibold mb-2">
                          {(LAYOUT_CATEGORY_LABELS[cat]?.[lang]) ?? cat}
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                          {editorLayouts.filter(l => l.category === cat).map(l => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => applyLayout(l.id)}
                              className="flex flex-col items-center gap-1.5 p-2 rounded-xl border border-neutral-200 hover:border-neutral-800 hover:bg-neutral-50 transition-all"
                            >
                              <LayoutThumb zones={l.zones} />
                              <span className="text-[9px] text-neutral-500 text-center leading-tight w-full">
                                {l.label[lang]}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <AnimatePresence initial={false}>
              {!isMobile && !isOrdered && selectedIsBackground && coverBgDockSide === 'right' && (
                <CoverBackgroundDock
                  key="cover-bg-dock-right"
                  side="right"
                  bg={activeCoverBg}
                  photos={photos}
                  uploading={uploading}
                  lang={lang}
                  onClose={() => setSelectedId(null)}
                  onSetColor={setCoverColor}
                  onSetGradient={setCoverGradient}
                  onSetPhoto={setCoverPhoto}
                  onUploadPhoto={uploadCoverPhoto}
                  onChangeCrop={(patch) => {
                    if (activeCoverBg?.id && activePageId) changeEl(activePageId, activeCoverBg.id, patch);
                  }}
                />
              )}
            </AnimatePresence>
          </div>
          <SpreadNav spreads={spreads} current={spreadIdx}
            onChange={onSpreadChange}
            onAddSpread={addSpread} addingSpread={addingSpread}
            onReorder={reorderSpreads}
            onDeleteSpread={deleteSpread} deletingSpread={deletingSpread}
            pagesContent={pagesContent} canvasH={canvasH} lang={lang}
            readOnly={isOrdered}/>
          {isMobile && !isOrdered && (
            <div id={MOBILE_DOCK_ID} className="relative flex-shrink-0" style={{ height: 0, zIndex: 30 }} />
          )}
          {isMobile && !isOrdered && (
            <div className="flex items-center border-t border-neutral-200 bg-white py-1 px-1 flex-shrink-0" style={{gap:2}}>
              {([
                ...(isCoverPage ? [{id:'designs' as const, Icon:Wand2, label:lang==='sq'?'Dizajne':'Style'}] : []),
                {id:'layouts' as const, Icon:LayoutTemplate, label:lang==='sq'?'Paraqitje':'Layout'},
                {id:'photos' as const, Icon:ImageIcon, label:lang==='sq'?'Foto':'Photos'},
                {id:'text' as const, Icon:Type, label:lang==='sq'?'Tekst / Art':'Text / Art'},
              ]).map(({id,Icon,label})=>(
                <button key={id} onClick={()=>{setTab(id);setShowSheet(true);}}
                  className={`flex flex-col items-center gap-0.5 flex-1 py-1.5 rounded-xl text-[10px] transition-colors ${tab===id&&showSheet?'text-neutral-900 bg-neutral-100':'text-neutral-400'}`}>
                  <Icon size={20}/>{label}
                </button>
              ))}
              <button onClick={() => deleteSelected()}
                disabled={!selectedId || selectedIsBackground || selectedIsLayoutSlot}
                className={`flex flex-col items-center gap-0.5 flex-1 py-1.5 rounded-xl text-[10px] transition-colors ${selectedId && !selectedIsBackground && !selectedIsLayoutSlot?'text-red-400 active:bg-red-50':'text-neutral-200 pointer-events-none'}`}>
                <Trash2 size={20}/>{lang==='sq'?'Fshi':'Delete'}
              </button>
            </div>
          )}
        </div>
      </div>

      {isMobile && !isOrdered && <MobileSheet tab={tab} show={showSheet} onClose={()=>setShowSheet(false)}
        photos={photos} onUpload={upload} uploading={uploading}
        onAddPhoto={addPhoto} onLayout={applyLayout} onAddText={addText}
        onAddSticker={addSticker} editorElements={catalogElements}
        onApplyDesign={requestApplyDesign} lang={lang} designs={designsCatalog} layouts={editorLayouts}
        showDesigns={isCoverPage} photosOnCover={isCoverPage}/>}

      {isMobile && !isOrdered && (
        <CoverBgMobileSheet
          show={selectedIsBackground && !bgOnPage}
          onPositionOnPage={() => setBgOnPage(true)}
          onClose={() => setSelectedId(null)}
          bg={activeCoverBg}
          photos={photos}
          uploading={uploading}
          lang={lang}
          onSetColor={setCoverColor}
          onSetGradient={setCoverGradient}
          onSetPhoto={setCoverPhoto}
          onUploadPhoto={uploadCoverPhoto}
          onChangeCrop={(patch) => {
            if (activeCoverBg?.id && activePageId) changeEl(activePageId, activeCoverBg.id, patch);
          }}
        />
      )}

      {pickerOpen && !isOrdered && (
        <InlinePhotoPicker
          photos={photos}
          onSelect={url=>{addPhoto(url);setPickerOpen(false);}}
          onUploadAndPlace={uploadAndPlace}
          uploading={uploading}
          onClose={()=>setPickerOpen(false)}
          lang={lang}
        />
      )}

      <AnimatePresence>
        {/* Stays open after ordering so the WhatsApp button remains reachable. */}
        {showOrder && (
          <OrderModal
            key="ord"
            project={project}
            onClose={()=>setShowOrder(false)}
            lang={lang}
            flushSave={flushSave}
            prepareForPrint={prepareForPrint}
            bookSize={bookSize}
            fallbackPricing={{
              basePriceLek: Number((appSettings as any)?.basePriceLek) || undefined,
              minPages: Number((appSettings as any)?.minPages) || undefined,
              extraSpreadPriceLek: Number((appSettings as any)?.extraSpreadPriceLek) || undefined,
            }}
          />
        )}
      </AnimatePresence>

      {/* Empty pages warning — shown when client taps Porosit with blank inners */}
      <AnimatePresence>
        {emptyPagesWarn.length>0 && (
          <motion.div key="empty-warn" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}}
            className="fixed inset-0 z-50 flex items-end md:items-center justify-center" style={{background:'rgba(0,0,0,0.5)'}}
            onClick={()=>setEmptyPagesWarn([])}>
            <motion.div initial={{y:60,opacity:0}} animate={{y:0,opacity:1}} exit={{y:60,opacity:0}}
              onClick={e=>e.stopPropagation()}
              className="bg-white w-full md:max-w-sm md:rounded-2xl rounded-t-2xl p-6 shadow-2xl">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-10 h-10 rounded-full bg-amber-50 flex items-center justify-center flex-shrink-0 text-lg" aria-hidden>
                  ⚠️
                </div>
                <div className="min-w-0">
                  <h3 className="font-semibold text-neutral-900 text-base leading-snug">
                    {lang==='sq'?'Albumi nuk është gati ende':'Your album isn\'t ready yet'}
                  </h3>
                  <p className="text-xs text-neutral-400 mt-1">
                    {lang==='sq'
                      ? (emptyPagesWarn.length===1
                          ? '1 faqe e brendshme është ende bosh'
                          : `${emptyPagesWarn.length} faqe të brendshme janë ende bosh`)
                      : (emptyPagesWarn.length===1
                          ? '1 inner page is still empty'
                          : `${emptyPagesWarn.length} inner pages are still empty`)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-4">
                {emptyPagesWarn.map(n=>(
                  <span key={n} className="px-2.5 py-1 bg-amber-50 text-amber-900 border border-amber-100 rounded-full text-xs font-medium">
                    {lang==='sq'?`Faqja ${n}`:`Page ${n}`}
                  </span>
                ))}
              </div>
              <p className="text-sm text-neutral-600 mb-5 leading-relaxed">
                {lang==='sq'
                  ? 'Para se të porosisësh, plotëso çdo faqe të brendshme me foto ose tekst. Kopertinat e jashtme nuk llogariten.'
                  : 'Before you order, fill every inner page with a photo or text. Outer covers don\'t count.'}
              </p>
              <button onClick={()=>setEmptyPagesWarn([])}
                className="w-full py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium active:bg-neutral-700 transition-colors">
                {lang==='sq'?'Kthehu te albumi':'Back to album'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {show3D && (
          <motion.div key="3d" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:0.3}}>
            <ErrorBoundary fallback={<Book3DCrashFallback onClose={()=>setShow3D(false)} lang={lang} />}>
              <React.Suspense fallback={
                <div className="fixed inset-0 z-50 flex items-center justify-center" style={{background:'rgba(0,0,0,0.85)'}}>
                  <Loader2 size={32} className="animate-spin text-white opacity-60"/>
                </div>
              }>
                <Book3DViewer
                  project={project}
                  pagesContent={pagesContent}
                  spreads={spreads as any}
                  onClose={()=>setShow3D(false)}
                  lang={lang}
                  canvasH={canvasH}
                />
              </React.Suspense>
            </ErrorBoundary>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
