import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import {
  analyzeScriptCore,
  ensureFullVideo,
  formatGeminiError,
  generateSceneKeyframeCore,
  generateSequenceCore,
  getWorkspaceSnapshot,
  interpolateKeyframesCore,
  mutateWorkspaceFromMcp,
  normalizeAudioMimeType,
  parseDataUrl,
  ServerFullVideoScene,
  ServerStudioFrame,
  svgMarkupToDataUrl,
  transcribeAudioCore,
} from './studioCore.ts';

export const MCP_CATALOG = {
  serverName: 'frameforge-studio',
  version: '1.0.0',
  tools: [
    { name: 'get_studio_status', description: 'Inspect server health, active project summary, and AI capabilities.' },
    { name: 'get_active_project', description: 'Read current Studio frames, Full Video scenes, and Continuity Style Bible.' },
    { name: 'update_project_settings', description: 'Update project name, canvas dimensions, aspect preset, FPS, or script.' },
    { name: 'analyze_script', description: 'Break down a complete script into chronological scenes and Continuity Style Bible.' },
    { name: 'generate_scene_keyframe', description: 'Generate a style-consistent SVG keyframe for a storyboard scene.' },
    { name: 'update_scene', description: 'Edit a scene prompt, motion settings, duration, or approval status.' },
    { name: 'add_or_reorder_scenes', description: 'Add a custom scene or reorder existing storyboard scenes.' },
    { name: 'generate_animation_sequence', description: 'Generate a multi-frame Studio animation sequence (2-12 frames).' },
    { name: 'interpolate_keyframes', description: 'Generate intermediate AI frames between two keyframe images.' },
    { name: 'transcribe_voiceover', description: 'Transcribe spoken voiceover audio into script text via Gemini.' },
    { name: 'export_project_json', description: 'Export the full .frameforge.json project payload.' },
  ],
  resources: [
    { uri: 'frameforge://project/current', name: 'Active FrameForge Project' },
    { uri: 'frameforge://project/storyboard', name: 'Full Video Storyboard & Style Bible' },
    { uri: 'frameforge://capabilities', name: 'Studio Capabilities & Presets' },
  ],
  prompts: [
    { name: 'story_to_storyboard', description: 'Turn a creative concept into a complete multi-scene Full Video storyboard.' },
    { name: 'social_loop_animation', description: 'Plan and generate a looping 2D animation sequence for Studio Editor.' },
  ],
};

function sanitizeProjectForRead(includeMedia: boolean) {
  const snap = getWorkspaceSnapshot();
  const p = snap.project;
  const fv = p.fullVideo;

  return {
    revision: snap.revision,
    lastUpdatedBy: snap.lastUpdatedBy,
    id: p.id,
    name: p.name,
    aspectPreset: p.aspectPreset,
    width: p.width,
    height: p.height,
    fps: p.fps,
    styleLock: p.styleLock,
    hasAudioTrack: Boolean(p.audioTrack),
    frameCount: p.frames.length,
    frames: p.frames.map((f, idx) => ({
      index: idx,
      id: f.id,
      title: f.title,
      sourceType: f.sourceType,
      durationMultiplier: f.durationMultiplier,
      transition: f.transition,
      easing: f.easing,
      prompt: f.prompt,
      ...(includeMedia ? { imageDataUrl: f.imageDataUrl } : { hasImage: Boolean(f.imageDataUrl) }),
    })),
    fullVideo: fv
      ? {
          scriptText: fv.scriptText,
          targetDurationSec: fv.targetDurationSec,
          aspectPreset: fv.aspectPreset,
          width: fv.width,
          height: fv.height,
          fps: fv.fps,
          bgmVolume: fv.bgmVolume,
          hasVoiceoverTrack: Boolean(fv.voiceoverTrack),
          voiceoverDurationSec: fv.voiceoverTrack?.duration ?? 0,
          hasBgmTrack: Boolean(fv.bgmTrack),
          styleBible: fv.styleBible,
          sceneCount: fv.scenes.length,
          approvedCount: fv.scenes.filter((s) => s.approved).length,
          scenes: fv.scenes.map((s) => ({
            id: s.id,
            order: s.order,
            title: s.title,
            narrationText: s.narrationText,
            sceneDescription: s.sceneDescription,
            visualPrompt: s.visualPrompt,
            cameraAngle: s.cameraAngle,
            characterAction: s.characterAction,
            estimatedDurationSec: s.estimatedDurationSec,
            approved: s.approved,
            keyframeStatus: s.keyframeStatus,
            cameraMotion: s.cameraMotion,
            characterMotion: s.characterMotion,
            transition: s.transition,
            easing: s.easing,
            ...(includeMedia
              ? { keyframeDataUrl: s.keyframeDataUrl }
              : { hasKeyframe: Boolean(s.keyframeDataUrl) }),
          })),
        }
      : null,
  };
}

