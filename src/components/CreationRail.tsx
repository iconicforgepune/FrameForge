import React, { useState } from 'react';
import {
  Wand2,
  GitMerge,
  PenTool,
  LayoutTemplate,
  Lock,
  Unlock,
  Upload,
  Plus,
  Copy,
  Undo2,
  Redo2,
  Trash2,
  Eraser,
  Minus,
  Square,
  Circle,
  Type as TypeIcon,
  PaintBucket,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  CreationMode,
  DrawingSettings,
  DrawingTool,
  StudioFrame,
  StyleLockConfig,
  TemplatePresetId,
} from '../types/studio';
import { LocalInterpolationStyle } from '../utils/canvasEngine';

interface CreationRailProps {
  mode: CreationMode;
  onModeChange: (mode: CreationMode) => void;
  frames: StudioFrame[];
  selectedFrameIndex: number;
  width: number;
  height: number;
  styleLock: StyleLockConfig;
  onUpdateStyleLock: (next: StyleLockConfig) => void;
  onGenerateAiSequence: (prompt: string, frameCount: number, replaceExisting: boolean) => Promise<void>;
  isGeneratingAi: boolean;
  aiError: string | null;
  onClearAiError: () => void;
  onInterpolateFrames: (opts: {
    startDataUrl: string;
    endDataUrl: string;
    steps: number;
    method: 'local' | 'ai';
    localStyle: LocalInterpolationStyle;
    motionDirective: string;
    insertAfterIndex: number;
  }) => Promise<void>;
  isInterpolating: boolean;
  drawingSettings: DrawingSettings;
  onUpdateDrawingSettings: (next: DrawingSettings) => void;
  onUndoSketch: () => void;
  onRedoSketch: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onClearActiveFrame: () => void;
  onDuplicateActiveFrame: () => void;
  onAddBlankFrame: () => void;
  onRenderTemplate: (opts: {
    preset: TemplatePresetId;
    headline: string;
    subtitle: string;
    bgColor: string;
    accentColor: string;
    frameCount: number;
    replaceExisting: boolean;
  }) => void;
}

