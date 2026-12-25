import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';

import { SessionProvider, useSession } from '@/lib/session';
import { Body, Button, colors, Screen, Title } from '@/ui';

export default function RootLayout() {
  return (
    <SessionProvider>
      <StatusBar style="dark" />
      <Navigator />
    </SessionProvider>
  );
}

function Navigator() {
  const { status, error, user, retry } = useSession();

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (status === 'offline') {
    return (
      <Screen footer={<Button label="Try again" onPress={retry} />}>
        <View style={{ height: 80 }} />
        <Title>You’re offline</Title>
        <Body>{error}</Body>
      </Screen>
    );
  }

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.ink },
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: colors.bg },
      }}>
      <Stack.Protected guard={!!user?.name}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="chat/[id]" options={{ title: '' }} />
        <Stack.Screen name="person/[id]" options={{ title: '' }} />
        <Stack.Screen name="create-home" options={{ title: 'Create a Home' }} />
        <Stack.Screen name="home/[id]/index" options={{ title: '' }} />
        <Stack.Screen name="home/[id]/add" options={{ title: 'Add a person' }} />
        <Stack.Screen name="home/[id]/member/[memberId]" options={{ title: 'Special dates' }} />
      </Stack.Protected>
      <Stack.Protected guard={!!user && !user.name}>
        <Stack.Screen name="your-name" options={{ title: '' }} />
      </Stack.Protected>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="sign-in" options={{ title: '' }} />
      </Stack.Protected>
    </Stack>
  );
}
