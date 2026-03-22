export interface PersistedLogEntry {
  id: string;
  timestamp: string;
  title: string;
  message?: string;
  type: 'info' | 'success' | 'error' | 'warning';
  details?: unknown;
}

export interface PersistedFunctionSummary {
  name: string;
  file: string;
  description: string;
  url?: string;
  bridgeType?: string;
}

export interface PersistedFunctionAnalysisNode extends PersistedFunctionSummary {
  drillDown: number;
  stopReason?: string;
  children?: PersistedFunctionAnalysisNode[];
}

export interface PersistedFunctionAnalysisResult {
  entryFunction: PersistedFunctionSummary;
  subFunctions: PersistedFunctionAnalysisNode[];
}

export interface PersistedGitNode {
  path: string;
  mode: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
  url: string;
}

export interface ProjectAnalysisRecord {
  id: string;
  sourceType?: 'github' | 'local' | 'custom_git';
  projectName: string;
  owner: string;
  repo: string;
  projectUrl: string;
  repoDescription?: string;
  mainLanguage?: string;
  techStack: string[];
  entryFiles: string[];
  confirmedEntryFile?: { path: string; reason: string } | null;
  fileList: string[];
  codeFileList: string[];
  fileTree: PersistedGitNode[];
  functionAnalysis: PersistedFunctionAnalysisResult | null;
  moduleAnalysis: unknown;
  logs: PersistedLogEntry[];
  aiRequestPayload?: unknown;
  aiResponsePayload?: unknown;
  aiUsageStats?: {
    inputTokens: number;
    outputTokens: number;
    totalCalls: number;
  };
  markdown: string;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = 'code-analyzer:project-analysis-history:v1';
const HISTORY_CHANGE_EVENT = 'code-analyzer:history-change';
const EMPTY_HISTORY: ProjectAnalysisRecord[] = [];
let cachedRawHistory: string | null = null;
let cachedParsedHistory: ProjectAnalysisRecord[] = EMPTY_HISTORY;

const isBrowser = () => typeof window !== 'undefined';

const safeArray = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export function readAnalysisHistory(): ProjectAnalysisRecord[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    const list = safeArray<ProjectAnalysisRecord>(parsed);
    return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}

export function writeAnalysisHistory(records: ProjectAnalysisRecord[]) {
  if (!isBrowser()) return;
  const raw = JSON.stringify(records);
  window.localStorage.setItem(STORAGE_KEY, raw);
  cachedRawHistory = raw;
  cachedParsedHistory = [...records].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  window.dispatchEvent(new Event(HISTORY_CHANGE_EVENT));
}

export function getAnalysisById(id: string): ProjectAnalysisRecord | null {
  if (!id) return null;
  const list = readAnalysisHistory();
  return list.find((item) => item.id === id) || null;
}

export function upsertAnalysisRecord(record: ProjectAnalysisRecord) {
  const current = readAnalysisHistory();
  const next = [record, ...current.filter((item) => item.id !== record.id)];
  writeAnalysisHistory(next);
}

export function getAnalysisHistorySnapshot(): ProjectAnalysisRecord[] {
  if (!isBrowser()) return EMPTY_HISTORY;
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw === cachedRawHistory) {
    return cachedParsedHistory;
  }
  if (!raw) {
    cachedRawHistory = null;
    cachedParsedHistory = EMPTY_HISTORY;
    return EMPTY_HISTORY;
  }
  try {
    const parsed = safeArray<ProjectAnalysisRecord>(JSON.parse(raw)).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    cachedRawHistory = raw;
    cachedParsedHistory = parsed;
    return parsed;
  } catch {
    cachedRawHistory = raw;
    cachedParsedHistory = EMPTY_HISTORY;
    return EMPTY_HISTORY;
  }
}

export function subscribeAnalysisHistory(onStoreChange: () => void): () => void {
  if (!isBrowser()) return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onStoreChange();
  };
  const onCustom = () => onStoreChange();
  window.addEventListener('storage', onStorage);
  window.addEventListener(HISTORY_CHANGE_EVENT, onCustom);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(HISTORY_CHANGE_EVENT, onCustom);
  };
}

export const EMPTY_HISTORY_SNAPSHOT = EMPTY_HISTORY;

export const inferRecordSourceType = (
  record: Pick<ProjectAnalysisRecord, 'sourceType' | 'projectUrl'>
): 'github' | 'local' | 'custom_git' => {
  if (record.sourceType) return record.sourceType;
  const url = (record.projectUrl || '').toLowerCase();
  if (url.startsWith('local://')) return 'local';
  if (url.startsWith('https://github.com/')) return 'github';
  return 'custom_git';
};

export function buildProjectMarkdown(record: Omit<ProjectAnalysisRecord, 'markdown'>): string {
  const lines: string[] = [];
  lines.push(`# 项目分析工程文件 - ${record.projectName}`);
  lines.push('');
  lines.push(`- 记录ID: \`${record.id}\``);
  lines.push(`- 项目名称: ${record.projectName}`);
  lines.push(`- 项目地址: ${record.projectUrl}`);
  lines.push(`- Owner/Repo: ${record.owner}/${record.repo}`);
  lines.push(`- 记录创建时间: ${record.createdAt}`);
  lines.push(`- 最后更新时间: ${record.updatedAt}`);
  lines.push('');
  lines.push('## 基本信息');
  lines.push('');
  lines.push(`- 仓库描述: ${record.repoDescription || '无'}`);
  lines.push(`- 主语言: ${record.mainLanguage || '未知'}`);
  lines.push(`- 技术栈: ${record.techStack.length ? record.techStack.join(', ') : '无'}`);
  lines.push(`- 可能入口文件: ${record.entryFiles.length ? record.entryFiles.join(', ') : '无'}`);
  lines.push(`- 确认入口文件: ${record.confirmedEntryFile?.path || '无'}`);
  if (record.confirmedEntryFile?.reason) {
    lines.push(`- 入口确认原因: ${record.confirmedEntryFile.reason}`);
  }
  lines.push('');
  lines.push('## 文件列表');
  lines.push('');
  if (record.fileList.length) {
    record.fileList.forEach((file) => lines.push(`- \`${file}\``));
  } else {
    lines.push('- 无');
  }
  lines.push('');
  lines.push('## 过滤后的代码文件列表');
  lines.push('');
  if (record.codeFileList.length) {
    record.codeFileList.forEach((file) => lines.push(`- \`${file}\``));
  } else {
    lines.push('- 无');
  }
  lines.push('');
  lines.push('## 完整调用链');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(record.functionAnalysis || null, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## 函数模块划分');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(record.moduleAnalysis || null, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Agent 工作日志');
  lines.push('');
  if (record.logs.length) {
    record.logs.forEach((log) => {
      lines.push(`### ${log.timestamp} [${log.type}] ${log.title}`);
      if (log.message) {
        lines.push('');
        lines.push(log.message);
      }
      if (typeof log.details !== 'undefined') {
        lines.push('');
        lines.push('```json');
        lines.push(JSON.stringify(log.details, null, 2));
        lines.push('```');
      }
      lines.push('');
    });
  } else {
    lines.push('- 无');
  }
  lines.push('## AI 请求与响应');
  lines.push('');
  lines.push('### 请求');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(record.aiRequestPayload || null, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('### 响应');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(record.aiResponsePayload || null, null, 2));
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}
