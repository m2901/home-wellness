import { words } from './words.ts';

export type Question = { id: string; text: string; speech?: string };
type FollowUp = Question & { /** Already answered if the chat matches this. */ known?: RegExp };

/** Subjects a butler can offer to ask about. Questions avoid gendered verbs, so they suit anyone. */
export const TOPICS = {
  day: { en: 'their day', label: 'Their day', ask: { id: 'day', text: 'Aaj ka din kaisa raha?', speech: 'आज का दिन कैसा रहा?' } },
  health: { en: 'their health', label: 'Health', ask: { id: 'health', text: 'Tabiyat kaisi hai?', speech: 'तबीयत कैसी है?' } },
  food: { en: 'food', label: 'Food', ask: { id: 'food', text: 'Aaj khana theek se hua?', speech: 'आज खाना ठीक से हुआ?' } },
  social: { en: 'friends and social life', label: 'Social', ask: { id: 'social', text: 'Kisi dost ya rishtedaar se baat hui?', speech: 'किसी दोस्त या रिश्तेदार से बात हुई?' } },
  sleep: { en: 'sleep', label: 'Sleep', ask: { id: 'sleep', text: 'Raat ko neend kaisi aayi?', speech: 'रात को नींद कैसी आई?' } },
} satisfies Record<string, { en: string; label: string; ask: Question }>;
export type TopicId = keyof typeof TOPICS;
export const isTopic = (s: string): s is TopicId => Object.hasOwn(TOPICS, s);

export const TOPIC_WORDS: Record<Exclude<TopicId, 'day'>, RegExp> = {
  health: words('health|tabiyat|tabiyet|tbiyat|tabyat|unwell|well|sick|bimar|kamzori|weak|weakness|doctor|doc|dr|hospital|blood|report|bukhar|fever|dard|pain|dawai|medicine|bp|sugar|तबीयत|तबियत|डॉक्टर|अस्पताल|रिपोर्ट|बुखार|दर्द|दवाई|दवा'),
  food: words('food|khana|khaana|lunch|dinner|breakfast|nashta|खाना|नाश्ता'),
  social: words('social|dost|friends?|padosi|party|दोस्त|पड़ोसी'),
  sleep: words('sleep|neend|नींद'),
};

/** Feeling ill, including "theek nahi", which must never be read as "theek". */
export const UNWELL = words('not (?:feeling )?(?:well|good|ok|okay)|unwell|sick|bimar|beemar|(?:theek|thik|achhi|acchi) (?:nahi|nahin|nai|nhi)|kharab|kamzori|bukhar|fever|dard|pain|khansi|बीमार|(?:ठीक|अच्छी) (?:नहीं|नही)|ख़राब|खराब|कमज़ोरी|बुखार|दर्द|खांसी|खाँसी');

export const OPERATION = words('operation|surgery|admit|ऑपरेशन|ऑपरेसन|सर्जरी|भर्ती');
/** Something still has to be done: "hospital dekhna padega", "dawai lani hai". */
export const TO_DO = words('(?:\\p{L}+n[aei]) (?:hai|hain|he|hoga|hogi|padega|padegi|padenge|parega)|chahiye|need to|have to|has to|must|(?:we|you) should'
  + '|[\\p{L}\\p{M}]+(?:ना|नी|ने) (?:है|हैं|होगा|होगी|पड़ेगा|पड़ेगी|पड़ेंगे|पड़ेगा|पड़ेगी|पड़ेंगे)|चाहिए');

/** Something people are invited to. */
export const PARTY = words('party|get ?together|celebration|celebrations|पार्टी');
/** "Do come." An invitation, not something to do. */
export const COME = words('(?:zaroor|zarur|jaroor) (?:aa|aana|aao|aaiye|aaiyega|aa ?jaana)|(?:must|should|have to|need to|please|do|you) (?:come|join|be there)|(?:be sure|make sure|remember) to come|(?:are|re) invited|ज़रूर आ[\\p{L}\\p{M}]*|जरूर आ[\\p{L}\\p{M}]*');

