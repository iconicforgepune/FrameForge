import React from 'react';
import { Lock, Upload, CheckCheck } from 'lucide-react';
import {
  EasingCurve,
  FrameTransition,
  StudioFrame,
  StyleLockConfig,
} from '../types/studio';
import { fitImageToCanvasDataUrl } from '../utils/canvasEngine';

interface FrameInspectorProps {
  frame: StudioFrame | null;
  frameIndex: number;
  totalFrames: number;
  width: number;
  height: number;
  fps: number;
  styleLock: StyleLockConfig;
  onUpdateFrame: (frameId: string, patch: Partial<StudioFrame>) => void;
  onApplyTimingToAll: (patch: Pick<StudioFrame, 'durationMultiplier' | 'transition' | 'easing'>) => void;
  onPinStyleAnchor: (frameId: string) => void;
}

export const FrameInspector: React.FC<FrameInspectorProps> = ({
  frame,
  frameIndex,
  totalFrames,
  width,
  height,
  fps,
  styleLock,
  onUpdateFrame,
  onApplyTimingToAll,
  onPinStyleAnchor,
}) => {
  if (!frame) {
    return (
      <aside className="w-72 shrink-0 bg-[#13161E] border-l border-[#262B38] p-5 flex items-center justify-center text-center">
        <p className="text-xs text-neutral-500">Select a frame to adjust timing, transitions, and easing.</p>
      </aside>
    );
  }

  const durationMs = Math.round(((1 / Math.max(1, fps)) * frame.durationMultiplier) * 1000);
  const isAnchor = styleLock.enabled && styleLock.referenceFrameId === frame.id;

  const handleImageReplace = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const fitted = await fitImageToCanvasDataUrl(String(reader.result), width, height);
        onUpdateFrame(frame.id, { imageDataUrl: fitted, sourceType: 'upload' });
      } catch {
        // Ignore invalid image
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <aside className="w-72 shrink-0 bg-[#13161E] border-l border-[#262B38] flex flex-col min-h-0 overflow-y-auto">
      <div className="p-4 border-b border-[#262B38] space-y-1">
        <h2 className="text-sm font-semibold text-white">Frame Inspector</h2>
        <div className="flex items-center gap-2 text-xs text-neutral-400 font-mono tabular-nums">
          <span>
            {String(frameIndex + 1).padStart(2, '0')} / {String(totalFrames).padStart(2, '0')}
          </span>
          <span aria-hidden="true">·</span>
          <span className="capitalize font-sans">{frame.sourceType}</span>
          <span aria-hidden="true">·</span>
          <span>{durationMs}ms</span>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Frame Title */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-neutral-300 block">Frame Label</label>
          <input
            type="text"
            value={frame.title}
            onChange={(e) => onUpdateFrame(frame.id, { title: e.target.value })}
            className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-neutral-100"
          />
        </div>

        {/* Hold Duration */}
        <div className="space-y-2 pt-3 border-t border-[#262B38]">
          <div className="flex items-center justify-between text-xs">
            <span className="text-neutral-300 font-medium">Hold Duration</span>
            <span className="font-mono tabular-nums text-amber-400">
              {frame.durationMultiplier.toFixed(1)}× ({durationMs}ms)
            </span>
          </div>
          <input
            type="range"
            min={0.5}
            max={4}
            step={0.5}
            value={frame.durationMultiplier}
            onChange={(e) =>
              onUpdateFrame(frame.id, { durationMultiplier: Number(e.target.value) })
            }
            className="w-full accent-amber-500 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] font-mono text-neutral-500 tabular-nums">
            <span>0.5×</span>
            <span>1.0×</span>
            <span>2.0×</span>
            <span>4.0×</span>
          </div>
        </div>

        {/* Exit Transition */}
        <div className="space-y-2 pt-3 border-t border-[#262B38]">
          <label className="text-xs font-medium text-neutral-300 block">Exit Transition</label>
          <select
            value={frame.transition}
            onChange={(e) =>
              onUpdateFrame(frame.id, { transition: e.target.value as FrameTransition })
            }
            className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-100"
          >
            <option value="cut">Hard Cut</option>
            <option value="crossfade">Crossfade Dissolve</option>
            <option value="slide-left">Slide Left</option>
            <option value="slide-up">Slide Up</option>
            <option value="zoom-in">Zoom Push</option>
          </select>

          <label className="text-xs font-medium text-neutral-300 block pt-1">Easing Curve</label>
          <select
            value={frame.easing}
            onChange={(e) =>
              onUpdateFrame(frame.id, { easing: e.target.value as EasingCurve })
            }
            className="w-full px-2.5 py-2 text-xs bg-[#0B0D11] border border-[#262B38] rounded text-neutral-100"
          >
            <option value="ease-in-out">Ease In-Out</option>
            <option value="ease-out">Ease Out (Snap)</option>
            <option value="ease-in">Ease In (Build)</option>
            <option value="linear">Linear Constant</option>
          </select>

          <button
            type="button"
            onClick={() =>
              onApplyTimingToAll({
                durationMultiplier: frame.durationMultiplier,
                transition: frame.transition,
                easing: frame.easing,
              })
            }
            className="w-full mt-1 py-2 px-3 rounded bg-[#0B0D11] hover:bg-[#1B202C] border border-[#262B38] text-xs text-neutral-300 hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Apply Timing to All Frames</span>
          </button>
        </div>

        {/* Frame Asset Actions */}
        <div className="space-y-2 pt-3 border-t border-[#262B38]">
          <button
            type="button"
            onClick={() => onPinStyleAnchor(frame.id)}
            className={`w-full py-2 px-3 rounded border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              isAnchor
                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                : 'bg-[#0B0D11] border-[#262B38] text-neutral-300 hover:text-white'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{isAnchor ? 'Pinned as Style Anchor' : 'Use as Style Lock Anchor'}</span>
          </button>

          <label className="w-full py-2 px-3 rounded bg-[#0B0D11] hover:bg-[#1B202C] border border-[#262B38] text-xs text-neutral-300 hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Import Image into Frame</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageReplace(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>
    </aside>
  );
};
