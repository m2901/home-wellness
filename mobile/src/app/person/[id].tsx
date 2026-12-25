import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { CallSuggestionCard, dial } from '@/call-suggestions';
import { messageOf, type CallSuggestion, type Person, type Updates } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useRefresh } from '@/lib/use-refresh';
import { sentence, when } from '@/lib/when';
import { Body, Button, Card, colors, ErrorText, Heading, Screen, Title } from '@/ui';

const LEVEL = { low: 'Everyday news', medium: 'Worth a call', high: 'Serious' } as const;

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const [data, setData] = useState<{ person: Person; updates: Updates; suggestions: CallSuggestion[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [{ people }, updates, { suggestions }] = await Promise.all([
        api<{ people: Person[] }>('GET', '/circle'),
        api<Updates>('GET', `/circle/${id}`),
        api<{ suggestions: CallSuggestion[] }>('GET', '/call-suggestions'),
      ]);
      const person = people.find((p) => p.relationshipId === id);
      if (!person) throw new Error('Person not found.');
      setData({ person, updates, suggestions: suggestions.filter((x) => x.relationshipId === id) });
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [api, id]);
  useRefresh(load);

  const name = data?.person.name ?? data?.person.type ?? '';
  return (
    <Screen>
      <Stack.Screen options={{ title: '' }} />
      <ErrorText>{error}</ErrorText>
      {!data && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {data ? (
        <>
          <Title>{name}</Title>
          {data.suggestions.length
            ? data.suggestions.map((x) => <CallSuggestionCard key={x.id} item={x} onClosed={load} />)
            : <Button label={`Call ${name}`} icon="call" kind="secondary" onPress={() => dial(data.person.phone)} />}

          {!data.updates.sharing ? (
            <Card>
              <Heading>Not sharing yet</Heading>
              <Body>{name} needs to open the app, read what is shared with you, and agree. They can stop at any time.</Body>
            </Card>
          ) : (
            <>
              <Heading>News</Heading>
              {data.updates.facts.length ? (
                <>
                  {data.updates.facts.map((f) => (
                    <Card key={f.id}>
                      <Text style={s.fact}>{sentence(f.fact)}</Text>
                      <Text style={s.small}>
                        {f.subject === data.person.type.toLowerCase() ? '' : `About ${f.subject} · `}{when(f.createdAt)}
                        {f.status === 'conflicting' ? ' · Doesn’t match other news' : ''}
                      </Text>
                    </Card>
                  ))}
                  <Text style={s.small}>Picked out of chats by AI, so details can be wrong.</Text>
                </>
              ) : <Body>Nothing yet. News appears here after {name} chats.</Body>}

              {data.updates.chats.length ? <Heading>Chats</Heading> : null}
              {data.updates.chats.map((c) => (
                <View key={c.id} style={s.chat}>
                  <Text style={s.chatTime}>{when(c.startedAt)}</Text>
                  <Text style={[s.level, s[c.seriousness]]}>{LEVEL[c.seriousness]}</Text>
                </View>
              ))}
              {data.updates.chats.length ? <Text style={s.small}>You can’t see what {name} said word for word.</Text> : null}
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  fact: { fontSize: 17, lineHeight: 24, color: colors.ink },
  small: { fontSize: 14, lineHeight: 20, color: colors.muted },
  chat: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chatTime: { flex: 1, fontSize: 16, color: colors.ink },
  level: { fontSize: 14, fontWeight: '600', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  low: { backgroundColor: colors.tint, color: colors.primary },
  medium: { backgroundColor: colors.notice, color: colors.noticeInk },
  high: { backgroundColor: '#FBE3DD', color: '#8A2413' },
});
