import { loadItem, saveItem } from './storage';

export type Language = 'hi' | 'hi-Latn';
const KEY = 'chat-language';

export const loadLanguage = async (): Promise<Language> => ((await loadItem(KEY)) === 'hi-Latn' ? 'hi-Latn' : 'hi');
export const saveLanguage = (language: Language) => saveItem(KEY, language);
