import { EventEmitter } from 'node:events';
import { GoogleGenAI, Type } from '@google/genai';

export interface ServerStyleBible {
  characters: string;
  clothing: string;
  locations: string;
  visualStyle: string;
  colorPalette: string[];
}

export interface ServerFullVideoScene {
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
  cameraMotion: string;
  characterMotion: string;
  transition: string;
  easing: string;
}

export interface ServerAudioTrack {
  name: string;
  dataUrl: string;
  duration: number;
  peaks: number[];
  beatMarkers: number[];
}

export interface ServerFullVideoState {
  scriptText: string;
  targetDurationSec: number;
  aspectPreset: string;
  width: number;
  height: number;
  fps: number;
  styleBible: ServerStyleBible;
  voiceoverTrack: ServerAudioTrack | null;
  bgmTrack: ServerAudioTrack | null;
  bgmVolume: number;
  scenes: ServerFullVideoScene[];
}

export interface ServerStudioFrame {
  id: string;
  title: string;
  sourceType: 'ai' | 'interpolated' | 'sketch' | 'template' | 'upload';
  imageDataUrl: string;
  prompt?: string;
  durationMultiplier: number;
  transition: string;
  easing: string;
  createdAt: number;
}

export interface ServerStudioProject {
  id: string;
  name: string;
  aspectPreset: string;
  width: number;
  height: number;
  fps: number;
  styleLock: {
    enabled: boolean;
    referenceFrameId: string | null;
    stylePrompt: string;
  };
  audioTrack: ServerAudioTrack | null;
  frames: ServerStudioFrame[];
  fullVideo?: ServerFullVideoState;
  updatedAt: number;
}

export function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Check the Settings > Secrets panel.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getV1BetaAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Check the Settings > Secrets panel.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function normalizeAudioMimeType(rawMime: string): string {
  return rawMime.split(';')[0].trim().toLowerCase();
}

export function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match =
    /^data:((?:image|audio)\/[a-zA-Z0-9+.-]+)(?:\s*;(?!base64,)[^;,]+)*\s*;base64,([\s\S]+)$/.exec(
      dataUrl.trim(),
    );
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), data: match[2].replace(/\s+/g, '') };
}

