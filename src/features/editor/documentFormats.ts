import type { MessageKey } from '../../lib/i18n';

/** The documents a tab draws itself, by the id `file_read` gives them (`file_read/format.rs`). */
export const documentFormats = {
  pdf: 'editor.documentFormats.pdfDocument',
  docx: 'editor.documentFormats.wordDocument',
  xlsx: 'editor.documentFormats.excelWorkbook',
  pptx: 'editor.documentFormats.powerPointPresentation',
  hwp: 'editor.documentFormats.hwpDocument',
  hwpx: 'editor.documentFormats.hwpDocument',
} as const satisfies Record<string, MessageKey>;

export type DocumentFormat = keyof typeof documentFormats;

export const isDocumentFormat = (value: string): value is DocumentFormat =>
  Object.hasOwn(documentFormats, value);

/** The bytes `file_read` sent as base64. */
export function bytesOf(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
