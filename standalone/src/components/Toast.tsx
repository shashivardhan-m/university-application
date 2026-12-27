import { useEffect } from "react";
import { CheckCircle2, X } from "lucide-react";

interface ToastProps {
  message: string;
  tone?: "success" | "error";
  onDismiss: () => void;
}

export default function Toast({ message, tone = "success", onDismiss }: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, tone === "error" ? 6000 : 3500);
    return () => window.clearTimeout(timer);
  }, [message, tone, onDismiss]);

  return (
    <div className={`toast ${tone === "error" ? "toast-error" : ""}`} role={tone === "error" ? "alert" : "status"}>
      <CheckCircle2 size={18} aria-hidden="true" />
      <span>{message}</span>
      <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={onDismiss}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
