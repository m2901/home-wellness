import { File } from 'expo-file-system';

/** The recording's bytes and type, ready to upload. */
export async function readRecording(uri: string): Promise<{ data: BodyInit; type: string }> {
  return { data: (await new File(uri).bytes()) as unknown as BodyInit, type: 'audio/mp4' };
}
