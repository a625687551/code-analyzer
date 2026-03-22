'use client';

import { getAppSettingsSnapshot } from '@/lib/app-settings';
import { buildGitApiUrl, buildGitRepoWebUrl } from '@/lib/git-hosting';

export type DataSourceKind = 'github' | 'local';

export interface DataSourceFileNode {
  path: string;
  mode: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
  url: string;
}

export interface DataSourceProjectRef {
  source: DataSourceKind;
  owner?: string;
  repo?: string;
  sessionId?: string;
}

export interface DataSourceProjectMeta {
  projectName: string;
  projectUrl: string;
  description: string;
  owner: string;
  repo: string;
  defaultBranch?: string;
}

export interface SearchFileContentOptions {
  query: string;
  paths?: string[];
  limit?: number;
}

export interface CodeDataSource {
  kind: DataSourceKind;
  getProjectMeta(projectRef: DataSourceProjectRef): Promise<DataSourceProjectMeta>;
  listFiles(projectRef: DataSourceProjectRef): Promise<DataSourceFileNode[]>;
  readFile(
    projectRef: DataSourceProjectRef,
    target: { path?: string; sha?: string }
  ): Promise<string>;
  searchFileContent(
    projectRef: DataSourceProjectRef,
    options: SearchFileContentOptions
  ): Promise<string[]>;
}

interface LocalProjectSession {
  id: string;
  rootName: string;
  createdAt: number;
  filesByPath: Map<string, File>;
  pathBySha: Map<string, string>;
  nodes: DataSourceFileNode[];
}

const localProjectSessions = new Map<string, LocalProjectSession>();

const hashString = (value: string) => {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
};

