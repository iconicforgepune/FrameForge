import {
  EasingCurve,
  FrameTransition,
  StudioFrame,
  TemplatePresetId,
} from '../types/studio';

export function createFrameId(): string {
  return `frm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function applyEasing(t: number, easing: EasingCurve): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'ease-in':
      return clamped * clamped;
    case 'ease-out':
      return 1 - (1 - clamped) * (1 - clamped);
    case 'ease-in-out':
      return clamped < 0.5
        ? 2 * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case 'linear':
    default:
      return clamped;
  }
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load frame image.'));
    img.src = src;
  });
}

export async function svgToRasterDataUrl(
  svgMarkup: string,
  width: number,
  height: number,
): Promise<string> {
  const encoded = encodeURIComponent(svgMarkup)
    .replace(/%([0-9A-F]{2})/g, (_, p1) => String.fromCharCode(parseInt(p1, 16)));
  const svgDataUrl = `data:image/svg+xml;base64,${btoa(encoded)}`;

  const img = await loadImageElement(svgDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

export async function fitImageToCanvasDataUrl(
  srcDataUrl: string,
  width: number,
  height: number,
  bgColor = '#0B0D11',
): Promise<string> {
  const img = await loadImageElement(srcDataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  const scale = Math.max(width / img.width, height / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  const dx = (width - drawW) / 2;
  const dy = (height - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
  return canvas.toDataURL('image/png');
}

export function createBlankFrameDataUrl(width: number, height: number, bgColor = '#13161E'): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);
  return canvas.toDataURL('image/png');
}

export type LocalInterpolationStyle = 'crossfade' | 'zoom-morph' | 'slide-blend' | 'pulse-bridge';

export async function interpolateKeyframesLocal(
  startDataUrl: string,
  endDataUrl: string,
  steps: number,
  width: number,
  height: number,
  style: LocalInterpolationStyle = 'crossfade',
): Promise<string[]> {
  const [startImg, endImg] = await Promise.all([
    loadImageElement(startDataUrl),
    loadImageElement(endDataUrl),
  ]);

  const results: string[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  for (let i = 1; i <= steps; i++) {
    const rawT = i / (steps + 1);
    const t = applyEasing(rawT, 'ease-in-out');

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0B0D11';
    ctx.fillRect(0, 0, width, height);

    if (style === 'crossfade') {
      ctx.globalAlpha = 1 - t;
      ctx.drawImage(startImg, 0, 0, width, height);
      ctx.globalAlpha = t;
      ctx.drawImage(endImg, 0, 0, width, height);
      ctx.globalAlpha = 1;
    } else if (style === 'zoom-morph') {
      const startScale = 1 + t * 0.14;
      const endScale = 1.14 - t * 0.14;

      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.translate(width / 2, height / 2);
      ctx.scale(startScale, startScale);
      ctx.drawImage(startImg, -width / 2, -height / 2, width, height);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = t;
      ctx.translate(width / 2, height / 2);
      ctx.scale(endScale, endScale);
      ctx.drawImage(endImg, -width / 2, -height / 2, width, height);
      ctx.restore();
    } else if (style === 'slide-blend') {
      const offset = width * t;
      ctx.save();
      ctx.globalAlpha = 1 - t * 0.35;
      ctx.drawImage(startImg, -offset * 0.5, 0, width, height);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 1.15);
      ctx.drawImage(endImg, (1 - t) * width * 0.5, 0, width, height);
      ctx.restore();
    } else {
      const pulse = 1 + Math.sin(t * Math.PI) * 0.08;
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(pulse, pulse);
      ctx.globalAlpha = 1 - t;
      ctx.drawImage(startImg, -width / 2, -height / 2, width, height);
      ctx.globalAlpha = t;
      ctx.drawImage(endImg, -width / 2, -height / 2, width, height);
      ctx.restore();
    }

    results.push(canvas.toDataURL('image/png'));
  }

  return results;
}

export interface TemplateRenderOptions {
  preset: TemplatePresetId;
  headline: string;
  subtitle: string;
  bgColor: string;
  accentColor: string;
  frameCount: number;
  width: number;
  height: number;
}

export function renderProceduralTemplate(opts: TemplateRenderOptions): StudioFrame[] {
  const { preset, headline, subtitle, bgColor, accentColor, frameCount, width, height } = opts;
  const count = Math.max(2, Math.min(24, frameCount));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const minDim = Math.min(width, height);
  const frames: StudioFrame[] = [];

  for (let i = 0; i < count; i++) {
    const progress = count === 1 ? 1 : i / (count - 1);
    const eased = applyEasing(progress, 'ease-out');

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, bgColor);
    grad.addColorStop(1, '#07080B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    if (preset === 'kinetic-type') {
      // Dynamic diagonal accent stripe
      ctx.save();
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = 0.14;
      const barY = height * (0.75 - eased * 0.5);
      ctx.fillRect(0, barY, width, minDim * 0.18);
      ctx.restore();

      // Animated accent rule
      const ruleW = width * 0.58 * eased;
      ctx.fillStyle = accentColor;
      ctx.fillRect((width - ruleW) / 2, height * 0.43, ruleW, Math.max(4, minDim * 0.008));

      // Bouncing Kinetic Headline
      const bounceY = Math.sin(progress * Math.PI * 2) * (minDim * 0.025);
      const scale = 0.84 + 0.16 * eased;
      ctx.save();
      ctx.translate(width / 2, height * 0.38 + bounceY);
      ctx.scale(scale, scale);
      ctx.fillStyle = '#F9FAFB';
      ctx.font = `700 ${Math.round(minDim * 0.095)}px Outfit, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(headline.slice(0, 22) || 'MOTION', 0, 0);
      ctx.restore();

      // Subtitle reveal
      ctx.save();
      ctx.globalAlpha = Math.min(1, progress * 1.6);
      ctx.fillStyle = '#D1D5DB';
      ctx.font = `500 ${Math.round(minDim * 0.042)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(subtitle.slice(0, 40) || 'Created in FrameForge', width / 2, height * 0.52);
      ctx.restore();

      // Bottom progress ticker bar
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(width * 0.15, height * 0.85, width * 0.7, Math.max(4, minDim * 0.007));
      ctx.fillStyle = accentColor;
      ctx.fillRect(width * 0.15, height * 0.85, width * 0.7 * progress, Math.max(4, minDim * 0.007));
    } else if (preset === 'social-hook') {
      // Soft radial spotlight
      const rad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.35,
        minDim * 0.05,
        width * 0.5,
        height * 0.35,
        minDim * (0.45 + 0.25 * eased),
      );
      rad.addColorStop(0, `${accentColor}44`);
      rad.addColorStop(1, 'transparent');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height);

      // Card container sliding in
      const cardW = width * 0.82;
      const cardH = height * 0.42;
      const slideOffset = (1 - eased) * height * 0.12;
      const cardX = (width - cardW) / 2;
      const cardY = (height - cardH) / 2 + slideOffset;

      ctx.save();
      ctx.fillStyle = 'rgba(19, 22, 30, 0.88)';
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(2, minDim * 0.004);
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, minDim * 0.03);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = accentColor;
      ctx.font = `600 ${Math.round(minDim * 0.032)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`0${i + 1} / 0${count}`, width / 2, cardY + cardH * 0.22);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(minDim * 0.075)}px Outfit, sans-serif`;
      ctx.fillText(headline.slice(0, 20) || 'WATCH THIS', width / 2, cardY + cardH * 0.48);

      ctx.fillStyle = '#9CA3AF';
      ctx.font = `500 ${Math.round(minDim * 0.038)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(subtitle.slice(0, 36) || 'Swipe or loop for the full reveal', width / 2, cardY + cardH * 0.72);
      ctx.restore();
    } else if (preset === 'parallax-orbit') {
      // Orbiting geometric rings + floating particles
      const cx = width / 2;
      const cy = height / 2;
      for (let r = 1; r <= 3; r++) {
        ctx.save();
        ctx.strokeStyle = r === 2 ? accentColor : 'rgba(255,255,255,0.16)';
        ctx.lineWidth = Math.max(2, minDim * 0.004);
        const radius = minDim * (0.16 * r) * (0.92 + 0.08 * Math.sin(progress * Math.PI));
        ctx.beginPath();
        ctx.arc(cx, cy, radius, progress * Math.PI * 2, progress * Math.PI * 2 + Math.PI * 1.45);
        ctx.stroke();
        ctx.restore();
      }

      // Orbiting satellite nodes
      for (let n = 0; n < 6; n++) {
        const angle = progress * Math.PI * 2 + (n * Math.PI) / 3;
        const dist = minDim * (0.24 + (n % 2) * 0.14);
        const px = cx + Math.cos(angle) * dist;
        const py = cy + Math.sin(angle) * dist;
        ctx.fillStyle = n % 2 === 0 ? accentColor : '#F3F4F6';
        ctx.beginPath();
        ctx.arc(px, py, minDim * (0.015 + (n % 3) * 0.005), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(minDim * 0.072)}px Outfit, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(headline.slice(0, 18) || 'ORBIT LOOP', cx, cy - minDim * 0.02);

      ctx.fillStyle = '#D1D5DB';
      ctx.font = `500 ${Math.round(minDim * 0.036)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(subtitle.slice(0, 32) || 'Seamless cycle', cx, cy + minDim * 0.055);
    } else {
      // beat-countdown
      const numVal = Math.max(1, count - i);
      const pulseScale = 1.25 - 0.25 * (i % 2 === 0 ? 0.2 : 0.8);

      ctx.save();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(4, minDim * 0.012);
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, minDim * 0.28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - progress));
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(pulseScale, pulseScale);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(minDim * 0.2)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(numVal).padStart(2, '0'), 0, 0);
      ctx.restore();

      ctx.fillStyle = '#9CA3AF';
      ctx.font = `600 ${Math.round(minDim * 0.04)}px Outfit, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(headline.slice(0, 24) || 'DROP INCOMING', width / 2, height * 0.8);
    }

    frames.push({
      id: createFrameId(),
      title: `${preset.replace('-', ' ')} #${i + 1}`,
      sourceType: 'template',
      imageDataUrl: canvas.toDataURL('image/png'),
      durationMultiplier: 1,
      transition: i === count - 1 ? 'cut' : 'crossfade',
      easing: 'ease-in-out',
      createdAt: Date.now() + i,
    });
  }

  return frames;
}

