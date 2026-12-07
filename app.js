const $ = (id) => document.getElementById(id);
let currentUser = null, channels = [], activeCategory = "__all", hls = null, currentChannel = null;
let favorites = new Set(JSON.parse(localStorage.getItem("vexplay_favorites") || "[]"));

async function loadConfig() {
  const response = await fetch("./config.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Não foi possível carregar config.json");
  return response.json();
}
function showToast(message) {
  const toast = $("toast"); toast.textContent = message; toast.classList.add("show");
  clearTimeout(showToast.timer); showToast.timer = setTimeout(() => toast.classList.remove("show"), 2600);
}
$("togglePassword").addEventListener("click", () => {
  const input = $("password"); input.type = input.type === "password" ? "text" : "password";
});
$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault(); $("loginError").textContent = "";
  try {
    const config = await loadConfig();
    const username = $("username").value.trim();
    const password = $("password").value;
    const user = (config.users || []).find(u => u.username === username && u.password === password);
    if (!user) { $("loginError").textContent = "Usuário ou senha inválidos."; return; }
    if (!user.playlistUrl || user.playlistUrl.startsWith("COLE_AQUI")) {
      $("loginError").textContent = "A lista deste usuário ainda não foi configurada."; return;
    }
    currentUser = user;
    $("userDisplay").textContent = user.displayName || user.username;
    $("loginView").classList.add("hidden"); $("appView").classList.remove("hidden");
    await loadPlaylist(user.playlistUrl);
  } catch (error) { $("loginError").textContent = "Erro ao carregar configuração. Abra pelo servidor web."; }
});
$("logoutBtn").addEventListener("click", () => {
  stopPlayback(); currentUser = null; channels = [];
  $("appView").classList.add("hidden"); $("loginView").classList.remove("hidden");
  $("password").value = ""; $("username").value = "";
});
$("reloadBtn").addEventListener("click", () => currentUser && loadPlaylist(currentUser.playlistUrl));
$("searchInput").addEventListener("input", renderChannels);

async function loadPlaylist(url) {
  showToast("Carregando sua lista...");
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    const text = await response.text();
    channels = parseM3U(text);
    buildCategories(); renderChannels();
    showToast(channels.length ? `${channels.length} canais carregados` : "Nenhum canal encontrado na lista");
  } catch (error) {
    channels = []; buildCategories(); renderChannels();
    showToast("Não foi possível carregar a lista. Verifique o link e o CORS.");
  }
}
function parseM3U(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const result = []; let pending = null;
  for (const raw of lines) {
    const line = raw.trim(); if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const name = line.includes(",") ? line.substring(line.lastIndexOf(",") + 1).trim() : "Canal";
      const attr = (key) => {
        const match = line.match(new RegExp(key + '="([^"]*)"', "i"));
        return match ? match[1] : "";
      };
      pending = { name: name || "Canal", group: attr("group-title") || "Outros", logo: attr("tvg-logo"), tvgId: attr("tvg-id") };
    } else if (!line.startsWith("#") && pending) {
      result.push({ ...pending, url: line, id: `${result.length}-${line}` }); pending = null;
    }
  }
  return result;
}
function buildCategories() {
  const groups = [...new Set(channels.map(c => c.group || "Outros"))].sort((a,b) => a.localeCompare(b, "pt-BR"));
  const nav = $("categoryNav");
  nav.innerHTML = `<button class="nav-item ${activeCategory==="__all"?"active":""}" data-category="__all">▣ <span>Todos os canais</span></button>` +
    groups.map(g => `<button class="nav-item ${activeCategory===g?"active":""}" data-category="${escapeAttr(g)}">▤ <span>${escapeHtml(g)}</span></button>`).join("");
  nav.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    activeCategory = btn.dataset.category; buildCategories(); renderChannels();
  }));
  $("listTitle").textContent = activeCategory === "__all" ? "Todos os canais" : activeCategory;
}
function renderChannels() {
  const query = $("searchInput").value.trim().toLocaleLowerCase("pt-BR");
  const filtered = channels.filter(c => (activeCategory === "__all" || c.group === activeCategory) &&
    (c.name.toLocaleLowerCase("pt-BR").includes(query) || c.group.toLocaleLowerCase("pt-BR").includes(query)));
  $("channelCount").textContent = `${filtered.length} ${filtered.length === 1 ? "canal" : "canais"}`;
  $("channelGrid").innerHTML = filtered.map(c => {
    const logo = c.logo ? `<img src="${escapeAttr(c.logo)}" alt="" onerror="this.remove()">` : "▶";
    return `<button class="channel-card ${currentChannel?.id===c.id?"selected":""}" data-id="${escapeAttr(c.id)}">
      <span class="card-logo">${logo}</span><span class="card-text"><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.group)}</small></span>
    </button>`;
  }).join("");
  $("emptyState").classList.toggle("hidden", filtered.length !== 0);
  $("channelGrid").classList.toggle("hidden", filtered.length === 0);
  $("channelGrid").querySelectorAll(".channel-card").forEach(btn => btn.addEventListener("click", () => {
    const channel = channels.find(c => c.id === btn.dataset.id); if (channel) playChannel(channel);
  }));
}
function playChannel(channel) {
  currentChannel = channel;
  $("currentTitle").textContent = channel.name;
  $("currentLogo").innerHTML = channel.logo ? `<img src="${escapeAttr(channel.logo)}" alt="">` : "V";
  $("videoPlaceholder").classList.add("hidden");
  const video = $("video"); stopPlayback(false);
  if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = channel.url; video.play().catch(() => showToast("Toque em reproduzir para iniciar o canal."));
  } else if (window.Hls && Hls.isSupported()) {
    hls = new Hls({ enableWorker: true, lowLatencyMode: true });
    hls.loadSource(channel.url); hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => showToast("Toque em reproduzir para iniciar o canal.")));
    hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) showToast("Falha na transmissão deste canal."); });
  } else { showToast("Este navegador não oferece suporte a HLS."); }
  renderChannels();
}
function stopPlayback(clear = true) {
  if (hls) { hls.destroy(); hls = null; }
  const video = $("video"); video.pause(); video.removeAttribute("src"); video.load();
  if (clear) { currentChannel = null; $("videoPlaceholder").classList.remove("hidden"); }
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function escapeAttr(value) { return escapeHtml(value); }
