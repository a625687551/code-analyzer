'use client';

import { resolveGitApiBaseUrl, resolveGitWebBaseUrl } from '@/lib/git-hosting';

export interface AppSettings {
  aiBaseUrl: string;
  aiApiKey: string;
  aiModelName: string;
  githubToken: string;
  gitWebBaseUrl: string;
  gitApiBaseUrl: string;
  maxRecursionDepth: number;
  maxSubFunctions: number;
}

export type AppSettingKey = keyof AppSettings;

interface AppSettingsEnvInfoItem {
  variable: string;
  value: string;
}

export type AppSettingsEnvInfo = Partial<Record<AppSettingKey, AppSettingsEnvInfoItem>>;

const STORAGE_KEY = 'code_analyzer_app_settings_v1';
const DEFAULT_AI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const DEFAULT_GIT_WEB_BASE_URL = 'https://github.com';
const DEFAULT_GIT_API_BASE_URL = 'https://api.github.com';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  aiBaseUrl: DEFAULT_AI_BASE_URL,
  aiApiKey: '',
  aiModelName: 'gemini-3-flash-preview',
  githubToken: '',
  gitWebBaseUrl: DEFAULT_GIT_WEB_BASE_URL,
  gitApiBaseUrl: DEFAULT_GIT_API_BASE_URL,
  maxRecursionDepth: 2,
  maxSubFunctions: 10,
};

const clampInteger = (value: unknown, fallback: number, min: number, max = 1000) => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

const normalizeText = (value: unknown, fallback = '') =>
  typeof value === 'string' ? value.trim() : fallback;

const sanitizeSettings = (input: Partial<AppSettings>): AppSettings => ({
  aiBaseUrl: normalizeText(input.aiBaseUrl, DEFAULT_AI_BASE_URL) || DEFAULT_AI_BASE_URL,
  aiApiKey: normalizeText(input.aiApiKey),
  aiModelName: normalizeText(input.aiModelName, DEFAULT_APP_SETTINGS.aiModelName) || DEFAULT_APP_SETTINGS.aiModelName,
  githubToken: normalizeText(input.githubToken),
  gitWebBaseUrl: resolveGitWebBaseUrl(normalizeText(input.gitWebBaseUrl, DEFAULT_GIT_WEB_BASE_URL)),
  gitApiBaseUrl: resolveGitApiBaseUrl(normalizeText(input.gitApiBaseUrl, DEFAULT_GIT_API_BASE_URL)),
  maxRecursionDepth: clampInteger(input.maxRecursionDepth, DEFAULT_APP_SETTINGS.maxRecursionDepth, 0, 10),
  maxSubFunctions: clampInteger(input.maxSubFunctions, DEFAULT_APP_SETTINGS.maxSubFunctions, 1, 50),
});

