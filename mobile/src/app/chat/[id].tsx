import {
  requestRecordingPermissionsAsync, RecordingPresets, setAudioModeAsync, useAudioPlayer, useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { ApiError, messageOf, type Chat, type ChatMessage, type ChatView } from '@/lib/api';
import { loadLanguage, saveLanguage, type Language } from '@/lib/language';
import { readRecording } from '@/lib/recording';
import { useSession } from '@/lib/session';
import { Body, Button, Choices, colors, ErrorText, Field, Screen, Title } from '@/ui';

const MAX_SECONDS = 28; // speech-to-text takes at most 30
/** Quieter than this (in dB) counts as silence. */
const AUDIBLE = -40;
const LANGUAGES = { 'हिन्दी': 'hi', Hinglish: 'hi-Latn' } as const;
const RECORDING = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, isMeteringEnabled: true };
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

type Notice = { version: number; accepted: boolean; points: string[] };
type Bubble = Pick<ChatMessage, 'id' | 'role' | 'text'>;

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, upload, fetchAudio } = useSession();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<Language | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [showNotice, setShowNotice] = useState(false);
  const [chat, setChat] = useState<ChatView | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [closed, setClosed] = useState<string | null>(null); // why no chat is possible today
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);

  const player = useAudioPlayer(null);
  const play = useCallback(async (conversationId: string, messageId: string) => {
    try {
      player.replace(await fetchAudio(`/conversations/${conversationId}/messages/${messageId}/audio`));
      player.play();
    } catch {
      // The question is on screen, and Listen can be pressed again.
    }
  }, [player, fetchAudio]);

  const begin = useCallback(async (lang: Language) => {
    try {
      const started = await api<ChatView>('POST', `/chats/${id}/start`, { language: lang });
      const { messages } = await api<{ messages: ChatMessage[] }>('GET', `/conversations/${started.conversationId}`);
      setChat(started);
      setBubbles(messages);
      if (started.message) play(started.conversationId, started.message.id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) setClosed(err.message);
      else throw err;
    }
  }, [api, id, play]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const lang = await loadLanguage();
        const { chats } = await api<{ chats: Chat[] }>('GET', '/chats');
        const found = chats.find((c) => c.relationshipId === id);
        if (!found) throw new Error('Chat not found.');
        const n = await api<Notice>('GET', `/chats/${id}/notice?language=${lang}`);
        if (!active) return;
        setName(found.userName ?? 'Your relative');
        setLanguage(lang);
        setNotice(n);
        if (n.accepted) await begin(lang);
      } catch (err) {
        if (active) setError(messageOf(err));
      }
    })();
    return () => { active = false; };
  }, [api, id, begin]);

  /** Runs one action at a time and shows its error. */
  async function run(action: () => Promise<void>) {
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

  const pickLanguage = (label: keyof typeof LANGUAGES) => run(async () => {
    const lang = LANGUAGES[label];
    setNotice(await api<Notice>('GET', `/chats/${id}/notice?language=${lang}`));
    setLanguage(lang);
    await saveLanguage(lang);
  });
  const agree = () => run(async () => {
    await api('POST', `/chats/${id}/notice`, { version: notice!.version });
    setNotice({ ...notice!, accepted: true });
    await begin(language!);
  });
  const stopSharing = () => run(async () => {
    await api('DELETE', `/chats/${id}/notice`);
    router.dismissTo('/');
  });

  /** Shows the reply to an answer, spoken or typed. */
  async function show(view: ChatView) {
    const { messages } = await api<{ messages: ChatMessage[] }>('GET', `/conversations/${view.conversationId}`);
    setBubbles(messages);
    setChat(view);
    if (view.message) play(view.conversationId, view.message.id);
  }

  // One id per answer, reused if the same answer has to be sent again.
  const pending = useRef<{ key: string; id: string } | null>(null);
  const idFor = (key: string) => {
    if (pending.current?.key !== key) pending.current = { key, id: newId() };
    return pending.current.id;
  };

  const sendText = () => run(async () => {
    const answer = text.trim();
    await show(await api<ChatView>('POST', `/conversations/${chat!.conversationId}/answers`, { text: answer, clientId: idFor(`${chat!.message?.id}:${answer}`) }));
    setText('');
  });
  const retry = () => run(async () => show(await api<ChatView>('POST', `/conversations/${chat!.conversationId}/retry`)));

  // --- Recording ---
  const recorder = useAudioRecorder(RECORDING);
  const state = useAudioRecorderState(recorder, 200);
  const [recording, setRecording] = useState(false);
  const loud = useRef(0); // volume readings with a voice in them
  useEffect(() => {
    if (recording && (state.metering ?? -160) > AUDIBLE) loud.current++;
  }, [recording, state]);

  const startRecording = () => run(async () => {
    player.pause();
    const { granted } = await requestRecordingPermissionsAsync();
    if (!granted) throw new Error('The microphone is off for this app. Allow it in your settings, or type your answer.');
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    loud.current = 0;
    recorder.record();
    setRecording(true);
  });
  const stopRecording = () => run(async () => {
    setRecording(false);
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    // Speech-to-text turns silence into "haan" (yes), so nothing is sent unless a voice was measured.
    if (loud.current < 2) throw new Error('We couldn’t hear anything. Hold the phone closer and try again.');
    if (!recorder.uri) throw new Error('The recording didn’t work. Please try again.');
    const { data, type } = await readRecording(recorder.uri);
    await show(await upload<ChatView>(`/conversations/${chat!.conversationId}/voice-answers?clientId=${newId()}`, data, type));
  });
  const seconds = Math.floor(state.durationMillis / 1000);
  const timeUp = recording && seconds >= MAX_SECONDS;
  useEffect(() => {
    if (timeUp) stopRecording();
    // Only when the time runs out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp]);

  // --- Screens ---
  const header = <Stack.Screen options={{ title: name ? `For ${name}` : '' }} />;
  if (!notice || !language) {
    return <Screen>{header}{error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={colors.primary} />}</Screen>;
  }

  if (!notice.accepted || showNotice) {
    return (
      <Screen
        footer={
          <>
            <ErrorText>{error}</ErrorText>
            {notice.accepted ? (
              <>
                <Button label="Back to chat" onPress={() => setShowNotice(false)} disabled={busy} />
                <Button label={`Stop sharing with ${name}`} kind="plain" onPress={stopSharing} busy={busy} />
              </>
            ) : (
              <>
                <Button label="I agree" onPress={agree} busy={busy} />
                <Button label="Not now" kind="plain" onPress={() => router.dismissTo('/')} disabled={busy} />
              </>
            )}
          </>
        }>
        {header}
        <Title>{notice.accepted ? `What ${name} can see` : 'Before you start'}</Title>
        {notice.accepted ? null : (
          <Choices
            label="Language"
            options={Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]}
            value={language === 'hi' ? 'हिन्दी' : 'Hinglish'}
            onChange={pickLanguage}
          />
        )}
        {notice.points.map((point) => (
          <View key={point} style={s.point}>
            <Text style={s.bullet}>•</Text>
            <Text style={s.pointText}>{point}</Text>
          </View>
        ))}
      </Screen>
    );
  }

  const canAnswer = chat?.status === 'active' && !chat.needsRetry;
  let controls;
  if (closed || chat?.status === 'ended') {
    controls = <Button label="Done" onPress={() => router.dismissTo('/')} />;
  } else if (chat?.needsRetry) {
    controls = (
      <>
        <Body>Your answer is saved, but we couldn’t reply yet. Wait a minute, then try again.</Body>
        <Button label="Try again" onPress={retry} busy={busy} />
      </>
    );
  } else if (canAnswer && recording) {
    controls = <Button label={`Send answer (${Math.max(0, MAX_SECONDS - seconds)}s left)`} icon="stop" kind="danger" onPress={stopRecording} />;
  } else if (canAnswer && typing) {
    controls = (
      <>
        <Field label="Your answer" value={text} onChangeText={setText} maxLength={3000} autoFocus onSubmitEditing={() => { if (text.trim() && !busy) sendText(); }} />
        <Button label="Send" onPress={sendText} busy={busy} disabled={!text.trim()} />
        <Button label="Speak instead" kind="plain" onPress={() => setTyping(false)} disabled={busy} />
      </>
    );
  } else if (canAnswer) {
    controls = (
      <>
        <Button label={busy ? 'Thinking' : 'Press to speak'} icon="mic" big onPress={startRecording} busy={busy} />
        <Button label="Type instead" kind="plain" onPress={() => setTyping(true)} disabled={busy} />
      </>
    );
  }

  return (
    <Screen
      scrollRef={scroll}
      onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
      footer={<><ErrorText>{error}</ErrorText>{controls}</>}>
      {header}
      <Pressable accessibilityRole="button" onPress={() => setShowNotice(true)} disabled={busy || recording} hitSlop={10}>
        <Text style={s.link}>What {name} can see</Text>
      </Pressable>
      {!chat && !closed && !error ? <ActivityIndicator color={colors.primary} /> : null}
      {bubbles.map((b) => (
        <View key={b.id} style={[s.bubble, b.role === 'agent' ? s.agent : s.mine]}>
          <Text style={[s.bubbleText, b.role !== 'agent' && { color: '#fff' }]}>{b.text}</Text>
          {b.role === 'agent' && chat ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Listen: ${b.text}`} hitSlop={10} disabled={recording} onPress={() => play(chat.conversationId, b.id)}>
              <Text style={s.link}>Listen</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {closed ? <Body>{closed}</Body> : null}
    </Screen>
  );
}

const s = StyleSheet.create({
  point: { flexDirection: 'row', gap: 10 },
  bullet: { fontSize: 17, lineHeight: 26, color: colors.primary },
  pointText: { flex: 1, fontSize: 17, lineHeight: 26, color: colors.ink },
  link: { color: colors.primary, fontSize: 16, fontWeight: '600' },
  bubble: { maxWidth: '85%', borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  agent: { backgroundColor: colors.card, alignSelf: 'flex-start', borderBottomLeftRadius: 4 },
  mine: { backgroundColor: colors.primary, alignSelf: 'flex-end', borderBottomRightRadius: 4 },
  bubbleText: { fontSize: 19, lineHeight: 27, color: colors.ink },
});
