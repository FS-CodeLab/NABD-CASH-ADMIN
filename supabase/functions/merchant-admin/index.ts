import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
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
  if (raw.length > 16_000) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  let body: Record<string, unknown>;
  try { const parsed = JSON.parse(raw); if (!isObject(parsed)) throw new Error(); body = parsed; }
  catch { return json({ error: "INVALID_JSON" }, 400); }
  const phone = String(body.phone ?? "").trim();
  const password = String(body.password ?? "");
  const fullName = String(body.full_name ?? "").trim();
  const legalName = String(body.legal_name ?? "").trim();
  const displayName = String(body.display_name ?? "").trim();
  if (!/^\+?[0-9]{8,15}$/.test(phone) || password.length < 12 || password.length > 128 ||
      !fullName || fullName.length > 120 || !legalName || legalName.length > 160 || !displayName || displayName.length > 120) {
    return json({ error: "VALIDATION_FAILED", message: "تحقق من رقم الجوال والأسماء، واستخدم كلمة مرور من 12 إلى 128 خانة." }, 400);
  }
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    phone, password, phone_confirm: true,
    user_metadata: { full_name: fullName, account_origin: "admin_merchant_creation" },
  });
  if (createError || !created.user) return json({ error: "ACCOUNT_CREATION_FAILED" }, 400);
  const { data: merchant, error: merchantError } = await admin.from("merchants").insert({
    owner_user_id: created.user.id, legal_name: legalName, display_name: displayName,
    registration_number: body.registration_number ? String(body.registration_number).slice(0, 80) : null,
    category: body.category ? String(body.category).slice(0, 80) : null, status: "pending",
  }).select("id,owner_user_id,legal_name,display_name,status").single();
  if (merchantError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return json({ error: "MERCHANT_RECORD_FAILED" }, 500);
  }
  const { error: auditError } = await admin.from("audit_logs").insert({
    actor_id: userData.user.id, action: "merchant.account_created", entity_type: "merchant", entity_id: merchant.id,
    details: { new_user_id: created.user.id, status: "pending" },
  });
  if (auditError) return json({ error: "AUDIT_LOG_FAILED", account_created: true, merchant_id: merchant.id }, 500);
  return json({ merchant, account_created: true, role_granted: false, note: "Account created as pending. Merchant role and operational permissions are granted only after admin approval." });
});