import type { ThemePreference } from './types';

const THEME_STORAGE_KEY = 'inova-theme';

export function getStoredThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark') {
      return raw;
    }
  } catch {
    return 'system';
  }
  return 'system';
}

export function resolveEffectiveTheme(preference: ThemePreference): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyThemePreference(preference: ThemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (preference === 'light' || preference === 'dark') {
    if (meta) {
      meta.content = preference;
    }
    document.documentElement.dataset.theme = preference;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      return;
    }
    return;
  }

  if (meta) {
    meta.content = 'light dark';
  }
  delete document.documentElement.dataset.theme;
  try {
    localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    return;
  }
}

export function toggleQuickTheme(current: ThemePreference): ThemePreference {
  const effective = resolveEffectiveTheme(current);
  const nextResolved: 'light' | 'dark' = effective === 'dark' ? 'light' : 'dark';
  const osTheme: 'light' | 'dark' = window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
  const nextPreference: ThemePreference = nextResolved === osTheme ? 'system' : nextResolved;
  applyThemePreference(nextPreference);
  return nextPreference;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2).replace('.', ',')} ${units[unitIndex] ?? 'GB'}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return 'Nunca';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(iso: string | null): string {
  if (!iso) return 'Não informado';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR');
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ID';
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() ?? 'ID';
  return `${parts[0]?.charAt(0) ?? ''}${parts[parts.length - 1]?.charAt(0) ?? ''}`.toUpperCase();
}
