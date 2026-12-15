/**
 * Attachment malware scanner.
 *
 * Layers (always on):
 *  1. Extension blocklist (executables/scripts/installers).
 *  2. Magic-byte inspection: executable formats (MZ/ELF/shebang/PHP) are
 *     blocked whatever the name claims; declared image/* content must
 *     actually sniff as an image.
 *  3. Optional ClamAV (clamd INSTREAM over TCP, CLAMAV_HOST/CLAMAV_PORT):
 *     when configured, FOUND verdicts block. When configured but unreachable
 *     we proceed with a note (availability over scanner outage) — set
 *     CLAMAV_REQUIRED=1 to fail closed instead.
 *
 * Returns a verdict; callers must not store blocked attachments.
 */
import net from 'net';
import { logger } from '../config/logger';

export interface ScanVerdict {
  status: 'clean' | 'blocked';
  reasons: string[];
  clamav?: 'clean' | 'found' | 'unavailable';
}

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'scr', 'com', 'bat', 'cmd', 'msi', 'dll', 'so', 'dylib',
  'jar', 'war', 'apk', 'dex', 'elf', 'bin', 'run', 'appimage',
  'ps1', 'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'hta', 'cpl', 'inf', 'reg',
  'php', 'phtml', 'php3', 'php4', 'php5', 'phps', 'jsp', 'asp', 'aspx', 'cgi', 'pl', 'py', 'rb', 'sh', 'bash',
]);

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]{1,10})$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

type Sniff = 'png' | 'jpeg' | 'gif' | 'webp' | 'pdf' | 'zip' | 'mp4' | 'mp3' | 'wav' | 'exe' | 'elf' | 'script' | 'unknown';

export function sniffKind(buf: Buffer): Sniff {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') return 'pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return 'zip';
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') return 'mp4';
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'RIFF') return 'wav';
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) return 'exe';
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'elf';
  const head = buf.subarray(0, 256).toString('utf8');
  if (head.startsWith('#!') || /<\?php/.test(head) || /<script[\s>]/i.test(head)) return 'script';
  return 'unknown';
}

const IMAGE_KINDS = new Set<Sniff>(['png', 'jpeg', 'gif', 'webp']);

function clamavScan(buf: Buffer, host: string, port: number): Promise<'clean' | 'found'> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('clamav timeout')); }, 10_000);
    let reply = '';
    socket.on('error', (err) => { clearTimeout(timer); reject(err); });
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const CHUNK = 64 * 1024;
      for (let off = 0; off < buf.length; off += CHUNK) {
        const slice = buf.subarray(off, Math.min(off + CHUNK, buf.length));
        const len = Buffer.alloc(4);
        len.writeUInt32BE(slice.length);
        socket.write(len);
        socket.write(slice);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (d) => { reply += d.toString('utf8'); });
    socket.on('end', () => {
      clearTimeout(timer);
      if (/FOUND/.test(reply)) resolve('found');
      else if (/OK/.test(reply)) resolve('clean');
      else reject(new Error(`clamav unexpected reply: ${reply.slice(0, 80)}`));
    });
  });
}

export async function scanAttachment(input: {
  name: string;
  contentType: string;
  buffer: Buffer;
}): Promise<ScanVerdict> {
  const reasons: string[] = [];
  const ext = extensionOf(input.name);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    reasons.push(`Blocked file type ".${ext}" (executables and scripts cannot be attached)`);
  }
  const sniff = sniffKind(input.buffer);
  if (sniff === 'exe' || sniff === 'elf') {
    reasons.push('File content looks like an executable program');
  } else if (sniff === 'script') {
    reasons.push('File content looks like a script');
  }
  if (input.contentType.startsWith('image/') && sniff !== 'unknown' && !IMAGE_KINDS.has(sniff)) {
    reasons.push(`Declared as ${input.contentType} but content sniffs as ${sniff}`);
  }
  if (reasons.length > 0) return { status: 'blocked', reasons };

  const clamHost = process.env.CLAMAV_HOST;
  if (clamHost) {
    const clamPort = Number(process.env.CLAMAV_PORT || 3310);
    try {
      const verdict = await clamavScan(input.buffer, clamHost, clamPort);
      if (verdict === 'found') {
        return { status: 'blocked', reasons: ['Antivirus scan flagged this file as malicious'], clamav: 'found' };
      }
      return { status: 'clean', reasons: [], clamav: 'clean' };
    } catch (err) {
      logger.warn({ err }, 'ClamAV scan unavailable');
      if (process.env.CLAMAV_REQUIRED === '1') {
        return { status: 'blocked', reasons: ['Antivirus scanner unavailable — upload refused (fail-closed mode)'], clamav: 'unavailable' };
      }
      return { status: 'clean', reasons: [], clamav: 'unavailable' };
    }
  }
  return { status: 'clean', reasons: [] };
}
