import type { IncomingMessage, ServerResponse } from 'http';

interface VercelResponse extends ServerResponse {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
}

function sendJson(res: VercelResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function getCairoToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * Vercel Serverless Function invoked once daily via vercel.json cron ("0 3 * * *")
 * to keep Supabase Free tier projects active without pausing after 7 days of inactivity.
 */
export default async function handler(
  req: IncomingMessage,
  res: VercelResponse
): Promise<void> {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  const supabaseUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ''
  ).trim();

  const supabaseAnonKey = (
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  let supabaseOk: boolean | null = null;

  if (
    supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('YOUR_PROJECT_REF') &&
    supabaseUrl.startsWith('https://')
  ) {
    try {
      const parsed = new URL(supabaseUrl);
      if (parsed.hostname.endsWith('.supabase.co')) {
        const response = await fetch(`${parsed.origin}/auth/v1/health`, {
          headers: { apikey: supabaseAnonKey },
        });
        supabaseOk = response.ok;
      }
    } catch {
      supabaseOk = false;
    }
  }

  sendJson(res, 200, {
    ok: true,
    supabaseOk,
    cairoToday: getCairoToday(),
    timestamp: new Date().toISOString(),
  });
}
