/**
 * The question bank's content. Edit questions here: the database is brought in
 * line with this file each time the server starts (see question-bank.ts).
 *
 * Wording rules:
 * - Parents and grandparents get "aap"; siblings, spouse, children and friends "tum".
 * - relationship null can reach anyone, so it uses neither "aap" nor "tum".
 * - Where a relationship doesn't imply gender, avoid gendered verbs ("kar rahe ho").
 * - Mention another person only in follow-ups, whose topic is that person, so
 *   they are asked about only after the family member brings them up.
 */
export const TOPICS = [
  'daily_life', 'food', 'health', 'work', 'study', 'interests', 'social', 'family',
  'father', 'mother', 'travel', 'plans', 'event',
] as const;
export type Topic = (typeof TOPICS)[number];
export type AgeGroup = 'child' | 'teen' | 'adult' | 'senior';

export type QuestionSeed = {
  id: string;
  relationship: string | null;
  topic: Topic;
  intent: string;
  /** 0-100, higher first. */
  priority: number;
  hi: string;
  hinglish: string;
  /** Can start a conversation. Everything else is only a follow-up. */
  opener?: true;
  age?: AgeGroup;
  /** Refers back to the question before it ("Papa ko pasand aaya?"), so it needs a link. */
  linkedOnly?: true;
  followups?: string[];
};

