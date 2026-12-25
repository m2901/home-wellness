import { words } from './words.ts';

/** Kinds of place a family searches for, chooses from a list, and then has to contact. */
export const PLACES = {
  hospital: {
    re: words('hospitals?|clinics?|nursing homes?|अस्पताल|हॉस्पिटल'), topic: 'health', one: 'hospital', many: 'hospitals', hiSpeech: 'हॉस्पिटल',
    nearby: ['Look for hospitals nearby', 'Aas-paas ke hospital dekhein'], map: 'hospitals+near+me',
    next: (name: string) => ({ en: `Contact ${name}`, hi: `${name} se baat karna` }),
  },
  restaurant: {
    re: words('restaurants?|resto|cafe|café|dhaba|रेस्टोरेंट|रेस्तरां|रेस्टोरेन्ट|कैफ़े|ढाबा'), topic: 'food', one: 'restaurant', many: 'restaurants', hiSpeech: 'रेस्टोरेंट',
    nearby: ['Look for restaurants nearby', 'Aas-paas ke restaurant dekhein'], map: 'restaurants+near+me',
    next: (name: string) => ({ en: `Book a table at ${name}`, hi: `${name} mein table book karna` }),
  },
} as const;
export type Place = keyof typeof PLACES;
export const placeIn = (text: string): Place | null => (Object.keys(PLACES) as Place[]).find((k) => PLACES[k].re.test(text)) ?? null;
/** The place itself, once one is chosen: "Contact Apollo Hospital". Null while still searching. */
export const chosenPlace = (task: string) => /^(?:Contact|Book a table at) (.+)/.exec(task)?.[1] ?? null;
