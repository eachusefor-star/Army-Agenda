import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import http from 'http';
import path from 'path';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);

type ApiHandler = (req: Request, res: Response) => unknown | Promise<unknown>;

function lazyApiRoute(loader: () => Promise<{ default: ApiHandler }>) {
  let cached: Promise<ApiHandler> | null = null;
  return async (req: Request, res: Response) => {
    try {
      if (!cached) {
        cached = loader().then((m) => m.default);
      }
      const handler = await cached;
      await handler(req, res);
    } catch (err) {
      cached = null;
      console.error('API route error:', err);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'تعذر تنفيذ الطلب على الخادم.' });
      }
    }
  };
}

// Mount audio transcription route BEFORE global 1mb JSON parser so audio uploads up to 4MB (raw or base64 JSON) work cleanly
app.all(
  '/api/voice/transcribe',
  express.json({ limit: '6mb' }),
  lazyApiRoute(() => import('./api/voice/transcribe.ts'))
);

app.use(express.json({ limit: '1mb' }));

// Mount the exact same Supabase-authenticated serverless API handlers used in production.
// Lazy-loaded on first request so the dev server binds port 3000 immediately on cold start.
app.all('/api/keepalive', lazyApiRoute(() => import('./api/keepalive.ts')));
app.all('/api/auth/clear-legacy-cookie', lazyApiRoute(() => import('./api/auth/clear-legacy-cookie.ts')));
app.all('/api/push/vapid-public-key', lazyApiRoute(() => import('./api/push/vapid-public-key.ts')));
app.all('/api/push/subscribe', lazyApiRoute(() => import('./api/push/subscribe.ts')));
app.all('/api/push/send', lazyApiRoute(() => import('./api/push/send.ts')));
app.all('/api/push/test', lazyApiRoute(() => import('./api/push/test.ts')));
app.all('/api/notifications/events', lazyApiRoute(() => import('./api/notifications/events.ts')));
app.all('/api/cron/reminders', lazyApiRoute(() => import('./api/cron/reminders.ts')));
app.all('/api/cron/late-tasks', lazyApiRoute(() => import('./api/cron/late-tasks.ts')));
app.all('/api/voice/understand', lazyApiRoute(() => import('./api/voice/understand.ts')));
app.all('/api/voice/diagnostics', lazyApiRoute(() => import('./api/voice/diagnostics.ts')));

// Explicitly reject any stale legacy shared-login endpoints with 410 Gone (Express 4 wildcard)
app.all('/api/auth/*', (_req, res) => {
  res.setHeader('Set-Cookie', [
    'agenda_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned',
    'agenda_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
  ]);
  res.status(410).json({
    ok: false,
    error: 'تم إيقاف نظام الدخول المشترك نهائياً. يرجى استخدام حسابك الشخصي عبر Supabase Auth.',
  });
});

async function startServer() {
  const server = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`أجندة اليوم server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
