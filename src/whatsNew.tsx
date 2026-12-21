import { X } from "lucide-react";
import { useEffect } from "react";
import { getLanguage, t } from "./i18n";

/** What changed in this release, shown once after the app updates. */
const highlights: Record<"en" | "pt", string[]> = {
  en: [
    "Choose in Settings whether replaced charts are backed up.",
    "The Windows download is now simply UNCHARTABLE.exe.",
    "Shorter release notes."
  ],
  pt: [
    "Escolha nas Configurações se os charts substituídos ganham backup.",
    "O download do Windows agora se chama só UNCHARTABLE.exe.",
    "Notas de versão mais curtas."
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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="details-backdrop" onClick={close} role="presentation">
      <section aria-label={t("What's new")} aria-modal="true" className="whats-new" onClick={(event) => event.stopPropagation()} role="dialog">
        <header className="whats-new-head">
          <div>
            <p className="whats-new-version">UNCHARTABLE v{version}</p>
            <h2>{t("What's new")}</h2>
          </div>
          <button aria-label={t("Close")} className="icon-button" onClick={close} type="button">
            <X />
          </button>
        </header>
        <ul className="whats-new-list">
          {highlights[getLanguage()].map((item) => <li key={item}>{item}</li>)}
        </ul>
        <footer className="whats-new-foot">
          <button className="primary" onClick={close} type="button">{t("Got it")}</button>
        </footer>
      </section>
    </div>
  );
}
