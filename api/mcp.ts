import type { IncomingMessage, ServerResponse } from 'node:http';
import type express from 'express';
import { applyMcpCorsHeaders } from '../server/app.ts';
import { handleMcpHttpRequest } from '../server/mcp.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_BODY_BYTES = 50 * 1024 * 1024;

async function readRawJsonBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : undefined;
    }
    if (Buffer.isBuffer(req.body)) {
      const text = req.body.toString('utf8').trim();
      return text ? JSON.parse(text) : undefined;
    }
    return req.body;
  }

  if (req.method !== 'POST' || req.readableEnded) {
    return undefined;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : undefined;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  applyMcpCorsHeaders(req as unknown as express.Request, res as unknown as express.Response);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    req.body = await readRawJsonBody(req);
  } catch (err) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : 'Invalid JSON request body',
        },
        id: null,
      }),
    );
    return;
  }

  await handleMcpHttpRequest(req, res);
}
