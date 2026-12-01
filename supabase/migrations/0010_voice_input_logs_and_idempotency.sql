-- =============================================================================
-- Migration 0010: Voice Input Usage Logs (Metadata Only) & Idempotency Guard
-- =============================================================================
-- Safe to re-run (fully idempotent).
-- Does NOT modify existing tasks, task_logs, notes, notifications, status values,
-- completion locks, Dean day assignments, or VAPID keys.
--
-- Privacy & Security:
--   1. `public.voice_usage_logs` stores ONLY operational metadata (user_id,
--      step, success, audio duration_ms, latency_ms, short error_code, created_at).
--      It NEVER stores audio blobs or transcripts.
--   2. Written server-side via SUPABASE_SERVICE_ROLE_KEY (direct client writes
--      are blocked by RLS). Readable ONLY by verified Master accounts via
--      `public.is_master(auth.uid())`.
--   3. `public.voice_idempotency_keys` prevents duplicate note/task creation
--      when a user double-taps Confirm or retries on flaky mobile networks.
-- =============================================================================

-- 1. Voice usage & error diagnostics table (powers per-user rate limits + Master diagnostics)
CREATE TABLE IF NOT EXISTS public.voice_usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('transcribe', 'understand')),
  success boolean NOT NULL DEFAULT false,
  duration_ms integer NULL CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 120000)),
  latency_ms integer NULL CHECK (latency_ms IS NULL OR latency_ms >= 0),
  error_code text NULL CHECK (error_code IS NULL OR char_length(error_code) <= 80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_voice_usage_logs_user_step_created
  ON public.voice_usage_logs (user_id, step, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_voice_usage_logs_created
  ON public.voice_usage_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_voice_usage_logs_errors_created
  ON public.voice_usage_logs (created_at DESC)
  WHERE success = false;

ALTER TABLE public.voice_usage_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Master can read voice usage logs" ON public.voice_usage_logs;
CREATE POLICY "Master can read voice usage logs"
  ON public.voice_usage_logs
  FOR SELECT
  TO authenticated
  USING (public.is_master(auth.uid()));

-- Explicitly deny direct INSERT/UPDATE/DELETE from client roles; server uses service_role
REVOKE INSERT, UPDATE, DELETE ON public.voice_usage_logs FROM anon, authenticated;
GRANT SELECT ON public.voice_usage_logs TO authenticated;

-- 2. Idempotency table to guarantee create-only voice confirmations never create duplicates
CREATE TABLE IF NOT EXISTS public.voice_idempotency_keys (
  idempotency_key uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('note', 'task')),
  entity_id text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_voice_idempotency_user_created
  ON public.voice_idempotency_keys (user_id, created_at DESC);

ALTER TABLE public.voice_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own voice idempotency keys" ON public.voice_idempotency_keys;
CREATE POLICY "Users can read own voice idempotency keys"
  ON public.voice_idempotency_keys
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert own voice idempotency keys" ON public.voice_idempotency_keys;
CREATE POLICY "Users can insert own voice idempotency keys"
  ON public.voice_idempotency_keys
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can update own voice idempotency keys" ON public.voice_idempotency_keys;
CREATE POLICY "Users can update own voice idempotency keys"
  ON public.voice_idempotency_keys
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.voice_idempotency_keys TO authenticated;
