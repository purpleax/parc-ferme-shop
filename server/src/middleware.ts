import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { z, ZodSchema } from 'zod';
import { config } from './config.js';
import { db } from './db.js';
import { ApiError, badRequest, forbidden, unauthorized } from './errors.js';
import { createRotatingLog, type RotatingLog } from './requestLog.js';
import type { AuthUser } from './types.js';

// ---------- Request ID + security headers ----------

export function requestId(req: Request, res: Response, next: NextFunction) {
  // Honour a caller-supplied id (CDN tracing) but never echo arbitrary bytes
  // into logs/headers — anything unexpected gets replaced, not sanitised.
  const supplied = req.headers['x-request-id'];
  req.id =
    typeof supplied === 'string' && /^[\w.-]{1,64}$/.test(supplied) ? supplied : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
}

// ---------- Structured request logging ----------

let requestLog: RotatingLog | null = null;
function getRequestLog(): RotatingLog | null {
  if (config.dbPath === ':memory:') return null; // tests
  if (!requestLog) requestLog = createRotatingLog(config.logFile, config.logMaxBytes);
  return requestLog;
}

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    // originalUrl, not req.path: inside a mounted router Express strips the
    // mount point from req.url and only restores it when the router passes
    // control on. A route that answers directly therefore finishes with
    // req.path === '/products', and testing that for '/api' logged nothing
    // but errors.
    if (!req.originalUrl.startsWith('/api')) return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const entry = {
      ts: new Date().toISOString(),
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 10) / 10,
      ip: req.ip,
      userId: req.user?.id ?? null,
      role: req.user?.role ?? 'anonymous',
      authEvent: (res.getHeader('X-Auth-Event') as string) ?? null,
      userAgent: req.headers['user-agent'] ?? '',
    };
    // Human-readable console line + JSON file line (logs/api.log)
    const color = res.statusCode >= 500 ? 31 : res.statusCode >= 400 ? 33 : 32;
    console.log(
      `\x1b[2m${entry.ts}\x1b[0m \x1b[${color}m${entry.status}\x1b[0m ${entry.method.padEnd(6)} ${entry.path} \x1b[2m${entry.durationMs}ms req=${entry.requestId.slice(0, 8)} user=${entry.userId ?? '-'}\x1b[0m`
    );
    getRequestLog()?.write(JSON.stringify(entry) + '\n');
  });
  next();
}

// ---------- Auth ----------

// A token is only as good as the account it names. A valid signature alone
// used to be enough for seven days, which meant:
//   - a password reset did not sign anyone out, so a stolen token outlived it;
//   - a demo reset wipes the users table and restarts its ids, so a token for
//     a deleted account became a token for whoever registered into that id.
// So every token carries the account's `token_version`, and each request
// checks the account still exists, still has that email, and is still on that
// version. Name and role come from the database, not from the token.
//
// token_version: 0 for seeded accounts (kept across a demo reset, so the admin
// who presses "Reset demo data" stays signed in), a random value for each
// registration, and +1 on every password reset.
export function signToken(user: AuthUser, tokenVersion: number): string {
  return jwt.sign(
    { sub: String(user.id), email: user.email, name: user.name, role: user.role, ver: tokenVersion },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn, algorithm: config.jwtAlgorithm }
  );
}

interface SessionUserRow {
  id: number;
  email: string;
  name: string;
  role: 'customer' | 'admin';
  token_version: number;
}

// Prepared once: this runs on every authenticated request.
const findSessionUser = db.prepare('SELECT id, email, name, role, token_version FROM users WHERE id = ?');

function parseToken(req: Request): AuthUser | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const payload = jwt.verify(header.slice(7), config.jwtSecret, {
      algorithms: [config.jwtAlgorithm],
    }) as jwt.JwtPayload;
    const id = Number(payload.sub);
    if (!Number.isInteger(id)) return null;
    const row = findSessionUser.get(id) as SessionUserRow | undefined;
    if (!row || row.email !== payload.email) return null;
    // Tokens issued before versions existed carry none; they match version 0,
    // so deploying this signs nobody out.
    if (row.token_version !== (payload.ver ?? 0)) return null;
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  } catch {
    return null;
  }
}

export function attachUser(req: Request, _res: Response, next: NextFunction) {
  const user = parseToken(req);
  if (user) req.user = user;
  next();
}

// ---------- Cache control ----------

// Per-user and mutating API responses must never be cached by a CDN (Fastly),
// or an edge HIT serves stale/cross-user data — e.g. an admin stock edit that
// "doesn't save" because the refetch is served from cache. Public catalogue
// GETs are left cacheable on purpose (CDN cache-hit-ratio demos). Mount under
// `/api`, so req.path here is the route without the `/api` prefix.
//
// `private` is deliberate alongside `no-store`: Fastly's default VCL ignores
// `no-store` (no max-age → falls back to default_ttl and caches it), but it
// passes on `private` — so `private` is what actually stops the edge caching,
// while `no-store` covers browser/intermediary caches.
const NO_STORE_PREFIXES = ['/admin', '/auth', '/cart', '/orders', '/payments'];

export function apiCacheControl(req: Request, res: Response, next: NextFunction) {
  const isMutation = req.method !== 'GET' && req.method !== 'HEAD';
  const isSensitivePath = NO_STORE_PREFIXES.some((p) => req.path.startsWith(p));
  if (req.user || isMutation || isSensitivePath) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'admin') return next(forbidden('Admin access required'));
  next();
}

// Express 4 doesn't forward rejected promises to the error handler.
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

// ---------- Validation ----------

export function parse<S extends ZodSchema>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    throw badRequest('Request validation failed', details);
  }
  return result.data;
}

// ---------- Error handling ----------

export function apiNotFound(req: Request, res: Response) {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}`, requestId: req.id },
  });
}

const CLIENT_ERRORS: Record<number, { code: string; message: string }> = {
  400: { code: 'BAD_REQUEST', message: 'The request could not be read' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  413: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Request body encoding is not supported' },
};

function clientErrorFor(err: unknown): { status: number; code: string; message: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const { status, statusCode } = err as { status?: unknown; statusCode?: unknown };
  const code = typeof status === 'number' ? status : statusCode;
  if (typeof code !== 'number' || !Number.isInteger(code) || code < 400 || code > 499) return null;
  // Fixed wording per status: the library's own message can quote the request.
  return { status: code, ...(CLIENT_ERRORS[code] ?? CLIENT_ERRORS[400]) };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details, requestId: req.id },
    });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON', requestId: req.id },
    });
    return;
  }
  // Express and its body parser report a request they cannot read as an error
  // carrying a 4xx status: body over the size limit, an unknown
  // Content-Encoding or charset, a malformed %-escape in the URL. Those are
  // the caller's mistake, so answer with that status. They used to fall
  // through to the 500 below, each one printing a stack trace — a cheap way
  // for anyone to fill the log and make the origin look broken.
  const clientError = clientErrorFor(err);
  if (clientError) {
    res.status(clientError.status).json({
      error: { code: clientError.code, message: clientError.message, requestId: req.id },
    });
    return;
  }
  console.error(`[error] req=${req.id}`, err);
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId: req.id },
  });
}
