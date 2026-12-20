// Langues proposées à la création et à l'édition : une liste fermée évite que
// « fr », « Fr » et « français » coexistent. La base stocke toujours le code
// ISO 639-1 ; une carte portant un code hors liste le garde (voir
// languageOptions).
export const LANGUAGE_CODES = ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'la', 'el', 'ru', 'ar', 'he', 'zh', 'ja', 'ko'];

let displayNames: Intl.DisplayNames | null = null;
try {
  displayNames = new Intl.DisplayNames(['fr'], { type: 'language' });
} catch {
  displayNames = null;
}

export function languageName(code: string): string {
  const name = displayNames?.of(code);
  if (!name || name === code) return code;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function languageOptions(current: string): string[] {
  return LANGUAGE_CODES.includes(current) ? LANGUAGE_CODES : [current, ...LANGUAGE_CODES];
}
