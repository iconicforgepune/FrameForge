import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ASPECT_PRESETS, AspectPresetId } from '../types/studio';

interface AspectModalProps {
  isOpen: boolean;
  mode: 'resize' | 'new';
  workspaceLabel?: string;
  currentName: string;
  currentPreset: AspectPresetId;
  currentWidth: number;
  currentHeight: number;
  onClose: () => void;
  onApply: (opts: {
    name: string;
    preset: AspectPresetId;
    width: number;
    height: number;
    resetFrames: boolean;
  }) => void;
}

export const AspectModal: React.FC<AspectModalProps> = ({
  isOpen,
  mode,
  workspaceLabel,
  currentName,
  currentPreset,
  currentWidth,
  currentHeight,
  onClose,
  onApply,
}) => {
  const [name, setName] = useState(mode === 'new' ? 'Untitled Sequence' : currentName);
  const [preset, setPreset] = useState<AspectPresetId>(currentPreset);
  const [width, setWidth] = useState(currentWidth);
  const [height, setHeight] = useState(currentHeight);

  useEffect(() => {
    if (!isOpen) return;
    setName(mode === 'new' ? 'Untitled Sequence' : currentName);
    setPreset(currentPreset);
    setWidth(currentWidth);
    setHeight(currentHeight);
  }, [isOpen, mode, currentName, currentPreset, currentWidth, currentHeight]);

  if (!isOpen) return null;

  const selectPreset = (id: AspectPresetId) => {
    setPreset(id);
    const found = ASPECT_PRESETS.find((p) => p.id === id);
    if (found) {
      setWidth(found.width);
      setHeight(found.height);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-lg bg-[#13161E] border border-[#262B38] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#262B38] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              {mode === 'new' ? 'Create New Sequence' : 'Canvas Aspect & Dimensions'}
            </h2>
            {mode === 'resize' && workspaceLabel && (
              <p className="text-[11px] text-neutral-400 mt-0.5">
                Applying to {workspaceLabel}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-neutral-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-neutral-300 block">Project Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[#0B0D11] border border-[#262B38] focus:border-amber-500 focus:outline-none rounded text-white"
            />
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-neutral-300 block">Social Aspect Presets</span>
            <div className="grid grid-cols-2 gap-2.5">
              {ASPECT_PRESETS.map((p) => {
                const active = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPreset(p.id)}
                    className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1E2432] border-amber-500/70'
                        : 'bg-[#0B0D11] border-[#262B38] hover:border-neutral-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">{p.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-neutral-400">
                        {p.width}×{p.height}
                      </span>
                    </div>
                    <div className="text-[11px] text-neutral-400 mt-1">{p.platformHint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[#262B38]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-neutral-300">Custom Dimensions (px)</span>
              <button
                type="button"
                onClick={() => setPreset('custom')}
                className={`text-[11px] cursor-pointer ${
                  preset === 'custom' ? 'text-amber-400' : 'text-neutral-400 hover:text-white'
                }`}
              >
                Use Custom Size
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">Width</label>
                <input
                  type="number"
                  min={256}
                  max={2160}
                  step={2}
                  value={width}
                  onChange={(e) => {
                    setPreset('custom');
                    setWidth(Number(e.target.value));
                  }}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0D11] border border-[#262B38] rounded text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">Height</label>
                <input
                  type="number"
                  min={256}
                  max={2160}
                  step={2}
                  value={height}
                  onChange={(e) => {
                    setPreset('custom');
                    setHeight(Number(e.target.value));
                  }}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0B0D11] border border-[#262B38] rounded text-white"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-[#262B38] bg-[#0E1117] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded text-xs font-medium text-neutral-400 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              const clampedW = Math.max(256, Math.min(2160, Math.round(width || 1080)));
              const clampedH = Math.max(256, Math.min(2160, Math.round(height || 1920)));
              onApply({
                name: name.trim() || 'Untitled Sequence',
                preset,
                width: clampedW,
                height: clampedH,
                resetFrames: mode === 'new',
              });
              onClose();
            }}
            className="px-4 py-2 rounded bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-xs cursor-pointer"
          >
            {mode === 'new' ? 'Create Sequence' : 'Apply Dimensions'}
          </button>
        </div>
      </div>
    </div>
  );
};
