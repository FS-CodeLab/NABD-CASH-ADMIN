import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:cors});
const b64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
async function sha256(v:string){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json(405,{error:"METHOD_NOT_ALLOWED"});
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return json(500,{error:"SERVER_CONFIGURATION_ERROR"});
 const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
 if(!token)return json(401,{error:"AUTH_REQUIRED"});
 const authClient=createClient(url,anon,{auth:{persistSession:false},global:{headers:{Authorization:`Bearer ${token}`} }});
 const {data:{user},error:authError}=await authClient.auth.getUser(token);
 if(authError||!user)return json(401,{error:"INVALID_SESSION"});
 const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:roles,error:rolesError}=await db.from("user_roles").select("role").eq("user_id",user.id);
 if(rolesError)return json(500,{error:"ROLE_LOOKUP_FAILED"});
 const isAdmin=(roles??[]).some(r=>["admin","super_admin"].includes(r.role));
 let body:any;try{body=await req.json();}catch{return json(400,{error:"INVALID_JSON"});}
 const action=String(body?.action||"");
 const requestedId=String(body?.merchant_id||"").trim();
 let merchantQuery=db.from("merchants").select("id,status,owner_user_id,display_name,api_enabled,api_environment,api_webhook_url");
 if(requestedId){
   merchantQuery=merchantQuery.eq("id",requestedId);
   if(!isAdmin)merchantQuery=merchantQuery.eq("owner_user_id",user.id);
 }else{
   merchantQuery=merchantQuery.eq("owner_user_id",user.id);
 }
 const {data:merchant,error:mErr}=await merchantQuery.limit(1).maybeSingle();
 if(mErr||!merchant||merchant.status!=="active")return json(403,{error:"ACTIVE_MERCHANT_REQUIRED"});
 if(!isAdmin&&merchant.owner_user_id!==user.id)return json(403,{error:"PERMISSION_DENIED"});

 if(action==="issue"){
  if(!merchant.api_enabled)return json(403,{error:"MERCHANT_API_DISABLED"});
  const label=String(body?.label||"Nabd Cash API key").trim().slice(0,80);
  const environment=body?.environment==="live"?"live":"test";
  if(environment!==merchant.api_environment)return json(403,{error:"API_ENVIRONMENT_NOT_APPROVED"});
  const {count}=await db.from("merchant_api_keys").select("id",{count:"exact",head:true}).eq("merchant_id",merchant.id).eq("environment",environment).is("revoked_at",null);
  if((count??0)>=10)return json(409,{error:"ACTIVE_KEY_LIMIT_REACHED"});
  const raw=new Uint8Array(32);crypto.getRandomValues(raw);
  const secret=`nbc_${environment}_${b64url(raw)}`,hash=await sha256(secret);
  const requestedPermissions=Array.isArray(body?.permissions)?body.permissions.map(String):["payments:create","payments:read"];
  const permissions=[...new Set(requestedPermissions.filter((x:string)=>["payments:create","payments:read"].includes(x)))];
  if(!permissions.length)return json(400,{error:"VALID_PERMISSION_REQUIRED"});
  const {data:row,error}=await db.from("merchant_api_keys").insert({
   merchant_id:merchant.id,label,key_prefix:secret.slice(0,16),key_hash:hash,environment,
   permissions,webhook_url:merchant.api_webhook_url,created_by:user.id
  }).select("id,label,key_prefix,environment,permissions,created_at").single();
  if(error)return json(500,{error:"KEY_CREATION_FAILED"});
  await db.from("audit_logs").insert({actor_id:user.id,action:"merchant.api_key.issued",entity_type:"merchant_api_key",entity_id:row.id,details:{environment,label,merchant_id:merchant.id,issued_by_admin:isAdmin}});
  return json(201,{key:secret,warning:"Copy this key now. It will not be shown again.",record:row});
 }
 if(action==="revoke"){
  const id=String(body?.key_id||"");if(!id)return json(400,{error:"KEY_ID_REQUIRED"});
  const {data:row,error}=await db.from("merchant_api_keys").update({revoked_at:new Date().toISOString()}).eq("id",id).eq("merchant_id",merchant.id).is("revoked_at",null).select("id").maybeSingle();
  if(error||!row)return json(404,{error:"KEY_NOT_FOUND"});
  await db.from("audit_logs").insert({actor_id:user.id,action:"merchant.api_key.revoked",entity_type:"merchant_api_key",entity_id:id,details:{merchant_id:merchant.id,revoked_by_admin:isAdmin}});
  return json(200,{revoked:true,key_id:id});
 }
 if(action==="list"){
  const {data,error}=await db.from("merchant_api_keys").select("id,label,key_prefix,environment,permissions,last_used_at,expires_at,revoked_at,created_at").eq("merchant_id",merchant.id).order("created_at",{ascending:false}).limit(100);
  if(error)return json(500,{error:"KEY_LIST_FAILED"});
  return json(200,{keys:data,api_enabled:merchant.api_enabled,api_environment:merchant.api_environment});
 }
 return json(400,{error:"UNSUPPORTED_ACTION"});
});