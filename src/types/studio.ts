export type AspectPresetId = '9:16' | '1:1' | '16:9' | '4:5' | 'custom';

export type FrameSourceType = 'ai' | 'interpolated' | 'sketch' | 'template' | 'upload';

export type FrameTransition = 'cut' | 'crossfade' | 'slide-left' | 'slide-up' | 'zoom-in';

export type EasingCurve = 'linear' | 'ease-in-out' | 'ease-out' | 'ease-in';

export type CreationMode = 'ai' | 'interpolate' | 'sketch' | 'templates';

export type DrawingTool = 'brush' | 'eraser' | 'line' | 'rect' | 'circle' | 'text' | 'fill';

export type TemplatePresetId = 'kinetic-type' | 'social-hook' | 'parallax-orbit' | 'beat-countdown';

export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'png-zip';

export type WorkspaceView = 'studio' | 'full-video';

export type CameraMotionType =
  | 'static'
  | 'ken-burns-in'
  | 'ken-burns-out'
  | 'pan-left'
  | 'pan-right'
  | 'tilt-up';

export type CharacterMotionType =
  | 'none'
  | 'gentle-bob'
  | 'drift-forward'
  | 'pulse-focus';

export interface FullVideoStyleBible {
  characters: string;
  clothing: string;
  locations: string;
  visualStyle: string;
  colorPalette: string[];
}

export interface FullVideoScene {
  id: string;
  order: number;
  title: string;
  narrationText: string;
  sceneDescription: string;
  visualPrompt: string;
  cameraAngle: string;
  characterAction: string;
  estimatedDurationSec: number;
  approved: boolean;
  keyframeDataUrl: string | null;
  keyframeStatus: 'idle' | 'generating' | 'ready' | 'error';
  keyframeError?: string;
  cameraMotion: CameraMotionType;
  characterMotion: CharacterMotionType;
  transition: FrameTransition;
  easing: EasingCurve;
}

export interface FullVideoProjectState {
  scriptText: string;
  targetDurationSec: number;
  aspectPreset: AspectPresetId;
  width: number;
  height: number;
  fps: number;
  styleBible: FullVideoStyleBible;
  voiceoverTrack: AudioTrackData | null;
  bgmTrack: AudioTrackData | null;
  bgmVolume: number;
  scenes: FullVideoScene[];
}

export interface StudioFrame {
  id: string;
  title: string;
  sourceType: FrameSourceType;
  imageDataUrl: string;
  prompt?: string;
  durationMultiplier: number; // 0.5 to 4.0 relative to 1/fps
  transition: FrameTransition;
  easing: EasingCurve;
  createdAt: number;
}

export interface StyleLockConfig {
  enabled: boolean;
  referenceFrameId: string | null;
  stylePrompt: string;
}

export interface AudioTrackData {
  name: string;
  dataUrl: string;
  duration: number;
  peaks: number[]; // Normalized 0..1 waveform peaks
  beatMarkers: number[]; // Timestamps in seconds
}

export interface StudioProject {
  id: string;
  name: string;
  aspectPreset: AspectPresetId;
  width: number;
  height: number;
  fps: number;
  styleLock: StyleLockConfig;
  audioTrack: AudioTrackData | null;
  frames: StudioFrame[];
  fullVideo?: FullVideoProjectState;
  updatedAt: number;
}

export interface DrawingSettings {
  tool: DrawingTool;
  color: string;
  strokeWidth: number;
  textValue: string;
  fontSize: number;
}

export interface OnionSkinConfig {
  enabled: boolean;
  showPrev: boolean;
  showNext: boolean;
  opacity: number; // 0.1 to 0.7
}

export interface AspectPresetSpec {
  id: AspectPresetId;
  label: string;
  platformHint: string;
  width: number;
  height: number;
}

export const ASPECT_PRESETS: AspectPresetSpec[] = [
  { id: '9:16', label: '9:16 Vertical', platformHint: 'Reels · TikTok · Shorts', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Square', platformHint: 'Instagram · Carousel', width: 1080, height: 1080 },
  { id: '16:9', label: '16:9 Landscape', platformHint: 'YouTube · X Video', width: 1920, height: 1080 },
  { id: '4:5', label: '4:5 Portrait', platformHint: 'Feed Posts · LinkedIn', width: 1080, height: 1350 },
];