export function drawTransitionComposite(
  ctx: CanvasRenderingContext2D,
  currentImg: HTMLImageElement,
  nextImg: HTMLImageElement | null,
  rawProgress: number,
  transition: FrameTransition,
  easing: EasingCurve,
  width: number,
  height: number,
): void {
  const t = applyEasing(rawProgress, easing);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, width, height);

  if (!nextImg || transition === 'cut' || t <= 0) {
    ctx.drawImage(currentImg, 0, 0, width, height);
    return;
  }

  if (transition === 'crossfade') {
    ctx.globalAlpha = 1 - t;
    ctx.drawImage(currentImg, 0, 0, width, height);
    ctx.globalAlpha = t;
    ctx.drawImage(nextImg, 0, 0, width, height);
    ctx.globalAlpha = 1;
    return;
  }

  if (transition === 'slide-left') {
    const offset = width * t;
    ctx.drawImage(currentImg, -offset, 0, width, height);
    ctx.drawImage(nextImg, width - offset, 0, width, height);
    return;
  }

  if (transition === 'slide-up') {
    const offset = height * t;
    ctx.drawImage(currentImg, 0, -offset, width, height);
    ctx.drawImage(nextImg, 0, height - offset, width, height);
    return;
  }

  if (transition === 'zoom-in') {
    const scaleOut = 1 + t * 0.22;
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.translate(width / 2, height / 2);
    ctx.scale(scaleOut, scaleOut);
    ctx.drawImage(currentImg, -width / 2, -height / 2, width, height);
    ctx.restore();

    const scaleIn = 0.88 + t * 0.12;
    ctx.save();
    ctx.globalAlpha = t;
    ctx.translate(width / 2, height / 2);
    ctx.scale(scaleIn, scaleIn);
    ctx.drawImage(nextImg, -width / 2, -height / 2, width, height);
    ctx.restore();
  }
}

