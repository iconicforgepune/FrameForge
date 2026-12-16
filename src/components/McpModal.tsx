import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, Play, Plug, RefreshCw, Terminal, Wrench, X } from 'lucide-react';
import { StudioProject } from '../types/studio';

interface McpCatalogItem {
  name?: string;
  uri?: string;
  description?: string;
}

interface McpInfoResponse {
  endpoint: string;
  stdioCommand: string;
  authRequired: boolean;
  revision: number;
  lastUpdatedBy: string;
  projectSummary: {
    id: string;
    name: string;
    frameCount: number;
    sceneCount: number;
  };
  catalog: {
    serverName: string;
    version: string;
    tools: McpCatalogItem[];
    resources: McpCatalogItem[];
    prompts: McpCatalogItem[];
  };
}

interface McpModalProps {
  isOpen: boolean;
  project: StudioProject;
  onSyncNow: () => Promise<number | null>;
  onClose: () => void;
}

const TOOL_SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  get_studio_status: {},
  get_active_project: { includeMedia: false },
  update_project_settings: {
    name: 'Studio Storyboard',
    workspace: 'full-video',
    targetDurationSec: 30,
  },
  analyze_script: {
    scriptText: 'Dawn breaks over a quiet rooftop studio. A glowing lantern drifts into the sky.',
    targetDurationSec: 15,
    applyToProject: true,
  },
  generate_scene_keyframe: {
    visualPrompt: 'Warm glowing paper lantern floating above a dark rooftop skyline at dawn',
    title: 'Opening Shot',
    attachToScene: true,
  },
  update_scene: {
    sceneId: 'REPLACE_WITH_SCENE_ID',
    cameraMotion: 'ken-burns-in',
    estimatedDurationSec: 4,
  },
  add_or_reorder_scenes: {
    action: 'add',
    scene: {
      title: 'New Story Scene',
      narrationText: 'The lantern rises higher into the morning mist.',
      sceneDescription: 'Wide atmospheric shot of the lantern rising.',
      visualPrompt: 'Minimalist glowing amber lantern drifting through deep indigo clouds',
      cameraAngle: 'Wide low angle',
      characterAction: 'Lantern ascends steadily',
      estimatedDurationSec: 4,
    },
  },
  generate_animation_sequence: {
    prompt: 'A glowing golden lantern gently bobbing and rising into a starry night sky',
    frameCount: 4,
    replaceExisting: false,
    applyToProject: true,
  },
  interpolate_keyframes: {
    startFrameId: 'REPLACE_WITH_START_FRAME_ID',
    endFrameId: 'REPLACE_WITH_END_FRAME_ID',
    stepCount: 2,
  },
  transcribe_voiceover: {
    audioDataUrl: 'data:audio/wav;base64,...',
    applyToScript: true,
  },
  export_project_json: {},
};

