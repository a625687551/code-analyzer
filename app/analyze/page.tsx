'use client';

import { useState, useEffect, Suspense, useRef, useMemo, useCallback, useSyncExternalStore } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Github, Search, Folder, File, ChevronRight, ChevronDown, AlertCircle, Loader2, ArrowLeft, Maximize2, X, Code2, Network } from 'lucide-react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vs } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { Panel, Group as PanelGroup, Separator as PanelResizeHandle } from 'react-resizable-panels';
import {
  ReactFlow,
  Controls,
  Background,
  useNodesState,
  useEdgesState,
  getNodesBounds,
  getViewportForBounds,
  Handle,
  Position,
  Node,
  Edge
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  buildProjectMarkdown,
  getAnalysisById,
  inferRecordSourceType,
  upsertAnalysisRecord,
  type ProjectAnalysisRecord,
} from '@/lib/analysis-history';
import {
  createGitHubDataSource,
  createLocalFileSystemDataSource,
  getLocalProjectSession,
  type DataSourceFileNode,
  type DataSourceProjectMeta,
  type DataSourceProjectRef,
} from '@/lib/code-data-source';
import { SettingsDialog } from '@/app/components/settings-dialog';
import {
  getAppSettingsSnapshot,
  subscribeAppSettings,
} from '@/lib/app-settings';
import {
  buildGitRepoWebUrl,
  getGitRepoUrlTemplate,
  parseGitOwnerRepoFromUrl,
} from '@/lib/git-hosting';

interface FunctionSummary {
  name: string;
  file: string;
  description: string;
  url?: string;
  bridgeType?: string;
}

interface FunctionAnalysisNode extends FunctionSummary {
  drillDown: number;
  children?: FunctionAnalysisNode[];
  stopReason?: string;
}

interface FunctionAnalysisResult {
  entryFunction: FunctionSummary;
  subFunctions: FunctionAnalysisNode[];
}

interface FunctionLocation {
  filePath: string;
  startLine: number;
  endLine: number;
}

interface BridgeDetectionContext {
  mainLanguage: string;
  techStack: string[];
  codeFiles: string[];
}

interface BridgeBuildContext extends BridgeDetectionContext {
  getFileContentByPath: (targetPath: string) => Promise<string | null>;
}

interface BridgeFunctionSeed extends FunctionAnalysisNode {
  location?: FunctionLocation;
}

interface BridgeBuildResult {
  seeds: BridgeFunctionSeed[];
}

interface CallChainBridgeStrategy {
  id: string;
  name: string;
  detect: (ctx: BridgeDetectionContext) => boolean;
  build: (ctx: BridgeBuildContext) => Promise<BridgeBuildResult>;
}

interface AIUsageStats {
  inputTokens: number;
  outputTokens: number;
  totalCalls: number;
}

interface ModuleItem {
  id: string;
  name: string;
  description: string;
  color: string;
  functionKeys: string[];
}

interface ModuleAnalysisResult {
  modules: ModuleItem[];
  assignments: Record<string, string>;
}

const MODULE_COLORS = [
  '#2563eb',
  '#0d9488',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#65a30d',
  '#ea580c',
  '#be185d',
  '#4f46e5',
];

const buildFunctionKey = (file: string, name: string) => `${file}::${name}`;
const ROOT_TREE_KEY = 'root';
const buildTreeNodeKey = (parentTreeKey: string, file: string, name: string, index: number) =>
  `${parentTreeKey}>${buildFunctionKey(file, name)}#${index}`;

// Define custom node types
const nodeTypes = {
  customNode: ({ data }: any) => {
    return (
      <div
        className={`bg-white border-2 border-dashed border-slate-700 rounded-xl p-3 min-w-[180px] max-w-[250px] shadow-sm font-sans relative transition-opacity ${data.isDimmed ? 'opacity-25' : 'opacity-100'}`}
      >
        {data.isRoot ? (
          <>
            <Handle type="source" position={Position.Right} className="w-0 h-0 border-0 bg-transparent opacity-0" />
          </>
        ) : (
          <>
            <Handle type="target" position={Position.Left} className="w-0 h-0 border-0 bg-transparent opacity-0" />
            <Handle type="source" position={Position.Right} className="w-0 h-0 border-0 bg-transparent opacity-0" />
          </>
        )}
        <div
          className="text-center text-sm font-medium text-white pb-2 border-b-2 border-slate-700 break-all rounded-t-md -mx-3 -mt-3 px-2 pt-2"
          style={{ backgroundColor: data.moduleColor || '#475569' }}
        >
          {data.file}
        </div>
        <div className="text-center pt-2">
          <div className="text-sm font-bold text-slate-800 break-all">{data.name}</div>
          <div className="text-xs text-slate-600 mt-1">{data.description}</div>
          {data.url && (
            <div className="text-[10px] text-cyan-700 mt-1 bg-cyan-50 px-1.5 py-0.5 rounded break-words">
              URL: {data.url}
            </div>
          )}
          {data.bridgeType && (
            <div className="text-[10px] text-violet-700 mt-1 bg-violet-50 px-1.5 py-0.5 rounded break-words">
              Bridge: {data.bridgeType}
            </div>
          )}
          {data.moduleName && (
            <div className="text-[10px] text-slate-600 mt-1">模块: {data.moduleName}</div>
          )}
          {data.stopReason && (
            <div className="text-[10px] mt-1 text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded break-words">
              {data.stopReason}
            </div>
          )}
          {data.drillDown !== undefined && (
            <div className="mt-2 text-[10px] font-medium">
              {data.drillDown === 1 ? (
                <span className="text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">需要下钻分析</span>
              ) : data.drillDown === 0 ? (
                <span className="text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">待定</span>
              ) : (
                <span className="text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">无需下钻</span>
              )}
            </div>
          )}
        </div>
        <div className="absolute left-1/2 -translate-x-1/2 -bottom-4 z-20">
          {data.hasChildren ? (
            <button
              type="button"
              className="w-8 h-8 rounded-full border border-slate-300 bg-white text-slate-700 text-sm font-bold shadow-sm hover:bg-slate-50"
              onClick={(e) => {
                e.stopPropagation();
                data.onToggleCollapse?.(data.treeKey);
              }}
              title={data.isCollapsed ? '展开子节点' : '收起子节点'}
            >
              {data.isCollapsed ? '+' : '-'}
            </button>
          ) : data.showManualDrill ? (
            <button
              type="button"
              className="px-2.5 h-8 rounded-full border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs font-medium shadow-sm hover:bg-indigo-100 disabled:opacity-60 disabled:cursor-not-allowed"
              onClick={(e) => {
                e.stopPropagation();
                data.onManualDrillDown?.({
                  nodeKey: data.treeKey,
                  file: data.file,
                  name: data.name,
                  parentFile: data.parentFile,
                  parentName: data.parentName,
                });
              }}
              disabled={!!data.isManualDrilling}
              title="仅对该节点执行一层下钻"
            >
              {data.isManualDrilling ? '下钻中...' : '继续下钻'}
            </button>
          ) : null}
        </div>
      </div>
    );
  }
};

function ResizeHandle() {
  return (
    <PanelResizeHandle className="w-1 bg-slate-200 hover:bg-indigo-400 active:bg-indigo-500 transition-colors cursor-col-resize shrink-0" />
  );
}

