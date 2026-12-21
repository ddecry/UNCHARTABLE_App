import { Bookmark, Cloud, ExternalLink, Heart, LogOut, Settings, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Account } from "./account";
import { BrandIcon } from "./brandIcon";
import { t } from "./i18n";
import { API_ORIGIN } from "./lib";
import { Avatar, type ProfileTab } from "./profile";

type Props = {
  account: Account;
  active: boolean;
  onOpenLink: (url: string) => void;
  onOpenProfile: (tab: ProfileTab) => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
};

/** The account button in the title bar and the menu it opens. */
export function AccountMenu({ account, active, onOpenLink, onOpenProfile, onOpenSettings, onSignIn }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
  const profile = account.own?.profile;
  const name = profile ? profile.displayName || profile.discordUsername || t("Your profile") : "";

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus({ preventScroll: true });
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    const list = items();
    const current = list.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    list[(next + list.length) % list.length]?.focus();
  }

  const item = (icon: ReactNode, label: string, action: () => void) => (
    <button
      className="account-menu-item"
      onClick={() => {
        setOpen(false);
        action();
      }}
      role="menuitem"
      tabIndex={-1}
      type="button"
    >
      {icon} {label}
    </button>
  );

  return (
    <div className="account-menu-root" onKeyDown={onKeyDown} ref={root}>
      <button
        aria-current={active ? "page" : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={name ? t("Account: {name}", { name }) : t("Account")}
        className="account-button"
        onClick={() => setOpen((current) => !current)}
        ref={trigger}
        title={name || t("Account")}
        type="button"
      >
        {profile ? <Avatar name={name} url={profile.avatarUrl} /> : <UserRound />}
      </button>
      {open ? (
        <div className="account-menu">
          {profile ? (
            <div className="account-menu-head">
              <Avatar name={name} url={profile.avatarUrl} />
              <div>
                <strong>{name}</strong>
                {profile.discordUsername ? <small>@{profile.discordUsername}</small> : null}
              </div>
            </div>
          ) : null}
          <div aria-label={t("Account")} role="menu">
            {profile ? (
              <>
                {item(<UserRound />, t("View profile"), () => onOpenProfile("charts"))}
                {item(<Bookmark />, t("Saved charts"), () => onOpenProfile("saved"))}
                {item(<Heart />, t("Liked charts"), () => onOpenProfile("liked"))}
                <hr />
                <button
                  aria-checked={account.autoSave}
                  className="account-menu-item"
                  onClick={() => account.setAutoSave(!account.autoSave)}
                  role="menuitemcheckbox"
                  tabIndex={-1}
                  type="button"
                >
                  <Cloud /> {t("Cloud backup")} <span aria-hidden="true" className="account-menu-state">{account.autoSave ? t("On") : t("Off")}</span>
                </button>
                {profile.profileUrl ? item(<ExternalLink />, t("Edit profile on the site"), () => onOpenLink(`${API_ORIGIN}${profile.profileUrl}`)) : null}
                {item(<Settings />, t("Settings"), onOpenSettings)}
                <hr />
                {item(<LogOut />, t("Sign out"), () => void account.signOut())}
              </>
            ) : (
              <>
                {account.status === "unavailable"
                  ? item(<UserRound />, t("Reconnect"), () => void account.refresh())
                  : item(<BrandIcon name="discord" />, t("Sign in with Discord"), onSignIn)}
                {item(<Settings />, t("Settings"), onOpenSettings)}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
