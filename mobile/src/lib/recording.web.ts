export async function readRecording(uri: string): Promise<{ data: BodyInit; type: string }> {
  const blob = await (await fetch(uri)).blob();
  URL.revokeObjectURL(uri);
  return { data: blob, type: blob.type || 'audio/webm' };
}