export const questions: QuestionSeed[] = [
  // Father
  { id: 'father.tea_today', relationship: 'Father', topic: 'daily_life', intent: 'check_in', priority: 60, opener: true,
    hi: 'चाय पी ली आपने? आज क्या चल रहा है?', hinglish: 'Chai pee li aapne? Aaj kya chal raha hai?',
    followups: ['any.how_was_it', 'any.who_with'] },
  { id: 'father.watching', relationship: 'Father', topic: 'interests', intent: 'learn_interests', priority: 45, opener: true,
    hi: 'आजकल टीवी पर क्या देख रहे हैं?', hinglish: 'Aajkal TV par kya dekh rahe hain?',
    followups: ['any.worth_watching', 'father.mother_reaction'] },
  { id: 'father.friends', relationship: 'Father', topic: 'social', intent: 'social_contact', priority: 40, opener: true,
    hi: 'इन दिनों पुराने दोस्तों से बात हुई आपकी?', hinglish: 'In dinon purane doston se baat hui aapki?',
    followups: ['any.what_talked'] },
  { id: 'father.walk', relationship: 'Father', topic: 'daily_life', intent: 'routine', priority: 50, opener: true, age: 'senior',
    hi: 'आज टहलने गए थे आप?', hinglish: 'Aaj tehelne gaye the aap?',
    followups: ['any.who_with'] },
  { id: 'father.work', relationship: 'Father', topic: 'work', intent: 'work_update', priority: 50, opener: true, age: 'adult',
    hi: 'आपका काम कैसा चल रहा है?', hinglish: 'Aapka kaam kaisa chal raha hai?',
    followups: ['any.work_load'] },
  { id: 'father.mother_reaction', relationship: 'Father', topic: 'mother', intent: 'person_followup', priority: 50, linkedOnly: true,
    hi: 'मम्मी को कैसा लगा?', hinglish: 'Mummy ko kaisa laga?' },

  // Mother
  { id: 'mother.cooked_today', relationship: 'Mother', topic: 'food', intent: 'check_in', priority: 60, opener: true,
    hi: 'आज क्या बनाया आपने?', hinglish: 'Aaj kya banaya aapne?',
    followups: ['mother.father_enjoyed', 'mother.family_enjoyed'] },
  { id: 'mother.rest', relationship: 'Mother', topic: 'daily_life', intent: 'check_in', priority: 50, opener: true,
    hi: 'आज का दिन कैसा रहा? आपको थोड़ा आराम मिला?', hinglish: 'Aaj ka din kaisa raha? Aapko thoda aaram mila?',
    followups: ['any.then_what'] },
  { id: 'mother.watching', relationship: 'Mother', topic: 'interests', intent: 'learn_interests', priority: 45, opener: true,
    hi: 'आजकल आप क्या देख रही हैं?', hinglish: 'Aajkal aap kya dekh rahi hain?',
    followups: ['any.worth_watching'] },
  { id: 'mother.neighbours', relationship: 'Mother', topic: 'social', intent: 'social_contact', priority: 40, opener: true,
    hi: 'आस-पड़ोस में क्या चल रहा है? किसी से मिलीं आप?', hinglish: 'Aas-pados mein kya chal raha hai? Kisi se mili aap?',
    followups: ['any.what_talked'] },
  { id: 'mother.father_enjoyed', relationship: 'Mother', topic: 'father', intent: 'person_followup', priority: 60, linkedOnly: true,
    hi: 'पापा को पसंद आया?', hinglish: 'Papa ko pasand aaya?' },
  { id: 'mother.family_enjoyed', relationship: 'Mother', topic: 'food', intent: 'person_followup', priority: 40, linkedOnly: true,
    hi: 'खाना सबको पसंद आया?', hinglish: 'Khana sabko pasand aaya?' },

  // Brother, Sister, and Sibling (asked of both, and of members saved as "Sibling")
  { id: 'brother.watched', relationship: 'Brother', topic: 'interests', intent: 'learn_interests', priority: 60, opener: true,
    hi: 'क्या कर रहे हो? हाल में कुछ अच्छा देखा?', hinglish: 'Kya kar rahe ho? Haal mein kuch achha dekha?',
    followups: ['any.worth_watching'] },
  { id: 'brother.work', relationship: 'Brother', topic: 'work', intent: 'work_update', priority: 50, opener: true, age: 'adult',
    hi: 'तुम्हारा काम कैसा चल रहा है?', hinglish: 'Tumhara kaam kaisa chal raha hai?',
    followups: ['any.work_load'] },
  { id: 'sister.work_weekend', relationship: 'Sister', topic: 'work', intent: 'work_update', priority: 60, opener: true, age: 'adult',
    hi: 'काम कैसा चल रहा है? वीकेंड का कोई प्लान है?', hinglish: 'Kaam kaisa chal raha hai? Weekend ka koi plan hai?',
    followups: ['any.work_load', 'any.who_with'] },
  { id: 'sister.whats_new', relationship: 'Sister', topic: 'daily_life', intent: 'check_in', priority: 55, opener: true,
    hi: 'क्या कर रही हो आजकल? कुछ नया?', hinglish: 'Kya kar rahi ho aajkal? Kuch naya?',
    followups: ['any.how_was_it', 'any.then_what'] },
  { id: 'sibling.weekend', relationship: 'Sibling', topic: 'plans', intent: 'plans', priority: 45, opener: true,
    hi: 'वीकेंड पर तुम्हारा क्या प्लान है?', hinglish: 'Weekend par tumhara kya plan hai?',
    followups: ['any.who_with', 'any.when'] },
  { id: 'sibling.studies', relationship: 'Sibling', topic: 'study', intent: 'study_update', priority: 50, opener: true, age: 'teen',
    hi: 'तुम्हारी पढ़ाई कैसी चल रही है?', hinglish: 'Tumhari padhai kaisi chal rahi hai?',
    followups: ['any.study_load'] },

  // Grandparent
  { id: 'grandparent.lunch', relationship: 'Grandparent', topic: 'daily_life', intent: 'check_in', priority: 60, opener: true,
    hi: 'खाना खा लिया आपने? आज कैसा लग रहा है?', hinglish: 'Khana kha liya aapne? Aaj kaisa lag raha hai?',
    followups: ['any.what_ate', 'any.then_what'] },
  { id: 'grandparent.sleep', relationship: 'Grandparent', topic: 'daily_life', intent: 'routine', priority: 50, opener: true,
    hi: 'रात को आपको नींद ठीक से आई?', hinglish: 'Raat ko aapko neend theek se aayi?' },
  { id: 'grandparent.outside', relationship: 'Grandparent', topic: 'daily_life', intent: 'routine', priority: 45, opener: true,
    hi: 'आज थोड़ी देर बाहर बैठना हुआ आपका?', hinglish: 'Aaj thodi der bahar baithna hua aapka?',
    followups: ['any.who_with'] },
  { id: 'grandparent.memory', relationship: 'Grandparent', topic: 'interests', intent: 'share_story', priority: 40, opener: true,
    hi: 'अपने बचपन का कोई मज़ेदार किस्सा सुनाइए।', hinglish: 'Apne bachpan ka koi mazedaar kissa sunaiye.',
    followups: ['any.then_what'] },

  // Spouse
  { id: 'spouse.dinner', relationship: 'Spouse', topic: 'food', intent: 'check_in', priority: 60, opener: true,
    hi: 'तुम्हारा दिन कैसा जा रहा है? आज रात क्या खाएँ?', hinglish: 'Tumhara din kaisa ja raha hai? Aaj raat kya khayein?',
    followups: ['any.then_what'] },
  { id: 'spouse.rest', relationship: 'Spouse', topic: 'daily_life', intent: 'check_in', priority: 50, opener: true,
    hi: 'आज तुम्हें थोड़ा आराम मिला?', hinglish: 'Aaj tumhein thoda aaram mila?',
    followups: ['any.work_load'] },
  { id: 'spouse.weekend', relationship: 'Spouse', topic: 'plans', intent: 'plans', priority: 45, opener: true,
    hi: 'इस वीकेंड साथ में क्या करने का मन है?', hinglish: 'Is weekend saath mein kya karne ka mann hai?' },

  // Child
  { id: 'child.school', relationship: 'Child', topic: 'study', intent: 'study_update', priority: 60, opener: true, age: 'child',
    hi: 'आज स्कूल में सबसे मज़ेदार क्या हुआ?', hinglish: 'Aaj school mein sabse mazedaar kya hua?',
    followups: ['any.who_with', 'any.then_what'] },
  { id: 'child.studies', relationship: 'Child', topic: 'study', intent: 'study_update', priority: 55, opener: true, age: 'teen',
    hi: 'तुम्हारी पढ़ाई कैसी चल रही है?', hinglish: 'Tumhari padhai kaisi chal rahi hai?',
    followups: ['any.study_load'] },
  { id: 'child.work', relationship: 'Child', topic: 'work', intent: 'work_update', priority: 55, opener: true, age: 'adult',
    hi: 'तुम्हारा काम कैसा चल रहा है?', hinglish: 'Tumhara kaam kaisa chal raha hai?',
    followups: ['any.work_load'] },
  { id: 'child.ate', relationship: 'Child', topic: 'food', intent: 'check_in', priority: 60, opener: true,
    hi: 'तुमने खाना खाया? आज क्या-क्या किया?', hinglish: 'Tumne khana khaya? Aaj kya-kya kiya?',
    followups: ['any.what_ate', 'any.how_was_it'] },

  // Friend
  { id: 'friend.whats_up', relationship: 'Friend', topic: 'social', intent: 'check_in', priority: 60, opener: true,
    hi: 'क्या चल रहा है? वीकेंड का कोई प्लान?', hinglish: 'Kya chal raha hai? Weekend ka koi plan?',
    followups: ['any.who_with', 'any.when'] },
  { id: 'friend.watched', relationship: 'Friend', topic: 'interests', intent: 'learn_interests', priority: 50, opener: true,
    hi: 'तुमने हाल में कुछ अच्छा देखा या सुना?', hinglish: 'Tumne haal mein kuch achha dekha ya suna?',
    followups: ['any.worth_watching'] },

  // Relative
  { id: 'relative.family', relationship: 'Relative', topic: 'family', intent: 'check_in', priority: 60, opener: true,
    hi: 'घर में सब कैसे हैं?', hinglish: 'Ghar mein sab kaise hain?',
    followups: ['any.whats_new', 'any.then_what'] },

  // Anyone: openers
  { id: 'any.day', relationship: null, topic: 'daily_life', intent: 'check_in', priority: 30, opener: true,
    hi: 'आज का दिन कैसा रहा?', hinglish: 'Aaj ka din kaisa raha?',
    followups: ['any.then_what'] },
  { id: 'any.whats_new', relationship: null, topic: 'daily_life', intent: 'check_in', priority: 25, opener: true,
    hi: 'इन दिनों नया क्या चल रहा है?', hinglish: 'In dinon naya kya chal raha hai?',
    followups: ['any.how_was_it', 'any.then_what'] },

  // Anyone: follow-ups
  { id: 'any.then_what', relationship: null, topic: 'daily_life', intent: 'tell_more', priority: 10, linkedOnly: true,
    hi: 'अच्छा, फिर क्या हुआ?', hinglish: 'Achha, phir kya hua?' },
  { id: 'any.how_was_it', relationship: null, topic: 'daily_life', intent: 'tell_more', priority: 20, linkedOnly: true,
    hi: 'कैसा रहा?', hinglish: 'Kaisa raha?' },
  { id: 'any.who_with', relationship: null, topic: 'social', intent: 'person_followup', priority: 30, linkedOnly: true,
    hi: 'साथ में और कौन है?', hinglish: 'Saath mein aur kaun hai?' },
  { id: 'any.what_talked', relationship: null, topic: 'social', intent: 'tell_more', priority: 30, linkedOnly: true,
    hi: 'क्या-क्या बातें हुईं?', hinglish: 'Kya-kya baatein hui?' },
  { id: 'any.worth_watching', relationship: null, topic: 'interests', intent: 'learn_interests', priority: 35, linkedOnly: true,
    hi: 'कैसा है? देखने लायक है?', hinglish: 'Kaisa hai? Dekhne layak hai?' },
  { id: 'any.what_ate', relationship: null, topic: 'food', intent: 'tell_more', priority: 35, linkedOnly: true,
    hi: 'खाने में क्या था?', hinglish: 'Khane mein kya tha?' },
  { id: 'any.work_load', relationship: null, topic: 'work', intent: 'work_update', priority: 35,
    hi: 'काम का बोझ ज़्यादा तो नहीं है?', hinglish: 'Kaam ka bojh zyada toh nahi hai?' },
  { id: 'any.study_load', relationship: null, topic: 'study', intent: 'study_update', priority: 35,
    hi: 'कौन सा विषय सबसे अच्छा लग रहा है?', hinglish: 'Kaun sa subject sabse achha lag raha hai?' },
  { id: 'any.when', relationship: null, topic: 'plans', intent: 'plans', priority: 30,
    hi: 'कब का प्लान है?', hinglish: 'Kab ka plan hai?' },
  { id: 'any.trip', relationship: null, topic: 'travel', intent: 'tell_more', priority: 35,
    hi: 'सफ़र के बारे में और बताना।', hinglish: 'Safar ke baare mein aur batana.' },
  { id: 'any.event_prep', relationship: null, topic: 'event', intent: 'plans', priority: 45,
    hi: 'तैयारी कैसी चल रही है?', hinglish: 'Taiyari kaisi chal rahi hai?' },

  // Anyone: health. Chosen by the signals in an answer, never by topic alone:
  // "went to the gym" must not lead to "what did the doctor say?".
  { id: 'health.doctor_said', relationship: null, topic: 'health', intent: 'health_doctor', priority: 90,
    hi: 'डॉक्टर ने क्या कहा?', hinglish: 'Doctor ne kya kaha?',
    followups: ['health.next_visit', 'health.how_now'] },
  { id: 'health.how_now', relationship: null, topic: 'health', intent: 'health_status', priority: 85,
    hi: 'अब तबीयत कैसी है?', hinglish: 'Ab tabiyat kaisi hai?',
    followups: ['health.need_help'] },
  { id: 'health.next_visit', relationship: null, topic: 'health', intent: 'health_appointment', priority: 70,
    hi: 'डॉक्टर के पास साथ में कौन जा रहा है?', hinglish: 'Doctor ke paas saath mein kaun ja raha hai?' },
  { id: 'health.need_help', relationship: null, topic: 'health', intent: 'clarify_assistance', priority: 95,
    hi: 'अभी किसी मदद की ज़रूरत है?', hinglish: 'Abhi kisi madad ki zaroorat hai?',
    followups: ['health.someone_there'] },
  { id: 'health.what_help', relationship: null, topic: 'health', intent: 'clarify_help_kind', priority: 92,
    hi: 'किस चीज़ में मदद चाहिए?', hinglish: 'Kis cheez mein madad chahiye?' },
  { id: 'health.feeling_now', relationship: null, topic: 'health', intent: 'emotional_support', priority: 80,
    hi: 'अब मन कैसा है?', hinglish: 'Ab mann kaisa hai?' },
  { id: 'health.someone_there', relationship: null, topic: 'health', intent: 'clarify_support', priority: 88,
    hi: 'इस वक़्त पास में कोई है?', hinglish: 'Is waqt paas mein koi hai?' },

  // Goodbyes, delivered by the Conversation Manager. Never chosen as questions.
  { id: 'closing.casual.aap', relationship: null, topic: 'daily_life', intent: 'closing', priority: 0, linkedOnly: true,
    hi: 'आपसे बात करके अच्छा लगा। अपना ख़याल रखिए।', hinglish: 'Aapse baat karke achha laga. Apna khayal rakhiye.' },
  { id: 'closing.casual.tum', relationship: null, topic: 'daily_life', intent: 'closing', priority: 0, linkedOnly: true,
    hi: 'तुमसे बात करके अच्छा लगा। अपना ख़याल रखना।', hinglish: 'Tumse baat karke achha laga. Apna khayal rakhna.' },
  { id: 'closing.serious.aap', relationship: null, topic: 'health', intent: 'closing', priority: 0, linkedOnly: true,
    hi: 'आपके घरवालों को आपको कॉल करने का सुझाव दिया गया है। अगर तुरंत मदद चाहिए, तो 112 पर कॉल कीजिए।',
    hinglish: 'Aapke gharwalon ko aapko call karne ka sujhaav diya gaya hai. Agar turant madad chahiye, toh 112 par call kijiye.' },
  { id: 'closing.serious.tum', relationship: null, topic: 'health', intent: 'closing', priority: 0, linkedOnly: true,
    hi: 'तुम्हारे अपनों को तुम्हें कॉल करने का सुझाव दिया गया है। अगर तुरंत मदद चाहिए, तो 112 पर कॉल करो।',
    hinglish: 'Tumhare apnon ko tumhein call karne ka sujhaav diya gaya hai. Agar turant madad chahiye, toh 112 par call karo.' },
];
