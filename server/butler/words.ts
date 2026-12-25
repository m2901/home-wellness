/** Matches whole words in Latin or Devanagari ("\b" doesn't understand Devanagari). */
export const words = (pattern: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${pattern})(?![\\p{L}\\p{M}])`, 'iu');
