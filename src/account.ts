import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getLanguage, t } from "./i18n";
import type { Chart, ChartPack } from "./lib";

export type Profile = {
  avatarUrl: string | null;
  bannerPositionY?: number;
  bio?: string | null;
  customSlug?: string | null;
  discordUsername: string | null;
  displayName: string | null;
  followedByViewer?: boolean;
  followerCount?: number;
  followingCount?: number;
  headerColor?: string | null;
  isAdmin?: boolean;
  isOwnProfile?: boolean;
  profileUrl?: string | null;
  publicSlug?: string | null;
  socialLinks?: Record<string, string> | null;
};

export type PublicProfile = {
  bannerUrl?: string | null;
  charts: Chart[];
  packs: ChartPack[];
  profile: Profile;
};

export type OwnAccount = {
  likedCharts?: Chart[];
  profile: Profile;
  savedCharts?: Chart[];
  userId: string;
};

/** Whether the installed charts are safe in the account. */
export type BackupState = "saved" | "saving" | "failed";

export type AccountStatus = "loading" | "signed-out" | "signing-in" | "signed-in" | "unavailable";

const isDesktop = () => "__TAURI_INTERNALS__" in window;
const RETRY_DELAY = 60 * 1000;
const AUTO_SAVE_KEY = "unchartable:save-to-account";
const handledKey = (userId: string) => `unchartable:account-handled:${userId}`;

/** The last part of a site profile link ("/profile/user/u-123" becomes "u-123"). */
export function profileSlug(profileUrl: string | null | undefined) {
  const match = /^\/profile\/user\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,63})\/?$/.exec(profileUrl ?? "");
  return match ? match[1] : null;
}

/** Installed charts that still have to be saved: neither saved nor dealt with before. */
export function chartsToSave(installed: Iterable<string>, saved: Set<string>, handled: Set<string>) {
  return [...new Set(installed)].filter((id) => !saved.has(id) && !handled.has(id));
}

function readHandled(userId: string) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(handledKey(userId)) || "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set<string>();
  }
}

function rememberHandled(userId: string, ids: Iterable<string>) {
  const handled = readHandled(userId);
  for (const id of ids) handled.add(id);
  localStorage.setItem(handledKey(userId), JSON.stringify([...handled]));
}

const profiles = new Map<string, PublicProfile>();

/** A profile seen before in this session, shown while the current one loads. */
export function cachedProfile(slug: string | null) {
  return (slug && profiles.get(slug)) || null;
}

export async function fetchProfile(slug: string) {
  const profile = await requestProfile(slug);
  profiles.set(slug, profile);
  return profile;
}

async function requestProfile(slug: string) {
  if (isDesktop()) return invoke<PublicProfile>("fetch_profile", { slug });
  const response = await fetch(`/api/profiles/${encodeURIComponent(slug)}`);
  if (!response.ok) throw new Error(`UNCHARTABLE returned ${response.status}.`);
  return response.json() as Promise<PublicProfile>;
}

export type Account = ReturnType<typeof useAccount>;

/**
 * The signed-in person and their saved charts. While `installed` changes, new
 * charts are added to the account; nothing is removed from it unless they ask.
 * `installed` is null until the library has been read.
 */
