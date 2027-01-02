import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, idempotency-key","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:cors});
async function sha256(v:string){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json(405,{error:"METHOD_NOT_ALLOWED"});
 const raw=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
 if(!/^nbc_(test|live)_[A-Za-z0-9_-]{40,60}$/.test(raw))return json(401,{error:"INVALID_API_KEY"});
 let body:any;try{body=await req.json();}catch{return json(400,{error:"INVALID_JSON"});}
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
 const hash=await sha256(raw);
 const {data:key,error:keyErr}=await db.from("merchant_api_keys").select("id,merchant_id,environment,permissions,expires_at,revoked_at").eq("key_hash",hash).eq("key_prefix",raw.slice(0,16)).maybeSingle();
 if(keyErr||!key||key.revoked_at||(key.expires_at&&new Date(key.expires_at).getTime()<Date.now()))return json(401,{error:"API_KEY_REVOKED_OR_UNKNOWN"});
 if(key.environment!==raw.split("_")[1])return json(401,{error:"API_KEY_ENVIRONMENT_MISMATCH"});
 const {data:merchant,error:mErr}=await db.from("merchants").select("id,status,display_name,api_enabled,api_environment").eq("id",key.merchant_id).maybeSingle();
 if(mErr||!merchant||merchant.status!=="active")return json(403,{error:"MERCHANT_NOT_ACTIVE"});
 if(!merchant.api_enabled)return json(403,{error:"MERCHANT_API_DISABLED"});
 if(merchant.api_environment!==key.environment)return json(403,{error:"MERCHANT_API_ENVIRONMENT_DISABLED"});
 await db.from("merchant_api_keys").update({last_used_at:new Date().toISOString()}).eq("id",key.id);
 const action=String(body?.action||"");
 if(action==="create_payment"){
  if(!key.permissions?.includes("payments:create"))return json(403,{error:"PERMISSION_DENIED"});
  const amount=Number(body?.amount);
  const currency=String(body?.currency||"ILS").toUpperCase();
  const orderId=String(body?.merchant_order_id||"").trim();
  const idem=String(req.headers.get("Idempotency-Key")||body?.idempotency_key||"").trim();
  if(!Number.isFinite(amount)||amount<=0||amount>100000||Math.round(amount*100)!==amount*100)return json(400,{error:"INVALID_AMOUNT"});
  if(currency!=="ILS")return json(400,{error:"UNSUPPORTED_CURRENCY"});
  if(!orderId||orderId.length>120)return json(400,{error:"INVALID_MERCHANT_ORDER_ID"});
  if(idem.length<16||idem.length>128)return json(400,{error:"IDEMPOTENCY_KEY_REQUIRED"});
  const safeUrl=(v:any)=>{if(!v)return null;try{const u=new URL(String(v));return u.protocol==="https:"?u.toString():null;}catch{return null;}};
  const returnUrl=body?.return_url?safeUrl(body.return_url):null;
  const cancelUrl=body?.cancel_url?safeUrl(body.cancel_url):null;
  if((body?.return_url&&!returnUrl)||(body?.cancel_url&&!cancelUrl))return json(400,{error:"RETURN_URL_MUST_USE_HTTPS"});
  const metadata=body?.metadata&&typeof body.metadata==="object"&&!Array.isArray(body.metadata)?body.metadata:{};
  if(JSON.stringify(metadata).length>4000)return json(400,{error:"METADATA_TOO_LARGE"});
  const {data:existing}=await db.from("merchant_payment_intents").select("id,reference,amount,currency,status,merchant_order_id,expires_at").eq("merchant_id",merchant.id).eq("idempotency_key",idem).maybeSingle();
  if(existing)return json(200,{duplicate:true,payment:existing});
  const {data:intent,error}=await db.from("merchant_payment_intents").insert({
   merchant_id:merchant.id,api_key_id:key.id,merchant_order_id:orderId,idempotency_key:idem,
   amount, currency, status:"pending", return_url:returnUrl,cancel_url:cancelUrl,
   description:String(body?.description||"").slice(0,250)||null,metadata
  }).select("id,reference,amount,fee,currency,status,merchant_order_id,expires_at,created_at").single();
  if(error)return json(500,{error:"PAYMENT_INTENT_CREATE_FAILED"});
  await db.from("merchant_api_events").insert({merchant_id:merchant.id,intent_id:intent.id,event_type:"payment.created",delivery_status:"disabled"});
  return json(201,{duplicate:false,payment:intent,notice:"Payment intent created. Customer authorization and settlement are not yet enabled in this release."});
 }
 if(action==="get_payment"){
  if(!key.permissions?.includes("payments:read"))return json(403,{error:"PERMISSION_DENIED"});
  const ref=String(body?.reference||"");
  if(!ref)return json(400,{error:"REFERENCE_REQUIRED"});
  const {data,error}=await db.from("merchant_payment_intents").select("reference,merchant_order_id,amount,fee,currency,status,expires_at,created_at,updated_at").eq("merchant_id",merchant.id).eq("reference",ref).maybeSingle();
  if(error||!data)return json(404,{error:"PAYMENT_NOT_FOUND"});
  return json(200,{payment:data});
 }
 return json(400,{error:"UNSUPPORTED_ACTION"});
});