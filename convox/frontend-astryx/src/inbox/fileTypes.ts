/**
 * Attachment type inference shared by the inbox composer and the web widget.
 *
 * Browsers (especially drag/drop or mobile pickers) may hand over HEIC images
 * or MOV/AVI videos with an empty `file.type`. Falling back to the filename
 * extension keeps previews, optimistic bubbles and provider media uploads
 * classified correctly instead of sending application/octet-stream.
 *
 * Pattern adapted from Mixpost's media uploader (`UploadMedia.vue` `withType`),
 * independently implemented for ConvoCX's attachment payloads.
 */
const EXTENSION_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  pdf: 'application/pdf',
  csv: 'text/csv',
  txt: 'text/plain',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function extensionOfName(name: string): string {
  const clean = (name ?? '').trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

/** Use the declared MIME type when the browser gave a real one; otherwise
 *  infer it from the filename extension (e.g. .heic -> image/heic). */
export function inferContentType(filename: string, declaredType?: string | null): string {
  const declared = (declaredType ?? '').trim().toLowerCase();
  if (declared && declared !== 'application/octet-stream') return declared;
  const inferred = EXTENSION_MIME[extensionOfName(filename)];
  return inferred ?? (declared || 'application/octet-stream');
}

export function attachmentKind(contentType: string): 'image' | 'audio' | 'video' | 'file' {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('audio/')) return 'audio';
  if (ct.startsWith('video/')) return 'video';
  return 'file';
}
