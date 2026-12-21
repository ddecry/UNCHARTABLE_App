import { Cloud, CloudAlert, CloudCheck, Download, LoaderCircle, Square } from "lucide-react";
import type { Account } from "./account";
import { t } from "./i18n";

export type RestoreProgress = { done: number; total: number } | null;

/** Installs what the account has and this computer does not, or stops doing so. */
export function RestoreButton({ missing, onRestore, onStop, restoring }: { missing: number; onRestore: () => void; onStop: () => void; restoring: RestoreProgress }) {
  if (restoring) {
    return (
      <button onClick={onStop} type="button">
        <Square /> {t("Stop ({done} of {total})", restoring)}
      </button>
    );
  }
  if (!missing) return null;
  return (
    <button className="primary" onClick={onRestore} type="button">
      <Download /> {missing === 1 ? t("Install the missing chart") : t("Install the {count} missing", { count: missing })}
    </button>
  );
}

type Props = {
  account: Account;
  installedCount: number;
  /** Charts that are not on the site, so the account cannot bring them back. */
  localOnly: number;
  onRestore: () => void;
  onSignIn: () => void;
  onStop: () => void;
  restoring: RestoreProgress;
};

function describe(account: Account, installedCount: number) {
  if (!account.own) {
    return account.status === "unavailable"
      ? { icon: <CloudAlert />, title: t("Could not reach your account"), text: t("The backup continues when you are back online.") }
      : { icon: <Cloud />, title: t("Keep your charts in your account"), text: t("Sign in and get them all back if you reinstall the game.") };
  }
  if (!account.autoSave) return { icon: <Cloud />, title: t("Cloud backup is off"), text: t("Newly installed charts are not being saved to your account.") };
  if (!account.saved || account.backup === "saving") return { icon: <LoaderCircle className="spin" />, title: t("Saving to your account…"), text: "" };
  if (account.backup === "failed") return { icon: <CloudAlert />, title: t("Some charts are not saved yet"), text: t("Trying again in a minute.") };
  return {
    icon: <CloudCheck />,
    title: installedCount ? t("Your charts are saved in your account") : t("Your account is ready"),
    text: account.saved.size === 1 ? t("1 chart in the cloud") : t("{count} charts in the cloud", { count: account.saved.size })
  };
}

export function CloudBackup({ account, installedCount, localOnly, onRestore, onSignIn, onStop, restoring }: Props) {
  if (account.status === "loading") return null;
  const { icon, text, title } = describe(account, installedCount);
  const note = account.own && localOnly
    ? localOnly === 1 ? t("1 chart is only on this computer, because it is not on the site") : t("{count} charts are only on this computer, because they are not on the site", { count: localOnly })
    : "";
  return (
    <section aria-label={t("Cloud backup")} className="cloud-backup">
      {icon}
      <div>
        <strong>{title}</strong>
        {text || note ? <small>{[text, note].filter(Boolean).join(" · ")}</small> : null}
      </div>
      {account.own ? (
        <>
          {account.autoSave ? null : <button onClick={() => account.setAutoSave(true)} type="button">{t("Turn on")}</button>}
          <RestoreButton missing={account.missing.length} onRestore={onRestore} onStop={onStop} restoring={restoring} />
        </>
      ) : account.status === "unavailable" ? (
        <button onClick={() => void account.refresh()} type="button">{t("Try again")}</button>
      ) : (
        <button onClick={onSignIn} type="button">{t("Sign in")}</button>
      )}
    </section>
  );
}
