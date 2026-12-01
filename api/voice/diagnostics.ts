import type { IncomingMessage } from 'http';
import { getSupabaseConfig, sendJson, verifySupabaseBearer, type VercelResponse } from '../_pushUtils.js';
import { verifyMasterRoleServer } from '../_voiceUtils.js';
import { resolveUserDisplayName, type Member, type UserProfile } from '../../src/shared/types.js';
import type { VoiceDiagnosticsResponse, VoiceStep } from '../../src/shared/voiceSchema.js';

interface VoiceLogRow {
  id: string;
  user_id: string;
  step: VoiceStep;
  success: boolean;
  duration_ms: number | null;
  latency_ms: number | null;
  error_code: string | null;
  created_at: string;
}

/**
 * Master-only Voice Diagnostics API:
 * - Verifies live Supabase JWT AND confirms caller holds `master` role in `public.user_roles`
 * - Returns success rate, average latency, per-step breakdown, and last 20 errors
 * - Never exposes audio or transcripts (only operational metadata exists in voice_usage_logs)
 */
export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: VercelResponse
): Promise<void> {
  try {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }

    const auth = await verifySupabaseBearer(req);
    if (!auth) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    const isMaster = await verifyMasterRoleServer(auth.userId);
    if (!isMaster) {
      sendJson(res, 403, { ok: false, error: 'Forbidden — Master access required.' });
      return;
    }

    const cfg = getSupabaseConfig();
    if (!cfg || !cfg.serviceRoleKey) {
      sendJson(res, 503, { ok: false, error: 'Server database configuration unavailable.' });
      return;
    }

    const srHeaders = {
      apikey: cfg.serviceRoleKey,
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
      'Content-Type': 'application/json',
    };

    const [logsRes, membersRes, profilesRes] = await Promise.all([
      fetch(
        `${cfg.origin}/rest/v1/voice_usage_logs?select=id,user_id,step,success,duration_ms,latency_ms,error_code,created_at&order=created_at.desc&limit=500`,
        { headers: srHeaders }
      ),
      fetch(`${cfg.origin}/rest/v1/members?select=id,name,auth_user_id&order=id.asc`, {
        headers: srHeaders,
      }).catch(() => null),
      fetch(`${cfg.origin}/rest/v1/profiles?select=user_id,display_name,email,member_id`, {
        headers: srHeaders,
      }).catch(() => null),
    ]);

    if (!logsRes.ok) {
      const errText = await logsRes.text().catch(() => '');
      const missingTable =
        logsRes.status === 404 ||
        errText.includes('voice_usage_logs') ||
        errText.includes('42P01') ||
        errText.includes('PGRST205');
      if (missingTable) {
        const empty: VoiceDiagnosticsResponse = {
          ok: true,
          migrationMissing: true,
          totalRequests: 0,
          successCount: 0,
          failureCount: 0,
          successRatePct: 0,
          avgLatencyMs: 0,
          byStep: {
            transcribe: { total: 0, success: 0, avgLatencyMs: 0 },
            understand: { total: 0, success: 0, avgLatencyMs: 0 },
          },
          recentErrors: [],
        };
        sendJson(res, 200, empty);
        return;
      }
      sendJson(res, 500, { ok: false, error: 'Failed to load voice diagnostics.' });
      return;
    }

    const logs = (await logsRes.json()) as VoiceLogRow[];
    const members: Member[] =
      membersRes && membersRes.ok ? ((await membersRes.json().catch(() => [])) as Member[]) : [];
    const profiles: UserProfile[] =
      profilesRes && profilesRes.ok
        ? ((await profilesRes.json().catch(() => [])) as UserProfile[])
        : [];

    const totalRequests = logs.length;
    const successCount = logs.filter((r) => r.success).length;
    const failureCount = totalRequests - successCount;
    const successRatePct =
      totalRequests > 0 ? Math.round((successCount / totalRequests) * 1000) / 10 : 0;

    const latencyRows = logs.filter((r) => typeof r.latency_ms === 'number' && r.latency_ms >= 0);
    const avgLatencyMs =
      latencyRows.length > 0
        ? Math.round(
            latencyRows.reduce((sum, r) => sum + (r.latency_ms ?? 0), 0) / latencyRows.length
          )
        : 0;

    const summarizeStep = (step: VoiceStep) => {
      const subset = logs.filter((r) => r.step === step);
      const okCount = subset.filter((r) => r.success).length;
      const lat = subset.filter((r) => typeof r.latency_ms === 'number' && r.latency_ms >= 0);
      const avg =
        lat.length > 0
          ? Math.round(lat.reduce((s, r) => s + (r.latency_ms ?? 0), 0) / lat.length)
          : 0;
      return { total: subset.length, success: okCount, avgLatencyMs: avg };
    };

    const recentErrors = logs
      .filter((r) => !r.success)
      .slice(0, 20)
      .map((r) => ({
        id: r.id,
        created_at: r.created_at,
        step: r.step,
        error_code: r.error_code,
        duration_ms: r.duration_ms,
        latency_ms: r.latency_ms,
        user_id: r.user_id,
        user_label: resolveUserDisplayName(r.user_id, profiles, members),
      }));

    const responseBody: VoiceDiagnosticsResponse = {
      ok: true,
      totalRequests,
      successCount,
      failureCount,
      successRatePct,
      avgLatencyMs,
      byStep: {
        transcribe: summarizeStep('transcribe'),
        understand: summarizeStep('understand'),
      },
      recentErrors,
    };

    sendJson(res, 200, responseBody);
  } catch (err) {
    console.error('[voice/diagnostics] error:', err instanceof Error ? err.message : err);
    sendJson(res, 500, { ok: false, error: 'Unexpected diagnostics error.' });
  }
}
