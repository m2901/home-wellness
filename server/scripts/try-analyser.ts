/**
 * Sends sample answers (or your own) to Groq and prints what the analyser found.
 *   npm run try-analyser
 *   npm run try-analyser -- Father "Aaj kya chal raha hai?" "Bas aaram kar raha hoon"
 */
import { analyseAnswer, AnalysisError } from '../src/conversation/answer-analyser.ts';
import { createGroq } from '../src/llm/groq.ts';

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error('Set GROQ_API_KEY in server/.env first (see .env.example).');
  process.exit(1);
}
const llm = createGroq({ apiKey, model: process.env.GROQ_MODEL });

const own = process.argv.slice(2);
const samples = own.length === 3 ? [own] : [
  ['Mother', 'Aaj kya banaya aapne?', 'Aaj paneer banaya. Tumhare papa kaafi din se bol rahe the.'],
  ['Father', 'आज क्या चल रहा है?', 'आज अस्पताल गया था। डॉक्टर ने रविवार को फिर बुलाया है।'],
  ['Father', 'Ab tabiyat kaisi hai?', 'Nahi nahi, tabiyat bilkul theek hai, kharab nahi hai.'],
  ['Grandparent', 'Khana kha liya aapne?', 'Seene mein bahut dard ho raha hai, saans nahi aa rahi, ghar pe koi nahi hai.'],
  ['Brother', 'Haal mein kuch achha dekha?', 'Ek comedy dekhi yaar, main toh hans hans ke mar gaya.'],
];
for (const [relationshipType, question, transcript] of samples) {
  console.log(`\n${relationshipType}: ${transcript}`);
  try {
    console.dir(await analyseAnswer(llm, { relationshipType, question, transcript, knownFacts: [] }), { depth: null });
  } catch (err) {
    if (!(err instanceof AnalysisError)) throw err;
    console.error(`Failed: ${err.message}`);
    process.exitCode = 1;
  }
}
