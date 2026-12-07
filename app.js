const API_BASE = "https://vexplay-api.vexplaysuporte.workers.dev";

const $ = (id) => document.getElementById(id);

let token = null;
let categories = [];
let channels = [];
let activeCategory = "__all__";
let hls = null;

function showToast(message) {
  const toast = $("toast");
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 3500);
}

async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || "POST",
    headers,
    body: options.body === undefined
      ? JSON.stringify({})
      : JSON.stringify(options.body)
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("O servidor retornou uma resposta inválida.");
  }

  if (!response.ok) {
    throw new Error(data.error || data.message || "Não foi possível conectar ao servidor.");
  }

  return data;
}

function normalizeList(data, key) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[key])) return data[key];
  return [];
}

function stopPlayback() {
  const video = $("video");

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}

function showLoginError(message) {
  const error = $("loginError");
  if (error) error.textContent = message;
}

function setLoggedIn(loggedIn) {
  $("loginView")?.classList.toggle("oculto", loggedIn);
  $("appView")?.classList.toggle("oculto", !loggedIn);
}

async function login(username, password) {
  const result = await apiRequest("/api/login", {
    body: { username, password }
  });

  if (!result.token) {
    throw new Error(result.error || "O servidor não forneceu uma sessão válida.");
  }

  token = result.token;

  const userDisplay = $("userDisplay");
  if (userDisplay) {
    userDisplay.textContent = username;
  }

  await loadLibrary();
  setLoggedIn(true);
}

async function loadLibrary() {
  showToast("Carregando canais...");

  const [categoryResult, streamResult] = await Promise.all([
    apiRequest("/api/categories"),
    apiRequest("/api/streams")
  ]);

  categories = normalizeList(categoryResult, "categories");
  const streamList = normalizeList(streamResult, "streams");

  const categoryNames = new Map(
    categories.map(category => [
      String(category.category_id),
      category.category_name || "Outros"
    ])
  );

  channels = streamList.map(stream => ({
    id: String(stream.stream_id ?? stream.id ?? ""),
    name: stream.name || "Canal sem nome",
    logo: stream.stream_icon || "",
    categoryId: String(stream.category_id ?? ""),
    category: categoryNames.get(String(stream.category_id ?? "")) || "Outros",
    url: stream.stream_url || ""
  })).filter(channel => channel.url);

  activeCategory = "__all__";
  renderCategories();
  renderChannels();

  showToast(`${channels.length} canais carregados.`);
}

function renderCategories() {
  const nav = $("categoryNav");
  if (!nav) return;

  nav.replaceChildren();

  const allButton = document.createElement("button");
  allButton.type = "button";
  allButton.textContent = "Todos os canais";
  allButton.className = activeCategory === "__all__" ? "active" : "";
  allButton.addEventListener("click", () => {
    activeCategory = "__all__";
    renderCategories();
    renderChannels();
  });
  nav.appendChild(allButton);

  categories.forEach(category => {
    const id = String(category.category_id);
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = category.category_name || "Outros";
    button.className = activeCategory === id ? "active" : "";

    button.addEventListener("click", () => {
      activeCategory = id;
      renderCategories();
      renderChannels();
    });

    nav.appendChild(button);
  });
}

function renderChannels() {
  const grid = $("channelGrid");
  const title = $("listTitle");
  const count = $("channelCount");
  const empty = $("emptyState");
  const search = ($("searchInput")?.value || "").trim().toLowerCase();

  if (!grid) return;

  grid.replaceChildren();

  const filtered = channels.filter(channel => {
    const categoryMatches =
      activeCategory === "__all__" ||
      channel.categoryId === activeCategory;

    const searchMatches =
      channel.name.toLowerCase().includes(search) ||
      channel.category.toLowerCase().includes(search);

    return categoryMatches && searchMatches;
  });

  const selectedCategory = categories.find(
    category => String(category.category_id) === activeCategory
  );

  if (title) {
    title.textContent = selectedCategory
      ? selectedCategory.category_name
      : "Todos os canais";
  }

  if (count) {
    count.textContent = `${filtered.length} canais`;
  }

  if (empty) {
    empty.classList.toggle("oculto", filtered.length > 0);
  }

  filtered.forEach(channel => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "channel-card";

    if (channel.logo) {
      const logo = document.createElement("img");
      logo.src = channel.logo;
      logo.alt = "";
      logo.loading = "lazy";
      logo.onerror = () => logo.remove();
      card.appendChild(logo);
    }

    const name = document.createElement("span");
    name.textContent = channel.name;
    card.appendChild(name);

    card.addEventListener("click", () => playChannel(channel));
    grid.appendChild(card);
  });
}

function playChannel(channel) {
  const video = $("video");
  if (!video) return;

  stopPlayback();

  if ($("currentTitle")) {
    $("currentTitle").textContent = channel.name;
  }

  const logo = $("currentLogo");
  if (logo) {
    logo.src = channel.logo || "";
    logo.classList.toggle("oculto", !channel.logo);
  }

  $("videoPlaceholder")?.classList.add("oculto");
  video.classList.remove("oculto");

  if (window.Hls && Hls.isSupported()) {
    hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true
    });

    hls.loadSource(channel.url);
    hls.attachMedia(video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => {
        showToast("Toque no vídeo para iniciar a reprodução.");
      });
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        showToast("Não foi possível reproduzir este canal.");
        stopPlayback();
      }
    });
  } else {
    video.src = channel.url;
    video.play().catch(() => {
      showToast("Toque no vídeo para iniciar a reprodução.");
    });
  }
}

function logout() {
  stopPlayback();

  token = null;
  channels = [];
  categories = [];
  activeCategory = "__all__";

  if ($("password")) $("password").value = "";
  if ($("username")) $("username").value = "";

  if ($("channelGrid")) $("channelGrid").replaceChildren();
  if ($("categoryNav")) $("categoryNav").replaceChildren();

  $("video")?.classList.add("oculto");
  $("videoPlaceholder")?.classList.remove("oculto");

  setLoggedIn(false);
  showLoginError("");
}

document.addEventListener("DOMContentLoaded", () => {
  const password = $("password");
  const togglePassword = $("togglePassword");

  togglePassword?.addEventListener("click", () => {
    if (!password) return;
    password.type = password.type === "password" ? "text" : "password";
  });

  $("loginForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    showLoginError("");

    const username = $("username")?.value.trim();
    const pass = password?.value;

    if (!username || !pass) {
      showLoginError("Informe seu usuário e sua senha.");
      return;
    }

    const submitButton = $("loginForm").querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;

    try {
      await login(username, pass);
    } catch (error) {
      token = null;
      showLoginError(error.message || "Não foi possível entrar.");
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  $("logoutBtn")?.addEventListener("click", logout);

  $("reloadBtn")?.addEventListener("click", async () => {
    if (!token) return;

    try {
      await loadLibrary();
    } catch (error) {
      showToast(error.message);
    }
  });

  $("searchInput")?.addEventListener("input", renderChannels);
});
    
