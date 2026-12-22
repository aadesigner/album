import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadCachedImage, loadCachedImageWithRetry, peekCachedImage, resetImageCacheForTests } from './imageCache';

function fakeImage() {
  const store: { src: string; onload: (() => void) | null; onerror: (() => void) | null } = {
    src: '',
    onload: null,
    onerror: null,
  };
  class FakeImage {
    crossOrigin = '';
    decoding = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    get src() { return store.src; }
    set src(v: string) {
      store.src = v;
      store.onload = () => this.onload?.();
      queueMicrotask(() => this.onload?.());
    }
  }
  return { FakeImage, store };
}

describe('imageCache', () => {
  beforeEach(() => {
    resetImageCacheForTests();
  });

  it('reuses one decoded image for the same url', async () => {
    const { FakeImage } = fakeImage();
    vi.stubGlobal('Image', FakeImage);
    const a = loadCachedImage('https://cdn.example/p.jpg');
    const b = loadCachedImage('https://cdn.example/p.jpg');
    expect(a).toBe(b);
    const img = await a;
    expect(peekCachedImage('https://cdn.example/p.jpg')).toBe(img);
    const again = await loadCachedImage('https://cdn.example/p.jpg');
    expect(again).toBe(img);
    vi.unstubAllGlobals();
  });

  it('does not force CORS on same-origin upload URLs', async () => {
    let created: { crossOrigin: string } | null = null;
    class FakeImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        created = this;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    await loadCachedImage('/api/uploads/files/a.jpg');
    expect(created?.crossOrigin).toBe('');
    vi.unstubAllGlobals();
  });

  it('does not force CORS on local cover art', async () => {
    let created: { crossOrigin: string } | null = null;
    class FakeImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        created = this;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    await loadCachedImage('/designs/rome-cover-thumb.jpg');
    expect(created?.crossOrigin).toBe('');
    vi.unstubAllGlobals();
  });

  it('turns localhost upload URLs into same-origin paths', async () => {
    const seen: string[] = [];
    class FakeImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(v: string) {
        seen.push(v);
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    await loadCachedImage('http://localhost:8787/api/uploads/files/a.jpg');
    expect(seen).toEqual(['/api/uploads/files/a.jpg']);
    vi.unstubAllGlobals();
  });

  it.each([
    { failures: 2, loads: true },
    { failures: 99, loads: false },
  ])('retries a failing image ($failures failures)', async ({ failures, loads }) => {
    vi.useFakeTimers();
    let requests = 0;
    class FakeImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        requests += 1;
        const ok = requests > failures;
        queueMicrotask(() => (ok ? this.onload?.() : this.onerror?.()));
      }
    }
    vi.stubGlobal('Image', FakeImage);
    try {
      const result = loadCachedImageWithRetry('/api/uploads/files/icon.png').then(() => true, () => false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await result).toBe(loads);
      expect(requests).toBe(loads ? 3 : 4);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('falls back to /api/designs when the static cover 404s', async () => {
    const seen: string[] = [];
    class FakeImage {
      crossOrigin = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(v: string) {
        seen.push(v);
        queueMicrotask(() => {
          if (v.startsWith('/api/designs/')) this.onload?.();
          else this.onerror?.();
        });
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const img = await loadCachedImage('/designs/rome-cover-thumb.jpg');
    expect(seen).toEqual(['/designs/rome-cover-thumb.jpg', '/api/designs/rome-cover-thumb.jpg']);
    expect(img).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
