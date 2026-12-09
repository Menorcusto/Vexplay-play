// Vexplay Play — Cloudflare Worker
// Configure no painel da Cloudflare:
// SESSION_SECRET = segredo longo e aleatório (Secret)
// XTREAM_SERVERS = [{"baseUrl":"https://cilops.com","name":"Vexplay"}] (Secret/Variable)
// FRONTEND_ORIGIN = origem do site publicado (opcional; ex.: https://menorcusto.github.io)
const corsHeaders = origin => ({
  "Access-Control-Allow-Origin": origin || "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
});
const encoder = new TextEncoder();
const json = (data, status=200, origin="*") =>
  new Response(JSON.stringify(data), {status, headers:{...corsHeaders(origin),"Content-Type":"application/json; charset=utf-8"}});
function b64url(bytes) {
  let binary=""; for (const byte of new Uint8Array(bytes)) binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function unb64url(value) {
  value=value.replace(/-/g,"+").replace(/_/g,"/");
  while(value.length%4) value+="=";
  const binary=atob(value), out=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++) out[i]=binary.charCodeAt(i);
  return out;
}
async function cryptoKey(secret) {
  return crypto.subtle.importKey("raw",encoder.encode(secret),{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function createToken(payload, secret) {
  const iv=crypto.getRandomValues(new Uint8Array(12)), key=await cryptoKey(secret);
  const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,encoder.encode(JSON.stringify(payload)));
  return b64url(iv)+"."+b64url(encrypted);
}
async function readToken(value, secret) {
  const parts=(value||"").split(".");
  if(parts.length!==2) throw new Error("Sessão inválida. Entre novamente.");
  const key=await cryptoKey(secret);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64url(parts[0])},key,unb64url(parts[1]));
  const payload=JSON.parse(new TextDecoder().decode(plain));
  if(!payload.exp || payload.exp<Date.now()) throw new Error("Sua sessão expirou. Entre novamente.");
  return payload;
}
function getServers(env) {
  if(!env.XTREAM_SERVERS) throw new Error("O servidor de conteúdo ainda não foi configurado no backend.");
  const servers=JSON.parse(env.XTREAM_SERVERS);
  if(!Array.isArray(servers)||!servers.length) throw new Error("Configuração de servidor inválida.");
  return servers;
}
function endpoint(baseUrl, params) {
  const url=new URL("/player_api.php",baseUrl);
  for(const [key,value] of Object.entries(params)) if(value!==undefined && value!==null) url.searchParams.set(key,String(value));
  return url;
}
async function xtream(session, params={}) {
  const response=await fetch(endpoint(session.baseUrl,{username:session.username,password:session.password,...params}),{
    headers:{"Accept":"application/json"},redirect:"follow"
  });
  if(!response.ok) throw new Error("Não foi possível consultar o servidor de conteúdo.");
  return response.json();
}
function streamExtension(value) {
  const ext=String(value||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  return ["m3u8","ts","mp4","mkv","avi","mov"].includes(ext)?ext:"m3u8";
}
export default {
 async fetch(request,env) {
  const origin=request.headers.get("Origin")||"*";
  const allowed=env.FRONTEND_ORIGIN||"*";
  const corsOrigin=(allowed==="*"||allowed===origin)?allowed:"null";
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers:corsHeaders(corsOrigin)});
  const url=new URL(request.url);
  try {
   if(url.pathname==="/api/login" && request.method==="POST") {
    if(!env.SESSION_SECRET) throw new Error("Configure SESSION_SECRET no backend da Cloudflare.");
    const body=await request.json(), username=String(body.username||"").trim(), password=String(body.password||"");
    if(!username||!password) return json({error:"Informe usuário e senha."},400,corsOrigin);
    let session=null, lastError=null;
    for(const server of getServers(env)) {
      const baseUrl=String(server.baseUrl||"").replace(/\/+$/,"");
      if(!baseUrl.startsWith("https://")) continue;
      try {
        const account=await xtream({baseUrl,username,password});
        if(account && account.user_info && Number(account.user_info.auth)===1) {
          session={baseUrl,username,password,exp:Date.now()+4*60*60*1000};
          break;
        }
      } catch(error) { lastError=error; }
    }
    if(!session) return json({error:lastError?"Não foi possível conectar ao servidor. Tente novamente.":"Usuário ou senha inválidos."},401,corsOrigin);
    return json({token:await createToken(session,env.SESSION_SECRET)},200,corsOrigin);
   }
   if(url.pathname.startsWith("/api/")) {
    if(!env.SESSION_SECRET) throw new Error("Configuração de sessão ausente no backend.");
    const auth=request.headers.get("Authorization")||"";
    if(!auth.startsWith("Bearer ")) return json({error:"Faça login para continuar."},401,corsOrigin);
    const session=await readToken(auth.slice(7),env.SESSION_SECRET);
    if(url.pathname==="/api/catalog" && request.method==="GET") {
      const kind=url.searchParams.get("kind")||"live";
      const action={live:"get_live_categories",movie:"get_vod_categories",series:"get_series_categories"}[kind];
      if(!action) return json({error:"Categoria inválida."},400,corsOrigin);
      const categories=await xtream(session,{action});
      return json({categories:Array.isArray(categories)?categories:[]},200,corsOrigin);
    }
    if(url.pathname==="/api/items" && request.method==="GET") {
      const kind=url.searchParams.get("kind")||"live", categoryId=url.searchParams.get("category_id");
      const action={live:"get_live_streams",movie:"get_vod_streams",series:"get_series"}[kind];
      if(!action) return json({error:"Tipo de conteúdo inválido."},400,corsOrigin);
      const raw=await xtream(session,{action,category_id:categoryId});
      return json({items:Array.isArray(raw)?raw:[]},200,corsOrigin);
    }
    if(url.pathname==="/api/play" && request.method==="POST") {
      const body=await request.json(), kind=body.kind, item=body.item||{};
      const id=item.stream_id||item.series_id||item.id;
      if(!id) return json({error:"Conteúdo sem identificador de reprodução."},400,corsOrigin);
      if(kind==="series") return json({error:"A reprodução de episódios de séries será habilitada na próxima etapa."},501,corsOrigin);
      const type=kind==="movie"?"movie":"live";
      const ext=type==="movie"?streamExtension(item.container_extension):"ts";
      const path=type+"/"+encodeURIComponent(session.username)+"/"+encodeURIComponent(session.password)+"/"+encodeURIComponent(id)+"."+ext;
      return json({url:session.baseUrl.replace(/\/+$/,"")+"/"+path},200,corsOrigin);
    }
    return json({error:"Rota não encontrada."},404,corsOrigin);
   }
   return json({error:"Vexplay Play API ativa."},200,corsOrigin);
  } catch(error) {
   return json({error:error.message||"Erro interno."},500,corsOrigin);
  }
 }
};