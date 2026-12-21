import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { buildChartCoverUrl, type Chart } from "./lib";

type CoverChart = Pick<Chart, "id" | "updatedAt">;

const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const resolved = new Map<string, Promise<string>>();

/**
 * Resolves a chart cover. In the desktop app the cover comes from the local
 * thumbnail cache (downloaded and scaled once); in a plain browser, or if the
 * cache fails, it falls back to the remote URL.
 */
function resolveCover(chart: CoverChart): Promise<string> {
  const remote = buildChartCoverUrl(chart);
  if (!isDesktop()) return Promise.resolve(remote);
  const key = `${chart.id}:${chart.updatedAt}`;
  let pending = resolved.get(key);
  if (!pending) {
    pending = invoke<string>("chart_cover", { chartId: chart.id, version: chart.updatedAt })
      .then((path) => (typeof path === "string" && path ? convertFileSrc(path) : remote))
      .catch(() => remote);
    resolved.set(key, pending);
  }
  return pending;
}

export function useCoverSrc(chart: CoverChart | null) {
  const key = chart ? `${chart.id}:${chart.updatedAt}` : "";
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    if (!chart) {
      setSource(null);
      return;
    }
    let active = true;
    void resolveCover(chart).then((value) => {
      if (active) setSource(value);
    });
    return () => {
      active = false;
    };
    // The key captures everything about the chart that changes its cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return source;
}