export function sanitizeSvg(svg: string, width: number, height: number): string {
  let clean = svg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(['"])\s*https?:\/\/[\s\S]*?\1/gi, '')
    .trim();

  if (!clean.startsWith('<svg')) {
    const startIdx = clean.indexOf('<svg');
    const endIdx = clean.lastIndexOf('</svg>');
    if (startIdx !== -1 && endIdx !== -1) {
      clean = clean.slice(startIdx, endIdx + 6);
    } else {
      clean = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#13161E"/></svg>`;
    }
  }

  if (!clean.includes('xmlns=')) {
    clean = clean.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return clean;
}

export function svgMarkupToDataUrl(svgMarkup: string): string {
  const base64 = Buffer.from(svgMarkup, 'utf-8').toString('base64');
  return `data:image/svg+xml;base64,${base64}`;
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('GEMINI_API_KEY is not configured')) {
    return { status: 500, message };
  }
  if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID') || message.includes('403')) {
    return {
      status: 403,
      message: 'API key rejected or missing permissions. Please verify your Gemini API key in Settings > Secrets.',
    };
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return {
      status: 429,
      message: 'Gemini quota limit reached. Try fewer frames or wait a moment before generating again.',
    };
  }
  if (message.includes('UNAVAILABLE') || message.includes('503')) {
    return {
      status: 503,
      message: 'Gemini model is experiencing temporary high demand. Please retry in a few seconds.',
    };
  }
  return { status: 500, message: message || 'AI generation failed unexpectedly.' };
}

export async function generateSequenceCore(params: {
  prompt: string;
  frameCount?: number;
  width?: number;
  height?: number;
  styleLockPrompt?: string;
  referenceImageDataUrl?: string;
}): Promise<{
  styleSummary: string;
  frames: Array<{ title: string; motionNote: string; svgMarkup: string }>;
}> {
  const clampedCount = Math.max(2, Math.min(12, Math.round(Number(params.frameCount) || 6)));
  const targetW = Math.max(256, Math.min(2160, Math.round(Number(params.width) || 1080)));
  const targetH = Math.max(256, Math.min(2160, Math.round(Number(params.height) || 1920)));
  const styleLockPrompt = params.styleLockPrompt ?? '';
  const referenceImageDataUrl = params.referenceImageDataUrl ?? '';

  const ai = getAiClient();
  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

  if (typeof referenceImageDataUrl === 'string' && referenceImageDataUrl.startsWith('data:image/')) {
    const parsed = parseDataUrl(referenceImageDataUrl);
    if (parsed) {
      parts.push({
        inlineData: {
          mimeType: parsed.mimeType,
          data: parsed.data,
        },
      });
    }
  }

  const styleInstruction = styleLockPrompt.trim()
    ? `Locked Style Directive (apply consistently to every frame): ${styleLockPrompt.trim()}`
    : 'Maintain a cohesive palette, lighting direction, line weight, and character proportions across every frame.';

  const refNote =
    parts.length > 0
      ? 'An anchor reference frame image is attached. Match its exact color palette, mood, framing, and style while animating the progression.'
      : '';

  parts.push({
    text: [
      `Create a ${clampedCount}-frame animation sequence for a social media creator / 2D animator.`,
      `Canvas dimensions: ${targetW}x${targetH} (viewBox="0 0 ${targetW} ${targetH}").`,
      `User concept: ${params.prompt.trim()}`,
      styleInstruction,
      refNote,
      `Output exactly ${clampedCount} sequential frames. Each frame must advance the motion clearly from frame 1 to frame ${clampedCount} (anticipation, peak action, follow-through) using rich layered SVG artwork (gradients in <defs>, expressive silhouettes, atmospheric background, crisp foreground details, and optional kinetic typography if requested).`,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      systemInstruction:
        'You are a senior motion graphics director and 2D vector animator. Always produce self-contained, visually striking SVG frames at the exact requested viewBox dimensions. Keep colors, character geometry, and background lighting strictly consistent across frames while animating smooth positional, rotational, and scale changes frame by frame. Never include <script> tags or external URLs inside SVG.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          styleSummary: {
            type: Type.STRING,
            description: 'Brief summary of the locked palette and visual style.',
          },
          frames: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                motionNote: { type: Type.STRING },
                svgMarkup: {
                  type: Type.STRING,
                  description: `Complete standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetW} ${targetH}" width="${targetW}" height="${targetH}"> markup.`,
                },
              },
              required: ['title', 'motionNote', 'svgMarkup'],
            },
          },
        },
        required: ['styleSummary', 'frames'],
      },
    },
  });

  const raw = (response.text ?? '').trim();
  if (!raw) {
    throw new Error('Empty response from AI sequence generator.');
  }

  const parsedJson = JSON.parse(raw) as {
    styleSummary?: string;
    frames?: Array<{ title?: string; motionNote?: string; svgMarkup?: string }>;
  };

  const frames = (parsedJson.frames ?? []).slice(0, clampedCount).map((f, idx) => ({
    title: f.title || `Frame ${idx + 1}`,
    motionNote: f.motionNote || '',
    svgMarkup: sanitizeSvg(f.svgMarkup || '', targetW, targetH),
  }));

  if (frames.length === 0) {
    throw new Error('AI returned zero frames. Try refining your prompt.');
  }

  return {
    styleSummary: parsedJson.styleSummary || '',
    frames,
  };
}

