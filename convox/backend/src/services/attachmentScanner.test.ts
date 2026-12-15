import { describe, it, expect } from 'vitest';
import { scanAttachment, sniffKind, extensionOf } from './attachmentScanner';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const MZ = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

describe('attachmentScanner', () => {
  it('sniffs common formats', () => {
    expect(sniffKind(PNG)).toBe('png');
    expect(sniffKind(MZ)).toBe('exe');
    expect(sniffKind(Buffer.from('#!/bin/sh\necho hi'))).toBe('script');
    expect(sniffKind(Buffer.from('<?php echo 1;'))).toBe('script');
    expect(sniffKind(Buffer.from('%PDF-1.7 blah'))).toBe('pdf');
  });

  it('extensionOf extracts lowercase suffix', () => {
    expect(extensionOf('Photo.PNG')).toBe('png');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('noext')).toBe('');
  });

  it('allows a genuine PNG', async () => {
    const v = await scanAttachment({ name: 'shot.png', contentType: 'image/png', buffer: PNG });
    expect(v.status).toBe('clean');
  });

  it('blocks executables by extension and by magic bytes', async () => {
    expect((await scanAttachment({ name: 'setup.exe', contentType: 'application/octet-stream', buffer: MZ })).status).toBe('blocked');
    const renamed = await scanAttachment({ name: 'photo.png', contentType: 'image/png', buffer: MZ });
    expect(renamed.status).toBe('blocked');
    expect(renamed.reasons.join(' ')).toMatch(/executable/);
  });

  it('blocks scripts disguised as documents', async () => {
    const v = await scanAttachment({ name: 'invoice.pdf', contentType: 'application/pdf', buffer: Buffer.from('#!/bin/sh\nrm -rf /') });
    expect(v.status).toBe('blocked');
  });

  it('blocks PHP by extension', async () => {
    const v = await scanAttachment({ name: 'shell.php', contentType: 'application/x-php', buffer: Buffer.from('<?php system($_GET[1]);') });
    expect(v.status).toBe('blocked');
  });
});