const decodeBase64Utf8 = (input: string) => {
  const normalized = input.replace(/\n/g, '');
  const binary = atob(normalized);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const getCommonRootName = (paths: string[]) => {
  const first = paths[0] || '';
  const root = first.split('/')[0] || '';
  if (!root) return '';
  const allMatch = paths.every((path) => path.startsWith(`${root}/`) || path === root);
  return allMatch ? root : '';
};

const buildLocalNodes = (filePaths: string[], filesByPath: Map<string, File>) => {
  const nodes: DataSourceFileNode[] = [];
  const dirSet = new Set<string>();
  const pathBySha = new Map<string, string>();

  filePaths.forEach((filePath) => {
    const segments = filePath.split('/');
    for (let i = 1; i < segments.length; i += 1) {
      dirSet.add(segments.slice(0, i).join('/'));
    }
  });

  const sortedDirs = Array.from(dirSet).sort((a, b) => a.localeCompare(b));
  sortedDirs.forEach((dir) => {
    pathBySha.set(`tree_${hashString(dir)}`, dir);
    nodes.push({
      path: dir,
      mode: '040000',
      type: 'tree',
      sha: `tree_${hashString(dir)}`,
      url: '',
    });
  });

  const sortedFiles = [...filePaths].sort((a, b) => a.localeCompare(b));
  sortedFiles.forEach((filePath) => {
    const file = filesByPath.get(filePath);
    const sha = `blob_${hashString(`${filePath}:${file?.size || 0}:${file?.lastModified || 0}`)}`;
    pathBySha.set(sha, filePath);
    nodes.push({
      path: filePath,
      mode: '100644',
      type: 'blob',
      sha,
      size: file?.size,
      url: '',
    });
  });

  return { nodes, pathBySha };
};

export const createLocalProjectSession = (inputFiles: FileList | File[]) => {
  const files = Array.from(inputFiles || []);
  const rawPaths = files.map((file) => file.webkitRelativePath || file.name).filter(Boolean);
  if (!rawPaths.length) {
    throw new Error('未选择有效文件。');
  }

  const commonRoot = getCommonRootName(rawPaths);
  const normalizedPaths = rawPaths.map((path) => {
    if (commonRoot && path.startsWith(`${commonRoot}/`)) {
      return path.slice(commonRoot.length + 1);
    }
    return path;
  });

  const filesByPath = new Map<string, File>();
  normalizedPaths.forEach((path, index) => {
    filesByPath.set(path, files[index]);
  });

  const { nodes, pathBySha } = buildLocalNodes(normalizedPaths, filesByPath);
  const sessionId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const rootName = commonRoot || 'local-project';
  localProjectSessions.set(sessionId, {
    id: sessionId,
    rootName,
    createdAt: Date.now(),
    filesByPath,
    pathBySha,
    nodes,
  });

  return {
    sessionId,
    rootName,
    fileCount: normalizedPaths.length,
  };
};

export const getLocalProjectSession = (sessionId: string) => {
  return localProjectSessions.get(sessionId) || null;
};

class GitHubCodeDataSource implements CodeDataSource {
  kind: DataSourceKind = 'github';
  private repoCache = new Map<string, DataSourceProjectMeta>();
  private treeCache = new Map<string, DataSourceFileNode[]>();
  private contentCache = new Map<string, string>();

  private getRepoKey(owner: string, repo: string) {
    return `${owner}/${repo}`;
  }

  private async githubFetch(url: string, init: RequestInit = {}) {
    const token = getAppSettingsSnapshot().githubToken;
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/vnd.github+json');
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, { ...init, headers });
  }

  async getProjectMeta(projectRef: DataSourceProjectRef): Promise<DataSourceProjectMeta> {
    const owner = projectRef.owner?.trim();
    const repo = projectRef.repo?.trim();
    if (!owner || !repo) {
      throw new Error('缺少 GitHub 仓库信息。');
    }
    const cacheKey = this.getRepoKey(owner, repo);
    const cached = this.repoCache.get(cacheKey);
    if (cached) return cached;

    const settings = getAppSettingsSnapshot();
    const repoRes = await this.githubFetch(
      buildGitApiUrl(`/repos/${owner}/${repo}`, settings.gitApiBaseUrl)
    );
    if (!repoRes.ok) {
      if (repoRes.status === 404) throw new Error('未找到仓库或仓库是私有的。');
      if (repoRes.status === 403) throw new Error('超出 API 速率限制，请稍后重试。');
      throw new Error('获取仓库信息失败。');
    }
    const repoData = await repoRes.json();
    const meta: DataSourceProjectMeta = {
      projectName: repo,
      projectUrl: buildGitRepoWebUrl(owner, repo, settings.gitWebBaseUrl),
      description: repoData.description || '',
      owner,
      repo,
      defaultBranch: repoData.default_branch || 'main',
    };
    this.repoCache.set(cacheKey, meta);
    return meta;
  }

  async listFiles(projectRef: DataSourceProjectRef): Promise<DataSourceFileNode[]> {
    const meta = await this.getProjectMeta(projectRef);
    const cacheKey = this.getRepoKey(meta.owner, meta.repo);
    const cached = this.treeCache.get(cacheKey);
    if (cached) return cached;

    const settings = getAppSettingsSnapshot();
    const treeRes = await this.githubFetch(
      buildGitApiUrl(
        `/repos/${meta.owner}/${meta.repo}/git/trees/${meta.defaultBranch}?recursive=1`,
        settings.gitApiBaseUrl
      )
    );
    if (!treeRes.ok) {
      throw new Error('获取仓库树结构失败。');
    }
    const treeData = await treeRes.json();
    const nodes = (treeData.tree || []) as DataSourceFileNode[];
    this.treeCache.set(cacheKey, nodes);
    return nodes;
  }

  async readFile(
    projectRef: DataSourceProjectRef,
    target: { path?: string; sha?: string }
  ): Promise<string> {
    const meta = await this.getProjectMeta(projectRef);
    const cacheBaseKey = this.getRepoKey(meta.owner, meta.repo);
    let blobSha = target.sha || '';

    if (!blobSha && target.path) {
      const nodes = await this.listFiles(projectRef);
      const matched = nodes.find((node) => node.type === 'blob' && node.path === target.path);
      if (!matched) throw new Error(`文件不存在: ${target.path}`);
      blobSha = matched.sha;
    }
    if (!blobSha) throw new Error('缺少文件定位信息。');

    const cacheKey = `${cacheBaseKey}:${blobSha}`;
    const cached = this.contentCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const settings = getAppSettingsSnapshot();
    const res = await this.githubFetch(
      buildGitApiUrl(`/repos/${meta.owner}/${meta.repo}/git/blobs/${blobSha}`, settings.gitApiBaseUrl)
    );
    if (!res.ok) throw new Error('获取文件内容失败。');
    const data = await res.json();
    const decoded = decodeBase64Utf8(data.content || '');
    this.contentCache.set(cacheKey, decoded);
    return decoded;
  }

  async searchFileContent(
    projectRef: DataSourceProjectRef,
    options: SearchFileContentOptions
  ): Promise<string[]> {
    const query = options.query?.trim();
    if (!query) return [];
    const limit = options.limit || 50;
    const nodes = await this.listFiles(projectRef);
    const candidates = (options.paths?.length
      ? options.paths
      : nodes.filter((node) => node.type === 'blob').map((node) => node.path)
    ).slice(0, 1200);
    const matched: string[] = [];
    const loweredQuery = query.toLowerCase();
    for (const path of candidates) {
      if (matched.length >= limit) break;
      try {
        const content = await this.readFile(projectRef, { path });
        if (content.toLowerCase().includes(loweredQuery)) {
          matched.push(path);
        }
      } catch {
        // ignore non-text/broken files
      }
    }
    return matched;
  }
}

