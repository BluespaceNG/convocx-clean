import { describe, it, expect } from 'vitest';
import { inferContentType, attachmentKind, extensionOfName } from './fileTypes';

describe('attachment type inference', () => {
  it('keeps a real browser MIME type and lowercases it', () => {
    expect(inferContentType('photo.png', 'image/png')).toBe('image/png');
    expect(inferContentType('clip.mov', 'Video/QuickTime')).toBe('video/quicktime');
  });

  it('infers HEIC/MOV/AVI when the browser omits the type', () => {
    expect(inferContentType('IMG_0042.HEIC', '')).toBe('image/heic');
    expect(inferContentType('clip.mov', undefined)).toBe('video/quicktime');
    expect(inferContentType('old.avi', 'application/octet-stream')).toBe('video/x-msvideo');
    expect(inferContentType('voice.m4a', '')).toBe('audio/mp4');
  });

  it('falls back to octet-stream for unknown extensions', () => {
    expect(inferContentType('file.unknownext', '')).toBe('application/octet-stream');
    expect(extensionOfName('archive.tar.gz')).toBe('gz');
    expect(extensionOfName('.env')).toBe('');
  });

  it('classifies media kinds for optimistic bubbles and previews', () => {
    expect(attachmentKind('image/heic')).toBe('image');
    expect(attachmentKind('video/quicktime')).toBe('video');
    expect(attachmentKind('audio/mp4')).toBe('audio');
    expect(attachmentKind('application/pdf')).toBe('file');
  });
});
