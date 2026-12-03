import type { HomeReportEntry } from "../api/home";
import type { ReactNode } from "react";
import LazyMount from "./LazyMount";
import ReportThumbnail from "./ReportThumbnail";
import type { ViewMode } from "./ViewModeToggle";

/** Lista de relatorios da tela inicial (Relatorios, Recomendado, Recentes e Favoritos), em cartoes ou em linhas. */
export default function ReportEntryList({
  entries,
  emptyMessage,
  viewMode,
  onOpen,
  renderMenu,
}: {
  entries: HomeReportEntry[];
  emptyMessage: string;
  viewMode: ViewMode;
  onOpen: (entry: HomeReportEntry) => void;
  /** O conteudo do menu de tres pontinhos de cada relatorio (sem isso nao ha menu) */
  renderMenu?: (entry: HomeReportEntry) => ReactNode;
}) {
  // Menu de tres pontinhos, igual ao dos relatorios dentro das colecoes
  function menu(entry: HomeReportEntry) {
    if (!renderMenu) return null;
    return (
      <div style={{ display: "flex", alignItems: "center", flexShrink: 0, marginLeft: "auto" }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {renderMenu(entry)}
      </div>
    );
  }

  if (entries.length === 0) {
    return <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>{emptyMessage}</p>;
  }

  if (viewMode === "icon") {
    return (
      <div key="icon" className="report-icon-grid view-mode-fade" style={{ marginBottom: 20 }}>
        {entries.map((entry) => (
          <div
            key={entry.id}
            className="card report-icon-card"
            role="button"
            tabIndex={0}
            onClick={() => onOpen(entry)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen(entry);
              }
            }}
          >
            <div className="report-icon-card-preview">
              <LazyMount unmountWhenHidden placeholder={<div className="skeleton report-icon-card-preview-skeleton" />}>
                <ReportThumbnail reportId={entry.id} thumbnailUrl={entry.thumbnail_url} />
              </LazyMount>
              <div className="report-icon-card-overlay">
                <span className="material-symbols-outlined">fullscreen</span>
              </div>
            </div>
            <div className="report-icon-card-body" style={{ display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ minWidth: 0, flex: 1, textAlign: "left" }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{entry.name}</div>
                <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{entry.collection_name}</div>
              </div>
              {menu(entry)}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div key="list" className="view-mode-fade" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {entries.map((entry) => (
        <div
          key={entry.id}
          role="button"
          tabIndex={0}
          className="card home-page-item"
          style={{ cursor: "pointer" }}
          onClick={() => onOpen(entry)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpen(entry);
            }
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span className="home-page-item-dot" />
            <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {entry.name}
            </span>
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <span className="badge badge-name">{entry.collection_name}</span>
            {renderMenu ? menu(entry) : <span className="home-page-item-arrow">&rsaquo;</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
