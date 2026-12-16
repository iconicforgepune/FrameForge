import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Mic,
  Music,
  Sparkles,
  CheckCircle2,
  RefreshCw,
  Play,
  Pause,
  RotateCcw,
  Download,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Upload,
  Loader2,
  AlertCircle,
  Film,
  LayoutGrid,
  ArrowRightToLine,
  Activity,
  X,
} from 'lucide-react';
import {
  ASPECT_PRESETS,
  AspectPresetId,
  CameraMotionType,
  CharacterMotionType,
  EasingCurve,
  FrameTransition,
  FullVideoProjectState,
  FullVideoScene,
  FullVideoStyleBible,
  StudioFrame,
} from '../types/studio';
import {
  analyzeAudioWaveform,
  createFrameId,
  drawAnimatedSceneFrame,
  fitImageToCanvasDataUrl,
  loadImageElement,
  svgToRasterDataUrl,
} from '../utils/canvasEngine';
import {
  computeNarrationSceneDurations,
  computeStudioFrameHoldPlan,
  detectExportAudioCapabilities,
  ExportCapabilities,
  exportFullVideo,
  ExportProgress,
  ExportResult,
} from '../utils/exportEngine';

interface FullVideoGeneratorProps {
  state: FullVideoProjectState;
  projectName: string;
  onChange: (next: FullVideoProjectState) => void;
  onSendToStudioTimeline: (
    frames: StudioFrame[],
    audioTrack: FullVideoProjectState['voiceoverTrack'],
    targetFps?: number,
  ) => void;
}

const SAMPLE_SCRIPT = `Scene 1: Dawn breaks over a quiet rooftop studio in Tokyo as Maya, wearing a mustard jacket and dark headphones, sketches on a glowing tablet.
Scene 2: She stands up and spots a bright paper lantern drifting past the skyline, sparking an idea for her next animated short.
Scene 3: Close-up on her hands snapping the stylus down—the glowing lines leap off the screen into mid-air as vibrant golden ribbons.
Scene 4: Maya races across the rooftop walkway following the floating ribbons of light under a shifting indigo sky.
Scene 5: The ribbons spiral upward and burst into a crisp animated title card above the city horizon as Maya smiles up at her creation.`;

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
}

