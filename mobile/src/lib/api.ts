import Constants from 'expo-constants';

// In development the API runs on the same computer as Metro, so reuse its
// address. That way a physical phone works without configuration.
const devHost = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost';
export const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost}:4000`;

export type User = { id: string; phone: string; name: string | null };
export type HomeSummary = { id: string; name: string; isOwner: number; memberCount: number };
export type Invitation = { id: string; homeName: string; invitedByName: string | null; invitedByPhone: string };
export type Chat = {
  relationshipId: string; userName: string | null; activeConversationId: string | null; noticeAccepted: boolean; finishedToday: boolean;
};
export type ChatView = {
  conversationId: string; status: 'active' | 'ended'; message: { id: string; text: string } | null; needsRetry: boolean;
};
export type ChatMessage = { id: string; role: 'agent' | 'family_member'; text: string; createdAt: number };
export type Fact = { id: string; subject: string; fact: string; status: 'current' | 'conflicting'; createdAt: number };
export type Person = {
  relationshipId: string; name: string | null; phone: string; type: string; sharing: boolean; lastChatAt: number | null;
  latestFact: { subject: string; fact: string } | null;
};
export type Updates = {
  sharing: boolean; facts: Fact[]; chats: { id: string; startedAt: number; seriousness: 'low' | 'medium' | 'high' }[];
};
export type CallSuggestion = {
  id: string; relationshipId: string; name: string; phone: string; seriousness: 'medium' | 'high'; reason: string; suggestion: string; createdAt: number;
};
export type Member = {
  id: string;
  name: string;
  phone: string;
  relationship: string | null;
  category: 'Family' | 'Friends' | null;
  status: 'pending' | 'accepted' | 'rejected';
  birthday: string | null;
  anniversary: string | null;
  isYou: boolean;
  invitedByYou: boolean;
  invitedByName: string | null;
  canEdit: boolean;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function request<T>(method: string, path: string, token?: string | null, body?: unknown, contentType = 'application/json'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE_URL + path, {
      method,
      headers: {
        'Content-Type': contentType,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : (body as BodyInit),
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong. Please try again.');
  return data as T;
}

export const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong. Please try again.';
