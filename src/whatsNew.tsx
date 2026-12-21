import { Copy, Download, Globe, HardDrive, LayoutGrid, MonitorCog, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { getLanguage, t } from "./i18n";

type Highlight = { icon: ReactNode; title: string; body: string };

/** What changed in this release, shown once after the app updates. */
const highlights: Record<"en" | "pt", Highlight[]> = {
  en: [
    { icon: <LayoutGrid />, title: "A new look", body: "Cleaner pages, larger chart and pack cards, and a details view: click any cover to see difficulties, notes and stats." },
    { icon: <Download />, title: "App updates inside the app", body: "UNCHARTABLE checks GitHub for new versions, verifies the download and restarts itself. You can turn the check off in Settings." },
    { icon: <Copy />, title: "Real duplicates only", body: "Charts are flagged as duplicates only when their chart files and audio are identical. Edited versions stay separate." },
    { icon: <HardDrive />, title: "Faster library", body: "Covers are cached on disk, scans no longer freeze the window, and update checks run in parallel." },
    { icon: <MonitorCog />, title: "Linux fixes", body: "Fixes for blank windows and crashes on NVIDIA and Wayland, updates across drives, and opening links from the AppImage." },
    { icon: <Globe />, title: "Português", body: "The app is now available in Portuguese. Change the language in Settings." }
  ],
  pt: [
    { icon: <LayoutGrid />, title: "Visual novo", body: "Páginas mais limpas, cards de charts e packs maiores e uma tela de detalhes: clique em qualquer capa para ver dificuldades, notas e estatísticas." },
    { icon: <Download />, title: "Atualizações dentro do app", body: "O UNCHARTABLE procura versões novas no GitHub, confere o download e reinicia sozinho. Dá para desligar a verificação nas Configurações." },
    { icon: <Copy />, title: "Só duplicatas de verdade", body: "Um chart só é marcado como duplicado quando os arquivos do chart e o áudio são idênticos. Versões editadas ficam separadas." },
    { icon: <HardDrive />, title: "Biblioteca mais rápida", body: "As capas ficam salvas no disco, a leitura da biblioteca não trava mais a janela e a busca por atualizações roda em paralelo." },
    { icon: <MonitorCog />, title: "Correções no Linux", body: "Corrige a tela em branco e os travamentos em NVIDIA e Wayland, atualizações entre discos diferentes e a abertura de links pelo AppImage." },
    { icon: <Globe />, title: "Português", body: "O app agora está em português. Troque o idioma nas Configurações." }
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
          {highlights[getLanguage()].map((item) => (
            <li key={item.title}>
              <span className="whats-new-icon">{item.icon}</span>
              <div>
                <strong>{item.title}</strong>
                <p>{item.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <footer className="whats-new-foot">
          <button className="primary" onClick={close} type="button">{t("Got it")}</button>
        </footer>
      </section>
    </div>
  );
}
