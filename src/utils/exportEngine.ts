import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import JSZip from 'jszip';
import { ExportFormat, FullVideoProjectState, StudioProject } from '../types/studio';
import {
  drawAnimatedSceneFrame,
  drawTransitionComposite,
  loadImageElement,
} from './canvasEngine';

export interface ExportOptions {
  format: ExportFormat;
  fps: number;
  scale: number; // 1.0, 0.75, 0.5
  includeAudio: boolean;
  allowSilentMp4?: boolean;
}

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'encoding' | 'packaging' | 'done';
  percent: number;
  detail: string;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  hasAudio: boolean;
  audioStatusLabel: string;
  note?: string;
}

export interface ExportCapabilities {
  h264Supported: boolean;
  h264Codec: string | null;
  aacSupported: boolean;
  aacSampleRate: 48000 | 44100 | null;
  webmSupported: boolean;
}

export async function detectExportAudioCapabilities(
  width = 1080,
  height = 1920,
  fps = 24,
): Promise<ExportCapabilities> {
  const evenW = makeEven(width);
  const evenH = makeEven(height);
  let h264Codec: string | null = null;

  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    const codecCandidates = ['avc1.42001f', 'avc1.42E01E', 'avc1.4d002a'];
    for (const codec of codecCandidates) {
      try {
        const check = await VideoEncoder.isConfigSupported({
          codec,
          width: evenW,
          height: evenH,
          bitrate: 5_000_000,
          framerate: fps,
        });
        if (check.supported) {
          h264Codec = codec;
          break;
        }
      } catch {
        // Try next codec
      }
    }
  }

  let aacSampleRate: 48000 | 44100 | null = null;
  if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
    for (const sampleRate of [48000, 44100] as const) {
      try {
        const audioCheck = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          numberOfChannels: 2,
          sampleRate,
          bitrate: 128_000,
        });
        if (audioCheck.supported) {
          aacSampleRate = sampleRate;
          break;
        }
      } catch {
        // Try fallback sample rate
      }
    }
  }

  const webmSupported =
    typeof MediaRecorder !== 'undefined' &&
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].some((m) =>
      MediaRecorder.isTypeSupported(m),
    );

  return {
    h264Supported: Boolean(h264Codec),
    h264Codec,
    aacSupported: Boolean(aacSampleRate),
    aacSampleRate,
    webmSupported,
  };
}

export function computeNarrationSceneDurations(
  scenes: Array<{ narrationText: string }>,
  targetAudioDur: number,
): number[] {
  const n = scenes.length;
  if (n === 0) return [];

  const totalTarget = Math.max(0.5, Number(targetAudioDur) || 30);
  const weights = scenes.map((s) =>
    Math.max(3, s.narrationText.trim().split(/\s+/).filter(Boolean).length),
  );

  // Never let a static minimum duration exceed the voiceover duration across many short scenes.
  const avgSec = totalTarget / n;
  const minDur = Math.min(1.5, Math.min(avgSec, Math.max(0.2, avgSec * 0.35)));
  const precision = avgSec < 1.5 ? 2 : 1;
  const roundTo = (v: number) => Number(v.toFixed(precision));

  const durations = new Array<number>(n).fill(0);
  const locked = new Array<boolean>(n).fill(false);
  let remainingBudget = totalTarget;

  // Iteratively lock scenes whose proportional share drops below minDur.
  while (true) {
    let unlockedWeight = 0;
    for (let i = 0; i < n; i++) {
      if (!locked[i]) unlockedWeight += weights[i];
    }
    if (unlockedWeight <= 0) break;

    let newlyLocked = false;
    for (let i = 0; i < n; i++) {
      if (locked[i]) continue;
      const share = (weights[i] / unlockedWeight) * remainingBudget;
      if (share < minDur) {
        durations[i] = minDur;
        locked[i] = true;
        remainingBudget = Math.max(0, remainingBudget - minDur);
        newlyLocked = true;
      }
    }
    if (!newlyLocked) {
      for (let i = 0; i < n; i++) {
        if (!locked[i]) {
          durations[i] = (weights[i] / unlockedWeight) * remainingBudget;
        }
      }
      break;
    }
  }

  const rounded = durations.map((d) => Math.max(0.2, roundTo(d)));
  const roundedSum = rounded.reduce((a, b) => a + b, 0);
  const drift = roundTo(totalTarget - roundedSum);
  if (Math.abs(drift) > 0) {
    let longestIdx = 0;
    for (let i = 1; i < rounded.length; i++) {
      if (rounded[i] > rounded[longestIdx]) longestIdx = i;
    }
    const adjusted = roundTo(rounded[longestIdx] + drift);
    if (adjusted >= Math.min(0.2, minDur)) {
      rounded[longestIdx] = adjusted;
    }
  }
  return rounded;
}

