import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import {
  clearCloudLink,
  countOpenCloudConflicts,
  createCloudLink,
  getCloudLink,
  readLocalCounts,
  type CloudLink,
  type LocalCounts,
} from "@/data/cloudRepository";
import { currentCloudUser, signInToCloud, signOutOfCloud, signUpToCloud, type AuthResult, type CloudUser } from "./auth";
import { getSupabase } from "./client";
import { CONFIG_PROBLEM_TEXT, getCloudConfig } from "./config";
import { blockerFor, cloudStatus, type CloudStatus, type NetworkInfo } from "./eligibility";
import { countPendingChanges, runCloudSync, type CloudSyncOutcome } from "./engine";
import { readNetwork, watchNetwork } from "./network";
import { cloudPrefsStore, DEFAULT_PREFS, type CloudPrefs } from "./prefs";
import { runWithRetry } from "./retry";
import { createSupabaseApi } from "./supabaseApi";
import type { CloudCounts } from "./types";

// Everything the Cloud Sync screen needs, and the automatic triggers (app opens, app returns to the foreground, internet
// comes back, sign-in finished). It lives inside the unlocked app shell, so cloud sync never runs while the PIN lock is
// showing. Cloud problems never block the rest of CADEM: every call here is separate from the local screens.

export type LinkPreview = { workspaceId: string; local: LocalCounts; cloud: CloudCounts };

type Snapshot = {
  configured: boolean;
  configProblem: string | null;
  user: CloudUser | null;
  link: CloudLink | null;
  prefs: CloudPrefs;
  network: NetworkInfo;
  pending: number;
  openConflicts: number;
};

type CloudContext = Snapshot & {
  ready: boolean;
  status: CloudStatus;
  syncing: boolean;
  progress: string | null;
  lastOutcome: CloudSyncOutcome | null;
  refresh: () => Promise<void>;
  syncNow: () => Promise<void>;
  cancelSync: () => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  setWifiOnly: (wifiOnly: boolean) => Promise<void>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  previewLink: () => Promise<{ ok: true; preview: LinkPreview } | { ok: false; message: string }>;
  confirmLink: (workspaceId: string) => Promise<{ ok: boolean; message: string | null }>;
  unlink: () => Promise<void>;
};

const INITIAL: Snapshot = {
  configured: false,
  configProblem: null,
  user: null,
  link: null,
  prefs: DEFAULT_PREFS,
  network: { kind: "other", internet: null },
  pending: 0,
  openConflicts: 0,
};

const Ctx = createContext<CloudContext | null>(null);

export function useCloud(): CloudContext {
  const value = useContext(Ctx);
  if (!value) throw new Error("useCloud must be used inside CloudProvider");
  return value;
}

const AUTO_MIN_GAP_MS = 8000;