const resolveEnvSettings = (): { overrides: Partial<AppSettings>; info: AppSettingsEnvInfo } => {
  const info: AppSettingsEnvInfo = {};
  const overrides: Partial<AppSettings> = {};

  const aiBaseUrl = process.env.NEXT_PUBLIC_AI_BASE_URL?.trim();
  if (aiBaseUrl) {
    overrides.aiBaseUrl = aiBaseUrl;
    info.aiBaseUrl = { variable: 'NEXT_PUBLIC_AI_BASE_URL', value: aiBaseUrl };
  }

  const aiApiKeyFromPrimary = process.env.NEXT_PUBLIC_AI_API_KEY?.trim();
  const aiApiKeyFromLegacy = process.env.NEXT_PUBLIC_GEMINI_API_KEY?.trim();
  const aiApiKey = aiApiKeyFromPrimary || aiApiKeyFromLegacy;
  if (aiApiKey) {
    overrides.aiApiKey = aiApiKey;
    info.aiApiKey = {
      variable: aiApiKeyFromPrimary ? 'NEXT_PUBLIC_AI_API_KEY' : 'NEXT_PUBLIC_GEMINI_API_KEY',
      value: aiApiKey,
    };
  }

  const aiModelName = process.env.NEXT_PUBLIC_AI_MODEL_NAME?.trim();
  if (aiModelName) {
    overrides.aiModelName = aiModelName;
    info.aiModelName = { variable: 'NEXT_PUBLIC_AI_MODEL_NAME', value: aiModelName };
  }

  const githubToken = process.env.NEXT_PUBLIC_GITHUB_TOKEN?.trim();
  if (githubToken) {
    overrides.githubToken = githubToken;
    info.githubToken = { variable: 'NEXT_PUBLIC_GITHUB_TOKEN', value: githubToken };
  }

  const gitWebBaseUrl = process.env.NEXT_PUBLIC_GIT_WEB_BASE_URL?.trim();
  if (gitWebBaseUrl) {
    const resolved = resolveGitWebBaseUrl(gitWebBaseUrl);
    overrides.gitWebBaseUrl = resolved;
    info.gitWebBaseUrl = { variable: 'NEXT_PUBLIC_GIT_WEB_BASE_URL', value: resolved };
  }

  const gitApiBaseUrl = process.env.NEXT_PUBLIC_GIT_API_BASE_URL?.trim();
  if (gitApiBaseUrl) {
    const resolved = resolveGitApiBaseUrl(gitApiBaseUrl);
    overrides.gitApiBaseUrl = resolved;
    info.gitApiBaseUrl = { variable: 'NEXT_PUBLIC_GIT_API_BASE_URL', value: resolved };
  }

  const maxRecursionDepth = process.env.NEXT_PUBLIC_AI_MAX_RECURSION_DEPTH?.trim();
  if (maxRecursionDepth) {
    overrides.maxRecursionDepth = clampInteger(maxRecursionDepth, DEFAULT_APP_SETTINGS.maxRecursionDepth, 0, 10);
    info.maxRecursionDepth = { variable: 'NEXT_PUBLIC_AI_MAX_RECURSION_DEPTH', value: maxRecursionDepth };
  }

  const maxSubFunctions = process.env.NEXT_PUBLIC_AI_MAX_SUB_FUNCTIONS?.trim();
  if (maxSubFunctions) {
    overrides.maxSubFunctions = clampInteger(maxSubFunctions, DEFAULT_APP_SETTINGS.maxSubFunctions, 1, 50);
    info.maxSubFunctions = { variable: 'NEXT_PUBLIC_AI_MAX_SUB_FUNCTIONS', value: maxSubFunctions };
  }

  return { overrides, info };
};

const ENV_SETTINGS = resolveEnvSettings();
const listeners = new Set<() => void>();
let initialized = false;
let currentSettings = sanitizeSettings({ ...DEFAULT_APP_SETTINGS, ...ENV_SETTINGS.overrides });

const persistSettings = (settings: AppSettings) => {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
};

const emitSettingsChange = () => {
  listeners.forEach((listener) => listener());
};

const initializeSettings = () => {
  if (initialized) return;
  initialized = true;

  if (typeof window === 'undefined') {
    currentSettings = sanitizeSettings({ ...DEFAULT_APP_SETTINGS, ...ENV_SETTINGS.overrides });
    return;
  }

  let persisted: Partial<AppSettings> = {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      persisted = JSON.parse(raw) as Partial<AppSettings>;
    }
  } catch {
    persisted = {};
  }

  currentSettings = sanitizeSettings({
    ...DEFAULT_APP_SETTINGS,
    ...persisted,
    ...ENV_SETTINGS.overrides,
  });

  persistSettings(currentSettings);
};

export const getAppSettingsSnapshot = (): AppSettings => {
  initializeSettings();
  return currentSettings;
};

export const getAppSettingsEnvInfo = (): AppSettingsEnvInfo => ENV_SETTINGS.info;

export const subscribeAppSettings = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const updateAppSettings = (nextPatch: Partial<AppSettings>) => {
  initializeSettings();
  currentSettings = sanitizeSettings({
    ...currentSettings,
    ...nextPatch,
    ...ENV_SETTINGS.overrides,
  });
  persistSettings(currentSettings);
  emitSettingsChange();
};
