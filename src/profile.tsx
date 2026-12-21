import { ArrowLeft, Bookmark, CircleAlert, Download, ExternalLink, Heart, Library, LoaderCircle, Package, RefreshCw, Settings, UserCheck, UserPlus } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { cachedProfile, fetchProfile, profileSlug, type Account, type PublicProfile } from "./account";
import { BrandIcon, isBrand } from "./brandIcon";
import { RestoreButton, type RestoreProgress } from "./cloudBackup";
import { useCoverSrc } from "./covers";
import { t } from "./i18n";
import { API_ORIGIN, safeExternalUrl, type Chart, type ChartPack } from "./lib";

export type ProfileTab = "charts" | "packs" | "saved" | "liked";

type Props = {
  account: Account;
  installMissing: () => void;
  installPack: (pack: ChartPack) => void;
  onBack: () => void;
  onOpenLink: (url: string) => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
  onTabChange: (tab: ProfileTab) => void;
  renderCharts: (charts: Chart[]) => ReactNode;
  restoring: RestoreProgress;
  stopRestoring: () => void;
  /** Whose page to show; null is the signed-in person's own. */
  slug: string | null;
  tab: ProfileTab;
};

const headerColors: Record<string, string> = {
  punch: "#ff417c",
  discord: "#5865f2",
  cyan: "#4cc4e8",
  violet: "#977bec",
  mint: "#b0eb97",
  ink: "#34384d"
};

