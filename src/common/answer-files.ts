/**
 * Shared helper for pulling uploaded-file entries out of a QuestionAnswer's
 * answerJson. A MULTIPART answer (the "photos"/upload part used across
 * fixtures & fittings, EPC, etc. - by far the most common way a file gets
 * attached to a question) is saved into answerJson, not the legacy single
 * QuestionAnswer.fileUrl column - see QuestionService.answerQuestion(): a
 * string value becomes fileUrl, an object value (every MULTIPART answer)
 * becomes answerJson instead.
 *
 * Walks the saved JSON for anything shaped like an uploaded-file entry
 * ({ url, name?, mimeType?, size? } - the exact shape returned by
 * uploadPartFile/uploadQuestionCopy), regardless of which part key it sits
 * under or how deeply nested (an upload part's answer is normally a plain
 * array of these, but a "both" text-or-upload part wraps them in
 * { text, files }), rather than hard-coding one shape.
 *
 * Used by both DocumentsService (building the Home records list) and
 * FilesService (the signed-URL ownership check a MULTIPART file's link
 * must pass) - keeping this in one place means those two can't drift out
 * of sync on what counts as "a file" again.
 */
export interface AnswerFileEntry {
  url: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

export function extractAnswerFileEntries(value: any): AnswerFileEntry[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => extractAnswerFileEntries(item));
  }
  if (typeof value.url === 'string') {
    return [{ url: value.url, name: value.name, mimeType: value.mimeType, size: value.size }];
  }
  return Object.values(value).flatMap((v) => extractAnswerFileEntries(v));
}
