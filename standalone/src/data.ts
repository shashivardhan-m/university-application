import {client} from "./supabase";
const table="admitpilot_workspaces", bucket="admitpilot-documents";
const keys=["applications","tasks","expenses","scholarships","documents","notes"] as const;
export function validateWorkspace(value:unknown, imported=false){
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid workspace.");
  const src=value as Record<string,unknown>;const out:Record<string,unknown>={};
  for(const k of keys){
    if(!Array.isArray(src[k])||src[k].length>1500)throw Error("Invalid "+k);
    const records=src[k].map((item:unknown)=>{
      if(!item||typeof item!=="object"||Array.isArray(item))throw Error("Invalid record");
      const row:Record<string,string>={};
      for(const [key,v] of Object.entries(item)){if(typeof v!=="string"||v.length>20000)throw Error("Invalid record field");if(!["__proto__","constructor","prototype"].includes(key))row[key]=v;}
      if(!row.id||!row.title?.trim()||row.id.length>100||row.title.length>300)throw Error("Invalid record title or ID");
      if(imported||k!=="documents"){delete row.fileId;delete row.fileName;delete row.fileSize}
      return row;
    });
    if(new Set(records.map(r=>r.id)).size!==records.length)throw Error("Duplicate record ID");
    out[k]=records;
  }
  if(!src.profile||typeof src.profile!=="object"||Array.isArray(src.profile))throw Error("Invalid profile");
  const profile:Record<string,string>={};
  for(const [key,v] of Object.entries(src.profile)){if(typeof v!=="string"||v.length>1000)throw Error("Invalid profile field");if(!["__proto__","constructor","prototype"].includes(key))profile[key]=v}
  out.profile=profile;
  if(new TextEncoder().encode(JSON.stringify(out)).byteLength>1500000)throw Error("Workspace is too large.");
  return out;
}
export async function loadWorkspace(userId:string){
  const {data,error}=await client().from(table).select("data,revision").eq("owner",userId).maybeSingle();
  if(error)throw Error(error.message);
  return {data:data?validateWorkspace(data.data):null,revision:data?.revision??0};
}
export async function saveWorkspace(userId:string,next:unknown,revision:number){
  const data=validateWorkspace(next);
  const response=revision===0?await client().from(table).insert({owner:userId,data,revision:1}).select("revision").single():await client().from(table).update({data,revision:revision+1}).eq("owner",userId).eq("revision",revision).select("revision").maybeSingle();
  if(response.error){if(response.error.code==="23505")throw Error("Workspace was changed in another tab. Reload before editing.");throw Error(response.error.message)}
  if(!response.data)throw Error("Workspace was changed in another tab. Reload before editing.");
  return response.data.revision as number;
}
function path(userId:string,id:string){if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id))throw Error("Invalid file identifier");return userId+"/"+id}
export async function uploadDocument(userId:string,file:File){
  if(!file.size||file.size>10000000)throw Error("Select a nonempty file under 10 MB.");
  const id=crypto.randomUUID(),{error}=await client().storage.from(bucket).upload(path(userId,id),file,{upsert:false,contentType:"application/octet-stream"});
  if(error)throw Error(error.message);
  return {id,name:file.name.slice(0,200),size:file.size};
}
export async function removeDocument(userId:string,id:string){const {error}=await client().storage.from(bucket).remove([path(userId,id)]);if(error)throw Error(error.message)}
export async function downloadDocument(userId:string,id:string,name:string){
 const {data,error}=await client().storage.from(bucket).download(path(userId,id));
 if(error||!data)throw Error(error?.message||"File unavailable");
 const url=URL.createObjectURL(new Blob([data],{type:"application/octet-stream"})),a=document.createElement("a");
 a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
}

