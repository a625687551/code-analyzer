'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { Settings, X } from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  getAppSettingsEnvInfo,
  getAppSettingsSnapshot,
  subscribeAppSettings,
  updateAppSettings,
  type AppSettings,
  type AppSettingKey,
} from '@/lib/app-settings';

const maskSecret = (value: string) => {
  if (!value) return '';
  if (value.length <= 8) return '*'.repeat(value.length);
  return `${value.slice(0, 4)}${'*'.repeat(Math.max(value.length - 8, 4))}${value.slice(-4)}`;
};

const parseInteger = (value: string, fallback: number) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const buildEnvHint = (
  key: AppSettingKey,
  envInfo: ReturnType<typeof getAppSettingsEnvInfo>
) => {
  const item = envInfo[key];
  if (!item) return null;
  const displayValue = key === 'aiApiKey' || key === 'githubToken' ? maskSecret(item.value) : item.value;
  return `${item.variable}=${displayValue}（环境变量优先）`;
};

export function SettingsDialog({ triggerClassName }: { triggerClassName?: string }) {
  const settings = useSyncExternalStore(subscribeAppSettings, getAppSettingsSnapshot, getAppSettingsSnapshot);
  const envInfo = useMemo(() => getAppSettingsEnvInfo(), []);
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<AppSettings>(settings);

  const updateField = <K extends AppSettingKey>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    updateAppSettings({
      aiBaseUrl: draft.aiBaseUrl,
      aiApiKey: draft.aiApiKey,
      aiModelName: draft.aiModelName,
      githubToken: draft.githubToken,
      gitWebBaseUrl: draft.gitWebBaseUrl,
      gitApiBaseUrl: draft.gitApiBaseUrl,
      maxRecursionDepth: parseInteger(String(draft.maxRecursionDepth), DEFAULT_APP_SETTINGS.maxRecursionDepth),
      maxSubFunctions: parseInteger(String(draft.maxSubFunctions), DEFAULT_APP_SETTINGS.maxSubFunctions),
    });
    setIsOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDraft(settings);
          setIsOpen(true);
        }}
        className={
          triggerClassName ||
          'inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors'
        }
      >
        <Settings className="w-4 h-4" />
        设置
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-sm p-4 flex items-center justify-center">
          <div className="w-full max-w-2xl bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">设置</h2>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                aria-label="关闭设置"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">AI Base URL</label>
                <input
                  type="text"
                  value={draft.aiBaseUrl}
                  onChange={(e) => updateField('aiBaseUrl', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                {buildEnvHint('aiBaseUrl', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('aiBaseUrl', envInfo)}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">AI API Key</label>
                <input
                  type="password"
                  value={draft.aiApiKey}
                  onChange={(e) => updateField('aiApiKey', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                {buildEnvHint('aiApiKey', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('aiApiKey', envInfo)}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">AI 模型名称</label>
                <input
                  type="text"
                  value={draft.aiModelName}
                  onChange={(e) => updateField('aiModelName', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                {buildEnvHint('aiModelName', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('aiModelName', envInfo)}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">GitHub Token</label>
                <input
                  type="password"
                  value={draft.githubToken}
                  onChange={(e) => updateField('githubToken', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <p className="text-xs text-slate-500">用途：调用 GitHub API（提升速率限制，并支持私有仓库访问）。</p>
                {buildEnvHint('githubToken', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('githubToken', envInfo)}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Git Web Base URL</label>
                <input
                  type="text"
                  value={draft.gitWebBaseUrl}
                  onChange={(e) => updateField('gitWebBaseUrl', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <p className="text-xs text-slate-500">示例: https://github.com 或 https://git.example.com</p>
                {buildEnvHint('gitWebBaseUrl', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('gitWebBaseUrl', envInfo)}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Git API Base URL</label>
                <input
                  type="text"
                  value={draft.gitApiBaseUrl}
                  onChange={(e) => updateField('gitApiBaseUrl', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <p className="text-xs text-slate-500">示例: https://api.github.com 或 https://git.example.com/api/v3</p>
                {buildEnvHint('gitApiBaseUrl', envInfo) && (
                  <p className="text-xs text-amber-700">{buildEnvHint('gitApiBaseUrl', envInfo)}</p>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-slate-700">最大下钻层数</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={draft.maxRecursionDepth}
                    onChange={(e) => updateField('maxRecursionDepth', parseInteger(e.target.value, 2))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                  <p className="text-xs text-slate-500">默认值：2</p>
                  {buildEnvHint('maxRecursionDepth', envInfo) && (
                    <p className="text-xs text-amber-700">{buildEnvHint('maxRecursionDepth', envInfo)}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-slate-700">关键调用子函数数量</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={draft.maxSubFunctions}
                    onChange={(e) => updateField('maxSubFunctions', parseInteger(e.target.value, 10))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                  <p className="text-xs text-slate-500">默认值：10</p>
                  {buildEnvHint('maxSubFunctions', envInfo) && (
                    <p className="text-xs text-amber-700">{buildEnvHint('maxSubFunctions', envInfo)}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="px-3 py-1.5 text-sm rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="px-3 py-1.5 text-sm rounded-md border border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
