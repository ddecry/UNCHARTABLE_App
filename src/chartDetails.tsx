import { Bookmark, BookmarkCheck, Check, Download, ExternalLink, Heart, Eye, Pause, Play, PlayCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { profileSlug } from "./account";
import { useCoverSrc } from "./covers";
import { useDialog } from "./dialog";
import { t } from "./i18n";
import {
  difficultyClass,
  formatDate,
  formatDuration,
  safeExternalUrl,
  type Chart,
  type ChartDetails
} from "./lib";

type Props = {
  chart: Chart;
  installed: boolean;
  installing: boolean;
  loadDetails: (chartId: string) => Promise<ChartDetails>;
  onClose: () => void;
  onInstall: () => void;
  onOpenLink: (url: string) => void;
  onOpenProfile: (slug: string) => void;
  onPreview: () => void;
  onSearch: (text: string) => void;
  /** Missing while signed out. */
  onToggleSaved?: () => void;
  previewing: boolean;
  saved: boolean;
  siteUrl: string;
};

export function ChartDetailsPanel({
  chart,
  installed,
  installing,
  loadDetails,
  onClose,
  onInstall,
  onOpenLink,
  onOpenProfile,
  onPreview,
  onSearch,
  onToggleSaved,
  previewing,
  saved,
  siteUrl
}: Props) {
  const [details, setDetails] = useState<ChartDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const cover = useCoverSrc(chart);

  useEffect(() => {
    let active = true;
    loadDetails(chart.id)
      .then((value) => active && setDetails(value))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [chart.id, loadDetails]);

  const panel = useDialog<HTMLElement>(onClose);

  const view: ChartDetails = { ...chart, ...details };
  const charter = view.submitter?.displayName || view.charterName;
  const avatar = safeExternalUrl(view.submitter?.avatarUrl);
  const profile = profileSlug(view.submitter?.profileUrl);
  const showcase = safeExternalUrl(view.showcaseUrl);
  const published = formatDate(view.approvedAt ?? view.createdAt);
  const updated = formatDate(view.contentUpdatedAt ?? view.updatedAt);
  const changes = view.changeLogs?.filter((entry) => entry.message || entry.summary) ?? [];

  return (
    <div className="details-backdrop" onClick={onClose} role="presentation">
      <section aria-label={view.title} aria-modal="true" className="details-panel" onClick={(event) => event.stopPropagation()} ref={panel} role="dialog" tabIndex={-1}>
        <div className="details-hero">
          {cover ? <img alt="" aria-hidden="true" className="details-hero-blur" src={cover} /> : null}
          <button aria-label={t("Close")} className="icon-button details-close" onClick={onClose} type="button">
            <X />
          </button>
          <div className="details-hero-content">
            {cover ? <img alt="" className="details-cover" src={cover} /> : <span className="details-cover cover-placeholder" />}
            <div className="details-heading">
              <h2>{view.title}</h2>
              <button className="details-artist link-button" onClick={() => onSearch(view.artist)} title={t("Search charts by {name}", { name: view.artist })} type="button">
                {view.artist}
              </button>
              <p className="details-charter">
                {t("charted by")}
                {profile ? (
                  <button className="link-button" onClick={() => onOpenProfile(profile)} title={t("Open {name}'s profile", { name: charter })} type="button">
                    {avatar ? <img alt="" src={avatar} /> : null}
                    <strong>{charter}</strong>
                  </button>
                ) : (
                  <strong>{charter}</strong>
                )}
              </p>
              <p className="details-levels">
                {view.difficultyLevels.map((level, index) => (
                  <span className={difficultyClass(level.difficulty)} key={`${level.difficulty}-${level.level}-${index}`}>
                    <strong>{level.level}</strong> {level.difficulty.toLowerCase()}
                    {level.charterName && level.charterName !== charter ? <small> · {level.charterName}</small> : null}
                  </span>
                ))}
              </p>
              <div className="details-actions">
                <button className="primary" disabled={installed || installing || !view.hasDirectDownload} onClick={onInstall} type="button">
                  {installed ? <Check /> : <Download />}
                  {installed ? t("Installed") : installing ? t("Installing…") : view.hasDirectDownload ? t("Install") : t("Unavailable")}
                </button>
                <button onClick={onPreview} type="button">
                  {previewing ? <Pause /> : <Play />} {previewing ? t("Pause") : t("Preview")}
                </button>
                {onToggleSaved ? (
                  <button aria-pressed={saved} onClick={onToggleSaved} type="button">
                    {saved ? <BookmarkCheck /> : <Bookmark />} {saved ? t("Saved chart") : t("Save")}
                  </button>
                ) : null}
                {showcase ? (
                  <button onClick={() => onOpenLink(showcase)} type="button">
                    <PlayCircle /> {t("Showcase")}
                  </button>
                ) : null}
                <button onClick={() => onOpenLink(siteUrl)} type="button">
                  <ExternalLink /> {t("Website")}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="details-body">
          <dl className="details-stats">
            <div><dt>{t("Length")}</dt><dd>{formatDuration(view.audioDurationSeconds)}</dd></div>
            <div><dt>{t("Downloads")}</dt><dd>{view.downloadCount}</dd></div>
            {view.likeCount !== undefined ? <div><dt><Heart /> {t("Likes")}</dt><dd>{view.likeCount}</dd></div> : null}
            {view.viewCount !== undefined ? <div><dt><Eye /> {t("Views")}</dt><dd>{view.viewCount}</dd></div> : null}
            {published ? <div><dt>{t("Published")}</dt><dd>{published}</dd></div> : null}
            {updated ? <div><dt>{t("Updated")}</dt><dd>{updated}</dd></div> : null}
          </dl>

          {view.notes?.trim() ? (
            <section className="details-section">
              <h3>{t("Notes from the charter")}</h3>
              <p className="details-notes">{view.notes.trim()}</p>
            </section>
          ) : null}

          {changes.length ? (
            <section className="details-section">
              <h3>{t("Changes")}</h3>
              <ul className="details-changes">
                {changes.map((entry, index) => (
                  <li key={`${entry.createdAt ?? ""}-${index}`}>
                    <span>{entry.message || entry.summary}</span>
                    {formatDate(entry.createdAt) ? <small>{formatDate(entry.createdAt)}</small> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {!details && !failed ? <p className="details-muted">{t("Loading details…")}</p> : null}
          {failed ? <p className="details-muted">{t("Some details could not be loaded. The basics above are still current.")}</p> : null}
        </div>
      </section>
    </div>
  );
}
