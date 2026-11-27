import { useState, useEffect, useCallback } from "react";
import type { ThemeMode } from "../types";

/**
 * Manages the application color theme (`light` | `dark`) and synchronizes
 * the `data-theme` attribute on `document.documentElement`.
 */
export function useTheme(initialTheme: ThemeMode = "light") {
  const [theme, setTheme] = useState<ThemeMode>(initialTheme);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  return { theme, setTheme, toggleTheme };
}
