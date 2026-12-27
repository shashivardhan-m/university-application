import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ConfirmDialog from "../ConfirmDialog";
import DeadlineList from "../DeadlineList";
import EmptyState from "../EmptyState";
import ErrorBoundary from "../ErrorBoundary";
import Toast from "../Toast";
import type { DeadlineItem } from "../../lib/stats";

afterEach(() => {
  vi.useRealTimers();
});

describe("ConfirmDialog", () => {
  it("exposes alertdialog semantics, traps focus, closes on Escape and restores focus", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Delete record
          </button>
          {open && (
            <ConfirmDialog
              title="Delete this record?"
              description="This cannot be undone."
              confirmLabel="Delete"
              danger
              onCancel={() => {
                onCancel();
                setOpen(false);
              }}
              onConfirm={onConfirm}
            />
          )}
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Delete record" });
    await user.click(trigger);

    const dialog = screen.getByRole("alertdialog", { name: "Delete this record?" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleDescription("This cannot be undone.");

    // Initial focus lands on the safe Cancel action.
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();

    // Forward Tab wraps from the last element (Delete) to the first (Close).
    const confirm = screen.getByRole("button", { name: "Delete" });
    const close = screen.getByRole("button", { name: "Close confirmation" });
    confirm.focus();
    await user.tab();
    expect(close).toHaveFocus();

    // Backward Tab wraps from the first element to the last.
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();

    // Escape cancels and focus returns to the trigger.
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("does not close on Escape or overlay click while busy, and ignores clicks inside the dialog", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        title="Delete this record?"
        description="Working"
        confirmLabel="Delete"
        busy
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
    expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();

    const dialog = screen.getByRole("alertdialog");
    await user.click(dialog);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels on overlay click when idle and confirms with the danger styling", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const { container } = render(
      <ConfirmDialog
        title="Delete this record?"
        description="Irreversible"
        confirmLabel="Delete"
        danger
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
    const confirm = screen.getByRole("button", { name: "Delete" });
    expect(confirm).toHaveClass("danger-solid");
    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const overlay = container.querySelector(".overlay") as HTMLElement;
    await user.click(overlay);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("Toast", () => {
  it("uses status/alert roles, dismisses manually and auto-dismisses", async () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = render(<Toast message="Saved" onDismiss={onDismiss} />);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    act(() => {
      vi.advanceTimersByTime(3499);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<Toast message="Failed to save" tone="error" onDismiss={onDismiss} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Failed to save");
    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("dismisses from the close button", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<Toast message="Saved" onDismiss={onDismiss} />);
    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("EmptyState", () => {
  it("renders a title, description and optional action", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { rerender } = render(<EmptyState title="No universities yet" description="Add your first university." />);
    expect(screen.getByRole("heading", { name: "No universities yet" })).toBeInTheDocument();
    expect(screen.getByText("Add your first university.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(<EmptyState title="No universities yet" description="Add your first university." actionLabel="Add university" onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: "Add university" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe("DeadlineList", () => {
  const items: DeadlineItem[] = [
    { id: "a", key: "applications", title: "MIT", subtitle: "MS CS", kind: "Application", due: "2027-01-10", days: 14, state: "soon" },
    { id: "b", key: "tasks", title: "Ask for LOR", subtitle: "MIT", kind: "Task", due: "2026-12-20", days: -7, state: "overdue" },
    { id: "c", key: "documents", title: "SOP", subtitle: "General", kind: "Document", due: "2027-02-01", days: 36, state: "upcoming" },
  ];

  it("renders accessible buttons, applies the limit and reports the clicked item", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { rerender } = render(<DeadlineList items={items} today="2026-12-27" onOpen={onOpen} limit={2} compact />);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveAccessibleName("MIT — Application, Due in 14 days");
    expect(buttons[0]).toHaveTextContent("Due soon");
    expect(buttons[1]).toHaveAccessibleName("Ask for LOR — Task, Overdue by 7 days");
    expect(buttons[1]).toHaveTextContent("Overdue");
    await user.click(buttons[1]);
    expect(onOpen).toHaveBeenCalledWith(items[1]);

    rerender(<DeadlineList items={items} today="2026-12-27" onOpen={onOpen} />);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "SOP — Document, Due 1 Feb 2027" })).toHaveTextContent("Upcoming");
  });

  it("renders nothing for an empty list", () => {
    const { container } = render(<DeadlineList items={[]} today="2026-12-27" onOpen={() => undefined} />);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });
});

describe("ErrorBoundary", () => {
  it("shows a recoverable fallback instead of a blank screen when a child throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Bomb(): never {
      throw new Error("kaboom with sensitive details");
    }
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong in the interface");
    expect(screen.getByRole("button", { name: "Reload AdmitPilot" })).toBeInTheDocument();
    // The raw error message (which could contain user data) is not shown to the user.
    expect(screen.queryByText(/kaboom/)).not.toBeInTheDocument();
    consoleError.mockRestore();
  });
});