const SWATCHES = ['#FFFFFF', '#F59E0B', '#EF4444', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899', '#111827'];

const AI_STARTERS = [
  'Glowing amber comet arcing across a dark mountain ridge at night',
  'Minimalist geometric fox leaping over neon rooftops in smooth 2D motion',
  'Bold kinetic countdown pulse with radiating light rings and particles',
];

const TEMPLATE_LIST: Array<{ id: TemplatePresetId; name: string; desc: string }> = [
  { id: 'kinetic-type', name: 'Kinetic Typography', desc: 'Bouncing headline with accent sweep' },
  { id: 'social-hook', name: 'Social Hook Card', desc: 'Slide-up spotlight card for Reels' },
  { id: 'parallax-orbit', name: 'Orbit Loop', desc: 'Rotating geometry and satellite dots' },
  { id: 'beat-countdown', name: 'Beat Countdown', desc: 'Rhythmic numeric drop indicator' },
];

export const CreationRail: React.FC<CreationRailProps> = ({
  mode,
  onModeChange,
  frames,
  selectedFrameIndex,
  styleLock,
  onUpdateStyleLock,
  onGenerateAiSequence,
  isGeneratingAi,
  aiError,
  onClearAiError,
  onInterpolateFrames,
  isInterpolating,
  drawingSettings,
  onUpdateDrawingSettings,
  onUndoSketch,
  onRedoSketch,
  canUndo,
  canRedo,
  onClearActiveFrame,
  onDuplicateActiveFrame,
  onAddBlankFrame,
  onRenderTemplate,
}) => {
  // AI Sequence state
  const [aiPrompt, setAiPrompt] = useState(AI_STARTERS[0]);
  const [aiFrameCount, setAiFrameCount] = useState(6);
  const [aiReplace, setAiReplace] = useState(false);

  // Interpolation state
  const [startIdx, setStartIdx] = useState<number>(0);
  const [endIdx, setEndIdx] = useState<number>(Math.max(0, frames.length - 1));
  const [uploadedStartUrl, setUploadedStartUrl] = useState<string | null>(null);
  const [uploadedEndUrl, setUploadedEndUrl] = useState<string | null>(null);
  const [interpSteps, setInterpSteps] = useState(4);
  const [interpMethod, setInterpMethod] = useState<'local' | 'ai'>('local');
  const [localStyle, setLocalStyle] = useState<LocalInterpolationStyle>('zoom-morph');
  const [motionDirective, setMotionDirective] = useState('');

  // Template state
  const [templatePreset, setTemplatePreset] = useState<TemplatePresetId>('social-hook');
  const [tplHeadline, setTplHeadline] = useState('NEW DROP');
  const [tplSubtitle, setTplSubtitle] = useState('Frame-by-frame social motion');
  const [tplBg, setTplBg] = useState('#13161E');
  const [tplAccent, setTplAccent] = useState('#F59E0B');
  const [tplCount, setTplCount] = useState(8);
  const [tplReplace, setTplReplace] = useState(false);

  const safeStartIdx = Math.min(startIdx, Math.max(0, frames.length - 1));
  const safeEndIdx = Math.min(endIdx, Math.max(0, frames.length - 1));
  const resolvedStartUrl = uploadedStartUrl || frames[safeStartIdx]?.imageDataUrl || '';
  const resolvedEndUrl = uploadedEndUrl || frames[safeEndIdx]?.imageDataUrl || '';

  const anchorFrame = styleLock.referenceFrameId
    ? frames.find((f) => f.id === styleLock.referenceFrameId)
    : null;

  const handleFileUpload = (file: File, target: 'start' | 'end') => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      if (target === 'start') setUploadedStartUrl(dataUrl);
      else setUploadedEndUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const drawingTools: Array<{ id: DrawingTool; label: string; icon: React.ReactNode }> = [
    { id: 'brush', label: 'Brush', icon: <PenTool className="w-3.5 h-3.5" /> },
    { id: 'line', label: 'Line', icon: <Minus className="w-3.5 h-3.5" /> },
    { id: 'rect', label: 'Rect', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'circle', label: 'Circle', icon: <Circle className="w-3.5 h-3.5" /> },
    { id: 'text', label: 'Text', icon: <TypeIcon className="w-3.5 h-3.5" /> },
    { id: 'eraser', label: 'Eraser', icon: <Eraser className="w-3.5 h-3.5" /> },
    { id: 'fill', label: 'Fill', icon: <PaintBucket className="w-3.5 h-3.5" /> },
  ];

  return (
    <aside className="w-80 shrink-0 bg-[#13161E] border-r border-[#262B38] flex flex-col min-h-0">
      {/* Mode Switcher */}
      <div className="p-3 border-b border-[#262B38]">
        <div className="grid grid-cols-4 gap-1 p-1 bg-[#0B0D11] rounded-md border border-[#262B38]">
          {[
            { id: 'ai' as CreationMode, label: 'AI', icon: <Wand2 className="w-3.5 h-3.5" /> },
            { id: 'interpolate' as CreationMode, label: 'Morph', icon: <GitMerge className="w-3.5 h-3.5" /> },
            { id: 'sketch' as CreationMode, label: 'Sketch', icon: <PenTool className="w-3.5 h-3.5" /> },
            { id: 'templates' as CreationMode, label: 'Motion', icon: <LayoutTemplate className="w-3.5 h-3.5" /> },
          ].map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onModeChange(tab.id)}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1E2432] text-white border border-[#323A4F]'
                    : 'text-neutral-400 hover:text-neutral-200 border border-transparent'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {aiError && (
          <div className="p-3 rounded-md bg-red-950/50 border border-red-800/70 text-xs text-red-200 space-y-1.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{aiError}</p>
            </div>
            <button
              type="button"
              onClick={onClearAiError}
              className="text-red-300 hover:text-white underline text-[11px] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {mode === 'ai' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-neutral-300">Scene & Motion Prompt</label>
                <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                  {aiFrameCount} frames
                </span>
              </div>
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                rows={4}
                placeholder="Describe the scene, subject motion, and camera arc across frames..."
                className="w-full px-3 py-2.5 text-xs bg-[#0B0D11] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded-md text-neutral-100 placeholder:text-neutral-600 resize-none leading-relaxed"
              />
              <div className="space-y-1">
                <span className="text-[11px] text-neutral-500">Quick starters</span>
                <div className="flex flex-col gap-1">
                  {AI_STARTERS.map((starter, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAiPrompt(starter)}
                      className="text-left text-[11px] text-neutral-400 hover:text-amber-400 truncate transition-colors cursor-pointer"
                    >
                      · {starter}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">Frame Count</span>
                <span className="font-mono text-neutral-300 tabular-nums">{aiFrameCount}</span>
              </div>
              <input
                type="range"
                min={2}
                max={12}
                value={aiFrameCount}
                onChange={(e) => setAiFrameCount(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            {/* Style Consistency Lock */}
            <div className="pt-3 border-t border-[#262B38] space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-medium text-neutral-200">
                  {styleLock.enabled ? (
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-neutral-500" />
                  )}
                  <span>Style Consistency Lock</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateStyleLock({ ...styleLock, enabled: !styleLock.enabled })
                  }
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    styleLock.enabled
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-[#0B0D11] text-neutral-400 border border-[#262B38] hover:text-neutral-200'
                  }`}
                >
                  {styleLock.enabled ? 'Locked' : 'Off'}
                </button>
              </div>

              {styleLock.enabled && (
                <div className="space-y-2">
                  <textarea
                    value={styleLock.stylePrompt}
                    onChange={(e) =>
                      onUpdateStyleLock({ ...styleLock, stylePrompt: e.target.value })
                    }
                    rows={2}
                    placeholder="Palette, line weight, lighting..."
                    className="w-full px-2.5 py-2 text-[11px] bg-[#0B0D11] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-neutral-200 resize-none"
                  />
                  {anchorFrame ? (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-400">
                      <span className="truncate">Anchor: {anchorFrame.title}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateStyleLock({ ...styleLock, referenceFrameId: null })
                        }
                        className="text-neutral-500 hover:text-white shrink-0 cursor-pointer"
                      >
                        Unpin
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const active = frames[selectedFrameIndex];
                        if (active) {
                          onUpdateStyleLock({ ...styleLock, referenceFrameId: active.id });
                        }
                      }}
                      className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
                    >
                      Pin selected frame as visual anchor
                    </button>
                  )}
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer">
              <input
                type="checkbox"
                checked={aiReplace}
                onChange={(e) => setAiReplace(e.target.checked)}
                className="accent-amber-500 rounded"
              />
              <span>Replace current timeline frames</span>
            </label>

            <button
              type="button"
              disabled={isGeneratingAi || !aiPrompt.trim()}
              onClick={() => onGenerateAiSequence(aiPrompt, aiFrameCount, aiReplace)}
              className="w-full py-2.5 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isGeneratingAi ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating {aiFrameCount} Frames...</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Generate Sequence</span>
                </>
              )}
            </button>
          </div>
        )}

        {mode === 'interpolate' && (
          <div className="space-y-4">
            <p className="text-xs text-neutral-400 leading-relaxed">
              Generate smooth in-between frames from two keyframes using motion blending or AI storyboarding.
            </p>

            {/* Start Keyframe */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300 font-medium">Start Keyframe</span>
                <label className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer">
                  <Upload className="w-3 h-3" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f, 'start');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-12 h-12 rounded bg-[#0B0D11] border border-[#262B38] overflow-hidden shrink-0 flex items-center justify-center">
                  {resolvedStartUrl ? (
                    <img src={resolvedStartUrl} alt="Start keyframe" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] text-neutral-600">None</span>
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <select
                    value={uploadedStartUrl ? 'uploaded' : String(safeStartIdx)}
                    onChange={(e) => {
                      setUploadedStartUrl(null);
                      setStartIdx(Number(e.target.value));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                  >
                    {uploadedStartUrl && <option value="uploaded">Uploaded Image</option>}
                    {frames.map((f, idx) => (
                      <option key={f.id} value={idx}>
                        Frame {idx + 1}: {f.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* End Keyframe */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300 font-medium">End Keyframe</span>
                <label className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer">
                  <Upload className="w-3 h-3" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f, 'end');
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-12 h-12 rounded bg-[#0B0D11] border border-[#262B38] overflow-hidden shrink-0 flex items-center justify-center">
                  {resolvedEndUrl ? (
                    <img src={resolvedEndUrl} alt="End keyframe" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] text-neutral-600">None</span>
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <select
                    value={uploadedEndUrl ? 'uploaded' : String(safeEndIdx)}
                    onChange={(e) => {
                      setUploadedEndUrl(null);
                      setEndIdx(Number(e.target.value));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                  >
                    {uploadedEndUrl && <option value="uploaded">Uploaded Image</option>}
                    {frames.map((f, idx) => (
                      <option key={f.id} value={idx}>
                        Frame {idx + 1}: {f.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#262B38]">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">In-Between Frames</span>
                <span className="font-mono text-neutral-300 tabular-nums">{interpSteps}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                value={interpSteps}
                onChange={(e) => setInterpSteps(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-neutral-300 block">Interpolation Engine</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setInterpMethod('local')}
                  className={`py-2 px-2 rounded text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    interpMethod === 'local'
                      ? 'bg-[#1E2432] text-white border-amber-500/60'
                      : 'bg-[#0B0D11] text-neutral-400 border-[#262B38]'
                  }`}
                >
                  Motion Blend
                </button>
                <button
                  type="button"
                  onClick={() => setInterpMethod('ai')}
                  className={`py-2 px-2 rounded text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    interpMethod === 'ai'
                      ? 'bg-[#1E2432] text-white border-amber-500/60'
                      : 'bg-[#0B0D11] text-neutral-400 border-[#262B38]'
                  }`}
                >
                  AI Bridge
                </button>
              </div>
            </div>

            {interpMethod === 'local' ? (
              <div className="space-y-1.5">
                <span className="text-xs text-neutral-300 block">Blend Curve</span>
                <select
                  value={localStyle}
                  onChange={(e) => setLocalStyle(e.target.value as LocalInterpolationStyle)}
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                >
                  <option value="zoom-morph">Zoom Morph</option>
                  <option value="crossfade">Smooth Crossfade</option>
                  <option value="slide-blend">Directional Slide Blend</option>
                  <option value="pulse-bridge">Kinetic Pulse Bridge</option>
                </select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-xs text-neutral-300 block">Motion Note (Optional)</span>
                <input
                  type="text"
                  value={motionDirective}
                  onChange={(e) => setMotionDirective(e.target.value)}
                  placeholder="e.g. Arc upward with soft glow..."
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-200"
                />
              </div>
            )}

            <button
              type="button"
              disabled={isInterpolating || !resolvedStartUrl || !resolvedEndUrl}
              onClick={() =>
                onInterpolateFrames({
                  startDataUrl: resolvedStartUrl,
                  endDataUrl: resolvedEndUrl,
                  steps: interpSteps,
                  method: interpMethod,
                  localStyle,
                  motionDirective,
                  insertAfterIndex: uploadedStartUrl ? frames.length - 1 : safeStartIdx,
                })
              }
              className="w-full py-2.5 px-4 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isInterpolating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Interpolating...</span>
                </>
              ) : (
                <>
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>Generate {interpSteps} In-Betweens</span>
                </>
              )}
            </button>
          </div>
        )}

        {mode === 'sketch' && (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-1.5">
              {drawingTools.map((t) => {
                const active = drawingSettings.tool === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateDrawingSettings({ ...drawingSettings, tool: t.id })}
                    className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/60'
                        : 'bg-[#0B0D11] text-neutral-400 border-[#262B38] hover:text-white'
                    }`}
                  >
                    {t.icon}
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">Ink & Fill Color</span>
                <input
                  type="color"
                  value={drawingSettings.color}
                  onChange={(e) =>
                    onUpdateDrawingSettings({ ...drawingSettings, color: e.target.value })
                  }
                  className="w-6 h-6 rounded bg-transparent border border-[#262B38] cursor-pointer"
                />
              </div>
              <div className="grid grid-cols-8 gap-1.5">
                {SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Select color ${hex}`}
                    onClick={() => onUpdateDrawingSettings({ ...drawingSettings, color: hex })}
                    className={`h-6 rounded border cursor-pointer transition-transform ${
                      drawingSettings.color.toLowerCase() === hex.toLowerCase()
                        ? 'border-white scale-105'
                        : 'border-[#262B38]'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">Stroke Width</span>
                <span className="font-mono text-neutral-300 tabular-nums">
                  {drawingSettings.strokeWidth}px
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={64}
                value={drawingSettings.strokeWidth}
                onChange={(e) =>
                  onUpdateDrawingSettings({
                    ...drawingSettings,
                    strokeWidth: Number(e.target.value),
                  })
                }
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            {drawingSettings.tool === 'text' && (
              <div className="space-y-2 pt-2 border-t border-[#262B38]">
                <label className="text-xs text-neutral-300 block">Text Stamp Content</label>
                <input
                  type="text"
                  value={drawingSettings.textValue}
                  onChange={(e) =>
                    onUpdateDrawingSettings({ ...drawingSettings, textValue: e.target.value })
                  }
                  placeholder="Click on canvas to place..."
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-100"
                />
                <div className="flex items-center justify-between text-xs">
                  <span className="text-neutral-400">Font Size</span>
                  <span className="font-mono tabular-nums text-neutral-300">
                    {drawingSettings.fontSize}px
                  </span>
                </div>
                <input
                  type="range"
                  min={24}
                  max={160}
                  value={drawingSettings.fontSize}
                  onChange={(e) =>
                    onUpdateDrawingSettings({
                      ...drawingSettings,
                      fontSize: Number(e.target.value),
                    })
                  }
                  className="w-full accent-amber-500 cursor-pointer"
                />
              </div>
            )}

            <div className="pt-3 border-t border-[#262B38] space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndoSketch}
                  className="py-2 px-3 rounded bg-[#0B0D11] border border-[#262B38] text-xs text-neutral-300 hover:text-white disabled:opacity-40 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedoSketch}
                  className="py-2 px-3 rounded bg-[#0B0D11] border border-[#262B38] text-xs text-neutral-300 hover:text-white disabled:opacity-40 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span>Redo</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onDuplicateActiveFrame}
                className="w-full py-2 px-3 rounded bg-[#1E2432] hover:bg-[#262E40] border border-[#323A4F] text-xs font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicate Frame for Next Pose</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onAddBlankFrame}
                  className="py-2 px-3 rounded bg-[#0B0D11] border border-[#262B38] text-xs text-neutral-300 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Blank Frame</span>
                </button>
                <button
                  type="button"
                  onClick={onClearActiveFrame}
                  className="py-2 px-3 rounded bg-[#0B0D11] border border-[#262B38] text-xs text-red-300 hover:text-red-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Canvas</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {mode === 'templates' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-neutral-300 block">Motion Preset</span>
              <div className="space-y-1.5">
                {TEMPLATE_LIST.map((tpl) => {
                  const active = templatePreset === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setTemplatePreset(tpl.id)}
                      className={`w-full text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1E2432] border-amber-500/70'
                          : 'bg-[#0B0D11] border-[#262B38] hover:border-neutral-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-white">{tpl.name}</div>
                      <div className="text-[11px] text-neutral-400 mt-0.5">{tpl.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="text-xs text-neutral-300 block mb-1">Headline Text</label>
                <input
                  type="text"
                  value={tplHeadline}
                  onChange={(e) => setTplHeadline(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-100"
                />
              </div>
              <div>
                <label className="text-xs text-neutral-300 block mb-1">Subtitle</label>
                <input
                  type="text"
                  value={tplSubtitle}
                  onChange={(e) => setTplSubtitle(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#0B0D11] border border-[#262B38] rounded">
                  <span className="text-[11px] text-neutral-400">Backdrop</span>
                  <input
                    type="color"
                    value={tplBg}
                    onChange={(e) => setTplBg(e.target.value)}
                    className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                  />
                </div>
                <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#0B0D11] border border-[#262B38] rounded">
                  <span className="text-[11px] text-neutral-400">Accent</span>
                  <input
                    type="color"
                    value={tplAccent}
                    onChange={(e) => setTplAccent(e.target.value)}
                    className="w-5 h-5 bg-transparent border-0 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-300">Generated Frames</span>
                <span className="font-mono text-neutral-300 tabular-nums">{tplCount}</span>
              </div>
              <input
                type="range"
                min={4}
                max={16}
                value={tplCount}
                onChange={(e) => setTplCount(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer">
              <input
                type="checkbox"
                checked={tplReplace}
                onChange={(e) => setTplReplace(e.target.checked)}
                className="accent-amber-500 rounded"
              />
              <span>Replace current timeline frames</span>
            </label>

            <button
              type="button"
              onClick={() =>
                onRenderTemplate({
                  preset: templatePreset,
                  headline: tplHeadline,
                  subtitle: tplSubtitle,
                  bgColor: tplBg,
                  accentColor: tplAccent,
                  frameCount: tplCount,
                  replaceExisting: tplReplace,
                })
              }
              className="w-full py-2.5 px-4 rounded-md bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
              <span>Render {tplCount} Motion Frames</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
