import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { CallSuggestionCard } from '@/call-suggestions';
import { messageOf, type CallSuggestion, type Chat, type Invitation, type Person } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useRefresh } from '@/lib/use-refresh';
import { sentence, when } from '@/lib/when';
import { Body, Button, Card, colors, ErrorText, Heading, Screen } from '@/ui';

type Today = { invitations: Invitation[]; suggestions: CallSuggestion[]; chats: Chat[]; people: Person[] };

function news(p: Person) {
  if (!p.sharing) return `Hasn’t agreed to share news yet. Ask them to open the app.`;
  if (!p.lastChatAt) return 'Ready to chat. No news yet.';
  if (!p.latestFact) return 'No news from the last chat.';
  const { subject, fact } = p.latestFact;
  return sentence(subject === p.type.toLowerCase() ? fact : `${subject}: ${fact}`);
}

export default function TodayScreen() {
  const { api, user } = useSession();
  const [data, setData] = useState<Today | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [i, s, c, p] = await Promise.all([
        api<{ invitations: Invitation[] }>('GET', '/invitations'),
        api<{ suggestions: CallSuggestion[] }>('GET', '/call-suggestions'),
        api<{ chats: Chat[] }>('GET', '/chats'),
        api<{ people: Person[] }>('GET', '/circle'),
      ]);
      setData({ invitations: i.invitations, suggestions: s.suggestions, chats: c.chats, people: p.people });
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [api]);
  useRefresh(load);

  async function respond(id: string, accept: boolean) {
    setAnswering(id);
    try {
      await api('POST', `/invitations/${id}/respond`, { accept });
      await load();
    } catch (err) {
      await load();
      setError(messageOf(err));
    } finally {
      setAnswering(null);
    }
  }

  const empty = data && !data.invitations.length && !data.chats.length && !data.people.length;
  return (
    <Screen>
      <ErrorText>{error}</ErrorText>
      {error ? <Button label="Refresh" kind="secondary" onPress={load} /> : null}
      {!data && !error ? <ActivityIndicator color={colors.primary} /> : null}

      {data?.suggestions.map((item) => <CallSuggestionCard key={item.id} item={item} onClosed={load} />)}

      {data?.invitations.map((invite) => (
        <Card key={invite.id}>
          <Heading>Join “{invite.homeName}”?</Heading>
          <Body>{invite.invitedByName ?? 'Someone'} ({invite.invitedByPhone}) invited you.</Body>
          <View style={s.row}>
            <View style={s.half}><Button label="Reject" kind="secondary" onPress={() => respond(invite.id, false)} disabled={!!answering} /></View>
            <View style={s.half}><Button label="Accept" onPress={() => respond(invite.id, true)} busy={answering === invite.id} disabled={!!answering} /></View>
          </View>
        </Card>
      ))}

      {data?.chats.map((chat) => {
        const name = chat.userName ?? 'your relative';
        return (
          <Card key={chat.relationshipId}>
            <Heading>{chat.activeConversationId ? `Continue your chat for ${name}` : `Let ${name} know how you are`}</Heading>
            <Body>
              {chat.finishedToday
                ? 'Done for today. Come back tomorrow.'
                : 'A few easy questions. You can answer by speaking.'}
            </Body>
            <Button
              label={chat.finishedToday ? 'Open' : chat.activeConversationId ? 'Continue' : 'Start chat'}
              kind={chat.finishedToday ? 'secondary' : 'primary'}
              icon={chat.finishedToday ? undefined : 'mic'}
              onPress={() => router.push(`/chat/${chat.relationshipId}`)}
            />
          </Card>
        );
      })}

      {data?.people.length ? <Heading>Your people</Heading> : null}
      {data?.people.map((p) => (
        <Pressable
          key={p.relationshipId}
          accessibilityRole="button"
          accessibilityLabel={`News about ${p.name ?? p.type}`}
          onPress={() => router.push(`/person/${p.relationshipId}`)}
          style={({ pressed }) => pressed && { opacity: 0.75 }}>
          <Card>
            <View style={s.row}>
              <View style={{ flex: 1 }}><Heading>{p.name ?? p.type}</Heading></View>
              <Text style={s.small}>{p.type}</Text>
            </View>
            <Text style={s.news}>{news(p)}</Text>
            {p.lastChatAt ? <Text style={s.small}>Last chat: {when(p.lastChatAt)}</Text> : null}
          </Card>
        </Pressable>
      ))}

      {empty ? (
        <Card>
          <Heading>Welcome, {user?.name}</Heading>
          <Body>Create a Home and invite your family or friends. Once they join and agree, their news appears here.</Body>
          <Button label="Go to Homes" onPress={() => router.navigate('/homes')} />
        </Card>
      ) : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  half: { flex: 1 },
  news: { fontSize: 16, lineHeight: 23, color: colors.ink },
  small: { fontSize: 14, color: colors.muted },
});
