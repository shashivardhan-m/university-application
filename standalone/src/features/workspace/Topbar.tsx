import { ChevronRight, Menu, ShieldCheck } from "lucide-react";

interface TopbarProps {
  title: string;
  mobileOpen: boolean;
  status: "connecting" | "saved" | "saving" | "error";
  onOpenNav: () => void;
}

const STATUS_COPY: Record<TopbarProps["status"], string> = {
  connecting: "Connecting…",
  saved: "Cloud synced",
  saving: "Saving…",
  error: "Sync issue",
};

export default function Topbar({ title, mobileOpen, status, onOpenNav }: TopbarProps) {
  return (
    <header className="top">
      <div className="crumb">
        <button
          type="button"
          className="icon mobileOnly"
          aria-label="Open navigation"
          aria-controls="app-sidebar"
          aria-expanded={mobileOpen}
          onClick={onOpenNav}
        >
          <Menu size={22} aria-hidden="true" />
        </button>
        <span className="crumb-root">Workspace</span>
        <ChevronRight size={15} aria-hidden="true" className="crumb-sep" />
        <strong>{title}</strong>
      </div>
      <div className={`topstatus status-${status}`} role="status" aria-live="polite">
        <span className="dot" aria-hidden="true" />
        <span>{STATUS_COPY[status]}</span>
        <span className="divider-v" aria-hidden="true" />
        <ShieldCheck size={18} aria-hidden="true" />
        <span className="sr-only">Private workspace protected by row-level security</span>
      </div>
    </header>
  );
}
