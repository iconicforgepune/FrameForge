import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server/app.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createApiApp();

export default function handler(
  req: IncomingMessage & { body?: unknown; _body?: boolean },
  res: ServerResponse,
) {
  if (req.body !== undefined && req._body === undefined) {
    req._body = true;
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
