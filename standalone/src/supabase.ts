import {createClient} from "@supabase/supabase-js";
import {deploymentUrl, deploymentKey} from "./deployment";
const url=import.meta.env.VITE_SUPABASE_URL||deploymentUrl;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY||deploymentKey;
export const configured=typeof url==="string"&&url.startsWith("https://")&&typeof key==="string"&&(key.startsWith("sb_publishable_")||key.startsWith("eyJ"));
export const supabase=configured?createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;
export function client(){if(!supabase)throw Error("Supabase configuration is missing.");return supabase}
