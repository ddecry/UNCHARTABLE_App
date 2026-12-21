import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  Bug,
  CopyX,
  Sparkles,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  CircleAlert,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  Gauge,
  Gamepad2,
  HardDrive,
  Hammer,
  History,
  Library,
  Link2,
  LoaderCircle,
  Minus,
  Moon,
  Package,
  PackageCheck,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Wrench,
  X,
  Languages,
  ListFilter,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./App.css";
import appPackage from "../package.json";
import {
  API_ORIGIN,
  buildBugReportUrl,
  buildChartPreviewUrl,
  buildChartPublicUrl,
  chartMatchesInstalledChart,
  chartContentVersion,
  difficultyClass,
  formatBytes,
  formatDuration,
  isArchiveDrop,
  parseInstallDeepLink,
  duplicateReasonLabel,
  formatTimestamp,
  appLocale,
  type AppState,
  type AppUpdateInfo,
  type AppUpdateProgress,
  type DuplicateGroup,
  type BackupItem,
  type Chart,
  type ChartDetails,
  type ChartCatalog,
  type ChartPack,
  type DiagnosticReport,
  type ImportArchiveInspection,
  type InstallProgress,
  type InstallResult,
  type InstalledChart,
  type LocalPack,
  type ManualChartMatch,
  type PackCatalog,
  type RepairReport,
  type TrashItem,
  type UpdateCandidate
} from "./lib";
import { ChartDetailsPanel } from "./chartDetails";
import { Select } from "./select";
import { shouldShowWhatsNew, WhatsNew } from "./whatsNew";
import { useCoverSrc } from "./covers";
import { getLanguage, setLanguage, t, type Language } from "./i18n";
import { ReleaseNotes } from "./releaseNotes";

type View = "charts" | "packs" | "downloads" | "updates" | "settings";
type Theme = "light" | "dark";
type InstallEntry = {
  chart: Chart;
  error?: string;
  installPath?: string;
  progress: InstallProgress;
};

const difficulties = ["", "beginner", "normal", "hard", "expert", "UNBEATABLE", "STAR"];
const isTauri = () => "__TAURI_INTERNALS__" in window;
const matchAdoptionBatchSize = 4;
const installQueueStorageKey = "unchartable:install-queue";
const localPacksStorageKey = "unchartable:local-packs";
const apiCachePrefix = "unchartable:api-cache:";
const apiCacheLifetime = 5 * 60 * 1000;
const apiCacheStaleLifetime = 7 * 24 * 60 * 60 * 1000;

function readApiCache<T>(key: string, allowStale = false): T | null {
  try {
    const cached = JSON.parse(localStorage.getItem(`${apiCachePrefix}${key}`) || "null") as {
      storedAt?: number;
      expiresAt: number;
      value: T;
    } | null;
    if (!cached) return null;
    const storedAt = cached.storedAt ?? cached.expiresAt - apiCacheLifetime;
    const fresh = cached.expiresAt > Date.now();
    const usableOffline = allowStale && storedAt + apiCacheStaleLifetime > Date.now();
    return fresh || usableOffline ? cached.value : null;
  } catch {
    return null;
  }
}

