import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const TOKEN = 'session-token';

export async function loadItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

export async function saveItem(key: string, value: string | null) {
  if (Platform.OS === 'web') {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } else if (value) {
    await SecureStore.setItemAsync(key, value);
  } else {
    await SecureStore.deleteItemAsync(key);
  }
}

export const loadToken = () => loadItem(TOKEN);
export const saveToken = (token: string | null) => saveItem(TOKEN, token);
