import { getSupabaseEnv, type SupabaseEnvConfig } from "@/lib/supabase/env";

export type SupabaseHealthState = "ok" | "unconfigured" | "unreachable";

export interface HealthCheckReport {
  ok: boolean;
  status: "ok" | "degraded";
  service: "sales-agent";
  checks: {
    app: "ok";
    supabase: SupabaseHealthState;
  };
  timestamp: string;
}

export interface HealthCheckDeps {
  getEnv?: () => SupabaseEnvConfig;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 4000;

export async function checkAppHealth(
  deps: HealthCheckDeps = {},
): Promise<HealthCheckReport> {
  const getEnv = deps.getEnv ?? getSupabaseEnv;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const env = getEnv();

  if (!env.isConfigured) {
    return {
      ok: false,
      status: "degraded",
      service: "sales-agent",
      checks: {
        app: "ok",
        supabase: "unconfigured",
      },
      timestamp: new Date().toISOString(),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`${env.url}/auth/v1/health`, {
      method: "GET",
      headers: {
        apikey: env.anonKey,
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        status: "degraded",
        service: "sales-agent",
        checks: {
          app: "ok",
          supabase: "unreachable",
        },
        timestamp: new Date().toISOString(),
      };
    }

    return {
      ok: true,
      status: "ok",
      service: "sales-agent",
      checks: {
        app: "ok",
        supabase: "ok",
      },
      timestamp: new Date().toISOString(),
    };
  } catch {
    return {
      ok: false,
      status: "degraded",
      service: "sales-agent",
      checks: {
        app: "ok",
        supabase: "unreachable",
      },
      timestamp: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
