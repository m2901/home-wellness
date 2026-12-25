export type Audio = { data: Uint8Array<ArrayBuffer>; mimeType: string };

/** Replace either one without touching the other. */
export interface SpeechToText {
  /**
   * The words spoken, or "" if none were heard. Callers must not send silence:
   * Sarvam answers it with "हाँ" (yes), which could be taken as a real reply.
   */
  transcribe(audio: Audio, language?: string): Promise<string>;
}
export interface TextToSpeech {
  /** Reads the text exactly as given. */
  speak(text: string, voice?: { language: string; speaker: string; model?: string }): Promise<Audio>;
}

/** Messages must never contain transcripts, spoken text or keys: they end up in logs. */
export class VoiceError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = 'VoiceError';
    this.retryable = retryable;
  }
}
