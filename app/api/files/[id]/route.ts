import {env} from "cloudflare:workers";
import {getChatGPTUser} from "../../../chatgpt-auth";
type Context={params:Promise<{id:string}>};
async function key(c:Context){const u=await getChatGPTUser();const {id}=await c.params;return u&&/^[a-f0-9-]{36}$/.test(id)?u.userId+"/"+id:null}
export async function GET(_:Request,c:Context){const k=await key(c);if(!k)return new Response("Not found",{status:404});const f=await env.BUCKET!.get(k);if(!f)return new Response("Not found",{status:404});return new Response(f.body,{headers:{"Content-Type":"application/octet-stream","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(f.customMetadata?.name||"document"),"X-Content-Type-Options":"nosniff","Cache-Control":"no-store"}})}
export async function DELETE(req:Request,c:Context){if(req.headers.get("sec-fetch-site")==="cross-site")return new Response("Forbidden",{status:403});const k=await key(c);if(!k)return new Response("Not found",{status:404});await env.BUCKET!.delete(k);return Response.json({ok:true})}
