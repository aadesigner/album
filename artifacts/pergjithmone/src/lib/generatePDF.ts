import { isStrokeOnlyShape, shapePathForElement } from './shapes';
import { resolvePublicImageSrc } from './categoryImages';
import { loadCachedImage, bitmapWidth, bitmapHeight, type CachedBitmap } from './imageCache';

/**
 * PDF preview generator — renders each photobook page to an off-screen
 * Canvas 2D context (matching the Konva editor output), then assembles
 * all pages into a downloadable jsPDF document.
 */
// jsPDF is loaded dynamically so it never enters the initial editor bundle

// ── Must match Editor constants exactly ──────────────────────────────────────
const DESIGN_W   = 600;
const DESIGN_H   = 800; // 3:4 reference height — see getCanvasHeight()
/** Print paper — empty spacing around photos must stay pure white (not cream/tint). */
const PAPER_COLOR = '#FFFFFF';

function isCoverRole(role?: string): boolean {
  return role === 'front_cover' || role === 'back_cover';
}

// Fallback PDF page size (3:4 ratio, 150×200mm) used only if no real book
// dimensions are supplied — callers should always pass the project's actual
// book size so the export matches its real physical dimensions/aspect ratio.
const FALLBACK_PDF_W_MM = 150;
const FALLBACK_PDF_H_MM = 200;

// Render scale — 2× gives ~1200px-wide output (good preview quality)
const SCALE = 2;

/** Mirrors designs.ts's getCanvasHeight() — kept local so this module has no
 *  dependency on the editor's design-data module. */
function getCanvasHeight(bookWidthCm?: number, bookHeightCm?: number): number {
  if (!bookWidthCm || !bookHeightCm) return DESIGN_H;
  return Math.round(DESIGN_W * (bookHeightCm / bookWidthCm));
}