export function useAccount(installed: Set<string> | null, onMessage: (message: string) => void) {
  const [status, setStatus] = useState<AccountStatus>(() => (isDesktop() ? "loading" : "signed-out"));
  const [own, setOwn] = useState<OwnAccount | null>(null);
  const [saved, setSaved] = useState<Set<string> | null>(null);
  const [autoSave, setAutoSaveState] = useState(() => localStorage.getItem(AUTO_SAVE_KEY) !== "off");
  const [backup, setBackup] = useState<BackupState>("saved");
  const [retry, setRetry] = useState(0);
  const saving = useRef(false);
  const refreshedAt = useRef(0);

  const refresh = useCallback(async () => {
    if (!isDesktop()) return false;
    try {
      const account = await invoke<OwnAccount | null>("account_profile");
      if (!account?.profile) {
        setOwn(null);
        setSaved(null);
        setStatus("signed-out");
        return false;
      }
      refreshedAt.current = Date.now();
      setOwn((current) => ({
        ...account,
        profile: { ...account.profile, avatarUrl: current?.userId === account.userId ? current.profile.avatarUrl : account.profile.avatarUrl }
      }));
      setStatus("signed-in");
      const slug = profileSlug(account.profile.profileUrl);
      // The public page has the current Discord picture; the private one may lag behind.
      if (slug) {
        void fetchProfile(slug)
          .then(({ profile }) => setOwn((current) => current && { ...current, profile: { ...current.profile, avatarUrl: profile.avatarUrl } }))
          .catch(() => undefined);
      }
      const ids = await invoke<string[]>("list_saved_charts").catch(() => (account.savedCharts ?? []).map((chart) => chart.id));
      setSaved(new Set(ids));
      return true;
    } catch {
      // Offline: the sign-in is kept and can be retried.
      setStatus("unavailable");
      return false;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Picks up charts saved on the site, and recovers after being offline.
  useEffect(() => {
    const update = () => {
      const due = Date.now() - refreshedAt.current > RETRY_DELAY;
      if (!document.hidden && due && (status === "signed-in" || status === "unavailable")) void refresh();
    };
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
    };
  }, [refresh, status]);

  const signIn = useCallback(async () => {
    if (!isDesktop()) return false;
    setStatus("signing-in");
    try {
      await invoke("account_sign_in", { language: getLanguage() });
      profiles.clear();
      return await refresh();
    } catch (error) {
      setStatus("signed-out");
      if (String(error) !== "sign-in cancelled") onMessage(t("Could not sign in: {reason}", { reason: t(String(error)) }));
      return false;
    }
  }, [onMessage, refresh]);

  const cancelSignIn = useCallback(() => void invoke("account_cancel_sign_in"), []);

  const signOut = useCallback(async () => {
    await invoke("account_sign_out").catch(() => undefined);
    profiles.clear();
    setOwn(null);
    setSaved(null);
    setStatus("signed-out");
  }, []);

  const setAutoSave = useCallback((enabled: boolean) => {
    localStorage.setItem(AUTO_SAVE_KEY, enabled ? "on" : "off");
    setAutoSaveState(enabled);
  }, []);

  const toggleSaved = useCallback(async (chart: Chart) => {
    if (!own || !saved) return;
    const save = !saved.has(chart.id);
    const apply = (present: boolean) => {
      setSaved((current) => {
        const next = new Set(current);
        if (present) next.add(chart.id);
        else next.delete(chart.id);
        return next;
      });
      setOwn((current) => current && {
        ...current,
        savedCharts: [...(present ? [chart] : []), ...(current.savedCharts ?? []).filter((item) => item.id !== chart.id)]
      });
    };
    apply(save);
    try {
      await invoke("save_chart", { chartId: chart.id, saved: save });
      // A chart taken off the list stays off, even while it is installed.
      rememberHandled(own.userId, [chart.id]);
    } catch (error) {
      apply(!save);
      onMessage(t("Could not update your saved charts: {reason}", { reason: t(String(error)) }));
    }
  }, [onMessage, own, saved]);

  const userId = own?.userId;
  useEffect(() => {
    if (!autoSave || !userId || !saved || !installed || saving.current) return;
    const pending = chartsToSave(installed, saved, readHandled(userId));
    if (!pending.length) {
      setBackup("saved");
      return;
    }
    setBackup("saving");
    // Waits for a batch of installs to settle before writing to the account.
    const timeout = window.setTimeout(async () => {
      saving.current = true;
      let complete = false;
      try {
        const report = await invoke<{ saved: string[]; unavailable: string[] }>("save_charts", { chartIds: pending });
        rememberHandled(userId, [...report.saved, ...report.unavailable]);
        complete = report.saved.length + report.unavailable.length >= pending.length;
        if (report.saved.length) {
          setSaved((current) => current && new Set([...current, ...report.saved]));
          await refresh();
        }
      } catch (error) {
        // Offline is tried again below; a sign-in ended elsewhere needs the person.
        if (String(error) === "sign in first") await refresh();
      } finally {
        saving.current = false;
      }
      setBackup(complete ? "saved" : "failed");
      // Looks again: charts may have been installed meanwhile, or this try failed.
      window.setTimeout(() => setRetry((current) => current + 1), complete ? 0 : RETRY_DELAY);
    }, 1500);
    return () => window.clearTimeout(timeout);
  }, [autoSave, installed, refresh, retry, saved, userId]);

  const missing = useMemo(() => (installed ? [...(saved ?? [])].filter((id) => !installed.has(id)) : []), [installed, saved]);

  return { autoSave, backup, cancelSignIn, missing, own, refresh, saved, setAutoSave, signIn, signOut, status, toggleSaved };
}
