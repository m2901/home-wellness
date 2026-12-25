import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';

import type { AudioSource } from 'expo-audio';
import { Platform } from 'react-native';

import { ApiError, BASE_URL, messageOf, request, type User } from './api';
import { loadToken, saveToken } from './storage';

type Session = {
  status: 'loading' | 'offline' | 'ready';
  error: string | null;
  user: User | null;
  retry: () => void;
  signIn: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (user: User) => void;
  /** Authenticated API call. An expired session returns the user to login. */
  api: <T>(method: string, path: string, body?: unknown) => Promise<T>;
  /** Sends a recording. */
  upload: <T>(path: string, data: BodyInit, type: string) => Promise<T>;
  /** Something the audio player can play. */
  fetchAudio: (path: string) => Promise<AudioSource>;
};

const SessionContext = createContext<Session | null>(null);

export function useSession() {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession needs a SessionProvider');
  return value;
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<Session['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [attempt, setAttempt] = useState(0);

  const clear = useCallback(async () => {
    setToken(null);
    setUser(null);
    await saveToken(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const stored = await loadToken();
        if (stored) {
          const me = await request<{ user: User }>('GET', '/me', stored);
          if (!active) return;
          setToken(stored);
          setUser(me.user);
        }
        if (active) setStatus('ready');
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          await clear();
          setStatus('ready');
        } else {
          setError(messageOf(err));
          setStatus('offline');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [attempt, clear]);

  const api = useCallback(
    async <T,>(method: string, path: string, body?: unknown, contentType?: string): Promise<T> => {
      try {
        return await request<T>(method, path, token, body, contentType);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) await clear();
        throw err;
      }
    },
    [token, clear],
  );

  const upload = useCallback(
    <T,>(path: string, data: BodyInit, type: string) => (api as <R>(m: string, p: string, b: unknown, t: string) => Promise<R>)<T>('POST', path, data, type),
    [api],
  );
  const fetchAudio = useCallback(
    async (path: string): Promise<AudioSource> => {
      const headers = { Authorization: `Bearer ${token}` };
      if (Platform.OS !== 'web') return { uri: BASE_URL + path, headers };
      const res = await fetch(BASE_URL + path, { headers }); // browsers can't send headers with <audio>
      if (!res.ok) throw new ApiError(res.status, 'Sound isn’t available.');
      return { uri: URL.createObjectURL(await res.blob()) };
    },
    [token],
  );

  const value = useMemo<Session>(
    () => ({
      status,
      error,
      user,
      api,
      upload,
      fetchAudio,
      setUser,
      retry: () => {
        setStatus('loading');
        setAttempt((n) => n + 1);
      },
      signIn: async (newToken, newUser) => {
        await saveToken(newToken);
        setToken(newToken);
        setUser(newUser);
      },
      signOut: async () => {
        // Log out on this device even if the server can't be reached.
        await request('POST', '/auth/logout', token).catch(() => {});
        await clear();
      },
    }),
    [status, error, user, api, upload, fetchAudio, token, clear],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}
