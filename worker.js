// Vexplay Play — Cloudflare Worker
// Configure em Settings > Variables and Secrets:
// SESSION_SECRET (Secret): chave aleatória longa, com pelo menos 32 caracteres.
// XTREAM_SERVERS (Secret ou Variable):
// [{"baseUrl":"https://cilops.com","name":"Vexplay"}]
// FRONTEND_ORIGIN (Variable): origem EXATA do site, por exemplo https://menorcusto.github.io

const encoder = new TextEncoder();

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function b64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function unb64url(value) {
  value = value.replace(/-/g, "+").replace(/_/g, "/");
  while (value.length % 4) value += "=";
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getCryptoKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function createSessionToken(payload, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getCryptoKey(secret);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(JSON.stringify(payload))
  );
  return b64url(iv) + "." + b64url(encrypted);
}

async function readSessionToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) throw new Error("Sessão inválida. Entre novamente.");
  const key = await getCryptoKey(secret);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64url(parts[0]) },
    key,
    unb64url(parts[1])
  );
  const session = JSON.parse(new TextDecoder().decode(plain));
  if (!session.exp || session.exp < Date.now()) throw new Error("Sua sessão expirou. Entre novamente.");
  return session;
}

function getServers(env) {
  if (!env.XTREAM_SERVERS) throw new Error("Configure XTREAM_SERVERS nas variáveis do Worker.");
  const servers = JSON.parse(env.XTREAM_SERVERS);
  if (!Array.isArray(servers) || !servers.length) throw new Error("A configuração XTREAM_SERVERS está inválida.");
  return servers;
}

