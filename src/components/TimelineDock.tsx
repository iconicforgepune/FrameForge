import React, { useState } from 'react';
import {
  Plus,
  Copy,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Music,
  X,
  Activity,
  GripVertical,
} from 'lucide-react';
import { AudioTrackData, StudioFrame } from '../types/studio';
import { analyzeAudioWaveform } from '../utils/canvasEngine';

interface TimelineDockProps {
  frames: StudioFrame[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onReorderFrame: (fromIdx: number, toIdx: number) => void;
  onDuplicateFrame: (idx: number) => void;
  onDeleteFrame: (idx: number) => void;
  onAddBlankFrame: () => void;
  fps: number;
  onChangeFps: (fps: number) => void;
  audioTrack: AudioTrackData | null;
  onSetAudioTrack: (track: AudioTrackData | null) => void;
  onToggleBeatMarker: (timeSec: number) => void;
  onSyncFramesToBeats: () => void;
  playbackTimeSec: number;
  totalDurationSec: number;
}

const FPS_PRESETS = [6, 12, 15, 24, 30, 60];

export const TimelineDock: React.FC<TimelineDockProps> = ({
  frames,
  selectedIndex,
  onSelectIndex,
  onReorderFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onAddBlankFrame,
  fps,
  onChangeFps,
  audioTrack,
  onSetAudioTrack,
  onToggleBeatMarker,
  onSyncFramesToBeats,
  playbackTimeSec,
  totalDurationSec,
}) => {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const handleAudioUpload = async (file: File) => {
    setAudioLoading(true);
    setAudioError(null);
    try {
      const analyzed = await analyzeAudioWaveform(file);
      onSetAudioTrack({
        name: file.name,
        dataUrl: analyzed.dataUrl,
        duration: analyzed.duration,
        peaks: analyzed.peaks,
        beatMarkers: analyzed.beatMarkers,
      });
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Unable to decode audio track.');
    } finally {
      setAudioLoading(false);
    }
  };

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioTrack || audioTrack.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const displayDuration = Math.max(totalDurationSec, audioTrack.duration);
    const clickTime = Number((ratio * displayDuration).toFixed(2));
    onToggleBeatMarker(clickTime);
  };

  const displayDur = audioTrack
    ? Math.max(totalDurationSec || 1, audioTrack.duration)
    : Math.max(1, totalDurationSec);
  const playheadPct = Math.min(100, Math.max(0, (playbackTimeSec / displayDur) * 100));