function drawTransformedKeyframe(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  t: number,
  cameraMotion: string,
  characterMotion: string,
  width: number,
  height: number,
  alpha = 1,
): void {
  let scale = 1.0;
  let offsetX = 0;
  let offsetY = 0;

  switch (cameraMotion) {
    case 'ken-burns-in':
      scale = 1.0 + 0.14 * t;
      break;
    case 'ken-burns-out':
      scale = 1.14 - 0.14 * t;
      break;
    case 'pan-left':
      scale = 1.12;
      offsetX = (0.05 - 0.1 * t) * width;
      break;
    case 'pan-right':
      scale = 1.12;
      offsetX = (-0.05 + 0.1 * t) * width;
      break;
    case 'tilt-up':
      scale = 1.12;
      offsetY = (0.05 - 0.1 * t) * height;
      break;
    case 'static':
    default:
      scale = 1.0;
      break;
  }

  if (characterMotion === 'gentle-bob') {
    scale = Math.max(scale, 1.04);
    offsetY += Math.sin(t * Math.PI * 2) * height * 0.012;
  } else if (characterMotion === 'drift-forward') {
    scale += 0.05 * t;
    offsetX += Math.sin(t * Math.PI) * width * 0.012;
  } else if (characterMotion === 'pulse-focus') {
    scale = Math.max(scale, 1.03) + Math.sin(t * Math.PI * 2) * 0.02;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -width / 2, -height / 2, width, height);
  ctx.restore();
}