function apiUrl(baseUrl, params) {
  const url = new URL("/player_api.php", baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return url;
}

async function xtream(session, params) {
  const response = await fetch(apiUrl(session.baseUrl, {
    username: session.username,
    password: session.password,
    ...params
  }), { headers: { "Accept": "application/json" } });

  if (!response.ok) throw new Error("O servidor de conteúdo não respondeu corretamente.");
  return response.json();
}

function safeExtension(value, fallback) {
  const ext = String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return ["m3u8", "ts", "mp4", "mkv", "avi", "mov"].includes(ext) ? ext : fallback;
}

function streamPath(session, kind, item) {
  const id = item.stream_id ?? item.id ?? item.episode_id;
  if (!id) throw new Error("Este conteúdo não possui identificador de reprodução.");

  const user = encodeURIComponent(session.username);
  const pass = encodeURIComponent(session.password);
  if (kind === "live") return `/live/${user}/${pass}/${encodeURIComponent(id)}.ts`;
  if (kind === "movie") {
    const ext = safeExtension(item.container_extension, "mp4");
    return `/movie/${user}/${pass}/${encodeURIComponent(id)}.${ext}`;
  }
  if (kind === "series") {
    const ext = safeExtension(item.container_extension, "mp4");
    return `/series/${user}/${pass}/${encodeURIComponent(id)}.${ext}`;
  }
  throw new Error("Tipo de reprodução inválido.");
}

function makeProxyUrl(requestUrl, token, upstreamUrl) {
  const current = new URL(requestUrl);
  const target = new URL(upstreamUrl);
  return `${current.origin}/api/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(target.pathname + target.search)}`;
}

async function proxyStream(request, env, session, token) {
  const requestUrl = new URL(request.url);
  const rawPath = requestUrl.searchParams.get("path") || "";
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return json({ error: "Caminho de reprodução inválido." }, 400, request.headers.get("Origin") || "*");
  }

  const upstreamUrl = new URL(rawPath, session.baseUrl);
  const base = new URL(session.baseUrl);
  if (upstreamUrl.origin !== base.origin) {
    return json({ error: "Endereço de reprodução não permitido." }, 400, request.headers.get("Origin") || "*");
  }

  const headers = new Headers();
  const range = request.headers.get("Range");
  if (range) headers.set("Range", range);

  const upstream = await fetch(upstreamUrl.toString(), {
    method: "GET",
    headers,
    redirect: "follow"
  });

  const contentType = upstream.headers.get("Content-Type") || "";
  const isPlaylist = /\.m3u8($|\?)/i.test(upstreamUrl.pathname) || contentType.toLowerCase().includes("mpegurl");

  if (isPlaylist && upstream.ok) {
    let playlist = await upstream.text();
    const rewrite = (value) => {
      try {
        const resolved = new URL(value, upstreamUrl);
        if (resolved.origin !== base.origin) return value;
        return makeProxyUrl(request.url, token, resolved.toString());
      } catch {
        return value;
      }
    };

    playlist = playlist
      .replace(/URI="([^"]+)"/g, (_, value) => `URI="${rewrite(value)}"`)
      .split(/\r?\n/)
      .map(line => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return line;
        return rewrite(trimmed);
      })
      .join("\n");

    return new Response(playlist, {
      status: upstream.status,
      headers: {
        ...corsHeaders(request.headers.get("Origin") || "*"),
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "no-store"
      }
    });
  }

  const responseHeaders = new Headers(corsHeaders(request.headers.get("Origin") || "*"));
  for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get("Origin");
    const configuredOrigin = env.FRONTEND_ORIGIN || "*";
    const originAllowed = configuredOrigin === "*" || configuredOrigin === requestOrigin;
    const responseOrigin = originAllowed ? configuredOrigin : "null";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(responseOrigin) });
    }

    const url = new URL(request.url);

    try {
      if (url.pathname === "/") {
        return json({ status: "online", app: "Vexplay Play API" }, 200, responseOrigin);
      }

      if (url.pathname === "/api/login" && request.method === "POST") {
        if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 32) {
          throw new Error("Configure SESSION_SECRET com pelo menos 32 caracteres.");
        }

        const body = await request.json();
        const username = String(body.username || "").trim();
        const password = String(body.password || "");
        if (!username || !password) return json({ error: "Informe usuário e senha." }, 400, responseOrigin);

        let validSession = null;
        for (const server of getServers(env)) {
          const baseUrl = String(server.baseUrl || "").replace(/\/+$/, "");
          if (!baseUrl.startsWith("https://")) continue;
          try {
            const account = await xtream({ baseUrl, username, password }, {});
            if (account?.user_info && Number(account.user_info.auth) === 1) {
              validSession = {
                baseUrl,
                username,
                password,
                exp: Date.now() + 4 * 60 * 60 * 1000
              };
              break;
            }
          } catch (_) {
            // Tenta o próximo servidor configurado.
          }
        }

        if (!validSession) return json({ error: "Não foi possível validar o usuário. Confira os dados ou tente novamente." }, 401, responseOrigin);
        const token = await createSessionToken(validSession, env.SESSION_SECRET);
        return json({ token }, 200, responseOrigin);
      }

      if (url.pathname.startsWith("/api/")) {
        if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 32) {
          throw new Error("Configuração SESSION_SECRET ausente ou inválida.");
        }

        const isStream = url.pathname === "/api/stream";
        const token = isStream
          ? (url.searchParams.get("token") || "")
          : ((request.headers.get("Authorization") || "").startsWith("Bearer ")
              ? request.headers.get("Authorization").slice(7)
              : "");

        if (!token) return json({ error: "Faça login para continuar." }, 401, responseOrigin);
        const session = await readSessionToken(token, env.SESSION_SECRET);

        if (isStream && request.method === "GET") {
          return proxyStream(request, env, session, token);
        }

        if (url.pathname === "/api/catalog" && request.method === "GET") {
          const kind = url.searchParams.get("kind") || "live";
          const action = { live: "get_live_categories", movie: "get_vod_categories", series: "get_series_categories" }[kind];
          if (!action) return json({ error: "Tipo de categoria inválido." }, 400, responseOrigin);
          const categories = await xtream(session, { action });
          return json({ categories: Array.isArray(categories) ? categories : [] }, 200, responseOrigin);
        }

        if (url.pathname === "/api/items" && request.method === "GET") {
          const kind = url.searchParams.get("kind") || "live";
          const categoryId = url.searchParams.get("category_id");
          const action = { live: "get_live_streams", movie: "get_vod_streams", series: "get_series" }[kind];
          if (!action) return json({ error: "Tipo de conteúdo inválido." }, 400, responseOrigin);
          const items = await xtream(session, { action, category_id: categoryId });
          return json({ items: Array.isArray(items) ? items : [] }, 200, responseOrigin);
        }

        if (url.pathname === "/api/series" && request.method === "GET") {
          const seriesId = url.searchParams.get("id");
          if (!seriesId) return json({ error: "Informe a série." }, 400, responseOrigin);
          const info = await xtream(session, { action: "get_series_info", series_id: seriesId });
          return json({ info }, 200, responseOrigin);
        }

        if (url.pathname === "/api/play" && request.method === "POST") {
          const body = await request.json();
          const kind = body.kind;
          const item = body.item || {};
          const path = streamPath(session, kind, item);
          const proxy = new URL("/api/stream", request.url);
          proxy.searchParams.set("token", token);
          proxy.searchParams.set("path", path);
          return json({ url: proxy.toString() }, 200, responseOrigin);
        }

        return json({ error: "Rota não encontrada." }, 404, responseOrigin);
      }

      return json({ error: "Rota não encontrada." }, 404, responseOrigin);
    } catch (error) {
      return json({ error: error.message || "Erro interno no Worker." }, 500, responseOrigin);
    }
  }
};
