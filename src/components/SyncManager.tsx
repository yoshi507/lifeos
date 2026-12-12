"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useLifeStore } from "@/store/useLifeStore";
import { syncNow, isApplyingRemoteState, useSyncStatus } from "@/lib/sync";

/**
 * Keeps local data and Supabase in sync while signed in:
 * - one sync on sign-in / app load,
 * - a debounced sync a few seconds after any local change,
 * - a sync when the device comes back online.
 * Renders nothing; status lives in useSyncStatus (shown in Settings).
 */
export function SyncManager() {
  const { user, isSupabaseConfigured } = useAuth();
  const userId = user?.id ?? null;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    if (!userId) {
      useSyncStatus.getState().setStatus({
        state: "signed-out",
        message: "Sign in to sync.",
      });
      return;
    }

    void syncNow();

    const schedule = () => {
      if (isApplyingRemoteState()) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void syncNow(), 3000);
    };

    const unsubscribe = useLifeStore.subscribe(schedule);
    const onOnline = () => void syncNow();
    window.addEventListener("online", onOnline);

    return () => {
      unsubscribe();
      window.removeEventListener("online", onOnline);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [userId, isSupabaseConfigured]);

  return null;
}
