import { getLanguage } from "./i18n";
export const API_ORIGIN = "https://unchartable.site";
export const BUG_REPORT_ORIGIN = "https://github.com/ddecry/UNCHARTABLE_App/issues/new";

export function buildBugReportUrl(version: string, platform: string) {
  const params = new URLSearchParams({
    labels: "bug",
    title: "bug: ",
    body: [
      "## What happened?",
      "",
      "Describe the problem and what you expected to happen.",
      "",
      "## Steps to reproduce",
      "",
      "1. ",
      "",
      "## App information",
      "",
      `- UNCHARTABLE: v${version}`,
      `- System: ${platform}`,
      "",
      "Please attach a screenshot when the issue is visual. Do not include private folder names or personal files."
    ].join("\n")
  });
  return `${BUG_REPORT_ORIGIN}?${params}`;
}

export function isArchiveDrop(paths: string[]) {
  return paths.length > 0 && paths.every((path) => /\.(zip|7z|rar)$/i.test(path));
}

export type DifficultyLevel = {
  charterName?: string | null;
  difficulty: string;
  level: number;
};

export type Chart = {
  artist: string;
  audioDurationSeconds: number | null;
  charterName: string;
  difficulty: string;
  difficultyLevel: number;
  difficultyLevels: DifficultyLevel[];
  downloadCount: number;
  hasDirectDownload: boolean;
  id: string;
  rankedStatus: string;
  songId: string;
  submitter?: {
    displayName?: string | null;
    discordUsername?: string | null;
    profileUrl?: string | null;
  } | null;
  title: string;
  contentUpdatedAt?: string | null;
  updatedAt: string;
};

export type ChartCatalog = {
  charts: Chart[];
  count: number;
  nextPage: number | null;
};

export type ChartPack = {
  chartCount: number;
  charts: Chart[];
  description: string;
  id: string;
  name: string;
  owner?: {
    displayName?: string | null;
    profileUrl?: string | null;
  } | null;
  updatedAt: string;
};

export type PackCatalog = {
  count: number;
  nextPage: number | null;
  packs: ChartPack[];
};

export type AppState = {
  customSongsPath: string;
  directoryExists: boolean;
};

export type InstallProgress = {
  chartId: string;
  downloadedBytes: number;
  totalBytes: number | null;
  stage: "queued" | "requesting" | "downloading" | "installing" | "complete" | "failed";
};

export type InstallResult = {
  archiveSha256: string;
  chartId: string;
  installPath: string;
};

export type InstalledChart = {
  audioDurationSeconds: number | null;
  artist: string | null;
  chartId: string | null;
  charter: string | null;
  folderName: string;
  installedAt: string | null;
  managed: boolean;
  path: string;
  playable: boolean;
  sizeBytes: number;
  title: string;
  updatedAt: string | null;
  updatesEnabled: boolean;
};

export type ManualChartMatch = {
  chart: Chart;
  installedPath: string;
};

export type TrashItem = {
  chartId: string | null;
  deletedAt: string;
  originalFolderName: string;
  sizeBytes: number;
  title: string;
  trashId: string;
};

export type UpdateCandidate = {
  chart: Chart;
  installedVersion: string | null;
  latestVersion: string;
};

export type BackupItem = {
  backupId: string;
  chartId: string;
  createdAt: string;
  folderName: string;
  sizeBytes: number;
  title: string;
};

export type DiagnosticReport = {
  backupCount: number;
  backupSizeBytes: number;
  freeSpaceBytes: number;
  invalidCharts: number;
  managedCharts: number;
  manualCharts: number;
  path: string;
  pathWritable: boolean;
  totalCharts: number;
  totalSizeBytes: number;
  trashCount: number;
  trashSizeBytes: number;
};

export type ImportArchiveInspection = {
  archiveFormat: "zip" | "7z" | "rar";
  archivePath: string;
  archiveSizeBytes: number;
  artist: string;
  charter: string;
  conflictFolderName: string | null;
  conflictPath: string | null;
  title: string;
};

export type RepairReport = {
  invalidChartPaths: string[];
  removedTemporaryItems: number;
};

export type OperationRecord = {
  action: string;
  createdAt: string;
  detail: string;
  title: string;
};

export type LocalPack = {
  chartPaths: string[];
  createdAt: string;
  id: string;
  name: string;
};

export function chartContentVersion(chart: Pick<Chart, "contentUpdatedAt" | "updatedAt">) {
  return chart.contentUpdatedAt || chart.updatedAt;
}

