import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plug } from 'lucide-react';
import {
  AspectPresetId,
  CreationMode,
  DrawingSettings,
  FullVideoProjectState,
  OnionSkinConfig,
  StudioFrame,
  StudioProject,
  StyleLockConfig,
  TemplatePresetId,
  WorkspaceView,
} from './types/studio';
import {
  createBlankFrameDataUrl,
  createFrameId,
  fitImageToCanvasDataUrl,
  interpolateKeyframesLocal,
  LocalInterpolationStyle,
  renderProceduralTemplate,
  svgToRasterDataUrl,
} from './utils/canvasEngine';
import { computeTotalDurationSec } from './utils/exportEngine';
import {
  createDefaultFullVideoState,
  createStarterProject,
  loadProjectFromDb,
  saveProjectToDb,
} from './utils/storage';
import { TopBar } from './components/TopBar';
import { CreationRail } from './components/CreationRail';
import { StageViewport } from './components/StageViewport';
import { FrameInspector } from './components/FrameInspector';
import { TimelineDock } from './components/TimelineDock';
import { AspectModal } from './components/AspectModal';
import { ExportModal } from './components/ExportModal';
import { FullVideoGenerator } from './components/FullVideoGenerator';
import { McpModal } from './components/McpModal';

export default function App() {
  const [project, setProject] = useState<StudioProject>(() => createStarterProject());
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('studio');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [creationMode, setCreationMode] = useState<CreationMode>('ai');

  const [isPlaying, setIsPlaying] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(true);
  const [playbackTimeSec, setPlaybackTimeSec] = useState(0);

  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isInterpolating, setIsInterpolating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [aspectModalMode, setAspectModalMode] = useState<'resize' | 'new' | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);

  const [drawingSettings, setDrawingSettings] = useState<DrawingSettings>({
    tool: 'brush',
    color: '#F59E0B',
    strokeWidth: 14,
    textValue: 'DROP',
    fontSize: 84,
  });

  const [onionSkin, setOnionSkin] = useState<OnionSkinConfig>({
    enabled: false,
    showPrev: true,
    showNext: true,
    opacity: 0.3,
  });

  // Per-frame undo/redo history stacks
  const [historyMap, setHistoryMap] = useState<
    Record<string, { past: string[]; future: string[] }>
  >({});

  const hydratedRef = useRef(false);
  const skipNextMcpPushRef = useRef(false);

  const syncProjectToMcpServer = useCallback(async (proj: StudioProject): Promise<number | null> => {
    try {
      const resp = await fetch('/api/mcp/project-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: proj }),
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as { revision?: number };
      return typeof data.revision === 'number' ? data.revision : null;
    } catch {
      return null;
    }
  }, []);

  // Load persisted project from IndexedDB
  useEffect(() => {
    loadProjectFromDb().then((saved) => {
      if (saved && Array.isArray(saved.frames)) {
        setProject(saved);
        setSelectedIndex(0);
      }
      hydratedRef.current = true;
    });
  }, []);

  // Debounced auto-save to IndexedDB and MCP server workspace bridge
  useEffect(() => {
    if (!hydratedRef.current) return;
    const timer = setTimeout(() => {
      saveProjectToDb(project);
      if (skipNextMcpPushRef.current) {
        skipNextMcpPushRef.current = false;
        return;
      }
      void syncProjectToMcpServer(project);
    }, 400);
    return () => clearTimeout(timer);
  }, [project, syncProjectToMcpServer]);

  // Subscribe to live MCP mutations from external assistants
  useEffect(() => {
    const es = new EventSource('/api/mcp/events');
    const onMcpUpdate = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as { project?: StudioProject };
        if (payload?.project && Array.isArray(payload.project.frames)) {
          skipNextMcpPushRef.current = true;
          setProject(payload.project);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    };
    es.addEventListener('mcp-update', onMcpUpdate as EventListener);
    return () => {
      es.removeEventListener('mcp-update', onMcpUpdate as EventListener);
      es.close();
    };
  }, []);

  // Clamp selectedIndex when frames change
  useEffect(() => {
    if (project.frames.length === 0) {
      setSelectedIndex(0);
    } else if (selectedIndex >= project.frames.length) {
      setSelectedIndex(project.frames.length - 1);
    }
  }, [project.frames.length, selectedIndex]);

  const activeFrame = project.frames[selectedIndex] ?? null;
  const activeHistory = activeFrame ? historyMap[activeFrame.id] : undefined;

  const commitFrameImage = useCallback((frameId: string, newDataUrl: string) => {
    setProject((prev) => {
      const target = prev.frames.find((f) => f.id === frameId);
      if (!target || target.imageDataUrl === newDataUrl) return prev;

      setHistoryMap((h) => {
        const cur = h[frameId] ?? { past: [], future: [] };
        return {
          ...h,
          [frameId]: {
            past: [...cur.past.slice(-19), target.imageDataUrl],
            future: [],
          },
        };
      });

      return {
        ...prev,
        updatedAt: Date.now(),
        frames: prev.frames.map((f) =>
          f.id === frameId ? { ...f, imageDataUrl: newDataUrl } : f,
        ),
      };
    });
  }, []);

  const handleUndoSketch = useCallback(() => {
    if (!activeFrame) return;
    const hist = historyMap[activeFrame.id];
    if (!hist || hist.past.length === 0) return;

    const prevUrl = hist.past[hist.past.length - 1];
    setHistoryMap((h) => ({
      ...h,
      [activeFrame.id]: {
        past: hist.past.slice(0, -1),
        future: [activeFrame.imageDataUrl, ...hist.future.slice(0, 19)],
      },
    }));
    setProject((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      frames: prev.frames.map((f) =>
        f.id === activeFrame.id ? { ...f, imageDataUrl: prevUrl } : f,
      ),
    }));
  }, [activeFrame, historyMap]);

  const handleRedoSketch = useCallback(() => {
    if (!activeFrame) return;
    const hist = historyMap[activeFrame.id];
    if (!hist || hist.future.length === 0) return;

    const nextUrl = hist.future[0];
    setHistoryMap((h) => ({
      ...h,
      [activeFrame.id]: {
        past: [...hist.past.slice(-19), activeFrame.imageDataUrl],
        future: hist.future.slice(1),
      },
    }));
    setProject((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      frames: prev.frames.map((f) =>
        f.id === activeFrame.id ? { ...f, imageDataUrl: nextUrl } : f,
      ),
    }));
  }, [activeFrame, historyMap]);

  // Global Studio Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (workspaceView !== 'studio') return;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (project.frames.length > 0) setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft' && !isPlaying) {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(0, i - 1));
      } else if (e.code === 'ArrowRight' && !isPlaying) {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(project.frames.length - 1, i + 1));
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoSketch();
        else handleUndoSketch();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoSketch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceView, project.frames.length, isPlaying, handleUndoSketch, handleRedoSketch]);

  const handleGenerateAiSequence = async (
    prompt: string,
    frameCount: number,
    replaceExisting: boolean,
  ) => {
    setIsGeneratingAi(true);
    setAiError(null);
    setIsPlaying(false);

    try {
      const anchorFrame = project.styleLock.enabled && project.styleLock.referenceFrameId
        ? project.frames.find((f) => f.id === project.styleLock.referenceFrameId)
        : null;

      const resp = await fetch('/api/ai/generate-sequence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          frameCount,
          width: project.width,
          height: project.height,
          styleLockPrompt: project.styleLock.enabled ? project.styleLock.stylePrompt : '',
          referenceImageDataUrl: anchorFrame?.imageDataUrl ?? '',
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI sequence generation failed.');
      }

      const generatedFrames: StudioFrame[] = [];
      for (let i = 0; i < (data.frames ?? []).length; i++) {
        const rawFrame = data.frames[i];
        const pngDataUrl = await svgToRasterDataUrl(
          rawFrame.svgMarkup,
          project.width,
          project.height,
        );
        generatedFrames.push({
          id: createFrameId(),
          title: rawFrame.title || `AI Frame ${i + 1}`,
          sourceType: 'ai',
          imageDataUrl: pngDataUrl,
          prompt,
          durationMultiplier: 1,
          transition: i === data.frames.length - 1 ? 'cut' : 'crossfade',
          easing: 'ease-in-out',
          createdAt: Date.now() + i,
        });
      }

      setProject((prev) => {
        const nextFrames = replaceExisting
          ? generatedFrames
          : [...prev.frames, ...generatedFrames];
        const nextStyleLock: StyleLockConfig =
          prev.styleLock.enabled && !prev.styleLock.referenceFrameId && generatedFrames[0]
            ? { ...prev.styleLock, referenceFrameId: generatedFrames[0].id }
            : prev.styleLock;

        return {
          ...prev,
          frames: nextFrames,
          styleLock: nextStyleLock,
          updatedAt: Date.now(),
        };
      });

      setSelectedIndex(replaceExisting ? 0 : project.frames.length);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI sequence.');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleInterpolateFrames = async (opts: {
    startDataUrl: string;
    endDataUrl: string;
    steps: number;
    method: 'local' | 'ai';
    localStyle: LocalInterpolationStyle;
    motionDirective: string;
    insertAfterIndex: number;
  }) => {
    setIsInterpolating(true);
    setAiError(null);
    setIsPlaying(false);

    try {
      let newFrames: StudioFrame[] = [];

      if (opts.method === 'local') {
        const startFit = await fitImageToCanvasDataUrl(opts.startDataUrl, project.width, project.height);
        const endFit = await fitImageToCanvasDataUrl(opts.endDataUrl, project.width, project.height);
        const urls = await interpolateKeyframesLocal(
          startFit,
          endFit,
          opts.steps,
          project.width,
          project.height,
          opts.localStyle,
        );
        newFrames = urls.map((url, idx) => ({
          id: createFrameId(),
          title: `Morph ${idx + 1}`,
          sourceType: 'interpolated',
          imageDataUrl: url,
          durationMultiplier: 1,
          transition: 'cut',
          easing: 'linear',
          createdAt: Date.now() + idx,
        }));
      } else {
        const resp = await fetch('/api/ai/interpolate-keyframes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            startImageDataUrl: opts.startDataUrl,
            endImageDataUrl: opts.endDataUrl,
            stepCount: opts.steps,
            width: project.width,
            height: project.height,
            motionDirective: opts.motionDirective,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || 'AI keyframe interpolation failed.');
        }

        for (let i = 0; i < (data.frames ?? []).length; i++) {
          const f = data.frames[i];
          const pngUrl = await svgToRasterDataUrl(f.svgMarkup, project.width, project.height);
          newFrames.push({
            id: createFrameId(),
            title: f.title || `AI Bridge ${i + 1}`,
            sourceType: 'interpolated',
            imageDataUrl: pngUrl,
            durationMultiplier: 1,
            transition: 'crossfade',
            easing: 'ease-in-out',
            createdAt: Date.now() + i,
          });
        }
      }

      const insertPos = Math.max(0, Math.min(project.frames.length, opts.insertAfterIndex + 1));
      setProject((prev) => {
        const updated = [...prev.frames];
        updated.splice(insertPos, 0, ...newFrames);
        return { ...prev, frames: updated, updatedAt: Date.now() };
      });
      setSelectedIndex(insertPos);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Keyframe interpolation failed.');
    } finally {
      setIsInterpolating(false);
    }
  };

  const handleRenderTemplate = (opts: {
    preset: TemplatePresetId;
    headline: string;
    subtitle: string;
    bgColor: string;
    accentColor: string;
    frameCount: number;
    replaceExisting: boolean;
  }) => {
    setIsPlaying(false);
    const rendered = renderProceduralTemplate({
      ...opts,
      width: project.width,
      height: project.height,
    });
    setProject((prev) => ({
      ...prev,
      frames: opts.replaceExisting ? rendered : [...prev.frames, ...rendered],
      updatedAt: Date.now(),
    }));
    setSelectedIndex(opts.replaceExisting ? 0 : project.frames.length);
  };

  const handleAddBlankFrame = () => {
    const blankUrl = createBlankFrameDataUrl(project.width, project.height);
    const newFrame: StudioFrame = {
      id: createFrameId(),
      title: `Sketch ${project.frames.length + 1}`,
      sourceType: 'sketch',
      imageDataUrl: blankUrl,
      durationMultiplier: 1,
      transition: 'cut',
      easing: 'ease-in-out',
      createdAt: Date.now(),
    };
    const insertAt = project.frames.length === 0 ? 0 : selectedIndex + 1;
    setProject((prev) => {
      const next = [...prev.frames];
      next.splice(insertAt, 0, newFrame);
      return { ...prev, frames: next, updatedAt: Date.now() };
    });
    setSelectedIndex(insertAt);
  };

  const handleDuplicateFrame = (idx: number) => {
    const src = project.frames[idx];
    if (!src) return;
    const copy: StudioFrame = {
      ...src,
      id: createFrameId(),
      title: `${src.title} Copy`,
      createdAt: Date.now(),
    };
    setProject((prev) => {
      const next = [...prev.frames];
      next.splice(idx + 1, 0, copy);
      return { ...prev, frames: next, updatedAt: Date.now() };
    });
    setSelectedIndex(idx + 1);
  };

  const handleDeleteFrame = (idx: number) => {
    setIsPlaying(false);
    setProject((prev) => ({
      ...prev,
      frames: prev.frames.filter((_, i) => i !== idx),
      updatedAt: Date.now(),
    }));
  };

  const handleReorderFrame = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return;
    setProject((prev) => {
      const next = [...prev.frames];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return { ...prev, frames: next, updatedAt: Date.now() };
    });
    setSelectedIndex(toIdx);
  };

  const handleClearActiveFrame = () => {
    if (!activeFrame) return;
    const blankUrl = createBlankFrameDataUrl(project.width, project.height);
    commitFrameImage(activeFrame.id, blankUrl);
  };

  const handleApplyAspect = async (opts: {
    name: string;
    preset: AspectPresetId;
    width: number;
    height: number;
    resetFrames: boolean;
  }) => {
    setIsPlaying(false);
    if (opts.resetFrames) {
      const blankFrame: StudioFrame = {
        id: createFrameId(),
        title: 'Frame 01',
        sourceType: 'sketch',
        imageDataUrl: createBlankFrameDataUrl(opts.width, opts.height),
        durationMultiplier: 1,
        transition: 'crossfade',
        easing: 'ease-in-out',
        createdAt: Date.now(),
      };
      setProject({
        id: `proj_${Date.now().toString(36)}`,
        name: opts.name,
        aspectPreset: opts.preset,
        width: opts.width,
        height: opts.height,
        fps: 12,
        styleLock: { enabled: false, referenceFrameId: null, stylePrompt: '' },
        audioTrack: null,
        frames: [blankFrame],
        fullVideo: createDefaultFullVideoState(opts.width, opts.height, 24),
        updatedAt: Date.now(),
      });
      setSelectedIndex(0);
      return;
    }

    if (workspaceView === 'full-video') {
      const currentFv =
        project.fullVideo ?? createDefaultFullVideoState(project.width, project.height, 24);
      const resizedScenes = await Promise.all(
        currentFv.scenes.map(async (sc) => ({
          ...sc,
          keyframeDataUrl: sc.keyframeDataUrl
            ? await fitImageToCanvasDataUrl(sc.keyframeDataUrl, opts.width, opts.height)
            : null,
        })),
      );
      setProject((prev) => {
        const baseFv =
          prev.fullVideo ?? createDefaultFullVideoState(prev.width, prev.height, 24);
        return {
          ...prev,
          name: opts.name,
          fullVideo: {
            ...baseFv,
            aspectPreset: opts.preset,
            width: opts.width,
            height: opts.height,
            scenes: resizedScenes,
          },
          updatedAt: Date.now(),
        };
      });
      return;
    }

    const resizedFrames = await Promise.all(
      project.frames.map(async (f) => ({
        ...f,
        imageDataUrl: await fitImageToCanvasDataUrl(f.imageDataUrl, opts.width, opts.height),
      })),
    );

    setProject((prev) => ({
      ...prev,
      name: opts.name,
      aspectPreset: opts.preset,
      width: opts.width,
      height: opts.height,
      frames: resizedFrames,
      updatedAt: Date.now(),
    }));
  };

  const handleExportProjectJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'project'}.frameforge.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleImportProjectJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as StudioProject;
        if (parsed && Array.isArray(parsed.frames) && parsed.width && parsed.height) {
          setIsPlaying(false);
          setProject(parsed);
          setSelectedIndex(0);
        }
      } catch {
        setAiError('Invalid FrameForge project JSON file.');
      }
    };
    reader.readAsText(file);
  };

  const handleToggleBeatMarker = (timeSec: number) => {
    setProject((prev) => {
      if (!prev.audioTrack) return prev;
      const existing = prev.audioTrack.beatMarkers;
      const nearIdx = existing.findIndex((t) => Math.abs(t - timeSec) < 0.15);
      const nextBeats =
        nearIdx >= 0
          ? existing.filter((_, idx) => idx !== nearIdx)
          : [...existing, timeSec].sort((a, b) => a - b);

      return {
        ...prev,
        audioTrack: { ...prev.audioTrack, beatMarkers: nextBeats },
        updatedAt: Date.now(),
      };
    });
  };

  const handleSyncFramesToBeats = () => {
    if (!project.audioTrack || project.frames.length === 0) return;
    const beats = project.audioTrack.beatMarkers;
    const baseFrameSec = 1 / Math.max(1, project.fps);
    const avgBeatSec =
      beats.length >= 2
        ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1)
        : 0.5;
    const mult = Math.max(0.5, Math.min(4, Math.round((avgBeatSec / baseFrameSec) * 2) / 2));

    setProject((prev) => ({
      ...prev,
      frames: prev.frames.map((f) => ({
        ...f,
        durationMultiplier: mult,
      })),
      updatedAt: Date.now(),
    }));
  };

  const totalDurationSec = computeTotalDurationSec(project, project.fps);

  const fullVideoState: FullVideoProjectState =
    project.fullVideo ?? createDefaultFullVideoState(project.width, project.height, 24);

  const handleFullVideoChange = (nextFv: FullVideoProjectState) => {
    setProject((prev) => ({
      ...prev,
      fullVideo: nextFv,
      updatedAt: Date.now(),
    }));
  };

  const handleSendFullVideoToStudio = (
    generatedFrames: StudioFrame[],
    audioTrack: FullVideoProjectState['voiceoverTrack'],
    targetFps = 6,
  ) => {
    setProject((prev) => ({
      ...prev,
      width: fullVideoState.width,
      height: fullVideoState.height,
      aspectPreset: fullVideoState.aspectPreset,
      fps: targetFps,
      frames: generatedFrames,
      audioTrack: audioTrack ?? prev.audioTrack,
      updatedAt: Date.now(),
    }));
    setSelectedIndex(0);
    setWorkspaceView('studio');
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0B0D11] text-[#F3F4F6]">
      <TopBar
        onNewSequence={() => setAspectModalMode('new')}
        onOpenAspectModal={() => setAspectModalMode('resize')}
        onExportProjectJson={handleExportProjectJson}
        onImportProjectJson={handleImportProjectJson}
        onOpenExportModal={() => {
          setIsPlaying(false);
          setExportModalOpen(true);
        }}
      />

      {/* Workspace Mode Switcher Bar */}
      <div className="h-10 shrink-0 px-6 bg-[#0E1117] border-b border-[#262B38] flex items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-0.5 bg-[#0B0D11] border border-[#262B38] rounded-md">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setWorkspaceView('studio');
            }}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workspaceView === 'studio'
                ? 'bg-[#1E2432] text-white'
                : 'text-neutral-400 hover:text-white'
            }`}
          >
            Studio Editor
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setWorkspaceView('full-video');
            }}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              workspaceView === 'full-video'
                ? 'bg-amber-500 text-neutral-950 font-semibold'
                : 'text-neutral-400 hover:text-white'
            }`}
          >
            Full Video Generator
          </button>
        </div>

        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs text-neutral-400 truncate">
            {project.name}
          </span>
          <button
            type="button"
            onClick={() => setMcpModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#13161E] hover:bg-[#1E2432] border border-[#262B38] text-[11px] font-medium text-neutral-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plug className="w-3 h-3 text-amber-400" />
            MCP Server
          </button>
        </div>
      </div>

      {workspaceView === 'full-video' ? (
        <FullVideoGenerator
          state={fullVideoState}
          projectName={project.name}
          onChange={handleFullVideoChange}
          onSendToStudioTimeline={handleSendFullVideoToStudio}
        />
      ) : (
        <>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <CreationRail
          mode={creationMode}
          onModeChange={(m) => {
            setCreationMode(m);
            if (m === 'sketch') setIsPlaying(false);
          }}
          frames={project.frames}
          selectedFrameIndex={selectedIndex}
          width={project.width}
          height={project.height}
          styleLock={project.styleLock}
          onUpdateStyleLock={(next) =>
            setProject((prev) => ({ ...prev, styleLock: next, updatedAt: Date.now() }))
          }
          onGenerateAiSequence={handleGenerateAiSequence}
          isGeneratingAi={isGeneratingAi}
          aiError={aiError}
          onClearAiError={() => setAiError(null)}
          onInterpolateFrames={handleInterpolateFrames}
          isInterpolating={isInterpolating}
          drawingSettings={drawingSettings}
          onUpdateDrawingSettings={setDrawingSettings}
          onUndoSketch={handleUndoSketch}
          onRedoSketch={handleRedoSketch}
          canUndo={Boolean(activeHistory && activeHistory.past.length > 0)}
          canRedo={Boolean(activeHistory && activeHistory.future.length > 0)}
          onClearActiveFrame={handleClearActiveFrame}
          onDuplicateActiveFrame={() => handleDuplicateFrame(selectedIndex)}
          onAddBlankFrame={handleAddBlankFrame}
          onRenderTemplate={handleRenderTemplate}
        />

        <StageViewport
          frames={project.frames}
          selectedIndex={selectedIndex}
          onSelectIndex={setSelectedIndex}
          width={project.width}
          height={project.height}
          fps={project.fps}
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          loopPlayback={loopPlayback}
          onToggleLoop={() => setLoopPlayback((l) => !l)}
          isSketchMode={creationMode === 'sketch'}
          onRequestSketchMode={() => setCreationMode('sketch')}
          drawingSettings={drawingSettings}
          onionSkin={onionSkin}
          onUpdateOnionSkin={setOnionSkin}
          onCommitFrameImage={commitFrameImage}
          audioDataUrl={project.audioTrack?.dataUrl ?? null}
          onPlaybackTimeUpdate={setPlaybackTimeSec}
        />

        <FrameInspector
          frame={activeFrame}
          frameIndex={selectedIndex}
          totalFrames={project.frames.length}
          width={project.width}
          height={project.height}
          fps={project.fps}
          styleLock={project.styleLock}
          onUpdateFrame={(frameId, patch) =>
            setProject((prev) => ({
              ...prev,
              updatedAt: Date.now(),
              frames: prev.frames.map((f) => (f.id === frameId ? { ...f, ...patch } : f)),
            }))
          }
          onApplyTimingToAll={(patch) =>
            setProject((prev) => ({
              ...prev,
              updatedAt: Date.now(),
              frames: prev.frames.map((f) => ({ ...f, ...patch })),
            }))
          }
          onPinStyleAnchor={(frameId) =>
            setProject((prev) => ({
              ...prev,
              updatedAt: Date.now(),
              styleLock: {
                ...prev.styleLock,
                enabled: true,
                referenceFrameId:
                  prev.styleLock.referenceFrameId === frameId ? null : frameId,
              },
            }))
          }
        />
      </div>

      <TimelineDock
        frames={project.frames}
        selectedIndex={selectedIndex}
        onSelectIndex={(idx) => {
          setIsPlaying(false);
          setSelectedIndex(idx);
        }}
        onReorderFrame={handleReorderFrame}
        onDuplicateFrame={handleDuplicateFrame}
        onDeleteFrame={handleDeleteFrame}
        onAddBlankFrame={handleAddBlankFrame}
        fps={project.fps}
        onChangeFps={(fps) => setProject((prev) => ({ ...prev, fps, updatedAt: Date.now() }))}
        audioTrack={project.audioTrack}
        onSetAudioTrack={(track) =>
          setProject((prev) => ({ ...prev, audioTrack: track, updatedAt: Date.now() }))
        }
        onToggleBeatMarker={handleToggleBeatMarker}
        onSyncFramesToBeats={handleSyncFramesToBeats}
        playbackTimeSec={playbackTimeSec}
        totalDurationSec={totalDurationSec}
      />
        </>
      )}

      {aspectModalMode && (
        <AspectModal
          isOpen
          mode={aspectModalMode}
          workspaceLabel={
            workspaceView === 'full-video' ? 'Full Video Generator' : 'Studio Editor'
          }
          currentName={project.name}
          currentPreset={
            workspaceView === 'full-video' ? fullVideoState.aspectPreset : project.aspectPreset
          }
          currentWidth={
            workspaceView === 'full-video' ? fullVideoState.width : project.width
          }
          currentHeight={
            workspaceView === 'full-video' ? fullVideoState.height : project.height
          }
          onClose={() => setAspectModalMode(null)}
          onApply={handleApplyAspect}
        />
      )}

      <ExportModal
        isOpen={exportModalOpen}
        project={project}
        isFullVideoMode={workspaceView === 'full-video'}
        fullVideo={fullVideoState}
        onClose={() => setExportModalOpen(false)}
      />

      <McpModal
        isOpen={mcpModalOpen}
        project={project}
        onSyncNow={() => syncProjectToMcpServer(project)}
        onClose={() => setMcpModalOpen(false)}
      />
    </div>
  );
}