  return (
    <section className="h-56 shrink-0 bg-[#13161E] border-t border-[#262B38] flex flex-col">
      {/* Timeline Toolbar */}
      <div className="h-10 shrink-0 px-4 border-b border-[#262B38] bg-[#0E1117] flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span className="text-xs font-semibold text-white">Timeline</span>

          {/* FPS Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-neutral-400">FPS</span>
            <div className="flex items-center gap-0.5 bg-[#13161E] border border-[#262B38] rounded p-0.5">
              {FPS_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangeFps(preset)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono tabular-nums cursor-pointer transition-colors ${
                    fps === preset
                      ? 'bg-amber-500 text-neutral-950 font-semibold'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onAddBlankFrame}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1A1E29] hover:bg-[#232938] border border-[#2D3446] text-xs font-medium text-neutral-200 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Frame</span>
          </button>
        </div>

        {/* Audio Sync Controls */}
        <div className="flex items-center gap-2">
          {audioError && <span className="text-[11px] text-red-400">{audioError}</span>}

          {audioTrack ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-neutral-300 truncate max-w-36">{audioTrack.name}</span>
              <span className="text-neutral-500 font-mono tabular-nums text-[11px]">
                {audioTrack.beatMarkers.length} beats
              </span>
              <button
                type="button"
                onClick={onSyncFramesToBeats}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/15 border border-amber-500/50 text-amber-300 hover:bg-amber-500/25 text-[11px] font-medium cursor-pointer whitespace-nowrap"
              >
                <Activity className="w-3 h-3" />
                <span>Snap Timing to Beats</span>
              </button>
              <button
                type="button"
                onClick={() => onSetAudioTrack(null)}
                aria-label="Remove audio track"
                className="p-1 text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#13161E] hover:bg-[#1B202C] border border-[#262B38] text-xs text-neutral-300 hover:text-white cursor-pointer whitespace-nowrap">
              <Music className="w-3.5 h-3.5 text-amber-400" />
              <span>{audioLoading ? 'Analyzing...' : 'Add Audio Track'}</span>
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAudioUpload(f);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      </div>

      {/* Audio Waveform & Beat Marker Strip */}
      {audioTrack && (
        <div
          onClick={handleWaveformClick}
          title="Click anywhere on waveform to add or remove a beat marker"
          className="h-9 shrink-0 mx-4 mt-2 rounded bg-[#0B0D11] border border-[#262B38] relative overflow-hidden cursor-crosshair flex items-center px-1"
        >
          <div className="w-full h-full flex items-center justify-between gap-[1px]">
            {audioTrack.peaks.map((pk, idx) => (
              <div
                key={idx}
                className="flex-1 bg-neutral-600/70 rounded-xs"
                style={{ height: `${Math.max(12, Math.round(pk * 85))}%` }}
              />
            ))}
          </div>

          {/* Beat Markers */}
          {audioTrack.beatMarkers.map((sec, idx) => {
            const leftPct = Math.min(99, Math.max(0, (sec / displayDur) * 100));
            return (
              <div
                key={`${sec}_${idx}`}
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400 pointer-events-none"
                style={{ left: `${leftPct}%` }}
              />
            );
          })}

          {/* Playhead */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white pointer-events-none"
            style={{ left: `${playheadPct}%` }}
          />
        </div>
      )}

      {/* Frame Cards Strip */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden px-4 py-3 flex items-center gap-3">
        {frames.map((frame, idx) => {
          const isSelected = idx === selectedIndex;
          const isDropTarget = dragOverIdx === idx && dragIdx !== idx;

          return (
            <div
              key={frame.id}
              draggable
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverIdx(idx);
              }}
              onDragLeave={() => setDragOverIdx(null)}
              onDrop={() => {
                if (dragIdx !== null && dragIdx !== idx) {
                  onReorderFrame(dragIdx, idx);
                }
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              onDragEnd={() => {
                setDragIdx(null);
                setDragOverIdx(null);
              }}
              onClick={() => onSelectIndex(idx)}
              className={`group relative shrink-0 w-28 h-full rounded-md bg-[#0B0D11] border transition-colors flex flex-col overflow-hidden cursor-pointer ${
                isSelected
                  ? 'border-amber-500'
                  : isDropTarget
                    ? 'border-blue-400'
                    : 'border-[#262B38] hover:border-neutral-600'
              }`}
            >
              {/* Thumbnail */}
              <div className="flex-1 min-h-0 relative bg-[#07080B] overflow-hidden">
                <img
                  src={frame.imageDataUrl}
                  alt={frame.title}
                  className="w-full h-full object-contain"
                />

                {/* Top Overlay Actions on Hover / Selected */}
                <div className="absolute top-1 left-1 right-1 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity">
                  <span className="p-0.5 rounded bg-black/70 text-neutral-300 cursor-grab">
                    <GripVertical className="w-3 h-3" />
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label="Move frame left"
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReorderFrame(idx, idx - 1);
                      }}
                      className="p-0.5 rounded bg-black/75 text-neutral-200 hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move frame right"
                      disabled={idx === frames.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReorderFrame(idx, idx + 1);
                      }}
                      className="p-0.5 rounded bg-black/75 text-neutral-200 hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Duplicate frame"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateFrame(idx);
                      }}
                      className="p-0.5 rounded bg-black/75 text-neutral-200 hover:text-white cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete frame"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteFrame(idx);
                      }}
                      className="p-0.5 rounded bg-black/75 text-red-300 hover:text-red-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Clean Footer Metadata (Zero Pills) */}
              <div className="h-6 shrink-0 px-2 border-t border-[#262B38] flex items-center justify-between text-[11px] font-mono tabular-nums text-neutral-400">
                <span className={isSelected ? 'text-amber-400 font-semibold' : ''}>
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span>{frame.durationMultiplier}×</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