export const McpModal: React.FC<McpModalProps> = ({
  isOpen,
  project,
  onSyncNow,
  onClose,
}) => {
  const [info, setInfo] = useState<McpInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'connect' | 'tools' | 'resources'>('connect');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [bearerToken, setBearerToken] = useState('');
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    summary: string;
    toolCount?: number;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [selectedTool, setSelectedTool] = useState('get_studio_status');
  const [toolArgsJson, setToolArgsJson] = useState('{}');
  const [runningTool, setRunningTool] = useState(false);
  const [toolRunOutput, setToolRunOutput] = useState<{ ok: boolean; text: string } | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/mcp/info');
      if (resp.ok) {
        const data = (await resp.json()) as McpInfoResponse;
        setInfo(data);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setTestResult(null);
    setToolRunOutput(null);
    void loadInfo();
  }, [isOpen]);

  if (!isOpen) return null;

  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const isAiStudioProxyHost =
    hostname.startsWith('ais-dev-') || hostname.startsWith('ais-pre-');

  const externalEndpointUrl = isAiStudioProxyHost
    ? 'http://localhost:3000/mcp'
    : `${origin}/mcp`;

  const httpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        'frameforge-studio': {
          type: 'streamable-http',
          url: externalEndpointUrl,
          ...(info?.authRequired
            ? {
                headers: {
                  Authorization: 'Bearer YOUR_MCP_AUTH_TOKEN',
                },
              }
            : {}),
        },
      },
    },
    null,
    2,
  );

  const stdioConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        'frameforge-studio': {
          command: 'npx',
          args: ['tsx', 'mcp-server.ts'],
          env: {
            GEMINI_API_KEY: 'YOUR_GEMINI_API_KEY',
          },
        },
      },
    },
    null,
    2,
  );

  const buildMcpHeaders = () => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (bearerToken.trim()) {
      headers.Authorization = `Bearer ${bearerToken.trim()}`;
    }
    return headers;
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleSyncProject = async () => {
    setSyncing(true);
    try {
      await onSyncNow();
      await loadInfo();
    } finally {
      setSyncing(false);
    }
  };

  const handleTestHandshake = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const headers = buildMcpHeaders();
      const initResp = await fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'frameforge-ui-check', version: '1.0.0' },
          },
        }),
      });

      const initJson = await initResp.json();
      if (!initResp.ok || initJson.error) {
        throw new Error(initJson?.error?.message || `HTTP ${initResp.status}`);
      }

      const toolsResp = await fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        }),
      });

      const toolsJson = await toolsResp.json();
      if (!toolsResp.ok || toolsJson.error) {
        throw new Error(toolsJson?.error?.message || `HTTP ${toolsResp.status}`);
      }

      const tools = toolsJson?.result?.tools ?? [];
      const serverName = initJson?.result?.serverInfo?.name ?? 'frameforge-studio';
      const protocol = initJson?.result?.protocolVersion ?? 'MCP';
      setTestResult({
        ok: true,
        toolCount: tools.length,
        summary: `Connected to ${serverName} (${protocol}) · ${tools.length} tools ready`,
      });
    } catch (err) {
      setTestResult({
        ok: false,
        summary: err instanceof Error ? err.message : 'MCP handshake failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSelectTool = (toolName: string) => {
    setSelectedTool(toolName);
    setToolArgsJson(JSON.stringify(TOOL_SAMPLE_ARGS[toolName] ?? {}, null, 2));
    setToolRunOutput(null);
  };

  const handleExecuteTool = async () => {
    setRunningTool(true);
    setToolRunOutput(null);
    try {
      let parsedArgs: Record<string, unknown> = {};
      if (toolArgsJson.trim()) {
        parsedArgs = JSON.parse(toolArgsJson) as Record<string, unknown>;
      }

      const resp = await fetch('/mcp', {
        method: 'POST',
        headers: buildMcpHeaders(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: selectedTool,
            arguments: parsedArgs,
          },
        }),
      });

      const data = await resp.json();
      if (!resp.ok || data.error) {
        throw new Error(data?.error?.message || `HTTP ${resp.status}`);
      }

      const result = data.result as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (result?.content ?? []).map((c) => c.text ?? '').join('\n') || JSON.stringify(result, null, 2);
      setToolRunOutput({
        ok: !result?.isError,
        text,
      });
      void loadInfo();
    } catch (err) {
      setToolRunOutput({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to execute MCP tool.',
      });
    } finally {
      setRunningTool(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-lg bg-[#13161E] border border-[#262B38] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#262B38] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Plug className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="text-base font-semibold text-white">Model Context Protocol (MCP)</h2>
              <p className="text-[11px] text-neutral-400">
                Run MCP tools directly in-app or connect local AI assistants via stdio / localhost
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close MCP modal"
            className="text-neutral-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="px-5 pt-3 border-b border-[#262B38] flex items-center justify-between gap-4 shrink-0 bg-[#0E1117]">
          <div className="flex items-center gap-1">
            {[
              { id: 'connect', label: 'Connection & Setup' },
              { id: 'tools', label: `Tools & Runner (${info?.catalog.tools.length ?? 11})` },
              {
                id: 'resources',
                label: `Resources & Prompts (${(info?.catalog.resources.length ?? 3) + (info?.catalog.prompts.length ?? 2)})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'border-amber-500 text-white'
                    : 'border-transparent text-neutral-400 hover:text-neutral-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleSyncProject}
            disabled={syncing}
            className="mb-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-[#1E2432] hover:bg-[#272F41] text-neutral-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            Sync Workspace
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'connect' && (
            <>
              {isAiStudioProxyHost && (
                <div className="rounded-md bg-amber-950/30 border border-amber-500/40 p-3.5 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs text-amber-100/90">
                    <p className="font-semibold text-amber-300">
                      AI Studio Preview URLs Require Browser Cookies
                    </p>
                    <p className="text-[11px] leading-relaxed text-neutral-300">
                      External desktop clients (MCP Inspector, Cursor, Claude Desktop) connecting to{' '}
                      <code className="text-amber-300">{origin}/mcp</code> without your browser cookie get
                      redirected to <code className="text-amber-300">/__cookie_check.html</code>. Use the{' '}
                      <strong>Tools &amp; Runner</strong> tab here in-browser, or download the project and connect
                      via <strong>Local Stdio</strong> (<code className="text-amber-300">npm run mcp</code>) or{' '}
                      <code className="text-amber-300">http://localhost:3000/mcp</code>.
                    </p>
                  </div>
                </div>
              )}

              <div className="rounded-md bg-[#0B0D11] border border-[#262B38] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    {isAiStudioProxyHost ? 'External HTTP Endpoint (Local Run)' : 'Streamable HTTP Endpoint'}
                  </span>
                  <span className="text-[11px] text-neutral-400">
                    {info?.authRequired ? 'Bearer token required' : 'Same-origin /mcp active'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-1.5 text-xs font-mono text-amber-300 bg-[#13161E] border border-[#262B38] rounded truncate">
                    {externalEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopy('url', externalEndpointUrl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-[#1E2432] hover:bg-[#272F41] text-neutral-200 cursor-pointer shrink-0"
                  >
                    {copiedKey === 'url' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === 'url' ? 'Copied' : 'Copy'}
                  </button>
                </div>

                {info?.authRequired && (
                  <div className="pt-1">
                    <label className="text-[11px] text-neutral-400 block mb-1">
                      MCP Bearer Token (for connection test)
                    </label>
                    <input
                      type="password"
                      value={bearerToken}
                      onChange={(e) => setBearerToken(e.target.value)}
                      placeholder="Enter MCP_AUTH_TOKEN to test handshake"
                      className="w-full px-2.5 py-1.5 text-xs bg-[#13161E] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-white"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-neutral-400">
                    Active project: <span className="text-neutral-200">{project.name}</span> ·{' '}
                    {project.frames.length} Studio frames · {project.fullVideo?.scenes.length ?? 0} Video scenes
                  </span>
                  <button
                    type="button"
                    onClick={handleTestHandshake}
                    disabled={testing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    {testing ? 'Testing...' : 'Verify MCP'}
                  </button>
                </div>

                {testResult && (
                  <div
                    className={`px-3 py-2 rounded text-xs border ${
                      testResult.ok
                        ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200'
                        : 'bg-rose-950/40 border-rose-700/50 text-rose-200'
                    }`}
                  >
                    {testResult.summary}
                  </div>
                )}
              </div>

              {/* Local Stdio JSON (preferred for external desktop tools) */}
              <div className="rounded-md bg-[#0B0D11] border border-[#262B38] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-xs font-semibold text-white">
                      Local Stdio Config (No HTTP Proxy / Redirects)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('stdio-json', stdioConfigSnippet)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-[#1E2432] hover:bg-[#272F41] text-neutral-200 cursor-pointer"
                  >
                    {copiedKey === 'stdio-json' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedKey === 'stdio-json' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-neutral-300 bg-[#13161E] border border-[#262B38] rounded p-2.5 overflow-x-auto">
                  {stdioConfigSnippet}
                </pre>
              </div>

              {/* HTTP JSON */}
              <div className="rounded-md bg-[#0B0D11] border border-[#262B38] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Streamable HTTP Config (Local Dev / Public Deploy)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('http-json', httpConfigSnippet)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded bg-[#1E2432] hover:bg-[#272F41] text-neutral-200 cursor-pointer"
                  >
                    {copiedKey === 'http-json' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {copiedKey === 'http-json' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-neutral-300 bg-[#13161E] border border-[#262B38] rounded p-2.5 overflow-x-auto">
                  {httpConfigSnippet}
                </pre>
              </div>
            </>
          )}

          {activeTab === 'tools' && (
            <div className="space-y-4">
              {/* Interactive In-App MCP Tool Runner (same-origin, zero redirect issues) */}
              <div className="rounded-md bg-[#0B0D11] border border-[#262B38] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Run MCP Tool (Same-Origin /mcp)</span>
                  <button
                    type="button"
                    onClick={handleExecuteTool}
                    disabled={runningTool}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3 h-3" />
                    {runningTool ? 'Running...' : 'Execute Tool'}
                  </button>
                </div>

                {info?.authRequired && (
                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">
                      MCP Bearer Token (required by server)
                    </label>
                    <input
                      type="password"
                      value={bearerToken}
                      onChange={(e) => setBearerToken(e.target.value)}
                      placeholder="Enter MCP_AUTH_TOKEN"
                      className="w-full px-2.5 py-1.5 text-xs bg-[#13161E] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-white"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <select
                    value={selectedTool}
                    onChange={(e) => handleSelectTool(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#13161E] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-white"
                  >
                    {(info?.catalog.tools ?? []).map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} — {t.description}
                      </option>
                    ))}
                  </select>

                  <textarea
                    rows={4}
                    value={toolArgsJson}
                    onChange={(e) => setToolArgsJson(e.target.value)}
                    spellCheck={false}
                    className="w-full px-2.5 py-2 text-[11px] font-mono bg-[#13161E] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-neutral-200"
                  />
                </div>

                {toolRunOutput && (
                  <pre
                    className={`max-h-48 overflow-auto p-2.5 rounded text-[11px] font-mono border ${
                      toolRunOutput.ok
                        ? 'bg-[#13161E] border-emerald-700/50 text-emerald-200'
                        : 'bg-rose-950/30 border-rose-700/50 text-rose-200'
                    }`}
                  >
                    {toolRunOutput.text}
                  </pre>
                )}
              </div>

              <div className="space-y-2">
                {loading && !info ? (
                  <p className="text-xs text-neutral-400">Loading MCP tools...</p>
                ) : (
                  (info?.catalog.tools ?? []).map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => handleSelectTool(tool.name || 'get_studio_status')}
                      className={`w-full text-left rounded-md bg-[#0B0D11] border px-3.5 py-2.5 flex flex-col gap-0.5 transition-colors cursor-pointer ${
                        selectedTool === tool.name
                          ? 'border-amber-500/70'
                          : 'border-[#262B38] hover:border-neutral-600'
                      }`}
                    >
                      <span className="text-xs font-mono font-semibold text-amber-400">{tool.name}</span>
                      <span className="text-xs text-neutral-300">{tool.description}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'resources' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="text-xs font-semibold text-neutral-300 block">MCP Resources</span>
                {(info?.catalog.resources ?? []).map((res) => (
                  <div
                    key={res.uri}
                    className="rounded-md bg-[#0B0D11] border border-[#262B38] px-3.5 py-2.5 flex flex-col gap-0.5"
                  >
                    <span className="text-xs font-mono font-semibold text-sky-400">{res.uri}</span>
                    <span className="text-xs text-neutral-300">{res.name}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold text-neutral-300 block">MCP Prompts</span>
                {(info?.catalog.prompts ?? []).map((prompt) => (
                  <div
                    key={prompt.name}
                    className="rounded-md bg-[#0B0D11] border border-[#262B38] px-3.5 py-2.5 flex flex-col gap-0.5"
                  >
                    <span className="text-xs font-mono font-semibold text-amber-400">{prompt.name}</span>
                    <span className="text-xs text-neutral-300">{prompt.description}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#0E1117] border-t border-[#262B38] flex items-center justify-between shrink-0">
          <span className="text-[11px] text-neutral-400">
            {info ? `Workspace rev ${info.revision} (${info.lastUpdatedBy})` : 'MCP Server ready'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-medium text-neutral-200 bg-[#1E2432] hover:bg-[#272F41] rounded transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
