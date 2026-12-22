import { describe, it, expect } from 'vitest';
import { imageFrameCoverFit, imageFrameFocusFromOffset, PHOTO_CORNER_ZOOM, PHOTO_MAX_ZOOM, minPhotoAdjustZoom, zoomPhotoCrop } from './designs';

describe('imageFrameCoverFit', () => {
  it('landscape photo in square frame can pan horizontally only', () => {
    const fit = imageFrameCoverFit(2000, 1000, 400, 400, 0.5, 0.5);
    expect(fit.canPan).toBe(true);
    expect(fit.maxOffY).toBe(0);
    expect(fit.maxOffX).toBeGreaterThan(1);
    expect(fit.ih).toBeCloseTo(400);
    expect(fit.offX).toBeCloseTo(fit.maxOffX * 0.5);
  });

  it('portrait photo in landscape frame can pan vertically', () => {
    const fit = imageFrameCoverFit(800, 1600, 600, 300, 0.25, 0.75);
    expect(fit.canPan).toBe(true);
    expect(fit.maxOffX).toBe(0);
    expect(fit.maxOffY).toBeGreaterThan(1);
    expect(fit.offY).toBeCloseTo(fit.maxOffY * 0.75);
  });

  it('exact aspect match cannot pan', () => {
    const fit = imageFrameCoverFit(1000, 800, 500, 400, 0.5, 0.5);
    expect(fit.canPan).toBe(false);
    expect(fit.maxOffX).toBe(0);
    expect(fit.maxOffY).toBe(0);
    expect(fit.iw).toBeCloseTo(500);
    expect(fit.ih).toBeCloseTo(400);
  });

  it('clamps focus to 0–1', () => {
    const lo = imageFrameCoverFit(2000, 1000, 400, 400, -2, -2);
    const hi = imageFrameCoverFit(2000, 1000, 400, 400, 3, 3);
    expect(lo.offX).toBe(0);
    expect(lo.offY).toBe(0);
    expect(hi.offX).toBeCloseTo(hi.maxOffX);
    expect(hi.offY).toBeCloseTo(hi.maxOffY);
  });

  it('corner zoom unlocks 2D pan on landscape-in-square', () => {
    const fit = imageFrameCoverFit(2000, 1000, 400, 400, 0, 0, PHOTO_CORNER_ZOOM);
    expect(fit.maxOffX).toBeGreaterThan(1);
    expect(fit.maxOffY).toBeGreaterThan(1);
    expect(fit.offX).toBe(0);
    expect(fit.offY).toBe(0);
    const corner = imageFrameCoverFit(2000, 1000, 400, 400, 1, 1, PHOTO_CORNER_ZOOM);
    expect(corner.offX).toBeCloseTo(corner.maxOffX);
    expect(corner.offY).toBeCloseTo(corner.maxOffY);
  });

  it('corner zoom unlocks 2D pan on exact-aspect frames', () => {
    const fit = imageFrameCoverFit(1000, 800, 500, 400, 0.5, 0.5, PHOTO_CORNER_ZOOM);
    expect(fit.canPan).toBe(true);
    expect(fit.maxOffX).toBeGreaterThan(1);
    expect(fit.maxOffY).toBeGreaterThan(1);
  });
});

describe('minPhotoAdjustZoom', () => {
  it('suggests only a little extra zoom for large frames', () => {
    const z = minPhotoAdjustZoom(2000, 1500, 600, 800);
    expect(z).toBeGreaterThan(1);
    expect(z).toBeLessThan(PHOTO_CORNER_ZOOM);
  });

  it('raises zoom for very small frames so pan travel is usable', () => {
    const z = minPhotoAdjustZoom(1000, 1000, 120, 120);
    expect(z).toBeGreaterThan(PHOTO_CORNER_ZOOM);
    const fit = imageFrameCoverFit(1000, 1000, 120, 120, 0.5, 0.5, z);
    expect(fit.maxOffX).toBeGreaterThanOrEqual(40);
    expect(fit.maxOffY).toBeGreaterThanOrEqual(40);
  });
});

describe('zoomPhotoCrop', () => {
  const box = { naturalW: 2000, naturalH: 1000, frameW: 400, frameH: 400 };
  /** Photo pixel shown at a frame point. */
  const under = (focusX: number, focusY: number, zoom: number, p: { x: number; y: number }) => {
    const f = imageFrameCoverFit(2000, 1000, 400, 400, focusX, focusY, zoom);
    return { x: (f.offX + p.x) / f.scale, y: (f.offY + p.y) / f.scale };
  };

  it('keeps the photo point under the fingers in place', () => {
    const anchor = { x: 120, y: 300 };
    const start = under(0.4, 0.5, 1.5, anchor);
    const c = zoomPhotoCrop({ ...box, focusX: 0.4, focusY: 0.5, zoom: 1.5, nextZoom: 2.4, anchor });
    const end = under(c.cropFocusX, c.cropFocusY, c.cropZoom, anchor);
    expect(end.x).toBeCloseTo(start.x);
    expect(end.y).toBeCloseTo(start.y);
  });

  it('follows a pinch whose midpoint moves', () => {
    const anchor = { x: 200, y: 200 };
    const to = { x: 230, y: 180 };
    const start = under(0.5, 0.5, 1.5, anchor);
    const c = zoomPhotoCrop({ ...box, zoom: 1.5, nextZoom: 2, anchor, to });
    const end = under(c.cropFocusX, c.cropFocusY, c.cropZoom, to);
    expect(end.x).toBeCloseTo(start.x);
    expect(end.y).toBeCloseTo(start.y);
  });

  it('stays within the zoom range and never leaves the frame uncovered', () => {
    expect(zoomPhotoCrop({ ...box, nextZoom: 0.2 }).cropZoom).toBe(1);
    expect(zoomPhotoCrop({ ...box, nextZoom: 99 }).cropZoom).toBe(PHOTO_MAX_ZOOM);
    const c = zoomPhotoCrop({ ...box, focusX: 0, focusY: 0, zoom: 3, nextZoom: 1 });
    expect(c.cropFocusX).toBeGreaterThanOrEqual(0);
    expect(c.cropFocusX).toBeLessThanOrEqual(1);
    expect(c.cropFocusY).toBe(0);
  });
});

describe('imageFrameFocusFromOffset', () => {
  it('round-trips focus through drag offsets', () => {
    const fit = imageFrameCoverFit(2000, 1000, 400, 400, 0.2, 0.5);
    const next = imageFrameFocusFromOffset(-fit.offX, -fit.offY, fit.maxOffX, fit.maxOffY);
    expect(next.cropFocusX).toBeCloseTo(0.2);
    expect(next.cropFocusY).toBe(0.5);
    expect(next.x).toBeCloseTo(-fit.offX);
  });

  it('clamps out-of-bounds drags', () => {
    const next = imageFrameFocusFromOffset(50, -9999, 100, 200);
    expect(next.x).toBe(0);
    expect(next.y).toBe(-200);
    expect(next.cropFocusX).toBe(0);
    expect(next.cropFocusY).toBe(1);
  });

  it('exact-fit frames report center focus', () => {
    const next = imageFrameFocusFromOffset(0, 0, 0, 0);
    expect(next.cropFocusX).toBe(0.5);
    expect(next.cropFocusY).toBe(0.5);
  });
});
