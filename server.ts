import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleMcpHttpRequest, MCP_CATALOG } from './server/mcp.ts';
import {
  analyzeScriptCore,
  formatGeminiError,
  generateSceneKeyframeCore,
  generateSequenceCore,
  getWorkspaceSnapshot,
  interpolateKeyframesCore,
  normalizeAudioMimeType,
  parseDataUrl,
  ServerStudioProject,
  setWorkspaceFromClient,
  subscribeWorkspaceEvents,
  transcribeAudioCore,
} from './server/studioCore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function createApp() {
  const app = express();
  app.use('/api/full-video/transcribe-audio', express.raw({ type: 'audio/*', limit: '50mb' }));
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // --------------------------------------------------------------------------
  // Model Context Protocol (MCP) Streamable HTTP Endpoint & Studio Bridge
  // --------------------------------------------------------------------------

  app.all('/mcp', (req, res) => {
    const origin = req.headers.origin;
    const isLocalOrigin =
      typeof origin === 'string' &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    const hasAuth = Boolean(process.env.MCP_AUTH_TOKEN?.trim());

    if (origin && (isLocalOrigin || !hasAuth)) {
      res.setHeader('Vary', 'Origin');
      if (isLocalOrigin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
      );
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    void handleMcpHttpRequest(req, res);
  });

  app.get('/api/mcp/info', (_req, res) => {
    const snap = getWorkspaceSnapshot();
    res.json({
      endpoint: '/mcp',
      stdioCommand: 'npm run mcp',
      authRequired: Boolean(process.env.MCP_AUTH_TOKEN?.trim()),
      revision: snap.revision,
      lastUpdatedBy: snap.lastUpdatedBy,
      projectSummary: {
        id: snap.project.id,
        name: snap.project.name,
        frameCount: snap.project.frames.length,
        sceneCount: snap.project.fullVideo?.scenes.length ?? 0,
      },
      catalog: MCP_CATALOG,
    });
  });

  app.get('/api/mcp/project-sync', (_req, res) => {
    const snap = getWorkspaceSnapshot();
    res.json(snap);
  });

  app.post('/api/mcp/project-sync', (req, res) => {
    const candidate = req.body?.project as ServerStudioProject | undefined;
    if (
      !candidate ||
      typeof candidate.id !== 'string' ||
      typeof candidate.name !== 'string' ||
      !Array.isArray(candidate.frames) ||
      typeof candidate.width !== 'number' ||
      typeof candidate.height !== 'number'
    ) {
      res.status(400).json({ error: 'Valid StudioProject payload is required.' });
      return;
    }

    const snap = setWorkspaceFromClient(candidate);
    res.json({
      ok: true,
      revision: snap.revision,
      lastUpdatedBy: snap.lastUpdatedBy,
    });
  });

  app.get('/api/mcp/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');

    const unsubscribe = subscribeWorkspaceEvents((snap) => {
      res.write(`event: mcp-update\ndata: ${JSON.stringify(snap)}\n\n`);
    });

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  // --------------------------------------------------------------------------
  // FrameForge REST AI Endpoints
  // --------------------------------------------------------------------------

  app.post('/api/ai/generate-sequence', async (req, res) => {
    try {
      const {
        prompt,
        frameCount = 6,
        width = 1080,
        height = 1920,
        styleLockPrompt = '',
        referenceImageDataUrl = '',
      } = req.body ?? {};

      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Please enter an animation prompt.' });
        return;
      }

      const result = await generateSequenceCore({
        prompt,
        frameCount,
        width,
        height,
        styleLockPrompt,
        referenceImageDataUrl,
      });

      res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/interpolate-keyframes', async (req, res) => {
    try {
      const {
        startImageDataUrl,
        endImageDataUrl,
        stepCount = 4,
        width = 1080,
        height = 1920,
        motionDirective = '',
      } = req.body ?? {};

      if (typeof startImageDataUrl !== 'string' || typeof endImageDataUrl !== 'string') {
        res.status(400).json({ error: 'Start and end keyframes are required.' });
        return;
      }

      const startParsed = parseDataUrl(startImageDataUrl);
      const endParsed = parseDataUrl(endImageDataUrl);
      if (!startParsed || !endParsed) {
        res.status(400).json({ error: 'Keyframes must be valid image data URLs.' });
        return;
      }

      const result = await interpolateKeyframesCore({
        startImageDataUrl,
        endImageDataUrl,
        stepCount,
        width,
        height,
        motionDirective,
      });

      res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/full-video/transcribe-audio', async (req, res) => {
    try {
      let parsed: { mimeType: string; data: string } | null = null;

      if (Buffer.isBuffer(req.body) && req.body.length > 0) {
        const contentType = String(req.headers['content-type'] || '');
        const mimeType = normalizeAudioMimeType(contentType);
        if (!mimeType.startsWith('audio/')) {
          res.status(400).json({ error: 'Unsupported audio Content-Type header.' });
          return;
        }
        parsed = {
          mimeType,
          data: req.body.toString('base64'),
        };
      } else {
        const { audioDataUrl } = req.body ?? {};
        if (typeof audioDataUrl !== 'string' || !audioDataUrl.startsWith('data:audio/')) {
          res.status(400).json({ error: 'A valid audio file data URL or audio binary body is required.' });
          return;
        }
        parsed = parseDataUrl(audioDataUrl);
      }

      if (!parsed || !parsed.mimeType.startsWith('audio/') || !parsed.data) {
        res.status(400).json({ error: 'Unable to parse audio file format.' });
        return;
      }

      const result = await transcribeAudioCore(parsed);
      res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/full-video/analyze-script', async (req, res) => {
    try {
      const {
        scriptText = '',
        targetDurationSec = 30,
        width = 1080,
        height = 1920,
        voiceoverDurationSec = 0,
      } = req.body ?? {};

      if (typeof scriptText !== 'string' || !scriptText.trim()) {
        res.status(400).json({ error: 'Please paste a script or transcribe a voiceover first.' });
        return;
      }

      const parsed = await analyzeScriptCore({
        scriptText,
        targetDurationSec,
        width,
        height,
        voiceoverDurationSec,
      });
      res.json(parsed);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/full-video/generate-scene-keyframe', async (req, res) => {
    try {
      const {
        scene,
        styleBible,
        width = 1080,
        height = 1920,
        referenceKeyframeDataUrl = '',
      } = req.body ?? {};

      if (!scene || typeof scene.visualPrompt !== 'string' || !scene.visualPrompt.trim()) {
        res.status(400).json({ error: 'Scene visual prompt is required.' });
        return;
      }

      const result = await generateSceneKeyframeCore({
        scene,
        styleBible,
        width,
        height,
        referenceKeyframeDataUrl,
      });

      res.json(result);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const typed = err as { type?: string; status?: number; message?: string };
    if (typed?.type === 'entity.too.large' || typed?.status === 413) {
      res.status(413).json({
        error:
          'Audio or image payload exceeds the 50 MB upload limit. Please trim or compress the file (e.g. MP3/M4A/Opus) and try again.',
      });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const htmlPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf-8');
        html = await vite.transformIndexHtml(url, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FrameForge Studio running at http://0.0.0.0:${PORT}`);
  });
}

createApp();
