import React, { useEffect, useState } from 'react';
import {
  X,
  Download,
  Film,
  FileImage,
  Archive,
  AlertCircle,
  CheckCircle2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ExportFormat, FullVideoProjectState, StudioProject } from '../types/studio';
import {
  computeTotalDurationSec,
  detectExportAudioCapabilities,
  ExportCapabilities,
  exportFullVideo,
  exportProject,
  ExportProgress,
  ExportResult,
} from '../utils/exportEngine';

interface ExportModalProps {
  isOpen: boolean;
  project: StudioProject;
  isFullVideoMode?: boolean;
  fullVideo?: FullVideoProjectState;
  onClose: () => void;
}

const FORMAT_CARDS: Array<{
  id: ExportFormat;
  title: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'mp4',
    title: 'MP4 Video (H.264)',
    desc: 'Universal social media format for Reels, TikTok, Shorts',
    icon: <Film className="w-4 h-4" />,
  },
  {
    id: 'webm',
    title: 'WebM Video (VP9)',
    desc: 'High-efficiency web video with full mixed audio track support',
    icon: <Film className="w-4 h-4" />,
  },
  {
    id: 'gif',
    title: 'Animated GIF',
    desc: 'Auto-looping animated sticker or social post preview',
    icon: <FileImage className="w-4 h-4" />,
  },
  {
    id: 'png-zip',
    title: 'PNG Frame Sequence (ZIP)',
    desc: 'Lossless numbered PNG frames + timing manifest JSON',
    icon: <Archive className="w-4 h-4" />,
  },
];