function FunctionPanorama({
  analysis,
  moduleAnalysis,
  selectedModuleId,
  onNodeSelect,
  onManualDrillDown,
  manualDrillingNodeKey,
}: {
  analysis: FunctionAnalysisResult | null;
  moduleAnalysis: ModuleAnalysisResult | null;
  selectedModuleId: string | null;
  onNodeSelect: (payload: { file: string; name: string }) => void;
  onManualDrillDown: (payload: {
    nodeKey: string;
    file: string;
    name: string;
    parentFile: string;
    parentName: string;
  }) => void;
  manualDrillingNodeKey: string | null;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [collapsedNodeKeys, setCollapsedNodeKeys] = useState<Set<string>>(new Set());
  const [exportingPanorama, setExportingPanorama] = useState(false);
  const reactFlowWrapperRef = useRef<HTMLDivElement | null>(null);
  const expandableNodeKeys = useMemo(() => {
    const all = new Set<string>();
    if (!analysis) return all;
    if (analysis.subFunctions.length > 0) {
      all.add(ROOT_TREE_KEY);
    }
    const visit = (children: FunctionAnalysisNode[], parentTreeKey: string) => {
      children.forEach((child, index) => {
        const treeKey = buildTreeNodeKey(parentTreeKey, child.file, child.name, index);
        if (child.children?.length) {
          all.add(treeKey);
          visit(child.children, treeKey);
        }
      });
    };
    visit(analysis.subFunctions, ROOT_TREE_KEY);
    return all;
  }, [analysis]);

  const onToggleCollapse = useCallback((nodeKey: string) => {
    setCollapsedNodeKeys((prev) => {
      const next = new Set(prev);
      if (next.has(nodeKey)) {
        next.delete(nodeKey);
      } else {
        next.add(nodeKey);
      }
      return next;
    });
  }, []);

  const onExpandAll = useCallback(() => setCollapsedNodeKeys(new Set()), []);
  const onCollapseAll = useCallback(
    () => setCollapsedNodeKeys(new Set(expandableNodeKeys)),
    [expandableNodeKeys]
  );
  const onExportPanorama = useCallback(async () => {
    if (!analysis || exportingPanorama) return;
    const wrapper = reactFlowWrapperRef.current;
    if (!wrapper) return;

    if (!nodes.length) {
      window.alert('当前没有可导出的全景图节点。');
      return;
    }

    setExportingPanorama(true);
    const viewportEl = wrapper.querySelector('.react-flow__viewport') as HTMLElement | null;
    if (!viewportEl) {
      setExportingPanorama(false);
      window.alert('未找到可导出的全景图画布。');
      return;
    }

    try {
      const { toPng } = await import('html-to-image');
      const bounds = getNodesBounds(nodes);
      const paddingPx = 120;
      const rawWidth = Math.max(1, Math.ceil(bounds.width + paddingPx * 2));
      const rawHeight = Math.max(1, Math.ceil(bounds.height + paddingPx * 2));
      const MAX_EXPORT_SIZE = 8000;
      const scale = Math.min(1, MAX_EXPORT_SIZE / rawWidth, MAX_EXPORT_SIZE / rawHeight);
      const imageWidth = Math.max(1200, Math.floor(rawWidth * scale));
      const imageHeight = Math.max(800, Math.floor(rawHeight * scale));
      const viewport = getViewportForBounds(bounds, imageWidth, imageHeight, 0.1, 2, 0.12);

      const dataUrl = await toPng(viewportEl, {
        backgroundColor: '#f8fafc',
        cacheBust: true,
        pixelRatio: Math.max(1, 2 * scale),
        width: imageWidth,
        height: imageHeight,
        style: {
          width: `${imageWidth}px`,
          height: `${imageHeight}px`,
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
        },
      });

      const prefix = analysis.entryFunction?.name || 'panorama';
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const link = document.createElement('a');
      link.download = `${prefix}-panorama-${stamp}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err: any) {
      console.error('导出全景图失败:', err);
      window.alert(`导出失败: ${err?.message || '未知错误'}`);
    } finally {
      setExportingPanorama(false);
    }
  }, [analysis, exportingPanorama, nodes]);

  useEffect(() => {
    if (!analysis) return;

    const newNodes: Node[] = [];
    const newEdges: Edge[] = [];
    let row = 0;
    const addNode = (
      func: FunctionSummary | FunctionAnalysisNode,
      treeKey: string,
      parentId: string | null,
      depth: number,
      parentFile: string,
      parentName: string,
      isRoot = false
    ) => {
      const nodeId = treeKey;
      const y = 40 + row * 170;
      row += 1;
      const children = (func as FunctionAnalysisNode).children || [];
      const hasChildren = children.length > 0;
      const isCollapsed = hasChildren && collapsedNodeKeys.has(treeKey);

      newNodes.push({
        id: nodeId,
        type: 'customNode',
        position: { x: 60 + depth * 320, y },
        data: (() => {
          const key = buildFunctionKey(func.file, func.name);
          const moduleId = moduleAnalysis?.assignments?.[key];
          const moduleItem = moduleAnalysis?.modules?.find((m) => m.id === moduleId);
          const isDimmed = !!selectedModuleId && moduleId !== selectedModuleId;
          return {
            isRoot,
            name: func.name,
            file: func.file,
            description: func.description,
            url: (func as FunctionAnalysisNode).url,
            bridgeType: (func as FunctionAnalysisNode).bridgeType,
            drillDown: (func as FunctionAnalysisNode).drillDown,
            stopReason: (func as FunctionAnalysisNode).stopReason,
            moduleName: moduleItem?.name,
            moduleColor: moduleItem?.color,
            isDimmed,
            treeKey,
            parentFile,
            parentName,
            hasChildren,
            isCollapsed,
            showManualDrill: !hasChildren && !isRoot && [0, 1].includes((func as FunctionAnalysisNode).drillDown),
            onToggleCollapse,
            onManualDrillDown,
            isManualDrilling: manualDrillingNodeKey === treeKey,
          };
        })()
      });

      if (parentId) {
        newEdges.push({
          id: `edge-${parentId}-${nodeId}`,
          source: parentId,
          target: nodeId,
          type: 'smoothstep',
          style: { stroke: '#334155', strokeWidth: 2, strokeDasharray: '5,5' },
        });
      }

      if (!isCollapsed) {
        children.forEach((child, index) =>
          addNode(
            child,
            buildTreeNodeKey(treeKey, child.file, child.name, index),
            nodeId,
            depth + 1,
            func.file,
            func.name,
            false
          )
        );
      }
    };

    const rootId = ROOT_TREE_KEY;
    const rootHasChildren = analysis.subFunctions.length > 0;
    const rootCollapsed = rootHasChildren && collapsedNodeKeys.has(ROOT_TREE_KEY);
    newNodes.push({
      id: rootId,
      type: 'customNode',
      position: { x: 50, y: 50 },
      data: (() => {
        const key = buildFunctionKey(analysis.entryFunction.file, analysis.entryFunction.name);
        const moduleId = moduleAnalysis?.assignments?.[key];
        const moduleItem = moduleAnalysis?.modules?.find((m) => m.id === moduleId);
        const isDimmed = !!selectedModuleId && moduleId !== selectedModuleId;
        return {
          isRoot: true,
          name: analysis.entryFunction.name,
          file: analysis.entryFunction.file,
          description: analysis.entryFunction.description,
          url: analysis.entryFunction.url,
          bridgeType: analysis.entryFunction.bridgeType,
          moduleName: moduleItem?.name,
          moduleColor: moduleItem?.color,
          isDimmed,
          treeKey: ROOT_TREE_KEY,
          parentFile: '',
          parentName: '',
          hasChildren: rootHasChildren,
          isCollapsed: rootCollapsed,
          showManualDrill: false,
          onToggleCollapse,
          onManualDrillDown,
          isManualDrilling: false,
        };
      })()
    });
    row = 1;
    if (!rootCollapsed) {
      analysis.subFunctions.forEach((sub, index) =>
        addNode(
          sub,
          buildTreeNodeKey(ROOT_TREE_KEY, sub.file, sub.name, index),
          rootId,
          1,
          analysis.entryFunction.file,
          analysis.entryFunction.name,
          false
        )
      );
    }

    setNodes(newNodes);
    setEdges(newEdges);
  }, [
    analysis,
    collapsedNodeKeys,
    moduleAnalysis,
    selectedModuleId,
    onManualDrillDown,
    manualDrillingNodeKey,
    onToggleCollapse,
    setNodes,
    setEdges,
  ]);

  return (
    <div className="w-full h-full bg-slate-50 relative">
      <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
          onClick={onExportPanorama}
          disabled={!analysis || exportingPanorama}
        >
          {exportingPanorama ? '导出中...' : '导出 PNG'}
        </button>
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50"
          onClick={onExpandAll}
          disabled={!analysis}
        >
          全部展开
        </button>
        <button
          type="button"
          className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50"
          onClick={onCollapseAll}
          disabled={!analysis}
        >
          全部收起
        </button>
      </div>
      <div ref={reactFlowWrapperRef} className="w-full h-full">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={(_, node) => {
            const file = String(node.data?.file || '');
            const name = String(node.data?.name || '');
            if (!file || !name) return;
            onNodeSelect({ file, name });
          }}
          nodeTypes={nodeTypes}
          fitView
          attributionPosition="bottom-right"
        >
          <Background color="#cbd5e1" gap={16} />
          <Controls />
        </ReactFlow>
      </div>
    </div>
  );
}

type GitNode = DataSourceFileNode;

const resolveChatCompletionsUrl = (aiBaseUrl: string) => {
  const defaultBase = 'https://generativelanguage.googleapis.com/v1beta/openai';
  const base = (aiBaseUrl || defaultBase).replace(/\/+$/, '');
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
};

const generateStructuredJson = async <T,>(
  prompt: string,
  schemaName: string,
  schema: Record<string, unknown>,
  settings: { aiApiKey: string; aiModelName: string; aiBaseUrl: string },
  options?: { onUsage?: (usage: any) => void }
): Promise<T> => {
  if (!settings.aiApiKey) {
    throw new Error('缺少 AI API Key，请在 .env 中配置 NEXT_PUBLIC_AI_API_KEY。');
  }

  const endpoint = resolveChatCompletionsUrl(settings.aiBaseUrl);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.aiApiKey}`,
    },
    body: JSON.stringify({
      model: settings.aiModelName,
      messages: [{ role: 'user', content: prompt }],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: schemaName,
          strict: true,
          schema,
        },
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`AI 请求失败(${response.status}): ${errorText || response.statusText}`);
  }

  const payload = await response.json();
  options?.onUsage?.(payload?.usage);
  const content = payload?.choices?.[0]?.message?.content;
  if (!content || typeof content !== 'string') {
    throw new Error('AI 响应缺少有效的 JSON 内容。');
  }
  return JSON.parse(content) as T;
};

const parseUsageTokens = (usage: any): { inputTokens: number; outputTokens: number } => {
  const inputTokens = Number(
    usage?.prompt_tokens ??
      usage?.input_tokens ??
      usage?.promptTokenCount ??
      usage?.inputTokenCount ??
      0
  );
  const outputTokens = Number(
    usage?.completion_tokens ??
      usage?.output_tokens ??
      usage?.candidatesTokenCount ??
      usage?.outputTokenCount ??
      0
  );
  return {
    inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
    outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
  };
};

interface LogEntry {
  id: string;
  timestamp: Date;
  title: string;
  message?: string;
  type: 'info' | 'success' | 'error' | 'warning';
  details?: any;
}

const escapeRegExp = (input: string) => input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const extractCoreFunctionName = (rawName: string) => {
  const trimmed = rawName.trim().replace(/\(.*/, '');
  const separatorSplit = trimmed.split(/\.|->|::/).filter(Boolean);
  const last = separatorSplit[separatorSplit.length - 1] || trimmed;
  return last.replace(/[^\w~]/g, '');
};
const getFunctionNameCandidates = (rawName: string) => {
  const cleaned = rawName.trim();
  const core = extractCoreFunctionName(cleaned);
  return Array.from(new Set([cleaned, core].filter(Boolean)));
};
const locateFunctionStartLineFromSource = (source: string, functionName: string): number | null => {
  const candidates = getFunctionNameCandidates(functionName);
  for (const candidate of candidates) {
    const escaped = escapeRegExp(candidate);
    const cStylePatterns = [
      `^\\s*(?:template\\s*<[^>]+>\\s*)?(?:inline\\s+)?(?:static\\s+)?(?:[\\w:\\<\\>~\\*&]+\\s+)+[\\w:~]+::${escaped}\\s*\\([^;{}]*\\)\\s*(?:const\\s*)?(?:noexcept\\s*)?\\{`,
      `^\\s*(?:template\\s*<[^>]+>\\s*)?(?:inline\\s+)?(?:static\\s+)?(?:[\\w:\\<\\>~\\*&]+\\s+)+${escaped}\\s*\\([^;{}]*\\)\\s*(?:const\\s*)?(?:noexcept\\s*)?\\{`,
      `^\\s*(?:[\\w:\\<\\>~\\*&]+\\s+)+\\(\\s*\\*\\s*${escaped}\\s*\\)\\s*\\([^;{}]*\\)\\s*\\{`,
    ];
    const genericPatterns = [
      `\\bfunction\\s+${escaped}\\s*\\(`,
      `\\basync\\s+function\\s+${escaped}\\s*\\(`,
      `\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>`,
      `\\b${escaped}\\s*:\\s*function\\s*\\(`,
      `\\b${escaped}\\s*:\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>`,
      `\\bdef\\s+${escaped}\\s*\\(`,
      `\\bfunc\\s+${escaped}\\s*\\(`,
      `\\b(?:public|private|protected|static|final|virtual|inline|export|async|\\s)+\\s*\\w+[\\w\\<\\>\\[\\]\\s\\*:&]*\\s+${escaped}\\s*\\(`,
      `\\b${escaped}\\s*\\([^\\)]*\\)\\s*\\{`,
    ];
    for (const pattern of [...cStylePatterns, ...genericPatterns]) {
      const regex = new RegExp(pattern, 'm');
      const match = source.match(regex);
      if (!match || match.index === undefined) continue;
      return source.slice(0, match.index).split('\n').length;
    }
  }
  return null;
};

const uniqueStrings = (values: string[]) => Array.from(new Set(values));

const looksLikeSpringBootByHints = (ctx: BridgeDetectionContext) => {
  const lang = ctx.mainLanguage.toLowerCase();
  const techHints = ctx.techStack.map((item) => item.toLowerCase()).join(' ');
  const hasJavaFiles = ctx.codeFiles.some((file) => file.toLowerCase().endsWith('.java'));
  const springByTech = /(spring|spring boot|springboot)/.test(techHints);
  const springByStructure = ctx.codeFiles.some((file) => {
    const normalized = file.toLowerCase();
    return (
      normalized.includes('/controller/') ||
      normalized.endsWith('controller.java') ||
      normalized.endsWith('application.java')
    );
  });
  return (lang.includes('java') || hasJavaFiles) && (springByTech || springByStructure);
};

const parseQuotedPathsFromAnnotationArgs = (args: string | undefined) => {
  if (!args) return [''];
  const quoted = Array.from(args.matchAll(/["']([^"']+)["']/g))
    .map((m) => (m[1] || '').trim())
    .filter(Boolean);
  return quoted.length ? uniqueStrings(quoted) : [''];
};

const normalizeUrlPath = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '/') return '/';
  const prefixed = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return prefixed.replace(/\/{2,}/g, '/');
};

const combineUrlPath = (basePath: string, subPath: string) => {
  const base = normalizeUrlPath(basePath);
  const sub = normalizeUrlPath(subPath);
  if (base === '/' && sub === '/') return '/';
  if (base === '/') return sub;
  if (sub === '/') return base;
  return normalizeUrlPath(`${base}/${sub}`);
};

const extractSpringMappingAnnotations = (annotationBlock: string) => {
  const mappingRegex =
    /@(?:[\w.]+\.)?(RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)\s*(?:\(([\s\S]*?)\))?/g;
  const result: Array<{ type: string; paths: string[] }> = [];
  let match: RegExpExecArray | null;
  while ((match = mappingRegex.exec(annotationBlock)) !== null) {
    const mappingType = match[1] || '';
    const args = match[2];
    const paths = parseQuotedPathsFromAnnotationArgs(args);
    result.push({ type: mappingType, paths });
  }
  return result;
};

const parseSpringControllerMethods = (source: string) => {
  const controllerAnnotationPattern = /@(?:[\w.]+\.)?(RestController|Controller)\b/;
  if (!controllerAnnotationPattern.test(source)) return [];

  const classMatch = source.match(/\bclass\s+([A-Za-z_]\w*)\b/);
  const className = classMatch?.[1] || 'Controller';

  const classBlockMatch = source.match(
    /((?:\s*@[\w.]+(?:\([\s\S]*?\))?\s*\n)+)\s*(?:public\s+|protected\s+|private\s+)?(?:abstract\s+|final\s+)?class\s+[A-Za-z_]\w*/m
  );
  const classAnnotationBlock = classBlockMatch?.[1] || '';
  const classMappings = extractSpringMappingAnnotations(classAnnotationBlock)
    .filter((mapping) => mapping.type === 'RequestMapping')
    .flatMap((mapping) => mapping.paths);
  const classLevelPaths = classMappings.length ? uniqueStrings(classMappings) : [''];

  const methodRegex =
    /((?:\s*@[\w.]+(?:\([\s\S]*?\))?\s*\n)+)\s*(?:public|protected|private)\s+(?:static\s+)?(?:final\s+)?[\w<>\[\],\s?.]+?\s+([A-Za-z_]\w*)\s*\([^;{]*\)\s*(?:throws[^{\n]+)?\{/g;
  const methods: Array<{ name: string; startLine: number; urls: string[] }> = [];
  let methodMatch: RegExpExecArray | null;
  while ((methodMatch = methodRegex.exec(source)) !== null) {
    const annotationBlock = methodMatch[1] || '';
    const methodName = methodMatch[2] || '';
    const mappings = extractSpringMappingAnnotations(annotationBlock);
    if (!mappings.length) continue;

    const methodLevelPaths = uniqueStrings(mappings.flatMap((mapping) => mapping.paths));
    const mergedUrls = uniqueStrings(
      classLevelPaths.flatMap((classPath) =>
        methodLevelPaths.map((methodPath) => combineUrlPath(classPath, methodPath))
      )
    );
    const signatureOffset = methodMatch.index + methodMatch[0].lastIndexOf(methodName);
    const startLine = source.slice(0, Math.max(0, signatureOffset)).split('\n').length;
    methods.push({
      name: `${className}.${methodName}`,
      startLine,
      urls: mergedUrls.length ? mergedUrls : ['/'],
    });
  }

  return methods;
};

const springBootControllerBridge: CallChainBridgeStrategy = {
  id: 'java-springboot-controller-bridge',
  name: 'Java Spring Boot Controller Bridge',
  detect: (ctx) => looksLikeSpringBootByHints(ctx),
  build: async (ctx) => {
    const controllerFiles = ctx.codeFiles.filter((file) => {
      const normalized = file.toLowerCase();
      return normalized.endsWith('.java') && (normalized.includes('/controller/') || normalized.endsWith('controller.java'));
    });

    const seeds: BridgeFunctionSeed[] = [];
    for (const filePath of controllerFiles) {
      const source = await ctx.getFileContentByPath(filePath);
      if (!source) continue;

      const methods = parseSpringControllerMethods(source);
      methods.forEach((method) => {
        seeds.push({
          name: method.name,
          file: filePath,
          description: 'Controller 接口入口',
          url: method.urls.join(' , '),
          bridgeType: 'springboot-controller',
          drillDown: 1,
          children: [],
          location: {
            filePath,
            startLine: method.startLine,
            endLine: method.startLine,
          },
        });
      });
    }

    const deduped = Array.from(
      new Map(seeds.map((seed) => [buildFunctionKey(seed.file, seed.name), seed])).values()
    );
    return { seeds: deduped };
  },
};

const looksLikePythonProject = (ctx: BridgeDetectionContext) => {
  const lang = ctx.mainLanguage.toLowerCase();
  const hasPyFiles = ctx.codeFiles.some((file) => file.toLowerCase().endsWith('.py'));
  return lang.includes('python') || hasPyFiles;
};

const looksLikeFlaskOrFastApiByHints = (ctx: BridgeDetectionContext) => {
  if (!looksLikePythonProject(ctx)) return false;
  const techHints = ctx.techStack.map((item) => item.toLowerCase()).join(' ');
  if (/(flask|fastapi)/.test(techHints)) return true;
  return ctx.codeFiles.some((file) => {
    const normalized = file.toLowerCase();
    return normalized.endsWith('app.py') || normalized.endsWith('main.py') || normalized.includes('/routes/');
  });
};

const extractNamedUrlPrefix = (args: string, key: 'prefix' | 'url_prefix') => {
  const match = args.match(new RegExp(`${key}\\s*=\\s*["']([^"']*)["']`));
  return match?.[1] || '';
};

const extractPythonRoutePathFromArgs = (args: string) => {
  const kwPath = args.match(/(?:path|rule)\s*=\s*["']([^"']*)["']/)?.[1];
  if (kwPath) return [kwPath];
  const firstQuoted = args.match(/["']([^"']+)["']/)?.[1];
  return firstQuoted ? [firstQuoted] : [''];
};

const buildPythonRouterPrefixMap = (source: string) => {
  const prefixMap: Record<string, string> = {};
  const apiRouterRegex = /([A-Za-z_]\w*)\s*=\s*APIRouter\s*\(([\s\S]*?)\)/g;
  let apiRouterMatch: RegExpExecArray | null;
  while ((apiRouterMatch = apiRouterRegex.exec(source)) !== null) {
    const name = apiRouterMatch[1];
    const args = apiRouterMatch[2] || '';
    prefixMap[name] = extractNamedUrlPrefix(args, 'prefix');
  }
  const blueprintRegex = /([A-Za-z_]\w*)\s*=\s*Blueprint\s*\(([\s\S]*?)\)/g;
  let blueprintMatch: RegExpExecArray | null;
  while ((blueprintMatch = blueprintRegex.exec(source)) !== null) {
    const name = blueprintMatch[1];
    const args = blueprintMatch[2] || '';
    prefixMap[name] = extractNamedUrlPrefix(args, 'url_prefix');
  }
  return prefixMap;
};

const parsePythonRouteHandlers = (source: string) => {
  const lines = source.split('\n');
  const prefixMap = buildPythonRouterPrefixMap(source);
  const isFastApiFile = /(?:from\s+fastapi\s+import|import\s+fastapi)/i.test(source);
  const isFlaskFile = /(?:from\s+flask\s+import|import\s+flask)/i.test(source);
  const result: Array<{ name: string; startLine: number; urls: string[]; bridgeType: string; description: string }> = [];

  let i = 0;
  while (i < lines.length) {
    const decorators: string[] = [];
    while (i < lines.length && lines[i].trim().startsWith('@')) {
      decorators.push(lines[i].trim());
      i += 1;
    }
    if (!decorators.length) {
      i += 1;
      continue;
    }

    const defMatch = lines[i]?.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    if (!defMatch) {
      i += 1;
      continue;
    }

    const functionName = defMatch[1];
    const startLine = i + 1;
    const urls: string[] = [];
    decorators.forEach((decorator) => {
      const routeMatch = decorator.match(/^@([A-Za-z_]\w*)\.route\((.*)\)\s*$/);
      if (routeMatch) {
        const routerName = routeMatch[1];
        const args = routeMatch[2] || '';
        const prefix = prefixMap[routerName] || '';
        extractPythonRoutePathFromArgs(args).forEach((path) => {
          urls.push(combineUrlPath(prefix, path));
        });
        return;
      }
      const methodMatch = decorator.match(/^@([A-Za-z_]\w*)\.(get|post|put|delete|patch|options|head)\((.*)\)\s*$/i);
      if (methodMatch) {
        const routerName = methodMatch[1];
        const args = methodMatch[3] || '';
        const prefix = prefixMap[routerName] || '';
        extractPythonRoutePathFromArgs(args).forEach((path) => {
          urls.push(combineUrlPath(prefix, path));
        });
      }
    });

    if (urls.length) {
      const inferredBridgeType = isFastApiFile
        ? 'fastapi-route'
        : isFlaskFile
          ? 'flask-route'
          : 'python-web-route';
      const description = isFastApiFile
        ? 'FastAPI 路由响应函数'
        : isFlaskFile
          ? 'Flask 路由响应函数'
          : 'Python Web 路由响应函数';
      result.push({
        name: functionName,
        startLine,
        urls: uniqueStrings(urls),
        bridgeType: inferredBridgeType,
        description,
      });
    }

    i += 1;
  }

  return result;
};

const flaskFastApiRouteBridge: CallChainBridgeStrategy = {
  id: 'python-flask-fastapi-route-bridge',
  name: 'Python Flask/FastAPI Route Bridge',
  detect: (ctx) => looksLikeFlaskOrFastApiByHints(ctx),
  build: async (ctx) => {
    const pythonFiles = ctx.codeFiles.filter((file) => file.toLowerCase().endsWith('.py')).slice(0, 300);
    const seedMap = new Map<string, BridgeFunctionSeed>();

    for (const filePath of pythonFiles) {
      const source = await ctx.getFileContentByPath(filePath);
      if (!source || !source.includes('@')) continue;

      const handlers = parsePythonRouteHandlers(source);
      handlers.forEach((handler) => {
        const key = buildFunctionKey(filePath, handler.name);
        const current = seedMap.get(key);
        const mergedUrlList = uniqueStrings(
          [current?.url, ...handler.urls]
            .filter(Boolean)
            .flatMap((url) => String(url).split(',').map((item) => item.trim()).filter(Boolean))
        );
        seedMap.set(key, {
          name: handler.name,
          file: filePath,
          description: handler.description,
          url: mergedUrlList.join(', '),
          bridgeType: handler.bridgeType,
          drillDown: 1,
          children: [],
          location: {
            filePath,
            startLine: handler.startLine,
            endLine: handler.startLine,
          },
        });
      });
    }

    return { seeds: Array.from(seedMap.values()) };
  },
};

const looksLikeDjangoByHints = (ctx: BridgeDetectionContext) => {
  if (!looksLikePythonProject(ctx)) return false;
  const techHints = ctx.techStack.map((item) => item.toLowerCase()).join(' ');
  if (/(django)/.test(techHints)) return true;
  const lowerFiles = ctx.codeFiles.map((file) => file.toLowerCase());
  const hasManagePy = lowerFiles.some((file) => file.endsWith('manage.py'));
  const hasUrlsPy = lowerFiles.some((file) => file.endsWith('urls.py'));
  return hasManagePy && hasUrlsPy;
};

const resolveDjangoViewPath = (viewExpr: string, urlsFilePath: string, codeFiles: string[]) => {
  const cleanExpr = viewExpr.trim().replace(/\.as_view\s*\(\s*\)\s*$/, '');
  const baseDir = urlsFilePath.includes('/') ? urlsFilePath.slice(0, urlsFilePath.lastIndexOf('/')) : '';
  const defaultViewsFile = baseDir ? `${baseDir}/views.py` : 'views.py';

  if (/^views\.[A-Za-z_]\w*$/.test(cleanExpr)) {
    const fnName = cleanExpr.split('.')[1];
    return { name: fnName, file: defaultViewsFile };
  }
  if (/^[A-Za-z_]\w*$/.test(cleanExpr)) {
    return { name: cleanExpr, file: defaultViewsFile };
  }
  if (/^[A-Za-z_][\w.]*\.[A-Za-z_]\w*$/.test(cleanExpr)) {
    const parts = cleanExpr.split('.');
    const name = parts.pop() || cleanExpr;
    const modulePath = parts.join('/');
    const fileCandidate = `${modulePath}.py`;
    const initCandidate = `${modulePath}/__init__.py`;
    const file = codeFiles.includes(fileCandidate)
      ? fileCandidate
      : codeFiles.includes(initCandidate)
        ? initCandidate
        : defaultViewsFile;
    return { name, file };
  }
  return null;
};

const parseDjangoUrlsFile = (source: string) => {
  const routeRegex = /(?:path|re_path)\s*\(\s*["']([^"']*)["']\s*,\s*([^,\n\)]+)\s*[,)]/g;
  const entries: Array<{ route: string; viewExpr: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = routeRegex.exec(source)) !== null) {
    const route = match[1] || '';
    const viewExpr = (match[2] || '').trim();
    if (!viewExpr || /include\s*\(/.test(viewExpr) || /admin\.site\.urls/.test(viewExpr)) continue;
    entries.push({ route, viewExpr });
  }
  return entries;
};

const djangoRouteBridge: CallChainBridgeStrategy = {
  id: 'python-django-route-bridge',
  name: 'Python Django Route Bridge',
  detect: (ctx) => looksLikeDjangoByHints(ctx),
  build: async (ctx) => {
    const urlsFiles = ctx.codeFiles.filter((file) => file.toLowerCase().endsWith('urls.py'));
    const seedMap = new Map<string, BridgeFunctionSeed>();

    for (const urlsFile of urlsFiles) {
      const source = await ctx.getFileContentByPath(urlsFile);
      if (!source) continue;
      const routes = parseDjangoUrlsFile(source);
      for (const route of routes) {
        const viewRef = resolveDjangoViewPath(route.viewExpr, urlsFile, ctx.codeFiles);
        if (!viewRef) continue;
        const viewSource = await ctx.getFileContentByPath(viewRef.file);
        const startLine = viewSource ? locateFunctionStartLineFromSource(viewSource, viewRef.name) || 1 : 1;
        const key = buildFunctionKey(viewRef.file, viewRef.name);
        const current = seedMap.get(key);
        const mergedUrls = uniqueStrings(
          [current?.url, normalizeUrlPath(route.route)]
            .filter(Boolean)
            .flatMap((url) => String(url).split(',').map((item) => item.trim()).filter(Boolean))
        );
        seedMap.set(key, {
          name: viewRef.name,
          file: viewRef.file,
          description: 'Django 路由响应函数',
          url: mergedUrls.join(', '),
          bridgeType: 'django-route',
          drillDown: 1,
          children: [],
          location: {
            filePath: viewRef.file,
            startLine,
            endLine: startLine,
          },
        });
      }
    }

    return { seeds: Array.from(seedMap.values()) };
  },
};

const callChainBridgeStrategies: CallChainBridgeStrategy[] = [
  springBootControllerBridge,
  flaskFastApiRouteBridge,
  djangoRouteBridge,
];

function formatJsonWithTruncation(obj: any): any {
  if (typeof obj === 'string') {
    if (obj.length > 500) {
      const encoder = new TextEncoder();
      const remainingBytes = encoder.encode(obj.slice(500)).length;
      return obj.slice(0, 500) + `... (鍓╀綑 ${remainingBytes} 瀛楄妭)`;
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(formatJsonWithTruncation);
  }
  if (obj !== null && typeof obj === 'object') {
    const newObj: any = {};
    for (const key in obj) {
      newObj[key] = formatJsonWithTruncation(obj[key]);
    }
    return newObj;
  }
  return obj;
}

function CollapsibleSection({ title, children }: { title: string, children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="border border-slate-200 rounded-md overflow-hidden mt-4">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-2.5 bg-slate-50 hover:bg-slate-100 transition-colors text-sm font-medium text-slate-700"
      >
        {title}
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="p-2.5 border-t border-slate-200 bg-white overflow-x-auto">
          {children}
        </div>
      )}
    </div>
  );
}

function LogItem({ log, compact = false }: { log: LogEntry, compact?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  
  const typeColors = {
    info: 'text-blue-500',
    success: 'text-emerald-500',
    error: 'text-red-500',
    warning: 'text-amber-500'
  };

  return (
    <div className="mb-2 text-sm border border-slate-200 rounded-md bg-white shadow-sm overflow-hidden">
      <div 
        className="flex items-center justify-between p-2.5 cursor-pointer hover:bg-slate-50 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2 overflow-hidden">
          <div className={`w-2 h-2 rounded-full shrink-0 bg-current ${typeColors[log.type]}`} />
          <span className="font-medium text-slate-700 truncate">{log.title}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[10px] text-slate-400 font-mono">{log.timestamp.toLocaleTimeString()}</span>
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </div>
      </div>
      {expanded && (
        <div className="p-2.5 border-t border-slate-100 bg-slate-50/50">
          {log.message && <div className="mb-2 text-slate-600 text-xs">{log.message}</div>}
          {log.details && !compact && (
            <pre className="text-[10px] bg-slate-800 text-slate-200 p-2.5 rounded-md overflow-x-auto font-mono">
              {JSON.stringify(formatJsonWithTruncation(log.details), null, 2)}
            </pre>
          )}
          {log.details && compact && (
            <div className="text-xs text-indigo-500 italic mt-1">请在全屏详细日志中查看具体请求内容</div>
          )}
        </div>
      )}
    </div>
  );
}

interface TreeNode {
  name: string;
  path: string;
  type: 'blob' | 'tree';
  children?: TreeNode[];
  sha: string;
}

function buildTree(nodes: GitNode[]): TreeNode[] {
  const root: TreeNode[] = [];
  const map: { [key: string]: TreeNode } = {};

  nodes.forEach(node => {
    const parts = node.path.split('/');
    const name = parts[parts.length - 1];
    const treeNode: TreeNode = {
      name,
      path: node.path,
      type: node.type,
      sha: node.sha,
      children: node.type === 'tree' ? [] : undefined
    };
    map[node.path] = treeNode;

    if (parts.length === 1) {
      root.push(treeNode);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      if (map[parentPath] && map[parentPath].children) {
        map[parentPath].children!.push(treeNode);
      }
    }
  });

  // Sort: folders first, then files, alphabetically
  const sortTree = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'tree' ? -1 : 1;
    });
    nodes.forEach(node => {
      if (node.children) sortTree(node.children);
    });
  };
  
  sortTree(root);
  return root;
}