export function drawAnimatedSceneFrame(
  ctx: CanvasRenderingContext2D,
  currentImg: HTMLImageElement,
  nextImg: HTMLImageElement | null,
  sceneProgress: number,
  transitionProgress: number,
  opts: {
    cameraMotion: string;
    characterMotion: string;
    nextCameraMotion?: string;
    nextCharacterMotion?: string;
    transition: FrameTransition;
    easing: EasingCurve;
  },
  width: number,
  height: number,
): void {
  const easedSceneT = applyEasing(sceneProgress, opts.easing);
  const transT = applyEasing(transitionProgress, opts.easing);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, width, height);

  if (!nextImg || opts.transition === 'cut' || transT <= 0) {
    drawTransformedKeyframe(
      ctx,
      currentImg,
      easedSceneT,
      opts.cameraMotion,
      opts.characterMotion,
      width,
      height,
      1,
    );
    return;
  }

  if (opts.transition === 'crossfade') {
    drawTransformedKeyframe(
      ctx,
      currentImg,
      easedSceneT,
      opts.cameraMotion,
      opts.characterMotion,
      width,
      height,
      1 - transT,
    );
    drawTransformedKeyframe(
      ctx,
      nextImg,
      0,
      opts.nextCameraMotion || 'static',
      opts.nextCharacterMotion || 'none',
      width,
      height,
      transT,
    );
    return;
  }

  if (opts.transition === 'slide-left') {
    const offset = width * transT;
    ctx.save();
    ctx.translate(-offset, 0);
    drawTransformedKeyframe(ctx, currentImg, easedSceneT, opts.cameraMotion, opts.characterMotion, width, height, 1);
    ctx.restore();
    ctx.save();
    ctx.translate(width - offset, 0);
    drawTransformedKeyframe(ctx, nextImg, 0, opts.nextCameraMotion || 'static', opts.nextCharacterMotion || 'none', width, height, 1);
    ctx.restore();
    return;
  }

  if (opts.transition === 'slide-up') {
    const offset = height * transT;
    ctx.save();
    ctx.translate(0, -offset);
    drawTransformedKeyframe(ctx, currentImg, easedSceneT, opts.cameraMotion, opts.characterMotion, width, height, 1);
    ctx.restore();
    ctx.save();
    ctx.translate(0, height - offset);
    drawTransformedKeyframe(ctx, nextImg, 0, opts.nextCameraMotion || 'static', opts.nextCharacterMotion || 'none', width, height, 1);
    ctx.restore();
    return;
  }

  // zoom-in
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(1 + transT * 0.2, 1 + transT * 0.2);
  ctx.translate(-width / 2, -height / 2);
  drawTransformedKeyframe(ctx, currentImg, easedSceneT, opts.cameraMotion, opts.characterMotion, width, height, 1 - transT);
  ctx.restore();

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(0.9 + transT * 0.1, 0.9 + transT * 0.1);
  ctx.translate(-width / 2, -height / 2);
  drawTransformedKeyframe(ctx, nextImg, 0, opts.nextCameraMotion || 'static', opts.nextCharacterMotion || 'none', width, height, transT);
  ctx.restore();
}

export async function analyzeAudioWaveform(
  file: File,
  peakCount = 120,
): Promise<{
  dataUrl: string;
  duration: number;
  peaks: number[];
  beatMarkers: number[];
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read audio file.'));
    reader.readAsDataURL(file);
  });

  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer);
    const channel = decoded.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channel.length / peakCount));
    const rawPeaks: number[] = [];

    for (let i = 0; i < peakCount; i++) {
      let maxVal = 0;
      const start = i * blockSize;
      const end = Math.min(channel.length, start + blockSize);
      for (let j = start; j < end; j++) {
        const abs = Math.abs(channel[j]);
        if (abs > maxVal) maxVal = abs;
      }
      rawPeaks.push(maxVal);
    }

    const globalMax = Math.max(0.01, ...rawPeaks);
    const peaks = rawPeaks.map((p) => Number((p / globalMax).toFixed(3)));

    // Simple energy-peak beat detector
    const beatMarkers: number[] = [];
    const minSpacing = 0.35; // seconds
    for (let i = 1; i < peaks.length - 1; i++) {
      if (peaks[i] > 0.72 && peaks[i] >= peaks[i - 1] && peaks[i] >= peaks[i + 1]) {
        const timeSec = Number(((i / peaks.length) * decoded.duration).toFixed(2));
        if (beatMarkers.length === 0 || timeSec - beatMarkers[beatMarkers.length - 1] >= minSpacing) {
          beatMarkers.push(timeSec);
        }
      }
    }

    return {
      dataUrl,
      duration: decoded.duration,
      peaks,
      beatMarkers,
    };
  } finally {
    await audioCtx.close().catch(() => {});
  }
}