export function computeStudioFrameHoldPlan(
  sceneDurationSec: number,
  studioFps = 6,
): { subSamples: number; multipliers: number[] } {
  const safeFps = Math.max(1, studioFps);
  const dur = Math.max(0.25, Number(sceneDurationSec) || 1);
  const maxFrameSec = 4 / safeFps;
  const subSamples = Math.max(3, Math.ceil(dur / maxFrameSec));
  const totalMultNeeded = dur * safeFps;
  const avgMult = Math.max(0.5, Math.min(4, totalMultNeeded / subSamples));
  const baseMult = Math.max(0.5, Math.min(4, Number(avgMult.toFixed(2))));

  const multipliers = new Array<number>(subSamples).fill(baseMult);
  const firstSum = baseMult * (subSamples - 1);
  const remainderMult = Number((totalMultNeeded - firstSum).toFixed(2));
  multipliers[subSamples - 1] = Math.max(0.5, Math.min(4, remainderMult));

  return { subSamples, multipliers };
}

function makeEven(n: number): number {
  const rounded = Math.max(16, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

export function computeTotalDurationSec(project: StudioProject, fps: number): number {
  if (project.frames.length === 0) return 0;
  const baseFrameSec = 1 / Math.max(1, fps);
  return project.frames.reduce((acc, f) => acc + baseFrameSec * f.durationMultiplier, 0);
}

interface TimelineRenderSample {
  currentIndex: number;
  nextIndex: number | null;
  transitionProgress: number; // 0 during hold, 0..1 during transition
}

function buildRenderSamples(project: StudioProject, targetFps: number): TimelineRenderSample[] {
  const samples: TimelineRenderSample[] = [];
  const frames = project.frames;
  if (frames.length === 0) return samples;

  // Subdivide each frame according to its durationMultiplier and targetFps vs project.fps
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const durationSec = (1 / Math.max(1, project.fps)) * frame.durationMultiplier;
    const tickCount = Math.max(1, Math.round(durationSec * targetFps));
    const hasTransition = frame.transition !== 'cut' && i < frames.length - 1;
    const transitionTicks = hasTransition ? Math.max(1, Math.floor(tickCount * 0.45)) : 0;
    const holdTicks = tickCount - transitionTicks;

    for (let h = 0; h < holdTicks; h++) {
      samples.push({
        currentIndex: i,
        nextIndex: null,
        transitionProgress: 0,
      });
    }

    for (let t = 1; t <= transitionTicks; t++) {
      samples.push({
        currentIndex: i,
        nextIndex: i + 1,
        transitionProgress: t / transitionTicks,
      });
    }
  }
  return samples;
}

async function renderSingleTrackAudioBuffer(
  dataUrl: string,
  totalDurationSec: number,
  sampleRate = 48000,
): Promise<AudioBuffer> {
  const length = Math.max(1, Math.ceil(totalDurationSec * sampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const offline = new OfflineCtx(2, length, sampleRate);
  const resp = await fetch(dataUrl);
  const buf = await resp.arrayBuffer();
  const decoded = await offline.decodeAudioData(buf);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  return offline.startRendering();
}

async function encodeAudioBufferToAac(
  muxer: Muxer<ArrayBufferTarget>,
  audioBuffer: AudioBuffer,
  sampleRate: 48000 | 44100,
): Promise<void> {
  let audioErr: Error | null = null;
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => {
      audioErr = e instanceof Error ? e : new Error(String(e));
    },
  });

  audioEncoder.configure({
    codec: 'mp4a.40.2',
    numberOfChannels: 2,
    sampleRate,
    bitrate: 128_000,
  });

  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
  const chunkSamples = sampleRate; // 1s chunks

  for (let offset = 0; offset < audioBuffer.length; offset += chunkSamples) {
    if (audioErr) throw audioErr;
    const count = Math.min(chunkSamples, audioBuffer.length - offset);
    const interleaved = new Float32Array(count * 2);
    for (let k = 0; k < count; k++) {
      interleaved[k * 2] = left[offset + k];
      interleaved[k * 2 + 1] = right[offset + k];
    }
    const audioData = new AudioData({
      format: 'f32',
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: 2,
      timestamp: Math.round((offset / sampleRate) * 1_000_000),
      data: interleaved,
    });
    audioEncoder.encode(audioData);
    audioData.close();
  }

  await audioEncoder.flush();
  audioEncoder.close();
  if (audioErr) throw audioErr;
}

export async function exportProject(
  project: StudioProject,
  options: ExportOptions,
  onProgress: (p: ExportProgress) => void,
): Promise<ExportResult> {
  if (project.frames.length === 0) {
    throw new Error('Add at least one frame to the timeline before exporting.');
  }

  const safeName =
    (project.name || 'frameforge-sequence')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-|-$/g, '') || 'frameforge-sequence';

  const targetW = makeEven(project.width * options.scale);
  const targetH = makeEven(project.height * options.scale);

  onProgress({ phase: 'preparing', percent: 5, detail: 'Loading timeline frames...' });
  const loadedImages = await Promise.all(
    project.frames.map((f) => loadImageElement(f.imageDataUrl)),
  );

  // PNG Sequence ZIP Export
  if (options.format === 'png-zip') {
    const zip = new JSZip();
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    for (let i = 0; i < loadedImages.length; i++) {
      onProgress({
        phase: 'rendering',
        percent: 10 + Math.round(((i + 1) / loadedImages.length) * 70),
        detail: `Rasterizing frame ${i + 1} of ${loadedImages.length}...`,
      });
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.drawImage(loadedImages[i], 0, 0, targetW, targetH);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png');
      });
      zip.file(`frame_${String(i + 1).padStart(3, '0')}.png`, blob);
    }

    zip.file(
      'sequence-manifest.json',
      JSON.stringify(
        {
          name: project.name,
          width: targetW,
          height: targetH,
          fps: options.fps,
          frames: project.frames.map((f, idx) => ({
            file: `frame_${String(idx + 1).padStart(3, '0')}.png`,
            title: f.title,
            durationMultiplier: f.durationMultiplier,
            transition: f.transition,
            easing: f.easing,
          })),
        },
        null,
        2,
      ),
    );

    onProgress({ phase: 'packaging', percent: 90, detail: 'Compressing PNG sequence archive...' });
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    onProgress({ phase: 'done', percent: 100, detail: 'PNG sequence ready.' });
    return {
      blob: zipBlob,
      filename: `${safeName}-frames.zip`,
      mimeType: 'application/zip',
      hasAudio: false,
      audioStatusLabel: 'Image Sequence (No Audio)',
    };
  }

  const samples = buildRenderSamples(project, options.fps);
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: options.format === 'gif' });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // Animated GIF Export
  if (options.format === 'gif') {
    const gif = GIFEncoder();
    const delayMs = Math.max(20, Math.round(1000 / Math.max(1, options.fps)));

    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      const currFrame = project.frames[sample.currentIndex];
      const currImg = loadedImages[sample.currentIndex];
      const nextImg = sample.nextIndex !== null ? loadedImages[sample.nextIndex] : null;

      drawTransitionComposite(
        ctx,
        currImg,
        nextImg,
        sample.transitionProgress,
        currFrame.transition,
        currFrame.easing,
        targetW,
        targetH,
      );

      const { data } = ctx.getImageData(0, 0, targetW, targetH);
      const palette = quantize(data, 256);
      const index = applyPalette(data, palette);
      gif.writeFrame(index, targetW, targetH, {
        palette,
        delay: delayMs,
        repeat: 0,
      });

      if (i % 2 === 0 || i === samples.length - 1) {
        onProgress({
          phase: 'encoding',
          percent: 15 + Math.round(((i + 1) / samples.length) * 80),
          detail: `Encoding GIF frame ${i + 1} of ${samples.length}...`,
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    gif.finish();
    const bytes = gif.bytes();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
    onProgress({ phase: 'done', percent: 100, detail: 'Animated GIF ready.' });
    return {
      blob,
      filename: `${safeName}.gif`,
      mimeType: 'image/gif',
      hasAudio: false,
      audioStatusLabel: 'Animated GIF (Video Only)',
    };
  }

  const wantsAudio = Boolean(options.includeAudio && project.audioTrack?.dataUrl);
  const caps = await detectExportAudioCapabilities(targetW, targetH, options.fps);

  // MP4 Export via WebCodecs + mp4-muxer
  if (options.format === 'mp4') {
    if (wantsAudio && !caps.aacSupported && !options.allowSilentMp4) {
      throw new Error(
        'This browser does not support WebCodecs AAC audio encoding (mp4a.40.2), so MP4 cannot include your audio track. Switch to WebM to export with audio, or enable Video-Only MP4.',
      );
    }

    if (caps.h264Supported && caps.h264Codec) {
      const canMuxAudio = wantsAudio && caps.aacSupported && caps.aacSampleRate !== null;
      let renderedAudio: AudioBuffer | null = null;
      if (canMuxAudio && project.audioTrack?.dataUrl && caps.aacSampleRate) {
        onProgress({ phase: 'preparing', percent: 10, detail: 'Preparing AAC audio track...' });
        const durationSec = Math.max(0.5, samples.length / Math.max(1, options.fps));
        renderedAudio = await renderSingleTrackAudioBuffer(
          project.audioTrack.dataUrl,
          durationSec,
          caps.aacSampleRate,
        );
      }

      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: {
          codec: 'avc',
          width: targetW,
          height: targetH,
        },
        audio:
          canMuxAudio && caps.aacSampleRate
            ? {
                codec: 'aac',
                numberOfChannels: 2,
                sampleRate: caps.aacSampleRate,
              }
            : undefined,
        fastStart: 'in-memory',
      });

      let encoderError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => {
          encoderError = e instanceof Error ? e : new Error(String(e));
        },
      });

      encoder.configure({
        codec: caps.h264Codec,
        width: targetW,
        height: targetH,
        bitrate: 5_000_000,
        framerate: options.fps,
      });

      const frameDurationUs = Math.round(1_000_000 / Math.max(1, options.fps));

      for (let i = 0; i < samples.length; i++) {
        if (encoderError) throw encoderError;
        const sample = samples[i];
        const currFrame = project.frames[sample.currentIndex];
        const currImg = loadedImages[sample.currentIndex];
        const nextImg = sample.nextIndex !== null ? loadedImages[sample.nextIndex] : null;

        drawTransitionComposite(
          ctx,
          currImg,
          nextImg,
          sample.transitionProgress,
          currFrame.transition,
          currFrame.easing,
          targetW,
          targetH,
        );

        const videoFrame = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        encoder.encode(videoFrame, { keyFrame: i % Math.max(1, options.fps) === 0 });
        videoFrame.close();

        onProgress({
          phase: 'encoding',
          percent: 15 + Math.round(((i + 1) / samples.length) * 70),
          detail: `Encoding MP4 frame ${i + 1} of ${samples.length}...`,
        });
        if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }

      if (renderedAudio && caps.aacSampleRate) {
        onProgress({ phase: 'encoding', percent: 90, detail: 'Encoding AAC audio track...' });
        await encodeAudioBufferToAac(muxer, renderedAudio, caps.aacSampleRate);
      }

      await encoder.flush();
      encoder.close();
      if (encoderError) throw encoderError;
      muxer.finalize();

      const buffer = muxer.target.buffer;
      const blob = new Blob([buffer], { type: 'video/mp4' });
      const hasAudio = Boolean(renderedAudio);
      onProgress({ phase: 'done', percent: 100, detail: 'MP4 video ready.' });
      return {
        blob,
        filename: `${safeName}.mp4`,
        mimeType: 'video/mp4',
        hasAudio,
        audioStatusLabel: hasAudio ? 'Video + Mixed Audio' : 'Video Only (No Audio)',
        note:
          wantsAudio && !hasAudio
            ? 'Exported as Video-Only MP4 as requested because AAC audio encoding is unavailable in this browser.'
            : undefined,
      };
    }
    // Fall through to WebM MediaRecorder if WebCodecs H.264 isn't supported in this browser
  }

  // WebM Export (or fallback when MP4 H.264 WebCodecs is unavailable)
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const stream = canvas.captureStream(options.fps);
  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  let webmAudioAttached = false;

  if (wantsAudio && project.audioTrack?.dataUrl) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      const resp = await fetch(project.audioTrack.dataUrl);
      const buf = await resp.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(buf);
      const dest = audioCtx.createMediaStreamDestination();
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = decoded;
      audioSource.connect(dest);
      const tracks = dest.stream.getAudioTracks();
      tracks.forEach((track) => stream.addTrack(track));
      webmAudioAttached = tracks.length > 0;
    } catch (err) {
      await audioCtx?.close().catch(() => {});
      throw new Error(
        `Failed to attach audio track to WebM export: ${err instanceof Error ? err.message : 'audio decode error'}`,
      );
    }
  }

  const recorder = new MediaRecorder(stream, {
    mimeType: selectedMime,
    videoBitsPerSecond: 4_500_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stopPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: 'video/webm' }));
    };
  });

  recorder.start();
  if (audioSource) audioSource.start(0);

  const frameDelayMs = 1000 / Math.max(1, options.fps);
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const currFrame = project.frames[sample.currentIndex];
    const currImg = loadedImages[sample.currentIndex];
    const nextImg = sample.nextIndex !== null ? loadedImages[sample.nextIndex] : null;

    drawTransitionComposite(
      ctx,
      currImg,
      nextImg,
      sample.transitionProgress,
      currFrame.transition,
      currFrame.easing,
      targetW,
      targetH,
    );

    onProgress({
      phase: 'encoding',
      percent: 15 + Math.round(((i + 1) / samples.length) * 80),
      detail: `Recording WebM frame ${i + 1} of ${samples.length}...`,
    });
    await new Promise((r) => setTimeout(r, frameDelayMs));
  }

  if (audioSource) {
    try {
      audioSource.stop();
    } catch {
      // Ignore already stopped
    }
  }
  if (audioCtx) {
    await audioCtx.close().catch(() => {});
  }
  recorder.stop();

  const webmBlob = await stopPromise;
  onProgress({ phase: 'done', percent: 100, detail: 'WebM video ready.' });

  const fellBackFromMp4 = options.format === 'mp4';
  return {
    blob: webmBlob,
    filename: `${safeName}.webm`,
    mimeType: 'video/webm',
    hasAudio: webmAudioAttached,
    audioStatusLabel: webmAudioAttached ? 'Video + Mixed Audio' : 'Video Only (No Audio)',
    note: fellBackFromMp4
      ? `This browser lacks H.264 WebCodecs encoding; exported as high-bitrate WebM (${webmAudioAttached ? 'with audio' : 'video only'}) instead.`
      : undefined,
  };
}

