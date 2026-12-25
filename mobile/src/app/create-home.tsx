import { router } from 'expo-router';
import { useState } from 'react';

import { messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Body, Button, ErrorText, Field, Screen } from '@/ui';

export default function CreateHome() {
  const { api } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const { home } = await api<{ home: { id: string } }>('POST', '/homes', { name });
      router.replace(`/home/${home.id}`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Screen footer={<Button label="Create Home" onPress={create} busy={busy} disabled={!name.trim()} />}>
      <Body>Everyone you invite will see this name.</Body>
      <Field label="Home name" placeholder="e.g. Mum and Dad’s" value={name} onChangeText={setName} maxLength={60} autoFocus />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