function FileTreeNode({ 
  node, 
  level = 0, 
  onSelect, 
  selectedPath 
}: { 
  node: TreeNode; 
  level?: number; 
  onSelect: (node: TreeNode) => void;
  selectedPath: string | null;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const isSelected = selectedPath === node.path;

  const handleClick = () => {
    if (node.type === 'tree') {
      setIsOpen(!isOpen);
    } else {
      onSelect(node);
    }
  };

  return (
    <div>
      <div 
        className={`flex items-center py-1 px-2 cursor-pointer hover:bg-slate-200/50 rounded-md transition-colors ${isSelected ? 'bg-indigo-100 text-indigo-700' : 'text-slate-700'}`}
        style={{ paddingLeft: `${level * 16 + 8}px` }}
        onClick={handleClick}
      >
        {node.type === 'tree' ? (
          <span className="mr-1 text-slate-500">
            {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </span>
        ) : (
          <span className="mr-1 w-4 h-4 inline-block"></span>
        )}
        
        {node.type === 'tree' ? (
          <Folder className="w-4 h-4 mr-2 text-blue-500" />
        ) : (
          <File className="w-4 h-4 mr-2 text-slate-400" />
        )}
        <span className="text-sm truncate select-none">{node.name}</span>
      </div>
      
      {node.type === 'tree' && isOpen && node.children && (
        <div>
          {node.children.map(child => (
            <FileTreeNode 
              key={child.path} 
              node={child} 
              level={level + 1} 
              onSelect={onSelect}
              selectedPath={selectedPath}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AnalyzeContent() {
  const appSettings = useSyncExternalStore(
    subscribeAppSettings,
    getAppSettingsSnapshot,
    getAppSettingsSnapshot
  );
  const searchParams = useSearchParams();
  const router = useRouter();
  const source = searchParams?.get('source') === 'local' ? 'local' : 'github';
  const localSessionId = searchParams?.get('session') || '';
  const initialOwner = source === 'github' ? searchParams?.get('owner') || '' : '';
  const initialRepo = source === 'github' ? searchParams?.get('repo') || '' : '';
  const historyId = searchParams?.get('history') || '';

  const [urlInput, setUrlInput] = useState(
    source === 'github' && initialOwner && initialRepo
      ? buildGitRepoWebUrl(initialOwner, initialRepo, appSettings.gitWebBaseUrl)
      : ''
  );
  const [owner, setOwner] = useState(initialOwner);
  const [repo, setRepo] = useState(initialRepo);
  
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  
  const [selectedFile, setSelectedFile] = useState<TreeNode | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState('');

  const [aiAnalysis, setAiAnalysis] = useState<{
    mainLanguage: string;
    techStack: string[];
    entryFiles: string[];
  } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [aiRequestPayload, setAiRequestPayload] = useState<any>(null);
  const [aiResponsePayload, setAiResponsePayload] = useState<any>(null);
  const [filteredFiles, setFilteredFiles] = useState<string[]>([]);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const fetchedProjectRef = useRef<string>('');
  const [fileTreeRaw, setFileTreeRaw] = useState<GitNode[]>([]);
  const [historyHydrated, setHistoryHydrated] = useState(false);
  
  const [repoDescription, setRepoDescription] = useState('');
  const [analyzingEntry, setAnalyzingEntry] = useState(false);
  const [confirmedEntryFile, setConfirmedEntryFile] = useState<{path: string, reason: string} | null>(null);

  const [functionAnalysis, setFunctionAnalysis] = useState<FunctionAnalysisResult | null>(null);
  const [analyzingFunctions, setAnalyzingFunctions] = useState(false);
  const [analyzingModules, setAnalyzingModules] = useState(false);
  const [moduleAnalysis, setModuleAnalysis] = useState<ModuleAnalysisResult | null>(null);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [aiUsageStats, setAiUsageStats] = useState<AIUsageStats>({
    inputTokens: 0,
    outputTokens: 0,
    totalCalls: 0,
  });
  const [functionLocationMap, setFunctionLocationMap] = useState<Record<string, FunctionLocation>>({});
  const [selectedCodeLine, setSelectedCodeLine] = useState<number | null>(null);
  const [manualDrillingNodeKey, setManualDrillingNodeKey] = useState<string | null>(null);
  const [workflowStatus, setWorkflowStatus] = useState<{
    state: 'idle' | 'running' | 'completed' | 'failed';
    stage: string;
  }>({ state: 'idle', stage: '等待开始' });

  const [showFileList, setShowFileList] = useState(true);
  const [showCodeViewer, setShowCodeViewer] = useState(true);
  const [showPanorama, setShowPanorama] = useState(true);
  const codeViewerRef = useRef<HTMLDivElement | null>(null);
  const dataSource = useMemo(
    () => (source === 'github' ? createGitHubDataSource() : createLocalFileSystemDataSource()),
    [source]
  );
  const projectRef = useMemo<DataSourceProjectRef>(
    () =>
      source === 'github'
        ? { source: 'github', owner, repo }
        : { source: 'local', sessionId: localSessionId },
    [source, owner, repo, localSessionId]
  );
  const localSession = useMemo(
    () => (source === 'local' ? getLocalProjectSession(localSessionId) : null),
    [source, localSessionId]
  );

  const updateWorkflow = (
    stage: string,
    state: 'idle' | 'running' | 'completed' | 'failed' = 'running'
  ) => {
    setWorkflowStatus({ stage, state });
  };

  const addLog = (title: string, type: 'info' | 'success' | 'error' | 'warning', message?: string, details?: any) => {
    setLogs(prev => [{
      id: Math.random().toString(36).substring(7),
      timestamp: new Date(),
      title,
      type,
      message,
      details
    }, ...prev]);
  };

  useEffect(() => {
    if (!selectedCodeLine || !codeViewerRef.current || loadingFile) return;
    const el = codeViewerRef.current.querySelector(`[data-line-number="${selectedCodeLine}"]`);
    if (el && 'scrollIntoView' in el) {
      (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [selectedCodeLine, loadingFile, fileContent]);

  const generateStructuredJsonWithTracking = async <T,>(
    prompt: string,
    schemaName: string,
    schema: Record<string, unknown>,
    opts?: { logTitle?: string; requestMessage?: string; responseMessage?: string; logRequest?: boolean }
  ): Promise<T> => {
    const requestTitle = opts?.logTitle || 'AI 请求';
    const requestDetails = {
      schemaName,
      model: appSettings.aiModelName,
      endpoint: resolveChatCompletionsUrl(appSettings.aiBaseUrl),
      prompt,
      schema,
    };
    setAiUsageStats((prev) => ({ ...prev, totalCalls: prev.totalCalls + 1 }));
    if (opts?.logRequest !== false) {
      addLog(requestTitle, 'info', opts?.requestMessage || `开始调用 ${schemaName}`, requestDetails);
    }
    try {
      const result = await generateStructuredJson<T>(
        prompt,
        schemaName,
        schema,
        {
          aiApiKey: appSettings.aiApiKey,
          aiModelName: appSettings.aiModelName,
          aiBaseUrl: appSettings.aiBaseUrl,
        },
        {
          onUsage: (usage) => {
            const tokens = parseUsageTokens(usage);
            setAiUsageStats((prev) => ({
              inputTokens: prev.inputTokens + tokens.inputTokens,
              outputTokens: prev.outputTokens + tokens.outputTokens,
              totalCalls: prev.totalCalls,
            }));
            addLog(
              'AI Token 统计',
              'info',
              `${schemaName}: input=${tokens.inputTokens}, output=${tokens.outputTokens}`,
              usage
            );
          },
        }
      );
      addLog(
        `${requestTitle} 响应`,
        'success',
        opts?.responseMessage || `${schemaName} 调用完成`,
        result
      );
      return result;
    } catch (err: any) {
      addLog(requestTitle, 'error', `调用失败(${schemaName}): ${err.message || '未知错误'}`);
      throw err;
    }
  };

  const flattenFunctionNodes = (analysis: FunctionAnalysisResult): FunctionSummary[] => {
    const all: FunctionSummary[] = [analysis.entryFunction];
    const visit = (nodes: FunctionAnalysisNode[]) => {
      nodes.forEach((node) => {
        all.push({ name: node.name, file: node.file, description: node.description });
        if (node.children?.length) visit(node.children);
      });
    };
    visit(analysis.subFunctions);
    return all;
  };

  const analyzeFunctionModules = async (
    analysis: FunctionAnalysisResult,
    description: string,
    mainLanguage: string,
    techStack: string[]
  ): Promise<ModuleAnalysisResult | null> => {
    const functionNodes = flattenFunctionNodes(analysis);
    const normalizedFunctions = functionNodes.map((fn) => ({
      key: buildFunctionKey(fn.file, fn.name),
      name: fn.name,
      file: fn.file,
      description: fn.description,
    }));
    if (!normalizedFunctions.length) return null;

    const prompt = `你是代码架构分析助手。请根据以下项目信息和函数节点，将函数划分为不超过10个功能模块。
要求：
1) 返回 JSON，字段必须包含 modules 和 assignments。
2) modules: [{id, name, description, functionKeys}]，functionKeys 为函数 key 数组。
3) assignments: {"file::name":"module_id"}，每个函数都要分配模块。
4) 模块数量 <= 10，模块名称避免重复，覆盖所有函数。

项目信息:
- 描述: ${description || '无'}
- 编程语言: ${mainLanguage || '未知'}
- 技术栈: ${(techStack || []).join(', ') || '无'}

函数节点:
${JSON.stringify(normalizedFunctions, null, 2)}
`;

    const result = await generateStructuredJsonWithTracking<{
      modules: Array<{ id: string; name: string; description: string; functionKeys: string[] }>;
      assignments: Record<string, string>;
    }>(prompt, 'function_module_partition', {
      type: 'object',
      properties: {
        modules: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              description: { type: 'string' },
              functionKeys: { type: 'array', items: { type: 'string' } },
            },
            required: ['id', 'name', 'description', 'functionKeys'],
            additionalProperties: false,
          },
          maxItems: 10,
        },
        assignments: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
      },
      required: ['modules', 'assignments'],
      additionalProperties: false,
    });

    const normalizedModules: ModuleItem[] = result.modules.slice(0, 10).map((mod, idx) => ({
      id: mod.id || `module_${idx + 1}`,
      name: mod.name || `模块${idx + 1}`,
      description: mod.description || '无描述',
      functionKeys: Array.isArray(mod.functionKeys) ? mod.functionKeys : [],
      color: MODULE_COLORS[idx % MODULE_COLORS.length],
    }));

    const moduleIdSet = new Set(normalizedModules.map((mod) => mod.id));
    const assignments: Record<string, string> = {};

    normalizedFunctions.forEach((fn, idx) => {
      const mapped = result.assignments?.[fn.key];
      if (mapped && moduleIdSet.has(mapped)) {
        assignments[fn.key] = mapped;
        return;
      }
      const fallback = normalizedModules[idx % Math.max(normalizedModules.length, 1)];
      if (fallback) assignments[fn.key] = fallback.id;
    });

    return {
      modules: normalizedModules,
      assignments,
    };
  };

  const handleReanalyzeModules = async () => {
    if (!functionAnalysis) {
      addLog('模块划分', 'warning', '暂无函数调用链，无法重新分析模块');
      return;
    }
    setAnalyzingModules(true);
    updateWorkflow('手动重新分析模块', 'running');
    addLog('模块划分', 'info', '手动触发模块划分...');
    try {
      const result = await analyzeFunctionModules(
        functionAnalysis,
        repoDescription,
        aiAnalysis?.mainLanguage || '',
        aiAnalysis?.techStack || []
      );
      if (result) {
        setModuleAnalysis(result);
        addLog('模块划分', 'success', `模块划分完成，共 ${result.modules.length} 个模块`, result);
        updateWorkflow('工作流已结束', 'completed');
      } else {
        addLog('模块划分', 'warning', '模块划分未返回有效结果');
        updateWorkflow('工作流已结束：模块划分无结果', 'completed');
      }
    } catch (err: any) {
      addLog('模块划分', 'error', `模块划分失败: ${err.message || '未知错误'}`);
      updateWorkflow(`工作流失败: ${err.message || '模块划分失败'}`, 'failed');
    } finally {
      setAnalyzingModules(false);
    }
  };

  const analyzeWithAI = async (nodes: GitNode[], meta: DataSourceProjectMeta) => {
    setAnalyzing(true);
    setAiAnalysis(null);
    setModuleAnalysis(null);
    setSelectedModuleId(null);
    updateWorkflow('AI分析项目结构', 'running');
    addLog('AI 分析', 'info', '开始 AI 分析...');
    try {
      const codeExtensions = ['js', 'jsx', 'ts', 'tsx', 'py', 'java', 'go', 'rs', 'c', 'cpp', 'cs', 'php', 'rb', 'swift', 'kt', 'html', 'css', 'scss', 'less', 'vue', 'svelte', 'json', 'yml', 'yaml', 'xml', 'sql', 'sh', 'bat', 'ps1', 'md'];
      const codeFiles = nodes.filter(node => {
        if (node.type !== 'blob') return false;
        const ext = node.path.split('.').pop()?.toLowerCase();
        return ext && codeExtensions.includes(ext);
      }).map(node => node.path);

      setFilteredFiles(codeFiles);
      addLog('过滤结果', 'info', `从 ${nodes.length} 个节点中过滤出 ${codeFiles.length} 个代码文件`);

      if (codeFiles.length === 0) {
        updateWorkflow('工作流结束：未找到可分析代码文件', 'completed');
        addLog('AI 分析', 'warning', '未找到可分析的代码文件');
        setAnalyzing(false);
        return;
      }

      const prompt = `Analyze the following list of file paths from a code project and provide:
1. The main programming language used.
2. A list of technology stack tags (e.g., React, Node.js, Express, MongoDB, Tailwind CSS, etc.).
3. A list of possible main entry files (e.g., index.js, main.py, App.tsx, etc.).

File list:
${codeFiles.join('\n')}
`;

      const result = await generateStructuredJsonWithTracking<{
        mainLanguage: string;
        techStack: string[];
        entryFiles: string[];
      }>(prompt, 'repo_overview', {
        type: 'object',
        properties: {
          mainLanguage: { type: 'string' },
          techStack: { type: 'array', items: { type: 'string' } },
          entryFiles: { type: 'array', items: { type: 'string' } },
        },
        required: ['mainLanguage', 'techStack', 'entryFiles'],
        additionalProperties: false,
      }, {
        logTitle: 'AI 请求',
        requestMessage: '正在向 AI API 发送项目结构分析请求',
        responseMessage: '已接收 AI 项目结构分析结果',
      });

      setAiAnalysis(result);
      setAiRequestPayload({
        schemaName: 'repo_overview',
        model: appSettings.aiModelName,
        endpoint: resolveChatCompletionsUrl(appSettings.aiBaseUrl),
        prompt,
      });
      setAiResponsePayload(result);
      addLog('AI 响应', 'success', '已接收 AI 分析结果', result);

      // Start entry file verification
      updateWorkflow('验证入口文件', 'running');
      verifyEntryFiles(
        result.entryFiles,
        result.mainLanguage,
        result.techStack,
        nodes,
        meta,
        codeFiles
      );

    } catch (err: any) {
      console.error('AI 分析失败:', err);
      addLog('AI 分析', 'error', `AI 分析失败: ${err.message || '未知错误'}`);
      updateWorkflow(`工作流失败: ${err.message || 'AI分析失败'}`, 'failed');
      setAnalyzing(false);
    }
  };

  const verifyEntryFiles = async (
    entryFiles: string[],
    mainLanguage: string,
    techStack: string[],
    nodes: GitNode[],
    meta: DataSourceProjectMeta,
    codeFiles: string[]
  ) => {
    setAnalyzingEntry(true);
    setConfirmedEntryFile(null);
    let foundEntryFile = false;
    for (const filePath of entryFiles) {
      addLog('入口研判', 'info', `开始研判文件 ${filePath}`);
      
      const node = nodes.find(n => n.path === filePath);
      if (!node || node.type !== 'blob') {
        addLog('入口研判', 'warning', `未找到文件或不是文件类型: ${filePath}`);
        continue;
      }
      
      try {
        let content = await dataSource.readFile(projectRef, { path: filePath, sha: node.sha });
        const lines = content.split('\n');
        if (lines.length > 4000) {
          content = lines.slice(0, 2000).join('\n') + '\n\n... [CONTENT TRUNCATED] ...\n\n' + lines.slice(-2000).join('\n');
        }
        
        const prompt = `请研判以下文件是否是该项目的真实入口文件。
项目链接: ${meta.projectUrl}
项目简介: ${meta.description || '无'}
主要编程语言: ${mainLanguage}
当前研判文件路径: ${filePath}

文件内容:
${content}`;

        const result = await generateStructuredJsonWithTracking<{
          isEntryFile: boolean;
          reason: string;
        }>(prompt, 'entry_file_check', {
          type: 'object',
          properties: {
            isEntryFile: { type: 'boolean' },
            reason: { type: 'string' },
          },
          required: ['isEntryFile', 'reason'],
          additionalProperties: false,
        }, {
          logTitle: '入口研判请求',
          requestMessage: `正在发送入口研判请求: ${filePath}`,
        });

        addLog('入口研判结果', result.isEntryFile ? 'success' : 'info', `文件 ${filePath} 研判完成: ${result.isEntryFile ? '是入口' : '不是入口'}`, result);

        if (result.isEntryFile) {
          foundEntryFile = true;
          setConfirmedEntryFile({ path: filePath, reason: result.reason });
          updateWorkflow('分析函数调用链', 'running');
          await analyzeFunctions(
            filePath,
            content,
            meta.description,
            codeFiles,
            nodes,
            mainLanguage,
            techStack
          );
          break;
        }

      } catch (err: any) {
        addLog('入口研判', 'error', `研判文件 ${filePath} 时出错: ${err.message}`);
      }
    }
    
    setAnalyzingEntry(false);
    setAnalyzing(false);
    if (!foundEntryFile) {
      updateWorkflow('工作流已结束：未确认入口文件', 'completed');
    }
  };

  const analyzeFunctions = async (
    filePath: string,
    content: string,
    description: string,
    codeFiles: string[],
    nodes: GitNode[],
    mainLanguage: string,
    techStack: string[]
  ) => {
    setAnalyzingFunctions(true);
    setFunctionAnalysis(null);
    setModuleAnalysis(null);
    setFunctionLocationMap({});
    addLog('函数调用分析', 'info', `开始分析入口文件 ${filePath} 的关键调用链`);

    const fileContentCache = new Map<string, string>();
    fileContentCache.set(filePath, content);
    let liveAnalysis: FunctionAnalysisResult | null = null;
    const emitFunctionGraphUpdate = () => {
      if (!liveAnalysis) return;
      setFunctionAnalysis(JSON.parse(JSON.stringify(liveAnalysis)));
    };
    const drillDownCache = new Map<string, FunctionAnalysisResult>();
    const localLocationMap: Record<string, FunctionLocation> = {};

    const getFileContentByPath = async (targetPath: string): Promise<string | null> => {
      if (fileContentCache.has(targetPath)) return fileContentCache.get(targetPath)!;
      const node = nodes.find((n) => n.path === targetPath && n.type === 'blob');
      if (!node) return null;
      try {
        const decoded = await dataSource.readFile(projectRef, { path: targetPath, sha: node.sha });
        fileContentCache.set(targetPath, decoded);
        return decoded;
      } catch {
        return null;
      }
    };

    const applyFrameworkBridge = async (): Promise<BridgeBuildResult | null> => {
      const detectCtx: BridgeDetectionContext = { mainLanguage, techStack, codeFiles };
      const bridges = callChainBridgeStrategies.filter((candidate) => candidate.detect(detectCtx));
      if (!bridges.length) return null;
      const buildCtx: BridgeBuildContext = {
        ...detectCtx,
        getFileContentByPath,
      };
      const mergedSeeds: BridgeFunctionSeed[] = [];
      for (const bridge of bridges) {
        addLog('桥接分析', 'info', `检测到可用桥接策略: ${bridge.name}`);
        const bridgeResult = await bridge.build(buildCtx);
        if (!bridgeResult.seeds.length) {
          addLog('桥接分析', 'warning', `${bridge.name} 未生成有效路由/控制器节点`);
          continue;
        }
        addLog('桥接分析', 'success', `${bridge.name} 生成 ${bridgeResult.seeds.length} 个桥接节点`);
        mergedSeeds.push(...bridgeResult.seeds);
      }
      if (!mergedSeeds.length) {
        return null;
      }
      const deduped = Array.from(
        new Map(mergedSeeds.map((seed) => [buildFunctionKey(seed.file, seed.name), seed])).values()
      );
      return { seeds: deduped };
    };

    const buildSnippet = (source: string, startLine: number): { snippet: string; startLine: number; endLine: number } => {
      const lines = source.split('\n');
      const startIdx = Math.max(0, startLine - 1);
      let endIdx = Math.min(lines.length - 1, startIdx + 120);

      let braceBalance = 0;
      let startedBlock = false;
      for (let i = startIdx; i < Math.min(lines.length, startIdx + 220); i += 1) {
        const line = lines[i];
        for (const ch of line) {
          if (ch === '{') {
            braceBalance += 1;
            startedBlock = true;
          } else if (ch === '}') {
            braceBalance -= 1;
          }
        }
        if (startedBlock && braceBalance <= 0 && i > startIdx) {
          endIdx = i;
          break;
        }
      }

      if (!startedBlock && /^\s*def\s+/.test(lines[startIdx] || '')) {
        const baseIndent = (lines[startIdx].match(/^\s*/) || [''])[0].length;
        for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 220); i += 1) {
          const line = lines[i];
          if (!line.trim()) continue;
          const indent = (line.match(/^\s*/) || [''])[0].length;
          if (indent <= baseIndent) {
            endIdx = i - 1;
            break;
          }
        }
      }

      const clipStart = Math.max(0, startIdx - 3);
      const clipEnd = Math.min(lines.length - 1, endIdx + 2);
      return {
        snippet: lines.slice(clipStart, clipEnd + 1).join('\n'),
        startLine: clipStart + 1,
        endLine: clipEnd + 1,
      };
    };

    const findFunctionInContent = (source: string, functionName: string) => {
      const startLine = locateFunctionStartLineFromSource(source, functionName);
      if (!startLine) {
        return null;
      }
      return buildSnippet(source, startLine);
    };

    const askLikelyFilesFromAI = async (functionName: string, parentName: string, parentFile: string) => {
      const limitedFileList = codeFiles.slice(0, 600).join('\n');
      const prompt = `Given a project file list, return up to 8 most likely files that define function "${functionName}".
Parent function: ${parentName}
Parent file: ${parentFile}

File list:
${limitedFileList}`;
      try {
        const result = await generateStructuredJsonWithTracking<{ candidateFiles: string[] }>(prompt, 'function_file_candidates', {
          type: 'object',
          properties: {
            candidateFiles: { type: 'array', items: { type: 'string' } },
          },
          required: ['candidateFiles'],
          additionalProperties: false,
        }, {
          logTitle: '函数定位候选文件',
          requestMessage: `让 AI 预测函数 ${functionName} 的候选文件`,
        });
        return result.candidateFiles.filter((f) => codeFiles.includes(f)).slice(0, 8);
      } catch {
        return [];
      }
    };

    const findFunctionDefinition = async (
      functionName: string,
      parentFile: string,
      hintedFile: string | undefined,
      parentName: string
    ) => {
      const tried = new Set<string>();
      const tryInFile = async (targetFile: string, stage: string) => {
        if (!targetFile || tried.has(targetFile)) return null;
        tried.add(targetFile);
        const fileText = await getFileContentByPath(targetFile);
        if (!fileText) return null;
        const located = findFunctionInContent(fileText, functionName);
        if (!located) return null;
        return {
          ...located,
          filePath: targetFile,
          stage,
        };
      };

      const stage1Candidates = [hintedFile, parentFile].filter(Boolean) as string[];
      for (const candidate of stage1Candidates) {
        const found = await tryInFile(candidate, 'same_file');
        if (found) return found;
      }

      const aiCandidates = await askLikelyFilesFromAI(functionName, parentName, parentFile);
      for (const candidate of aiCandidates) {
        const found = await tryInFile(candidate, 'ai_guess_file');
        if (found) return found;
      }

      const nameToken = extractCoreFunctionName(functionName).toLowerCase();
      const contentMatches = await dataSource.searchFileContent(projectRef, {
        query: nameToken,
        paths: codeFiles.filter((f) => !tried.has(f)),
        limit: 120,
      });
      const prioritizedByPath = codeFiles
        .filter((f) => !tried.has(f))
        .sort((a, b) => {
          const scoreA = a.toLowerCase().includes(nameToken) ? 1 : 0;
          const scoreB = b.toLowerCase().includes(nameToken) ? 1 : 0;
          return scoreB - scoreA;
        })
        .slice(0, 160);
      const prioritized = Array.from(new Set([...contentMatches, ...prioritizedByPath]));

      for (const candidate of prioritized) {
        const found = await tryInFile(candidate, 'global_regex_search');
        if (found) return found;
      }

      return null;
    };

    const isSystemOrLibraryFunction = (name: string) => {
      const normalized = name.trim();
      const builtinSet = new Set([
        'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
        'fetch', 'map', 'filter', 'reduce', 'forEach', 'find', 'some', 'every',
        'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef',
        'JSON.parse', 'JSON.stringify', 'Promise', 'Math', 'Date', 'console.log',
      ]);
      if (builtinSet.has(normalized)) return true;
      if (/^(java|javax|kotlin|org\.springframework|org\.apache|com\.fasterxml)\./.test(normalized)) return true;
      return false;
    };

    const analyzeFunctionSnippet = async (
      targetName: string,
      targetFile: string,
      snippet: string
    ) => {
      const prompt = `Analyze function call chain for function "${targetName}" in file "${targetFile}".
Project description: ${description || 'N/A'}
Main language: ${mainLanguage || 'Unknown'}
Project files:
${codeFiles.slice(0, 800).join('\n')}

Function code snippet:
${snippet}

Return JSON:
- entryFunction: {name, file, description}
- subFunctions: [{name, file, description, drillDown}]

Rules:
- All "description" fields must be written in Simplified Chinese.
- Keep each description concise (around 10-30 Chinese characters) and business-oriented.
- Only include direct sub-function calls that are essential to the core business flow.
- Exclude routine data structure operations (array/list/map/set iteration, push/pop/get/set, sort, etc.).
- Exclude routine string/text operations (split/trim/replace/format/concat, etc.).
- Exclude trivial wrappers/getters/setters and low-level utility helpers unless they are business-critical.
- Mark drillDown as:
  1 = worth deeper analysis
  0 = uncertain
 -1 = no need (library/system/non-core utility)
- For object-oriented languages, keep fully-qualified callable names in "name" whenever available:
  C++: ClassName::FunctionName
  Java/C#: ClassName.methodName
- Keep names exactly as callable in source when possible, do not strip class qualifiers.
- Prefer excluding obvious system/library APIs from subFunctions.
- subFunctions 数量不得超过 ${appSettings.maxSubFunctions}。`;

      return generateStructuredJsonWithTracking<FunctionAnalysisResult>(prompt, 'recursive_function_analysis', {
        type: 'object',
        properties: {
          entryFunction: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              file: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['name', 'file', 'description'],
            additionalProperties: false,
          },
          subFunctions: {
            type: 'array',
            maxItems: appSettings.maxSubFunctions,
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                file: { type: 'string' },
                description: { type: 'string' },
                drillDown: { type: 'integer' },
              },
              required: ['name', 'file', 'description', 'drillDown'],
              additionalProperties: false,
            },
          },
        },
        required: ['entryFunction', 'subFunctions'],
        additionalProperties: false,
      }, {
        logTitle: '关键子函数分析',
        requestMessage: `分析函数 ${targetName} 的关键子调用`,
        responseMessage: `函数 ${targetName} 的关键子调用分析完成`,
      }).then((result) => ({
        ...result,
        subFunctions: (result.subFunctions || []).slice(0, appSettings.maxSubFunctions),
      }));
    };

    const drillDownNode = async (
      node: FunctionAnalysisNode,
      parentFile: string,
      parentName: string,
      depth: number
    ): Promise<void> => {
      if (depth > appSettings.maxRecursionDepth) {
        node.stopReason = `达到最大递归深度(${appSettings.maxRecursionDepth})`;
        emitFunctionGraphUpdate();
        return;
      }

      if (![0, 1].includes(node.drillDown)) {
        node.stopReason = '模型判断无需继续下钻';
        emitFunctionGraphUpdate();
        return;
      }

      if (isSystemOrLibraryFunction(node.name)) {
        node.stopReason = '系统函数/库函数，停止下钻';
        emitFunctionGraphUpdate();
        return;
      }

      const located = await findFunctionDefinition(node.name, parentFile, node.file, parentName);
      if (!located) {
        node.stopReason = '未找到函数定义，停止下钻';
        emitFunctionGraphUpdate();
        return;
      }

      node.file = located.filePath;
      localLocationMap[buildFunctionKey(located.filePath, node.name)] = {
        filePath: located.filePath,
        startLine: located.startLine,
        endLine: located.endLine,
      };
      setFunctionLocationMap((prev) => ({ ...prev, ...localLocationMap }));
      addLog('函数定位', 'info', `已定位函数 ${node.name} -> ${located.filePath}:${located.startLine} (${located.stage})`);
      emitFunctionGraphUpdate();

      const cacheKey = buildFunctionKey(located.filePath, node.name);
      const cached = drillDownCache.get(cacheKey);
      if (cached) {
        addLog('下钻缓存', 'success', `命中缓存: ${cacheKey}，跳过重复下钻`);
      } else {
        addLog('下钻缓存', 'info', `未命中缓存: ${cacheKey}，执行下钻分析`);
      }
      const next = cached || (await analyzeFunctionSnippet(node.name, located.filePath, located.snippet));
      if (!cached) {
        drillDownCache.set(cacheKey, JSON.parse(JSON.stringify(next)));
      }
      node.description = next.entryFunction.description || node.description;
      node.children = next.subFunctions.map((sub) => ({ ...sub, children: [] }));
      emitFunctionGraphUpdate();

      if (!node.children.length) {
        node.stopReason = '未发现可继续下钻的关键子函数';
        emitFunctionGraphUpdate();
        return;
      }

      for (const child of node.children) {
        await drillDownNode(child, node.file, node.name, depth + 1);
      }
      emitFunctionGraphUpdate();
    };

    try {
      const base = await analyzeFunctionSnippet('entry_function', filePath, content);
      const bridged = await applyFrameworkBridge();
      const normalized: FunctionAnalysisResult = {
        entryFunction: {
          name: base.entryFunction.name,
          file: base.entryFunction.file || filePath,
          description: base.entryFunction.description,
        },
        subFunctions: (bridged?.seeds.length
          ? bridged.seeds
          : base.subFunctions.map((sub) => ({ ...sub, children: [] } as FunctionAnalysisNode))
        ).map((sub) => ({ ...sub, children: sub.children || [] })),
      };
      localLocationMap[buildFunctionKey(normalized.entryFunction.file || filePath, normalized.entryFunction.name)] = {
        filePath: normalized.entryFunction.file || filePath,
        startLine: 1,
        endLine: 1,
      };
      if (bridged?.seeds.length) {
        bridged.seeds.forEach((seed) => {
          if (!seed.location) return;
          localLocationMap[buildFunctionKey(seed.file, seed.name)] = seed.location;
        });
      }
      setFunctionLocationMap((prev) => ({ ...prev, ...localLocationMap }));
      liveAnalysis = normalized;
      emitFunctionGraphUpdate();

      addLog('函数调用分析', 'info', `开始递归下钻，最大深度=${appSettings.maxRecursionDepth}`);
      for (const sub of normalized.subFunctions) {
        await drillDownNode(sub, normalized.entryFunction.file || filePath, normalized.entryFunction.name, 1);
      }

      emitFunctionGraphUpdate();
      updateWorkflow('函数模块划分', 'running');
      addLog('模块划分', 'info', '正在执行函数模块划分...');
      const moduleResult = await analyzeFunctionModules(normalized, description, mainLanguage, techStack);
      if (moduleResult) {
        setModuleAnalysis(moduleResult);
        addLog('模块划分', 'success', `模块划分完成，共 ${moduleResult.modules.length} 个模块`, moduleResult);
      } else {
        addLog('模块划分', 'warning', '未生成有效模块划分结果');
      }
      addLog('函数调用分析', 'success', `分析完成，共识别 ${normalized.subFunctions.length} 个一级关键子函数`, normalized);
      updateWorkflow('工作流已结束', 'completed');
    } catch (err: any) {
      addLog('函数调用分析', 'error', `分析函数调用链时出错: ${err.message}`);
      updateWorkflow(`工作流失败: ${err.message || '函数分析失败'}`, 'failed');
    } finally {
      setAnalyzingFunctions(false);
    }
  };

  const fetchProjectData = async () => {
    setLoading(true);
    updateWorkflow(source === 'github' ? '获取仓库信息' : '读取本地项目', 'running');
    setError('');
    setTree([]);
    setFileTreeRaw([]);
    setSelectedFile(null);
    setFileContent('');
    setLogs([]);
    setFilteredFiles([]);
    setAiRequestPayload(null);
    setAiResponsePayload(null);
    setConfirmedEntryFile(null);
    setModuleAnalysis(null);
    setSelectedModuleId(null);
    setFunctionLocationMap({});
    setSelectedCodeLine(null);
    setAiUsageStats({ inputTokens: 0, outputTokens: 0, totalCalls: 0 });
    setRepoDescription('');

    if (source === 'github') {
      addLog('GitHub 验证', 'info', `正在验证仓库: ${owner}/${repo}`);
    } else {
      addLog('本地项目', 'info', '正在读取本地项目文件...');
    }

    try {
      const meta = await dataSource.getProjectMeta(projectRef);
      const fileNodes = await dataSource.listFiles(projectRef);
      if (!fileNodes.length) {
        throw new Error('未找到可分析的文件。');
      }

      setOwner(meta.owner);
      setRepo(meta.repo);
      setRepoDescription(meta.description || '');
      setUrlInput(source === 'github' ? meta.projectUrl : localSession?.rootName || '');
      setTree(buildTree(fileNodes));
      setFileTreeRaw(fileNodes);
      addLog(
        source === 'github' ? 'GitHub 验证' : '本地项目',
        'success',
        source === 'github'
          ? `项目就绪: ${meta.owner}/${meta.repo}`
          : `已加载本地项目: ${meta.projectName}`
      );
      addLog('文件列表', 'info', `已获取 ${fileNodes.length} 个文件/目录`);

      analyzeWithAI(fileNodes, meta);
    } catch (err: any) {
      setError(err.message || '获取数据时发生错误。');
      addLog(source === 'github' ? 'GitHub 验证' : '本地项目', 'error', err.message || '获取数据时发生错误。');
      updateWorkflow(`工作流失败: ${err.message || '项目加载失败'}`, 'failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!historyId) {
      setHistoryHydrated(true);
      return;
    }
    const record = getAnalysisById(historyId);
    if (!record) {
      setHistoryHydrated(true);
      return;
    }

    setOwner(record.owner);
    setRepo(record.repo);
    setUrlInput(
      source === 'github'
        ? buildGitRepoWebUrl(record.owner, record.repo, appSettings.gitWebBaseUrl)
        : record.projectUrl
    );
    setRepoDescription(record.repoDescription || '');
    setTree(buildTree(record.fileTree));
    setFileTreeRaw(record.fileTree);
    setFilteredFiles(record.codeFileList || []);
    setAiAnalysis(record.mainLanguage ? {
      mainLanguage: record.mainLanguage,
      techStack: record.techStack || [],
      entryFiles: record.entryFiles || [],
    } : null);
    setConfirmedEntryFile(record.confirmedEntryFile || null);
    setFunctionAnalysis(record.functionAnalysis || null);
    setModuleAnalysis((record.moduleAnalysis as ModuleAnalysisResult) || null);
    setAiUsageStats(
      (record.aiUsageStats as AIUsageStats) || { inputTokens: 0, outputTokens: 0, totalCalls: 0 }
    );
    setAiRequestPayload(record.aiRequestPayload ?? null);
    setAiResponsePayload(record.aiResponsePayload ?? null);
    setLogs(
      (record.logs || []).map((log) => ({
        ...log,
        timestamp: new Date(log.timestamp),
      }))
    );
    const recordSource = inferRecordSourceType(record);
    fetchedProjectRef.current =
      recordSource === 'github' ? `github:${record.owner}/${record.repo}` : `local:${record.id}`;
    setHistoryHydrated(true);
  }, [historyId, source, appSettings.gitWebBaseUrl]);

  useEffect(() => {
    if (source !== 'local') return;
    if (historyId) return;
    if (localSessionId) return;
    setError('缺少本地项目会话，请返回首页重新选择目录。');
  }, [source, localSessionId, historyId]);

  useEffect(() => {
    if (!historyHydrated) return;
    const isGithub = source === 'github';
    if (isGithub && (!owner || !repo)) return;
    if (!isGithub && !localSessionId && !historyId) return;
    const recordId = isGithub
      ? `${owner}/${repo}`
      : historyId || `local:${localSessionId}`;
    const nowIso = new Date().toISOString();
    const existing = getAnalysisById(recordId);
    const localProjectName = localSession?.rootName || repo || existing?.projectName || 'local-project';
    const baseRecord: Omit<ProjectAnalysisRecord, 'markdown'> = {
      id: recordId,
      sourceType: isGithub ? 'github' : 'local',
      projectName: isGithub ? repo : localProjectName,
      owner: isGithub ? owner : owner || 'local',
      repo: isGithub ? repo : repo || localProjectName,
      projectUrl: isGithub
        ? buildGitRepoWebUrl(owner, repo, appSettings.gitWebBaseUrl)
        : existing?.projectUrl || `local://${localProjectName}`,
      repoDescription,
      mainLanguage: aiAnalysis?.mainLanguage || '',
      techStack: aiAnalysis?.techStack || [],
      entryFiles: aiAnalysis?.entryFiles || [],
      confirmedEntryFile,
      fileList: fileTreeRaw.map((node) => node.path),
      codeFileList: filteredFiles,
      fileTree: fileTreeRaw,
      functionAnalysis,
      moduleAnalysis,
      logs: logs.map((log) => ({
        ...log,
        timestamp: log.timestamp.toISOString(),
      })),
      aiRequestPayload,
      aiResponsePayload,
      aiUsageStats,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    const markdown = buildProjectMarkdown(baseRecord);
    upsertAnalysisRecord({ ...baseRecord, markdown });
  }, [
    source,
    historyHydrated,
    owner,
    repo,
    repoDescription,
    aiAnalysis,
    confirmedEntryFile,
    fileTreeRaw,
    filteredFiles,
    functionAnalysis,
    moduleAnalysis,
    logs,
    aiRequestPayload,
    aiResponsePayload,
    aiUsageStats,
    localSessionId,
    historyId,
    localSession,
    appSettings.gitWebBaseUrl,
  ]);

  useEffect(() => {
    if (!historyHydrated) return;
    const projectKey =
      source === 'github' ? `github:${owner}/${repo}` : `local:${localSessionId}`;
    if (fetchedProjectRef.current === projectKey) return;
    if (source === 'github') {
      if (!owner || !repo) return;
    } else if (!localSessionId) {
      return;
    }
    fetchedProjectRef.current = projectKey;
    fetchProjectData();
  }, [source, owner, repo, localSessionId, historyHydrated]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (source === 'local') {
      fetchProjectData();
      return;
    }
    const parsed = parseGitOwnerRepoFromUrl(urlInput.trim(), appSettings.gitWebBaseUrl);
    if (parsed) {
      const { owner: newOwner, repo: newRepo } = parsed;
      setOwner(newOwner);
      setRepo(newRepo);
      router.push(`/analyze?source=github&owner=${newOwner}&repo=${newRepo}`);
    } else {
      setError(`无效的仓库 URL。格式：${getGitRepoUrlTemplate(appSettings.gitWebBaseUrl)}`);
    }
  };

  const handleFileSelect = async (node: TreeNode, targetLine?: number | null) => {
    setSelectedFile(node);
    setLoadingFile(true);
    setFileError('');
    setFileContent('');
    setSelectedCodeLine(targetLine && targetLine > 0 ? targetLine : null);

    try {
      const content = await dataSource.readFile(projectRef, { path: node.path, sha: node.sha });
      setFileContent(content);
      if (!targetLine || targetLine <= 0) {
        setSelectedCodeLine(null);
      }
    } catch (err: any) {
      setFileError(err.message || '加载文件失败。');
      setSelectedCodeLine(null);
    } finally {
      setLoadingFile(false);
    }
  };

  const handlePanoramaNodeSelect = async ({ file, name }: { file: string; name: string }) => {
    const treeNode = fileTreeRaw.find((n) => n.path === file && n.type === 'blob');
    if (!treeNode) {
      addLog('源码定位', 'warning', `无法打开源码，未找到文件: ${file}`);
      return;
    }
    const normalizedNode: TreeNode = {
      name: file.split('/').pop() || file,
      path: file,
      type: 'blob',
      sha: treeNode.sha,
    };
    const key = buildFunctionKey(file, name);
    const cachedLocation = functionLocationMap[key];
    if (cachedLocation?.startLine) {
      addLog('源码定位', 'success', `定位到 ${name}: ${file}:${cachedLocation.startLine}`);
      await handleFileSelect(normalizedNode, cachedLocation.startLine);
      return;
    }

    try {
      const content = await dataSource.readFile(projectRef, { path: file, sha: treeNode.sha });
      const matchedLine = locateFunctionStartLineFromSource(content, name) || 1;
      setFunctionLocationMap((prev) => ({
        ...prev,
        [key]: { filePath: file, startLine: matchedLine, endLine: matchedLine },
      }));
      addLog('源码定位', 'info', `自动定位 ${name}: ${file}:${matchedLine}`);
      await handleFileSelect(normalizedNode, matchedLine);
    } catch (err: any) {
      addLog('源码定位', 'error', `定位失败: ${err.message || '未知错误'}`);
    }
  };

  const findDrillTargetByTreeKey = (
    nodes: FunctionAnalysisNode[],
    parentTreeKey: string,
    parentFile: string,
    parentName: string,
    targetTreeKey: string
  ): { node: FunctionAnalysisNode; parentFile: string; parentName: string } | null => {
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      const currentTreeKey = buildTreeNodeKey(parentTreeKey, node.file, node.name, index);
      if (currentTreeKey === targetTreeKey) {
        return { node, parentFile, parentName };
      }
      if (node.children?.length) {
        const nested = findDrillTargetByTreeKey(
          node.children,
          currentTreeKey,
          node.file,
          node.name,
          targetTreeKey
        );
        if (nested) return nested;
      }
    }
    return null;
  };

  const handleManualDrillDown = async ({
    nodeKey,
    file,
    name,
    parentFile,
    parentName,
  }: {
    nodeKey: string;
    file: string;
    name: string;
    parentFile: string;
    parentName: string;
  }) => {
    if (!functionAnalysis) return;
    if (manualDrillingNodeKey) return;

    setManualDrillingNodeKey(nodeKey);
    addLog('手动下钻', 'info', `开始手动下钻: ${name} (${file})`);

    const isSystemOrLibraryFunction = (functionName: string) => {
      const normalized = functionName.trim();
      const builtinSet = new Set([
        'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
        'fetch', 'map', 'filter', 'reduce', 'forEach', 'find', 'some', 'every',
        'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef',
        'JSON.parse', 'JSON.stringify', 'Promise', 'Math', 'Date', 'console.log',
      ]);
      if (builtinSet.has(normalized)) return true;
      if (/^(java|javax|kotlin|org\.springframework|org\.apache|com\.fasterxml)\./.test(normalized)) return true;
      return false;
    };

    const codeFiles = filteredFiles.length
      ? filteredFiles
      : fileTreeRaw.filter((n) => n.type === 'blob').map((n) => n.path);
    const fileContentCache = new Map<string, string>();

    const getFileContentByPath = async (targetPath: string): Promise<string | null> => {
      if (fileContentCache.has(targetPath)) return fileContentCache.get(targetPath)!;
      const node = fileTreeRaw.find((n) => n.path === targetPath && n.type === 'blob');
      if (!node) return null;
      try {
        const decoded = await dataSource.readFile(projectRef, { path: targetPath, sha: node.sha });
        fileContentCache.set(targetPath, decoded);
        return decoded;
      } catch {
        return null;
      }
    };

    const buildSnippet = (source: string, startLine: number): { snippet: string; startLine: number; endLine: number } => {
      const lines = source.split('\n');
      const startIdx = Math.max(0, startLine - 1);
      let endIdx = Math.min(lines.length - 1, startIdx + 120);

      let braceBalance = 0;
      let startedBlock = false;
      for (let i = startIdx; i < Math.min(lines.length, startIdx + 220); i += 1) {
        const line = lines[i];
        for (const ch of line) {
          if (ch === '{') {
            braceBalance += 1;
            startedBlock = true;
          } else if (ch === '}') {
            braceBalance -= 1;
          }
        }
        if (startedBlock && braceBalance <= 0 && i > startIdx) {
          endIdx = i;
          break;
        }
      }

      if (!startedBlock && /^\s*def\s+/.test(lines[startIdx] || '')) {
        const baseIndent = (lines[startIdx].match(/^\s*/) || [''])[0].length;
        for (let i = startIdx + 1; i < Math.min(lines.length, startIdx + 220); i += 1) {
          const line = lines[i];
          if (!line.trim()) continue;
          const indent = (line.match(/^\s*/) || [''])[0].length;
          if (indent <= baseIndent) {
            endIdx = i - 1;
            break;
          }
        }
      }

      const clipStart = Math.max(0, startIdx - 3);
      const clipEnd = Math.min(lines.length - 1, endIdx + 2);
      return {
        snippet: lines.slice(clipStart, clipEnd + 1).join('\n'),
        startLine: clipStart + 1,
        endLine: clipEnd + 1,
      };
    };

    const findFunctionInContent = (source: string, functionName: string) => {
      const startLine = locateFunctionStartLineFromSource(source, functionName);
      if (!startLine) return null;
      return buildSnippet(source, startLine);
    };

    const askLikelyFilesFromAI = async (functionName: string, parentFnName: string, parentFnFile: string) => {
      const limitedFileList = codeFiles.slice(0, 600).join('\n');
      const prompt = `Given a project file list, return up to 8 most likely files that define function "${functionName}".
Parent function: ${parentFnName}
Parent file: ${parentFnFile}

File list:
${limitedFileList}`;
      try {
        const result = await generateStructuredJsonWithTracking<{ candidateFiles: string[] }>(prompt, 'function_file_candidates', {
          type: 'object',
          properties: {
            candidateFiles: { type: 'array', items: { type: 'string' } },
          },
          required: ['candidateFiles'],
          additionalProperties: false,
        }, {
          logTitle: '函数定位候选文件',
          requestMessage: `让 AI 预测函数 ${functionName} 的候选文件`,
        });
        return result.candidateFiles.filter((f) => codeFiles.includes(f)).slice(0, 8);
      } catch {
        return [];
      }
    };

    const findFunctionDefinition = async (functionName: string, parentFnFile: string, hintedFile: string | undefined, parentFnName: string) => {
      const tried = new Set<string>();
      const tryInFile = async (targetFile: string, stage: string) => {
        if (!targetFile || tried.has(targetFile)) return null;
        tried.add(targetFile);
        const fileText = await getFileContentByPath(targetFile);
        if (!fileText) return null;
        const located = findFunctionInContent(fileText, functionName);
        if (!located) return null;
        return {
          ...located,
          filePath: targetFile,
          stage,
        };
      };

      const stage1Candidates = [hintedFile, parentFnFile].filter(Boolean) as string[];
      for (const candidate of stage1Candidates) {
        const found = await tryInFile(candidate, 'same_file');
        if (found) return found;
      }

      const aiCandidates = await askLikelyFilesFromAI(functionName, parentFnName, parentFnFile);
      for (const candidate of aiCandidates) {
        const found = await tryInFile(candidate, 'ai_guess_file');
        if (found) return found;
      }

      const nameToken = extractCoreFunctionName(functionName).toLowerCase();
      const contentMatches = await dataSource.searchFileContent(projectRef, {
        query: nameToken,
        paths: codeFiles.filter((f) => !tried.has(f)),
        limit: 120,
      });
      const prioritizedByPath = codeFiles
        .filter((f) => !tried.has(f))
        .sort((a, b) => {
          const scoreA = a.toLowerCase().includes(nameToken) ? 1 : 0;
          const scoreB = b.toLowerCase().includes(nameToken) ? 1 : 0;
          return scoreB - scoreA;
        })
        .slice(0, 160);
      const prioritized = Array.from(new Set([...contentMatches, ...prioritizedByPath]));

      for (const candidate of prioritized) {
        const found = await tryInFile(candidate, 'global_regex_search');
        if (found) return found;
      }

      return null;
    };

    const analyzeFunctionSnippet = async (targetName: string, targetFile: string, snippet: string) => {
      const prompt = `Analyze function call chain for function "${targetName}" in file "${targetFile}".
Project description: ${repoDescription || 'N/A'}
Main language: ${aiAnalysis?.mainLanguage || 'Unknown'}
Project files:
${codeFiles.slice(0, 800).join('\n')}

Function code snippet:
${snippet}

Return JSON:
- entryFunction: {name, file, description}
- subFunctions: [{name, file, description, drillDown}]

Rules:
- All "description" fields must be written in Simplified Chinese.
- Keep each description concise (around 10-30 Chinese characters) and business-oriented.
- Only include direct sub-function calls that are essential to the core business flow.
- Exclude routine data structure operations (array/list/map/set iteration, push/pop/get/set, sort, etc.).
- Exclude routine string/text operations (split/trim/replace/format/concat, etc.).
- Exclude trivial wrappers/getters/setters and low-level utility helpers unless they are business-critical.
- Mark drillDown as:
  1 = worth deeper analysis
  0 = uncertain
 -1 = no need (library/system/non-core utility)
- For object-oriented languages, keep fully-qualified callable names in "name" whenever available:
  C++: ClassName::FunctionName
  Java/C#: ClassName.methodName
- Keep names exactly as callable in source when possible, do not strip class qualifiers.
- Prefer excluding obvious system/library APIs from subFunctions.
- subFunctions 数量不得超过 ${appSettings.maxSubFunctions}。`;

      return generateStructuredJsonWithTracking<FunctionAnalysisResult>(prompt, 'recursive_function_analysis', {
        type: 'object',
        properties: {
          entryFunction: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              file: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['name', 'file', 'description'],
            additionalProperties: false,
          },
          subFunctions: {
            type: 'array',
            maxItems: appSettings.maxSubFunctions,
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                file: { type: 'string' },
                description: { type: 'string' },
                drillDown: { type: 'integer' },
              },
              required: ['name', 'file', 'description', 'drillDown'],
              additionalProperties: false,
            },
          },
        },
        required: ['entryFunction', 'subFunctions'],
        additionalProperties: false,
      }, {
        logTitle: '关键子函数分析',
        requestMessage: `分析函数 ${targetName} 的关键子调用`,
        responseMessage: `函数 ${targetName} 的关键子调用分析完成`,
      }).then((result) => ({
        ...result,
        subFunctions: (result.subFunctions || []).slice(0, appSettings.maxSubFunctions),
      }));
    };

    try {
      const nextAnalysis: FunctionAnalysisResult = JSON.parse(JSON.stringify(functionAnalysis));
      const located = findDrillTargetByTreeKey(
        nextAnalysis.subFunctions,
        ROOT_TREE_KEY,
        nextAnalysis.entryFunction.file,
        nextAnalysis.entryFunction.name,
        nodeKey
      );
      if (!located) {
        addLog('手动下钻', 'warning', `未找到目标节点: ${name}`);
        return;
      }
      const targetNode = located.node;
      if (![0, 1].includes(targetNode.drillDown)) {
        targetNode.stopReason = '模型判断无需继续下钻';
        setFunctionAnalysis(nextAnalysis);
        addLog('手动下钻', 'warning', `${name} 无需继续下钻`);
        return;
      }
      if (targetNode.children?.length) {
        addLog('手动下钻', 'info', `${name} 已有子节点，跳过重复下钻`);
        return;
      }
      if (isSystemOrLibraryFunction(targetNode.name)) {
        targetNode.stopReason = '系统函数/库函数，停止下钻';
        setFunctionAnalysis(nextAnalysis);
        addLog('手动下钻', 'warning', `${name} 为系统/库函数，已停止`);
        return;
      }

      const found = await findFunctionDefinition(targetNode.name, parentFile || located.parentFile, file, parentName || located.parentName);
      if (!found) {
        targetNode.stopReason = '未找到函数定义，停止下钻';
        setFunctionAnalysis(nextAnalysis);
        addLog('手动下钻', 'warning', `未找到 ${name} 的函数定义`);
        return;
      }

      targetNode.file = found.filePath;
      setFunctionLocationMap((prev) => ({
        ...prev,
        [buildFunctionKey(found.filePath, targetNode.name)]: {
          filePath: found.filePath,
          startLine: found.startLine,
          endLine: found.endLine,
        },
      }));
      addLog('函数定位', 'info', `手动下钻定位 ${targetNode.name} -> ${found.filePath}:${found.startLine} (${found.stage})`);

      const next = await analyzeFunctionSnippet(targetNode.name, found.filePath, found.snippet);
      targetNode.description = next.entryFunction.description || targetNode.description;
      targetNode.children = next.subFunctions.map((sub) => ({ ...sub, children: [] }));
      if (!targetNode.children.length) {
        targetNode.stopReason = '未发现可继续下钻的关键子函数';
      } else {
        targetNode.stopReason = undefined;
      }

      setFunctionAnalysis(nextAnalysis);
      addLog('手动下钻', 'success', `${name} 手动下钻完成（仅下钻一层），新增 ${targetNode.children.length} 个子节点`);
      addLog('工程保存', 'success', '手动下钻结果已同步写入项目工程记录');
    } catch (err: any) {
      addLog('手动下钻', 'error', `手动下钻失败: ${err.message || '未知错误'}`);
    } finally {
      setManualDrillingNodeKey(null);
    }
  };

  const getLanguage = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase();
    const map: Record<string, string> = {
      js: 'javascript',
      jsx: 'jsx',
      ts: 'typescript',
      tsx: 'tsx',
      json: 'json',
      html: 'html',
      css: 'css',
      md: 'markdown',
      py: 'python',
      java: 'java',
      go: 'go',
      rs: 'rust',
      c: 'c',
      cpp: 'cpp',
      sh: 'bash',
      yml: 'yaml',
      yaml: 'yaml',
    };
    return map[ext || ''] || 'text';
  };

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {/* Header */}
      <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0 z-10">
        <div className="flex items-center">
          <button 
            onClick={() => router.push('/')}
            className="flex items-center gap-2 text-slate-600 hover:text-slate-900 transition-colors mr-6"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="font-medium">返回</span>
          </button>
          <div className="flex items-center gap-2 text-indigo-600 font-bold text-xl">
            {source === 'github' ? <Github className="w-6 h-6" /> : <Folder className="w-6 h-6" />}
            <span>代码分析器</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SettingsDialog />
          <button
            onClick={() => setShowFileList(!showFileList)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border transition-colors ${showFileList ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
          >
            <Folder className="w-4 h-4" />
            文件列表
          </button>
          <button
            onClick={() => setShowCodeViewer(!showCodeViewer)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border transition-colors ${showCodeViewer ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
          >
            <Code2 className="w-4 h-4" />
            源码
          </button>
          <button
            onClick={() => setShowPanorama(!showPanorama)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border transition-colors ${showPanorama ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
          >
            <Network className="w-4 h-4" />
            全景图
          </button>
        </div>
      </header>

      {/* Main Content - Resizable Panels */}
      <div className="flex-1 flex overflow-hidden">
        <PanelGroup orientation="horizontal">
          
          {/* Left Column - Info/Settings */}
          <Panel defaultSize={20} minSize={15}>
            <div className="h-full bg-white flex flex-col shrink-0">
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">分析项目</h2>
                <form onSubmit={handleSearch} className="flex flex-col gap-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      readOnly={source === 'local'}
                      placeholder={source === 'github' ? getGitRepoUrlTemplate(appSettings.gitWebBaseUrl) : '本地项目会话'}
                      className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 focus:bg-white focus:border-indigo-500 rounded-lg outline-none transition-all text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-md transition-colors"
                  >
                    {source === 'github' ? '分析' : '重新加载'}
                  </button>
                  {source === 'local' && (
                    <button
                      type="button"
                      onClick={() => router.push('/')}
                      className="w-full py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-md transition-colors"
                    >
                      重新选择本地目录
                    </button>
                  )}
                </form>
              </div>
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">项目信息</h2>
                {owner && repo ? (
                  <div>
                    <div className="font-medium text-slate-900 truncate" title={owner}>
                      {source === 'github' ? `作者：${owner}` : `数据源：${owner}`}
                    </div>
                    <div className="text-lg font-bold text-indigo-600 truncate" title={repo}>项目名：{repo}</div>
                    {source === 'local' && (
                      <div className="text-xs text-slate-500 mt-1">
                        会话: {localSession?.id || localSessionId || '未知'}
                      </div>
                    )}
                    <div className="mt-2">
                      <div className="text-xs text-slate-500 mb-1">项目简介</div>
                      <div
                        className="text-sm text-slate-700 leading-6 max-h-28 overflow-y-auto pr-1"
                        title={repoDescription || '暂无项目简介'}
                      >
                        {repoDescription || '暂无项目简介'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-sm text-slate-500">未选择项目</div>
                )}
              </div>
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">模块列表</h2>
                {moduleAnalysis?.modules?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {moduleAnalysis.modules.map((module) => {
                      const active = selectedModuleId === module.id;
                      return (
                        <button
                          key={module.id}
                          onClick={() => setSelectedModuleId(active ? null : module.id)}
                          className={`px-2 py-1 rounded-md text-xs border transition-colors ${active ? 'ring-2 ring-slate-300' : ''}`}
                          style={{
                            backgroundColor: `${module.color}22`,
                            color: module.color,
                            borderColor: `${module.color}66`,
                          }}
                          title={module.description}
                        >
                          {module.name}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 italic">暂无模块划分结果</div>
                )}
                <button
                  onClick={handleReanalyzeModules}
                  disabled={!functionAnalysis || analyzingModules}
                  className="mt-3 w-full py-2 text-xs font-medium rounded-md border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {analyzingModules ? '模块重新分析中...' : '重新分析模块'}
                </button>
              </div>
              <div className="flex-1 overflow-y-auto flex flex-col">
                <div className="p-4 border-b border-slate-200">
                  <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span>工作日志</span>
                      <span className="bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded text-[10px]">{logs.length}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] ${
                          workflowStatus.state === 'running'
                            ? 'bg-indigo-100 text-indigo-700'
                            : workflowStatus.state === 'failed'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {workflowStatus.state === 'running' ? '工作中' : '工作流结束'}
                      </span>
                    </div>
                    <button 
                      onClick={() => setIsLogModalOpen(true)}
                      className="text-slate-400 hover:text-indigo-600 transition-colors"
                      title="全屏查看"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </h2>
                  <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
                    <div>AI 调用次数: {aiUsageStats.totalCalls}</div>
                    <div>输入 Token: {aiUsageStats.inputTokens}</div>
                    <div>输出 Token: {aiUsageStats.outputTokens}</div>
                  </div>
                  <div className="max-h-60 overflow-y-auto pr-1 -mr-1 space-y-2">
                    {logs.length === 0 ? (
                      <div className="text-sm text-slate-500 italic">暂无日志。</div>
                    ) : (
                      logs.map(log => <LogItem key={log.id} log={log} compact={true} />)
                    )}
                  </div>
                </div>

                <div className="p-4">
                  <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">AI 分析</h2>
                  <div className="mb-4 text-xs rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-slate-600">
                    当前阶段: {workflowStatus.stage}
                  </div>
                  
                  {analyzing ? (
                    <div className="flex flex-col items-center justify-center py-8 text-slate-500">
                      <Loader2 className="w-6 h-6 animate-spin mb-2 text-indigo-500" />
                      <span className="text-sm">正在分析项目文件...</span>
                    </div>
                  ) : aiAnalysis ? (
                    <div className="space-y-6">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-700 mb-2">主要语言</h3>
                        <div className="inline-flex items-center px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-700 text-sm font-medium border border-indigo-100">
                          {aiAnalysis.mainLanguage}
                        </div>
                      </div>
                      
                      <div>
                        <h3 className="text-sm font-semibold text-slate-700 mb-2">技术栈</h3>
                        <div className="flex flex-wrap gap-2">
                          {aiAnalysis.techStack.map((tech, idx) => (
                            <span key={idx} className="inline-flex items-center px-2 py-1 rounded-md bg-slate-100 text-slate-700 text-xs font-medium border border-slate-200">
                              {tech}
                            </span>
                          ))}
                        </div>
                      </div>
                      
                      <div>
                        <h3 className="text-sm font-semibold text-slate-700 mb-2">可能的入口文件</h3>
                        <ul className="space-y-1">
                          {aiAnalysis.entryFiles.map((file, idx) => (
                            <li key={idx} className="flex items-center gap-2 text-sm text-slate-600 bg-slate-50 px-2 py-1.5 rounded border border-slate-100">
                              <File className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="truncate" title={file}>{file}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {analyzingEntry && (
                        <div className="flex items-center gap-3 text-sm text-indigo-600 bg-indigo-50 p-3 rounded-md border border-indigo-100">
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>正在逐个研判入口文件...</span>
                        </div>
                      )}

                      {confirmedEntryFile && (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-md p-3">
                          <h3 className="text-sm font-semibold text-emerald-800 mb-2 flex items-center gap-1">
                            <File className="w-4 h-4" />
                            确定的入口文件
                          </h3>
                          <div className="text-sm font-medium text-emerald-700 mb-1 break-all">
                            {confirmedEntryFile.path}
                          </div>
                          <div className="text-xs text-emerald-600/80 mt-2">
                            {confirmedEntryFile.reason}
                          </div>
                        </div>
                      )}

                      {filteredFiles.length > 0 && (
                        <CollapsibleSection title={`过滤后的文件清单 (${filteredFiles.length})`}>
                          <ul className="space-y-1 max-h-40 overflow-y-auto">
                            {filteredFiles.map((file, idx) => (
                              <li key={idx} className="flex items-center gap-2 text-xs text-slate-600">
                                <File className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="truncate" title={file}>{file}</span>
                              </li>
                            ))}
                          </ul>
                        </CollapsibleSection>
                      )}
                    </div>
                  ) : (
                    <div className="text-sm text-slate-500 italic">
                      {owner && repo ? '加载项目后，AI 分析结果将显示在此处。' : '选择一个项目以查看 AI 分析。'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </Panel>

          {/* Middle Column - File Tree */}
          {showFileList && (
            <>
              <ResizeHandle />
              <Panel defaultSize={20} minSize={15}>
                <div className="h-full bg-slate-50 flex flex-col shrink-0">
                  <div className="p-3 border-b border-slate-200 bg-white shrink-0">
                    <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                      <Folder className="w-4 h-4" />
                      文件
                    </h2>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2">
                    {loading ? (
                      <div className="flex flex-col items-center justify-center h-full text-slate-400 space-y-3">
                        <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
                        <span className="text-sm">
                          {source === 'github' ? '正在获取仓库...' : '正在读取本地项目...'}
                        </span>
                      </div>
                    ) : error ? (
                      <div className="flex flex-col items-center justify-center h-full text-red-500 p-4 text-center space-y-2">
                        <AlertCircle className="w-8 h-8" />
                        <span className="text-sm">{error}</span>
                      </div>
                    ) : tree.length > 0 ? (
                      <div className="pb-4">
                        {tree.map(node => (
                          <FileTreeNode 
                            key={node.path} 
                            node={node} 
                            onSelect={handleFileSelect}
                            selectedPath={selectedFile?.path || null}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center h-full text-slate-400 text-sm">
                        {source === 'github' ? '输入仓库 URL 以查看文件。' : '请先选择本地项目目录。'}
                      </div>
                    )}
                  </div>
                </div>
              </Panel>
            </>
          )}

          {/* Right Area - Code Viewer */}
          {showCodeViewer && (
            <>
              <ResizeHandle />
              <Panel defaultSize={30} minSize={20}>
                <div className="h-full flex flex-col bg-white overflow-hidden shrink-0">
                  {selectedFile ? (
                    <>
                      <div className="h-12 bg-slate-50 border-b border-slate-200 flex items-center px-4 shrink-0">
                        <File className="w-4 h-4 text-slate-400 mr-2" />
                        <span className="text-sm text-slate-700 font-mono">{selectedFile.path}</span>
                      </div>
                      <div ref={codeViewerRef} className="flex-1 overflow-auto relative">
                        {loadingFile ? (
                          <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10">
                            <Loader2 className="w-8 h-8 animate-spin text-indigo-400" />
                          </div>
                        ) : fileError ? (
                          <div className="absolute inset-0 flex items-center justify-center text-red-400">
                            {fileError}
                          </div>
                        ) : (
                          <>
                            <SyntaxHighlighter
                              language={getLanguage(selectedFile.name)}
                              style={vs}
                              customStyle={{
                                margin: 0,
                                padding: '1rem',
                                background: 'transparent',
                                fontSize: '14px',
                                lineHeight: '1.5',
                              }}
                              showLineNumbers={true}
                              wrapLines={true}
                              lineProps={(lineNumber) => ({
                                'data-line-number': lineNumber,
                                style:
                                  selectedCodeLine === lineNumber
                                    ? { backgroundColor: 'rgba(14, 165, 233, 0.16)' }
                                    : undefined,
                              })}
                            >
                              {fileContent}
                            </SyntaxHighlighter>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center text-slate-400 space-y-4">
                      {source === 'github' ? (
                        <Github className="w-16 h-16 opacity-20" />
                      ) : (
                        <Folder className="w-16 h-16 opacity-20" />
                      )}
                      <p>选择一个文件以查看其内容</p>
                    </div>
                  )}
                </div>
              </Panel>
            </>
          )}

          {/* Panorama */}
          {showPanorama && (
            <>
              <ResizeHandle />
              <Panel defaultSize={30} minSize={20}>
                <div className="h-full flex flex-col bg-slate-50 overflow-hidden shrink-0 relative">
                  <div className="h-12 bg-white border-b border-slate-200 flex items-center px-4 shrink-0 z-10">
                    <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                      <Network className="w-4 h-4" />
                      全景图
                    </h2>
                  </div>                  <div className="flex-1 relative">
                    {functionAnalysis ? (
                      <>
                        <FunctionPanorama
                          key={`panorama-${owner}-${repo}-${confirmedEntryFile?.path || ''}`}
                          analysis={functionAnalysis}
                          moduleAnalysis={moduleAnalysis}
                          selectedModuleId={selectedModuleId}
                          onNodeSelect={handlePanoramaNodeSelect}
                          onManualDrillDown={handleManualDrillDown}
                          manualDrillingNodeKey={manualDrillingNodeKey}
                        />
                        {analyzingFunctions && (
                          <div className="absolute top-3 right-3 z-10 flex items-center gap-2 px-3 py-1.5 rounded-md bg-white/90 border border-slate-200 shadow-sm">
                            <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                            <span className="text-xs text-slate-600">实时分析中...</span>
                          </div>
                        )}
                      </>
                    ) : analyzingFunctions ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50/80 z-10">
                        <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mb-4" />
                        <span className="text-sm text-slate-600">正在初始化全景图...</span>
                      </div>
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center text-slate-400 text-sm bg-slate-50">
                        等待入口文件确认后生成全景图
                      </div>
                    )}
                  </div>
                </div>
              </Panel>
            </>
          )}

        </PanelGroup>
      </div>

      {/* Full Screen Log Modal */}
      {isLogModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 md:p-8">
          <div className="bg-slate-50 w-full h-full max-w-5xl rounded-xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
            <div className="flex items-center justify-between p-4 bg-white border-b border-slate-200 shrink-0">
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                详细日志
                <span className="bg-slate-100 text-slate-500 px-2 py-0.5 rounded text-xs font-medium">{logs.length}</span>
              </h2>
              <button 
                onClick={() => setIsLogModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-4 py-2 bg-white border-b border-slate-200 text-xs text-slate-600">
              AI 调用统计: 调用次数 {aiUsageStats.totalCalls}，输入 Token {aiUsageStats.inputTokens}，输出 Token {aiUsageStats.outputTokens}
            </div>
            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-3">
              {logs.length === 0 ? (
                <div className="flex items-center justify-center h-full text-slate-500 italic">暂无日志。</div>
              ) : (
                logs.map(log => <LogItem key={log.id} log={log} />)
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AnalyzePage() {
  return (
    <Suspense fallback={
      <div className="h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
      </div>
    }>
      <AnalyzeContent />
    </Suspense>
  );
}