export function buildChartCoverUrl(chart: Pick<Chart, "id" | "updatedAt">) {
  return `${API_ORIGIN}/api/charts/${encodeURIComponent(chart.id)}/cover?size=thumb&v=${encodeURIComponent(chart.updatedAt)}`;
}

export function buildChartPublicUrl(chart: Pick<Chart, "id">) {
  return `${API_ORIGIN}/charts/${encodeURIComponent(chart.id)}`;
}

export function buildChartPreviewUrl(chart: Pick<Chart, "id">) {
  return `${API_ORIGIN}/api/charts/${encodeURIComponent(chart.id)}/preview`;
}

export function parseInstallDeepLink(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "unchartable:" || url.hostname !== "install") return null;
    const chartId = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chartId)
      ? chartId
      : null;
  } catch {
    return null;
  }
}

export function normalizeChartIdentity(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "");
}

export function chartMatchesInstalledChart(chart: Chart, installed: InstalledChart) {
  if (installed.chartId) return installed.chartId === chart.id;
  if (!installed.playable) return false;

  const titleMatches = normalizeChartIdentity(installed.title) === normalizeChartIdentity(chart.title);
  const artistMatches = normalizeChartIdentity(installed.artist) === normalizeChartIdentity(chart.artist);
  const localCharter = normalizeChartIdentity(installed.charter);
  if (!titleMatches || !artistMatches || !localCharter) return false;

  const siteCharters = new Set(
    [
      chart.charterName,
      chart.submitter?.displayName,
      chart.submitter?.discordUsername,
      ...chart.difficultyLevels.map((level) => level.charterName)
    ]
      .map(normalizeChartIdentity)
      .filter(Boolean)
  );
  if (!siteCharters.has(localCharter)) return false;

  return installed.audioDurationSeconds === null ||
    chart.audioDurationSeconds === null ||
    Math.abs(installed.audioDurationSeconds - chart.audioDurationSeconds) <= 3;
}

export function difficultyClass(difficulty: string) {
  const normalized = difficulty.toLowerCase();
  return `difficulty-${["beginner", "normal", "hard", "expert", "unbeatable", "star"].includes(normalized) ? normalized : "normal"}`;
}

export function formatDuration(seconds: number | null) {
  if (!seconds || seconds < 1) return "duration unknown";
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export type AppUpdateInfo = {
  available: boolean;
  assetName: string | null;
  assetSize: number | null;
  currentVersion: string;
  installKind: "portable" | "appimage" | "manual";
  latestVersion: string;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  title: string;
};

export type AppUpdateProgress = {
  downloadedBytes: number;
  stage: "downloading" | "installing" | "restarting";
  totalBytes: number | null;
};

export type DuplicateMember = {
  artist: string | null;
  charter: string | null;
  folderName: string;
  installedAt: string | null;
  keep: boolean;
  managed: boolean;
  path: string;
  playable: boolean;
  sizeBytes: number;
  title: string;
};

export type DuplicateGroup = {
  members: DuplicateMember[];
  reason: "same-chart-id" | "identical-files" | "same-song";
  reclaimableBytes: number;
  title: string;
};

export function duplicateReasonLabel(reason: DuplicateGroup["reason"]) {
  if (reason === "same-chart-id") return "same UNCHARTABLE chart installed twice";
  if (reason === "identical-files") return "identical chart files";
  return "same song and charter";
}

export type ChartDetails = Omit<Chart, "submitter"> & {
  approvedAt?: string | null;
  artistApprovalStatus?: string | null;
  changeLogs?: { createdAt?: string; message?: string; summary?: string; version?: string }[];
  contributors?: { displayName?: string | null; username?: string | null; role?: string | null }[];
  createdAt?: string;
  likeCount?: number;
  notes?: string | null;
  showcaseUrl?: string | null;
  submitter?: (NonNullable<Chart["submitter"]> & { avatarUrl?: string | null; profileUrl?: string | null }) | null;
  viewCount?: number;
};

/** The locale for dates and numbers: follows the app's language, not the system's. */
export function appLocale() {
  return getLanguage() === "pt" ? "pt-BR" : "en-US";
}

/** Formats a timestamp in the app's language, with or without the time. */
export function formatTimestamp(value: string | number | Date, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return withTime ? date.toLocaleString(appLocale(), { dateStyle: "short", timeStyle: "short" }) : date.toLocaleDateString(appLocale());
}

export function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(appLocale(), { dateStyle: "medium" });
}

/** Accepts only https links, so text from the site can never open a local file or script URL. */
export function safeExternalUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
