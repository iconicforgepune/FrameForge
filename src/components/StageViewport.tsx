import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat,
  Layers,
  Grid,
  Smartphone,
  PenTool,
} from 'lucide-react';
import {
  DrawingSettings,
  OnionSkinConfig,
  StudioFrame,
} from '../types/studio';
import { drawTransitionComposite, loadImageElement } from '../utils/canvasEngine';

interface StageViewportProps {
  frames: StudioFrame[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  width: number;
  height: number;
  fps: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  loopPlayback: boolean;
  onToggleLoop: () => void;
  isSketchMode: boolean;
  onRequestSketchMode: () => void;
  drawingSettings: DrawingSettings;
  onionSkin: OnionSkinConfig;
  onUpdateOnionSkin: (next: OnionSkinConfig) => void;
  onCommitFrameImage: (frameId: string, newDataUrl: string) => void;
  audioDataUrl: string | null;
  onPlaybackTimeUpdate: (timeSec: number) => void;
}

function formatTimecode(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export const StageViewport: React.FC<StageViewportProps> = ({
  frames,
  selectedIndex,
  onSelectIndex,
  width,
  height,
  fps,
  isPlaying,
  onTogglePlay,
  loopPlayback,
  onToggleLoop,
  isSketchMode,
  onRequestSketchMode,
  drawingSettings,
  onionSkin,
  onUpdateOnionSkin,
  onCommitFrameImage,
  audioDataUrl,
  onPlaybackTimeUpdate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewOverlayRef = useRef<HTMLCanvasElement>(null);

  const [showGrid, setShowGrid] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [stageBox, setStageBox] = useState({ w: 340, h: 520 });
  const [elapsedSec, setElapsedSec] = useState(0);

  // Drawing pointer state
  const isDrawingRef = useRef(false);
  const startPtRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastPtRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const snapshotRef = useRef<ImageData | null>(null);

  const activeFrame = frames[selectedIndex] ?? null;
  const prevFrame = selectedIndex > 0 ? frames[selectedIndex - 1] : null;
  const nextFrame = selectedIndex < frames.length - 1 ? frames[selectedIndex + 1] : null;

  const totalDurationSec = frames.reduce(
    (sum, f) => sum + (1 / Math.max(1, fps)) * f.durationMultiplier,
    0,
  );

  // Responsive stage fitting
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const padW = 48;
      const padH = 48;
      const availW = Math.max(200, el.clientWidth - padW);
      const availH = Math.max(200, el.clientHeight - padH);
      const ratio = width / Math.max(1, height);
      let fitW = availW;
      let fitH = fitW / ratio;
      if (fitH > availH) {
        fitH = availH;
        fitW = fitH * ratio;
      }
      setStageBox({ w: Math.round(fitW), h: Math.round(fitH) });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [width, height]);

  // Draw active static frame onto display canvas when paused
  useEffect(() => {
    if (isPlaying) return;
    const canvas = displayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!activeFrame) {
      ctx.fillStyle = '#13161E';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    let cancelled = false;
    loadImageElement(activeFrame.imageDataUrl)
      .then((img) => {
        if (cancelled) return;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
      })
      .catch(() => {});

    // Sync elapsed time to selected frame start
    const timeAtFrame = frames
      .slice(0, selectedIndex)
      .reduce((acc, f) => acc + (1 / Math.max(1, fps)) * f.durationMultiplier, 0);
    setElapsedSec(timeAtFrame);
    onPlaybackTimeUpdate(timeAtFrame);

    return () => {
      cancelled = true;
    };
  }, [activeFrame?.imageDataUrl, activeFrame?.id, isPlaying, width, height, selectedIndex, fps]);

  // Live playback loop with transitions + audio sync
  useEffect(() => {
    if (!isPlaying || frames.length === 0) return;

    let rafId = 0;
    let cancelled = false;
    let audioEl: HTMLAudioElement | null = null;

    const runPlayback = async () => {
      const loaded = await Promise.all(
        frames.map((f) => loadImageElement(f.imageDataUrl)),
      );
      if (cancelled) return;

      const frameWindows: Array<{ start: number; end: number; idx: number }> = [];
      let cursor = 0;
      for (let i = 0; i < frames.length; i++) {
        const dur = (1 / Math.max(1, fps)) * frames[i].durationMultiplier;
        frameWindows.push({ start: cursor, end: cursor + dur, idx: i });
        cursor += dur;
      }
      const totalDur = Math.max(0.05, cursor);

      if (audioDataUrl) {
        audioEl = new Audio(audioDataUrl);
        audioEl.loop = loopPlayback;
        audioEl.play().catch(() => {});
      }

      const startTime = performance.now();
      let lastLoopCount = 0;

      const tick = (now: number) => {
        if (cancelled) return;
        const elapsed = (now - startTime) / 1000;
        const loopCount = Math.floor(elapsed / totalDur);

        if (!loopPlayback && elapsed >= totalDur) {
          onPlaybackTimeUpdate(totalDur);
          setElapsedSec(totalDur);
          onTogglePlay();
          return;
        }

        if (audioEl && loopPlayback && loopCount > lastLoopCount) {
          lastLoopCount = loopCount;
          audioEl.currentTime = 0;
          audioEl.play().catch(() => {});
        }

        const tSec = loopPlayback ? elapsed % totalDur : Math.min(elapsed, totalDur);
        setElapsedSec(tSec);
        onPlaybackTimeUpdate(tSec);

        const win =
          frameWindows.find((w) => tSec >= w.start && tSec < w.end) ??
          frameWindows[frameWindows.length - 1];

        const frame = frames[win.idx];
        const winDur = Math.max(0.001, win.end - win.start);
        const localProgress = (tSec - win.start) / winDur;

        // Hold for first 55%, transition during last 45% if not cut
        const hasTrans = frame.transition !== 'cut' && win.idx < frames.length - 1;
        const transProgress = hasTrans && localProgress > 0.55
          ? (localProgress - 0.55) / 0.45
          : 0;

        const canvas = displayCanvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (ctx) {
          drawTransitionComposite(
            ctx,
            loaded[win.idx],
            hasTrans ? loaded[win.idx + 1] : null,
            transProgress,
            frame.transition,
            frame.easing,
            width,
            height,
          );
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    };

    runPlayback();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (audioEl) {
        audioEl.pause();
        audioEl.src = '';
      }
    };
  }, [isPlaying, frames, fps, loopPlayback, width, height, audioDataUrl]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * width,
      y: ((e.clientY - rect.top) / rect.height) * height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPlaying || !activeFrame) return;
    if (!isSketchMode) {
      onRequestSketchMode();
    }

    const canvas = displayCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);

    if (drawingSettings.tool === 'fill') {
      ctx.fillStyle = drawingSettings.color;
      ctx.fillRect(0, 0, width, height);
      onCommitFrameImage(activeFrame.id, canvas.toDataURL('image/png'));
      return;
    }

    if (drawingSettings.tool === 'text') {
      const label = drawingSettings.textValue.trim() || 'Text';
      ctx.save();
      ctx.fillStyle = drawingSettings.color;
      ctx.font = `700 ${drawingSettings.fontSize}px Outfit, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pt.x, pt.y);
      ctx.restore();
      onCommitFrameImage(activeFrame.id, canvas.toDataURL('image/png'));
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    startPtRef.current = pt;
    lastPtRef.current = pt;
    snapshotRef.current = ctx.getImageData(0, 0, width, height);

    if (drawingSettings.tool === 'brush' || drawingSettings.tool === 'eraser') {
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, drawingSettings.strokeWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = drawingSettings.tool === 'eraser' ? '#13161E' : drawingSettings.color;
      ctx.fill();
      ctx.restore();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || isPlaying) return;
    const canvas = displayCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    const previewCtx = previewOverlayRef.current?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);

    if (drawingSettings.tool === 'brush' || drawingSettings.tool === 'eraser') {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = drawingSettings.strokeWidth;
      ctx.strokeStyle = drawingSettings.tool === 'eraser' ? '#13161E' : drawingSettings.color;
      ctx.beginPath();
      ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      ctx.restore();
      lastPtRef.current = pt;
      return;
    }

    // Shape live preview on overlay canvas
    if (previewCtx) {
      previewCtx.clearRect(0, 0, width, height);
      previewCtx.save();
      previewCtx.strokeStyle = drawingSettings.color;
      previewCtx.lineWidth = drawingSettings.strokeWidth;
      previewCtx.lineCap = 'round';
      const sx = startPtRef.current.x;
      const sy = startPtRef.current.y;

      if (drawingSettings.tool === 'line') {
        previewCtx.beginPath();
        previewCtx.moveTo(sx, sy);
        previewCtx.lineTo(pt.x, pt.y);
        previewCtx.stroke();
      } else if (drawingSettings.tool === 'rect') {
        previewCtx.strokeRect(sx, sy, pt.x - sx, pt.y - sy);
      } else if (drawingSettings.tool === 'circle') {
        const radius = Math.hypot(pt.x - sx, pt.y - sy);
        previewCtx.beginPath();
        previewCtx.arc(sx, sy, radius, 0, Math.PI * 2);
        previewCtx.stroke();
      }
      previewCtx.restore();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeFrame) return;
    isDrawingRef.current = false;

    const canvas = displayCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    const previewCtx = previewOverlayRef.current?.getContext('2d');
    if (!canvas || !ctx) return;

    const pt = getCanvasPoint(e);
    if (previewCtx) previewCtx.clearRect(0, 0, width, height);

    if (drawingSettings.tool === 'line' || drawingSettings.tool === 'rect' || drawingSettings.tool === 'circle') {
      ctx.save();
      ctx.strokeStyle = drawingSettings.color;
      ctx.lineWidth = drawingSettings.strokeWidth;
      ctx.lineCap = 'round';
      const sx = startPtRef.current.x;
      const sy = startPtRef.current.y;

      if (drawingSettings.tool === 'line') {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      } else if (drawingSettings.tool === 'rect') {
        ctx.strokeRect(sx, sy, pt.x - sx, pt.y - sy);
      } else if (drawingSettings.tool === 'circle') {
        const radius = Math.hypot(pt.x - sx, pt.y - sy);
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    onCommitFrameImage(activeFrame.id, canvas.toDataURL('image/png'));
  };

  return (
    <main className="flex-1 bg-[#07080B] flex flex-col min-w-0 min-h-0">
      {/* Stage Utility Bar */}
      <div className="h-11 shrink-0 px-4 border-b border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-xs text-neutral-400">
          <span className="font-mono tabular-nums text-neutral-300">
            {width} × {height}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{fps} FPS</span>
          {activeFrame && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-44 text-neutral-300">{activeFrame.title}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Onion Skin Controls */}
          <div className="flex items-center gap-2 px-2 py-1 rounded bg-[#13161E] border border-[#262B38]">
            <button
              type="button"
              onClick={() =>
                onUpdateOnionSkin({ ...onionSkin, enabled: !onionSkin.enabled })
              }
              className={`inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                onionSkin.enabled ? 'text-amber-400' : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Onion Skin</span>
            </button>
            {onionSkin.enabled && (
              <input
                type="range"
                min={0.1}
                max={0.7}
                step={0.05}
                value={onionSkin.opacity}
                onChange={(e) =>
                  onUpdateOnionSkin({ ...onionSkin, opacity: Number(e.target.value) })
                }
                aria-label="Onion skin opacity"
                className="w-16 accent-amber-500 cursor-pointer"
              />
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSafeZone((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer whitespace-nowrap ${
              showSafeZone
                ? 'bg-[#1E2432] border-amber-500/60 text-amber-300'
                : 'bg-[#13161E] border-[#262B38] text-neutral-400 hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Safe Zone</span>
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer whitespace-nowrap ${
              showGrid
                ? 'bg-[#1E2432] border-amber-500/60 text-amber-300'
                : 'bg-[#13161E] border-[#262B38] text-neutral-400 hover:text-white'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>Grid</span>
          </button>

          <button
            type="button"
            onClick={onRequestSketchMode}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-medium cursor-pointer whitespace-nowrap ${
              isSketchMode
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                : 'bg-[#13161E] border-[#262B38] text-neutral-400 hover:text-white'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>Draw</span>
          </button>
        </div>
      </div>

      {/* Canvas Stage */}
      <div
        ref={containerRef}
        className="flex-1 flex items-center justify-center p-6 min-h-0 overflow-hidden"
      >
        {frames.length === 0 ? (
          <div className="text-center max-w-sm space-y-2 p-6 rounded-lg bg-[#13161E] border border-[#262B38]">
            <p className="text-sm font-medium text-white">No frames in sequence</p>
            <p className="text-xs text-neutral-400">
              Generate an AI sequence, render a motion template, or add a blank sketch frame from the left panel.
            </p>
          </div>
        ) : (
          <div
            className="relative stage-checkerboard rounded-md border border-[#2E3444] shadow-2xl overflow-hidden select-none"
            style={{ width: stageBox.w, height: stageBox.h }}
          >
            {/* Main Interactive Display & Drawing Canvas */}
            <canvas
              ref={displayCanvasRef}
              width={width}
              height={height}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className={`w-full h-full block ${isPlaying ? 'cursor-default' : 'cursor-crosshair'}`}
            />

            {/* Onion Skin Ghosts (shown only when paused) */}
            {!isPlaying && onionSkin.enabled && (
              <>
                {onionSkin.showPrev && prevFrame && (
                  <img
                    src={prevFrame.imageDataUrl}
                    alt="Previous onion skin"
                    className="absolute inset-0 w-full h-full object-cover pointer-events-none mix-blend-screen"
                    style={{
                      opacity: onionSkin.opacity,
                      filter: 'hue-rotate(170deg) saturate(1.2)',
                    }}
                  />
                )}
                {onionSkin.showNext && nextFrame && (
                  <img
                    src={nextFrame.imageDataUrl}
                    alt="Next onion skin"
                    className="absolute inset-0 w-full h-full object-cover pointer-events-none mix-blend-screen"
                    style={{
                      opacity: onionSkin.opacity * 0.75,
                      filter: 'sepia(0.6) saturate(1.4)',
                    }}
                  />
                )}
              </>
            )}

            {/* Shape Preview Overlay */}
            <canvas
              ref={previewOverlayRef}
              width={width}
              height={height}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            {/* Rule-of-Thirds Grid */}
            {showGrid && (
              <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/15" />
                ))}
              </div>
            )}

            {/* Social Safe-Zone Guide */}
            {showSafeZone && (
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute top-[12%] bottom-[22%] left-[8%] right-[14%] border border-dashed border-amber-400/70 rounded">
                  <span className="absolute top-1.5 left-2 text-[10px] font-mono text-amber-300 bg-black/60 px-1.5 py-0.5 rounded">
                    Social Safe Area
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Transport Bar */}
      <div className="h-12 shrink-0 px-4 border-t border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-neutral-300">
          <span>
            {String(frames.length > 0 ? selectedIndex + 1 : 0).padStart(2, '0')} /{' '}
            {String(frames.length).padStart(2, '0')}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={frames.length === 0 || isPlaying}
            onClick={() => onSelectIndex(Math.max(0, selectedIndex - 1))}
            aria-label="Previous frame"
            className="p-2 rounded hover:bg-[#1A1E29] text-neutral-300 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={frames.length === 0}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-neutral-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            disabled={frames.length === 0 || isPlaying}
            onClick={() => onSelectIndex(Math.min(frames.length - 1, selectedIndex + 1))}
            aria-label="Next frame"
            className="p-2 rounded hover:bg-[#1A1E29] text-neutral-300 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            aria-label="Toggle loop"
            className={`p-2 rounded border transition-colors cursor-pointer ${
              loopPlayback
                ? 'bg-[#1E2432] border-amber-500/60 text-amber-400'
                : 'bg-transparent border-transparent text-neutral-500 hover:text-white'
            }`}
          >
            <Repeat className="w-4 h-4" />
          </button>
        </div>

        <div className="font-mono text-xs tabular-nums text-neutral-400">
          {formatTimecode(elapsedSec)} / {formatTimecode(totalDurationSec)}
        </div>
      </div>
    </main>
  );
};
