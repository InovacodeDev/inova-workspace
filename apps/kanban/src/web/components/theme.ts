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

export function formatDateTime(iso: string | null): string {
  if (!iso) return 'Não informado';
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
  if (!iso) return 'Sem prazo';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('pt-BR');
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'IK';
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() ?? 'IK';
  return `${parts[0]?.charAt(0) ?? ''}${parts[parts.length - 1]?.charAt(0) ?? ''}`.toUpperCase();
}
