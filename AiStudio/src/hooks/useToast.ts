import { useState, useCallback, useRef, useEffect } from "react";
import type { ToastNotification } from "../types";

/**
 * Manages transient floating toast notifications with automatic dismissal
 * for non-error statuses.
 */
export function useToast() {
  const [toastNotification, setToastNotification] = useState<ToastNotification | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToastNotification(null);
  }, []);

  const showToast = useCallback(
    (
      status: ToastNotification["status"],
      message: string,
      actionLabel?: string,
      onAction?: () => void,
    ) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }

      setToastNotification({ status, message, actionLabel, onAction });

      // Keep error toasts visible until explicitly dismissed by the user
      if (status !== "error") {
        timerRef.current = setTimeout(() => {
          setToastNotification(null);
          timerRef.current = null;
        }, 5000);
      }
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { toastNotification, showToast, dismissToast };
}
