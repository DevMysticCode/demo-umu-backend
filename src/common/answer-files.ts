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

/**
 * Same walk as extractAnswerFileEntries, but rewrites every `url` it finds
 * (via `resolve`) instead of collecting them, returning a new structure of
 * the same shape. For turning a MULTIPART answer's raw, privately-bucketed
 * upload URLs (passport-docs/...) into signed /files/... URLs before the
 * answer is sent to a client - the single-file QuestionAnswer.fileUrl
 * column already went through this signing step (resolveFileUrl in
 * task.service.ts / passport.service.ts), but a MULTIPART answer's files
 * live inside answerJson - e.g. an "Attached" upload part's
 * { upload: [{ url, name }], <partKey>: 'attached' } - and a shallow check
 * of just answerJson.fileUrl/answerJson.url never reaches that nested
 * array, so every such file 404'd when viewed (the private bucket refuses
 * the bare, unsigned path) even though the exact same file resolves fine
 * from the Vault's Home Records list, which already walks this deep via
 * extractAnswerFileEntries (client report, 2026-12-11: "unable to view
 * files in the Home Record or property records").
 */
export function rewriteAnswerFileUrls(
  value: any,
  resolve: (url: string) => string | null | undefined,
): any {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => rewriteAnswerFileUrls(item, resolve));
  }
  if (typeof value.url === 'string') {
    return { ...value, url: resolve(value.url) ?? value.url };
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = rewriteAnswerFileUrls(v, resolve);
  }
  return out;
}
