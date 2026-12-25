import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { messageOf, type Member } from '@/lib/api';
import { emptyDate, fromParts, toParts } from '@/lib/dates';
import { useSession } from '@/lib/session';
import { Body, Button, colors, DateField, ErrorText, Screen, Title } from '@/ui';

export default function MemberDates() {
  const { id, memberId, added } = useLocalSearchParams<{ id: string; memberId: string; added?: string }>();
  const { api } = useSession();
  const [member, setMember] = useState<Member | null>(null);
  const [birthday, setBirthday] = useState(emptyDate);
  const [anniversary, setAnniversary] = useState(emptyDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api<{ members: Member[] }>('GET', `/homes/${id}`).then(
      ({ members }) => {
        if (!active) return;
        const found = members.find((m) => m.id === memberId);
        if (!found) return setError('Person not found.');
        setMember(found);
        setBirthday(toParts(found.birthday));
        setAnniversary(toParts(found.anniversary));
      },
      (err) => { if (active) setError(messageOf(err)); },
    );
    return () => { active = false; };
  }, [api, id, memberId]);

  const done = () => router.dismissTo(`/home/${id}`);

  async function save() {
    const dates = { birthday: fromParts(birthday), anniversary: fromParts(anniversary) };
    if (dates.birthday === undefined) return setError('Check the birthday. It needs a real day and month, not in the future.');
    if (dates.anniversary === undefined) return setError('Check the anniversary. It needs a real day and month, not in the future.');
    setBusy(true);
    setError(null);
    try {
      await api('PATCH', `/homes/${id}/members/${memberId}`, dates);
      done();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Save" onPress={save} busy={busy} disabled={!member} />
          {added ? <Button label="Skip for now" kind="plain" onPress={done} disabled={busy} /> : null}
        </>
      }>
      {!member && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {member ? (
        <>
          <Title>{member.isYou ? 'Your dates' : member.name}</Title>
          {added ? <Body>{member.name} is invited to join. Add their dates while you’re here.</Body> : null}
          <DateField label="Birthday" value={birthday} onChange={setBirthday} />
          <DateField label="Anniversary, if they have one" value={anniversary} onChange={setAnniversary} />
        </>
      ) : null}
    </Screen>
  );
}
