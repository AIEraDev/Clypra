/**
 * Account Store (Release 5)
 *
 * Optional user authentication for syncing private creations.
 * The editor remains 100% usable without an account.
 */

import { create } from "zustand";
import { getApiBaseUrl, getApiHeaders } from "@/lib/api/apiUtils";

export interface AccountUser {
  id: number;
  username: string;
  email: string;
  isAdmin?: boolean;
  createdAt?: string;
}

interface PersistedAccountState {
  token: string | null;
  user: AccountUser | null;
}

const ACCOUNT_STORAGE_KEY = "clypra.account.v1";

function loadPersistedAccount(): PersistedAccountState {
  try {
    if (typeof localStorage === "undefined") {
      return { token: null, user: null };
    }
    const raw = localStorage.getItem(ACCOUNT_STORAGE_KEY);
    if (!raw) return { token: null, user: null };
    const parsed = JSON.parse(raw) as Partial<PersistedAccountState>;
    if (typeof parsed?.token === "string" && parsed.user && typeof parsed.user.id === "number") {
      return { token: parsed.token, user: parsed.user };
    }
  } catch {
    // Ignore corrupted storage
  }
  return { token: null, user: null };
}

function savePersistedAccount(state: PersistedAccountState): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (!state.token || !state.user) {
      localStorage.removeItem(ACCOUNT_STORAGE_KEY);
    } else {
      localStorage.setItem(ACCOUNT_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface AccountStore {
  token: string | null;
  user: AccountUser | null;
  loading: boolean;
  error: string | null;

  clearError: () => void;
  signUp: (input: { username: string; email: string; password: string }) => Promise<boolean>;
  signIn: (input: { email: string; password: string }) => Promise<boolean>;
  signOut: () => void;
  refreshSession: () => Promise<boolean>;
  requestRecovery: (email: string) => Promise<{ ok: boolean; message: string; recoveryToken?: string }>;
  confirmRecovery: (token: string, newPassword: string) => Promise<{ ok: boolean; message: string }>;
  deleteAccount: () => Promise<boolean>;
}

const initial = loadPersistedAccount();

export const useAccountStore = create<AccountStore>((set, get) => ({
  token: initial.token,
  user: initial.user,
  loading: false,
  error: null,

  clearError: () => set({ error: null }),

  signUp: async ({ username, email, password }) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/register`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({ username, email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token || !data?.user) {
        set({ loading: false, error: data?.error || "Registration failed" });
        return false;
      }
      const next = { token: String(data.token), user: data.user as AccountUser };
      savePersistedAccount(next);
      set({ ...next, loading: false, error: null });
      return true;
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "Network error during registration",
      });
      return false;
    }
  },

  signIn: async ({ email, password }) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/login`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token || !data?.user) {
        set({ loading: false, error: data?.error || "Invalid email or password" });
        return false;
      }
      const next = { token: String(data.token), user: data.user as AccountUser };
      savePersistedAccount(next);
      set({ ...next, loading: false, error: null });
      return true;
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "Network error during sign in",
      });
      return false;
    }
  },

  signOut: () => {
    savePersistedAccount({ token: null, user: null });
    set({ token: null, user: null, error: null, loading: false });
  },

  refreshSession: async () => {
    const { token } = get();
    if (!token) return false;
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/me`, {
        method: "GET",
        headers: {
          ...getApiHeaders(),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        if (res.status === 401) {
          savePersistedAccount({ token: null, user: null });
          set({ token: null, user: null });
        }
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (data?.user) {
        savePersistedAccount({ token, user: data.user as AccountUser });
        set({ user: data.user as AccountUser });
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  requestRecovery: async (email) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/recover/request`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      set({ loading: false, error: res.ok ? null : (data?.error || "Recovery request failed") });
      return {
        ok: res.ok,
        message: data?.message || data?.error || "Recovery request failed",
        recoveryToken: typeof data?.recoveryToken === "string" ? data.recoveryToken : undefined,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      set({ loading: false, error: msg });
      return { ok: false, message: msg };
    }
  },

  confirmRecovery: async (token, newPassword) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/recover/confirm`, {
        method: "POST",
        headers: getApiHeaders(),
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      set({ loading: false, error: res.ok ? null : (data?.error || "Password reset failed") });
      return {
        ok: res.ok,
        message: data?.message || data?.error || "Password reset failed",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      set({ loading: false, error: msg });
      return { ok: false, message: msg };
    }
  },

  deleteAccount: async () => {
    const { token } = get();
    if (!token) return false;
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/me`, {
        method: "DELETE",
        headers: {
          ...getApiHeaders(),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        set({ loading: false, error: data?.error || "Failed to delete account" });
        return false;
      }
      savePersistedAccount({ token: null, user: null });
      set({ token: null, user: null, loading: false, error: null });
      return true;
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "Network error during account deletion",
      });
      return false;
    }
  },
}));