const DOCTOR = '(?:doctor|doc|dr|hospital|clinic|डॉक्टर|अस्पताल|हॉस्पिटल)';
const FINE = 'normal|theek|thik|ठीक|नॉर्मल|fine';

/**
 * What to ask next, by what the answers so far are about. Nothing here changes
 * the subject: when a situation has no question left, the topic has ended.
 */
const SITUATIONS: { when: RegExp; ask: FollowUp[] }[] = [
  { when: OPERATION, ask: [
    { id: 'operation.what', text: 'Operation kis cheez ka hai?', speech: 'ऑपरेशन किस चीज़ का है?' },
    { id: 'operation.when', text: 'Doctor ne kab tak karwane ko kaha hai?', speech: 'डॉक्टर ने कब तक करवाने को कहा है?', known: words('tak|hafte|din mein|mahine|तक|हफ्ते|दिन में|महीने') },
  ] },
  { when: words('report (?:aa|mil|a) (?:gayi|gyi|gai)|रिपोर्ट (?:आ|मिल) (?:गई|गयी)'), ask: [
    { id: 'report.result', text: 'Report mein kya aaya?', speech: 'रिपोर्ट में क्या आया?', known: words(`${FINE}|kam|zyada|high|low|कम|ज़्यादा`) },
    { id: 'report.next', text: 'Doctor ne ab kya karne ko kaha hai?', speech: 'डॉक्टर ने अब क्या करने को कहा है?', known: words(`${FINE}|doctor ne|डॉक्टर ने`) },
  ] },
  { when: words(DOCTOR), ask: [
    { id: 'doctor.why', text: 'Doctor ke paas jaane ki wajah kya thi?', speech: 'डॉक्टर के पास जाने की वजह क्या थी?', known: words('wajah|bukhar|fever|dard|pain|kamzori|routine|check ?up|वजह|बुखार|दर्द|कमज़ोरी|चेकअप') },
    { id: 'doctor.said', text: 'Doctor ne kya kaha?', speech: 'डॉक्टर ने क्या कहा?', known: words('doctor ne|doc ne|डॉक्टर ने|doctor said|(?:ka|ko|का|को) (?:bola|kaha|बोला|कहा)') },
    { id: 'doctor.medicine', text: 'Koi dawai di hai?', speech: 'कोई दवाई दी है?', known: words('dawai|dawa|medicine|tablet|दवाई|दवा') },
  ] },
  { when: UNWELL, ask: [
    { id: 'unwell.what', text: 'Kya takleef hai?', speech: 'क्या तकलीफ़ है?', known: words('bukhar|fever|dard|pain|khansi|kamzori|बुखार|दर्द|खांसी|खाँसी|कमज़ोरी') },
    { id: 'unwell.since', text: 'Yeh kab se hai?', speech: 'यह कब से है?', known: words('kal se|din se|subah se|कल से|दिन से|सुबह से|since') },
    { id: 'unwell.doctor', text: 'Doctor ko dikhaya?', speech: 'डॉक्टर को दिखाया?' },
  ] },
  { when: words('construction|cement|mistri|plaster|chhat|makaan|makan|deewar|ghar ka kaam|मकान|मिस्त्री|सीमेंट|छत|दीवार|प्लास्टर'), ask: [
    { id: 'build.when', text: 'Yeh kaam kab tak poora hoga?', speech: 'यह काम कब तक पूरा होगा?', known: words('tak|din mein|तक|दिन में') },
    { id: 'build.need', text: 'Kisi saamaan ya madad ki zaroorat hai?', speech: 'किसी सामान या मदद की ज़रूरत है?', known: words('chahiye|zaroorat|चाहिए|ज़रूरत') },
  ] },
  { when: words('restaurant|bahar (?:khana|dinner|khaane|khane)|रेस्टोरेंट|बाहर (?:खाना|डिनर)'), ask: [
    { id: 'plan.food', text: 'Kis tarah ka khana pasand rahega?', speech: 'किस तरह का खाना पसंद रहेगा?', known: words('italian|chinese|punjabi|south indian|north indian|mughlai|thai|veg|इटैलियन|चाइनीज़|पंजाबी|साउथ इंडियन') },
  ] },
  { when: words('thak|thaki|thaka|thakan|thakaan|tired|exhausted|bahut kaam|थक|थकी|थका|थकान|बहुत काम'), ask: [
    { id: 'tired.help', text: 'Ghar ke kis kaam mein madad chahiye?', speech: 'घर के किस काम में मदद चाहिए?', known: words('madad|help|lana hai|lani hai|le aana|मदद|लाना है') },
  ] },
  { when: words('nahi khaya|bhookh nahi|नहीं खाया|भूख नहीं'), ask: [
    { id: 'food.why', text: 'Khana kyun nahi hua? Tabiyat theek hai?', speech: 'खाना क्यों नहीं हुआ? तबीयत ठीक है?' },
  ] },
];
const DONE = words('bas|bas itna|aur kuch nahi|kuch nahi|kuch khaas nahi|sab theek(?! nahi)|sab thik(?! nahi)|that s all|that is all|nothing else|बस|और कुछ नहीं|कुछ नहीं|कुछ ख़ास नहीं|कुछ खास नहीं|सब ठीक');

