import { useState } from 'react';

import { messageOf, request, type User } from '@/lib/api';
import { defaultCallingCode, toE164 } from '@/lib/phone';
import { useSession } from '@/lib/session';
import { Body, Button, ErrorText, Field, Notice, PhoneField, Screen, Title } from '@/ui';

export default function SignIn() {
  const { signIn } = useSession();
  const [callingCode, setCallingCode] = useState(defaultCallingCode);
  const [number, setNumber] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function attempt(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const sendCode = () =>
    attempt(async () => {
      const phone = toE164(callingCode, number);
      if (!phone) throw new Error('Check the country code and phone number.');
      const res = await request<{ devCode?: string }>('POST', '/auth/code', null, { phone });
      setSentTo(phone);
      setDevCode(res.devCode ?? null);
      setCode('');
    });

  const verify = () =>
    attempt(async () => {
      const res = await request<{ token: string; user: User }>('POST', '/auth/verify', null, { phone: sentTo, code });
      await signIn(res.token, res.user);
    });

  if (sentTo) {
    return (
      <Screen
        footer={
          <>
            <Button label="Log in" onPress={verify} busy={busy} disabled={code.length !== 6} />
            <Button label="Send a new code" kind="plain" onPress={sendCode} disabled={busy} />
            <Button label="Change number" kind="plain" onPress={() => { setSentTo(null); setError(null); }} disabled={busy} />
          </>
        }>
        <Title>Enter your code</Title>
        <Body>We sent a 6-digit code to {sentTo}.</Body>
        {devCode ? <Notice>Development mode: no text was sent. Your code is {devCode}.</Notice> : null}
        <Field
          key="code"
          label="6-digit code"
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
          onSubmitEditing={() => { if (code.length === 6) verify(); }}
          inputMode="numeric"
          maxLength={6}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          autoFocus
        />
        <ErrorText>{error}</ErrorText>
      </Screen>
    );
  }

  return (
    <Screen footer={<Button label="Send code" onPress={sendCode} busy={busy} disabled={!number.trim()} />}>
      <Title>Your people, in one Home</Title>
      <Body>Log in or sign up with your phone number. We’ll text you a code.</Body>
      <PhoneField code={callingCode} number={number} onCode={setCallingCode} onNumber={setNumber} autoFocus />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