class LocalFileSystemDataSource implements CodeDataSource {
  kind: DataSourceKind = 'local';
  private contentCache = new Map<string, string>();

  private getSession(projectRef: DataSourceProjectRef) {
    const sessionId = projectRef.sessionId?.trim();
    if (!sessionId) throw new Error('缺少本地项目会话信息。');
    const session = getLocalProjectSession(sessionId);
    if (!session) throw new Error('本地项目会话不存在或已失效，请重新选择项目目录。');
    return session;
  }

  async getProjectMeta(projectRef: DataSourceProjectRef): Promise<DataSourceProjectMeta> {
    const session = this.getSession(projectRef);
    return {
      projectName: session.rootName,
      projectUrl: `local://${session.rootName}`,
      description: '本地文件系统项目',
      owner: 'local',
      repo: session.rootName,
    };
  }

  async listFiles(projectRef: DataSourceProjectRef): Promise<DataSourceFileNode[]> {
    const session = this.getSession(projectRef);
    return session.nodes;
  }

  async readFile(
    projectRef: DataSourceProjectRef,
    target: { path?: string; sha?: string }
  ): Promise<string> {
    const session = this.getSession(projectRef);
    const path =
      target.path ||
      (target.sha ? session.pathBySha.get(target.sha) : undefined);
    if (!path) throw new Error('缺少文件定位信息。');

    const cacheKey = `${session.id}:${path}`;
    const cached = this.contentCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const file = session.filesByPath.get(path);
    if (!file) throw new Error(`文件不存在: ${path}`);
    const content = await file.text();
    this.contentCache.set(cacheKey, content);
    return content;
  }

  async searchFileContent(
    projectRef: DataSourceProjectRef,
    options: SearchFileContentOptions
  ): Promise<string[]> {
    const query = options.query?.trim();
    if (!query) return [];
    const session = this.getSession(projectRef);
    const candidates = (options.paths?.length
      ? options.paths
      : Array.from(session.filesByPath.keys())
    ).slice(0, 1200);
    const limit = options.limit || 50;
    const loweredQuery = query.toLowerCase();
    const matched: string[] = [];
    for (const path of candidates) {
      if (matched.length >= limit) break;
      try {
        const content = await this.readFile(projectRef, { path });
        if (content.toLowerCase().includes(loweredQuery)) {
          matched.push(path);
        }
      } catch {
        // ignore unreadable files
      }
    }
    return matched;
  }
}

export const createGitHubDataSource = (): CodeDataSource => new GitHubCodeDataSource();

export const createLocalFileSystemDataSource = (): CodeDataSource =>
  new LocalFileSystemDataSource();