function writeApiCache<T>(key: string, value: T) {
  try {
    localStorage.setItem(`${apiCachePrefix}${key}`, JSON.stringify({
      storedAt: Date.now(),
      expiresAt: Date.now() + apiCacheLifetime,
      value
    }));
  } catch {
    // Cache failure should never block the app.
  }
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

function readLocalPacks(): LocalPack[] {
  try {
    const value = JSON.parse(localStorage.getItem(localPacksStorageKey) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readPersistedQueue(): Record<string, InstallEntry> {
  try {
    const value = JSON.parse(localStorage.getItem(installQueueStorageKey) || "{}") as Record<string, InstallEntry>;
    return Object.fromEntries(Object.entries(value).map(([id, entry]) => [
      id,
      {
        ...entry,
        error: entry.progress.stage === "complete" ? undefined : "download paused when the app closed",
        progress: entry.progress.stage === "complete"
          ? entry.progress
          : { ...entry.progress, stage: "failed" as const }
      }
    ]));
  } catch {
    return {};
  }
}

async function openExternalUrl(url: string) {
  if (isTauri()) {
    await invoke("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

const KEEP_BACKUPS_KEY = "unchartable:keep-backups";

function keepsBackups() {
  return localStorage.getItem(KEEP_BACKUPS_KEY) !== "off";
}

type SortField = "date" | "downloads" | "likes" | "views";

function sortCharts(charts: Chart[], field: SortField, descending: boolean) {
  const value = (chart: Chart & { likeCount?: number; viewCount?: number; approvedAt?: string | null; createdAt?: string }) => {
    if (field === "downloads") return chart.downloadCount ?? 0;
    if (field === "likes") return chart.likeCount ?? 0;
    if (field === "views") return chart.viewCount ?? 0;
    return Date.parse(chart.approvedAt ?? chart.createdAt ?? chart.updatedAt) || 0;
  };
  const direction = descending ? -1 : 1;
  return [...charts].sort((left, right) => (value(left) - value(right)) * direction);
}

/** Maps the sort menu and the direction switch to the site's sort names. */
function catalogSort(field: SortField, descending: boolean) {
  if (field === "date") return descending ? "newest" : "oldest";
  return `${descending ? "most" : "least"}_${field === "downloads" ? "downloaded" : field === "likes" ? "liked" : "viewed"}`;
}

async function fetchCatalog(query: string, page: number, difficulty: string, rankedOnly: boolean, sort: string) {
  const cacheKey = `charts:${query}:${page}:${difficulty}:${rankedOnly}:${sort}`;
  const cached = readApiCache<ChartCatalog>(cacheKey);
  if (cached) return cached;
  try {
    if (isTauri()) {
      const result = await invoke<ChartCatalog>("fetch_charts", { difficulty, page, query, rankedOnly, sort });
      writeApiCache(cacheKey, result);
      return result;
    }
    const params = new URLSearchParams({ page: String(page), pageSize: "24", sort });
    if (query) params.set("q", query);
    if (difficulty) params.set("difficulty", difficulty);
    if (rankedOnly) params.set("ranked", "1");
    const response = await fetch(`/api/charts?${params}`);
    if (!response.ok) throw new Error(`UNCHARTABLE returned ${response.status}.`);
    const result = await response.json() as ChartCatalog;
    writeApiCache(cacheKey, result);
    return result;
  } catch (error) {
    const stale = readApiCache<ChartCatalog>(cacheKey, true);
    if (stale) return stale;
    throw error;
  }
}

const chartDetailsCache = new Map<string, Promise<ChartDetails>>();

/** Loads a chart's full details once per session; failures are retried next time. */
function fetchChartDetails(chartId: string) {
  let pending = chartDetailsCache.get(chartId);
  if (!pending) {
    pending = (fetchChart(chartId) as Promise<ChartDetails>).catch((error: unknown) => {
      chartDetailsCache.delete(chartId);
      throw error;
    });
    chartDetailsCache.set(chartId, pending);
  }
  return pending;
}

async function fetchChart(chartId: string) {
  if (isTauri()) return invoke<Chart>("fetch_chart", { chartId });
  const response = await fetch(`/api/charts/${encodeURIComponent(chartId)}`);
  const payload = await response.json() as { chart?: Chart };
  if (!response.ok || !payload.chart) throw new Error(t("Could not load this chart."));
  return payload.chart;
}

async function fetchPacks(query: string, page: number) {
  const cacheKey = `packs:full:${query}:${page}`;
  const cached = readApiCache<PackCatalog>(cacheKey);
  if (cached) return cached;
  try {
    if (isTauri()) {
      const result = await invoke<PackCatalog>("fetch_packs", { page, query });
      writeApiCache(cacheKey, result);
      return result;
    }
    const params = new URLSearchParams({ page: String(page), pageSize: "12" });
    params.set("charts", "all");
    if (query) params.set("q", query);
    const response = await fetch(`/api/packs?${params}`);
    if (!response.ok) throw new Error(`UNCHARTABLE returned ${response.status}.`);
    const result = await response.json() as PackCatalog;
    writeApiCache(cacheKey, result);
    return result;
  } catch (error) {
    const stale = readApiCache<PackCatalog>(cacheKey, true);
    if (stale) return stale;
    throw error;
  }
}

async function fetchPack(packId: string) {
  if (isTauri()) return invoke<ChartPack>("fetch_pack", { packId });
  const response = await fetch(`/api/packs/${encodeURIComponent(packId)}`);
  const payload = await response.json() as { pack?: ChartPack };
  if (!response.ok || !payload.pack) throw new Error(t("Could not load this pack."));
  return payload.pack;
}

function App() {
  const [view, setView] = useState<View>("charts");
  const [theme, setTheme] = useState<Theme>(() => {
    const savedTheme = localStorage.getItem("unchartable:theme");
    if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [appState, setAppState] = useState<AppState | null>(null);
  const [targetDirectory, setTargetDirectory] = useState(() => localStorage.getItem("unchartable:custom-songs") || "");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [rankedOnly, setRankedOnly] = useState(false);
  const [sortField, setSortField] = useState<SortField>("date");
  const [sortDescending, setSortDescending] = useState(true);
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<ChartCatalog>({ charts: [], count: 0, nextPage: null });
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [installing, setInstalling] = useState<Record<string, InstallEntry>>(readPersistedQueue);
  const [pendingInstallId, setPendingInstallId] = useState<string | null>(null);
  const [installedCharts, setInstalledCharts] = useState<InstalledChart[]>([]);
  const [installedQuery, setInstalledQuery] = useState("");
  const [manualMatches, setManualMatches] = useState<ManualChartMatch[]>([]);
  const [keepBackups, setKeepBackups] = useState(keepsBackups);
  const [detailsChart, setDetailsChart] = useState<Chart | null>(null);
  const [appUpdateCheckedAt, setAppUpdateCheckedAt] = useState<number | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(() => shouldShowWhatsNew(appPackage.version));
  const [language, setLanguageState] = useState<Language>(getLanguage);
  const changeLanguage = useCallback((next: Language) => {
    setLanguage(next);
    setLanguageState(next);
  }, []);
  const closeDetails = useCallback(() => setDetailsChart(null), []);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [appUpdateProgress, setAppUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [appUpdateError, setAppUpdateError] = useState<string | null>(null);
  const [appUpdateChecking, setAppUpdateChecking] = useState(false);
  const [appUpdateBannerHidden, setAppUpdateBannerHidden] = useState(false);
  const [checkAppUpdatesOnStart, setCheckAppUpdatesOnStart] = useState(
    () => localStorage.getItem("unchartable:app-update-check") !== "off"
  );
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [bulkUpdatesLoading, setBulkUpdatesLoading] = useState(false);
  const [updateCandidates, setUpdateCandidates] = useState<UpdateCandidate[]>([]);
  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [diagnostic, setDiagnostic] = useState<DiagnosticReport | null>(null);
  const [diagnosticLoading, setDiagnosticLoading] = useState(false);
  const [repairReport, setRepairReport] = useState<RepairReport | null>(null);
  const [repairLoading, setRepairLoading] = useState(false);
  const [importInspections, setImportInspections] = useState<ImportArchiveInspection[]>([]);
  const [importLoading, setImportLoading] = useState(false);
  const [dropState, setDropState] = useState<"valid" | "invalid" | null>(null);
  const [localPacks, setLocalPacks] = useState<LocalPack[]>(readLocalPacks);
  const [appVisible, setAppVisible] = useState(() => !document.hidden);
  const [installedVisibleLimit, setInstalledVisibleLimit] = useState(40);
  const [selectedInstalled, setSelectedInstalled] = useState<Set<string>>(new Set());
  const [packCatalog, setPackCatalog] = useState<PackCatalog>({ packs: [], count: 0, nextPage: null });
  const [packQueryInput, setPackQueryInput] = useState("");
  const [packQuery, setPackQuery] = useState("");
  const [packPage, setPackPage] = useState(0);
  const [packsLoading, setPacksLoading] = useState(false);
  const [packError, setPackError] = useState("");
  const [packSelections, setPackSelections] = useState<Record<string, Set<string>>>({});
  const [updateMessage, setUpdateMessage] = useState("");
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewErrorId, setPreviewErrorId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [automaticUpdates, setAutomaticUpdates] = useState(
    () => localStorage.getItem("unchartable:auto-updates") !== "off"
  );

  const inspectArchives = useCallback(async (archivePaths: string[]) => {
    if (!isTauri() || !targetDirectory || importLoading) return;
    setImportLoading(true);
    try {
      const inspections: ImportArchiveInspection[] = [];
      const failures: string[] = [];
      for (const archivePath of [...new Set(archivePaths)]) {
        try {
          inspections.push(await invoke<ImportArchiveInspection>("inspect_chart_archive", {
            archivePath,
            targetDirectory
          }));
        } catch (error) {
          failures.push(`${archivePath.split(/[\\/]/).pop() || "archive"}: ${String(error)}`);
        }
      }
      setImportInspections(inspections);
      setUpdateMessage(
        failures.length
          ? t("{count} archive(s) could not be validated. {reason}", { count: failures.length, reason: failures[0] })
          : ""
      );
    } catch (error) {
      setImportInspections([]);
      setUpdateMessage(t("Import validation failed: {a0}", { a0: String(error) }));
    } finally {
      setImportLoading(false);
    }
  }, [importLoading, targetDirectory]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("unchartable:theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(installQueueStorageKey, JSON.stringify(installing));
  }, [installing]);

  useEffect(() => {
    localStorage.setItem(localPacksStorageKey, JSON.stringify(localPacks));
  }, [localPacks]);

  useEffect(() => {
    const handleVisibility = () => {
      const visible = !document.hidden;
      setAppVisible(visible);
      if (!visible) {
        previewAudioRef.current?.pause();
        previewAudioRef.current = null;
        setPreviewingId(null);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  useEffect(() => () => {
    previewAudioRef.current?.pause();
    previewAudioRef.current = null;
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent((event) => {
      if (disposed) return;
      if (event.payload.type === "enter") {
        setDropState(isArchiveDrop(event.payload.paths) ? "valid" : "invalid");
        return;
      }
      if (event.payload.type === "over") return;
      if (event.payload.type === "leave") {
        setDropState(null);
        return;
      }
      setDropState(null);
      setView("downloads");
      if (!isArchiveDrop(event.payload.paths)) {
        setUpdateMessage(t("Drop only ZIP, 7Z, or RAR chart archives."));
        return;
      }
      void inspectArchives(event.payload.paths);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [inspectArchives]);

  useEffect(() => {
    if (!isTauri()) return;

    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    const preventBrowserShortcuts = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const browserCommand =
        ((event.ctrlKey || event.metaKey) && ["p", "r", "s", "u"].includes(key)) ||
        event.key === "F5" ||
        (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight"));
      if (browserCommand) event.preventDefault();
    };

    document.addEventListener("contextmenu", preventContextMenu);
    document.addEventListener("keydown", preventBrowserShortcuts);
    return () => {
      document.removeEventListener("contextmenu", preventContextMenu);
      document.removeEventListener("keydown", preventBrowserShortcuts);
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    const acceptDeepLinks = (urls: string[]) => {
      const chartId = urls.map(parseInstallDeepLink).find((value): value is string => Boolean(value));
      if (chartId) setPendingInstallId(chartId);
    };

    void onOpenUrl(acceptDeepLinks).then((cleanup) => {
      unlisten = cleanup;
    });
    void getCurrent().then((urls) => {
      if (urls) acceptDeepLinks(urls);
    });

    return () => unlisten?.();
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setPage(0);
      setQuery(queryInput.trim());
    }, 280);
    return () => window.clearTimeout(timeout);
  }, [queryInput]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setPackPage(0);
      setPackQuery(packQueryInput.trim());
    }, 280);
    return () => window.clearTimeout(timeout);
  }, [packQueryInput]);

  useEffect(() => {
    if (!isTauri()) {
      const fallback = `${navigator.userAgent.includes("Windows") ? "C:\\Users\\You\\AppData\\LocalLow" : ""}\\D-CELL GAMES\\UNBEATABLE\\CustomSongs`;
      setAppState({ customSongsPath: fallback, directoryExists: false });
      if (!targetDirectory) setTargetDirectory(fallback);
      return;
    }
    const savedDirectory = localStorage.getItem("unchartable:custom-songs");
    const stateRequest = savedDirectory
      ? invoke<AppState>("validate_custom_songs_path", { path: savedDirectory }).catch(() =>
          invoke<AppState>("get_app_state")
        )
      : invoke<AppState>("get_app_state");

    void stateRequest.then((state) => {
      setAppState(state);
      setTargetDirectory(state.customSongsPath);
      localStorage.setItem("unchartable:custom-songs", state.customSongsPath);
    });
  }, []);

  const loadCharts = useCallback(async () => {
    setLoading(true);
    setCatalogError("");
    try {
      const sort = catalogSort(sortField, sortDescending);
      const result = await fetchCatalog(query, page, difficulty, rankedOnly, sort);
      // A text search comes back ordered by relevance, so apply the chosen order here.
      setCatalog(query ? { ...result, charts: sortCharts(result.charts, sortField, sortDescending) } : result);
      // Warm the cache for the next page so "next" opens instantly.
      if (result.nextPage !== null) void fetchCatalog(query, result.nextPage, difficulty, rankedOnly, sort).catch(() => undefined);
    } catch (error) {
      setCatalogError(errorMessage(error, t("Could not load charts.")));
    } finally {
      setLoading(false);
    }
  }, [difficulty, page, query, rankedOnly, sortDescending, sortField]);

  useEffect(() => {
    void loadCharts();
  }, [loadCharts]);

  // A new page of results starts at the top instead of where the last one ended.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [page, packPage]);

  const loadPacks = useCallback(async () => {
    if (view !== "packs") return;
    setPacksLoading(true);
    setPackError("");
    try {
      const result = await fetchPacks(packQuery, packPage);
      const normalized = {
        ...result,
        count: Number.isFinite(result.count) ? result.count : result.packs.length,
        nextPage: result.nextPage ?? null,
        packs: result.packs.map((pack) => ({ ...pack, charts: pack.charts ?? [] }))
      };
      setPackCatalog(normalized);
      setPackSelections((current) => {
        const next = { ...current };
        for (const pack of normalized.packs) {
          if (!next[pack.id]) next[pack.id] = new Set(pack.charts.map((chart) => chart.id));
        }
        return next;
      });
    } catch (error) {
      setPackError(errorMessage(error, t("Could not load packs.")));
    } finally {
      setPacksLoading(false);
    }
  }, [packPage, packQuery, view]);

  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  const refreshLibrary = useCallback(async () => {
    if (!isTauri() || !targetDirectory) return;
    setLibraryLoading(true);
    try {
      const [installed, trash, savedBackups] = await Promise.all([
        invoke<InstalledChart[]>("list_installed_charts", { path: targetDirectory }),
        invoke<TrashItem[]>("list_trashed_charts", { path: targetDirectory }),
        invoke<BackupItem[]>("list_chart_backups", { path: targetDirectory })
      ]);
      setInstalledCharts(installed);
      setTrashItems(trash);
      setBackups(savedBackups);
      setLibraryLoading(false);
      void invoke<ManualChartMatch[]>("find_manual_chart_matches", { path: targetDirectory })
        .then(setManualMatches)
        .catch(() => setManualMatches([]));
      void invoke<DuplicateGroup[]>("find_duplicate_charts", { path: targetDirectory })
        .then((groups) => setDuplicateGroups(Array.isArray(groups) ? groups : []))
        .catch(() => setDuplicateGroups([]));
    } catch (error) {
      setUpdateMessage(t("Could not scan CustomSongs: {a0}", { a0: String(error) }));
      setLibraryLoading(false);
    }
  }, [targetDirectory]);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const checkAppUpdate = useCallback(async (manual: boolean) => {
    if (!isTauri()) return;
    setAppUpdateChecking(true);
    setAppUpdateError(null);
    try {
      // A manual check keeps the spinner up briefly so the click visibly did something.
      const [info] = await Promise.all([
        invoke<AppUpdateInfo>("check_app_update"),
        manual ? new Promise((resolve) => setTimeout(resolve, 600)) : null
      ]);
      setAppUpdate(info ?? null);
      if (manual) {
        setAppUpdateBannerHidden(false);
        setAppUpdateCheckedAt(Date.now());
      }
    } catch (error) {
      if (manual) setAppUpdateError(String(error));
    } finally {
      setAppUpdateChecking(false);
    }
  }, []);

  useEffect(() => {
    if (checkAppUpdatesOnStart) void checkAppUpdate(false);
    // Only on launch; the settings toggle does not re-trigger a check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen<AppUpdateProgress>("app-update-progress", ({ payload }) => setAppUpdateProgress(payload))
      .then((cleanup) => { unlisten = cleanup; });
    return () => unlisten?.();
  }, []);

  async function installAppUpdate() {
    if (!appUpdate) return;
    if (appUpdate.installKind === "manual") {
      await invoke("open_release_page", { url: appUpdate.releaseUrl }).catch((error) => setAppUpdateError(String(error)));
      return;
    }
    setAppUpdateError(null);
    setAppUpdateProgress({ downloadedBytes: 0, stage: "downloading", totalBytes: appUpdate.assetSize });
    try {
      await invoke("install_app_update");
    } catch (error) {
      setAppUpdateProgress(null);
      setAppUpdateError(String(error));
    }
  }

  async function openReleaseLink(url: string) {
    const command = url.startsWith("https://github.com/ddecry/UNCHARTABLE_App/releases/") ? "open_release_page" : "open_external_url";
    await invoke(command, { url }).catch(() => undefined);
  }

  async function trashDuplicate(installedPath: string) {
    if (!targetDirectory) return;
    setDuplicateBusy(true);
    try {
      await invoke("trash_chart_folder", { installedPath, path: targetDirectory });
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not remove the duplicate: {a0}", { a0: String(error) }));
    } finally {
      setDuplicateBusy(false);
    }
  }

  async function trashAllDuplicates() {
    if (!targetDirectory) return;
    const extras = duplicateGroups.flatMap((group) => group.members.filter((member) => !member.keep));
    setDuplicateBusy(true);
    let removed = 0;
    for (const member of extras) {
      try {
        await invoke("trash_chart_folder", { installedPath: member.path, path: targetDirectory });
        removed += 1;
      } catch (error) {
        setUpdateMessage(t("Could not remove {a0}: {a1}", { a0: member.folderName, a1: String(error) }));
      }
    }
    if (removed) setUpdateMessage(t("Moved {a0} duplicate cop{a1} to the trash. Restore them from trash anytime.", { a0: removed, a1: removed === 1 ? "y" : "ies" }));
    await refreshLibrary();
    setDuplicateBusy(false);
  }

  const appUpdatePercent = appUpdateProgress?.totalBytes
    ? Math.min(100, Math.round((appUpdateProgress.downloadedBytes / appUpdateProgress.totalBytes) * 100))
    : null;

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen<InstallProgress>("install-progress", ({ payload }) => {
      setInstalling((current) => {
        const existing = current[payload.chartId];
        return existing ? { ...current, [payload.chartId]: { ...existing, progress: payload } } : current;
      });
    }).then((cleanup) => {
      unlisten = cleanup;
    });
    return () => unlisten?.();
  }, []);

  const activeInstalls = useMemo(
    () => Object.values(installing).filter((entry) => entry.progress.stage !== "complete" && !entry.error).length,
    [installing]
  );
  const installedIds = useMemo(() => {
    const ids = new Set(installedCharts.flatMap((chart) => chart.chartId ? [chart.chartId] : []));
    for (const match of manualMatches) ids.add(match.chart.id);
    for (const chart of catalog.charts) {
      if (installedCharts.some((installed) => chartMatchesInstalledChart(chart, installed))) {
        ids.add(chart.id);
      }
    }
    return ids;
  }, [catalog.charts, installedCharts, manualMatches]);
  const manualMatchesByPath = useMemo(
    () => new Map(manualMatches.map((match) => [match.installedPath, match])),
    [manualMatches]
  );
  const canEnableAllUpdates = manualMatches.length > 0 ||
    installedCharts.some((chart) => chart.managed && !chart.updatesEnabled);
  const visibleInstalledCharts = useMemo(() => {
    const needle = installedQuery.trim().toLocaleLowerCase();
    return installedCharts.filter((chart) => {
      return !needle || [chart.title, chart.artist, chart.charter, chart.folderName]
        .filter(Boolean)
        .some((value) => value!.toLocaleLowerCase().includes(needle));
    });
  }, [installedCharts, installedQuery]);
  const pagedInstalledCharts = visibleInstalledCharts.slice(0, installedVisibleLimit);

  useEffect(() => {
    setInstalledVisibleLimit(40);
  }, [installedQuery]);

  function togglePreview(chart: Chart) {
    const current = previewAudioRef.current;
    if (previewingId === chart.id && current) {
      current.pause();
      previewAudioRef.current = null;
      setPreviewingId(null);
      return;
    }

    current?.pause();
    const audio = new Audio(buildChartPreviewUrl(chart));
    audio.preload = "none";
    audio.volume = 0.7;
    audio.onended = () => {
      if (previewAudioRef.current !== audio) return;
      previewAudioRef.current = null;
      setPreviewingId(null);
    };
    audio.onerror = () => {
      if (previewAudioRef.current !== audio) return;
      previewAudioRef.current = null;
      setPreviewingId(null);
      setPreviewErrorId(chart.id);
    };
    previewAudioRef.current = audio;
    setPreviewErrorId(null);
    void audio.play().then(() => setPreviewingId(chart.id)).catch(() => {
      if (previewAudioRef.current === audio) previewAudioRef.current = null;
      setPreviewingId(null);
      setPreviewErrorId(chart.id);
    });
  }

  async function chooseDirectory() {
    if (!isTauri()) return;
    const selected = await open({ directory: true, multiple: false, title: t("Choose UNBEATABLE CustomSongs folder") });
    if (!selected || Array.isArray(selected)) return;
    try {
      const state = await invoke<AppState>("validate_custom_songs_path", { path: selected });
      setTargetDirectory(state.customSongsPath);
      setAppState(state);
      localStorage.setItem("unchartable:custom-songs", state.customSongsPath);
    } catch (error) {
      setAppState((current) => current ? { ...current, directoryExists: false } : current);
      window.alert(String(error));
    }
  }

  async function openTargetDirectory() {
    if (!isTauri() || !targetDirectory) return;
    try {
      await invoke("open_custom_songs_folder", { path: targetDirectory });
    } catch (error) {
      window.alert(t("Could not open the CustomSongs folder.\n\n{a0}", { a0: String(error) }));
    }
  }

  async function install(chart: Chart) {
    if (!isTauri()) return false;
    if (!targetDirectory) {
      setView("settings");
      return false;
    }
    const initialProgress: InstallProgress = {
      chartId: chart.id,
      downloadedBytes: 0,
      stage: "requesting",
      totalBytes: null
    };
    setInstalling((current) => ({ ...current, [chart.id]: { chart, progress: initialProgress } }));
    try {
      const result = await invoke<InstallResult>("install_chart", {
        request: {
          artist: chart.artist,
          chartId: chart.id,
          charter: chart.charterName,
          keepBackup: keepsBackups(),
          targetDirectory,
          title: chart.title,
          updatedAt: chartContentVersion(chart)
        }
      });
      setInstalling((current) => ({
        ...current,
        [chart.id]: {
          chart,
          installPath: result.installPath,
          progress: { ...initialProgress, stage: "complete" }
        }
      }));
      await refreshLibrary();
      setInstalling((current) => {
        const next = { ...current };
        delete next[chart.id];
        return next;
      });
      return true;
    } catch (error) {
      setInstalling((current) => ({
        ...current,
        [chart.id]: {
          chart,
          error: String(error),
          progress: { ...initialProgress, stage: "failed" }
        }
      }));
      return false;
    }
  }

  useEffect(() => {
    if (!pendingInstallId || !appState) return;
    const chartId = pendingInstallId;
    setPendingInstallId(null);

    if (!targetDirectory) {
      setView("settings");
      setUpdateMessage(t("Choose your UNBEATABLE CustomSongs folder to install this chart."));
      return;
    }
    if (installedIds.has(chartId)) {
      setView("downloads");
      setUpdateMessage(t("This chart is already installed."));
      return;
    }
    if (installing[chartId]) {
      setView("downloads");
      return;
    }

    setView("downloads");
    void fetchChart(chartId)
      .then((chart) => install(chart))
      .catch((error) => {
        setView("charts");
        setUpdateMessage(error instanceof Error ? error.message : "Could not open this chart.");
      });
  }, [appState, installedIds, installing, pendingInstallId, targetDirectory]);

  useEffect(() => {
    if (!isTauri() || !appVisible || !automaticUpdates || !appState?.directoryExists || !targetDirectory) return;
    let cancelled = false;
    const checkForUpdates = async () => {
      try {
        const updates = await invoke<UpdateCandidate[]>("check_installed_updates", { path: targetDirectory });
        if (cancelled) return;
        setUpdateCandidates(updates);
        if (updates.length === 0) return;
        let completed = 0;
        for (const update of updates) {
          if (cancelled) return;
          if (await install(update.chart)) completed += 1;
        }
        if (!cancelled && completed === updates.length) setUpdateMessage("");
        if (!cancelled) setUpdateCandidates([]);
      } catch (error) {
        if (!cancelled) setUpdateMessage(t("Automatic update check failed: {a0}", { a0: String(error) }));
      }
    };
    void checkForUpdates();
    const interval = window.setInterval(() => void checkForUpdates(), 30 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [appState?.directoryExists, appVisible, automaticUpdates, targetDirectory]);

  async function removeInstalled(chart: InstalledChart) {
    if (!chart.chartId || !chart.managed || !targetDirectory) return;
    if (!window.confirm(t("Move \"{a0}\" to UNCHARTABLE trash?", { a0: chart.title }))) return;
    try {
      await invoke("trash_installed_chart", { path: targetDirectory, chartId: chart.chartId });
      setUpdateMessage(t("{a0} moved to trash.", { a0: chart.title }));
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not remove {a0}: {a1}", { a0: chart.title, a1: String(error) }));
    }
  }

  async function restoreTrash(item: TrashItem) {
    if (!targetDirectory) return;
    try {
      await invoke("restore_trashed_chart", { path: targetDirectory, trashId: item.trashId });
      setUpdateMessage(t("{a0} restored.", { a0: item.title }));
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not restore {a0}: {a1}", { a0: item.title, a1: String(error) }));
    }
  }

  async function emptyTrash() {
    if (!targetDirectory || trashItems.length === 0) return;
    if (!window.confirm(t("Permanently delete {a0} chart{a1} from trash?", { a0: trashItems.length, a1: trashItems.length === 1 ? "" : "s" }))) return;
    try {
      const removed = await invoke<number>("empty_chart_trash", { path: targetDirectory });
      setUpdateMessage(t("{a0} trashed chart{a1} permanently deleted.", { a0: removed, a1: removed === 1 ? "" : "s" }));
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not empty trash: {a0}", { a0: String(error) }));
    }
  }

  async function adoptManualChart(chart: InstalledChart, match: ManualChartMatch) {
    if (!targetDirectory) return;
    try {
      await invoke("adopt_manual_chart", {
        chartId: match.chart.id,
        installedPath: chart.path,
        path: targetDirectory
      });
      setUpdateMessage("");
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not enable updates for {a0}: {a1}", { a0: chart.title, a1: String(error) }));
    }
  }

  async function setChartUpdates(chart: InstalledChart, enabled: boolean) {
    if (!targetDirectory || !chart.chartId) return;
    setInstalledCharts((current) =>
      current.map((item) => item.path === chart.path ? { ...item, updatesEnabled: enabled } : item)
    );
    try {
      await invoke("set_chart_updates", {
        chartId: chart.chartId,
        enabled,
        installedPath: chart.path,
        path: targetDirectory
      });
      setUpdateMessage("");
    } catch (error) {
      setInstalledCharts((current) =>
        current.map((item) => item.path === chart.path ? { ...item, updatesEnabled: !enabled } : item)
      );
      setUpdateMessage(t("Could not change updates for {a0}: {a1}", { a0: chart.title, a1: String(error) }));
    }
  }

  async function enableAllChartUpdates() {
    if (!targetDirectory || bulkUpdatesLoading) return;
    setBulkUpdatesLoading(true);
    setUpdateMessage("");
    try {
      let adopted = 0;
      let failed = 0;
      for (let index = 0; index < manualMatches.length; index += matchAdoptionBatchSize) {
        const batch = manualMatches.slice(index, index + matchAdoptionBatchSize);
        const results = await Promise.allSettled(batch.map((match) =>
          invoke("adopt_manual_chart", {
            chartId: match.chart.id,
            installedPath: match.installedPath,
            path: targetDirectory
          })
        ));
        adopted += results.filter((result) => result.status === "fulfilled").length;
        failed += results.filter((result) => result.status === "rejected").length;
      }
      const managed = await invoke<number>("set_all_chart_updates", {
        enabled: true,
        path: targetDirectory
      });
      setAutomaticUpdates(true);
      localStorage.setItem("unchartable:auto-updates", "on");
      setUpdateMessage(
        t("Automatic updates enabled for {count} chart(s).", { count: managed }) +
        (adopted > 0 ? ` ${t("{count} local chart(s) newly linked.", { count: adopted })}` : "") +
        (failed > 0 ? ` ${t("{count} local chart(s) could not be linked.", { count: failed })}` : "")
      );
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not enable every chart update: {a0}", { a0: String(error) }));
    } finally {
      setBulkUpdatesLoading(false);
    }
  }

  async function checkUpdates(showMessage = true) {
    if (!targetDirectory || updatesLoading) return [];
    setUpdatesLoading(true);
    try {
      const updates = await invoke<UpdateCandidate[]>("check_installed_updates", { path: targetDirectory });
      setUpdateCandidates(updates);
      if (showMessage) {
        setUpdateMessage(updates.length
          ? t("{count} chart update(s) available.", { count: updates.length })
          : t("Your managed charts are up to date."));
      }
      return updates;
    } catch (error) {
      if (showMessage) setUpdateMessage(t("Could not check chart updates: {a0}", { a0: String(error) }));
      return [];
    } finally {
      setUpdatesLoading(false);
    }
  }

  async function installUpdates(candidates: UpdateCandidate[]) {
    let completed = 0;
    for (const candidate of candidates) {
      if (await install(candidate.chart)) completed += 1;
    }
    await checkUpdates(false);
    setUpdateMessage(t("{a0} of {a1} update{a2} installed.", { a0: completed, a1: candidates.length, a2: candidates.length === 1 ? "" : "s" }));
  }

  async function installPack(pack: ChartPack) {
    let completePack: ChartPack;
    try {
      completePack = await fetchPack(pack.id);
    } catch (error) {
      setUpdateMessage(t("Could not load the full pack: {a0}", { a0: String(error) }));
      return;
    }
    const visibleChartIds = new Set(pack.charts.map((chart) => chart.id));
    const visibleSelection = packSelections[pack.id] ?? visibleChartIds;
    const charts = completePack.charts.filter((chart) => {
      const selected = !visibleChartIds.has(chart.id) || visibleSelection.has(chart.id);
      return selected && !installedIds.has(chart.id);
    });
    if (charts.length === 0) {
      setUpdateMessage(t("Every selected chart from this pack is already installed."));
      return;
    }
    setView("downloads");
    let completed = 0;
    for (const chart of charts) {
      if (await install(chart)) completed += 1;
    }
    setUpdateMessage(t("{a0} of {a1} selected pack chart{a2} installed.", { a0: completed, a1: charts.length, a2: charts.length === 1 ? "" : "s" }));
  }

  function togglePackChart(packId: string, chartId: string) {
    setPackSelections((current) => {
      const next = new Set(current[packId] ?? []);
      if (next.has(chartId)) next.delete(chartId);
      else next.add(chartId);
      return { ...current, [packId]: next };
    });
  }

  async function restoreBackup(item: BackupItem) {
    if (!targetDirectory || !window.confirm(t("Restore the previous version of \"{a0}\"? The current version will become a backup.", { a0: item.title }))) return;
    try {
      await invoke("restore_chart_backup", { backupId: item.backupId, path: targetDirectory });
      setUpdateMessage(t("{a0} restored to its previous version.", { a0: item.title }));
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not restore {a0}: {a1}", { a0: item.title, a1: String(error) }));
    }
  }

  async function deleteBackup(item: BackupItem) {
    if (!targetDirectory || !window.confirm(t("Permanently delete this backup of \"{a0}\"?", { a0: item.title }))) return;
    try {
      await invoke("delete_chart_backup", { backupId: item.backupId, path: targetDirectory });
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not delete this backup: {a0}", { a0: String(error) }));
    }
  }

  async function runDiagnostics() {
    if (!targetDirectory) return;
    setDiagnosticLoading(true);
    setUpdateMessage("");
    try {
      setDiagnostic(await invoke<DiagnosticReport>("diagnose_library", { path: targetDirectory }));
    } catch (error) {
      setUpdateMessage(t("Diagnostics failed: {a0}", { a0: String(error) }));
    } finally {
      setDiagnosticLoading(false);
    }
  }

  async function chooseChartArchive() {
    if (!isTauri() || !targetDirectory || importLoading) return;
    const selected = await open({
      directory: false,
      filters: [{ name: "Chart archive", extensions: ["zip", "7z", "rar"] }],
      multiple: true,
      title: t("Import chart archives")
    });
    if (!selected) return;
    await inspectArchives(Array.isArray(selected) ? selected : [selected]);
  }

  async function confirmChartImports() {
    if (!importInspections.length || !targetDirectory) return;
    const singleConflict = importInspections.length === 1 && Boolean(importInspections[0].conflictPath);
    const pending = singleConflict
      ? importInspections
      : importInspections.filter((inspection) => !inspection.conflictPath);
    if (!pending.length) {
      setUpdateMessage(t("Every selected chart is already installed."));
      return;
    }
    setImportLoading(true);
    let imported = 0;
    let failed = 0;
    try {
      for (const inspection of pending) {
        try {
          await invoke("import_chart_archive", {
            allowDuplicate: singleConflict,
            archivePath: inspection.archivePath,
            targetDirectory
          });
          imported += 1;
        } catch {
          failed += 1;
        }
      }
      const skipped = importInspections.length - pending.length;
      setUpdateMessage([
        `${imported} chart${imported === 1 ? "" : "s"} imported.`,
        skipped ? t("{count} already installed.", { count: skipped }) : "",
        failed ? `${failed} failed.` : ""
      ].filter(Boolean).join(" "));
      setImportInspections([]);
      await refreshLibrary();
    } finally {
      setImportLoading(false);
    }
  }

  async function repairLocalLibrary() {
    if (!targetDirectory || repairLoading) return;
    setRepairLoading(true);
    try {
      const report = await invoke<RepairReport>("repair_library", { path: targetDirectory });
      setRepairReport(report);
      setUpdateMessage(
        t("Library repair removed {removed} temporary item(s) and found {invalid} incomplete chart folder(s).", { removed: report.removedTemporaryItems, invalid: report.invalidChartPaths.length })
      );
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Library repair failed: {a0}", { a0: String(error) }));
    } finally {
      setRepairLoading(false);
    }
  }

  function createLocalPack() {
    const chartPaths = installedCharts
      .filter((chart) => selectedInstalled.has(chart.path) && chart.playable)
      .map((chart) => chart.path);
    if (!chartPaths.length) return;
    const name = window.prompt(t("Name this local pack:"));
    if (!name?.trim()) return;
    setLocalPacks((current) => [{
      chartPaths,
      createdAt: new Date().toISOString(),
      id: crypto.randomUUID(),
      name: name.trim()
    }, ...current]);
    setSelectedInstalled(new Set());
    setUpdateMessage(t("{a0} saved as a local pack.", { a0: name.trim() }));
  }

  async function exportLocalPack(pack: LocalPack) {
    if (!targetDirectory) return;
    const output = await save({
      defaultPath: `${pack.name.replace(/[<>:"/\\|?*]+/g, "").trim() || "UNCHARTABLE Pack"}.zip`,
      filters: [{ name: "ZIP archive", extensions: ["zip"] }],
      title: t("Export local chart pack")
    });
    if (!output) return;
    try {
      await invoke("export_local_pack", {
        chartPaths: pack.chartPaths,
        name: pack.name,
        outputPath: output,
        path: targetDirectory
      });
      setUpdateMessage(t("{a0} exported successfully.", { a0: pack.name }));
      await refreshLibrary();
    } catch (error) {
      setUpdateMessage(t("Could not export {a0}: {a1}", { a0: pack.name, a1: String(error) }));
    }
  }

  function toggleInstalledSelection(path: string) {
    setSelectedInstalled((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  async function enableSelectedUpdates() {
    const selected = installedCharts.filter((chart) => selectedInstalled.has(chart.path));
    for (const chart of selected) {
      const match = manualMatchesByPath.get(chart.path);
      if (chart.managed && chart.chartId) await setChartUpdates(chart, true);
      else if (match) await adoptManualChart(chart, match);
    }
    setSelectedInstalled(new Set());
    await refreshLibrary();
  }

  async function removeSelectedCharts() {
    const selected = installedCharts.filter((chart) => selectedInstalled.has(chart.path) && chart.managed && chart.chartId);
    if (!selected.length || !window.confirm(t("Move {a0} selected chart{a1} to trash?", { a0: selected.length, a1: selected.length === 1 ? "" : "s" }))) return;
    let removed = 0;
    for (const chart of selected) {
      try {
        await invoke("trash_installed_chart", { chartId: chart.chartId, path: targetDirectory });
        removed += 1;
      } catch {
        // Continue so one damaged chart does not block the batch.
      }
    }
    setSelectedInstalled(new Set());
    setUpdateMessage(t("{a0} selected chart{a1} moved to trash.", { a0: removed, a1: removed === 1 ? "" : "s" }));
    await refreshLibrary();
  }

  async function launchGame() {
    try {
      await invoke("launch_unbeatable");
    } catch (error) {
      setUpdateMessage(t("Could not launch UNBEATABLE: {a0}", { a0: String(error) }));
    }
  }

  async function cancelInstall(chartId: string) {
    try {
      await invoke("cancel_install", { chartId });
      setUpdateMessage(t("Cancelling the installation..."));
    } catch (error) {
      setUpdateMessage(t("Could not cancel the installation: {a0}", { a0: String(error) }));
    }
  }

  function clearFinishedDownloads() {
    setInstalling((current) => Object.fromEntries(
      Object.entries(current).filter(([, entry]) => entry.progress.stage !== "complete" && !entry.error)
    ));
  }

  async function resumePausedDownloads() {
    const paused = Object.values(installing).filter((entry) => Boolean(entry.error));
    for (const entry of paused) await install(entry.chart);
  }

  return (
    <div className="app-frame">
      <header className="titlebar" data-tauri-drag-region>
        <button className="brand" onClick={() => setView("charts")} type="button">
          <img alt="" src="/unchartable.png" />
          <span>UNCHARTABLE</span>
        </button>
        <nav aria-label={t("Application")} className="tabs" data-tauri-drag-region>
          <NavButton active={view === "charts"} icon={<Library />} label={t("Charts")} onClick={() => setView("charts")} />
          <NavButton active={view === "packs"} icon={<Package />} label={t("Packs")} onClick={() => setView("packs")} />
          <NavButton
            active={view === "downloads"}
            badge={activeInstalls || undefined}
            icon={<HardDrive />}
            label={t("Library")}
            onClick={() => setView("downloads")}
          />
          <NavButton
            active={view === "updates"}
            badge={updateCandidates.length || undefined}
            icon={<RefreshCw />}
            label={t("Updates")}
            onClick={() => {
              setView("updates");
              void checkUpdates(false);
            }}
          />
          <NavButton active={view === "settings"} icon={<Settings />} label={t("Settings")} onClick={() => setView("settings")} />
        </nav>
        <div className="titlebar-end" data-tauri-drag-region>
          <button className="launch-button" onClick={() => void launchGame()} title={t("Launch UNBEATABLE through Steam")} type="button">
            <Gamepad2 /> <span>{t("Play")}</span>
          </button>
          <WindowControls />
        </div>
      </header>

      {whatsNewOpen ? <WhatsNew onClose={() => setWhatsNewOpen(false)} version={appPackage.version} /> : null}
      {detailsChart ? (
        <ChartDetailsPanel
          chart={detailsChart}
          installed={installedIds.has(detailsChart.id)}
          installing={Boolean(installing[detailsChart.id]?.progress && installing[detailsChart.id]?.progress?.stage !== "failed" && installing[detailsChart.id]?.progress?.stage !== "complete")}
          loadDetails={fetchChartDetails}
          onClose={closeDetails}
          onInstall={() => void install(detailsChart)}
          onOpenLink={(url) => void openExternalUrl(url)}
          onPreview={() => togglePreview(detailsChart)}
          onSearch={(text) => {
            setDetailsChart(null);
            setView("charts");
            setQueryInput(text);
          }}
          previewing={previewingId === detailsChart.id}
          siteOrigin={API_ORIGIN}
          siteUrl={buildChartPublicUrl(detailsChart)}
        />
      ) : null}
      <main className="page" key={view} ref={mainRef}>
        {appUpdate?.available && !appUpdateBannerHidden && view !== "settings" ? (
          <div className="app-update-banner">
            <Sparkles />
            <div>
              <strong>{t("UNCHARTABLE v{version} is available", { version: appUpdate.latestVersion })}</strong>
              <span>{t("you have v{version}", { version: appUpdate.currentVersion })}{appUpdateProgress ? ` · ${appUpdateProgress.stage}${appUpdatePercent !== null ? ` ${appUpdatePercent}%` : ""}` : ""}</span>
            </div>
            <button onClick={() => setView("settings")} type="button">{t("what's new")}</button>
            <button className="app-update-primary" disabled={Boolean(appUpdateProgress)} onClick={() => void installAppUpdate()} type="button">
              <Download /> {appUpdate.installKind === "manual" ? t("download") : t("update now")}
            </button>
            <button aria-label={t("Hide update notice")} className="icon-only" onClick={() => setAppUpdateBannerHidden(true)} type="button"><X /></button>
          </div>
        ) : null}
        {view === "charts" ? (
          <>
            <header className="page-header">
              <div className="page-title"><h1>{t("Charts")}</h1><p>{t("{count} community charts", { count: catalog.count })}</p></div>
            </header>

            <section className="filter-bar">
              <label className="search-field">
                <Search />
                <input
                  aria-label={t("Search charts")}
                  onChange={(event) => setQueryInput(event.target.value)}
                  placeholder={t("search title, artist, or charter")}
                  value={queryInput}
                />
                {queryInput ? (
                  <button aria-label={t("Clear search")} onClick={() => setQueryInput("")} type="button"><X /></button>
                ) : null}
              </label>
              <Select
                icon={<SlidersHorizontal />}
                label={t("Difficulty")}
                onChange={(value) => {
                  setDifficulty(value);
                  setPage(0);
                }}
                options={difficulties.map((value) => ({ value, label: value || t("all difficulties") }))}
                value={difficulty}
              />
              <Select
                icon={<ListFilter />}
                label={t("Sort by")}
                onChange={(value) => {
                  setSortField(value);
                  setPage(0);
                }}
                options={[
                  { value: "date", label: t("release date") },
                  { value: "downloads", label: t("downloads") },
                  { value: "likes", label: t("likes") },
                  { value: "views", label: t("views") }
                ]}
                value={sortField}
              />
              <button
                aria-label={sortDescending ? t("Highest first") : t("Lowest first")}
                className="toggle-button sort-direction"
                onClick={() => {
                  setSortDescending((current) => !current);
                  setPage(0);
                }}
                title={sortDescending ? t("Highest first") : t("Lowest first")}
                type="button"
              >
                {sortDescending ? <ArrowDownWideNarrow /> : <ArrowUpNarrowWide />}
                {sortField === "date" ? (sortDescending ? t("newest") : t("oldest")) : sortDescending ? t("most") : t("least")}
              </button>
              <button
                aria-pressed={rankedOnly}
                className={rankedOnly ? "toggle-button toggle-button-active" : "toggle-button"}
                onClick={() => {
                  setRankedOnly((current) => !current);
                  setPage(0);
                }}
                type="button"
              >
                <Gauge /> {t("ranked")}
              </button>
            </section>

            {!appState?.directoryExists ? (
              <button className="setup-banner" onClick={() => setView("settings")} type="button">
                <FolderOpen />
                <span><strong>{t("Confirm your CustomSongs folder")}</strong> {t("before installing your first chart.")}</span>
                <ChevronRight />
              </button>
            ) : null}

            {catalogError ? (
              <section aria-live="polite" className="empty-state" role="status">
                <ShieldCheck />
                <h2>{t("Chart catalog unavailable")}</h2>
                <p>{catalogError}</p>
                <button onClick={() => void loadCharts()} type="button"><RefreshCw /> {t("try again")}</button>
              </section>
            ) : loading ? (
              <section className="loading-state"><LoaderCircle /><span>{t("loading charts")}</span></section>
            ) : catalog.charts.length === 0 ? (
              <section className="empty-state"><Search /><h2>{t("No charts found")}</h2><p>{t("Try a different title, artist, or difficulty.")}</p></section>
            ) : (
              <section className="chart-grid">
                {catalog.charts.map((chart) => (
                  <ChartCard
                    chart={chart}
                    entry={installing[chart.id]}
                    installed={installedIds.has(chart.id)}
                    key={chart.id}
                    onInstall={() => void install(chart)}
                    onOpen={() => setDetailsChart(chart)}
                    onPreview={() => togglePreview(chart)}
                    previewError={previewErrorId === chart.id}
                    previewing={previewingId === chart.id}
                  />
                ))}
              </section>
            )}

            <footer className="pagination">
              <button disabled={page === 0 || loading} onClick={() => setPage((current) => Math.max(0, current - 1))} type="button">
                <ChevronLeft /> {t("previous")}
              </button>
              <span>{t("page {number}", { number: page + 1 })}</span>
              <button disabled={catalog.nextPage === null || catalog.charts.length < 24 || loading} onClick={() => setPage(catalog.nextPage ?? page)} type="button">
                {t("next")} <ChevronRight />
              </button>
            </footer>
          </>
        ) : null}

        {view === "packs" ? (
          <>
            <header className="page-header">
              <div className="page-title"><h1>{t("Packs")}</h1><p>{t("{count} collections", { count: packCatalog.count })}</p></div>
            </header>
            <section className="filter-bar pack-filter">
              <label className="search-field">
                <Search />
                <input
                  aria-label={t("Search packs")}
                  onChange={(event) => setPackQueryInput(event.target.value)}
                  placeholder={t("search pack name or creator")}
                  value={packQueryInput}
                />
                {packQueryInput ? <button aria-label={t("Clear search")} onClick={() => setPackQueryInput("")} type="button"><X /></button> : null}
              </label>
            </section>
            {packError ? (
              <section aria-live="polite" className="empty-state" role="status"><CircleAlert /><h2>{t("Pack catalog unavailable")}</h2><p>{packError}</p><button onClick={() => void loadPacks()} type="button"><RefreshCw /> {t("try again")}</button></section>
            ) : packsLoading ? (
              <section className="loading-state"><LoaderCircle /><span>{t("loading packs")}</span></section>
            ) : packCatalog.packs.length === 0 ? (
              <section className="empty-state"><Package /><h2>{t("No packs found")}</h2><p>{t("Try a different search.")}</p></section>
            ) : (
              <section className="pack-grid">
                {packCatalog.packs.map((pack) => {
                  const selected = packSelections[pack.id] ?? new Set<string>();
                  const remaining = pack.charts.filter((chart) => selected.has(chart.id) && !installedIds.has(chart.id)).length;
                  return (
                    <article className="pack-card" key={pack.id}>
                      <div className="pack-card-head">
                        <div>
                          <h2>{pack.name}</h2>
                          {pack.owner?.displayName ? <small className="pack-owner">{t("by {name}", { name: pack.owner.displayName })}</small> : null}
                          <p>{pack.description || t("{count} charts ready to install.", { count: pack.chartCount })}</p>
                        </div>
                        <span>{pack.chartCount}</span>
                      </div>
                      <div className="pack-chart-list">
                        {pack.charts.map((chart) => {
                          const installed = installedIds.has(chart.id);
                          const checked = selected.has(chart.id);
                          return (
                            <div className={installed ? "pack-chart pack-chart-installed" : "pack-chart"} key={chart.id}>
                              <button
                                aria-label={t(checked ? "Deselect {title}" : "Select {title}", { title: chart.title })}
                                className="pack-chart-check"
                                disabled={installed}
                                onClick={() => togglePackChart(pack.id, chart.id)}
                                type="button"
                              >
                                {installed || checked ? <CheckSquare /> : <Square />}
                              </button>
                              <button
                                className="pack-chart-open"
                                onClick={() => setDetailsChart(chart)}
                                onPointerEnter={() => void fetchChartDetails(chart.id).catch(() => undefined)}
                                title={t("Show details")}
                                type="button"
                              >
                                <CoverImage chart={chart} />
                                <span><strong>{chart.title}</strong><small>{installed ? t("installed") : `${chart.artist} · ${chart.charterName}`}</small></span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      <button className="pack-install-button" disabled={remaining === 0} onClick={() => void installPack(pack)} type="button">
                        <Package /> {remaining === 0 ? t("selected charts installed") : t("install {count} selected", { count: remaining })}
                      </button>
                    </article>
                  );
                })}
              </section>
            )}
            <footer className="pagination">
              <button disabled={packPage === 0 || packsLoading} onClick={() => setPackPage((current) => Math.max(0, current - 1))} type="button"><ChevronLeft /> {t("previous")}</button>
              <span>{t("page {number}", { number: packPage + 1 })}</span>
              <button disabled={packCatalog.nextPage === null || packCatalog.packs.length < 12 || packsLoading} onClick={() => setPackPage(packCatalog.nextPage ?? packPage)} type="button">{t("next")} <ChevronRight /></button>
            </footer>
          </>
        ) : null}

        {view === "updates" ? (
          <>
            <header className="page-header">
              <div className="page-title"><h1>{t("Updates")}</h1><p>{updatesLoading ? t("Checking…") : updateCandidates.length ? t("{count} available", { count: updateCandidates.length }) : t("Everything is current")}</p></div>
              <div className="download-header-actions">
                <button disabled={updatesLoading} onClick={() => void checkUpdates()} type="button"><RefreshCw className={updatesLoading ? "spin" : ""} /> {t("check now")}</button>
                <button disabled={!updateCandidates.length || updatesLoading} onClick={() => void installUpdates(updateCandidates)} type="button"><Download /> {t("update all")}</button>
              </div>
            </header>
            {updateMessage && !updatesLoading ? <div className="status-banner"><PackageCheck /> {updateMessage}</div> : null}
            {updatesLoading && updateCandidates.length === 0 ? (
              <section className="loading-state"><LoaderCircle /><span>{t("checking installed versions")}</span></section>
            ) : updateCandidates.length === 0 ? (
              <section className="empty-state"><PackageCheck /><h2>{t("Everything is current")}</h2><p>{t("Managed charts will be checked again automatically.")}</p></section>
            ) : (
              <section className="update-list">
                {updateCandidates.map((candidate) => (
                  <article className="update-row" key={candidate.chart.id}>
                    <CoverImage chart={candidate.chart} />
                    <div>
                      <h2>{candidate.chart.title}</h2>
                      <p>{candidate.chart.artist} · charted by {candidate.chart.charterName}</p>
                      <small>{t("installed {installed} · published {published}", { installed: candidate.installedVersion ? formatTimestamp(candidate.installedVersion, true) : t("unknown"), published: formatTimestamp(candidate.latestVersion, true) })}</small>
                    </div>
                    <button onClick={() => void installUpdates([candidate])} type="button"><Download /> {t("update")}</button>
                  </article>
                ))}
              </section>
            )}
            {backups.length > 0 ? (
              <section className="library-section">
                <div className="section-heading"><h2>{t("Previous versions")}</h2><span>{backups.length}</span></div>
                <div className="backup-list">
                  {backups.map((item) => (
                    <article className="backup-row" key={item.backupId}>
                      <History />
                      <div><strong>{item.title}</strong><small>{formatBytes(item.sizeBytes)} · {t("saved {date}", { date: formatTimestamp(item.createdAt, true) })}</small></div>
                      <button onClick={() => void restoreBackup(item)} title={t("restore this version")} type="button"><Undo2 /> {t("restore")}</button>
                      <button className="danger-icon" onClick={() => void deleteBackup(item)} title={t("delete backup")} type="button"><Trash2 /></button>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {view === "downloads" ? (
          <>
            <header className="page-header">
              <div className="page-title"><h1>{t("Library")}</h1><p>{t("{count} installed", { count: installedCharts.length })}{activeInstalls ? ` · ${t("{count} downloading", { count: activeInstalls })}` : ""}</p></div>
              <div className="download-header-actions">
                <button disabled={importLoading} onClick={() => void chooseChartArchive()} type="button">
                  <Upload /> {importLoading ? t("checking archive") : t("import archive")}
                </button>
                <button disabled={repairLoading} onClick={() => void repairLocalLibrary()} type="button">
                  <Hammer className={repairLoading ? "spin" : ""} /> {t("repair")}
                </button>
                <button
                  disabled={libraryLoading}
                  onClick={() => void refreshLibrary().then(() => setUpdateMessage(t("Library refreshed.")))}
                  type="button"
                >
                  <RefreshCw className={libraryLoading ? "spin" : ""} /> {t("refresh")}
                </button>
                {Object.values(installing).some((entry) => entry.error) ? (
                  <button onClick={() => void resumePausedDownloads()} type="button"><Play /> {t("resume all")}</button>
                ) : null}
                {Object.values(installing).some((entry) => entry.progress.stage === "complete" || entry.error) ? (
                  <button onClick={clearFinishedDownloads} type="button"><Trash2 /> {t("clear finished")}</button>
                ) : null}
              </div>
            </header>
            {updateMessage ? <div className="status-banner"><PackageCheck /> {updateMessage}</div> : null}
            {importInspections.length ? (
              <section className={importInspections.every((inspection) => inspection.conflictPath) ? "import-review import-review-conflict" : "import-review import-review-ready"}>
                <div className="import-review-icon" aria-hidden="true"><Archive /></div>
                <div className="import-review-copy">
                  <div className="import-review-heading">
                    <h2>{importInspections.length === 1 ? t("Archive checked") : t("{count} archives checked", { count: importInspections.length })}</h2>
                  </div>
                  <div className="import-review-list">
                    {importInspections.map((inspection, index) => (
                      <article className={inspection.conflictPath ? "import-review-item import-review-item-conflict" : "import-review-item"} key={`${inspection.archivePath}-${index}`}>
                        <div>
                          <h2>{inspection.title}</h2>
                          <div className="import-review-meta">
                            <span>{inspection.artist}</span>
                            <span>{t("charted by {name}", { name: inspection.charter })}</span>
                            <span>{formatBytes(inspection.archiveSizeBytes)}</span>
                          </div>
                        </div>
                        <span className="archive-format">{inspection.archiveFormat}</span>
                        {inspection.conflictPath
                          ? <CircleAlert aria-label={t("already installed")} />
                          : <ShieldCheck aria-label={t("ready to install")} />}
                      </article>
                    ))}
                  </div>
                </div>
                <div className="import-review-actions">
                  <button className="import-confirm-button" disabled={importLoading} onClick={() => void confirmChartImports()} type="button">
                    <Upload /> {
                      importInspections.length === 1 && importInspections[0].conflictPath
                        ? t("install another copy")
                        : `install ${importInspections.filter((inspection) => !inspection.conflictPath).length}`
                    }
                  </button>
                  <button className="import-cancel-button" onClick={() => setImportInspections([])} type="button"><X /> {t("cancel")}</button>
                </div>
              </section>
            ) : null}
            {repairReport?.invalidChartPaths.length ? (
              <section className="repair-report">
                <CircleAlert />
                <div>
                  <strong>{t("{count} incomplete chart folder(s) need manual attention.", { count: repairReport.invalidChartPaths.length })}</strong>
                  <small>{repairReport.invalidChartPaths.slice(0, 3).join(" / ")}</small>
                </div>
                <button onClick={() => void openTargetDirectory()} type="button"><FolderOpen /> {t("open folder")}</button>
              </section>
            ) : null}
            {Object.values(installing).length > 0 ? (
              <section className="library-section">
                <div className="section-heading">
                  <div><h2>{t("Download queue")}</h2></div>
                  <span>{Object.values(installing).length}</span>
                </div>
                <div className="download-list">
                  {Object.values(installing).reverse().map((entry) => (
                    <DownloadRow
                      entry={entry}
                      key={entry.chart.id}
                      onCancel={() => void cancelInstall(entry.chart.id)}
                      onRetry={() => void install(entry.chart)}
                    />
                  ))}
                </div>
              </section>
            ) : null}
            {duplicateGroups.length ? (
              <section className="library-section duplicate-section">
                <div className="section-heading">
                  <div>
                    <h2>{t("Possible duplicates")}</h2>
                    <p className="duplicate-summary">
                      {t("{count} chart(s) installed more than once", { count: duplicateGroups.length })} ·{" "}
                      {t("{size} can be freed", { size: formatBytes(duplicateGroups.reduce((total, group) => total + group.reclaimableBytes, 0)) })}
                    </p>
                  </div>
                  <button className="danger-button" disabled={duplicateBusy} onClick={() => void trashAllDuplicates()} type="button">
                    <CopyX /> {t("keep one of each")}
                  </button>
                </div>
                <div className="duplicate-list">
                  {duplicateGroups.map((group) => (
                    <article className="duplicate-group" key={group.members.map((member) => member.path).join("|")}>
                      <header>
                        <strong>{group.title}</strong>
                        <span className={`duplicate-reason duplicate-reason-${group.reason}`}>{t(duplicateReasonLabel(group.reason))}</span>
                      </header>
                      {group.members.map((member) => (
                        <div className={member.keep ? "duplicate-member duplicate-member-keep" : "duplicate-member"} key={member.path}>
                          <div>
                            <span className="duplicate-folder">{member.folderName}</span>
                            <small>
                              {[member.charter ? t("by {name}", { name: member.charter }) : null, member.managed ? t("managed") : t("manual"), member.playable ? null : t("incomplete"), formatBytes(member.sizeBytes)]
                                .filter(Boolean)
                                .join(" · ")}
                            </small>
                          </div>
                          {member.keep ? (
                            <span className="duplicate-keep"><Check /> {t("keep")}</span>
                          ) : (
                            <button disabled={duplicateBusy} onClick={() => void trashDuplicate(member.path)} type="button"><Trash2 /> {t("trash")}</button>
                          )}
                        </div>
                      ))}
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
            <section className="library-section">
              <div className="section-heading">
                <div><h2>{t("Installed")}</h2></div>
                <div className="installed-heading-tools">
                  <label className="installed-search">
                    <Search />
                    <input
                      aria-label={t("Search installed charts")}
                      onChange={(event) => setInstalledQuery(event.target.value)}
                      placeholder={t("search installed charts")}
                      type="search"
                      value={installedQuery}
                    />
                  </label>
                  <button
                    className="enable-all-updates"
                    disabled={bulkUpdatesLoading || !canEnableAllUpdates}
                    onClick={() => void enableAllChartUpdates()}
                    title={t("link recognized local charts and enable all automatic updates")}
                    type="button"
                  >
                    <RefreshCw className={bulkUpdatesLoading ? "spin" : ""} />
                    {bulkUpdatesLoading ? t("enabling") : canEnableAllUpdates ? t("enable all updates") : t("updates enabled")}
                  </button>
                  <span>{visibleInstalledCharts.length}</span>
                </div>
              </div>
              {selectedInstalled.size > 0 ? (
                <div className="library-toolbar">
                  <div className="batch-actions">
                    <span>{t("{count} selected", { count: selectedInstalled.size })}</span>
                    <button onClick={() => void enableSelectedUpdates()} type="button"><RefreshCw /> {t("enable updates")}</button>
                    <button onClick={createLocalPack} type="button"><Package /> {t("create pack")}</button>
                    <button className="danger-button" onClick={() => void removeSelectedCharts()} type="button"><Trash2 /> {t("trash")}</button>
                    <button onClick={() => setSelectedInstalled(new Set())} type="button"><X /> {t("clear")}</button>
                  </div>
                </div>
              ) : null}
            {libraryLoading && installedCharts.length === 0 ? (
              <section className="loading-state"><LoaderCircle /><span>{t("scanning CustomSongs")}</span></section>
            ) : installedCharts.length === 0 ? (
              <section className="empty-state">
                <HardDrive /><h2>{t("No charts found")}</h2><p>{t("Install a chart or refresh after adding one manually.")}</p>
              </section>
            ) : visibleInstalledCharts.length === 0 ? (
              <section className="empty-state compact-empty">
                <Search /><h2>{t("No matching charts")}</h2><p>{t("Try another title, artist, charter, or folder name.")}</p>
              </section>
            ) : (
              <section className="installed-list">
                {pagedInstalledCharts.map((chart) => {
                  const manualMatch = manualMatchesByPath.get(chart.path);
                  return (
                  <article
                    className={selectedInstalled.has(chart.path) ? "installed-row installed-row-selected" : "installed-row"}
                    key={chart.path}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest("button")) return;
                      toggleInstalledSelection(chart.path);
                    }}
                  >
                    <button
                      aria-label={t(selectedInstalled.has(chart.path) ? "Deselect {title}" : "Select {title}", { title: chart.title })}
                      className="selection-button"
                      onClick={() => toggleInstalledSelection(chart.path)}
                      type="button"
                    >
                      {selectedInstalled.has(chart.path) ? <CheckSquare /> : <Square />}
                    </button>
                    <InstalledCover chart={chart} match={manualMatch} />
                    <div className="installed-copy">
                      <div className="installed-title">
                        <h2>{chart.title}</h2>
                      </div>
                      <p>
                        {[chart.artist, chart.charter ? t("charted by {name}", { name: chart.charter }) : null].filter(Boolean).join(" · ") || chart.folderName}
                      </p>
                      <small>
                        {formatBytes(chart.sizeBytes)} · {chart.playable ? t("chart files found") : t("missing chart text or audio")}
                        {chart.installedAt ? ` · ${t("installed {date}", { date: formatTimestamp(chart.installedAt) })}` : ""}
                      </small>
                      <small className={`identity-status ${!chart.playable ? "identity-problem" : chart.managed ? "identity-managed" : manualMatch ? "identity-match" : "identity-manual"}`}>
                        {!chart.playable
                          ? t("problem: chart text or supported audio is missing")
                          : chart.managed
                            ? t("managed: linked by its UNCHARTABLE chart ID")
                            : manualMatch
                              ? t("recognized: title, artist, charter, and duration match")
                              : t("manual: no unique safe match was found")}
                      </small>
                      {manualMatch ? (
                        <small className="manual-match">
                          <Link2 />
                          found on UNCHARTABLE as {manualMatch.chart.title} by {manualMatch.chart.charterName}
                        </small>
                      ) : null}
                    </div>
                    <div className="installed-actions">
                      <button aria-label={t("Open CustomSongs folder")} onClick={() => void openTargetDirectory()} title={t("open folder")} type="button">
                        <FolderOpen />
                      </button>
                      {chart.managed ? (
                        <button
                          aria-label={t(chart.updatesEnabled ? "Disable updates for {title}" : "Enable updates for {title}", { title: chart.title })}
                          className={chart.updatesEnabled ? "updates-icon updates-icon-on" : "updates-icon"}
                          onClick={() => void setChartUpdates(chart, !chart.updatesEnabled)}
                          title={chart.updatesEnabled ? t("automatic updates on") : t("automatic updates off")}
                          type="button"
                        >
                          <RefreshCw />
                        </button>
                      ) : manualMatch ? (
                        <button
                          aria-label={t("Enable automatic updates for {title}", { title: chart.title })}
                          className="adopt-sync-icon"
                          onClick={() => void adoptManualChart(chart, manualMatch)}
                          title={t("enable automatic updates")}
                          type="button"
                        >
                          <RefreshCw />
                        </button>
                      ) : null}
                      {chart.managed ? (
                        <button
                          aria-label={t("Move {title} to trash", { title: chart.title })}
                          className="danger-icon"
                          onClick={() => void removeInstalled(chart)}
                          title={t("move to trash")}
                          type="button"
                        >
                          <Trash2 />
                        </button>
                      ) : null}
                    </div>
                  </article>
                  );
                })}
              </section>
            )}
            {visibleInstalledCharts.length > installedVisibleLimit ? (
              <button className="load-more-button" onClick={() => setInstalledVisibleLimit((current) => current + 40)} type="button">
                {t("show more charts")}
              </button>
            ) : null}
            </section>
            {localPacks.length > 0 ? (
              <section className="library-section">
                <div className="section-heading"><h2>{t("Local packs")}</h2><span>{localPacks.length}</span></div>
                <div className="local-pack-list">
                  {localPacks.map((pack) => (
                    <article className="local-pack-row" key={pack.id}>
                      <Package />
                      <div><strong>{pack.name}</strong><small>{t("{count} charts · created {date}", { count: pack.chartPaths.length, date: formatTimestamp(pack.createdAt) })}</small></div>
                      <button onClick={() => void exportLocalPack(pack)} type="button"><Archive /> {t("export ZIP")}</button>
                      <button className="danger-icon" onClick={() => setLocalPacks((current) => current.filter((item) => item.id !== pack.id))} title={t("delete local pack")} type="button"><Trash2 /></button>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
            {trashItems.length > 0 ? (
              <section className="trash-section">
                <div className="section-heading">
                  <h2>{t("Trash")}</h2>
                  <div className="section-heading-actions">
                    <span>{trashItems.length}</span>
                    <button onClick={() => void emptyTrash()} type="button"><Trash2 /> {t("empty trash")}</button>
                  </div>
                </div>
                <div className="trash-list">
                  {trashItems.map((item) => (
                    <article className="trash-row" key={item.trashId}>
                      <Trash2 />
                      <div><strong>{item.title}</strong><small>{formatBytes(item.sizeBytes)} · {t("deleted {date}", { date: formatTimestamp(item.deletedAt, true) })}</small></div>
                      <button onClick={() => void restoreTrash(item)} type="button"><RotateCcw /> {t("restore")}</button>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {view === "settings" ? (
          <>
            <header className="page-header settings-header">
              <div className="page-title"><h1>{t("Settings")}</h1><p>UNCHARTABLE v{appPackage.version}</p></div>
            </header>
            <section className="settings-panel">
              <div className="setting-row">
                <div className="setting-copy">
                  <Sparkles />
                  <div>
                    <h2>{t("App updates")}</h2>
                    <p>
                      {appUpdate
                        ? appUpdate.available
                          ? `${t("Version {version} is ready.", { version: appUpdate.latestVersion })} ${appUpdate.installKind === "manual" ? t("This installation updates through your package manager or the release page.") : t("It downloads, checks its SHA-256 and restarts the app.")}`
                          : t("You're on the latest version (v{version}).", { version: appUpdate.currentVersion })
                        : t("Check GitHub for a newer UNCHARTABLE release.")}
                    </p>
                  </div>
                </div>
                <div className="app-update-actions">
                  <button
                    aria-pressed={checkAppUpdatesOnStart}
                    className={checkAppUpdatesOnStart ? "switch-control switch-control-on" : "switch-control"}
                    onClick={() => {
                      const next = !checkAppUpdatesOnStart;
                      setCheckAppUpdatesOnStart(next);
                      localStorage.setItem("unchartable:app-update-check", next ? "on" : "off");
                    }}
                    title={t("check for app updates on launch")}
                    type="button"
                  >
                    <span /> {checkAppUpdatesOnStart ? t("on launch") : t("manual")}
                  </button>
                  <button disabled={appUpdateChecking || Boolean(appUpdateProgress)} onClick={() => void checkAppUpdate(true)} type="button">
                    <RefreshCw className={appUpdateChecking ? "spin" : ""} /> {t("check now")}
                  </button>
                </div>
              </div>
              {appUpdateError ? <div className="inline-status inline-status-error"><CircleAlert /> {appUpdateError}</div> : null}
              {appUpdateCheckedAt && !appUpdateError && !appUpdateChecking ? (
                <div className="inline-status"><Check /> {t("Checked at {time}", { time: new Date(appUpdateCheckedAt).toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" }) })}</div>
              ) : null}
              {appUpdate?.available ? (
                <article className="release-card">
                  <header className="release-card-head">
                    <div>
                      <h2>{appUpdate.title}</h2>
                      {appUpdate.publishedAt ? <small className="release-date">{t("Released {date}", { date: formatTimestamp(appUpdate.publishedAt) })}</small> : null}
                      <div className="release-badges">
                        <span>v{appUpdate.currentVersion} → v{appUpdate.latestVersion}</span>
                        {appUpdate.assetSize ? <span>{formatBytes(appUpdate.assetSize)}</span> : null}
                      </div>
                    </div>
                    <div className="release-card-actions">
                      <button className="app-update-primary" disabled={Boolean(appUpdateProgress)} onClick={() => void installAppUpdate()} type="button">
                        <Download /> {appUpdate.installKind === "manual" ? t("open release page") : appUpdateProgress ? t(appUpdateProgress.stage) : t("update and restart")}
                      </button>
                      <button className="secondary-button" onClick={() => void openReleaseLink(appUpdate.releaseUrl)} type="button">
                        <ExternalLink /> GitHub
                      </button>
                    </div>
                  </header>
                  {appUpdateProgress ? (
                    <div className="release-progress" role="progressbar" aria-valuenow={appUpdatePercent ?? undefined}>
                      <span style={{ width: `${appUpdatePercent ?? 100}%` }} />
                    </div>
                  ) : null}
                  <ReleaseNotes markdown={appUpdate.notes} onLink={(url) => void openReleaseLink(url)} />
                </article>
              ) : null}
              <div className="settings-divider" />
              <div className="setting-row">
                <div className="setting-copy">
                  {theme === "dark" ? <Moon /> : <Sun />}
                  <div>
                    <h2>{t("Appearance")}</h2>
                    <p>{t("Choose one visual mode. Your preference stays on this device.")}</p>
                  </div>
                </div>
                <div className="theme-selector" aria-label={t("Appearance")}>
                  <button
                    aria-pressed={theme === "light"}
                    className={theme === "light" ? "theme-option theme-option-active" : "theme-option"}
                    onClick={() => setTheme("light")}
                    type="button"
                  >
                    <Sun /> {t("light")}
                  </button>
                  <button
                    aria-pressed={theme === "dark"}
                    className={theme === "dark" ? "theme-option theme-option-active" : "theme-option"}
                    onClick={() => setTheme("dark")}
                    type="button"
                  >
                    <Moon /> {t("dark")}
                  </button>
                </div>
              </div>
              <div className="settings-divider" />
              <div className="setting-row">
                <div className="setting-copy">
                  <Languages />
                  <div>
                    <h2>{t("Language")}</h2>
                    <p>{t("Choose the language of the app.")}</p>
                  </div>
                </div>
                <div className="theme-selector" aria-label={t("Language")}>
                  {(["en", "pt"] as const).map((option) => (
                    <button
                      aria-pressed={language === option}
                      className={language === option ? "theme-option theme-option-active" : "theme-option"}
                      key={option}
                      onClick={() => changeLanguage(option)}
                      type="button"
                    >
                      {option === "en" ? "English" : "Português"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-divider" />
              <div className="setting-row">
                <div className="setting-copy">
                  <RefreshCw />
                  <div>
                    <h2>{t("Automatic chart updates")}</h2>
                    <p>{t("Replace managed charts when UNCHARTABLE publishes a newer version.")}</p>
                  </div>
                </div>
                <button
                  aria-pressed={automaticUpdates}
                  className={automaticUpdates ? "switch-control switch-control-on" : "switch-control"}
                  onClick={() => {
                    const next = !automaticUpdates;
                    setAutomaticUpdates(next);
                    localStorage.setItem("unchartable:auto-updates", next ? "on" : "off");
                  }}
                  type="button"
                >
                  <span /> {automaticUpdates ? t("on") : t("off")}
                </button>
              </div>
              <div className="settings-divider" />
              <div className="setting-row">
                <div className="setting-copy">
                  <History />
                  <div>
                    <h2>{t("Back up replaced charts")}</h2>
                    <p>{keepBackups
                      ? t("The old version is kept when a chart is updated or replaced. Restore it from Library.")
                      : t("The old version is deleted when a chart is updated or replaced, including your own edits.")}</p>
                  </div>
                </div>
                <button
                  aria-label={t("Back up replaced charts")}
                  aria-pressed={keepBackups}
                  className={keepBackups ? "switch-control switch-control-on" : "switch-control"}
                  onClick={() => {
                    const next = !keepBackups;
                    setKeepBackups(next);
                    localStorage.setItem(KEEP_BACKUPS_KEY, next ? "on" : "off");
                  }}
                  type="button"
                >
                  <span /> {keepBackups ? t("on") : t("off")}
                </button>
              </div>
              {updateMessage ? <div className="inline-status"><PackageCheck /> {updateMessage}</div> : null}
              <div className="settings-divider" />
              <div className="setting-copy">
                <FolderOpen />
                <div>
                  <h2>UNBEATABLE CustomSongs</h2>
                  <p>{t("UNCHARTABLE extracts verified chart archives directly into this folder.")}</p>
                </div>
              </div>
              <div className="folder-control">
                <code>{targetDirectory || t("No folder selected")}</code>
                <button onClick={() => void chooseDirectory()} type="button"><Folder /> {t("choose folder")}</button>
                {targetDirectory && isTauri() ? (
                  <button className="secondary-button" onClick={() => void openTargetDirectory()} type="button">
                    <ExternalLink /> {t("open folder")}
                  </button>
                ) : null}
              </div>
              <div className="security-note">
                <ShieldCheck />
                <p>{t("Chart ZIPs are downloaded securely, checked for unsafe files, and installed only after verification.")}</p>
              </div>
              <div className="settings-divider" />
              <div className="diagnostic-heading">
                <div className="setting-copy">
                  <Wrench />
                  <div>
                    <h2>{t("Library diagnostics")}</h2>
                    <p>{t("Review chart integrity, library size, trash, and rollback storage.")}</p>
                  </div>
                </div>
                <button disabled={diagnosticLoading || !targetDirectory} onClick={() => void runDiagnostics()} type="button">
                  <Wrench className={diagnosticLoading ? "spin" : ""} /> {t("run diagnostics")}
                </button>
              </div>
              {diagnostic ? (
                <div className="diagnostic-grid">
                  <DiagnosticStat label={t("Installed charts")} value={String(diagnostic.totalCharts)} />
                  <DiagnosticStat label={t("Managed / manual")} value={`${diagnostic.managedCharts} / ${diagnostic.manualCharts}`} />
                  <DiagnosticStat label={t("Problems")} value={String(diagnostic.invalidCharts)} warning={diagnostic.invalidCharts > 0} />
                  <DiagnosticStat label={t("Library size")} value={formatBytes(diagnostic.totalSizeBytes)} />
                  <DiagnosticStat label={t("In trash")} value={`${diagnostic.trashCount} · ${formatBytes(diagnostic.trashSizeBytes)}`} />
                  <DiagnosticStat label={t("Backups")} value={`${diagnostic.backupCount} · ${formatBytes(diagnostic.backupSizeBytes)}`} />
                </div>
              ) : null}
              <div className="settings-divider" />
              <div className="support-row">
                <div className="setting-copy">
                  <Bug />
                  <div>
                    <h2>{t("Report a bug")}</h2>
                    <p>{t("Open a GitHub report with the app version and operating system already included.")}</p>
                  </div>
                </div>
                <button
                  onClick={() => void openExternalUrl(buildBugReportUrl(appPackage.version, navigator.userAgent))}
                  type="button"
                >
                  <Bug /> {t("report bug")}
                </button>
              </div>
              <div className="settings-divider" />
              <div className="support-row">
                <div className="setting-copy">
                  <ExternalLink />
                  <div>
                    <h2>{t("Website")}</h2>
                    <p>{t("Browse charts, packs and your profile on unchartable.site.")}</p>
                  </div>
                </div>
                <button onClick={() => void openExternalUrl(API_ORIGIN)} type="button">
                  <ExternalLink /> {t("open site")}
                </button>
              </div>
            </section>
          </>
        ) : null}
      </main>
      {dropState ? (
        <div className={dropState === "valid" ? "drop-overlay drop-overlay-valid" : "drop-overlay drop-overlay-invalid"}>
          <div>
            {dropState === "valid" ? <Upload /> : <CircleAlert />}
            <strong>{dropState === "valid" ? "drop to import charts" : "unsupported files"}</strong>
            <span>{dropState === "valid" ? "ZIP, 7Z, and RAR archives are checked before installation" : "drop only ZIP, 7Z, or RAR chart archives"}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DiagnosticStat({ label, value, warning = false }: { label: string; value: string; warning?: boolean }) {
  return (
    <div className={warning ? "diagnostic-stat diagnostic-stat-warning" : "diagnostic-stat"}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function CoverImage({ chart }: { chart: Pick<Chart, "id" | "updatedAt"> }) {
  const source = useCoverSrc(chart);
  if (!source) return <span aria-hidden="true" className="cover-placeholder" />;
  return <img alt="" decoding="async" loading="lazy" onLoad={markImageLoaded} src={source} />;
}

function markImageLoaded(event: React.SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.classList.add("is-loaded");
}

/** The native window, or null outside the desktop shell (browser preview, tests). */
function nativeWindow() {
  try {
    return isTauri() ? getCurrentWindow() : null;
  } catch {
    return null;
  }
}

function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const appWindow = useMemo(nativeWindow, []);
  useEffect(() => {
    if (!appWindow) return;
    let unlisten: (() => void) | undefined;
    void appWindow.isMaximized().then(setMaximized);
    void appWindow.onResized(() => void appWindow.isMaximized().then(setMaximized)).then((cleanup) => {
      unlisten = cleanup;
    });
    return () => unlisten?.();
  }, [appWindow]);
  if (!appWindow) return null;
  return (
    <div className="window-controls">
      <button aria-label={t("Minimize")} onClick={() => void appWindow.minimize()} type="button"><Minus /></button>
      <button aria-label={maximized ? t("Restore window") : t("Maximize")} onClick={() => void appWindow.toggleMaximize()} type="button">
        {maximized ? <Copy /> : <Square />}
      </button>
      <button aria-label={t("Close")} className="window-close" onClick={() => void appWindow.close()} type="button"><X /></button>
    </div>
  );
}

function NavButton({ active, badge, icon, label, onClick }: { active: boolean; badge?: number; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button aria-current={active ? "page" : undefined} className={active ? "nav-button nav-button-active" : "nav-button"} onClick={onClick} title={label} type="button">
      {icon}
      <span>{label}</span>
      {badge ? <small className="nav-badge">{badge}</small> : null}
    </button>
  );
}

function InstalledCover({ chart, match }: { chart: InstalledChart; match?: ManualChartMatch }) {
  const [imageFailed, setImageFailed] = useState(false);
  const coverChart = match?.chart ?? (
    chart.chartId
      ? { id: chart.chartId, updatedAt: chart.updatedAt || chart.chartId }
      : null
  );
  const coverUrl = useCoverSrc(coverChart);

  useEffect(() => setImageFailed(false), [coverUrl]);

  return (
    <div className={chart.playable ? "installed-cover installed-cover-ready" : "installed-cover installed-cover-warning"}>
      {coverUrl && !imageFailed ? (
        <img
          alt=""
          loading="lazy"
          onError={() => setImageFailed(true)}
          src={coverUrl}
        />
      ) : chart.playable ? <PackageCheck /> : <ShieldCheck />}
    </div>
  );
}

function installProgressPercent(progress?: InstallProgress) {
  if (!progress) return 0;
  if (progress.stage === "requesting") return 6;
  if (progress.stage === "installing") return 94;
  if (progress.stage === "complete") return 100;
  return progress.totalBytes
    ? Math.min(92, Math.round((progress.downloadedBytes / progress.totalBytes) * 92))
    : 12;
}

function DownloadProgressRing({ percent }: { percent: number }) {
  return (
    <span
      aria-hidden="true"
      className="download-progress-ring"
      style={{ "--download-progress": `${Math.max(0, Math.min(100, percent))}%` } as CSSProperties}
    >
      <Download />
    </span>
  );
}

function ChartCard({
  chart,
  entry,
  installed,
  onInstall,
  onOpen,
  onPreview,
  previewError,
  previewing
}: {
  chart: Chart;
  entry?: InstallEntry;
  installed: boolean;
  onInstall: () => void;
  onOpen: () => void;
  onPreview: () => void;
  previewError: boolean;
  previewing: boolean;
}) {
  const progress = entry?.progress;
  const progressPercent = installProgressPercent(progress);
  const complete = progress?.stage === "complete" || installed;
  const pending = Boolean(progress && !complete && progress.stage !== "failed");
  return (
    <article className="chart-card" onPointerEnter={() => void fetchChartDetails(chart.id).catch(() => undefined)}>
      <button aria-label={`Show details for ${chart.title}`} className="cover-wrap" onClick={onOpen} type="button">
        <CoverImage chart={chart} />
        {chart.rankedStatus === "ranked" ? <span className="ranked-tag">{t("ranked")}</span> : null}
      </button>
      <div className="chart-copy">
          <div>
            <div className="chart-title-row">
              <h2><button className="chart-title-button" onClick={onOpen} type="button">{chart.title}</button></h2>
            </div>
          <p className="artist">{chart.artist}</p>
          <p className="charter">
            {t("charted by")}{" "}
            {chart.submitter?.profileUrl?.startsWith("/") ? (
              <button className="link-button" onClick={() => void openExternalUrl(`${API_ORIGIN}${chart.submitter?.profileUrl}`)} type="button">
                <strong>{chart.submitter?.displayName || chart.charterName}</strong>
              </button>
            ) : (
              <strong>{chart.submitter?.displayName || chart.charterName}</strong>
            )}
          </p>
        </div>
        <div className="difficulty-row">
          {chart.difficultyLevels.map((level, index) => (
            <span className={difficultyClass(level.difficulty)} key={`${level.difficulty}-${level.level}-${index}`}>
              {level.level} {level.difficulty}
            </span>
          ))}
        </div>
        <div className="chart-meta">
          <span>{formatDuration(chart.audioDurationSeconds)}</span>
          <span>{t("{count} downloads", { count: chart.downloadCount })}</span>
        </div>
        <div className="card-status-slot">
          {entry?.error ? <p className="card-error">{entry.error}</p> : null}
        </div>
        <div className="card-actions">
          <button className={complete ? "install-button install-button-complete" : "install-button"} disabled={pending || complete || !chart.hasDirectDownload} onClick={onInstall} type="button">
            {pending ? <DownloadProgressRing percent={progressPercent} /> : complete ? <Check /> : <Download />}
            {complete ? t("installed") : pending ? `${progressPercent}%` : chart.hasDirectDownload ? t("install") : t("unavailable")}
          </button>
          <button
            aria-label={t(previewing ? "Pause preview for {title}" : "Play preview for {title}", { title: chart.title })}
            className={`icon-button preview-button${previewing ? " preview-button-active" : ""}${previewError ? " preview-button-error" : ""}`}
            onClick={onPreview}
            title={previewError ? t("preview unavailable - click to retry") : previewing ? t("pause preview") : t("play preview")}
            type="button"
          >
            {previewing ? <Pause /> : <Play />}
          </button>
          <button aria-label={`Open ${chart.title} on unchartable.site`} className="icon-button" onClick={() => void openExternalUrl(buildChartPublicUrl(chart))} title={t("open on unchartable.site")} type="button">
            <ExternalLink />
          </button>
        </div>
      </div>
    </article>
  );
}

function DownloadRow({ entry, onCancel, onRetry }: { entry: InstallEntry; onCancel: () => void; onRetry: () => void }) {
  const { progress } = entry;
  const percent = installProgressPercent(progress);
  return (
    <article className="download-row">
      <CoverImage chart={entry.chart} />
      <div>
        <h2>{entry.chart.title}</h2>
        <p>{entry.chart.artist}</p>
        <small>
          {entry.error
            ? entry.error
            : progress.stage === "complete"
              ? t("installed in {path}", { path: entry.installPath ?? "" })
              : `${progress.stage} · ${formatBytes(progress.downloadedBytes)}${progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ""}`}
        </small>
      </div>
      <div className="download-row-actions">
        {entry.error ? (
          <button aria-label={`Retry ${entry.chart.title}`} onClick={onRetry} title={t("retry")} type="button"><RefreshCw /></button>
        ) : progress.stage === "complete" ? (
          <Check className="complete-icon" />
        ) : (
          <>
            <DownloadProgressRing percent={percent} />
            <button aria-label={`Cancel ${entry.chart.title}`} onClick={onCancel} title={t("cancel")} type="button"><X /></button>
          </>
        )}
      </div>
    </article>
  );
}

export default App;