async function renderMixedAudioBuffer(
  fullVideo: FullVideoProjectState,
  totalDurationSec: number,
  sampleRate = 48000,
): Promise<AudioBuffer | null> {
  if (!fullVideo.voiceoverTrack && !fullVideo.bgmTrack) return null;

  const length = Math.max(1, Math.ceil(totalDurationSec * sampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is unavailable in this browser for audio mixing.');
  }

  const offline = new OfflineCtx(2, length, sampleRate);

  const decodeTrack = async (dataUrl: string) => {
    const resp = await fetch(dataUrl);
    const buf = await resp.arrayBuffer();
    return offline.decodeAudioData(buf);
  };

  let attachedAny = false;

  if (fullVideo.voiceoverTrack?.dataUrl) {
    const voBuf = await decodeTrack(fullVideo.voiceoverTrack.dataUrl);
    const voSrc = offline.createBufferSource();
    voSrc.buffer = voBuf;
    const voGain = offline.createGain();
    voGain.gain.value = 1.0;
    voSrc.connect(voGain);
    voGain.connect(offline.destination);
    voSrc.start(0);
    attachedAny = true;
  }

  if (fullVideo.bgmTrack?.dataUrl) {
    const bgmBuf = await decodeTrack(fullVideo.bgmTrack.dataUrl);
    const bgmSrc = offline.createBufferSource();
    bgmSrc.buffer = bgmBuf;
    bgmSrc.loop = true;
    const bgmGain = offline.createGain();
    bgmGain.gain.value = Math.max(0, Math.min(1, fullVideo.bgmVolume));
    bgmSrc.connect(bgmGain);
    bgmGain.connect(offline.destination);
    bgmSrc.start(0);
    attachedAny = true;
  }

  if (!attachedAny) return null;
  return offline.startRendering();
}

export async function exportFullVideo(
  fullVideo: FullVideoProjectState,
  options: {
    format: 'mp4' | 'webm';
    scale?: number;
    filenameBase?: string;
    includeAudio?: boolean;
    allowSilentMp4?: boolean;
  },
  onProgress: (p: ExportProgress) => void,
): Promise<ExportResult> {
  const approvedScenes = fullVideo.scenes.filter((s) => s.approved && s.keyframeDataUrl);
  if (approvedScenes.length === 0) {
    throw new Error('Approve at least one generated scene before exporting the full video.');
  }

  const fps = Math.max(6, Math.min(60, Math.round(fullVideo.fps || 24)));
  const scale = options.scale ?? 1;
  const targetW = makeEven(fullVideo.width * scale);
  const targetH = makeEven(fullVideo.height * scale);
  const safeName =
    (options.filenameBase || 'frameforge-full-video')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-|-$/g, '') || 'frameforge-full-video';

  onProgress({ phase: 'preparing', percent: 5, detail: 'Loading approved scene keyframes...' });
  const loadedImages = await Promise.all(
    approvedScenes.map((s) => loadImageElement(s.keyframeDataUrl!)),
  );

  // Build exact frame schedule
  const samples: Array<{
    sceneIdx: number;
    nextSceneIdx: number | null;
    sceneProgress: number;
    transitionProgress: number;
  }> = [];

  let totalDurationSec = 0;
  for (let i = 0; i < approvedScenes.length; i++) {
    const sc = approvedScenes[i];
    const durSec = Math.max(0.2, sc.estimatedDurationSec);
    totalDurationSec += durSec;
    const ticks = Math.max(1, Math.round(durSec * fps));
    const hasTrans = sc.transition !== 'cut' && i < approvedScenes.length - 1;
    const transTicks = hasTrans
      ? Math.min(Math.max(1, Math.round(fps * 0.45)), Math.floor(ticks * 0.4))
      : 0;

    for (let t = 0; t < ticks; t++) {
      const sceneProgress = ticks <= 1 ? 1 : t / (ticks - 1);
      const transStart = ticks - transTicks;
      const transitionProgress =
        hasTrans && t >= transStart && transTicks > 0
          ? (t - transStart + 1) / transTicks
          : 0;

      samples.push({
        sceneIdx: i,
        nextSceneIdx: hasTrans && t >= transStart ? i + 1 : null,
        sceneProgress,
        transitionProgress,
      });
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const hasAudioInput = Boolean(fullVideo.voiceoverTrack?.dataUrl || fullVideo.bgmTrack?.dataUrl);
  const wantsAudio = (options.includeAudio ?? true) && hasAudioInput;
  const caps = await detectExportAudioCapabilities(targetW, targetH, fps);

  if (options.format === 'mp4' && wantsAudio && !caps.aacSupported && !options.allowSilentMp4) {
    throw new Error(
      'This browser does not support WebCodecs AAC audio encoding (mp4a.40.2), so MP4 cannot include your mixed voiceover & music. Use WebM export to keep mixed audio, or explicitly allow Video-Only MP4.',
    );
  }

  let mixedAudio: AudioBuffer | null = null;
  const mixSampleRate =
    options.format === 'mp4' && caps.aacSampleRate ? caps.aacSampleRate : 48000;
  if (wantsAudio) {
    onProgress({ phase: 'preparing', percent: 10, detail: 'Mixing voiceover and music tracks...' });
    mixedAudio = await renderMixedAudioBuffer(fullVideo, totalDurationSec, mixSampleRate);
    if (!mixedAudio) {
      throw new Error('Could not decode or mix the attached voiceover/music tracks.');
    }
  }

  if (options.format === 'mp4') {
    if (caps.h264Supported && caps.h264Codec) {
      const canMuxAudio = Boolean(mixedAudio && caps.aacSupported && caps.aacSampleRate);

      const muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: {
          codec: 'avc',
          width: targetW,
          height: targetH,
        },
        audio:
          canMuxAudio && caps.aacSampleRate
            ? {
                codec: 'aac',
                numberOfChannels: 2,
                sampleRate: caps.aacSampleRate,
              }
            : undefined,
        fastStart: 'in-memory',
      });

      let videoErr: Error | null = null;
      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (e) => {
          videoErr = e instanceof Error ? e : new Error(String(e));
        },
      });
      videoEncoder.configure({
        codec: caps.h264Codec,
        width: targetW,
        height: targetH,
        bitrate: 5_000_000,
        framerate: fps,
      });

      const frameDurationUs = Math.round(1_000_000 / fps);
      for (let i = 0; i < samples.length; i++) {
        if (videoErr) throw videoErr;
        const sample = samples[i];
        const sc = approvedScenes[sample.sceneIdx];
        const nextSc = sample.nextSceneIdx !== null ? approvedScenes[sample.nextSceneIdx] : null;

        drawAnimatedSceneFrame(
          ctx,
          loadedImages[sample.sceneIdx],
          sample.nextSceneIdx !== null ? loadedImages[sample.nextSceneIdx] : null,
          sample.sceneProgress,
          sample.transitionProgress,
          {
            cameraMotion: sc.cameraMotion,
            characterMotion: sc.characterMotion,
            nextCameraMotion: nextSc?.cameraMotion,
            nextCharacterMotion: nextSc?.characterMotion,
            transition: sc.transition,
            easing: sc.easing,
          },
          targetW,
          targetH,
        );

        const vf = new VideoFrame(canvas, {
          timestamp: i * frameDurationUs,
          duration: frameDurationUs,
        });
        videoEncoder.encode(vf, { keyFrame: i % fps === 0 });
        vf.close();

        if (i % 4 === 0 || i === samples.length - 1) {
          onProgress({
            phase: 'encoding',
            percent: 15 + Math.round(((i + 1) / samples.length) * 70),
            detail: `Rendering MP4 frame ${i + 1} of ${samples.length}...`,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (canMuxAudio && mixedAudio && caps.aacSampleRate) {
        onProgress({ phase: 'encoding', percent: 90, detail: 'Encoding AAC audio track...' });
        await encodeAudioBufferToAac(muxer, mixedAudio, caps.aacSampleRate);
      }

      await videoEncoder.flush();
      videoEncoder.close();
      if (videoErr) throw videoErr;
      muxer.finalize();

      const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
      onProgress({ phase: 'done', percent: 100, detail: 'MP4 full video ready.' });
      return {
        blob,
        filename: `${safeName}.mp4`,
        mimeType: 'video/mp4',
        hasAudio: canMuxAudio,
        audioStatusLabel: canMuxAudio ? 'Video + Mixed Audio' : 'Video Only (No Audio)',
        note:
          wantsAudio && !canMuxAudio
            ? 'Exported as Video-Only MP4 because AAC WebCodecs encoding is unavailable in this browser.'
            : undefined,
      };
    }
  }

  // WebM Export (or fallback when H.264 WebCodecs isn't available)
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const stream = canvas.captureStream(fps);

  let audioCtx: AudioContext | null = null;
  let audioSrc: AudioBufferSourceNode | null = null;
  let webmAudioAttached = false;

  if (mixedAudio) {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioCtx();
      const dest = audioCtx.createMediaStreamDestination();
      audioSrc = audioCtx.createBufferSource();
      audioSrc.buffer = mixedAudio;
      audioSrc.connect(dest);
      const tracks = dest.stream.getAudioTracks();
      tracks.forEach((tr) => stream.addTrack(tr));
      webmAudioAttached = tracks.length > 0;
    } catch (err) {
      await audioCtx?.close().catch(() => {});
      throw new Error(
        `Unable to attach mixed audio to WebM export: ${err instanceof Error ? err.message : 'audio error'}`,
      );
    }
  }

  const recorder = new MediaRecorder(stream, {
    mimeType: selectedMime,
    videoBitsPerSecond: 5_000_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const stopPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
  });

  recorder.start();
  if (audioSrc) audioSrc.start(0);

  const frameDelayMs = 1000 / fps;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const sc = approvedScenes[sample.sceneIdx];
    const nextSc = sample.nextSceneIdx !== null ? approvedScenes[sample.nextSceneIdx] : null;

    drawAnimatedSceneFrame(
      ctx,
      loadedImages[sample.sceneIdx],
      sample.nextSceneIdx !== null ? loadedImages[sample.nextSceneIdx] : null,
      sample.sceneProgress,
      sample.transitionProgress,
      {
        cameraMotion: sc.cameraMotion,
        characterMotion: sc.characterMotion,
        nextCameraMotion: nextSc?.cameraMotion,
        nextCharacterMotion: nextSc?.characterMotion,
        transition: sc.transition,
        easing: sc.easing,
      },
      targetW,
      targetH,
    );

    if (i % 4 === 0 || i === samples.length - 1) {
      onProgress({
        phase: 'encoding',
        percent: 15 + Math.round(((i + 1) / samples.length) * 80),
        detail: `Recording WebM frame ${i + 1} of ${samples.length}...`,
      });
    }
    await new Promise((r) => setTimeout(r, frameDelayMs));
  }

  if (audioSrc) {
    try {
      audioSrc.stop();
    } catch {
      // Ignore
    }
  }
  if (audioCtx) await audioCtx.close().catch(() => {});
  recorder.stop();

  const webmBlob = await stopPromise;
  onProgress({ phase: 'done', percent: 100, detail: 'WebM full video ready.' });
  return {
    blob: webmBlob,
    filename: `${safeName}.webm`,
    mimeType: 'video/webm',
    hasAudio: webmAudioAttached,
    audioStatusLabel: webmAudioAttached ? 'Video + Mixed Audio' : 'Video Only (No Audio)',
    note:
      options.format === 'mp4'
        ? `Browser lacks H.264 WebCodecs encoder; exported as high-bitrate WebM (${webmAudioAttached ? 'with mixed audio' : 'video only'}) instead.`
        : undefined,
  };
}
