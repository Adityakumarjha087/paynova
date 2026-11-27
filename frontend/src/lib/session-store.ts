"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Audiences: the PayNova app ("psp"), each bank portal ("bank:AURB") and the staff console. */
export type Audience = "psp" | "staff" | `bank:${string}`;

export interface TokenPair {
  access_token: string;
  refresh_token: string;
}

interface SessionState {
  sessions: Partial<Record<Audience, TokenPair>>;
  deviceId: string | null;
  setSession: (aud: Audience, t: TokenPair) => void;
  clear: (aud: Audience) => void;
  ensureDeviceId: () => string;
}

function randomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return "web-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const useSessions = create<SessionState>()(
  persist(
    (set, get) => ({
      sessions: {},
      deviceId: null,
      setSession: (aud, t) =>
        set((s) => ({
          sessions: { ...s.sessions, [aud]: { access_token: t.access_token, refresh_token: t.refresh_token } },
        })),
      clear: (aud) =>
        set((s) => {
          const next = { ...s.sessions };
          delete next[aud];
          return { sessions: next };
        }),
      ensureDeviceId: () => {
        const existing = get().deviceId;
        if (existing) return existing;
        const id = randomId();
        set({ deviceId: id });
        return id;
      },
    }),
    { name: "paynova-sessions" },
  ),
);

export function useSession(aud: Audience): TokenPair | undefined {
  return useSessions((s) => s.sessions[aud]);
}