export const FullVideoGenerator: React.FC<FullVideoGeneratorProps> = ({
  state,
  projectName,
  onChange,
  onSendToStudioTimeline,
}) => {
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(
    state.scenes[0]?.id ?? null,
  );
  const [centerTab, setCenterTab] = useState<'storyboard' | 'preview'>('storyboard');
  const [showCaptions, setShowCaptions] = useState(true);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGeneratingBatch, setIsGeneratingBatch] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Full video preview playback
  const [isPlaying, setIsPlaying] = useState(false);
  const [playTimeSec, setPlayTimeSec] = useState(0);
  const [activeNarration, setActiveNarration] = useState('');
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const [previewBox, setPreviewBox] = useState({ w: 320, h: 520 });

  // Export state (explicit user trigger only)
  const [exportFormat, setExportFormat] = useState<'mp4' | 'webm'>('mp4');
  const [allowSilentMp4, setAllowSilentMp4] = useState(false);
  const [exportCaps, setExportCaps] = useState<ExportCapabilities | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!selectedSceneId && state.scenes.length > 0) {
      setSelectedSceneId(state.scenes[0].id);
    } else if (selectedSceneId && !state.scenes.some((s) => s.id === selectedSceneId)) {
      setSelectedSceneId(state.scenes[0]?.id ?? null);
    }
  }, [state.scenes, selectedSceneId]);

  useEffect(() => {
    let cancelled = false;
    detectExportAudioCapabilities(state.width, state.height, state.fps)
      .then((caps) => {
        if (!cancelled) setExportCaps(caps);
      })
      .catch(() => {
        if (!cancelled) setExportCaps(null);
      });
    return () => {
      cancelled = true;
    };
  }, [state.width, state.height, state.fps, state.voiceoverTrack?.name, state.bgmTrack?.name]);

  const selectedScene = state.scenes.find((s) => s.id === selectedSceneId) ?? state.scenes[0] ?? null;
  const approvedScenes = state.scenes.filter((s) => s.approved && s.keyframeDataUrl);
  const previewScenes = approvedScenes.length > 0 ? approvedScenes : state.scenes.filter((s) => s.keyframeDataUrl);
  const totalDurationSec = state.scenes.reduce((acc, s) => acc + Math.max(0.2, s.estimatedDurationSec), 0);
  const previewDurationSec = previewScenes.reduce((acc, s) => acc + Math.max(0.2, s.estimatedDurationSec), 0);
  const hasFullVideoAudio = Boolean(state.voiceoverTrack?.dataUrl || state.bgmTrack?.dataUrl);
  const mp4AudioBlocked =
    exportFormat === 'mp4' &&
    hasFullVideoAudio &&
    exportCaps !== null &&
    !exportCaps.aacSupported;

  // Fit preview canvas container
  useEffect(() => {
    if (centerTab !== 'preview') return;
    const el = previewContainerRef.current;
    if (!el) return;
    const update = () => {
      const availW = Math.max(200, el.clientWidth - 36);
      const availH = Math.max(200, el.clientHeight - 36);
      const ratio = state.width / Math.max(1, state.height);
      let w = availW;
      let h = w / ratio;
      if (h > availH) {
        h = availH;
        w = h * ratio;
      }
      setPreviewBox({ w: Math.round(w), h: Math.round(h) });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [centerTab, state.width, state.height]);

  // Draw paused preview frame when scrubbed or selected
  useEffect(() => {
    if (centerTab !== 'preview' || isPlaying || previewScenes.length === 0) return;
    const canvas = previewCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let cursor = 0;
    let targetScene = previewScenes[0];
    let localT = 0;
    for (const sc of previewScenes) {
      const dur = Math.max(0.2, sc.estimatedDurationSec);
      if (playTimeSec <= cursor + dur || sc === previewScenes[previewScenes.length - 1]) {
        targetScene = sc;
        localT = Math.max(0, Math.min(1, (playTimeSec - cursor) / dur));
        break;
      }
      cursor += dur;
    }

    setActiveNarration(targetScene.narrationText);
    if (!targetScene.keyframeDataUrl) return;

    let cancelled = false;
    loadImageElement(targetScene.keyframeDataUrl)
      .then((img) => {
        if (cancelled) return;
        drawAnimatedSceneFrame(
          ctx,
          img,
          null,
          localT,
          0,
          {
            cameraMotion: targetScene.cameraMotion,
            characterMotion: targetScene.characterMotion,
            transition: targetScene.transition,
            easing: targetScene.easing,
          },
          state.width,
          state.height,
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [centerTab, isPlaying, playTimeSec, previewScenes, state.width, state.height]);

  // Continuous Full-Video Preview Loop with Voiceover + BGM
  useEffect(() => {
    if (!isPlaying || centerTab !== 'preview' || previewScenes.length === 0) return;

    let rafId = 0;
    let cancelled = false;
    let voAudio: HTMLAudioElement | null = null;
    let bgmAudio: HTMLAudioElement | null = null;

    const run = async () => {
      const loaded = await Promise.all(
        previewScenes.map((s) => loadImageElement(s.keyframeDataUrl!)),
      );
      if (cancelled) return;

      const windows: Array<{ start: number; end: number; idx: number }> = [];
      let cursor = 0;
      for (let i = 0; i < previewScenes.length; i++) {
        const dur = Math.max(0.2, previewScenes[i].estimatedDurationSec);
        windows.push({ start: cursor, end: cursor + dur, idx: i });
        cursor += dur;
      }
      const totalDur = Math.max(0.5, cursor);
      const startOffset = playTimeSec >= totalDur - 0.1 ? 0 : playTimeSec;

      if (state.voiceoverTrack?.dataUrl) {
        voAudio = new Audio(state.voiceoverTrack.dataUrl);
        voAudio.currentTime = Math.min(startOffset, state.voiceoverTrack.duration || startOffset);
        voAudio.play().catch(() => {});
      }
      if (state.bgmTrack?.dataUrl) {
        bgmAudio = new Audio(state.bgmTrack.dataUrl);
        bgmAudio.loop = true;
        bgmAudio.volume = state.bgmVolume;
        bgmAudio.currentTime = startOffset % Math.max(1, state.bgmTrack.duration || 1);
        bgmAudio.play().catch(() => {});
      }

      const startStamp = performance.now() - startOffset * 1000;

      const tick = (now: number) => {
        if (cancelled) return;
        const tSec = (now - startStamp) / 1000;
        if (tSec >= totalDur) {
          setPlayTimeSec(0);
          setIsPlaying(false);
          return;
        }

        setPlayTimeSec(tSec);
        const win = windows.find((w) => tSec >= w.start && tSec < w.end) ?? windows[windows.length - 1];
        const sc = previewScenes[win.idx];
        const nextSc = win.idx < previewScenes.length - 1 ? previewScenes[win.idx + 1] : null;
        setActiveNarration(sc.narrationText);

        const winDur = Math.max(0.1, win.end - win.start);
        const localProgress = (tSec - win.start) / winDur;
        const transDur = Math.min(0.45, winDur * 0.4);
        const hasTrans = sc.transition !== 'cut' && nextSc !== null;
        const elapsedInScene = tSec - win.start;
        const transProgress =
          hasTrans && elapsedInScene >= winDur - transDur
            ? (elapsedInScene - (winDur - transDur)) / transDur
            : 0;

        const ctx = previewCanvasRef.current?.getContext('2d');
        if (ctx) {
          drawAnimatedSceneFrame(
            ctx,
            loaded[win.idx],
            hasTrans ? loaded[win.idx + 1] : null,
            localProgress,
            transProgress,
            {
              cameraMotion: sc.cameraMotion,
              characterMotion: sc.characterMotion,
              nextCameraMotion: nextSc?.cameraMotion,
              nextCharacterMotion: nextSc?.characterMotion,
              transition: sc.transition,
              easing: sc.easing,
            },
            state.width,
            state.height,
          );
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    };

    run();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (voAudio) {
        voAudio.pause();
        voAudio.src = '';
      }
      if (bgmAudio) {
        bgmAudio.pause();
        bgmAudio.src = '';
      }
    };
  }, [isPlaying, centerTab]);

  const updateState = (patch: Partial<FullVideoProjectState>) => {
    onChange({ ...stateRef.current, ...patch });
  };

  const updateScene = (sceneId: string, patch: Partial<FullVideoScene>) => {
    const nextScenes = stateRef.current.scenes.map((s) =>
      s.id === sceneId ? { ...s, ...patch } : s,
    );
    updateState({ scenes: nextScenes });
  };

  const handleUploadAudio = async (file: File, kind: 'voiceover' | 'bgm') => {
    setErrorMsg(null);
    try {
      const analyzed = await analyzeAudioWaveform(file, 140);
      const track = {
        name: file.name,
        dataUrl: analyzed.dataUrl,
        duration: analyzed.duration,
        peaks: analyzed.peaks,
        beatMarkers: analyzed.beatMarkers,
      };
      if (kind === 'voiceover') {
        updateState({
          voiceoverTrack: track,
          targetDurationSec: Math.max(5, Math.round(analyzed.duration)),
        });
        if (file.size > 48 * 1024 * 1024) {
          setErrorMsg(
            `Voiceover loaded for playback/export (${(file.size / (1024 * 1024)).toFixed(1)} MB), which exceeds the 48 MB server transcription upload limit. Use compressed MP3/M4A/Opus to transcribe automatically.`,
          );
        }
      } else {
        updateState({ bgmTrack: track });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read audio file.');
    }
  };

  const handleTranscribeVoiceover = async () => {
    if (!state.voiceoverTrack?.dataUrl) return;
    setIsTranscribing(true);
    setErrorMsg(null);
    try {
      const audioBlob = await (await fetch(state.voiceoverTrack.dataUrl)).blob();
      if (audioBlob.size > 48 * 1024 * 1024) {
        throw new Error(
          `Audio file is ${(audioBlob.size / (1024 * 1024)).toFixed(1)} MB, exceeding the 48 MB transcription upload limit. Compress to MP3/M4A/Opus or paste the script manually.`,
        );
      }

      const useBinaryUpload = audioBlob.type.startsWith('audio/');
      const resp = await fetch('/api/full-video/transcribe-audio', {
        method: 'POST',
        headers: {
          'Content-Type': useBinaryUpload ? audioBlob.type : 'application/json',
        },
        body: useBinaryUpload
          ? audioBlob
          : JSON.stringify({ audioDataUrl: state.voiceoverTrack.dataUrl }),
      });

      const rawText = await resp.text();
      let data: { transcript?: string; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as { transcript?: string; error?: string }) : {};
      } catch {
        data = { error: rawText || `Server error (HTTP ${resp.status})` };
      }

      if (!resp.ok || !data.transcript) {
        throw new Error(data.error || `Voiceover transcription failed (HTTP ${resp.status}).`);
      }
      updateState({ scriptText: data.transcript });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Voiceover transcription failed.');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleAnalyzeScript = async () => {
    if (!state.scriptText.trim()) {
      setErrorMsg('Please paste a script or transcribe an uploaded voiceover first.');
      return;
    }
    setIsAnalyzing(true);
    setErrorMsg(null);
    setIsPlaying(false);

    try {
      const resp = await fetch('/api/full-video/analyze-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptText: state.scriptText,
          targetDurationSec: state.targetDurationSec,
          width: state.width,
          height: state.height,
          voiceoverDurationSec: state.voiceoverTrack?.duration ?? 0,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Script breakdown failed.');

      const validCam: CameraMotionType[] = [
        'static',
        'ken-burns-in',
        'ken-burns-out',
        'pan-left',
        'pan-right',
        'tilt-up',
      ];
      const validChar: CharacterMotionType[] = [
        'none',
        'gentle-bob',
        'drift-forward',
        'pulse-focus',
      ];
      const validTrans: FrameTransition[] = ['cut', 'crossfade', 'slide-left', 'slide-up', 'zoom-in'];

      const rawScenes = Array.isArray(data.scenes) ? data.scenes : [];
      const newScenes: FullVideoScene[] = rawScenes.map((s: Record<string, unknown>, idx: number) => ({
        id: `scn_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        order: idx,
        title: String(s.title || `Scene ${idx + 1}`),
        narrationText: String(s.narrationText || ''),
        sceneDescription: String(s.sceneDescription || ''),
        visualPrompt: String(s.visualPrompt || ''),
        cameraAngle: String(s.cameraAngle || 'Medium shot'),
        characterAction: String(s.characterAction || ''),
        estimatedDurationSec: Math.max(1.5, Number(s.estimatedDurationSec) || 4),
        approved: false, // Never auto-approve scenes!
        keyframeDataUrl: null,
        keyframeStatus: 'idle',
        cameraMotion: validCam.includes(s.suggestedCameraMotion as CameraMotionType)
          ? (s.suggestedCameraMotion as CameraMotionType)
          : idx % 2 === 0
            ? 'ken-burns-in'
            : 'pan-right',
        characterMotion: validChar.includes(s.suggestedCharacterMotion as CharacterMotionType)
          ? (s.suggestedCharacterMotion as CharacterMotionType)
          : 'gentle-bob',
        transition: validTrans.includes(s.suggestedTransition as FrameTransition)
          ? (s.suggestedTransition as FrameTransition)
          : 'crossfade',
        easing: 'ease-in-out',
      }));

      const styleBible: FullVideoStyleBible = {
        characters: String(data.styleBible?.characters || ''),
        clothing: String(data.styleBible?.clothing || ''),
        locations: String(data.styleBible?.locations || ''),
        visualStyle: String(data.styleBible?.visualStyle || state.styleBible.visualStyle),
        colorPalette: Array.isArray(data.styleBible?.colorPalette)
          ? data.styleBible.colorPalette.map(String)
          : state.styleBible.colorPalette,
      };

      updateState({ styleBible, scenes: newScenes });
      if (newScenes[0]) setSelectedSceneId(newScenes[0].id);
      setCenterTab('storyboard');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to analyze script.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const generateSingleSceneKeyframe = async (sceneId: string): Promise<boolean> => {
    const curState = stateRef.current;
    const target = curState.scenes.find((s) => s.id === sceneId);
    if (!target) return false;

    updateScene(sceneId, { keyframeStatus: 'generating', keyframeError: undefined });

    // Anchor continuity to the first approved scene, or the first ready scene that isn't this one
    const referenceScene =
      curState.scenes.find((s) => s.approved && s.keyframeDataUrl && s.id !== sceneId) ??
      curState.scenes.find((s) => s.keyframeDataUrl && s.id !== sceneId);

    try {
      const resp = await fetch('/api/full-video/generate-scene-keyframe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene: target,
          styleBible: curState.styleBible,
          width: curState.width,
          height: curState.height,
          referenceKeyframeDataUrl: referenceScene?.keyframeDataUrl ?? '',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Keyframe generation failed.');

      const pngDataUrl = await svgToRasterDataUrl(
        data.svgMarkup,
        curState.width,
        curState.height,
      );

      // Update ONLY this single scene while preserving all other & approved scenes
      updateScene(sceneId, {
        keyframeDataUrl: pngDataUrl,
        keyframeStatus: 'ready',
        keyframeError: undefined,
      });
      return true;
    } catch (err) {
      updateScene(sceneId, {
        keyframeStatus: 'error',
        keyframeError: err instanceof Error ? err.message : 'Generation error',
      });
      return false;
    }
  };

  const handleGenerateAllPendingKeyframes = async () => {
    const targets = stateRef.current.scenes.filter(
      (s) => !s.approved && (!s.keyframeDataUrl || s.keyframeStatus === 'error'),
    );
    if (targets.length === 0) return;
    setIsGeneratingBatch(true);
    setErrorMsg(null);
    for (const sc of targets) {
      await generateSingleSceneKeyframe(sc.id);
    }
    setIsGeneratingBatch(false);
  };

  const handleMatchTimingToNarration = () => {
    const curScenes = stateRef.current.scenes;
    if (curScenes.length === 0) return;

    const targetAudioDur =
      stateRef.current.voiceoverTrack?.duration && stateRef.current.voiceoverTrack.duration > 1
        ? stateRef.current.voiceoverTrack.duration
        : stateRef.current.targetDurationSec;

    const durations = computeNarrationSceneDurations(curScenes, targetAudioDur);
    const updated = curScenes.map((s, idx) => ({
      ...s,
      estimatedDurationSec: durations[idx] ?? s.estimatedDurationSec,
    }));

    updateState({ scenes: updated });
  };

  const handleReorderScene = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= state.scenes.length) return;
    const copy = [...state.scenes];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    updateState({ scenes: copy.map((s, i) => ({ ...s, order: i })) });
  };

  const handleDeleteScene = (sceneId: string) => {
    const next = state.scenes.filter((s) => s.id !== sceneId).map((s, i) => ({ ...s, order: i }));
    updateState({ scenes: next });
  };

  const handleAddScene = () => {
    const newScene: FullVideoScene = {
      id: `scn_${Date.now().toString(36)}`,
      order: state.scenes.length,
      title: `Scene ${state.scenes.length + 1}`,
      narrationText: '',
      sceneDescription: 'Custom scene',
      visualPrompt: 'Describe visual action, setting, and lighting for this shot...',
      cameraAngle: 'Medium shot',
      characterAction: 'Character enters frame',
      estimatedDurationSec: 4,
      approved: false,
      keyframeDataUrl: null,
      keyframeStatus: 'idle',
      cameraMotion: 'ken-burns-in',
      characterMotion: 'gentle-bob',
      transition: 'crossfade',
      easing: 'ease-in-out',
    };
    updateState({ scenes: [...state.scenes, newScene] });
    setSelectedSceneId(newScene.id);
  };

  const handleSendApprovedToStudio = async () => {
    if (approvedScenes.length === 0) return;
    const STUDIO_TRANSFER_FPS = 6;
    const studioFrames: StudioFrame[] = [];
    const canvas = document.createElement('canvas');
    canvas.width = state.width;
    canvas.height = state.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    for (const sc of approvedScenes) {
      const img = await loadImageElement(sc.keyframeDataUrl!);
      const { subSamples, multipliers } = computeStudioFrameHoldPlan(
        sc.estimatedDurationSec,
        STUDIO_TRANSFER_FPS,
      );

      for (let s = 0; s < subSamples; s++) {
        const progress = subSamples <= 1 ? 1 : s / (subSamples - 1);
        drawAnimatedSceneFrame(
          ctx,
          img,
          null,
          progress,
          0,
          {
            cameraMotion: sc.cameraMotion,
            characterMotion: sc.characterMotion,
            transition: 'cut',
            easing: sc.easing,
          },
          state.width,
          state.height,
        );
        studioFrames.push({
          id: createFrameId(),
          title: `${sc.title} (${s + 1}/${subSamples})`,
          sourceType: 'ai',
          imageDataUrl: canvas.toDataURL('image/png'),
          prompt: sc.visualPrompt,
          durationMultiplier: multipliers[s],
          transition: s === subSamples - 1 ? sc.transition : 'crossfade',
          easing: sc.easing,
          createdAt: Date.now(),
        });
      }
    }

    onSendToStudioTimeline(
      studioFrames,
      state.voiceoverTrack ?? state.bgmTrack,
      STUDIO_TRANSFER_FPS,
    );
  };

  const handleExportFullVideoClick = async () => {
    if (approvedScenes.length === 0) return;
    setIsExporting(true);
    setErrorMsg(null);
    setExportResult(null);
    setIsPlaying(false);

    try {
      const res = await exportFullVideo(
        state,
        {
          format: exportFormat,
          scale: 1,
          filenameBase: `${projectName}-full-video`,
          includeAudio: true,
          allowSilentMp4,
        },
        setExportProgress,
      );
      setExportResult(res);
      const url = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Full video export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#0B0D11]">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT COLUMN: 1. Script/Audio Input + 2. Continuity Style Bible */}
        <aside className="w-96 shrink-0 bg-[#13161E] border-r border-[#262B38] flex flex-col min-h-0 overflow-y-auto p-4 space-y-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">1. Script & Audio Input</h2>
              <button
                type="button"
                onClick={() => updateState({ scriptText: SAMPLE_SCRIPT, targetDurationSec: 25 })}
                className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
              >
                Load Sample Script
              </button>
            </div>
            <p className="text-xs text-neutral-400 mt-1">
              Paste a complete script or upload a voiceover to generate a cohesive multi-scene video.
            </p>
          </div>

          {errorMsg && (
            <div className="p-3 rounded bg-red-950/50 border border-red-800/70 text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="flex-1">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Script Textarea */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-neutral-300 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-amber-400" />
              <span>Full Script</span>
            </label>
            <textarea
              value={state.scriptText}
              onChange={(e) => updateState({ scriptText: e.target.value })}
              rows={5}
              placeholder="Paste your narration, dialogue, or scene-by-scene script..."
              className="w-full px-3 py-2 text-xs bg-[#0B0D11] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-neutral-100 placeholder:text-neutral-600 resize-y leading-relaxed"
            />
          </div>

          {/* Voiceover & BGM Uploads */}
          <div className="space-y-2.5 pt-2 border-t border-[#262B38]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-neutral-300 flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5 text-amber-400" />
                <span>Voiceover Track</span>
              </span>
              <label className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer">
                <span>{state.voiceoverTrack ? 'Replace Audio' : 'Upload Audio'}</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadAudio(f, 'voiceover');
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {state.voiceoverTrack && (
              <div className="p-2.5 rounded bg-[#0B0D11] border border-[#262B38] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate text-neutral-200 max-w-44">
                    {state.voiceoverTrack.name}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-[11px] text-neutral-400">
                      {state.voiceoverTrack.duration.toFixed(1)}s
                    </span>
                    <button
                      type="button"
                      onClick={() => updateState({ voiceoverTrack: null })}
                      className="text-neutral-500 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={handleTranscribeVoiceover}
                  className="w-full py-1.5 px-2.5 rounded bg-[#1E2432] hover:bg-[#262E40] border border-[#323A4F] text-[11px] font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isTranscribing ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Transcribing Audio...</span>
                    </>
                  ) : (
                    <span>Transcribe Voiceover into Script</span>
                  )}
                </button>
              </div>
            )}

            {/* Background Music */}
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-medium text-neutral-300 flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-neutral-400" />
                <span>Background Music</span>
              </span>
              <label className="text-[11px] text-neutral-400 hover:text-white cursor-pointer">
                <span>{state.bgmTrack ? 'Replace Music' : 'Upload Music'}</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadAudio(f, 'bgm');
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {state.bgmTrack && (
              <div className="p-2.5 rounded bg-[#0B0D11] border border-[#262B38] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate text-neutral-300 max-w-48">{state.bgmTrack.name}</span>
                  <button
                    type="button"
                    onClick={() => updateState({ bgmTrack: null })}
                    className="text-neutral-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-neutral-400 shrink-0">Music Vol</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.bgmVolume}
                    onChange={(e) => updateState({ bgmVolume: Number(e.target.value) })}
                    className="flex-1 accent-amber-500 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-neutral-300 w-8 text-right">
                    {Math.round(state.bgmVolume * 100)}%
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Video Format, Duration, FPS */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#262B38]">
            <div className="col-span-3 space-y-1">
              <label className="text-xs font-medium text-neutral-300 block">Video Format</label>
              <div className="grid grid-cols-2 gap-1.5">
                {ASPECT_PRESETS.slice(0, 4).map((p) => {
                  const active = state.aspectPreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        updateState({
                          aspectPreset: p.id as AspectPresetId,
                          width: p.width,
                          height: p.height,
                        })
                      }
                      className={`px-2 py-1.5 rounded text-left border text-[11px] cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#1E2432] border-amber-500/70 text-white'
                          : 'bg-[#0B0D11] border-[#262B38] text-neutral-400 hover:text-white'
                      }`}
                    >
                      <div className="font-medium truncate">{p.label}</div>
                      <div className="font-mono text-[10px] text-neutral-500 tabular-nums">
                        {p.width}×{p.height}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="col-span-2 space-y-1">
              <label className="text-[11px] text-neutral-400 block">Target Duration (sec)</label>
              <input
                type="number"
                min={5}
                max={600}
                value={state.targetDurationSec}
                onChange={(e) => updateState({ targetDurationSec: Number(e.target.value) || 30 })}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0B0D11] border border-[#262B38] rounded text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-neutral-400 block">FPS</label>
              <select
                value={state.fps}
                onChange={(e) => updateState({ fps: Number(e.target.value) })}
                className="w-full px-2 py-1.5 text-xs font-mono bg-[#0B0D11] border border-[#262B38] rounded text-white"
              >
                <option value={12}>12</option>
                <option value={24}>24</option>
                <option value={30}>30</option>
                <option value={60}>60</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={isAnalyzing || !state.scriptText.trim()}
            onClick={handleAnalyzeScript}
            className="w-full py-2.5 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Breaking Down Script...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>Analyze Script & Create Scenes</span>
              </>
            )}
          </button>

          {/* Continuity Style Bible */}
          <div className="pt-3 border-t border-[#262B38] space-y-2.5">
            <h3 className="text-xs font-semibold text-white">Continuity Style Bible</h3>
            <p className="text-[11px] text-neutral-400">
              Locked across every scene generation so characters, outfits, and art style remain consistent.
            </p>
            <div className="space-y-2">
              <input
                type="text"
                value={state.styleBible.characters}
                onChange={(e) =>
                  updateState({
                    styleBible: { ...state.styleBible, characters: e.target.value },
                  })
                }
                placeholder="Characters (appearance, age, hair...)"
                className="w-full px-2.5 py-1.5 text-[11px] bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
              />
              <input
                type="text"
                value={state.styleBible.clothing}
                onChange={(e) =>
                  updateState({
                    styleBible: { ...state.styleBible, clothing: e.target.value },
                  })
                }
                placeholder="Clothing & accessories..."
                className="w-full px-2.5 py-1.5 text-[11px] bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
              />
              <input
                type="text"
                value={state.styleBible.locations}
                onChange={(e) =>
                  updateState({
                    styleBible: { ...state.styleBible, locations: e.target.value },
                  })
                }
                placeholder="Locations & lighting..."
                className="w-full px-2.5 py-1.5 text-[11px] bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
              />
              <input
                type="text"
                value={state.styleBible.visualStyle}
                onChange={(e) =>
                  updateState({
                    styleBible: { ...state.styleBible, visualStyle: e.target.value },
                  })
                }
                placeholder="Visual art style..."
                className="w-full px-2.5 py-1.5 text-[11px] bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
              />
            </div>
          </div>
        </aside>

        {/* CENTER WORKSPACE: Storyboard Grid OR Full Video Preview */}
        <main className="flex-1 bg-[#07080B] flex flex-col min-w-0 min-h-0">
          {/* Center Top Action Bar */}
          <div className="h-12 shrink-0 px-4 border-b border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-[#13161E] rounded border border-[#262B38]">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setCenterTab('storyboard');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  centerTab === 'storyboard'
                    ? 'bg-[#1E2432] text-white'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Storyboard ({state.scenes.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCenterTab('preview')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  centerTab === 'preview'
                    ? 'bg-[#1E2432] text-white'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Full Video Preview</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono tabular-nums text-neutral-400">
                {approvedScenes.length}/{state.scenes.length} approved · {totalDurationSec.toFixed(1)}s
              </span>

              {state.scenes.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={isGeneratingBatch}
                    onClick={handleGenerateAllPendingKeyframes}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1E2432] hover:bg-[#262E40] border border-[#323A4F] text-xs font-medium text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {isGeneratingBatch ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Generating Storyboard...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>Generate Keyframes</span>
                      </>
                    )}
                  </button>

                  {state.voiceoverTrack && (
                    <button
                      type="button"
                      onClick={handleMatchTimingToNarration}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#13161E] hover:bg-[#1C212E] border border-[#262B38] text-xs text-neutral-300 hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      <Activity className="w-3.5 h-3.5 text-amber-400" />
                      <span>Match Audio Timing</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Center Body */}
          {centerTab === 'storyboard' ? (
            <div className="flex-1 overflow-y-auto p-5">
              {state.scenes.length === 0 ? (
                <div className="h-full flex items-center justify-center">
                  <div className="max-w-md text-center space-y-3 p-6 rounded-lg bg-[#13161E] border border-[#262B38]">
                    <p className="text-sm font-semibold text-white">No Storyboard Scenes Yet</p>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      Paste a script or upload a voiceover on the left, then click{' '}
                      <strong className="text-neutral-200">Analyze Script &amp; Create Scenes</strong>{' '}
                      to generate your complete shot-by-shot breakdown.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {state.scenes.map((sc, idx) => {
                    const isSelected = sc.id === selectedScene?.id;
                    return (
                      <div
                        key={sc.id}
                        onClick={() => setSelectedSceneId(sc.id)}
                        className={`rounded-md bg-[#13161E] border transition-colors flex flex-col overflow-hidden cursor-pointer ${
                          isSelected
                            ? 'border-amber-500'
                            : sc.approved
                              ? 'border-emerald-700/70'
                              : 'border-[#262B38] hover:border-neutral-600'
                        }`}
                      >
                        {/* Thumbnail Box */}
                        <div className="aspect-video bg-[#0B0D11] relative flex items-center justify-center overflow-hidden border-b border-[#262B38]">
                          {sc.keyframeDataUrl ? (
                            <img
                              src={sc.keyframeDataUrl}
                              alt={sc.title}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <div className="text-center px-4 space-y-1.5">
                              {sc.keyframeStatus === 'generating' ? (
                                <>
                                  <Loader2 className="w-5 h-5 animate-spin text-amber-400 mx-auto" />
                                  <p className="text-[11px] text-neutral-400">Rendering keyframe...</p>
                                </>
                              ) : sc.keyframeStatus === 'error' ? (
                                <p className="text-[11px] text-red-400">
                                  {sc.keyframeError || 'Generation failed'}
                                </p>
                              ) : (
                                <p className="text-[11px] text-neutral-500">
                                  Keyframe not generated yet
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Scene Card Body */}
                        <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white truncate">
                                {String(idx + 1).padStart(2, '0')}. {sc.title}
                              </span>
                              <span className="font-mono text-[11px] tabular-nums text-neutral-400 shrink-0">
                                {sc.estimatedDurationSec}s
                              </span>
                            </div>

                            <div className="text-[11px] text-neutral-400 truncate">
                              {sc.cameraAngle} · {sc.approved ? 'Approved' : sc.keyframeDataUrl ? 'Needs Review' : 'Pending'}
                            </div>

                            <p className="text-[11px] text-neutral-300 line-clamp-2 leading-snug">
                              {sc.narrationText || sc.sceneDescription}
                            </p>
                          </div>

                          <div
                            className="pt-2 border-t border-[#262B38] flex items-center justify-between gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={sc.keyframeStatus === 'generating'}
                              onClick={() => generateSingleSceneKeyframe(sc.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B0D11] hover:bg-[#1E2432] border border-[#262B38] text-[11px] text-neutral-300 hover:text-white disabled:opacity-40 cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>{sc.keyframeDataUrl ? 'Regenerate' : 'Generate'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={!sc.keyframeDataUrl}
                              onClick={() => updateScene(sc.id, { approved: !sc.approved })}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium border cursor-pointer disabled:opacity-40 ${
                                sc.approved
                                  ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                                  : 'bg-[#0B0D11] border-[#262B38] text-neutral-300 hover:text-white'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{sc.approved ? 'Approved' : 'Approve'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Add Scene Tile */}
                  <button
                    type="button"
                    onClick={handleAddScene}
                    className="min-h-56 rounded-md border border-dashed border-[#2E3444] hover:border-amber-500/60 bg-[#0E1117] flex flex-col items-center justify-center gap-2 text-xs text-neutral-400 hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-5 h-5" />
                    <span>Add New Scene</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Full Video Preview Stage */
            <div className="flex-1 flex flex-col min-h-0">
              <div
                ref={previewContainerRef}
                className="flex-1 flex items-center justify-center p-4 min-h-0 overflow-hidden"
              >
                {previewScenes.length === 0 ? (
                  <div className="text-center max-w-sm p-6 rounded bg-[#13161E] border border-[#262B38] space-y-2">
                    <p className="text-sm font-medium text-white">No Keyframes to Preview</p>
                    <p className="text-xs text-neutral-400">
                      Generate keyframes in the Storyboard tab first to preview the animated video.
                    </p>
                  </div>
                ) : (
                  <div
                    className="relative rounded-md border border-[#2E3444] bg-[#0B0D11] overflow-hidden shadow-2xl"
                    style={{ width: previewBox.w, height: previewBox.h }}
                  >
                    <canvas
                      ref={previewCanvasRef}
                      width={state.width}
                      height={state.height}
                      className="w-full h-full block"
                    />
                    {showCaptions && activeNarration && (
                      <div className="absolute bottom-4 left-4 right-4 px-3 py-2 rounded bg-black/75 text-center text-xs text-white leading-snug pointer-events-none">
                        {activeNarration}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Preview Transport */}
              <div className="h-12 shrink-0 px-4 border-t border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={previewScenes.length === 0}
                    onClick={() => setIsPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isPlaying ? 'Pause' : 'Play Full Video'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={previewScenes.length === 0}
                    onClick={() => {
                      setIsPlaying(false);
                      setPlayTimeSec(0);
                    }}
                    className="p-2 rounded bg-[#13161E] border border-[#262B38] text-neutral-300 hover:text-white cursor-pointer"
                    aria-label="Restart preview"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <label className="flex items-center gap-1.5 text-xs text-neutral-400 ml-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCaptions}
                      onChange={(e) => setShowCaptions(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>Show Script Captions</span>
                  </label>
                </div>

                <div className="flex-1 max-w-md flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, previewDurationSec)}
                    step={0.1}
                    value={playTimeSec}
                    onChange={(e) => {
                      setIsPlaying(false);
                      setPlayTimeSec(Number(e.target.value));
                    }}
                    className="flex-1 accent-amber-500 cursor-pointer"
                  />
                  <span className="font-mono text-xs tabular-nums text-neutral-300 shrink-0">
                    {formatSec(playTimeSec)} / {formatSec(previewDurationSec)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* RIGHT COLUMN: 4. Scene Review, Editing & 5. Per-Scene Animation */}
        <aside className="w-80 shrink-0 bg-[#13161E] border-l border-[#262B38] flex flex-col min-h-0 overflow-y-auto">
          {!selectedScene ? (
            <div className="flex-1 flex items-center justify-center p-5 text-center text-xs text-neutral-500">
              Select a scene card to edit its visual prompt, animation motion, timing, and approval status.
            </div>
          ) : (
            <div className="p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#262B38]">
                <h3 className="text-sm font-semibold text-white truncate">{selectedScene.title}</h3>
                <button
                  type="button"
                  disabled={!selectedScene.keyframeDataUrl}
                  onClick={() => updateScene(selectedScene.id, { approved: !selectedScene.approved })}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border cursor-pointer disabled:opacity-40 shrink-0 ${
                    selectedScene.approved
                      ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                      : 'bg-[#0B0D11] border-[#262B38] text-neutral-300 hover:text-white'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{selectedScene.approved ? 'Approved' : 'Approve Scene'}</span>
                </button>
              </div>

              {/* Keyframe Preview & Regenerate */}
              <div className="space-y-2">
                <div className="aspect-video rounded bg-[#0B0D11] border border-[#262B38] overflow-hidden flex items-center justify-center">
                  {selectedScene.keyframeDataUrl ? (
                    <img
                      src={selectedScene.keyframeDataUrl}
                      alt={selectedScene.title}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-neutral-500">No keyframe generated</span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={selectedScene.keyframeStatus === 'generating'}
                    onClick={() => generateSingleSceneKeyframe(selectedScene.id)}
                    className="py-2 px-2.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {selectedScene.keyframeStatus === 'generating' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Rendering...</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{selectedScene.keyframeDataUrl ? 'Regenerate' : 'Generate'}</span>
                      </>
                    )}
                  </button>

                  <label className="py-2 px-2.5 rounded bg-[#0B0D11] hover:bg-[#1B202C] border border-[#262B38] text-xs text-neutral-300 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Art</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const reader = new FileReader();
                        reader.onload = async () => {
                          const fitted = await fitImageToCanvasDataUrl(
                            String(reader.result),
                            state.width,
                            state.height,
                          );
                          updateScene(selectedScene.id, {
                            keyframeDataUrl: fitted,
                            keyframeStatus: 'ready',
                          });
                        };
                        reader.readAsDataURL(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {/* Editable Prompts & Narration */}
              <div className="space-y-2.5 pt-2 border-t border-[#262B38]">
                <div>
                  <label className="text-[11px] text-neutral-400 block mb-1">Scene Title</label>
                  <input
                    type="text"
                    value={selectedScene.title}
                    onChange={(e) => updateScene(selectedScene.id, { title: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400 block mb-1">Visual Prompt</label>
                  <textarea
                    rows={3}
                    value={selectedScene.visualPrompt}
                    onChange={(e) => updateScene(selectedScene.id, { visualPrompt: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200 resize-y"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400 block mb-1">Narration / Dialogue</label>
                  <textarea
                    rows={2}
                    value={selectedScene.narrationText}
                    onChange={(e) => updateScene(selectedScene.id, { narrationText: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200 resize-y"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Camera Angle</label>
                    <input
                      type="text"
                      value={selectedScene.cameraAngle}
                      onChange={(e) => updateScene(selectedScene.id, { cameraAngle: e.target.value })}
                      className="w-full px-2 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Duration (sec)</label>
                    <input
                      type="number"
                      min={0.5}
                      max={60}
                      step={0.5}
                      value={selectedScene.estimatedDurationSec}
                      onChange={(e) =>
                        updateScene(selectedScene.id, {
                          estimatedDurationSec: Math.max(0.5, Number(e.target.value) || 1),
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-[#0B0D11] border border-[#262B38] rounded text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Per-Scene Software Animation Controls */}
              <div className="space-y-2.5 pt-2 border-t border-[#262B38]">
                <h4 className="text-xs font-semibold text-white">Scene Animation</h4>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Camera Motion</label>
                    <select
                      value={selectedScene.cameraMotion}
                      onChange={(e) =>
                        updateScene(selectedScene.id, {
                          cameraMotion: e.target.value as CameraMotionType,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                    >
                      <option value="static">Static</option>
                      <option value="ken-burns-in">Zoom In</option>
                      <option value="ken-burns-out">Zoom Out</option>
                      <option value="pan-left">Pan Left</option>
                      <option value="pan-right">Pan Right</option>
                      <option value="tilt-up">Tilt Up</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Subject Motion</label>
                    <select
                      value={selectedScene.characterMotion}
                      onChange={(e) =>
                        updateScene(selectedScene.id, {
                          characterMotion: e.target.value as CharacterMotionType,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                    >
                      <option value="none">None</option>
                      <option value="gentle-bob">Gentle Bob</option>
                      <option value="drift-forward">Drift Forward</option>
                      <option value="pulse-focus">Pulse Focus</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Transition</label>
                    <select
                      value={selectedScene.transition}
                      onChange={(e) =>
                        updateScene(selectedScene.id, {
                          transition: e.target.value as FrameTransition,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                    >
                      <option value="cut">Hard Cut</option>
                      <option value="crossfade">Crossfade</option>
                      <option value="slide-left">Slide Left</option>
                      <option value="slide-up">Slide Up</option>
                      <option value="zoom-in">Zoom Push</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] text-neutral-400 block mb-1">Easing</label>
                    <select
                      value={selectedScene.easing}
                      onChange={(e) =>
                        updateScene(selectedScene.id, {
                          easing: e.target.value as EasingCurve,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                    >
                      <option value="ease-in-out">Ease In-Out</option>
                      <option value="ease-out">Ease Out</option>
                      <option value="ease-in">Ease In</option>
                      <option value="linear">Linear</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#262B38] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => handleDeleteScene(selectedScene.id)}
                  className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Scene</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM CONTINUOUS TIMELINE & EXPLICIT EXPORT BAR */}
      <section className="h-48 shrink-0 bg-[#13161E] border-t border-[#262B38] flex flex-col">
        <div className="h-10 shrink-0 px-4 border-b border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs min-w-0">
            <span className="font-semibold text-white shrink-0">Full Video Timeline</span>
            <span className="font-mono tabular-nums text-neutral-400 truncate">
              {approvedScenes.length} approved · {totalDurationSec.toFixed(1)}s · {state.width}×{state.height} @ {state.fps} FPS
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {exportProgress && isExporting && (
              <span className="text-xs font-mono tabular-nums text-amber-400">
                {exportProgress.detail} ({exportProgress.percent}%)
              </span>
            )}
            {exportResult && !isExporting && (
              <span className="text-xs text-emerald-400">
                {exportResult.filename} ({exportResult.audioStatusLabel})
                {exportResult.note ? ` — ${exportResult.note}` : ''}
              </span>
            )}

            {mp4AudioBlocked && (
              <div className="flex items-center gap-2 px-2 py-1 rounded bg-amber-950/60 border border-amber-700/60 text-[11px] text-amber-200">
                <span>Browser lacks AAC MP4 audio encoder.</span>
                <button
                  type="button"
                  onClick={() => {
                    setExportFormat('webm');
                    setErrorMsg(null);
                  }}
                  className="underline font-semibold text-amber-300 hover:text-white cursor-pointer"
                >
                  Use WebM (with Audio)
                </button>
                <label className="flex items-center gap-1 cursor-pointer text-amber-200/80">
                  <input
                    type="checkbox"
                    checked={allowSilentMp4}
                    onChange={(e) => setAllowSilentMp4(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>Silent MP4</span>
                </label>
              </div>
            )}

            <button
              type="button"
              disabled={approvedScenes.length === 0}
              onClick={handleSendApprovedToStudio}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1A1E29] hover:bg-[#232938] border border-[#2D3446] text-xs font-medium text-neutral-200 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <ArrowRightToLine className="w-3.5 h-3.5" />
              <span>Send to Studio Editor</span>
            </button>

            <select
              disabled={isExporting}
              value={exportFormat}
              onChange={(e) => {
                setExportFormat(e.target.value as 'mp4' | 'webm');
                setExportResult(null);
                setErrorMsg(null);
              }}
              className="px-2 py-1.5 text-xs font-mono bg-[#0B0D11] border border-[#262B38] rounded text-white"
            >
              <option value="mp4">MP4</option>
              <option value="webm">WebM</option>
            </select>

            <button
              type="button"
              disabled={
                isExporting ||
                approvedScenes.length === 0 ||
                (mp4AudioBlocked && !allowSilentMp4)
              }
              onClick={handleExportFullVideoClick}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Rendering...' : 'Export Approved Video'}</span>
            </button>
          </div>
        </div>

        {/* Continuous Proportional Scene Strip + Voiceover & Background Music Waveforms */}
        <div className="flex-1 overflow-x-auto overflow-y-hidden px-4 py-2 flex flex-col justify-center gap-1.5">
          <div className="flex items-center gap-1.5 min-w-full">
            {state.scenes.map((sc, idx) => {
              const isSelected = sc.id === selectedScene?.id;
              const minWidthPx = Math.max(110, Math.round(sc.estimatedDurationSec * 28));
              return (
                <div
                  key={sc.id}
                  onClick={() => setSelectedSceneId(sc.id)}
                  style={{ width: `${minWidthPx}px` }}
                  className={`shrink-0 h-14 rounded border px-2 py-1.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#1E2432] border-amber-500'
                      : sc.approved
                        ? 'bg-[#0F1B17] border-emerald-700/60'
                        : 'bg-[#0B0D11] border-[#262B38] hover:border-neutral-600'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-white truncate">
                      {String(idx + 1).padStart(2, '0')}. {sc.title}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-neutral-400">
                      {sc.estimatedDurationSec}s · {sc.cameraMotion}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleReorderScene(idx, -1)}
                      className="p-0.5 text-neutral-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      aria-label="Move scene earlier"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === state.scenes.length - 1}
                      onClick={() => handleReorderScene(idx, 1)}
                      className="p-0.5 text-neutral-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      aria-label="Move scene later"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {state.voiceoverTrack && (
            <div className="h-6 shrink-0 rounded bg-[#0B0D11] border border-amber-900/50 px-2 flex items-center gap-2">
              <span className="text-[10px] font-mono font-semibold text-amber-400 shrink-0 w-7">
                VO
              </span>
              <span className="text-[10px] text-neutral-400 truncate max-w-28 shrink-0">
                {state.voiceoverTrack.name}
              </span>
              <div className="flex-1 h-4 flex items-center gap-[1px]">
                {state.voiceoverTrack.peaks.map((pk, idx) => (
                  <div
                    key={idx}
                    className="flex-1 bg-amber-500/55 rounded-xs"
                    style={{ height: `${Math.max(15, Math.round(pk * 100))}%` }}
                  />
                ))}
              </div>
              <span className="text-[10px] font-mono tabular-nums text-neutral-400 shrink-0">
                {state.voiceoverTrack.duration.toFixed(1)}s
              </span>
            </div>
          )}

          {state.bgmTrack && (
            <div className="h-6 shrink-0 rounded bg-[#0B0D11] border border-sky-900/50 px-2 flex items-center gap-2">
              <span className="text-[10px] font-mono font-semibold text-sky-400 shrink-0 w-7">
                BGM
              </span>
              <span className="text-[10px] text-neutral-400 truncate max-w-28 shrink-0">
                {state.bgmTrack.name}
              </span>
              <div className="flex-1 h-4 flex items-center gap-[1px]">
                {state.bgmTrack.peaks.map((pk, idx) => (
                  <div
                    key={idx}
                    className="flex-1 bg-sky-400/50 rounded-xs"
                    style={{ height: `${Math.max(12, Math.round(pk * 100))}%` }}
                  />
                ))}
              </div>
              <span className="text-[10px] font-mono tabular-nums text-sky-300/80 shrink-0">
                {Math.round(state.bgmVolume * 100)}% vol · {state.bgmTrack.duration.toFixed(1)}s
                {state.bgmTrack.duration < totalDurationSec ? ' (loop)' : ''}
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
