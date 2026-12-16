import React from 'react';
import { Download } from 'lucide-react';

interface TopBarProps {
  onNewSequence: () => void;
  onOpenAspectModal: () => void;
  onExportProjectJson: () => void;
  onImportProjectJson: (file: File) => void;
  onOpenExportModal: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  onNewSequence,
  onOpenAspectModal,
  onExportProjectJson,
  onImportProjectJson,
  onOpenExportModal,
}) => {
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  return (
    <header className="h-14 shrink-0 px-6 bg-[#0B0D11] border-b border-[#262B38] flex items-center justify-between gap-8">
      {/* Zone 1: Single text element wordmark */}
      <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
        FrameForge
      </span>

      {/* Zone 2: 4 concise single-line text links */}
      <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-neutral-400">
        <button
          type="button"
          onClick={onNewSequence}
          className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          New Sequence
        </button>
        <button
          type="button"
          onClick={onOpenAspectModal}
          className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Canvas Size
        </button>
        <button
          type="button"
          onClick={onExportProjectJson}
          className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Save Project
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Load Project
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportProjectJson(file);
            e.target.value = '';
          }}
        />
      </nav>

      {/* Zone 3: 1 primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenExportModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-neutral-950 bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Video
        </button>
      </div>
    </header>
  );
};