export async function interpolateKeyframesCore(params: {
  startImageDataUrl: string;
  endImageDataUrl: string;
  stepCount?: number;
  width?: number;
  height?: number;
  motionDirective?: string;
}): Promise<{ frames: Array<{ title: string; svgMarkup: string }> }> {
  const startParsed = parseDataUrl(params.startImageDataUrl);
  const endParsed = parseDataUrl(params.endImageDataUrl);
  if (!startParsed || !endParsed) {
    throw new Error('Keyframes must be valid image data URLs.');
  }

  const clampedSteps = Math.max(1, Math.min(8, Math.round(Number(params.stepCount) || 4)));
  const targetW = Math.max(256, Math.min(2160, Math.round(Number(params.width) || 1080)));
  const targetH = Math.max(256, Math.min(2160, Math.round(Number(params.height) || 1920)));
  const motionDirective = params.motionDirective ?? '';

  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        { inlineData: { mimeType: startParsed.mimeType, data: startParsed.data } },
        { inlineData: { mimeType: endParsed.mimeType, data: endParsed.data } },
        {
          text: [
            `Image 1 is the START keyframe and Image 2 is the END keyframe.`,
            `Generate ${clampedSteps} smooth intermediate in-between SVG frames (canvas ${targetW}x${targetH}) that morph the composition, colors, shapes, and subject pose evenly from Image 1 toward Image 2.`,
            motionDirective.trim() ? `Motion direction: ${motionDirective.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    },
    config: {
      systemInstruction:
        'You are a 2D keyframe in-betweener and motion artist. Generate clean, layered SVG in-between frames that interpolate visually from the first reference image to the second. Never include <script> tags or external URLs.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          frames: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                svgMarkup: { type: Type.STRING },
              },
              required: ['title', 'svgMarkup'],
            },
          },
        },
        required: ['frames'],
      },
    },
  });

  const raw = (response.text ?? '').trim();
  const parsedJson = JSON.parse(raw || '{}') as {
    frames?: Array<{ title?: string; svgMarkup?: string }>;
  };

  const frames = (parsedJson.frames ?? []).slice(0, clampedSteps).map((f, idx) => ({
    title: f.title || `In-Between ${idx + 1}`,
    svgMarkup: sanitizeSvg(f.svgMarkup || '', targetW, targetH),
  }));

  return { frames };
}

export async function transcribeAudioCore(params: {
  mimeType: string;
  data: string;
}): Promise<{ transcript: string }> {
  const ai = getV1BetaAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.data,
          },
        },
        {
          text: 'Transcribe this voiceover narration accurately with natural sentence punctuation and paragraph breaks.',
        },
      ],
    },
  });

  const transcript = (response.text ?? '').trim();
  if (!transcript) {
    throw new Error('Transcription returned empty text.');
  }
  return { transcript };
}

export interface AnalyzedSceneSpec {
  title: string;
  narrationText: string;
  sceneDescription: string;
  visualPrompt: string;
  cameraAngle: string;
  characterAction: string;
  estimatedDurationSec: number;
  suggestedCameraMotion: string;
  suggestedCharacterMotion: string;
  suggestedTransition: string;
}

export async function analyzeScriptCore(params: {
  scriptText: string;
  targetDurationSec?: number;
  width?: number;
  height?: number;
  voiceoverDurationSec?: number;
}): Promise<{
  styleBible: ServerStyleBible;
  scenes: AnalyzedSceneSpec[];
}> {
  const width = Math.max(256, Math.min(2160, Math.round(Number(params.width) || 1080)));
  const height = Math.max(256, Math.min(2160, Math.round(Number(params.height) || 1920)));
  const targetDurationSec = Number(params.targetDurationSec) || 30;
  const voiceoverDurationSec = Number(params.voiceoverDurationSec) || 0;

  const targetDur = Math.max(
    5,
    Math.min(600, Math.round(voiceoverDurationSec > 0 ? voiceoverDurationSec : targetDurationSec)),
  );
  const orientation =
    width > height ? 'horizontal 16:9 widescreen' : width === height ? 'square 1:1' : 'vertical 9:16 portrait';

  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Analyze this complete video script and break it down into a full, story-ordered storyboard of scenes and individual shots.`,
      `Target video duration: ${targetDur} seconds. Format: ${orientation} (${width}x${height}).`,
      `Do NOT cap the number of scenes at 8 — create as many distinct scenes/shots as the script naturally requires so every beat, location shift, and line of dialogue is covered cleanly without cutting off narration.`,
      `Also create a strict Continuity Style Bible (exact character appearances, clothing, recurring locations, visual style, and 4-6 hex color palette) so every scene keyframe matches seamlessly.`,
      `Ensure the sum of estimatedDurationSec across all scenes matches approximately ${targetDur} seconds.`,
      `\nSCRIPT:\n${params.scriptText.trim()}`,
    ].join('\n'),
    config: {
      systemInstruction:
        'You are an expert film director and storyboard supervisor. Break complete scripts into chronological, production-ready scenes with rich visual prompts, camera angles, character actions, narration chunks, and realistic pacing durations.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          styleBible: {
            type: Type.OBJECT,
            properties: {
              characters: { type: Type.STRING, description: 'Consistent character descriptions (age, hair, face, build).' },
              clothing: { type: Type.STRING, description: 'Exact outfits and accessories per character.' },
              locations: { type: Type.STRING, description: 'Consistent setting architecture, lighting, and props.' },
              visualStyle: { type: Type.STRING, description: 'Art direction, rendering style, line weight, lighting mood.' },
              colorPalette: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '4 to 6 hex color codes.',
              },
            },
            required: ['characters', 'clothing', 'locations', 'visualStyle', 'colorPalette'],
          },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                narrationText: { type: Type.STRING },
                sceneDescription: { type: Type.STRING },
                visualPrompt: { type: Type.STRING },
                cameraAngle: { type: Type.STRING },
                characterAction: { type: Type.STRING },
                estimatedDurationSec: { type: Type.NUMBER },
                suggestedCameraMotion: {
                  type: Type.STRING,
                  description: 'One of: static, ken-burns-in, ken-burns-out, pan-left, pan-right, tilt-up',
                },
                suggestedCharacterMotion: {
                  type: Type.STRING,
                  description: 'One of: none, gentle-bob, drift-forward, pulse-focus',
                },
                suggestedTransition: {
                  type: Type.STRING,
                  description: 'One of: cut, crossfade, slide-left, slide-up, zoom-in',
                },
              },
              required: [
                'title',
                'narrationText',
                'sceneDescription',
                'visualPrompt',
                'cameraAngle',
                'characterAction',
                'estimatedDurationSec',
                'suggestedCameraMotion',
                'suggestedCharacterMotion',
                'suggestedTransition',
              ],
            },
          },
        },
        required: ['styleBible', 'scenes'],
      },
    },
  });

  const raw = (response.text ?? '').trim();
  if (!raw) {
    throw new Error('Empty response from script analyzer.');
  }
  return JSON.parse(raw) as { styleBible: ServerStyleBible; scenes: AnalyzedSceneSpec[] };
}

