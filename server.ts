import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import clearLegacyCookieHandler from './api/auth/clear-legacy-cookie.ts';
import cronLateTasksHandler from './api/cron/late-tasks.ts';
import cronRemindersHandler from './api/cron/reminders.ts';
import keepaliveHandler from './api/keepalive.ts';
import notificationEventsHandler from './api/notifications/events.ts';
import pushSendHandler from './api/push/send.ts';
import pushSubscribeHandler from './api/push/subscribe.ts';
import pushTestHandler from './api/push/test.ts';
import vapidPublicKeyHandler from './api/push/vapid-public-key.ts';
import voiceDiagnosticsHandler from './api/voice/diagnostics.ts';
import voiceTranscribeHandler from './api/voice/transcribe.ts';
import voiceUnderstandHandler from './api/voice/understand.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);

// Mount audio transcription route BEFORE global 1mb JSON parser so audio uploads up to 4MB (raw or base64 JSON) work cleanly
app.all('/api/voice/transcribe', express.json({ limit: '6mb' }), (req, res) => {
  void voiceTranscribeHandler(req, res);
});

app.use(express.json({ limit: '1mb' }));

// Mount the exact same Supabase-authenticated serverless API handlers used in production.
// Legacy shared team login (TEAM_EMAIL / TEAM_PASSWORD / SESSION_SECRET / agenda_session)
// has been completely removed: Supabase Auth is the ONLY source of identity.
app.all('/api/keepalive', (req, res) => {
  void keepaliveHandler(req, res);
});

app.all('/api/auth/clear-legacy-cookie', (req, res) => {
  clearLegacyCookieHandler(req, res);
});

app.all('/api/push/vapid-public-key', (req, res) => {
  vapidPublicKeyHandler(req, res);
});

app.all('/api/push/subscribe', (req, res) => {
  void pushSubscribeHandler(req, res);
});

app.all('/api/push/send', (req, res) => {
  void pushSendHandler(req, res);
});

app.all('/api/push/test', (req, res) => {
  void pushTestHandler(req, res);
});

app.all('/api/notifications/events', (req, res) => {
  void notificationEventsHandler(req, res);
});

app.all('/api/cron/reminders', (req, res) => {
  void cronRemindersHandler(req, res);
});

app.all('/api/cron/late-tasks', (req, res) => {
  void cronLateTasksHandler(req, res);
});

app.all('/api/voice/understand', (req, res) => {
  void voiceUnderstandHandler(req, res);
});

app.all('/api/voice/diagnostics', (req, res) => {
  void voiceDiagnosticsHandler(req, res);
});

// Explicitly reject any stale legacy shared-login endpoints with 410 Gone
app.all('/api/auth/{*splat}', (_req, res) => {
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
    app.get('{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`أجندة اليوم server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
