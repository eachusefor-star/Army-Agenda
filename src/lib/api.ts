import type { Member, UserRole } from '../shared/types';
import { supabaseApi } from './supabaseApi';

export interface AuthStatusResponse {
  authenticated: boolean;
  userId: string | null;
  email: string | null;
  displayName: string | null;
  profileName?: string | null;
  boundMemberId: number | null;
  members?: Member[];
  role: UserRole;
  isMaster: boolean;
  missingSupabaseConfig?: boolean;
  supportsIndividualSignUp: boolean;
}

// Supabase Auth is the ONLY source of identity across the entire application.
// Legacy shared team login (TEAM_EMAIL / TEAM_PASSWORD / SESSION_SECRET / expressApi / X-Member-Id)
// has been completely removed.
export const api = supabaseApi;
