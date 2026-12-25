/** Lowercase words separated by single spaces, for comparing Hindi, Hinglish and English text. */
export const normalise = (s: string) =>
  s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