function isLandmarkPng(src?: string | null): boolean {
  return !!src && /\/designs\/(?:eiffel-tower|sagrada-familia)\.png(?:$|[?#])/i.test(src);
}

function coverImageLetterbox(el: { src?: string; objectFit?: string; mixBlendMode?: string }): boolean {
  return el.objectFit === 'contain' || isLandmarkPng(el.src);
}

/** Physical PDF page + raster that shares its aspect (no squash onto the page). */
export function pdfPageLayout(
  bookSize?: { widthCm?: number; heightCm?: number },
  scale = SCALE,
): {
  pdfWMm: number;
  pdfHMm: number;
  canvasH: number;
  outW: number;
  outH: number;
  orientation: 'portrait' | 'landscape';
} {
  const pdfWMm = bookSize?.widthCm ? bookSize.widthCm * 10 : FALLBACK_PDF_W_MM;
  const pdfHMm = bookSize?.heightCm ? bookSize.heightCm * 10 : FALLBACK_PDF_H_MM;
  const canvasH = getCanvasHeight(bookSize?.widthCm, bookSize?.heightCm);
  const outW = DESIGN_W * scale;
  const outH = Math.max(1, Math.round(outW * (pdfHMm / pdfWMm)));
  const orientation = pdfHMm >= pdfWMm ? 'portrait' : 'landscape';
  return { pdfWMm, pdfHMm, canvasH, outW, outH, orientation };
}

// ── Types (subset of EditorElement) ─────────────────────────────────────────
export interface PdfElement {
  id: string;
  type: 'image' | 'text' | 'placeholder' | 'background' | 'shape';
  x: number; y: number; w: number; h: number;
  rotation?: number; opacity?: number;
  // background
  bgColor?: string;
  bgGradientFrom?: string; bgGradientTo?: string; bgGradientDir?: 'tb'|'lr'|'diag';
  // shape
  fill?: string; strokeColor?: string; strokeWidth?: number;
  strokeDash?: number[]; cornerRadius?: number; shapeKind?: string;
  // image
  src?: string;
  cropFocusX?: number;
  cropFocusY?: number;
  cropZoom?: number;
  objectFit?: 'cover' | 'contain';
  mixBlendMode?: string;
  sticker?: boolean;
  // text
  text?: string; fontSize?: number; fontFamily?: string; fontStyle?: string;
  align?: 'left'|'center'|'right'; lineHeight?: number;   letterSpacing?: number;
  verticalAlign?: 'top' | 'middle' | 'bottom';
}

export interface PdfPage {
  dbId: number;
  role: string;
  pageNumber?: number;
  elements: PdfElement[];
}

// ── Image loader (with crossOrigin) ─────────────────────────────────────────
const imgCache = new Map<string, CachedBitmap>();

function imageUrl(src: string): string {
  return resolvePublicImageSrc(src) || src;
}

function loadImg(src: string): Promise<CachedBitmap> {
  const url = imageUrl(src);
  if (imgCache.has(url)) return Promise.resolve(imgCache.get(url)!);
  return loadCachedImage(url).then((img) => {
    imgCache.set(url, img);
    return img;
  });
}


// ── Simple word-wrap (letterSpacing-aware — matches Konva Text) ─────────────
function measureLineWidth(ctx: CanvasRenderingContext2D, text: string, letterSpacing: number): number {
  if (!text) return 0;
  if (!letterSpacing) return ctx.measureText(text).width;
  const chars = [...text];
  let w = 0;
  for (let i = 0; i < chars.length; i++) {
    w += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) w += letterSpacing;
  }
  return w;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  letterSpacing = 0,
): string[] {
  const paragraphs = text.split('\n');
  const out: string[] = [];
  for (const para of paragraphs) {
    if (!para) { out.push(''); continue; }
    const words = para.split(' ');
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (measureLineWidth(ctx, test, letterSpacing) <= maxW || !line) {
        line = test;
        if (measureLineWidth(ctx, line, letterSpacing) > maxW && [...line].length > 1) {
          let chunk = '';
          for (const ch of [...line]) {
            const next = chunk + ch;
            if (chunk && measureLineWidth(ctx, next, letterSpacing) > maxW) {
              out.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          line = chunk;
        }
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
) {
  if (!letterSpacing) {
    ctx.fillText(text, x, y);
    return;
  }
  let cursor = x;
  for (const ch of [...text]) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + letterSpacing;
  }
}

function paintLockedLiningClient(
  ctx: CanvasRenderingContext2D,
  canvasH: number,
  role?: string,
): void {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, DESIGN_W, canvasH);
  ctx.save();
  ctx.strokeStyle = 'rgba(120,120,120,0.14)';
  ctx.lineWidth = 1;
  const step = 14;
  for (let x = -canvasH; x < DESIGN_W + canvasH; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + canvasH, canvasH);
    ctx.stroke();
  }
  ctx.restore();
  const isBack = role === 'locked_right' || role === 'inside_back_cover';
  const titleSq = isBack ? 'Kopertina e pasme e brendshme' : 'Kopertina e brendshme';
  const titleEn = isBack ? 'Inside back cover' : 'Inside cover';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(90,90,90,0.55)';
  ctx.font = `${Math.round(DESIGN_W * 0.035)}px Georgia, serif`;
  ctx.fillText(titleSq, DESIGN_W / 2, canvasH / 2 - DESIGN_W * 0.03);
  ctx.fillStyle = 'rgba(120,120,120,0.45)';
  ctx.font = `${Math.round(DESIGN_W * 0.028)}px Arial, sans-serif`;
  ctx.fillText(titleEn, DESIGN_W / 2, canvasH / 2 + DESIGN_W * 0.02);
  ctx.fillStyle = 'rgba(140,140,140,0.4)';
  ctx.font = `${Math.round(DESIGN_W * 0.022)}px Arial, sans-serif`;
  ctx.fillText('E bllokuar  ·  Not editable', DESIGN_W / 2, canvasH / 2 + DESIGN_W * 0.065);
}

// ── Render one page to a JPEG data-URL ──────────────────────────────────────
async function renderPage(
  elements: PdfElement[],
  canvasH: number,
  outW: number,
  outH: number,
  role?: string,
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width  = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(outW / DESIGN_W, outH / Math.max(1, canvasH));

  // Paper base
  ctx.fillStyle = PAPER_COLOR;
  ctx.fillRect(0, 0, DESIGN_W, canvasH);

  if (
    role === 'locked_left'
    || role === 'locked_right'
    || role === 'inside_cover'
    || role === 'inside_back_cover'
  ) {
    paintLockedLiningClient(ctx, canvasH, role);
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  // Pre-load all images on this page in parallel (photos + wallpaper backgrounds)
  await Promise.allSettled(
    elements
      .filter(e => (e.type === 'image' || e.type === 'background') && e.src)
      .map(e => loadImg(e.src!))
  );

  const paintOrder = [...elements].sort((a, b) => {
    const rank = (t?: string) => (t === 'background' ? 0 : t === 'placeholder' ? 1 : 2);
    return rank(a.type) - rank(b.type);
  });

  for (const el of paintOrder) {
    ctx.save();
    ctx.globalAlpha = el.opacity ?? 1;

    // Rotate around element centre
    if (el.rotation) {
      ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
      ctx.rotate((el.rotation * Math.PI) / 180);
      ctx.translate(-(el.x + el.w / 2), -(el.y + el.h / 2));
    }

    // ── Background ─────────────────────────────────────────────────────────
    if (el.type === 'background') {
      const wallpaper = el.src ? imgCache.get(imageUrl(el.src)) : undefined;
      if (wallpaper) {
        // object-fit: cover the full page (honours crop focus + zoom)
        const z = Math.max(1, el.cropZoom ?? 1);
        const iw = bitmapWidth(wallpaper);
        const ih = bitmapHeight(wallpaper);
        const scale = Math.max(
          DESIGN_W / Math.max(1, iw),
          canvasH / Math.max(1, ih),
        ) * z;
        const cw = DESIGN_W / scale;
        const ch = canvasH / scale;
        const maxX = Math.max(0, iw - cw);
        const maxY = Math.max(0, ih - ch);
        const fx = Math.min(1, Math.max(0, el.cropFocusX ?? 0.5));
        const fy = Math.min(1, Math.max(0, el.cropFocusY ?? 0.5));
        const cx = maxX * fx;
        const cy = maxY * fy;
        ctx.drawImage(wallpaper, cx, cy, cw, ch, 0, 0, DESIGN_W, canvasH);
      } else if (el.bgGradientFrom) {
        const ex = el.bgGradientDir === 'lr'   ? DESIGN_W :
                   el.bgGradientDir === 'diag'  ? DESIGN_W : 0;
        const ey = el.bgGradientDir === 'lr'   ? 0 :
                   el.bgGradientDir === 'diag'  ? canvasH : canvasH;
        const grad = ctx.createLinearGradient(0, 0, ex, ey);
        grad.addColorStop(0, el.bgGradientFrom);
        grad.addColorStop(1, el.bgGradientTo || '#fff');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, DESIGN_W, canvasH);
      } else {
        // Inner / content pages: empty margins are always white (never category cream).
        // Covers keep their intentional solid plate color.
        ctx.fillStyle = isCoverRole(role) ? (el.bgColor || PAPER_COLOR) : PAPER_COLOR;
        ctx.fillRect(0, 0, DESIGN_W, canvasH);
      }
    }

    // ── Shape ──────────────────────────────────────────────────────────────
    else if (el.type === 'shape') {
      const d = shapePathForElement(el.shapeKind, el.w, el.h, el.cornerRadius);
      const path = new Path2D(d);
      ctx.translate(el.x, el.y);
      const strokeOnly = isStrokeOnlyShape(el.shapeKind);

      if (!strokeOnly && el.fill && el.fill !== 'transparent') {
        ctx.fillStyle = el.fill;
        ctx.fill(path, 'evenodd');
      }
      if (el.strokeColor && (el.strokeWidth ?? 0) > 0) {
        ctx.strokeStyle = el.strokeColor;
        ctx.lineWidth   = el.strokeWidth!;
        if (el.strokeDash?.length) ctx.setLineDash(el.strokeDash);
        ctx.lineCap = 'round';
        ctx.stroke(path);
        ctx.setLineDash([]);
      } else if (strokeOnly) {
        ctx.strokeStyle = el.strokeColor || '#1A1A1A';
        ctx.lineWidth   = el.strokeWidth || 4;
        ctx.lineCap = 'round';
        ctx.stroke(path);
      }
    }

    // ── Image ──────────────────────────────────────────────────────────────
    else if (el.type === 'image' && el.src) {
      const img = imgCache.get(imageUrl(el.src));
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(el.x, el.y, el.w, el.h);
        ctx.clip();
        const iw = bitmapWidth(img);
        const ih = bitmapHeight(img);
        if (coverImageLetterbox(el)) {
          // Photo contain gaps stay white paper. Landmark cutouts (Paris/Barcelona)
          // are transparent, so a white plate would cover the admin cover color.
          if (!el.sticker && !isLandmarkPng(el.src)) {
            ctx.fillStyle = PAPER_COLOR;
            ctx.fillRect(el.x, el.y, el.w, el.h);
          }
          const s = Math.min(el.w / iw, el.h / ih);
          const dw = iw * s;
          const dh = ih * s;
          ctx.drawImage(img, 0, 0, iw, ih,
            el.x + (el.w - dw) / 2, el.y + (el.h - dh) / 2, dw, dh);
        } else {
          // object-fit: cover crop (honours saved crop focus + zoom)
          const z = Math.max(1, el.cropZoom ?? 1);
          const sx = el.w / iw;
          const sy = el.h / ih;
          const s  = Math.max(sx, sy) * z;
          const cw = el.w / s;
          const ch = el.h / s;
          const maxX = Math.max(0, iw - cw);
          const maxY = Math.max(0, ih - ch);
          const fx = Math.min(1, Math.max(0, el.cropFocusX ?? 0.5));
          const fy = Math.min(1, Math.max(0, el.cropFocusY ?? 0.5));
          const cx = maxX * fx;
          const cy = maxY * fy;
          ctx.drawImage(img, cx, cy, cw, ch, el.x, el.y, el.w, el.h);
        }
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
      } else {
        // Missing photo/icon — leave paper. Grey plates looked like broken covers.
      }
    }

    // ── Text ───────────────────────────────────────────────────────────────
    else if (el.type === 'text' && el.text) {
      // Match KonvaText: padding=6, wrap=word, letterSpacing, verticalAlign.
      const pad       = 6;
      const fontSize  = el.fontSize  ?? 20;
      const lh        = el.lineHeight ?? 1.2;
      const family    = el.fontFamily ?? 'Georgia, serif';
      const style     = el.fontStyle  ?? 'normal';
      const color     = el.fill       ?? '#1a1a1a';
      const alignment = el.align      ?? 'center';
      const vAlign    = el.verticalAlign || 'top';
      const letterSpacing = el.letterSpacing ?? 0;

      const isBold   = style.includes('bold');
      const isItalic = style.includes('italic');
      const fontStr  = `${isItalic ? 'italic ' : ''}${isBold ? 'bold ' : ''}${fontSize}px ${family}`;
      ctx.font         = fontStr;
      ctx.fillStyle    = color;
      ctx.textBaseline = 'top';

      const maxW = Math.max(1, el.w - pad * 2);
      const innerH = Math.max(0, el.h - pad * 2);
      const lines = wrapLines(ctx, el.text, maxW, letterSpacing);
      const lineH = fontSize * lh;
      const textH = lines.length * lineH;
      const bleedX = Math.max(4, Math.ceil(fontSize * 0.2));
      const bleedY = Math.max(4, Math.ceil(fontSize * 0.4));
      const neededH = Math.max(el.h, Math.ceil(textH + pad * 2 + bleedY));

      let startY = el.y + pad;
      if (vAlign === 'middle') startY = el.y + pad + Math.max(0, (innerH - textH) / 2);
      if (vAlign === 'bottom') startY = el.y + el.h - pad - textH;
      if (textH > innerH && vAlign !== 'top') startY = el.y + pad;

      ctx.save();
      ctx.beginPath();
      ctx.rect(el.x - bleedX, Math.min(el.y, startY) - 2, el.w + bleedX * 2, neededH + bleedY + 4);
      ctx.clip();

      for (const line of lines) {
        const lineW = measureLineWidth(ctx, line, letterSpacing);
        let x = el.x + pad;
        if (alignment === 'center') x = el.x + (el.w - lineW) / 2;
        if (alignment === 'right')  x = el.x + el.w - pad - lineW;
        drawSpacedText(ctx, line, x, startY, letterSpacing);
        startY += lineH;
      }
      ctx.restore();
    }

    // Empty photo slots — white plate (matches print paper)
    else if (el.type === 'placeholder') {
      ctx.fillStyle = PAPER_COLOR;
      ctx.fillRect(el.x, el.y, el.w, el.h);
    }

    ctx.restore();
  }

  return canvas.toDataURL('image/jpeg', 0.92);
}

// ── Public API ───────────────────────────────────────────────────────────────
export async function generatePDF(
  pages: PdfPage[],
  title: string,
  onProgress?: (current: number, total: number) => void,
  bookSize?: { widthCm?: number; heightCm?: number },
): Promise<void> {
  // Wait for Great Vibes / Londrina / etc. so canvas text matches the editor.
  const { ensureEditorFonts } = await import('./editorFonts');
  await ensureEditorFonts();

  const roleRank: Record<string, number> = {
    front_cover: 0, locked_left: 1, inside_cover: 1, inner: 2,
    locked_right: 3, inside_back_cover: 3, back_cover: 4,
  };
  const toRender = [...pages].sort((a, b) => {
    const ra = roleRank[a.role] ?? 2;
    const rb = roleRank[b.role] ?? 2;
    if (ra !== rb) return ra - rb;
    return (a.pageNumber ?? 0) - (b.pageNumber ?? 0);
  });

  // Physical PDF page size follows the project's real book dimensions
  // (cm → mm) instead of a fixed 3:4 fallback, so square/other-ratio books
  // export at their correct, undistorted size.
  const { pdfWMm, pdfHMm, canvasH, outW, outH, orientation } = pdfPageLayout(bookSize);

  const { default: jsPDF } = await import('jspdf');
  const pdf = new jsPDF({
    orientation,
    unit: 'mm',
    format: [pdfWMm, pdfHMm],
  });

  for (let i = 0; i < toRender.length; i++) {
    onProgress?.(i + 1, toRender.length);

    const dataURL = await renderPage(toRender[i].elements, canvasH, outW, outH, toRender[i].role);

    if (i > 0) pdf.addPage([pdfWMm, pdfHMm], orientation);
    pdf.addImage(dataURL, 'JPEG', 0, 0, pdfWMm, pdfHMm);
  }

  const filename = `${(title || 'album').replace(/[^a-z0-9_\-]/gi, '_')}.pdf`;
  pdf.save(filename);
}
