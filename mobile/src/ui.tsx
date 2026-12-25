import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type PropsWithChildren, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type ScrollViewInstance, type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { emptyDate, type DateParts } from '@/lib/dates';

export const colors = {
  bg: '#F3F6F4',
  card: '#FFFFFF',
  ink: '#17302A',
  muted: '#566B64',
  line: '#D5DFDA',
  primary: '#1D6650',
  tint: '#DDECE5',
  notice: '#FFF1CF',
  noticeInk: '#6B4A00',
  error: '#A8321F',
};

export function Screen({ children, footer, scrollRef, onContentSizeChange }: PropsWithChildren<{
  footer?: ReactNode; scrollRef?: Ref<ScrollViewInstance>; onContentSizeChange?: () => void;
}>) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={insets.top + 44}>
      <ScrollView ref={scrollRef} onContentSizeChange={onContentSizeChange} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer ? <View style={[s.footer, { paddingBottom: insets.bottom + 16 }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

export const Title = ({ children }: PropsWithChildren) => <Text accessibilityRole="header" style={s.title}>{children}</Text>;
export const Heading = ({ children }: PropsWithChildren) => <Text accessibilityRole="header" style={s.heading}>{children}</Text>;
export const Body = ({ children }: PropsWithChildren) => <Text style={s.body}>{children}</Text>;
export const Card = ({ children }: PropsWithChildren) => <View style={s.card}>{children}</View>;
export const Notice = ({ children }: PropsWithChildren) => <Text style={s.notice}>{children}</Text>;

export const ErrorText = ({ children }: { children: string | null }) =>
  children ? <Text accessibilityRole="alert" style={s.error}>{children}</Text> : null;

export function Button({ label, onPress, kind = 'primary', busy, disabled, icon, big }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'plain' | 'danger'; busy?: boolean; disabled?: boolean;
  icon?: 'mic' | 'stop' | 'call'; big?: boolean;
}) {
  const off = busy || disabled;
  const ink = kind === 'primary' || kind === 'danger' ? '#fff' : colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [s.button, s[kind], big && s.big, pressed && { opacity: 0.75 }, off && { opacity: 0.5 }]}>
      {busy
        ? <ActivityIndicator color={ink} />
        : (
          <>
            {icon ? <Ionicons name={icon} size={big ? 28 : 20} color={ink} /> : null}
            <Text style={[s.buttonText, { color: ink }, big && { fontSize: 20 }]}>{label}</Text>
          </>
        )}
    </Pressable>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[s.field, style]}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#75857F"
        {...props}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[s.input, focused && { borderColor: colors.primary }]}
      />
    </View>
  );
}

export function Choices<T extends string>({ label, options, value, onChange }: {
  label: string; options: readonly T[]; value: T | null; onChange: (value: T) => void;
}) {
  return (
    <View style={s.field} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text style={s.label}>{label}</Text>
      <View style={s.chips}>
        {options.map((option) => {
          const on = option === value;
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={option}
              accessibilityState={{ checked: on }}
              onPress={() => onChange(option)}
              style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && { color: '#fff' }]}>{option}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function DateField({ label, value, onChange }: { label: string; value: DateParts; onChange: (v: DateParts) => void }) {
  const set = (key: keyof DateParts) => (text: string) => onChange({ ...value, [key]: text.replace(/\D/g, '') });
  const filled = value.day || value.month || value.year;
  return (
    <Card>
      <View style={s.row}>
        <Text style={[s.heading, { flex: 1 }]}>{label}</Text>
        {filled ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={12} onPress={() => onChange(emptyDate)}>
            <Text style={s.link}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={s.row}>
        <Field label="Day" accessibilityLabel={`${label}: day`} placeholder="DD" value={value.day} onChangeText={set('day')} maxLength={2} inputMode="numeric" style={{ flex: 1 }} />
        <Field label="Month" accessibilityLabel={`${label}: month`} placeholder="MM" value={value.month} onChangeText={set('month')} maxLength={2} inputMode="numeric" style={{ flex: 1 }} />
        <Field label="Year (optional)" accessibilityLabel={`${label}: year, optional`} placeholder="YYYY" value={value.year} onChangeText={set('year')} maxLength={4} inputMode="numeric" style={{ flex: 1.7 }} />
      </View>
    </Card>
  );
}

export function PhoneField({ code, number, onCode, onNumber, autoFocus }: {
  code: string; number: string; onCode: (v: string) => void; onNumber: (v: string) => void; autoFocus?: boolean;
}) {
  return (
    <View style={s.row}>
      <Field label="Code" value={code} onChangeText={(t) => onCode('+' + t.replace(/\D/g, ''))} maxLength={4} inputMode="tel" style={{ width: 84 }} />
      <Field label="Phone number" value={number} onChangeText={onNumber} inputMode="tel" autoComplete="tel-national" autoFocus={autoFocus} style={{ flex: 1 }} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 16, width: '100%', maxWidth: 560, alignSelf: 'center' },
  footer: { paddingHorizontal: 20, paddingTop: 12, gap: 8, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { fontSize: 30, lineHeight: 36, fontWeight: '700', color: colors.ink },
  heading: { fontSize: 18, fontWeight: '600', color: colors.ink },
  body: { fontSize: 16, lineHeight: 23, color: colors.muted },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: 16, gap: 12 },
  notice: { backgroundColor: colors.notice, color: colors.noticeInk, padding: 12, borderRadius: 10, fontSize: 15, overflow: 'hidden' },
  error: { color: colors.error, fontSize: 15, lineHeight: 21 },
  big: { minHeight: 72, borderRadius: 36 },
  danger: { backgroundColor: colors.error },
  button: { flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.tint },
  plain: { backgroundColor: 'transparent' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: colors.muted },
  input: {
    minHeight: 50, width: '100%', borderWidth: 1.5, borderColor: colors.line, borderRadius: 10,
    paddingHorizontal: 12, fontSize: 17, color: colors.ink, backgroundColor: colors.card,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 22, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 15, color: colors.ink },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  link: { color: colors.primary, fontSize: 15, fontWeight: '600' },
});