const STANDARD_FPS_OPTIONS = [6, 12, 15, 24, 30, 60];

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  project,
  isFullVideoMode = false,
  fullVideo,
  onClose,
}) => {
  const hasFullVideoAudio = Boolean(fullVideo?.voiceoverTrack?.dataUrl || fullVideo?.bgmTrack?.dataUrl);
  const hasStudioAudio = Boolean(project.audioTrack?.dataUrl);
  const workspaceHasAudio = isFullVideoMode ? hasFullVideoAudio : hasStudioAudio;
  const activeFps = isFullVideoMode && fullVideo ? fullVideo.fps : project.fps;
  const activeW = isFullVideoMode && fullVideo ? fullVideo.width : project.width;
  const activeH = isFullVideoMode && fullVideo ? fullVideo.height : project.height;

  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [fps, setFps] = useState<number>(activeFps);
  const [scale, setScale] = useState<number>(1);
  const [includeAudio, setIncludeAudio] = useState<boolean>(workspaceHasAudio);
  const [allowSilentMp4, setAllowSilentMp4] = useState<boolean>(false);
  const [capabilities, setCapabilities] = useState<ExportCapabilities | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Synchronize workspace state whenever switching modes, changing workspace FPS/audio, or reopening.
  useEffect(() => {
    if (!isOpen) return;
    setFps(activeFps);
    setFormat((prev) => {
      if (isFullVideoMode && prev !== 'mp4' && prev !== 'webm') {
        return 'mp4';
      }
      return prev;
    });
    setIncludeAudio(workspaceHasAudio);
    setAllowSilentMp4(false);
    setProgress(null);
    setResult(null);
    setError(null);
  }, [isOpen, isFullVideoMode, activeFps, workspaceHasAudio]);

  // Detect WebCodecs AudioEncoder & VideoEncoder capabilities when modal is open.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    detectExportAudioCapabilities(Math.round(activeW * scale), Math.round(activeH * scale), fps)
      .then((caps) => {
        if (!cancelled) setCapabilities(caps);
      })
      .catch(() => {
        if (!cancelled) setCapabilities(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeW, activeH, scale, fps]);

  if (!isOpen) return null;

  const approvedScenes = fullVideo?.scenes.filter((s) => s.approved && s.keyframeDataUrl) ?? [];
  const estDuration =
    isFullVideoMode && fullVideo
      ? approvedScenes.reduce((acc, s) => acc + Math.max(0.2, s.estimatedDurationSec), 0)
      : computeTotalDurationSec(project, fps);
  const outW = Math.round(activeW * scale);
  const outH = Math.round(activeH * scale);

  const fpsOptions = STANDARD_FPS_OPTIONS.includes(fps)
    ? STANDARD_FPS_OPTIONS
    : [...STANDARD_FPS_OPTIONS, fps].sort((a, b) => a - b);

  const mp4AudioBlocked =
    format === 'mp4' &&
    workspaceHasAudio &&
    includeAudio &&
    capabilities !== null &&
    !capabilities.aacSupported;

  const triggerDownload = (res: ExportResult) => {
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleStartExport = async () => {
    setIsExporting(true);
    setError(null);
    setResult(null);
    try {
      let res: ExportResult;
      if (isFullVideoMode && fullVideo) {
        const fvFormat = format === 'webm' ? 'webm' : 'mp4';
        res = await exportFullVideo(
          { ...fullVideo, fps },
          {
            format: fvFormat,
            scale,
            filenameBase: `${project.name}-full-video`,
            includeAudio,
            allowSilentMp4,
          },
          setProgress,
        );
      } else {
        res = await exportProject(
          project,
          {
            format,
            fps,
            scale,
            includeAudio: includeAudio && Boolean(project.audioTrack),
            allowSilentMp4,
          },
          setProgress,
        );
      }
      setResult(res);
      triggerDownload(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-lg bg-[#13161E] border border-[#262B38] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#262B38] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              {isFullVideoMode ? 'Export Full Video' : 'Export Animation'}
            </h2>
            <p className="text-xs text-neutral-400 font-mono tabular-nums mt-0.5">
              {isFullVideoMode
                ? `${approvedScenes.length} approved scenes · ${estDuration.toFixed(1)}s · ${outW}×${outH}px @ ${fps} FPS`
                : `${project.frames.length} frames · ${estDuration.toFixed(2)}s · ${outW}×${outH}px @ ${fps} FPS`}
            </p>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export modal"
            className="text-neutral-400 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Format Picker */}
          <div className="grid grid-cols-2 gap-2.5">
            {(isFullVideoMode ? FORMAT_CARDS.slice(0, 2) : FORMAT_CARDS).map((card) => {
              const active = format === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={isExporting}
                  onClick={() => {
                    setFormat(card.id);
                    setResult(null);
                    setError(null);
                  }}
                  className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1E2432] border-amber-500/70'
                      : 'bg-[#0B0D11] border-[#262B38] hover:border-neutral-600'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <span className={active ? 'text-amber-400' : 'text-neutral-400'}>
                      {card.icon}
                    </span>
                    <span>{card.title}</span>
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-1 leading-snug">{card.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Export Settings */}
          <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#262B38]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-neutral-300 block">
                Export Frame Rate (FPS)
              </label>
              <select
                disabled={isExporting}
                value={fps}
                onChange={(e) => setFps(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0D11] border border-[#262B38] rounded text-white"
              >
                {fpsOptions.map((v) => (
                  <option key={v} value={v}>
                    {v} FPS
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-neutral-300 block">
                Resolution Scale
              </label>
              <select
                disabled={isExporting}
                value={scale}
                onChange={(e) => setScale(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-white"
              >
                <option value={1}>100% ({activeW}×{activeH})</option>
                <option value={0.75}>
                  75% ({Math.round(activeW * 0.75)}×{Math.round(activeH * 0.75)})
                </option>
                <option value={0.5}>
                  50% ({Math.round(activeW * 0.5)}×{Math.round(activeH * 0.5)})
                </option>
              </select>
            </div>
          </div>

          {/* Audio Inclusion & AAC WebCodecs Check */}
          {workspaceHasAudio && (format === 'webm' || format === 'mp4') && (
            <div className="space-y-2.5 pt-2 border-t border-[#262B38]">
              <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAudio}
                  disabled={isExporting}
                  onChange={(e) => {
                    setIncludeAudio(e.target.checked);
                    setError(null);
                  }}
                  className="accent-amber-500 rounded"
                />
                <span>
                  {isFullVideoMode
                    ? `Include mixed audio (${[
                        fullVideo?.voiceoverTrack ? 'Voiceover' : null,
                        fullVideo?.bgmTrack ? 'Background Music' : null,
                      ]
                        .filter(Boolean)
                        .join(' + ')})`
                    : `Include attached audio track (${project.audioTrack?.name})`}
                </span>
              </label>

              {mp4AudioBlocked && (
                <div className="p-3 rounded bg-amber-950/40 border border-amber-700/60 text-xs text-amber-100 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-medium text-amber-200">
                        Browser AAC encoder unavailable for MP4
                      </p>
                      <p className="text-[11px] text-amber-200/80 leading-relaxed">
                        Your browser does not expose WebCodecs AAC (mp4a.40.2) audio encoding. Switch to WebM to keep your mixed audio, or opt in below to export a Video-Only MP4.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => {
                        setFormat('webm');
                        setError(null);
                        setResult(null);
                      }}
                      className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-[11px] cursor-pointer"
                    >
                      Switch to WebM (with Audio)
                    </button>
                    <label className="flex items-center gap-1.5 text-[11px] text-amber-200/90 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowSilentMp4}
                        disabled={isExporting}
                        onChange={(e) => {
                          setAllowSilentMp4(e.target.checked);
                          setError(null);
                        }}
                        className="accent-amber-500 rounded"
                      />
                      <span>Allow Video-Only MP4</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Progress & Feedback */}
          {progress && (isExporting || result) && (
            <div className="p-3 rounded bg-[#0B0D11] border border-[#262B38] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">{progress.detail}</span>
                <span className="font-mono tabular-nums text-amber-400">{progress.percent}%</span>
              </div>
              <div className="h-1.5 w-full rounded bg-[#1A1E29] overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {result && (
            <div className="p-3 rounded bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Exported {result.filename} ({(result.blob.size / 1024).toFixed(0)} KB)
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono ${
                    result.hasAudio
                      ? 'bg-emerald-900/60 text-emerald-200 border border-emerald-700/60'
                      : 'bg-neutral-800 text-neutral-300 border border-neutral-700'
                  }`}
                >
                  {result.hasAudio ? (
                    <Volume2 className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <VolumeX className="w-3 h-3 text-neutral-400" />
                  )}
                  <span>{result.audioStatusLabel}</span>
                </span>
              </div>
              <div className="flex items-center justify-between">
                {result.note ? (
                  <p className="text-[11px] text-emerald-300/80">{result.note}</p>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => triggerDownload(result)}
                  className="underline text-emerald-300 hover:text-white cursor-pointer shrink-0 ml-2"
                >
                  Download Again
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded bg-red-950/50 border border-red-800/70 text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-[#262B38] bg-[#0E1117] flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="px-4 py-2 rounded text-xs font-medium text-neutral-400 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={
              isExporting ||
              (isFullVideoMode ? approvedScenes.length === 0 : project.frames.length === 0) ||
              (mp4AudioBlocked && !allowSilentMp4)
            }
            onClick={handleStartExport}
            className="inline-flex items-center gap-2 px-5 py-2 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-neutral-950 font-semibold text-xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExporting ? 'Rendering...' : 'Render & Download'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