function headerColor(value: string | null | undefined) {
  if (value && /^#[0-9a-f]{6}$/i.test(value)) return value;
  return headerColors[value ?? "punch"] ?? headerColors.punch;
}

export function Avatar({ name, url }: { name: string; url: string | null | undefined }) {
  const source = safeExternalUrl(url);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [source]);
  return (
    <span aria-hidden="true" className="avatar">
      {source && !failed ? <img alt="" onError={() => setFailed(true)} src={source} /> : name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function PackCover({ chart }: { chart: Chart }) {
  const source = useCoverSrc(chart);
  return source ? <img alt="" decoding="async" loading="lazy" src={source} /> : <span className="cover-placeholder" />;
}

function SignInPrompt({ account, onSignIn }: { account: Account; onSignIn: () => void }) {
  if (account.status === "loading") return <ProfileSkeleton />;
  if (account.status === "unavailable") {
    return (
      <section className="empty-state" role="status">
        <CircleAlert />
        <h2>{t("Could not reach your account")}</h2>
        <p>{t("Check your connection. You are still signed in.")}</p>
        <button onClick={() => void account.refresh()} type="button"><RefreshCw /> {t("Try again")}</button>
      </section>
    );
  }
  const waiting = account.status === "signing-in";
  return (
    <section className="sign-in">
      <h1>{t("Your charts, in your account")}</h1>
      <p>{t("Sign in with the same Discord account you use on the site. Installed charts are saved to it, so you can bring them all back after reinstalling the game.")}</p>
      <button className="discord-button" disabled={waiting} onClick={onSignIn} type="button">
        {waiting ? <LoaderCircle className="spin" /> : <BrandIcon name="discord" />}
        {waiting ? t("Waiting for the browser…") : t("Sign in with Discord")}
      </button>
      {waiting ? (
        <button className="text-button" onClick={account.cancelSignIn} type="button">{t("Cancel")}</button>
      ) : (
        <small>{t("Your saved charts are private.")}</small>
      )}
    </section>
  );
}

function ProfileSkeleton() {
  return <section aria-label={t("Loading profile")} className="skeleton-card profile-skeleton" role="status"><span /><span /><span /></section>;
}

export function ProfilePage({ account, installMissing, installPack, onBack, onOpenLink, onOpenSettings, onSignIn, onTabChange, renderCharts, restoring, slug, stopRestoring, tab }: Props) {
  const ownSlug = profileSlug(account.own?.profile.profileUrl);
  const shownSlug = slug ?? ownSlug;
  const [data, setData] = useState<PublicProfile | null>(() => cachedProfile(shownSlug));
  const [failed, setFailed] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [followError, setFollowError] = useState("");
  const userId = account.own?.userId;

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    if (!shownSlug) return;
    setFailed(false);
    try {
      const result = await fetchProfile(shownSlug);
      if (isCurrent()) setData(result);
    } catch {
      if (isCurrent() && !cachedProfile(shownSlug)) setFailed(true);
    }
  }, [shownSlug]);

  useEffect(() => {
    let current = true;
    setData(cachedProfile(shownSlug));
    void load(() => current);
    return () => {
      current = false;
    };
    // Signing in or out changes what the page says about following.
  }, [load, shownSlug, userId]);

  const isOwn = Boolean(ownSlug && (slug === null || shownSlug === ownSlug || data?.profile.isOwnProfile));

  const back = slug !== null ? (
    <button className="text-button profile-back" onClick={onBack} type="button"><ArrowLeft /> {t("Back")}</button>
  ) : null;

  if (slug === null && !account.own) return <SignInPrompt account={account} onSignIn={onSignIn} />;
  if (failed) {
    return (
      <>
        {back}
        <section className="empty-state" role="status">
          <CircleAlert />
          <h2>{t("Profile unavailable")}</h2>
          <p>{t("Check your connection and try again.")}</p>
          <button onClick={() => void load()} type="button"><RefreshCw /> {t("Try again")}</button>
        </section>
      </>
    );
  }
  if (!data) return <>{back}<ProfileSkeleton /></>;

  const { profile } = data;
  const name = profile.displayName || profile.discordUsername || t("Unknown member");
  const banner = safeExternalUrl(data.bannerUrl);
  const links = Object.entries(profile.socialLinks ?? {}).flatMap(([kind, value]) => {
    const url = safeExternalUrl(value);
    return url && isBrand(kind) ? [{ kind, url }] : [];
  });
  const saved = account.own?.savedCharts ?? [];
  const liked = account.own?.likedCharts ?? [];
  const tabs: { count: number; icon: ReactNode; id: ProfileTab; label: string }[] = [
    ...(isOwn ? [{ count: account.saved?.size ?? saved.length, icon: <Bookmark />, id: "saved" as const, label: t("Saved") }] : []),
    { count: data.charts.length, icon: <Library />, id: "charts", label: t("Charts") },
    { count: data.packs.length, icon: <Package />, id: "packs", label: t("Packs") },
    ...(isOwn ? [{ count: liked.length, icon: <Heart />, id: "liked" as const, label: t("Liked") }] : [])
  ];
  const activeTab = tabs.some((item) => item.id === tab) ? tab : "charts";

  async function toggleFollow() {
    if (!account.own) {
      onSignIn();
      return;
    }
    if (!shownSlug) return;
    const follow = !profile.followedByViewer;
    setFollowBusy(true);
    setFollowError("");
    try {
      const result = await invoke<{ followedByViewer: boolean; followerCount: number }>("follow_profile", { follow, slug: shownSlug });
      setData((current) => current && {
        ...current,
        profile: { ...current.profile, followedByViewer: result.followedByViewer, followerCount: result.followerCount }
      });
    } catch (error) {
      setFollowError(t("Could not update this follow: {reason}", { reason: t(String(error)) }));
    } finally {
      setFollowBusy(false);
    }
  }

  const followers = profile.followerCount ?? 0;
  return (
    <>
      {back}
      <section className="profile-head" style={{ "--profile-color": headerColor(profile.headerColor) } as CSSProperties}>
        <div className="profile-banner">
          {banner ? <img alt="" src={banner} style={{ objectPosition: `50% ${profile.bannerPositionY ?? 50}%` }} /> : null}
        </div>
        <div className="profile-identity">
          <Avatar name={name} url={profile.avatarUrl} />
          <div className="profile-name">
            <h1>{name}</h1>
            <p>
              {profile.discordUsername && profile.discordUsername !== name ? <span>@{profile.discordUsername}</span> : null}
              <span>{followers === 1 ? t("1 follower") : t("{count} followers", { count: followers })}</span>
              <span>{t("{count} following", { count: profile.followingCount ?? 0 })}</span>
            </p>
          </div>
          <div className="profile-actions">
            {links.map(({ kind, url }) => (
              <button aria-label={t("Open {name}", { name: kind })} className="icon-button" key={kind} onClick={() => onOpenLink(url)} title={kind} type="button">
                <BrandIcon name={kind} />
              </button>
            ))}
            {profile.profileUrl?.startsWith("/") ? (
              <button onClick={() => onOpenLink(`${API_ORIGIN}${profile.profileUrl}`)} type="button">
                <ExternalLink /> {isOwn ? t("Edit on the site") : t("Website")}
              </button>
            ) : null}
            {isOwn ? (
              <button onClick={onOpenSettings} type="button"><Settings /> {t("Settings")}</button>
            ) : (
              <button aria-pressed={Boolean(profile.followedByViewer)} className={profile.followedByViewer ? undefined : "primary"} disabled={followBusy || account.status === "signing-in"} onClick={() => void toggleFollow()} type="button">
                {profile.followedByViewer ? <UserCheck /> : <UserPlus />} {profile.followedByViewer ? t("Following") : t("Follow")}
              </button>
            )}
          </div>
        </div>
        {profile.bio?.trim() ? <p className="profile-bio">{profile.bio.trim()}</p> : null}
        {followError ? <p className="profile-error" role="alert">{followError}</p> : null}
      </section>

      <div className="profile-toolbar">
        <div aria-label={t("Profile sections")} className="tabs profile-tabs" role="group">
          {tabs.map((item) => (
            <button aria-pressed={activeTab === item.id} className={activeTab === item.id ? "nav-button nav-button-active" : "nav-button"} key={item.id} onClick={() => onTabChange(item.id)} type="button">
              {item.icon} {item.label} <small>{item.count}</small>
            </button>
          ))}
        </div>
        {activeTab === "saved" ? (
          <RestoreButton missing={account.missing.length} onRestore={installMissing} onStop={stopRestoring} restoring={restoring} />
        ) : null}
      </div>

      {activeTab === "charts" ? (data.charts.length ? renderCharts(data.charts) : <EmptyTab icon={<Library />} title={t("No charts yet")} />) : null}
      {activeTab === "saved" ? (
        <>
          {saved.length ? renderCharts(saved) : <EmptyTab icon={<Bookmark />} text={t("Charts you install show up here and stay in your account.")} title={t("Nothing saved yet")} />}
          {(account.saved?.size ?? 0) > saved.length && saved.length ? (
            <p className="profile-note">{t("Showing the latest {count}. Installing the missing ones covers your whole list.", { count: saved.length })}</p>
          ) : null}
        </>
      ) : null}
      {activeTab === "liked" ? (liked.length ? renderCharts(liked) : <EmptyTab icon={<Heart />} text={t("Charts you like on the site show up here.")} title={t("No liked charts yet")} />) : null}
      {activeTab === "packs" ? (
        data.packs.length ? (
          <section className="pack-grid">
            {data.packs.map((pack) => (
              <article className="pack-card" key={pack.id}>
                <div className="profile-pack-covers">{(pack.charts ?? []).slice(0, 4).map((chart) => <PackCover chart={chart} key={chart.id} />)}</div>
                <div className="pack-card-head">
                  <div>
                    <h2>{pack.name}</h2>
                    <p>{pack.description || (pack.chartCount === 1 ? t("1 chart") : t("{count} charts", { count: pack.chartCount }))}</p>
                  </div>
                  <span>{pack.chartCount}</span>
                </div>
                <button onClick={() => installPack(pack)} type="button"><Download /> {t("Install pack")}</button>
              </article>
            ))}
          </section>
        ) : <EmptyTab icon={<Package />} title={t("No packs yet")} />
      ) : null}
    </>
  );
}

function EmptyTab({ icon, text, title }: { icon: ReactNode; text?: string; title: string }) {
  return <section className="empty-state">{icon}<h2>{title}</h2>{text ? <p>{text}</p> : null}</section>;
}
