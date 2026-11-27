import { useEffect } from "react";

export interface UseKeyboardShortcutsOptions {
  isStreaming: boolean;
  hasPendingApproval: boolean;
  onNewChat: () => void;
  onToggleMobileMenu: () => void;
  onStopStreaming: () => void;
  onDismissApproval: () => void;
}

/**
 * Registers global keyboard shortcuts for common workbench actions:
 * - `Ctrl/Cmd + K`: Start a new chat
 * - `Ctrl/Cmd + Shift + S`: Toggle mobile sidebar
 * - `Esc`: Stop active streaming or close pending tool approval dialog
 */
export function useKeyboardShortcuts({
  isStreaming,
  hasPendingApproval,
  onNewChat,
  onToggleMobileMenu,
  onStopStreaming,
  onDismissApproval,
}: UseKeyboardShortcutsOptions) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onNewChat();
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        onToggleMobileMenu();
      }

      if (e.key === "Escape") {
        if (isStreaming) {
          onStopStreaming();
        }
        if (hasPendingApproval) {
          onDismissApproval();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isStreaming,
    hasPendingApproval,
    onNewChat,
    onToggleMobileMenu,
    onStopStreaming,
    onDismissApproval,
  ]);
}
