import { useState } from 'react';

import { messageOf, type User } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Body, Button, ErrorText, Field, Screen, Title } from '@/ui';

export default function YourName() {
  const { api, setUser, signOut } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      setUser((await api<{ user: User }>('PATCH', '/me', { name })).user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label="Continue" onPress={save} busy={busy} disabled={!name.trim()} />
          <Button label="Use a different number" kind="plain" onPress={signOut} disabled={busy} />
        </>
      }>
      <Title>What’s your name?</Title>
      <Body>People you invite will see this.</Body>
      <Field label="Your name" value={name} onChangeText={setName} maxLength={60} autoComplete="name" autoFocus />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
