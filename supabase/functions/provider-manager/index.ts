import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const safeHttpsUrl = (value: unknown, max = 500): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  try { const u = new URL(value.trim()); if (u.protocol !== "https:" || u.username || u.password) return null; return u.toString().slice(0, max); }
  catch { return null; }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !serviceKey) return json({ error: "SERVER_CONFIGURATION_ERROR" }, 500);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "AUTH_REQUIRED" }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return json({ error: "INVALID_SESSION" }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", userData.user.id);
  if (roleError) return json({ error: "ROLE_LOOKUP_FAILED" }, 500);
  if (!(roles ?? []).some((r) => ["admin", "super_admin"].includes(r.role))) return json({ error: "PERMISSION_DENIED" }, 403);
  const raw = await req.text();
  if (raw.length > 64_000) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  let body: Record<string, unknown>;
  try { const parsed = JSON.parse(raw); if (!isObject(parsed)) throw new Error(); body = parsed; }
  catch { return json({ error: "INVALID_JSON" }, 400); }
  const code = String(body.code ?? "").trim().toLowerCase();
  const displayName = String(body.display_name ?? "").trim();
  const environment = String(body.environment ?? "sandbox");
  const config = isObject(body.configuration) ? body.configuration : {};
  const secrets = isObject(body.secrets) ? body.secrets : {};
  if (!/^[a-z][a-z0-9_-]{1,63}$/.test(code) || !displayName || displayName.length > 100) return json({ error: "INVALID_PROVIDER_DETAILS" }, 400);
  if (!["sandbox", "production"].includes(environment)) return json({ error: "INVALID_ENVIRONMENT" }, 400);
  if (config.base_url && !safeHttpsUrl(config.base_url)) return json({ error: "HTTPS_BASE_URL_REQUIRED" }, 400);
  if (config.documentation_url && !safeHttpsUrl(config.documentation_url)) return json({ error: "HTTPS_DOCUMENTATION_URL_REQUIRED" }, 400);
  const allowedCapabilities = ["deposit", "withdrawal", "transfer", "balance", "payment", "refund", "webhook"];
  const endpoints: Record<string, string> = {};
  if (isObject(config.endpoints)) {
    for (const [key, value] of Object.entries(config.endpoints).slice(0, 12)) {
      if (!allowedCapabilities.includes(key) || typeof value !== "string") continue;
      const endpoint = value.trim();
      if (endpoint && endpoint.length <= 250 && (endpoint.startsWith("/") || safeHttpsUrl(endpoint))) endpoints[key] = endpoint;
    }
  }
  const safeConfig = {
    base_url: safeHttpsUrl(config.base_url),
    auth_type: typeof config.auth_type === "string" ? config.auth_type.slice(0, 40) : "bearer",
    capabilities: Array.isArray(config.capabilities) ? [...new Set(config.capabilities.filter((x) => allowedCapabilities.includes(String(x))).map(String))].slice(0, 7) : [],
    endpoints,
    timeout_ms: Math.min(30000, Math.max(3000, Number(config.timeout_ms) || 10000)),
    callback_path: "/functions/v1/provider-webhook/" + code,
    documentation_url: safeHttpsUrl(config.documentation_url),
  };
  const secretKeys = ["api_username", "api_password", "api_key", "private_key", "merchant_id", "client_id", "client_secret"];
  const safeSecrets: Record<string, string> = {};
  for (const key of secretKeys) {
    const value = secrets[key];
    if (typeof value === "string" && value.length > 0) {
      if (value.length > 8192) return json({ error: "SECRET_VALUE_TOO_LONG" }, 400);
      safeSecrets[key] = value;
    }
  }
  const { data: provider, error: providerError } = await admin.from("payment_providers").upsert({
    code, display_name: displayName, environment, enabled: false,
    configuration: safeConfig, health_status: "not_configured", configuration_status: "draft", last_config_checked_at: null, updated_by: userData.user.id,
  }, { onConflict: "code" }).select("id,code,display_name,environment,enabled,health_status").single();
  if (providerError || !provider) return json({ error: "PROVIDER_SAVE_FAILED" }, 400);
  if (Object.keys(safeSecrets).length) {
    const { error: secretError } = await admin.rpc("internal_upsert_provider_secret", {
      p_provider_code: code, p_secret_payload: safeSecrets, p_description: "Encrypted credentials for " + displayName,
    });
    if (secretError) return json({ error: "SECRET_VAULT_SAVE_FAILED", provider_saved: true }, 500);
    const { error: refError } = await admin.from("payment_providers").update({ secret_reference: "vault:" + code }).eq("id", provider.id);
    if (refError) return json({ error: "SECRET_REFERENCE_UPDATE_FAILED", provider_saved: true }, 500);
  }
  const { error: auditError } = await admin.from("audit_logs").insert({
    actor_id: userData.user.id, action: "provider.configuration_saved", entity_type: "payment_provider", entity_id: provider.id,
    details: { code, environment, capabilities: safeConfig.capabilities, credentials_updated: Object.keys(safeSecrets).length > 0 },
  });
  if (auditError) return json({ error: "AUDIT_LOG_FAILED", provider_saved: true }, 500);
  return json({ provider, credentials_stored_securely: Object.keys(safeSecrets).length > 0, enabled: false,
    note: "Provider saved but remains disabled until its adapter is implemented and sandbox verification passes." });
});