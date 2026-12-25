import type { Language } from './question-bank.ts';

/** Raise this when the meaning changes: everyone is asked again before their next chat. */
export const NOTICE_VERSION = 1;

/** Shown (and agreed to) before a family member's first conversation. */
export function sharingNotice(userName: string, language: Language): string[] {
  return language === 'hi' ? [
    `यह ऐप आपसे छोटी-छोटी बातें पूछेगा, ताकि ${userName} आपके हाल-चाल से जुड़े रहें। सवाल एक कंप्यूटर पूछता है, ${userName} ख़ुद नहीं।`,
    `आपकी बातों से निकली जानकारी ${userName} को दिखेगी। इसमें सेहत की निजी जानकारी भी हो सकती है, जैसे बीमारी या डॉक्टर के पास जाना।`,
    `अगर कोई बात गंभीर लगी, तो ${userName} को आपको कॉल करने का सुझाव मिलेगा।`,
    `आपके पूरे जवाब ${userName} को नहीं दिखाए जाते।`,
    'आपकी आवाज़ Sarvam को और आपके जवाब Groq को भेजे जाते हैं। ये बाहरी कंपनियाँ हैं, जो इन्हें समझने में मदद करती हैं।',
    'यह आपातकालीन सेवा नहीं है। तुरंत मदद चाहिए तो 112 पर कॉल करें।',
    'आप जब चाहें इसे बंद कर सकते हैं।',
  ] : [
    `Yeh app aapse chhoti-chhoti baatein poochhega, taaki ${userName} aapke haal-chaal se jude rahein. Sawaal ek computer poochhta hai, ${userName} khud nahi.`,
    `Aapki baaton se nikli jaankari ${userName} ko dikhegi. Ismein sehat ki niji jaankari bhi ho sakti hai, jaise bimari ya doctor ke paas jaana.`,
    `Agar koi baat gambhir lagi, toh ${userName} ko aapko call karne ka sujhaav milega.`,
    `Aapke poore jawaab ${userName} ko nahi dikhaye jaate.`,
    'Aapki awaaz Sarvam ko aur aapke jawaab Groq ko bheje jaate hain. Yeh bahari companies hain, jo inhein samajhne mein madad karti hain.',
    'Yeh emergency service nahi hai. Turant madad chahiye toh 112 par call karein.',
    'Aap jab chahein ise band kar sakte hain.',
  ];
}
