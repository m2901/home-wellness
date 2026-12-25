import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { messageOf, type Member } from '@/lib/api';
import { defaultCallingCode, toE164 } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { Button, Choices, ErrorText, Field, PhoneField, Screen } from '@/ui';

const RELATIONSHIPS = ['Father', 'Mother', 'Brother', 'Sister', 'Spouse', 'Child', 'Grandparent', 'Relative', 'Friend', 'Other'] as const;
const CATEGORIES = ['Family', 'Friends'] as const;
type Relationship = (typeof RELATIONSHIPS)[number];
type Category = (typeof CATEGORIES)[number];

export default function AddPerson() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState<Relationship | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [callingCode, setCallingCode] = useState(defaultCallingCode);
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function pickRelationship(value: Relationship) {
    setRelationship(value);
    // Suggest the obvious category; it stays editable.
    if (value !== 'Other') setCategory(value === 'Friend' ? 'Friends' : 'Family');
  }

  async function invite() {
    const phone = toE164(callingCode, number);
    if (!phone) return setError('Check the country code and phone number.');
    setBusy(true);
    setError(null);
    try {
      const { member } = await api<{ member: Member }>('POST', `/homes/${id}/members`, { name, phone, relationship, category });
      router.replace(`/home/${id}/member/${member.id}?added=1`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  const ready = name.trim() && relationship && category && number.trim();
  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Send invitation" onPress={invite} busy={busy} disabled={!ready} />
        </>
      }>
      <Field label="Their name" value={name} onChangeText={setName} maxLength={60} autoComplete="off" />
      <Choices label="They are your…" options={RELATIONSHIPS} value={relationship} onChange={pickRelationship} />
      <Choices label="Category" options={CATEGORIES} value={category} onChange={setCategory} />
      <PhoneField code={callingCode} number={number} onCode={setCallingCode} onNumber={setNumber} />
    </Screen>
  );
}