export async function generateSceneKeyframeCore(params: {
  scene: {
    title?: string;
    cameraAngle?: string;
    characterAction?: string;
    visualPrompt: string;
  };
  styleBible?: Partial<ServerStyleBible>;
  width?: number;
  height?: number;
  referenceKeyframeDataUrl?: string;
}): Promise<{ svgMarkup: string }> {
  const targetW = Math.max(256, Math.min(2160, Math.round(Number(params.width) || 1080)));
  const targetH = Math.max(256, Math.min(2160, Math.round(Number(params.height) || 1920)));
  const referenceKeyframeDataUrl = params.referenceKeyframeDataUrl ?? '';

  const ai = getAiClient();
  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

  if (typeof referenceKeyframeDataUrl === 'string' && referenceKeyframeDataUrl.startsWith('data:image/')) {
    const parsedRef = parseDataUrl(referenceKeyframeDataUrl);
    if (parsedRef) {
      parts.push({
        inlineData: {
          mimeType: parsedRef.mimeType,
          data: parsedRef.data,
        },
      });
    }
  }

  const paletteStr = Array.isArray(params.styleBible?.colorPalette)
    ? params.styleBible.colorPalette.join(', ')
    : '#0B0D11, #1E2432, #F59E0B, #F3F4F6';

  parts.push({
    text: [
      `Generate a single rich, high-detail SVG keyframe illustration for this video scene.`,
      `Canvas dimensions: ${targetW}x${targetH} (viewBox="0 0 ${targetW} ${targetH}").`,
      `CONTINUITY STYLE BIBLE (strictly preserve across all scenes):`,
      `- Characters: ${params.styleBible?.characters || 'Consistent recurring protagonist'}`,
      `- Clothing: ${params.styleBible?.clothing || 'Consistent wardrobe'}`,
      `- Locations: ${params.styleBible?.locations || 'Cohesive environment'}`,
      `- Visual Style: ${params.styleBible?.visualStyle || 'Cinematic 2D illustrated storyboard art'}`,
      `- Color Palette: ${paletteStr}`,
      parts.length > 0
        ? 'An approved reference scene keyframe is attached. Match its exact character design, wardrobe, line weight, lighting, and palette.'
        : '',
      `SCENE DETAILS:`,
      `- Title: ${params.scene.title || 'Scene'}`,
      `- Camera Angle: ${params.scene.cameraAngle || 'Medium shot'}`,
      `- Character Action: ${params.scene.characterAction || ''}`,
      `- Visual Prompt: ${params.scene.visualPrompt.trim()}`,
      `Compose a complete, atmospheric, multi-layered <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetW} ${targetH}" width="${targetW}" height="${targetH}"> with <defs> gradients, foreground/midground/background depth, expressive silhouettes, and clear focal composition. No <script> tags or external URLs.`,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts },
    config: {
      systemInstruction:
        'You are a lead concept artist and storyboard illustrator. Render a clean, atmospheric, self-contained SVG keyframe matching the exact aspect ratio and Continuity Style Bible.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          svgMarkup: { type: Type.STRING },
        },
        required: ['svgMarkup'],
      },
    },
  });

  const raw = (response.text ?? '').trim();
  const parsedJson = JSON.parse(raw || '{}') as { svgMarkup?: string };
  const svgMarkup = sanitizeSvg(parsedJson.svgMarkup || '', targetW, targetH);

  return { svgMarkup };
}

