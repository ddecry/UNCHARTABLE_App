import { FolderOpen, RefreshCw, UserRound, X, type LucideIcon } from "lucide-react";
import { useDialog } from "./dialog";
import { getLanguage, t } from "./i18n";

type Highlight = { icon: LucideIcon; title: string; text: string };

/** What changed in this release, shown once after the app updates. */
const highlights: Record<"en" | "pt", Highlight[]> = {
  en: [
    { icon: RefreshCw, title: "Always up to date", text: "The app and your charts update by themselves when you open it." },
    { icon: FolderOpen, title: "Backups in Documents", text: "Easy to find in the UNCHARTABLE folder. You can turn them off in Settings." },
    { icon: UserRound, title: "Profiles and account", text: "Sign in with Discord to keep your charts saved and bring them back anytime." }
  ],
  pt: [
    { icon: RefreshCw, title: "Sempre atualizado", text: "O app e seus charts se atualizam sozinhos quando você abre." },
    { icon: FolderOpen, title: "Backups em Documentos", text: "Fáceis de achar na pasta UNCHARTABLE. Dá para desligar nas Configurações." },
    { icon: UserRound, title: "Perfis e conta", text: "Entre com Discord para guardar seus charts e recuperar tudo quando quiser." }
  ]
};

const SEEN_KEY = "unchartable:whats-new-seen";

export function shouldShowWhatsNew(version: string) {
  try {
    return localStorage.getItem(SEEN_KEY) !== version;
  } catch {
    return false;
  }
}

export function WhatsNew({ onClose, version }: { onClose: () => void; version: string }) {
  const close = () => {
    try {
      localStorage.setItem(SEEN_KEY, version);
    } catch {
      // Without storage the notes simply show again next launch.
    }
    onClose();
  };

  const panel = useDialog<HTMLElement>(close);

  return (
    <div className="details-backdrop" onClick={close} role="presentation">
      <section aria-label={t("What's new")} aria-modal="true" className="whats-new" onClick={(event) => event.stopPropagation()} ref={panel} role="dialog" tabIndex={-1}>
        <div className="whats-new-hero">
          <span aria-hidden="true" className="whats-new-mark" />
          <button aria-label={t("Close")} className="icon-button" onClick={close} type="button">
            <X />
          </button>
          <h2>{t("What's new")}</h2>
          <p>{t("Version {version}", { version })}</p>
        </div>
        <ul className="whats-new-list">
          {highlights[getLanguage()].map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Icon aria-hidden="true" />
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ul>
        <button className="whats-new-done" onClick={close} type="button">{t("Got it")}</button>
      </section>
    </div>
  );
}
