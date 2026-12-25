import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { messageOf, type Member } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { useSession } from '@/lib/session';
import { Body, Button, Card, colors, ErrorText, Heading, Screen, Title } from '@/ui';

function describe(m: Member) {
  if (m.isYou) return 'You';
  if (!m.relationship) return 'Created this Home';
  // A relationship is only true from the inviter's side, so say whose it is.
  const whose = m.invitedByYou ? 'Your' : `${m.invitedByName ?? 'Someone'}’s`;
  const label = m.relationship === 'Other' ? 'contact' : m.relationship.toLowerCase();
  return `${whose} ${label} · ${m.category}`;
}

export default function HomeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const [data, setData] = useState<{ home: { name: string }; members: Member[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api('GET', `/homes/${id}`));
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [api, id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen footer={data ? <Button label="Add a person" onPress={() => router.push(`/home/${id}/add`)} /> : null}>
      <Stack.Screen options={{ title: '' }} />
      <ErrorText>{error}</ErrorText>
      {error ? <Button label="Refresh" kind="secondary" onPress={load} /> : null}
      {!data && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {data ? <Title>{data.home.name}</Title> : null}
      {data?.members.length === 1 ? <Body>It’s just you so far. Add the people who belong here.</Body> : null}
      {data?.members.map((m) => (
        <Pressable
          key={m.id}
          disabled={!m.canEdit}
          accessibilityRole={m.canEdit ? 'button' : undefined}
          accessibilityLabel={m.canEdit ? `Edit dates for ${m.name}` : undefined}
          onPress={() => router.push(`/home/${id}/member/${m.id}`)}
          style={({ pressed }) => pressed && { opacity: 0.75 }}>
          <Card>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Heading>{m.name}</Heading>
              </View>
              {m.status !== 'accepted' ? (
                <Text style={[s.badge, m.status === 'rejected' && s.rejected]}>
                  {m.status === 'pending' ? 'Invited' : 'Declined'}
                </Text>
              ) : null}
            </View>
            <Body>{describe(m)}</Body>
            {m.birthday ? <Text style={s.date}>Birthday: {formatDate(m.birthday)}</Text> : null}
            {m.anniversary ? <Text style={s.date}>Anniversary: {formatDate(m.anniversary)}</Text> : null}
            {m.canEdit ? <Text style={s.link}>{m.birthday || m.anniversary ? 'Edit dates' : 'Add dates'}</Text> : null}
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { backgroundColor: colors.notice, color: colors.noticeInk, fontSize: 13, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  rejected: { backgroundColor: '#EEF0EF', color: colors.muted },
  date: { color: colors.ink, fontSize: 15 },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600' },
});
