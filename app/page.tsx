'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Code, FolderOpen, Github, History, Search } from 'lucide-react';
import {
  EMPTY_HISTORY_SNAPSHOT,
  getAnalysisHistorySnapshot,
  inferRecordSourceType,
  subscribeAnalysisHistory,
  type ProjectAnalysisRecord,
} from '@/lib/analysis-history';
import { createLocalProjectSession } from '@/lib/code-data-source';
import { SettingsDialog } from '@/app/components/settings-dialog';
import { getAppSettingsSnapshot, subscribeAppSettings } from '@/lib/app-settings';
import { getGitRepoUrlTemplate, parseGitOwnerRepoFromUrl } from '@/lib/git-hosting';

type HomeMode = 'github' | 'local';

export default function Home() {
  const [mode, setMode] = useState<HomeMode>('github');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [localProjectHint, setLocalProjectHint] = useState('');
  const [localLoading, setLocalLoading] = useState(false);
  const appSettings = useSyncExternalStore(
    subscribeAppSettings,
    getAppSettingsSnapshot,
    getAppSettingsSnapshot
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const historyRecords = useSyncExternalStore(
    subscribeAnalysisHistory,
    getAnalysisHistorySnapshot,
    () => EMPTY_HISTORY_SNAPSHOT
  );
  const router = useRouter();

  const handleAnalyzeGithub = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!url.trim()) {
      setError('请输入 GitHub 仓库 URL。');
      return;
    }
    const parsed = parseGitOwnerRepoFromUrl(url.trim(), appSettings.gitWebBaseUrl);
    if (!parsed) {
      setError(`无效的仓库 URL。格式：${getGitRepoUrlTemplate(appSettings.gitWebBaseUrl)}`);
      return;
    }
    const { owner, repo } = parsed;
    router.push(`/analyze?source=github&owner=${owner}&repo=${repo}`);
  };

  const handleOpenHistory = (record: ProjectAnalysisRecord) => {
    const sourceType = inferRecordSourceType(record);
    const params = new URLSearchParams({ history: record.id });
    if (sourceType === 'local') {
      params.set('source', 'local');
    } else {
      params.set('source', 'github');
      params.set('owner', record.owner);
      params.set('repo', record.repo);
    }
    router.push(`/analyze?${params.toString()}`);
  };

  const getSourceTag = (record: ProjectAnalysisRecord) => {
    const sourceType = inferRecordSourceType(record);
    if (sourceType === 'local') return '本地';
    if (sourceType === 'custom_git') return '自定义 Git';
    return 'GitHub';
  };

  const handleChooseLocalProject = () => {
    setError('');
    fileInputRef.current?.click();
  };

  const handleLocalProjectSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setLocalLoading(true);
    setError('');
    try {
      const session = createLocalProjectSession(files);
      setLocalProjectHint(`${session.rootName} (${session.fileCount} files)`);
      router.push(`/analyze?source=local&session=${session.sessionId}`);
    } catch (err: any) {
      setError(err?.message || '本地项目加载失败。');
    } finally {
      setLocalLoading(false);
      e.target.value = '';
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4 bg-gradient-to-br from-slate-50 to-slate-100">
      <div className="fixed top-4 right-4 z-20">
        <SettingsDialog />
      </div>
      <div className="max-w-2xl w-full space-y-8 text-center">
        <div className="flex justify-center mb-8">
          <div className="bg-slate-900 p-4 rounded-2xl shadow-xl">
            {mode === 'github' ? (
              <Github className="w-16 h-16 text-white" />
            ) : (
              <FolderOpen className="w-16 h-16 text-white" />
            )}
          </div>
        </div>

        <div className="space-y-4">
          <h1 className="text-5xl font-extrabold tracking-tight text-slate-900">代码分析器</h1>
          <p className="text-xl text-slate-600 max-w-xl mx-auto">支持 GitHub 项目分析和本地项目分析。</p>
        </div>

        <div className="max-w-xl mx-auto rounded-2xl border border-slate-200 bg-white p-2 flex gap-2">
          <button
            type="button"
            onClick={() => setMode('github')}
            className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
              mode === 'github' ? 'bg-indigo-600 text-white' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            GitHub 项目分析
          </button>
          <button
            type="button"
            onClick={() => setMode('local')}
            className={`flex-1 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
              mode === 'local' ? 'bg-indigo-600 text-white' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            本地项目分析
          </button>
        </div>

        {mode === 'github' ? (
          <form onSubmit={handleAnalyzeGithub} className="mt-8 max-w-xl mx-auto">
            <div className="relative flex items-center">
              <Search className="absolute left-4 w-6 h-6 text-slate-400" />
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={getGitRepoUrlTemplate(appSettings.gitWebBaseUrl)}
                className="w-full pl-12 pr-32 py-4 text-lg bg-white border-2 border-slate-200 rounded-full focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/20 transition-all shadow-sm"
              />
              <button
                type="submit"
                className="absolute right-2 top-2 bottom-2 px-6 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-full flex items-center gap-2 transition-colors"
              >
                分析
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            {error && <p className="text-red-500 mt-3 text-sm font-medium">{error}</p>}
          </form>
        ) : (
          <div className="mt-8 max-w-xl mx-auto">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleLocalProjectSelected}
              className="hidden"
              {...({ webkitdirectory: '' } as Record<string, string>)}
            />
            <button
              type="button"
              onClick={handleChooseLocalProject}
              disabled={localLoading}
              className="w-full py-4 text-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-full flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <FolderOpen className="w-5 h-5" />
              {localLoading ? '读取中...' : '选择本地项目路径'}
            </button>
            <p className="text-xs text-slate-500 mt-3">通过目录选择器读取项目文件并执行本地代码分析。</p>
            {localProjectHint && <p className="text-xs text-slate-500 mt-1">最近选择: {localProjectHint}</p>}
            {error && <p className="text-red-500 mt-3 text-sm font-medium">{error}</p>}
          </div>
        )}

        <div className="max-w-4xl mx-auto mt-8 text-left">
          <div className="flex items-center gap-2 mb-3 text-slate-700">
            <History className="w-4 h-4" />
            <h2 className="text-sm font-semibold">历史分析记录</h2>
          </div>
          {historyRecords.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-4 text-sm text-slate-500">
              暂无历史记录
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {historyRecords.map((record) => (
                <button
                  key={record.id}
                  onClick={() => handleOpenHistory(record)}
                  className="text-left rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md hover:border-indigo-300 transition-all"
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="font-semibold text-slate-900 truncate" title={record.projectName}>
                      {record.projectName}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-100">
                        {getSourceTag(record)}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                        {record.mainLanguage || '未知语言'}
                      </span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 mb-1 truncate" title={record.projectUrl}>
                    {record.projectUrl}
                  </div>
                  <div className="text-xs text-slate-400 mb-3">最近更新: {new Date(record.updatedAt).toLocaleString()}</div>
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <Code className="w-3.5 h-3.5" />
                    <span className="truncate">
                      {record.techStack.length ? record.techStack.slice(0, 4).join(' / ') : '暂无技术栈信息'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
