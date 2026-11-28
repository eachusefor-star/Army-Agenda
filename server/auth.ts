import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';

const SESSION_COOKIE_NAME = 'agenda_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // ~30 days

// Server-side signing secret: reads process.env or falls back to a per-boot random secret
const SIGNING_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

interface SessionPayload {
  email: string;
  mode: 'team' | 'preview';
  exp: number;
}

interface StoredTeamAuth {
  email: string;
  password_hash: string;
  salt: string;
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getEnvTeamCredentials(): { email: string; password: string } | null {
  const email = process.env.TEAM_EMAIL?.trim();
  const password = process.env.TEAM_PASSWORD?.trim();
  if (email && password) {
    return { email: email.toLowerCase(), password };
  }
  return null;
}

export function getStoredTeamAuth(): StoredTeamAuth | null {
  const row = db
    .prepare(`SELECT email, password_hash, salt FROM team_auth WHERE id = 1`)
    .get() as StoredTeamAuth | undefined;
  return row ?? null;
}

export function hasConfiguredTeamPassword(): boolean {
  return Boolean(getEnvTeamCredentials() || getStoredTeamAuth());
}

export function claimTeamCredentials(email: string, password: string): { ok: boolean; error?: string } {
  if (getEnvTeamCredentials()) {
    return { ok: false, error: 'بيانات الدخول مضبوطة بالفعل من إعدادات الخادم.' };
  }
  if (getStoredTeamAuth()) {
    return { ok: false, error: 'تم إعداد حساب الفريق مسبقاً.' };
  }
  const normalizedEmail = email.trim().toLowerCase();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);

  const result = db
    .prepare(`
      INSERT OR IGNORE INTO team_auth (id, email, password_hash, salt, created_at)
      VALUES (1, ?, ?, ?, ?)
    `)
    .run(normalizedEmail, passwordHash, salt, new Date().toISOString());

  if (result.changes === 0) {
    return { ok: false, error: 'تم إعداد حساب الفريق مسبقاً.' };
  }
  return { ok: true };
}

export function verifyTeamCredentials(email: string, password: string): boolean {
  const normalizedEmail = email.trim().toLowerCase();
  const envCreds = getEnvTeamCredentials();
  if (envCreds) {
    return safeEqual(normalizedEmail, envCreds.email) && safeEqual(password, envCreds.password);
  }

  const stored = getStoredTeamAuth();
  if (!stored) return false;
  const candidateHash = hashPassword(password, stored.salt);
  return safeEqual(normalizedEmail, stored.email) && safeEqual(candidateHash, stored.password_hash);
}

export function createSessionToken(email: string, mode: 'team' | 'preview'): string {
  const payload: SessionPayload = {
    email,
    mode,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!safeEqual(signature, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  // Emit HttpOnly; Secure; SameSite=None; Partitioned so iframe preview & 30-day persistence work cleanly
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export interface AuthedRequest extends Request {
  session?: SessionPayload;
}

export function extractRequestToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractRequestToken(req);
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }

  // CSRF check for cookie-authenticated mutating requests
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
    let originMatches = false;
    if (origin && host) {
      try {
        originMatches = new URL(origin).host === host;
      } catch {
        originMatches = false;
      }
    }
    if (!requestedWith && !originMatches) {
      res.status(403).json({ error: 'طلب غير مصرح به.' });
      return;
    }
  }

  req.session = session;
  next();
}
