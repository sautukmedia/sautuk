import { useCallback, useEffect, useState } from 'react';

// index.html applies the saved theme before first paint; keep the key in sync.
export const THEME_STORAGE_KEY = 'sautuk:theme';

export function useDarkMode() {
  const [darkMode, setDarkMode] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);
  const toggleDarkMode = useCallback(() => {
    setDarkMode((current) => {
      const next = !current;
      try { localStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light'); } catch { /* Storage blocked: theme lasts for this visit. */ }
      return next;
    });
  }, []);
  return [darkMode, toggleDarkMode] as const;
}
