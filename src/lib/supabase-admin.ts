import type { SupabaseClient } from "@supabase/supabase-js";
import { neonAdmin } from "./neon-client";

/**
 * Drop-in supabaseAdmin export backed 100% by Neon PostgreSQL & Cloudflare R2.
 * Eliminates all Supabase egress quotas, rate limits, and service-role locks.
 */
export const supabaseAdmin: SupabaseClient = neonAdmin as unknown as SupabaseClient;

