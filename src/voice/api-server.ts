import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import type { StreamEvent, VoiceInfo } from '../shared/protocol.ts';
import type { InputMode } from '../shared/protocol.ts';
import type { EventLog, LogEntry } from './event-log.ts';
import type { HostBridge } from './host-bridge.ts';

// Serves the local API described in ../shared/api.ts.

/** What the API needs from the voice side (VoiceAgent provides it). */
export interface VoiceControl {
  injectText(mode: InputMode, text: string): boolean;
  setMuted(muted: boolean): boolean;
  announce(text: string): void;
  /** Ask a permission question at the next pause. If `answerable`, a spoken yes or no is reported. */
  ask(id: string, text: string, answerable: boolean): void;
  /** The question was answered another way: don't ask it, or stop waiting for an answer. */
  cancelAsk(id: string): void;
}

export interface ApiServerOptions {
  voice: VoiceControl;
  log: EventLog;
  /** The link to the host harness's session. */
  host: HostBridge;
  /** 0 (the default) picks a free port. */
  port?: number;
  /** Where to write port and token. Omit to skip (tests). */
  infoPath?: string | undefined;
  token?: string;
}

export interface ApiServer {
  server: Server;
  port: number;
  token: string;
  close(): Promise<void>;
}

// GPT-Live caps each append at 500 tokens; ~4 chars/token, leave headroom.
const MAX_INPUT_CHARS = 1800;
const MAX_BODY_BYTES = 64 * 1024;
const BUFFERED_EVENTS = 5000;
const HEARTBEAT_MS = 15_000;
const MODES: readonly InputMode[] = ['context', 'ask', 'instruct', 'background'];

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function startApiServer(opts: ApiServerOptions): Promise<ApiServer> {
  const token = opts.token ?? randomBytes(24).toString('base64url');
  const buffer: StreamEvent[] = [];
  const streams = new Set<ServerResponse>();
  let seq = 0;

  const record = (entry: LogEntry) => {
    const event = { seq: ++seq, entry };
    buffer.push(event);
    if (buffer.length > BUFFERED_EVENTS) buffer.shift();
    const frame = sse(event);
    for (const res of streams) res.write(frame);
  };
  for (const entry of opts.log.entries) record(entry);
  const unsubscribe = opts.log.subscribe(record);

  const routes: Record<
    string,
    (req: IncomingMessage, res: ServerResponse, url: URL, params: string[]) => unknown
  > = {
    'GET /events': (req, res, url) => {
      const after = Number(url.searchParams.get('after') ?? req.headers['last-event-id'] ?? seq);
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.flushHeaders(); // let the client know it's connected before the first event
      // Events the client missed are gone from the buffer: tell it so.
      const oldest = buffer[0]?.seq ?? seq + 1;
      if (after < oldest - 1) res.write('event: reset\ndata: {}\n\n');
      else for (const e of buffer) if (e.seq > after) res.write(sse(e));
      streams.add(res);
      const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
      res.on('close', () => {
        clearInterval(heartbeat);
        streams.delete(res);
      });
      return STREAMING;
    },
    'POST /input': async (req) => {
      const body = await readJson(req);
      const mode = (body.mode ?? 'context') as InputMode;
      if (typeof body.text !== 'string' || !body.text.trim())
        throw new HttpError(400, 'text required');
      if (!MODES.includes(mode))
        throw new HttpError(400, `mode must be one of ${MODES.join(', ')}`);
      let text = body.text.trim();
      const truncated = text.length > MAX_INPUT_CHARS;
      if (truncated) text = text.slice(0, MAX_INPUT_CHARS) + ' …[truncated]';
      if (!opts.voice.injectText(mode, text)) throw new HttpError(503, 'voice session not ready');
      opts.log.log('input.typed', { mode, text, truncated });
      return { ok: true, mode, chars: text.length, truncated };
    },
    'POST /host/reply': async (req) => {
      const { id, reply } = await readJson(req);
      if (typeof id !== 'string' || typeof reply !== 'string')
        throw new HttpError(400, 'id and reply required');
      return { ok: opts.host.reply(id, reply) };
    },
    'POST /announce': async (req) => {
      const { text } = await readJson(req);
      if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text required');
      opts.voice.announce(text.trim().slice(0, MAX_INPUT_CHARS));
      return { ok: true };
    },
    'POST /ask': async (req) => {
      const { id, text, answerable } = await readJson(req);
      if (typeof id !== 'string' || !id || typeof text !== 'string' || !text.trim())
        throw new HttpError(400, 'id and text required');
      opts.voice.ask(id, text.trim().slice(0, MAX_INPUT_CHARS), answerable === true);
      return { ok: true };
    },
    'POST /ask/cancel': async (req) => {
      const { id } = await readJson(req);
      if (typeof id !== 'string' || !id) throw new HttpError(400, 'id required');
      opts.voice.cancelAsk(id);
      return { ok: true };
    },
    'POST /voice/mute': async (req) => {
      const { muted } = await readJson(req);
      if (typeof muted !== 'boolean') throw new HttpError(400, 'muted must be true or false');
      if (!opts.voice.setMuted(muted)) throw new HttpError(503, 'voice session not ready');
      return { ok: true, muted };
    },
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
      if (!authorized(req, token)) throw new HttpError(401, 'missing or wrong token');
      const [handler, params] = match(routes, req.method ?? 'GET', url.pathname);
      if (!handler) throw new HttpError(404, 'not found');
      const result = await handler(req, res, url, params);
      if (result !== STREAMING) send(res, 200, result);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error('[api]', err);
      if (!res.headersSent) send(res, status, { error: (err as Error).message });
      else res.end();
    }
  };
  const server = createServer((req, res) => void handle(req, res));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;

  if (opts.infoPath) {
    const info: VoiceInfo = {
      port,
      token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      sessionLog: opts.log.path,
    };
    mkdirSync(dirname(opts.infoPath), { recursive: true });
    writeFileSync(opts.infoPath, JSON.stringify(info, null, 2), { mode: 0o600 });
    chmodSync(opts.infoPath, 0o600);
  }

  return {
    server,
    port,
    token,
    async close() {
      unsubscribe();
      for (const res of streams) res.end();
      if (opts.infoPath) rmSync(opts.infoPath, { force: true });
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections(); // or it waits for the extension's idle connections
      await closed;
    },
  };
}

const STREAMING = Symbol('streaming');

function sse(e: StreamEvent) {
  return `id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function authorized(req: IncomingMessage, token: string) {
  const given = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** Find the handler for "METHOD /path", where route segments starting with ":" capture. */
function match<H>(
  routes: Record<string, H>,
  method: string,
  path: string,
): [H | undefined, string[]] {
  const parts = path.split('/').filter(Boolean);
  for (const [key, handler] of Object.entries(routes)) {
    const [m, pattern] = key.split(' ') as [string, string];
    const want = pattern.split('/').filter(Boolean);
    if (m !== method || want.length !== parts.length) continue;
    const params: string[] = [];
    if (
      want.every((w, i) =>
        w.startsWith(':') ? params.push(decodeURIComponent(parts[i]!)) > 0 : w === parts[i],
      )
    ) {
      return [handler, params];
    }
  }
  return [undefined, []];
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, 'body too large');
  }
  try {
    const body: unknown = JSON.parse(raw || '{}');
    if (body && typeof body === 'object' && !Array.isArray(body))
      return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, 'body must be a JSON object');
}
