import { useEffect } from "react";
import {
  Award,
  CalendarDays,
  CheckSquare,
  Download,
  FolderOpen,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  NotebookPen,
  PanelLeftClose,
  Upload,
  UserRound,
  Wallet,
  ArchiveRestore,
  type LucideIcon,
} from "lucide-react";
import type { PageKey } from "./types";

interface SidebarProps {
  page: PageKey;
  mobileOpen: boolean;
  onClose: () => void;
  onNavigate: (page: PageKey) => void;
  applicationCount: number;
  email: string;
  loaded: boolean;
  saving: boolean;
  busy: boolean;
  exporting: boolean;
  onSignOut: () => void;
  onExportMetadata: () => void;
  onExportFull: () => void;
  onImport: () => void;
}

const NAV: Array<{ page: PageKey; label: string; icon: LucideIcon }> = [
  { page: "overview", label: "Overview", icon: LayoutDashboard },
  { page: "applications", label: "Applications", icon: GraduationCap },
  { page: "calendar", label: "Deadlines", icon: CalendarDays },
  { page: "tasks", label: "Tasks & checklists", icon: CheckSquare },
  { page: "documents", label: "Documents", icon: FolderOpen },
  { page: "expenses", label: "Expenses", icon: Wallet },
  { page: "scholarships", label: "Scholarships", icon: Award },
  { page: "profile", label: "My profile", icon: UserRound },
  { page: "notes", label: "Lessons & notes", icon: NotebookPen },
];

export default function Sidebar({
  page,
  mobileOpen,
  onClose,
  onNavigate,
  applicationCount,
  email,
  loaded,
  saving,
  busy,
  exporting,
  onSignOut,
  onExportMetadata,
  onExportFull,
  onImport,
}: SidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onClose]);

  const dataDisabled = !loaded || busy || exporting;

  return (
    <>
      {mobileOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close navigation"
          tabIndex={-1}
          onClick={onClose}
        />
      )}
      <aside id="app-sidebar" className={mobileOpen ? "sidebar open" : "sidebar"} aria-label="Workspace navigation">
        <div className="brand">
          <span className="brandmark" aria-hidden="true">
            <GraduationCap size={23} />
          </span>
          <div>
            <strong>AdmitPilot</strong>
            <small>Application workspace</small>
          </div>
          <button type="button" className="icon mobileOnly" aria-label="Close navigation" onClick={onClose}>
            <PanelLeftClose size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="navlabel" id="nav-label">
          WORKSPACE
        </div>
        <nav aria-labelledby="nav-label">
          {NAV.map(({ page: target, label, icon: Icon }) => (
            <button
              key={target}
              type="button"
              onClick={() => onNavigate(target)}
              className={page === target ? "nav active" : "nav"}
              aria-current={page === target ? "page" : undefined}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{label}</span>
              {target === "applications" && <small aria-label={`${applicationCount} applications`}>{applicationCount}</small>}
            </button>
          ))}
        </nav>

        <div className="sidebottom">
          <div className="navlabel side-label" id="data-label">
            DATA
          </div>
          <div role="group" aria-labelledby="data-label" className="data-actions">
            <button type="button" className="nav" onClick={onImport} disabled={!loaded || busy}>
              <ArchiveRestore size={18} aria-hidden="true" />
              Import data
            </button>
            <button type="button" className="nav" onClick={onExportMetadata} disabled={dataDisabled}>
              <Download size={18} aria-hidden="true" />
              Export metadata
            </button>
            <button type="button" className="nav" onClick={onExportFull} disabled={dataDisabled}>
              <Upload size={18} aria-hidden="true" />
              {exporting ? "Preparing backup…" : "Full backup"}
            </button>
          </div>
          <button type="button" className="nav" disabled={saving || busy} onClick={onSignOut}>
            <LogOut size={18} aria-hidden="true" />
            Sign out
          </button>
          <div className="account">
            <div className="avatar" aria-hidden="true">
              {email.slice(0, 1).toUpperCase()}
            </div>
            <div>
              <strong title={email}>{email.split("@")[0]}</strong>
              <small>Private workspace</small>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
