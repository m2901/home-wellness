import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { messageOf, type HomeSummary } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Body, Button, Card, colors, ErrorText, Heading, Screen } from '@/ui';

export default function Homes() {
  const { api, user, signOut } = useSession();
  const [homes, setHomes] = useState<HomeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setHomes((await api<{ homes: HomeSummary[] }>('GET', '/homes')).homes);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, [api]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <Screen footer={<Button label="Create a Home" onPress={() => router.push('/create-home')} />}>
      <ErrorText>{error}</ErrorText>
      {error ? <Button label="Refresh" kind="secondary" onPress={load} /> : null}

      {homes === null && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {homes?.length === 0 ? (
        <Card>
          <Heading>No Homes yet</Heading>
          <Body>Create one for your family or friends, then add the people in it.</Body>
        </Card>
      ) : null}
      {homes?.map((home) => (
        <Pressable
          key={home.id}
          accessibilityRole="button"
          accessibilityLabel={`Open ${home.name}`}
          onPress={() => router.push(`/home/${home.id}`)}
          style={({ pressed }) => pressed && { opacity: 0.75 }}>
          <Card>
            <Heading>{home.name}</Heading>
            <Body>
              {home.memberCount} {home.memberCount === 1 ? 'person' : 'people'}
              {home.isOwner ? ', created by you' : ''}
            </Body>
          </Card>
        </Pressable>
      ))}

      <Text style={s.account}>Logged in as {user?.name} ({user?.phone})</Text>
      <Button label="Log out" kind="plain" onPress={signOut} />
    </Screen>
  );
}

const s = StyleSheet.create({
  account: { color: colors.muted, fontSize: 14, textAlign: 'center', marginTop: 12 },
});
