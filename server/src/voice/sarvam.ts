import { VoiceError, type SpeechToText, type TextToSpeech } from './voice.ts';

const API = 'https://api.sarvam.ai';
/** Limit of Sarvam's REST transcription. Longer notes need its Batch API. */
export const MAX_RECORDING_SECONDS = 30;

type Options = { apiKey: string; timeoutMs?: number; fetch?: typeof fetch };

async function call(path: string, init: { headers?: Record<string, string>; body: BodyInit }, opts: Options): Promise<any> {
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(API + path, {
      method: 'POST',
      headers: { ...init.headers, 'api-subscription-key': opts.apiKey },
      body: init.body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
    if (res.ok) return await res.json();
  } catch {
    throw new VoiceError('Sarvam could not be reached or sent an unreadable reply', true);
  }
  throw new VoiceError(`Sarvam returned ${res.status}`, res.status === 429 || res.status >= 500);
}

/** Hindi, Hinglish or English speech, unless another language is given. English words stay in Latin letters, the rest in its own script. */
export function createSarvamStt(opts: Options): SpeechToText {
  return {
    async transcribe({ data, mimeType }, language = 'hi-IN') {
      const form = new FormData();
      // Sarvam wants a plain type: browsers send "audio/webm;codecs=opus".
      const type = mimeType.split(';')[0].trim();
      form.set('file', new Blob([data], { type }), `answer.${type.split('/')[1] ?? 'webm'}`);
      form.set('model', 'saaras:v4');
      form.set('mode', 'codemix');
      form.set('language_code', language);
      const reply = await call('/speech-to-text', { body: form }, opts);
      if (typeof reply?.transcript !== 'string') throw new VoiceError('Sarvam sent no transcript', true);
      return reply.transcript.trim();
    },
  };
}

/** Voices: https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices */
export function createSarvamTts(opts: Options & { speaker?: string }): TextToSpeech {
  return {
    async speak(text, voice) {
      const reply = await call('/text-to-speech', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          language_code: voice?.language ?? 'hi-IN',
          model: voice?.model ?? 'bulbul:v4-flash',
          speaker: voice?.speaker || opts.speaker || 'roopa_hi_companion',
          output_audio_codec: 'mp3',
        }),
      }, opts);
      const audio = reply?.audios?.[0];
      if (typeof audio !== 'string' || !audio) throw new VoiceError('Sarvam sent no audio', true);
      return { data: new Uint8Array(Buffer.from(audio, 'base64')), mimeType: 'audio/mpeg' };
    },
  };
}
