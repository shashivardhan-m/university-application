import {getChatGPTUser,chatGPTSignInPath} from "./chatgpt-auth";
import Workspace from "./workspace";
export const dynamic="force-dynamic";
export default async function Page(){const user=await getChatGPTUser();if(!user)return <main className="signin"><div className="brandmark">A</div><h1>AdmitPilot</h1><p>Your graduate application workspace.</p><a className="primary" href={chatGPTSignInPath("/")} target="_top">Sign in with ChatGPT</a></main>;return <Workspace name={user.displayName}/>}