function mapCameraMotion(raw?: string): string {
  const valid = ['static', 'ken-burns-in', 'ken-burns-out', 'pan-left', 'pan-right', 'tilt-up'];
  return raw && valid.includes(raw) ? raw : 'ken-burns-in';
}

function mapCharacterMotion(raw?: string): string {
  const valid = ['none', 'gentle-bob', 'drift-forward', 'pulse-focus'];
  return raw && valid.includes(raw) ? raw : 'gentle-bob';
}

function mapTransition(raw?: string): string {
  const valid = ['cut', 'crossfade', 'slide-left', 'slide-up', 'zoom-in'];
  return raw && valid.includes(raw) ? raw : 'crossfade';
}

export function createFrameForgeMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: MCP_CATALOG.serverName,
      version: MCP_CATALOG.version,
    },
    {
      capabilities: {
        logging: {},
      },
    },
  );

  // --------------------------------------------------------------------------
  // Tools
  // --------------------------------------------------------------------------

  server.registerTool(
    'get_studio_status',
    {
      title: 'Get Studio Status',
      description: 'Check FrameForge Studio health, Gemini API readiness, and active project summary.',
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      const snap = getWorkspaceSnapshot();
      const fv = snap.project.fullVideo;
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                server: MCP_CATALOG.serverName,
                version: MCP_CATALOG.version,
                geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
                workspaceRevision: snap.revision,
                lastUpdatedBy: snap.lastUpdatedBy,
                projectName: snap.project.name,
                studioCanvas: `${snap.project.width}x${snap.project.height} @ ${snap.project.fps}fps`,
                studioFrameCount: snap.project.frames.length,
                fullVideoCanvas: fv ? `${fv.width}x${fv.height} @ ${fv.fps}fps` : null,
                fullVideoSceneCount: fv?.scenes.length ?? 0,
                fullVideoApprovedCount: fv?.scenes.filter((s) => s.approved).length ?? 0,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'get_active_project',
    {
      title: 'Get Active Project',
      description:
        'Retrieve the active FrameForge Studio project including Studio frames, Full Video Generator scenes, and Continuity Style Bible.',
      inputSchema: {
        includeMedia: z
          .boolean()
          .optional()
          .describe('Include base64 data URLs for frames/keyframes (defaults to false to keep output compact).'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ includeMedia = false }) => {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(sanitizeProjectForRead(includeMedia), null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    'update_project_settings',
    {
      title: 'Update Project Settings',
      description: 'Update FrameForge project name, Studio/Full Video canvas size, aspect preset, FPS, or script.',
      inputSchema: {
        name: z.string().min(1).max(120).optional(),
        workspace: z.enum(['studio', 'full-video', 'both']).optional().describe('Which workspace dimensions/fps to update.'),
        aspectPreset: z.enum(['9:16', '1:1', '16:9', '4:5', 'custom']).optional(),
        width: z.number().int().min(256).max(2160).optional(),
        height: z.number().int().min(256).max(2160).optional(),
        fps: z.number().int().min(1).max(60).optional(),
        scriptText: z.string().max(50000).optional(),
        targetDurationSec: z.number().min(5).max(600).optional(),
        bgmVolume: z.number().min(0).max(1).optional(),
      },
    },
    async (args) => {
      const target = args.workspace ?? 'full-video';
      const snap = mutateWorkspaceFromMcp((draft) => {
        if (args.name) draft.name = args.name.trim();
        const fv = ensureFullVideo(draft);

        if (target === 'studio' || target === 'both') {
          if (args.aspectPreset) draft.aspectPreset = args.aspectPreset;
          if (args.width) draft.width = args.width;
          if (args.height) draft.height = args.height;
          if (args.fps) draft.fps = args.fps;
        }
        if (target === 'full-video' || target === 'both') {
          if (args.aspectPreset) fv.aspectPreset = args.aspectPreset;
          if (args.width) fv.width = args.width;
          if (args.height) fv.height = args.height;
          if (args.fps) fv.fps = args.fps;
        }
        if (typeof args.scriptText === 'string') fv.scriptText = args.scriptText;
        if (typeof args.targetDurationSec === 'number') fv.targetDurationSec = args.targetDurationSec;
        if (typeof args.bgmVolume === 'number') fv.bgmVolume = args.bgmVolume;
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                updated: true,
                revision: snap.revision,
                project: sanitizeProjectForRead(false),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'analyze_script',
    {
      title: 'Analyze Script into Storyboard',
      description:
        'Analyze a complete video script with Gemini into chronological scenes, camera/character motions, durations, and a Continuity Style Bible.',
      inputSchema: {
        scriptText: z.string().min(5).max(50000).describe('Full video script or narration text.'),
        targetDurationSec: z.number().min(5).max(600).optional().describe('Target duration in seconds (default 30).'),
        width: z.number().int().min(256).max(2160).optional(),
        height: z.number().int().min(256).max(2160).optional(),
        applyToProject: z
          .boolean()
          .optional()
          .describe('Save generated styleBible and unapproved scenes directly to the active project (default true).'),
      },
    },
    async ({ scriptText, targetDurationSec, width, height, applyToProject = true }) => {
      try {
        const current = getWorkspaceSnapshot().project;
        const fv = current.fullVideo;
        const targetW = width ?? fv?.width ?? current.width;
        const targetH = height ?? fv?.height ?? current.height;
        const targetDur = targetDurationSec ?? fv?.targetDurationSec ?? 30;
        const voDur = fv?.voiceoverTrack?.duration ?? 0;

        const result = await analyzeScriptCore({
          scriptText,
          targetDurationSec: targetDur,
          width: targetW,
          height: targetH,
          voiceoverDurationSec: voDur,
        });

        const baseTs = Date.now();
        const scenes: ServerFullVideoScene[] = (result.scenes ?? []).map((sc, idx) => ({
          id: `sc_${baseTs.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          order: idx + 1,
          title: sc.title || `Scene ${idx + 1}`,
          narrationText: sc.narrationText || '',
          sceneDescription: sc.sceneDescription || '',
          visualPrompt: sc.visualPrompt || '',
          cameraAngle: sc.cameraAngle || 'Medium shot',
          characterAction: sc.characterAction || '',
          estimatedDurationSec: Math.max(0.5, Number(sc.estimatedDurationSec) || 3),
          approved: false,
          keyframeDataUrl: null,
          keyframeStatus: 'idle',
          cameraMotion: mapCameraMotion(sc.suggestedCameraMotion),
          characterMotion: mapCharacterMotion(sc.suggestedCharacterMotion),
          transition: mapTransition(sc.suggestedTransition),
          easing: 'ease-in-out',
        }));

        let revision = getWorkspaceSnapshot().revision;
        if (applyToProject) {
          const snap = mutateWorkspaceFromMcp((draft) => {
            const nextFv = ensureFullVideo(draft);
            nextFv.scriptText = scriptText;
            nextFv.targetDurationSec = targetDur;
            nextFv.width = targetW;
            nextFv.height = targetH;
            nextFv.styleBible = result.styleBible;
            nextFv.scenes = scenes;
          });
          revision = snap.revision;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  appliedToProject: applyToProject,
                  revision,
                  styleBible: result.styleBible,
                  sceneCount: scenes.length,
                  scenes,
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        const { message } = formatGeminiError(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'generate_scene_keyframe',
    {
      title: 'Generate Scene Keyframe',
      description:
        'Generate a Continuity Style Bible-consistent SVG keyframe for a sceneId in the active project or a standalone visual prompt.',
      inputSchema: {
        sceneId: z.string().optional().describe('Target scene ID in the active Full Video storyboard.'),
        visualPrompt: z.string().optional().describe('Override or standalone visual prompt for keyframe generation.'),
        title: z.string().optional(),
        cameraAngle: z.string().optional(),
        characterAction: z.string().optional(),
        referenceSceneId: z
          .string()
          .optional()
          .describe('Optional scene ID whose ready keyframe is passed as a visual continuity reference.'),
        attachToScene: z
          .boolean()
          .optional()
          .describe('Save generated keyframe onto the target sceneId (default true).'),
        includeSvgMarkup: z
          .boolean()
          .optional()
          .describe('Include raw SVG markup in the tool response (default false).'),
      },
    },
    async ({
      sceneId,
      visualPrompt,
      title,
      cameraAngle,
      characterAction,
      referenceSceneId,
      attachToScene = true,
      includeSvgMarkup = false,
    }) => {
      try {
        const snap = getWorkspaceSnapshot();
        const fv = snap.project.fullVideo;
        const targetScene = sceneId ? fv?.scenes.find((s) => s.id === sceneId) : undefined;

        if (sceneId && !targetScene) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Scene ID "${sceneId}" was not found in active project.` }],
          };
        }

        const effectivePrompt = visualPrompt?.trim() || targetScene?.visualPrompt?.trim() || '';
        if (!effectivePrompt) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Provide a visualPrompt or a sceneId that already has a visualPrompt.',
              },
            ],
          };
        }

        const refScene = referenceSceneId
          ? fv?.scenes.find((s) => s.id === referenceSceneId && s.keyframeDataUrl)
          : fv?.scenes.find((s) => s.id !== sceneId && s.approved && s.keyframeDataUrl);

        const targetW = fv?.width ?? snap.project.width;
        const targetH = fv?.height ?? snap.project.height;

        const { svgMarkup } = await generateSceneKeyframeCore({
          scene: {
            title: title ?? targetScene?.title ?? 'Scene',
            cameraAngle: cameraAngle ?? targetScene?.cameraAngle ?? 'Medium shot',
            characterAction: characterAction ?? targetScene?.characterAction ?? '',
            visualPrompt: effectivePrompt,
          },
          styleBible: fv?.styleBible,
          width: targetW,
          height: targetH,
          referenceKeyframeDataUrl: refScene?.keyframeDataUrl ?? '',
        });

        const keyframeDataUrl = svgMarkupToDataUrl(svgMarkup);
        let revision = snap.revision;

        if (attachToScene && targetScene) {
          const updated = mutateWorkspaceFromMcp((draft) => {
            const draftFv = ensureFullVideo(draft);
            draftFv.scenes = draftFv.scenes.map((sc) =>
              sc.id === targetScene.id
                ? {
                    ...sc,
                    visualPrompt: effectivePrompt,
                    keyframeDataUrl,
                    keyframeStatus: 'ready',
                    keyframeError: undefined,
                  }
                : sc,
            );
          });
          revision = updated.revision;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  generated: true,
                  attachedToSceneId: attachToScene && targetScene ? targetScene.id : null,
                  revision,
                  width: targetW,
                  height: targetH,
                  dataUrlLength: keyframeDataUrl.length,
                  ...(includeSvgMarkup ? { svgMarkup } : {}),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        const { message } = formatGeminiError(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'update_scene',
    {
      title: 'Update Storyboard Scene',
      description: 'Modify a scene’s narration, visual prompt, duration, animation motion, transition, or approval state.',
      inputSchema: {
        sceneId: z.string().min(1),
        title: z.string().optional(),
        narrationText: z.string().optional(),
        sceneDescription: z.string().optional(),
        visualPrompt: z.string().optional(),
        cameraAngle: z.string().optional(),
        characterAction: z.string().optional(),
        estimatedDurationSec: z.number().min(0.2).max(120).optional(),
        cameraMotion: z
          .enum(['static', 'ken-burns-in', 'ken-burns-out', 'pan-left', 'pan-right', 'tilt-up'])
          .optional(),
        characterMotion: z.enum(['none', 'gentle-bob', 'drift-forward', 'pulse-focus']).optional(),
        transition: z.enum(['cut', 'crossfade', 'slide-left', 'slide-up', 'zoom-in']).optional(),
        easing: z.enum(['linear', 'ease-in-out', 'ease-out', 'ease-in']).optional(),
        approved: z.boolean().optional(),
      },
    },
    async ({ sceneId, ...patch }) => {
      const current = getWorkspaceSnapshot().project.fullVideo;
      const existing = current?.scenes.find((s) => s.id === sceneId);
      if (!existing) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Scene ID "${sceneId}" not found.` }],
        };
      }

      const snap = mutateWorkspaceFromMcp((draft) => {
        const fv = ensureFullVideo(draft);
        fv.scenes = fv.scenes.map((sc) => {
          if (sc.id !== sceneId) return sc;
          return {
            ...sc,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.narrationText !== undefined ? { narrationText: patch.narrationText } : {}),
            ...(patch.sceneDescription !== undefined ? { sceneDescription: patch.sceneDescription } : {}),
            ...(patch.visualPrompt !== undefined ? { visualPrompt: patch.visualPrompt } : {}),
            ...(patch.cameraAngle !== undefined ? { cameraAngle: patch.cameraAngle } : {}),
            ...(patch.characterAction !== undefined ? { characterAction: patch.characterAction } : {}),
            ...(patch.estimatedDurationSec !== undefined
              ? { estimatedDurationSec: patch.estimatedDurationSec }
              : {}),
            ...(patch.cameraMotion !== undefined ? { cameraMotion: patch.cameraMotion } : {}),
            ...(patch.characterMotion !== undefined ? { characterMotion: patch.characterMotion } : {}),
            ...(patch.transition !== undefined ? { transition: patch.transition } : {}),
            ...(patch.easing !== undefined ? { easing: patch.easing } : {}),
            ...(patch.approved !== undefined ? { approved: patch.approved } : {}),
          };
        });
      });

      const updatedScene = snap.project.fullVideo?.scenes.find((s) => s.id === sceneId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                updated: true,
                revision: snap.revision,
                scene: updatedScene ? { ...updatedScene, keyframeDataUrl: updatedScene.keyframeDataUrl ? '[present]' : null } : null,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'add_or_reorder_scenes',
    {
      title: 'Add or Reorder Scenes',
      description: 'Add a new scene to the Full Video storyboard or reorder existing scenes by ID array.',
      inputSchema: {
        action: z.enum(['add', 'reorder', 'remove']),
        scene: z
          .object({
            title: z.string().min(1),
            narrationText: z.string().default(''),
            sceneDescription: z.string().default(''),
            visualPrompt: z.string().min(1),
            cameraAngle: z.string().default('Medium shot'),
            characterAction: z.string().default(''),
            estimatedDurationSec: z.number().min(0.2).max(120).default(3),
          })
          .optional(),
        orderedSceneIds: z.array(z.string()).optional(),
        removeSceneId: z.string().optional(),
      },
    },
    async ({ action, scene, orderedSceneIds, removeSceneId }) => {
      const snap = mutateWorkspaceFromMcp((draft) => {
        const fv = ensureFullVideo(draft);
        if (action === 'add' && scene) {
          const newScene: ServerFullVideoScene = {
            id: `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            order: fv.scenes.length + 1,
            title: scene.title,
            narrationText: scene.narrationText,
            sceneDescription: scene.sceneDescription,
            visualPrompt: scene.visualPrompt,
            cameraAngle: scene.cameraAngle,
            characterAction: scene.characterAction,
            estimatedDurationSec: scene.estimatedDurationSec,
            approved: false,
            keyframeDataUrl: null,
            keyframeStatus: 'idle',
            cameraMotion: 'ken-burns-in',
            characterMotion: 'gentle-bob',
            transition: 'crossfade',
            easing: 'ease-in-out',
          };
          fv.scenes = [...fv.scenes, newScene];
        } else if (action === 'reorder' && orderedSceneIds?.length) {
          const byId = new Map(fv.scenes.map((s) => [s.id, s]));
          const reordered: ServerFullVideoScene[] = [];
          for (const id of orderedSceneIds) {
            const match = byId.get(id);
            if (match) {
              reordered.push(match);
              byId.delete(id);
            }
          }
          for (const leftover of byId.values()) {
            reordered.push(leftover);
          }
          fv.scenes = reordered.map((s, idx) => ({ ...s, order: idx + 1 }));
        } else if (action === 'remove' && removeSceneId) {
          fv.scenes = fv.scenes
            .filter((s) => s.id !== removeSceneId)
            .map((s, idx) => ({ ...s, order: idx + 1 }));
        }
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                revision: snap.revision,
                sceneCount: snap.project.fullVideo?.scenes.length ?? 0,
                sceneIds: snap.project.fullVideo?.scenes.map((s) => ({ id: s.id, order: s.order, title: s.title })) ?? [],
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'generate_animation_sequence',
    {
      title: 'Generate Animation Sequence',
      description:
        'Generate 2-12 sequential SVG frames for Studio Editor using Gemini and optionally apply them to the active project.',
      inputSchema: {
        prompt: z.string().min(3).max(4000),
        frameCount: z.number().int().min(2).max(12).optional(),
        width: z.number().int().min(256).max(2160).optional(),
        height: z.number().int().min(256).max(2160).optional(),
        styleLockPrompt: z.string().optional(),
        replaceExisting: z.boolean().optional(),
        applyToProject: z.boolean().optional(),
      },
    },
    async ({
      prompt,
      frameCount = 6,
      width,
      height,
      styleLockPrompt,
      replaceExisting = false,
      applyToProject = true,
    }) => {
      try {
        const current = getWorkspaceSnapshot().project;
        const targetW = width ?? current.width;
        const targetH = height ?? current.height;
        const effectiveStyleLock =
          styleLockPrompt ?? (current.styleLock.enabled ? current.styleLock.stylePrompt : '');

        const result = await generateSequenceCore({
          prompt,
          frameCount,
          width: targetW,
          height: targetH,
          styleLockPrompt: effectiveStyleLock,
        });

        const baseTs = Date.now();
        const studioFrames: ServerStudioFrame[] = result.frames.map((f, idx) => ({
          id: `frm_${baseTs.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          title: f.title,
          sourceType: 'ai',
          imageDataUrl: svgMarkupToDataUrl(f.svgMarkup),
          prompt,
          durationMultiplier: 1,
          transition: idx === result.frames.length - 1 ? 'cut' : 'crossfade',
          easing: 'ease-in-out',
          createdAt: baseTs + idx,
        }));

        let revision = getWorkspaceSnapshot().revision;
        if (applyToProject) {
          const snap = mutateWorkspaceFromMcp((draft) => {
            draft.width = targetW;
            draft.height = targetH;
            draft.frames = replaceExisting ? studioFrames : [...draft.frames, ...studioFrames];
          });
          revision = snap.revision;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  appliedToProject: applyToProject,
                  revision,
                  styleSummary: result.styleSummary,
                  generatedCount: studioFrames.length,
                  frames: result.frames.map((f, idx) => ({
                    index: idx,
                    title: f.title,
                    motionNote: f.motionNote,
                    svgBytes: f.svgMarkup.length,
                  })),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        const { message } = formatGeminiError(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'interpolate_keyframes',
    {
      title: 'Interpolate Keyframes',
      description: 'Generate 1-8 intermediate AI SVG frames bridging two Studio frame IDs or image data URLs.',
      inputSchema: {
        startFrameId: z.string().optional(),
        endFrameId: z.string().optional(),
        startImageDataUrl: z.string().optional(),
        endImageDataUrl: z.string().optional(),
        stepCount: z.number().int().min(1).max(8).optional(),
        motionDirective: z.string().optional(),
        insertAfterStartFrame: z.boolean().optional(),
      },
    },
    async ({
      startFrameId,
      endFrameId,
      startImageDataUrl,
      endImageDataUrl,
      stepCount = 4,
      motionDirective = '',
      insertAfterStartFrame = true,
    }) => {
      try {
        const current = getWorkspaceSnapshot().project;
        const startFrame = startFrameId ? current.frames.find((f) => f.id === startFrameId) : undefined;
        const endFrame = endFrameId ? current.frames.find((f) => f.id === endFrameId) : undefined;
        const startUrl = startImageDataUrl ?? startFrame?.imageDataUrl;
        const endUrl = endImageDataUrl ?? endFrame?.imageDataUrl;

        if (!startUrl || !endUrl) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'Provide valid start/end frame IDs or image data URLs.' }],
          };
        }

        const result = await interpolateKeyframesCore({
          startImageDataUrl: startUrl,
          endImageDataUrl: endUrl,
          stepCount,
          width: current.width,
          height: current.height,
          motionDirective,
        });

        let revision = getWorkspaceSnapshot().revision;
        if (insertAfterStartFrame && result.frames.length > 0) {
          const baseTs = Date.now();
          const newFrames: ServerStudioFrame[] = result.frames.map((f, idx) => ({
            id: `frm_${baseTs.toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            title: f.title,
            sourceType: 'interpolated',
            imageDataUrl: svgMarkupToDataUrl(f.svgMarkup),
            durationMultiplier: 1,
            transition: 'crossfade',
            easing: 'ease-in-out',
            createdAt: baseTs + idx,
          }));

          const snap = mutateWorkspaceFromMcp((draft) => {
            const idx = startFrameId ? draft.frames.findIndex((f) => f.id === startFrameId) : -1;
            const insertPos = idx >= 0 ? idx + 1 : draft.frames.length;
            const updated = [...draft.frames];
            updated.splice(insertPos, 0, ...newFrames);
            draft.frames = updated;
          });
          revision = snap.revision;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  revision,
                  generatedSteps: result.frames.length,
                  titles: result.frames.map((f) => f.title),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        const { message } = formatGeminiError(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'transcribe_voiceover',
    {
      title: 'Transcribe Voiceover Audio',
      description: 'Transcribe base64 or data-URL voiceover narration audio using Gemini v1beta transcription.',
      inputSchema: {
        audioDataUrl: z.string().optional().describe('Audio data URL (e.g. data:audio/wav;base64,...).'),
        audioBase64: z.string().optional().describe('Raw base64 audio bytes if not using audioDataUrl.'),
        mimeType: z.string().optional().describe('Audio MIME type (e.g. audio/wav, audio/mp3, audio/webm).'),
        applyToScript: z.boolean().optional().describe('Store transcript into fullVideo.scriptText (default true).'),
      },
    },
    async ({ audioDataUrl, audioBase64, mimeType, applyToScript = true }) => {
      try {
        let parsed: { mimeType: string; data: string } | null = null;
        if (audioDataUrl) {
          parsed = parseDataUrl(audioDataUrl);
        } else if (audioBase64 && mimeType) {
          const cleanMime = normalizeAudioMimeType(mimeType);
          if (cleanMime.startsWith('audio/')) {
            parsed = { mimeType: cleanMime, data: audioBase64.replace(/\s+/g, '') };
          }
        }

        if (!parsed || !parsed.mimeType.startsWith('audio/') || !parsed.data) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'Provide a valid audioDataUrl or audioBase64 + audio/* mimeType.' }],
          };
        }

        const { transcript } = await transcribeAudioCore(parsed);
        let revision = getWorkspaceSnapshot().revision;

        if (applyToScript) {
          const snap = mutateWorkspaceFromMcp((draft) => {
            const fv = ensureFullVideo(draft);
            fv.scriptText = transcript;
          });
          revision = snap.revision;
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ transcript, appliedToScript: applyToScript, revision }, null, 2),
            },
          ],
        };
      } catch (err) {
        const { message } = formatGeminiError(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'export_project_json',
    {
      title: 'Export Project JSON',
      description: 'Return the complete .frameforge.json project object for backup or loading into FrameForge Studio.',
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      const snap = getWorkspaceSnapshot();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(snap.project, null, 2),
          },
        ],
      };
    },
  );

  // --------------------------------------------------------------------------
  // Resources
  // --------------------------------------------------------------------------

  server.registerResource(
    'active-project',
    'frameforge://project/current',
    {
      title: 'Active FrameForge Project',
      description: 'Live snapshot of the active FrameForge Studio project and scenes.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(sanitizeProjectForRead(false), null, 2),
        },
      ],
    }),
  );

  server.registerResource(
    'storyboard',
    'frameforge://project/storyboard',
    {
      title: 'Full Video Storyboard & Continuity Style Bible',
      description: 'Continuity Style Bible, script, and scene breakdown for the active project.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const snap = getWorkspaceSnapshot();
      const fv = snap.project.fullVideo;
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                revision: snap.revision,
                scriptText: fv?.scriptText ?? '',
                targetDurationSec: fv?.targetDurationSec ?? 30,
                styleBible: fv?.styleBible ?? null,
                scenes: (fv?.scenes ?? []).map((s) => ({
                  ...s,
                  keyframeDataUrl: s.keyframeDataUrl ? '[present]' : null,
                })),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerResource(
    'capabilities',
    'frameforge://capabilities',
    {
      title: 'FrameForge Studio Capabilities',
      description: 'Supported aspect presets, animation motions, transitions, easings, and export formats.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              aspectPresets: [
                { id: '9:16', width: 1080, height: 1920 },
                { id: '1:1', width: 1080, height: 1080 },
                { id: '16:9', width: 1920, height: 1080 },
                { id: '4:5', width: 1080, height: 1350 },
              ],
              cameraMotions: ['static', 'ken-burns-in', 'ken-burns-out', 'pan-left', 'pan-right', 'tilt-up'],
              characterMotions: ['none', 'gentle-bob', 'drift-forward', 'pulse-focus'],
              transitions: ['cut', 'crossfade', 'slide-left', 'slide-up', 'zoom-in'],
              easings: ['linear', 'ease-in-out', 'ease-out', 'ease-in'],
              exportFormats: ['mp4', 'webm', 'gif', 'png-zip'],
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  // --------------------------------------------------------------------------
  // Prompts
  // --------------------------------------------------------------------------

  server.registerPrompt(
    'story_to_storyboard',
    {
      title: 'Story to Full Video Storyboard',
      description: 'Guide an AI assistant to convert a short concept into a full scene-by-scene storyboard in FrameForge.',
      argsSchema: {
        concept: z.string().describe('Core story idea or topic.'),
        aspectRatio: z.enum(['9:16', '16:9', '1:1']).optional(),
        durationSec: z.string().optional(),
      },
    },
    ({ concept, aspectRatio = '9:16', durationSec = '30' }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Build a complete FrameForge Full Video storyboard for this concept: "${concept}".`,
              `Target format: ${aspectRatio}, target duration: ${durationSec}s.`,
              `1. Call update_project_settings to match the aspect ratio and target duration.`,
              `2. Write a cohesive spoken narration script and call analyze_script with applyToProject=true.`,
              `3. Inspect the returned scenes, then call generate_scene_keyframe for each scene (passing the first ready scene as referenceSceneId to maintain strict character/palette continuity).`,
              `4. Present a summary of all generated scenes for user review (do NOT auto-approve scenes without user confirmation).`,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'social_loop_animation',
    {
      title: 'Create Looping Studio Animation',
      description: 'Plan and generate a looping multi-frame animation in Studio Editor.',
      argsSchema: {
        concept: z.string().describe('Motion concept or visual hook.'),
        frameCount: z.string().optional(),
      },
    },
    ({ concept, frameCount = '6' }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Create a ${frameCount}-frame looping animation in FrameForge Studio Editor for: "${concept}".`,
              `Call get_active_project to inspect current dimensions and styleLock, then call generate_animation_sequence with applyToProject=true.`,
            ].join('\n'),
          },
        },
      ],
    }),
  );

  return server;
}

export function verifyMcpAuthHeader(authHeader: string | undefined): boolean {
  const configuredToken = process.env.MCP_AUTH_TOKEN?.trim();
  if (!configuredToken) return true;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice('Bearer '.length).trim();
  const expectedDigest = crypto.createHash('sha256').update(configuredToken).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export async function handleMcpHttpRequest(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  if (!verifyMcpAuthHeader(req.headers.authorization)) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: valid Bearer token required.' },
        id: null,
      }),
    );
    return;
  }

  if (req.method === 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST, OPTIONS');
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method Not Allowed. Use POST for stateless Streamable HTTP MCP requests.' },
        id: null,
      }),
    );
    return;
  }

  const server = createFrameForgeMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.method === 'POST' ? req.body : undefined);
  } catch (err) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal MCP transport error',
          },
          id: null,
        }),
      );
    }
  }
}