export function CloudProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot>(INITIAL);
  const [ready, setReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<CloudSyncOutcome | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const busy = useRef(false);
  const cancelled = useRef(false);
  const lastAuto = useRef(0);

  // Reads everything from its real source (secure store, session, database, network). Never trusts a remembered copy.
  const load = useCallback(async (): Promise<Snapshot> => {
    const config = getCloudConfig();
    const prefs = await cloudPrefsStore.load().catch(() => DEFAULT_PREFS);
    const user = config.ok ? await currentCloudUser() : null;
    const link = await getCloudLink().catch(() => null);
    const network = await readNetwork(config.ok ? config.config.url : null, config.ok ? config.config.key : null);
    const [pending, openConflicts] = link
      ? await Promise.all([countPendingChanges(link.workspaceId).catch(() => 0), countOpenCloudConflicts(link.workspaceId).catch(() => 0)])
      : [0, 0];
    return { configured: config.ok, configProblem: config.ok ? null : CONFIG_PROBLEM_TEXT[config.reason], user, link, prefs, network, pending, openConflicts };
  }, []);

  const refresh = useCallback(async () => {
    setSnapshot(await load());
    setReady(true);
  }, [load]);

  const runSync = useCallback(
    async (manual: boolean) => {
      if (busy.current) return;
      const fresh = await load();
      setSnapshot(fresh);
      const user = authExpired ? null : fresh.user;
      const blocked = blockerFor({
        configured: fresh.configured,
        enabled: fresh.prefs.enabled,
        linked: fresh.link !== null,
        signedInUserId: user?.id ?? null,
        linkedUserId: fresh.link?.userId ?? null,
        network: fresh.network,
        wifiOnly: fresh.prefs.wifiOnly,
      });
      if (blocked !== null || !fresh.link) return;
      const supabase = getSupabase();
      if (!supabase) return;
      if (!manual && Date.now() - lastAuto.current < AUTO_MIN_GAP_MS) return;
      lastAuto.current = Date.now();

      busy.current = true;
      cancelled.current = false;
      setSyncing(true);
      setProgress(null);
      try {
        const api = createSupabaseApi(supabase);
        const outcome = await runWithRetry(() => runCloudSync({ api, onProgress: setProgress }), { shouldStop: () => cancelled.current });
        setLastOutcome(outcome);
        if (outcome.errorCode === "auth") setAuthExpired(true);
      } finally {
        busy.current = false;
        setSyncing(false);
        setProgress(null);
        setSnapshot(await load());
      }
    },
    [load, authExpired],
  );

  // First load.
  useEffect(() => {
    let alive = true;
    (async () => {
      setSnapshot(await load());
      if (alive) setReady(true);
      void runSync(false);
    })().catch(() => setReady(true));
    return () => {
      alive = false;
    };
    // Runs once when the unlocked app starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The app comes back to the foreground, or the connection changes.
  useEffect(() => {
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void runSync(false);
    });
    const stopNetwork = watchNetwork(() => void runSync(false));
    return () => {
      appState.remove();
      stopNetwork();
    };
  }, [runSync]);

  // Keep the Supabase client's own token refresh in step with the app being visible (the documented React Native pattern).
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    void supabase.auth.startAutoRefresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void supabase.auth.startAutoRefresh();
      else void supabase.auth.stopAutoRefresh();
    });
    return () => {
      sub.remove();
      void supabase.auth.stopAutoRefresh();
    };
  }, []);

  const value: CloudContext = {
    ...snapshot,
    user: authExpired ? null : snapshot.user,
    ready,
    syncing,
    progress,
    lastOutcome,
    status: cloudStatus({
      configured: snapshot.configured,
      enabled: snapshot.prefs.enabled,
      linked: snapshot.link !== null,
      signedInUserId: authExpired ? null : (snapshot.user?.id ?? null),
      linkedUserId: snapshot.link?.userId ?? null,
      network: snapshot.network,
      wifiOnly: snapshot.prefs.wifiOnly,
      syncing,
      openConflicts: snapshot.openConflicts,
      pending: snapshot.pending,
      lastRunFailed: lastOutcome?.status === "failed" || (snapshot.link?.lastError ?? null) !== null,
      everSynced: snapshot.link?.lastSyncedAt != null,
    }),
    refresh,
    syncNow: () => runSync(true),
    cancelSync: () => {
      cancelled.current = true;
    },
    setEnabled: async (enabled) => {
      await cloudPrefsStore.save({ ...snapshot.prefs, enabled });
      await refresh();
      if (enabled) void runSync(true);
    },
    setWifiOnly: async (wifiOnly) => {
      await cloudPrefsStore.save({ ...snapshot.prefs, wifiOnly });
      await refresh();
    },
    signIn: async (email, password) => {
      const result = await signInToCloud(email, password);
      if (result.ok) {
        setAuthExpired(false);
        await refresh();
        void runSync(true);
      }
      return result;
    },
    signUp: async (email, password) => {
      const result = await signUpToCloud(email, password);
      if (result.ok && result.user) {
        setAuthExpired(false);
        await refresh();
      }
      return result;
    },
    signOut: async () => {
      // Only the session ends. Records, pending changes and the link stay as they are.
      await signOutOfCloud();
      setAuthExpired(false);
      await refresh();
    },
    previewLink: async () => {
      const supabase = getSupabase();
      const user = await currentCloudUser();
      if (!supabase || !user) return { ok: false, message: "Sign in first." };
      try {
        const api = createSupabaseApi(supabase);
        const workspaceId = await api.ensureWorkspace();
        const [cloud, local] = await Promise.all([api.summary(workspaceId), readLocalCounts()]);
        return { ok: true, preview: { workspaceId, local, cloud } };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "Could not reach the cloud." };
      }
    },
    confirmLink: async (workspaceId) => {
      const user = await currentCloudUser();
      if (!user) return { ok: false, message: "Sign in first." };
      try {
        await createCloudLink(user.id, workspaceId);
      } catch {
        return { ok: false, message: "This phone is already linked to a cloud account." };
      }
      await refresh();
      void runSync(true);
      return { ok: true, message: null };
    },
    unlink: async () => {
      await clearCloudLink();
      setLastOutcome(null);
      await refresh();
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
