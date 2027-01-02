import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return json({error:"SERVER_CONFIGURATION_ERROR"},500);
 const authorization=req.headers.get("Authorization");if(!authorization)return json({error:"AUTH_REQUIRED"},401);
 const userClient=createClient(url,anon,{global:{headers:{Authorization:authorization}}});
 const {data:authData,error:authError}=await userClient.auth.getUser();
 if(authError||!authData.user)return json({error:"INVALID_SESSION"},401);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:roles,error:rolesError}=await admin.from("user_roles").select("role").eq("user_id",authData.user.id);
 if(rolesError)return json({error:"ROLE_LOOKUP_FAILED"},500);
 if(!(roles??[]).some(r=>["admin","super_admin"].includes(r.role)))return json({error:"PERMISSION_DENIED"},403);
 let body:Record<string,unknown>;
 try{const raw=await req.text();if(raw.length>8000)return json({error:"PAYLOAD_TOO_LARGE"},413);const parsed=JSON.parse(raw);if(!isObject(parsed))throw new Error();body=parsed;}catch{return json({error:"INVALID_JSON"},400);}
 const providerId=String(body.provider_id??"");if(!/^[0-9a-f-]{36}$/i.test(providerId))return json({error:"INVALID_PROVIDER_ID"},400);
 const {data:provider,error:providerError}=await admin.from("payment_providers").select("id,code,display_name,configuration,enabled").eq("id",providerId).maybeSingle();
 if(providerError||!provider)return json({error:"PROVIDER_NOT_FOUND"},404);
 const config=isObject(provider.configuration)?provider.configuration:{},missing:string[]=[];
 let base:URL|null=null;try{base=new URL(String(config.base_url??""));if(base.protocol!=="https:"||base.username||base.password)base=null;}catch{base=null;}
 if(!base)missing.push("عنوان API آمن HTTPS");
 const authType=String(config.auth_type??"bearer");
 if(!["bearer","basic","api_key","hmac","oauth2","custom"].includes(authType))missing.push("نوع المصادقة");
 const caps=Array.isArray(config.capabilities)?config.capabilities.map(String):[];
 if(!caps.length)missing.push("العمليات المدعومة");
 const endpoints=isObject(config.endpoints)?config.endpoints:{};
 for(const capability of caps.filter(x=>x!=="webhook")){const endpoint=endpoints[capability];if(typeof endpoint!=="string"||!endpoint.trim())missing.push("مسار "+capability);}
 let secrets:Record<string,unknown>={};
 const {data:secretText,error:secretError}=await admin.rpc("internal_get_provider_secret",{p_provider_code:provider.code});
 if(!secretError&&typeof secretText==="string"){try{const parsed=JSON.parse(secretText);if(isObject(parsed))secrets=parsed;}catch{}}
 const has=(key:string)=>typeof secrets[key]==="string"&&String(secrets[key]).length>0;
 const secretReady=authType==="basic"?has("api_username")&&has("api_password"):authType==="hmac"?has("private_key"):authType==="oauth2"?has("client_id")&&has("client_secret"):authType==="custom"?Object.values(secrets).some(v=>typeof v==="string"&&v.length>0):has("api_key")||has("client_secret");
 if(!secretReady)missing.push("بيانات المصادقة السرية المحفوظة");
 const ready=missing.length===0;
 const {error:updateError}=await admin.from("payment_providers").update({configuration_status:ready?"configured":"incomplete",last_config_checked_at:new Date().toISOString(),updated_by:authData.user.id}).eq("id",provider.id);
 if(updateError)return json({error:"PROVIDER_STATUS_UPDATE_FAILED"},500);
 await admin.from("audit_logs").insert({actor_id:authData.user.id,action:"provider.configuration_checked",entity_type:"payment_provider",entity_id:provider.id,details:{code:provider.code,ready,missing_fields:missing,network_request_made:false}});
 return json({ready,enabled:provider.enabled,configuration_status:ready?"configured":"incomplete",adapter_ready:false,network_test_performed:false,missing,message:ready?"اكتمل إدخال الإعدادات والبيانات السرية. لم يتم اختبار الاتصال الخارجي أو اعتماد Adapter؛ لذلك يبقى المزود غير مفعّل.":"توجد بيانات ناقصة. أكمِل الحقول وبيانات المصادقة ثم أعد الفحص."});
});