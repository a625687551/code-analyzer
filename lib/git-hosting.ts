const DEFAULT_GIT_WEB_BASE_URL = 'https://github.com';
const DEFAULT_GIT_API_BASE_URL = 'https://api.github.com';

const normalizeBaseUrl = (value: string, fallback: string) => {
  const trimmed = (value || '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return fallback;
  }
};

export const resolveGitWebBaseUrl = (value?: string) =>
  normalizeBaseUrl(value || '', DEFAULT_GIT_WEB_BASE_URL);

export const resolveGitApiBaseUrl = (value?: string) =>
  normalizeBaseUrl(value || '', DEFAULT_GIT_API_BASE_URL);

export const buildGitRepoWebUrl = (owner: string, repo: string, webBaseUrl?: string) =>
  `${resolveGitWebBaseUrl(webBaseUrl)}/${owner}/${repo}`;

export const buildGitApiUrl = (path: string, apiBaseUrl?: string) => {
  const base = resolveGitApiBaseUrl(apiBaseUrl);
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
};

export const getGitRepoUrlTemplate = (webBaseUrl?: string) =>
  `${resolveGitWebBaseUrl(webBaseUrl)}/owner/repo`;

export const parseGitOwnerRepoFromUrl = (
  input: string,
  webBaseUrl?: string
): { owner: string; repo: string } | null => {
  const target = (input || '').trim();
  if (!target) return null;
  try {
    const configuredBase = new URL(resolveGitWebBaseUrl(webBaseUrl));
    const parsed = new URL(target);
    if (parsed.origin !== configuredBase.origin) return null;

    const configuredPrefix = configuredBase.pathname.replace(/\/+$/, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (configuredPrefix && !pathname.startsWith(configuredPrefix)) return null;

    const relativePath = configuredPrefix
      ? pathname.slice(configuredPrefix.length)
      : pathname;
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.length !== 2) return null;

    const owner = segments[0];
    const repo = segments[1].replace(/\.git$/i, '');
    if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null;
    return { owner, repo };
  } catch {
    return null;
  }
};

