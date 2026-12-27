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
/** What people ask for in a restaurant, and how a page or a person may put it. */
const WISHES: Record<string, RegExp> = {
  'North Indian': words('north indian'), 'South Indian': words('south indian|dosa|idli'), Punjabi: words('punjabi'), Mughlai: words('mughlai'), Biryani: words('biryani|biriyani'),
  Chinese: words('chinese'), Italian: words('italian|pasta'), Pizza: words('pizza'), Japanese: words('japanese|sushi'), Thai: words('thai'), Mexican: words('mexican'), Continental: words('continental'), Seafood: words('seafood'),
  'pure veg': words('(?:pure|only|shudh) veg(?:etarian)?|vegetarian'), 'outdoor seating': words('outdoor seating|open air|outdoors?'), rooftop: words('roof ?top'), 'live music': words('live music'),
  quiet: words('quiet|peaceful|calm|shaant|shant|शांत'),
};
const NOT = words('not|no|never|without|avoid|except|dislikes?|hates?|allerg\\p{L}*|nahi|nahin|mat|(?:don|doesn|isn|can|won)[’\']?t|नहीं|मत');
/** "I don't mind Chinese" is not a no. */
const FINE_WITH = words('mind|problem|issue|dikkat|just|only|sirf');
const CUISINES = new Set(Object.keys(WISHES).slice(0, Object.keys(WISHES).indexOf('pure veg')));
/** Whether any clause names this with a "no" in it, or without one. */
const said = (text: string, wish: string, no: boolean) => text.split(/[.,;!?।\n]+|\b(?:but|par|lekin|magar)\b/i)
  .some((c) => WISHES[wish].test(c) && (no ? NOT.test(c) && !FINE_WITH.test(c) : !NOT.test(c)));
/** What someone asked for. "Chinese nahi" never counts as a wish for it. */
export const wishesIn = (text: string): string[] => Object.keys(WISHES).filter((k) => said(text, k, false) && !said(text, k, true));
/** Food someone said they don't want. */
export const avoidIn = (text: string): string[] => [...CUISINES].filter((k) => said(text, k, true));
export const offers = (listing: string, wish: string) => WISHES[wish].test(listing);
export type Place = keyof typeof PLACES;
export const placeIn = (text: string): Place | null => (Object.keys(PLACES) as Place[]).find((k) => PLACES[k].re.test(text)) ?? null;
/** The place itself, once one is chosen: "Contact Apollo Hospital". Null while still searching. */
export const chosenPlace = (task: string) => /^(?:Contact|Book a table at) (.+)/.exec(task)?.[1] ?? null;