// ============================================================================
// Server-Side Live Workspace Store (Bridges Browser App <-> MCP Clients)
// ============================================================================

export function createDefaultServerFullVideo(width = 1080, height = 1920, fps = 24): ServerFullVideoState {
  return {
    scriptText: '',
    targetDurationSec: 30,
    aspectPreset: width > height ? '16:9' : width === height ? '1:1' : '9:16',
    width,
    height,
    fps,
    styleBible: {
      characters: '',
      clothing: '',
      locations: '',
      visualStyle: 'Crisp high-contrast 2D illustrated motion art with cinematic rim lighting',
      colorPalette: ['#0B0D11', '#1E2432', '#F59E0B', '#F3F4F6'],
    },
    voiceoverTrack: null,
    bgmTrack: null,
    bgmVolume: 0.25,
    scenes: [],
  };
}

function createInitialServerProject(): ServerStudioProject {
  return {
    id: `proj_${Date.now().toString(36)}`,
    name: 'FrameForge MCP Workspace',
    aspectPreset: '9:16',
    width: 1080,
    height: 1920,
    fps: 12,
    styleLock: {
      enabled: false,
      referenceFrameId: null,
      stylePrompt: 'Crisp high-contrast vector motion art, obsidian dark backdrop, warm amber highlights',
    },
    audioTrack: null,
    frames: [],
    fullVideo: createDefaultServerFullVideo(1080, 1920, 24),
    updatedAt: Date.now(),
  };
}

export function ensureFullVideo(project: ServerStudioProject): ServerFullVideoState {
  if (!project.fullVideo) {
    project.fullVideo = createDefaultServerFullVideo(project.width, project.height, 24);
  }
  return project.fullVideo;
}

export interface WorkspaceSnapshot {
  revision: number;
  lastUpdatedBy: 'init' | 'browser' | 'mcp';
  project: ServerStudioProject;
}

const workspaceEmitter = new EventEmitter();
workspaceEmitter.setMaxListeners(50);

let workspaceState: WorkspaceSnapshot = {
  revision: 1,
  lastUpdatedBy: 'init',
  project: createInitialServerProject(),
};

export function getWorkspaceSnapshot(): WorkspaceSnapshot {
  return workspaceState;
}

export function setWorkspaceFromClient(project: ServerStudioProject): WorkspaceSnapshot {
  workspaceState = {
    revision: workspaceState.revision + 1,
    lastUpdatedBy: 'browser',
    project,
  };
  return workspaceState;
}

export function mutateWorkspaceFromMcp(
  mutator: (draft: ServerStudioProject) => ServerStudioProject | void,
): WorkspaceSnapshot {
  const cloned = structuredClone(workspaceState.project);
  const maybeReturned = mutator(cloned);
  const nextProject = maybeReturned ?? cloned;
  nextProject.updatedAt = Date.now();
  workspaceState = {
    revision: workspaceState.revision + 1,
    lastUpdatedBy: 'mcp',
    project: nextProject,
  };
  workspaceEmitter.emit('mcp-update', workspaceState);
  return workspaceState;
}

export function subscribeWorkspaceEvents(listener: (snapshot: WorkspaceSnapshot) => void): () => void {
  workspaceEmitter.on('mcp-update', listener);
  return () => {
    workspaceEmitter.off('mcp-update', listener);
  };
}
