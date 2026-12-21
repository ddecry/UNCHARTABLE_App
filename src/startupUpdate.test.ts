// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppUpdateInfo } from "./lib";
import { forgetAttempt, rememberAttempt, shouldInstallOnStart } from "./startupUpdate";

const update = { available: true, installKind: "portable", latestVersion: "1.2.0" } as AppUpdateInfo;

describe("installing an update when the app opens", () => {
  beforeEach(() => localStorage.clear());

  it("installs a newer version", () => {
    expect(shouldInstallOnStart(update)).toBe(true);
  });

  it("leaves offline starts, current versions and package installs alone", () => {
    expect(shouldInstallOnStart(null)).toBe(false);
    expect(shouldInstallOnStart({ ...update, available: false })).toBe(false);
    expect(shouldInstallOnStart({ ...update, installKind: "manual" })).toBe(false);
  });

  it("does not restart in a loop when an update has no effect", () => {
    rememberAttempt("1.2.0");
    expect(shouldInstallOnStart(update)).toBe(false);
    expect(shouldInstallOnStart({ ...update, latestVersion: "1.3.0" })).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000 });
    expect(shouldInstallOnStart(update)).toBe(true);
    vi.useRealTimers();
    forgetAttempt();
    expect(shouldInstallOnStart(update)).toBe(true);
  });
});
