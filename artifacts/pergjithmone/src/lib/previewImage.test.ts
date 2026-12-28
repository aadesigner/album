import { describe, expect, it } from 'vitest';
import { previewImageSrc, PREVIEW_CACHE_VERSION } from './previewImage';

describe('previewImageSrc', () => {
  it('asks the API for a small copy of an upload', () => {
    expect(previewImageSrc('/api/uploads/files/cover.png', 640)).toBe(
      `/api/uploads/files/cover.png?w=640&p=${PREVIEW_CACHE_VERSION}`,
    );
  });

  it('leaves catalog photos unchanged', () => {
    expect(previewImageSrc('/designs/paris-cover-thumb.jpg', 640)).toBe(
      '/designs/paris-cover-thumb.jpg',
    );
  });
});