export const saysDone = (answer: string) => DONE.test(answer.replace(/['’]/g, ' '));

/** Questions that still fit this conversation, best first. Empty means the topic is over. */
export function followUps(answers: string[], asked: string[]): Question[] {
  const all = answers.join('. ');
  if (saysDone(answers.at(-1) ?? '')) return [];
  return SITUATIONS.filter((s) => s.when.test(all)).slice(0, 1)
    .flatMap((s) => s.ask).filter((q) => !asked.includes(q.id) && !q.known?.test(all))
    .map(({ known, ...q }) => q);
}

/** The same, for a husband or wife. */
export const COUPLE_ANSWERS: Record<string, string> = {
  day: 'Office mein bahut kaam tha, thak gayi hoon',
  'tired.help': 'Doodh aur sabzi lani hai, bas',
  plan: 'Bahar dinner karte hain, koi achha restaurant dekhna padega',
  'plan.food': 'North Indian ya Italian, bas',
  wish: 'Aapko bhi bahut bahut mubarak ho!',
};

/** The same, for a friend. */
export const FRIEND_ANSWERS: Record<string, string> = {
  wish: 'Thank you yaar! Kal shaam ghar par party hai, zaroor aana',
  free: 'Haan, milte hain!',
};

/** Ready-made answers, so the demo can be tried without a microphone. */
export const SAMPLE_ANSWERS: Record<string, string> = {
  day: 'Aaj doctor ke paas gaya tha, blood test kiya, kal report aayegi',
  'doctor.why': 'Do din se thodi kamzori lag rahi thi',
  'doctor.said': 'Doctor ne kaha aaram karo aur paani zyada piyo',
  'doctor.medicine': 'Haan ek dawai di hai, bas itna hi',
  report: 'Report aa gayi, sab normal hai',
  health: 'Ab kaafi behtar hai, bas thodi thakaan hai',
  food: 'Haan, dal chawal khaya, sab theek',
  social: 'Haan, Sharma ji se park mein baat hui, bas',
  feeling: 'Ab behtar hai, dawai se aaram hai, bas',
  'unwell.what': 'Thoda bukhar aur sar dard hai',
  'unwell.since': 'Kal raat se',
  'unwell.doctor': 'Haan dikhaya, dawai di hai, bas',
  agent: 'Somvar ko theek rahega, bas',
  'operation.what': 'Hernia ka chhota operation hai',
  'operation.when': 'Do hafte mein karwana hai, bas',
  sleep: 'Neend achhi aayi, sab theek hai',
  track: 'Chhat ka plaster chal raha hai',
  'build.when': 'Do hafte mein, das din tak ho jayega',
  'build.need': 'Nahi, bas sab hai',
  wish: 'Bahut bahut dhanyavaad beta!',
};
