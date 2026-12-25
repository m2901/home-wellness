import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { messageOf, type CallSuggestion } from '@/lib/api';
import { useSession } from '@/lib/session';
import { when } from '@/lib/when';
import { Button, colors, ErrorText } from '@/ui';

/** Opens the phone's dialler. The person still has to press call. */
export const dial = (phone: string) => Linking.openURL(`tel:${phone}`);

export function CallSuggestionCard({ item, onClosed }: { item: CallSuggestion; onClosed: () => void }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urgent = item.seriousness === 'high';

  async function close(status: 'done' | 'dismissed') {
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/call-suggestions/${item.id}`, { status });
      onClosed();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <View style={[s.card, urgent && s.urgent]}>
      <Text accessibilityRole="header" style={[s.title, urgent && s.urgentText]}>
        {urgent ? `Call ${item.name} now` : `Call ${item.name} when you can`}
      </Text>
      <Text style={s.text}>{item.reason}</Text>
      <Text style={s.text}>{item.suggestion}</Text>
      <Text style={s.time}>{when(item.createdAt)}</Text>
      <Button label={`Call ${item.name}`} icon="call" onPress={() => dial(item.phone)} />
      <View style={s.row}>
        <View style={s.half}><Button label="I’ve called" kind="secondary" onPress={() => close('done')} disabled={busy} /></View>
        <View style={s.half}><Button label="Dismiss" kind="plain" onPress={() => close('dismissed')} disabled={busy} /></View>
      </View>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.notice, borderRadius: 14, padding: 16, gap: 10 },
  urgent: { backgroundColor: '#FBE3DD' },
  title: { fontSize: 20, fontWeight: '700', color: colors.noticeInk },
  urgentText: { color: '#8A2413' },
  text: { fontSize: 16, lineHeight: 23, color: colors.ink },
  time: { fontSize: 14, color: colors.muted },
  row: { flexDirection: 'row', gap: 10 },
  half: { flex: 1 },
});
