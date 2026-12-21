import type { AppUpdateInfo } from "./lib";

/** How long opening the app may wait for GitHub before an update becomes just a notice. */
export const STARTUP_CHECK_TIMEOUT = 6000;

const ATTEMPT_KEY = "unchartable:update-attempt";
const RETRY_AFTER = 10 * 60 * 1000;

/** Saved before installing, because the app closes the moment the update is in place. */
export function rememberAttempt(version: string) {
  localStorage.setItem(ATTEMPT_KEY, JSON.stringify({ version, at: Date.now() }));
}

export function forgetAttempt() {
  localStorage.removeItem(ATTEMPT_KEY);
}

function triedRecently(version: string) {
  try {
    const attempt = JSON.parse(localStorage.getItem(ATTEMPT_KEY) ?? "null") as { version: string; at: number } | null;
    return attempt?.version === version && Date.now() - attempt.at < RETRY_AFTER;
  } catch {
    return false;
  }
}

/**
 * Whether opening the app should install `info` by itself. A version tried
 * moments ago and still on offer did not take effect; installing it again right
 * away could restart the app in a loop, so it is left to the update notice.
 */
export function shouldInstallOnStart(info: AppUpdateInfo | null): info is AppUpdateInfo {
  return info !== null && info.available && info.installKind !== "manual" && !triedRecently(info.latestVersion);
}
