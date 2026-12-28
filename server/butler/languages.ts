import { trim } from './limits.ts';
import type { Item } from './world.ts';

/**
 * Regional languages. Aarohi thinks in English and Hinglish. For these people her words
 * are translated on the way out, and theirs on the way in. Their own words are always kept.
 */
type Regional = {
  /** In its own script, for the picker. */
  name: string; english: string; code: string;
  /** A female Bulbul voice: v4, unless a model is given. */
  voice: string; model?: string;
  /** Danger, in case the translation fails or softens it. Only the plainest ways to say it. */
  danger: RegExp;
};
export const REGIONAL = {
  ta: { name: 'தமிழ்', english: 'Tamil', code: 'ta-IN', voice: 'nila_ta_customer',
    danger: /(?:நெஞ்சு|மார்பு|நெஞ்சில்|மார்பில்)\s*வலி|மூச்சு\s*(?:விட\s*முடிய|திணற|வரல|வரவில்லை)|மயங்கி|மயக்கம்|மாரடைப்பு|பக்கவாதம்|கீழே\s*விழுந்|ரத்தம்\s*(?:வருது|கொட்ட|நிக்கல)|தற்கொலை|காப்பாத்து|காப்பாற்று|ஆம்புலன்ஸ்/u },
  bn: { name: 'বাংলা', english: 'Bengali', code: 'bn-IN', voice: 'roopa_bn_conversational',
    danger: /বুকে\s*(?:খুব\s*)?(?:ব্যথা|ব্যাথা|যন্ত্রণা)|শ্বাস\s*(?:কষ্ট|নিতে\s*(?:পারছি|পারছে|কষ্ট))|শ্বাসকষ্ট|অজ্ঞান|হার্ট\s*অ্যাটাক|স্ট্রোক|(?<!মনে\s*)পড়ে\s*(?:গেছি|গেছে|গিয়েছি|গিয়েছে|গেলাম)|রক্ত\s*(?:পড়ছে|বের\s*হচ্ছে|বন্ধ\s*হচ্ছে\s*না)|আত্মহত্যা|বাঁচাও|অ্যাম্বুলেন্স/u },
  mr: { name: 'मराठी', english: 'Marathi', code: 'mr-IN', voice: 'ishita_mr_conversational',
    danger: /छातीत\s*(?:खूप\s*)?(?:दुख|कळ)|श्वास\s*(?:घेता\s*येत\s*नाही|घ्यायला\s*त्रास|लागतोय)|बेशुद्ध|हृदयविकार|हार्ट\s*अ[ॅटै]|अर्धांगवायू|(?:मी|आई|बाबा)\s*(?:खाली\s*)?पडल[ोेीा]|रक्त\s*(?:वाहत|थांबत\s*नाही)|आत्महत्या|वाचवा|रुग्णवाहिका/u },
  te: { name: 'తెలుగు', english: 'Telugu', code: 'te-IN', voice: 'sravani_te_companion',
    danger: /(?:ఛాతీ|ఛాతి|ఛాతీలో|ఛాతిలో|గుండె|గుండెల్లో|గుండెలో)\s*నొప్పి|ఊపిరి\s*(?:ఆడ|అంద|తీసుకోలే)|స్పృహ|గుండెపోటు|పక్షవాతం|కింద\s*పడ|రక్తం\s*(?:కారు|వస్తో|ఆగడం)|ఆత్మహత్య|కాపాడ|అంబులెన్స్/u },
  gu: { name: 'ગુજરાતી', english: 'Gujarati', code: 'gu-IN', voice: 'pooja_gu_conversational',
    danger: /છાતીમાં\s*(?:બહુ\s*|ખૂબ\s*)?(?:દુખ|દુઃખ|દર્દ)|શ્વાસ\s*(?:નથી|લેવામાં|લેવાતો|ચડ|રૂંધા)|બેભાન|બેહોશ|હાર્ટ\s*એટેક|હૃદયરોગનો\s*હુમલો|લકવો|(?:હું|પપ્પા|મમ્મી|નીચે|લપસીને)\s*પડી\s*ગ|લોહી\s*(?:નીકળ|વહે|વહી|બંધ\s*નથી)|આત્મહત્યા|બચાવો|એમ્બ્યુલન્સ/u },
  kn: { name: 'ಕನ್ನಡ', english: 'Kannada', code: 'kn-IN', voice: 'chaitra_kn_conversation',
    danger: /ಎದೆ(?:ಯಲ್ಲಿ|ಯ\s*ಭಾಗದಲ್ಲಿ)?\s*(?:ತುಂಬಾ\s*)?ನೋವ|ಉಸಿರಾ(?:ಡಲು|ಡೋಕೆ|ಡಕ್ಕೆ|ಟದ)\s*(?:ಆಗ|ಕಷ್ಟ|ತೊಂದರೆ|ಸಾಧ್ಯ)|ಉಸಿರು\s*(?:ಕಟ್ಟ|ಬರ್ತಿಲ್ಲ)|ಪ್ರಜ್ಞೆ\s*(?:ತಪ್ಪ|ಇಲ್ಲ)|ಪ್ರಜ್ಞಾಹೀನ|ಹೃದಯಾಘಾತ|ಹಾರ್ಟ್\s*ಅಟ್ಯಾಕ್|ಪಾರ್ಶ್ವವಾಯು|(?:ಕೆಳಗೆ|ಜಾರಿ)\s*ಬಿದ್ದ|ರಕ್ತ\s*(?:ಬರ್ತ|ಬರುತ್ತ|ಹೊರಬರು|ಸುರಿ|ನಿಲ್ಲ)|ಆತ್ಮಹತ್ಯೆ|ಕಾಪಾಡಿ|ಆ[ಂಮ್]+ಬ್?ಯ?ುಲೆನ್ಸ್/u },
  ml: { name: 'മലയാളം', english: 'Malayalam', code: 'ml-IN', voice: 'anagha_ml_companion',
    danger: /നെഞ്ച(?:ു|്|ിൽ)?\s*(?:നല്ല\s*)?വേദന|ശ്വാസം\s*(?:മുട്ട|കിട്ടു|എടുക്കാൻ|വിടാൻ)|ശ്വസിക്കാൻ\s*(?:കഴിയ|പറ്റ|സാധിക്ക|ബുദ്ധിമുട്ട)|ബോധം\s*(?:പോയ|പോയി|കെട്ട|ഇല്ല)|ബോധമില്ല|ഹൃദയാഘാത|ഹാർട്ട്\s*അറ്റാക്ക്|പക്ഷാഘാത|(?:വഴുതി|താഴെ)\s*വീണ|വീണുപോയ|(?:ചോര|രക്തം)\s*(?:വരു|ഒഴുക|നിൽക്കു)|ആത്മഹത്യ|രക്ഷിക്ക|ആംബുലൻസ്/u },
  // Bulbul v4 has no Punjabi voice that is clearly a woman's.
  pa: { name: 'ਪੰਜਾਬੀ', english: 'Punjabi', code: 'pa-IN', voice: 'ishita', model: 'bulbul:v3',
    danger: /ਛਾਤੀ\s*(?:(?:ਵਿੱਚ|ਵਿਚ|['’]?ਚ)\s*)?(?:ਬਹੁਤ\s*)?(?:ਦਰਦ|ਪੀੜ)|ਸਾਹ\s*(?:ਨਹੀਂ|ਲੈਣ|ਚੜ੍ਹ|ਔਖਾ|ਘੁੱਟ)|ਬੇਹੋਸ਼|ਹਾਰਟ\s*ਅਟੈਕ|ਦਿਲ\s*ਦਾ\s*ਦੌਰਾ|ਅਧਰੰਗ|(?:ਮੈਂ|ਪਾਪਾ|ਮੰਮੀ|ਹੇਠਾਂ|ਤਿਲਕ\s*ਕੇ)\s*ਡਿੱਗ|ਖ਼?ੂਨ\s*(?:ਵਗ|ਵਹਿ|ਨਿਕਲ|ਨਹੀਂ\s*ਰੁਕ)|ਖ਼?ੁਦਕੁਸ਼ੀ|ਬਚਾਓ|ਐਂਬੂਲੈਂਸ/u },
  od: { name: 'ଓଡ଼ିଆ', english: 'Odia', code: 'od-IN', voice: 'rashmita_or_companion',
    danger: /ଛାତି(?:ରେ)?\s*(?:ବହୁତ\s*)?(?:ଯନ୍ତ୍ରଣା|ବିନ୍ଧ|କଷ୍ଟ|ବ୍ୟଥା|ଦରଦ)|ନି[ଶଃଶ୍]+[ୱଵବ]ାସ\s*(?:ପ୍ରଶ୍ୱାସ\s*)?(?:ନେଇ|ନେବା|ବନ୍ଦ)|ଅଚେତ|ବେହୋସ|ହାର୍ଟ\s*ଆଟାକ|ହୃଦ୍?ଘାତ|ପକ୍ଷାଘାତ|(?:ତଳେ|ତଳକୁ|ମୁଁ|ଖସି)\s*ପଡ଼ି|ରକ୍ତ\s*(?:ବୋହ|ବାହାର|ବହୁ|ବନ୍ଦ)|ଆତ୍ମହତ୍ୟା|ବଞ୍ଚାଅ|ଆମ୍ବୁଲା?ନ୍ସ/u },
} satisfies Record<string, Regional>;
export type RegionalLang = keyof typeof REGIONAL;
export type Lang = 'en' | 'hi' | RegionalLang;
export const isRegional = (lang: unknown): lang is RegionalLang => typeof lang === 'string' && Object.hasOwn(REGIONAL, lang);
/** Some letters can be typed in two ways, above all in Bengali, Punjabi and Malayalam. This picks one. */
const CHILLU: Record<string, string> = { 'ണ': 'ൺ', 'ന': 'ൻ', 'ര': 'ർ', 'ല': 'ൽ', 'ള': 'ൾ' };
const oneForm = (s: string) => s.normalize('NFC').replace(/([ണനരലള])\u0D4D\u200D/g, (_, c: string) => CHILLU[c]).replace(/[\u200B-\u200D]/g, '');
const DANGER = Object.values(REGIONAL).map((l) => new RegExp(oneForm(l.danger.source), 'u'));
export const saysDanger = (text: string) => DANGER.some((re) => re.test(oneForm(text)));

/** Throws if it can't. */
export type Translate = (text: string, from: string, to: string) => Promise<string>;

/** Labels people know in English, whatever they speak. */
const SAME = new Set(['Voice note', 'Message', 'Vault', '']);
const AT_ONCE = 5;

/**
 * Into English, one sentence at a time. Given a whole message, the translator sometimes blends sentences:
 * "The report will come tomorrow. That's all." came back as news about report cards.
 */
export const bySentence = (translate: Translate): Translate => async (text, from, to) => {
  const parts = to === 'en-IN' ? text.split(/(?<=[^\s.]{3}[.!?।])\s+/).filter(Boolean) : [];
  if (parts.length < 2 || parts.length > 6) return translate(text, from, to);
  return (await Promise.all(parts.map((part) => translate(part, from, to)))).map((part) => part.trim()).join(' ');
};

/** Translates what Aarohi says, once per sentence and language. */
export function createWording(opts: { /** Null when switched off. */ translate: () => Translate | null; /** A sentence is ready. */ ready: () => void; /** Null: it couldn't be translated, so the original is shown. */ known?: Map<string, string | null> }) {
  const known = opts.known ?? new Map<string, string | null>();
  const pending = new Map<string, Promise<string | null>>();
  let active = 0;
  const queue: (() => void)[] = [];
  const turn = () => new Promise<void>((go) => { if (active < AT_ONCE) { active++; go(); } else queue.push(go); });
  const leave = () => { const next = queue.shift(); if (next) next(); else active--; };

  function get(text: string, lang: RegionalLang, from = 'en-IN'): Promise<string | null> {
    const key = `${lang}|${text}`;
    if (SAME.has(text)) return Promise.resolve(text);
    if (known.has(key)) return Promise.resolve(known.get(key)!);
    const translate = opts.translate();
    if (!translate) return Promise.resolve(null);
    if (!pending.has(key)) {
      pending.set(key, (async () => {
        await turn();
        let done: string | null = null;
        try { done = (await translate(text, from, REGIONAL[lang].code)).trim() || null; } catch { /* The original is shown. */ }
        leave();
        trim(known, 5000);
        known.set(key, done);
        pending.delete(key);
        opts.ready();
        return done;
      })());
    }
    return pending.get(key)!;
  }
  /** What to show now. Undefined while it is on its way. */
  function now(text: string, lang: RegionalLang, start: boolean, from?: string): string | undefined {
    const key = `${lang}|${text}`;
    if (SAME.has(text)) return text;
    if (known.has(key)) return known.get(key) ?? text;
    if (start && opts.translate()) { void get(text, lang, from); return undefined; }
    return text;
  }
  return {
    get, now,
    /** Lets sentences that failed be tried again. */
    retry() { for (const [key, value] of known) if (value === null) known.delete(key); },
  };
}
export type Wording = ReturnType<typeof createWording>;

const sourceOf = (item: { from: string; hinglish?: true }) => (item.from === 'butler' && item.hinglish ? 'hi-IN' : 'en-IN');

type FeedItem = Omit<Item, 'ref' | 'task'> & { task?: { steps: { label: string }[] }; kindOfCard?: string };
type View = { me: { lang: Lang }; thinking: boolean; status: string; ideas: string[]; feed: FeedItem[]; memories: { text: string }[]; upcoming: { text: string }[] };

/** One phone in its owner's language. Names to choose from and exact details stay as they were written. */
/** Lines the page has its own wording for, in words.json. A translator took "All caught up" to mean everyone had caught up. */
const BY_HAND = /^(?:All caught up|Waiting for .+|Working on your plan…|Thinking…)$/;

export function inTheirLanguage<V extends View>(view: V, wording: Wording) {
  const lang = view.me.lang;
  if (!isRegional(lang)) return view;
  let waiting = false;
  const feed = view.feed.flatMap((item, i): FeedItem[] => {
    const open = !!item.choices && !item.picked;
    // Old messages are translated only if that was already paid for.
    const start = open || i >= view.feed.length - 5;
    let missing = false;
    const from = sourceOf(item);
    const say = (text: string) => {
      const said = wording.now(text, lang, start, from);
      if (said === undefined) missing = true;
      return said ?? text;
    };
    let shown: FeedItem;
    if (item.from === 'me' || item.said === lang) shown = item;
    else if (item.from !== 'butler') {
      const text = say(item.text);
      shown = { ...item, text, original: text === item.text ? item.original : item.original ?? item.text };
    } else {
      const text = say(item.text);
      shown = {
        ...item, text, speech: text === item.text ? item.speech : undefined, locale: text === item.text ? undefined : REGIONAL[lang].code,
        lines: item.exact ? item.lines : item.lines?.map(say),
        choices: item.choices?.map((c) => (c.id.startsWith('pick:') ? c : { ...c, label: say(c.label) })),
        sample: open && item.sample ? say(item.sample) : item.sample,
        // The message itself goes out as it was written, so that is shown too.
        original: item.draft,
        ...(item.link && item.kindOfCard === 'todo' ? { link: { ...item.link, label: say(item.link.label) } } : {}),
        ...(item.task ? { task: { ...item.task, steps: item.task.steps.map((s) => ({ ...s, label: say(s.label) })) } } : {}),
      };
    }
    if (!missing) return [shown];
    waiting = true;
    // An emergency is shown at once, in whatever words there are.
    return item.urgent ? [shown] : [];
  });
  const note = <T extends { text: string }>(n: T) => ({ ...n, text: wording.now(n.text, lang, true) ?? n.text });
  const ui = (text: string) => wording.now(text, lang, true) ?? text;
  return {
    ...view, feed, thinking: view.thinking || waiting, status: BY_HAND.test(view.status) ? view.status : ui(view.status), ideas: view.ideas.map(ui), memories: view.memories.map(note), upcoming: view.upcoming.map(note),
    locale: REGIONAL[lang].code,
  };
}

/** What the voice reads for a card, and in which language. Null: use the usual Hindi or English wording. */
export async function spokenIn(item: Item, lang: Lang, wording: Wording): Promise<{ text: string; code: string; voice: string; model?: string } | null> {
  if (!isRegional(lang)) return null;
  const text = await wording.get(item.text, lang, sourceOf(item));
  if (!text) return null;
  return { text: [text, ...(item.options ?? []).map((o, i, all) => (all.length > 1 ? `${i + 1}: ${o.name}.` : `${o.name}.`))].join(' '), code: REGIONAL[lang].code, voice: REGIONAL[lang].voice, model: (REGIONAL[lang] as Regional).model };
}
