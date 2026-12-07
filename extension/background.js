// Claude no Firefox — background.
// Fala com o host nativo "claude_firefox" (host.py), que repassa comandos do Claude Code.
// O Claude trabalha numa janela própria ("Claude ✱"), com as abas num grupo laranja
// "✱ Claude", sem roubar o foco do usuário nem mexer nas janelas dele.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TITLE = "Claude ✱ ";
const GROUP_TITLE = "✱ Claude";
const ORANGE = "#D97757";
const VERSION = browser.runtime.getManifest().version;

let port = null;
let claudeWin = null; // id da janela do Claude
let claudeGroup = null; // id do grupo de abas
let paused = false;
let userClosed = false; // o usuário fechou a janela do Claude
let closingByClaude = false;
let lastAction = "";
const cursorPos = {}; // tabId -> {x, y}: o cursor continua no lugar ao trocar de página

// ---------------------------------------------------------------- conexão
function connect() {
  try {
    port = browser.runtime.connectNative("claude_firefox");
  } catch (e) {
    port = null;
    refreshBadges();
    setTimeout(connect, 5000);
    return;
  }
  refreshBadges();
  port.onMessage.addListener(async (msg) => {
    let reply;
    try {
      reply = { id: msg.id, result: await run(msg.cmd, msg.args || {}) };
    } catch (e) {
      reply = { id: msg.id, error: String((e && e.message) || e) };
    }
    try {
      port.postMessage(reply);
    } catch (e) {}
  });
  port.onDisconnect.addListener(() => {
    port = null;
    refreshBadges();
    setTimeout(connect, 5000);
  });
}

// ---------------------------------------------------------------- início
// Reencontra a janela do Claude depois de reiniciar o Firefox ou recarregar a extensão
// (pelo grupo de abas "✱ Claude", que o Firefox restaura).
async function adoptExisting() {
  if (!browser.tabGroups) return;
  try {
    const groups = await browser.tabGroups.query({ title: GROUP_TITLE });
    if (groups.length) {
      claudeGroup = groups[0].id;
      claudeWin = groups[0].windowId;
      await browser.windows.update(claudeWin, { titlePreface: TITLE });
      const tabs = await browser.tabs.query({ windowId: claudeWin });
      for (const t of tabs) indicator(t.id);
    }
  } catch (e) {}
}

// Conecta primeiro (nunca depende da busca da janela antiga), depois tenta re-adotar.
connect();
refreshBadges();
Promise.race([adoptExisting(), sleep(3000)]).finally(refreshBadges);

// ---------------------------------------------------------------- barra do navegador
// O ícone mostra, em cada janela, se é a janela que o Claude controla.
async function refreshBadges() {
  const wins = await browser.windows.getAll().catch(() => []);
  browser.browserAction.setBadgeText({ text: "" });
  browser.browserAction.setTitle({ title: port ? "Claude no Firefox — pronto" : "Claude no Firefox — desconectado" });
  for (const w of wins) {
    let text = "",
      color = ORANGE,
      title;
    if (!port) {
      title = "Claude no Firefox — desconectado do Claude Code";
    } else if (w.id === claudeWin) {
      text = paused ? "II" : "✱";
      color = paused ? "#888888" : ORANGE;
      title = paused ? "Claude PAUSADO nesta janela — clique para ver" : "Claude está controlando ESTA janela — clique para ver";
    } else if (claudeWin !== null) {
      text = "↗";
      color = "#5f5e5a";
      title = 'Claude está controlando OUTRA janela ("Claude ✱") — esta é sua, ele não mexe aqui';
    } else {
      title = "Claude no Firefox — pronto (nenhuma janela em uso)";
    }
    browser.browserAction.setBadgeText({ text, windowId: w.id }).catch(() => {});
    browser.browserAction.setBadgeBackgroundColor({ color, windowId: w.id }).catch(() => {});
    browser.browserAction.setTitle({ title, windowId: w.id }).catch(() => {});
  }
}
browser.windows.onCreated.addListener(refreshBadges);

async function groupTabs(tabIds) {
  if (!browser.tabs.group || claudeWin === null) return;
  try {
    if (claudeGroup !== null) {
      try {
        const g = await browser.tabGroups.get(claudeGroup);
        if (g.windowId !== claudeWin) claudeGroup = null;
      } catch (e) {
        claudeGroup = null;
      }
    }
    const opts = { tabIds };
    if (claudeGroup !== null) opts.groupId = claudeGroup;
    else opts.createProperties = { windowId: claudeWin };
    claudeGroup = await browser.tabs.group(opts);
    if (browser.tabGroups) await browser.tabGroups.update(claudeGroup, { title: GROUP_TITLE, color: "orange" });
  } catch (e) {
    console.warn("Claude no Firefox: grupo de abas indisponível", e);
  }
}

// ---------------------------------------------------------------- pausa / painel
async function setPaused(v) {
  paused = v;
  refreshBadges();
  if (claudeWin === null) return;
  const tabs = await browser.tabs.query({ windowId: claudeWin }).catch(() => []);
  for (const t of tabs) indicator(t.id);
}

async function status() {
  const tabs = claudeWin === null ? [] : await browser.tabs.query({ windowId: claudeWin }).catch(() => []);
  return { connected: !!port, paused, window: claudeWin, version: VERSION, tabs: tabs.map((t) => ({ title: t.title, url: t.url, active: t.active })), lastAction };
}

async function closeClaudeWindow() {
  if (claudeWin === null) return false;
  closingByClaude = true; // fechado pelo painel: não conta como "usuário fechou no meio"
  await browser.windows.remove(claudeWin).catch(() => {});
  return true;
}

browser.runtime.onMessage.addListener((m, sender) => {
  if (!m || !m.claude) return;
  switch (m.claude) {
    case "pause":
      return setPaused(true);
    case "resume":
      return setPaused(false);
    case "status":
      return status();
    case "focus":
      if (claudeWin !== null) return browser.windows.update(claudeWin, { focused: true }).then(() => true);
      return Promise.resolve(false);
    case "end":
      userClosed = true;
      return closeClaudeWindow();
    case "cursor":
      if (sender.tab) cursorPos[sender.tab.id] = { x: m.x, y: m.y };
      return;
  }
});

// ---------------------------------------------------------------- janela do Claude
browser.windows.onRemoved.addListener((id) => {
  if (id === claudeWin) {
    claudeWin = null;
    claudeGroup = null;
    paused = false;
    if (!closingByClaude) userClosed = true;
    closingByClaude = false;
  }
  refreshBadges();
});

async function ensureWindow(url) {
  if (claudeWin !== null) {
    try {
      await browser.windows.get(claudeWin);
      return { created: false };
    } catch (e) {
      claudeWin = null;
    }
  }
  // Sem tamanho fixo: o Firefox abre a janela do jeito normal dele.
  const w = await browser.windows.create({ url: url ? fixUrl(url) : "about:blank" });
  claudeWin = w.id;
  claudeGroup = null;
  userClosed = false;
  await browser.windows.update(w.id, { titlePreface: TITLE });
  await groupTabs([w.tabs[0].id]);
  refreshBadges();
  return { created: true, tabId: w.tabs[0].id };
}

function isMine(t) {
  return claudeWin !== null && t.windowId === claudeWin;
}

// Abas novas na janela do Claude (ex.: link que abre outra aba) entram no grupo.
browser.tabs.onCreated.addListener((t) => {
  if (isMine(t)) groupTabs([t.id]);
});
browser.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "complete" && isMine(tab)) indicator(tabId);
});
browser.tabs.onAttached.addListener((tabId, info) => {
  if (info.newWindowId === claudeWin) {
    indicator(tabId);
    groupTabs([tabId]);
  }
});
browser.tabs.onDetached.addListener((tabId) => {
  exec(tabId, "window.__claudeFx && window.__claudeFx('overlay_remove', {})").catch(() => {});
});
browser.tabs.onRemoved.addListener((tabId) => delete cursorPos[tabId]);

function overlayArgs(tabId) {
  return { paused, cursor: cursorPos[tabId] || null };
}

function indicator(tabId) {
  content(tabId, "overlay", overlayArgs(tabId)).catch(() => {});
}

// ---------------------------------------------------------------- utilidades
const READ_ONLY = new Set(["read_page", "find", "screenshot", "wait"]);

async function getTab(tabId, cmd) {
  if (tabId !== undefined && tabId !== null) {
    const t = await browser.tabs.get(tabId);
    if (!isMine(t) && !READ_ONLY.has(cmd))
      throw new Error(
        `A aba ${tabId} é do usuário (fora da janela do Claude). Só é permitido ler. Para agir nela, peça permissão ao usuário e use tab_claim para trazê-la para a janela do Claude.`
      );
    return t;
  }
  await ensureWindow();
  const [t] = await browser.tabs.query({ windowId: claudeWin, active: true });
  return t;
}

async function waitLoad(tabId, timeout = 25000) {
  const end = Date.now() + timeout;
  await sleep(80);
  while (Date.now() < end) {
    const t = await browser.tabs.get(tabId);
    if (t.status === "complete") return t;
    await sleep(100);
  }
  return browser.tabs.get(tabId);
}

function tabInfo(t) {
  return { tabId: t.id, title: t.title, url: t.url, active: t.active, status: t.status, janela: isMine(t) ? "claude" : "usuário" };
}

function fixUrl(u) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
  if (!/\.|^localhost/.test(u)) return "https://duckduckgo.com/?q=" + encodeURIComponent(u); // texto solto vira busca
  return "https://" + u;
}

async function exec(tabId, code) {
  const r = await browser.tabs.executeScript(tabId, { code, runAt: "document_idle" });
  return r && r[0];
}

const NEED = "__claude_need_inject__";
function blocked(e) {
  // só traduz erros de permissão; erros da própria ação passam como estão
  if (/host permission|Missing host|cannot access|Cannot access|about:|moz-extension|unexpected error/i.test(e.message))
    throw new Error("Não consigo acessar esta página (páginas internas do Firefox, como about: e a loja de extensões, são bloqueadas). Navegue para um site normal.");
  throw e;
}

const PAGE_OK = /^(https?|file|data):/i;

async function content(tabId, cmd, args) {
  const tab = await browser.tabs.get(tabId);
  if (!PAGE_OK.test(tab.url || ""))
    throw new Error(`Não consigo acessar esta página (${(tab.url || "").split("?")[0]}): páginas internas do Firefox, como about: e a loja de extensões, são bloqueadas. Navegue para um site normal.`);
  const call = `typeof window.__claudeFx === "function" ? window.__claudeFx(${JSON.stringify(cmd)}, ${JSON.stringify(args)}) : ${JSON.stringify(NEED)}`;
  const r = await exec(tabId, call).catch(blocked);
  if (r !== NEED) return r;
  await browser.tabs.executeScript(tabId, { file: "content.js" }).catch(blocked);
  const t = await browser.tabs.get(tabId);
  if (isMine(t) && cmd !== "overlay") await exec(tabId, `window.__claudeFx("overlay", ${JSON.stringify(overlayArgs(tabId))})`).catch(() => {});
  return exec(tabId, call);
}

// Mostra na barrinha o que o Claude está fazendo (sem esperar).
function activity(tab, label) {
  if (tab && isMine(tab) && label) exec(tab.id, `window.__claudeFx && window.__claudeFx("overlay_status", ${JSON.stringify({ label })})`).catch(() => {});
}

// ---------------------------------------------------------------- comandos
const LABELS = {
  tab_create: "abrindo aba",
  navigate: "abrindo página",
  read_page: "lendo a página",
  find: "procurando",
  click: "clicando",
  hover: "movendo o mouse",
  type: "digitando",
  select_option: "escolhendo opção",
  press_key: "apertando tecla",
  scroll: "rolando",
  wait: "esperando",
  screenshot: "olhando a tela",
  javascript: "executando script",
  tab_claim: "pegando aba do usuário",
};

async function run(cmd, a) {
  if (cmd === "ping") return { ok: true, version: VERSION };
  if (cmd === "extension_reload") {
    // manutenção: recarrega a extensão a partir dos arquivos da pasta
    setTimeout(() => browser.runtime.reload(), 150);
    return `Recarregando a extensão (versão atual ${VERSION}).`;
  }
  if (paused && cmd !== "tabs_list")
    throw new Error("O usuário PAUSOU o Claude (botão Pausar na janela do Claude). Não continue: pergunte ao usuário o que fazer. Ele pode retomar clicando em Continuar.");
  if (userClosed && cmd !== "tabs_list" && a.tabId === undefined && claudeWin === null) {
    userClosed = false; // avisa uma vez; se o Claude chamar de novo (com permissão), reabre
    throw new Error("O usuário FECHOU a janela do Claude. Isso normalmente significa \"pare\". Pergunte ao usuário antes de abrir de novo (se ele concordar, repita o comando).");
  }
  if (LABELS[cmd]) lastAction = LABELS[cmd] + " — " + new Date().toLocaleTimeString("pt-BR");

  switch (cmd) {
    case "tabs_list": {
      const mine = claudeWin === null ? [] : await browser.tabs.query({ windowId: claudeWin });
      const others = await browser.tabs.query({});
      return {
        versao: VERSION,
        pausado: paused,
        janela_do_claude: claudeWin === null ? "(ainda não aberta — será criada no primeiro tab_create/navigate)" : mine.map(tabInfo),
        abas_do_usuario: others.filter((t) => !isMine(t)).map((t) => ({ tabId: t.id, title: t.title, url: t.url })),
      };
    }
    case "tab_create": {
      const w = await ensureWindow(a.url);
      let id = w.tabId;
      if (!w.created) id = (await browser.tabs.create({ windowId: claudeWin, url: a.url ? fixUrl(a.url) : undefined, active: true })).id;
      return tabInfo(a.url ? await waitLoad(id) : await browser.tabs.get(id));
    }
    case "tab_close": {
      const t = await getTab(a.tabId, cmd);
      const count = (await browser.tabs.query({ windowId: claudeWin })).length;
      if (count === 1) closingByClaude = true; // fechar a última aba fecha a janela
      await browser.tabs.remove(t.id);
      return "Aba fechada.";
    }
    case "tab_activate": {
      const t = await getTab(a.tabId, cmd);
      await browser.tabs.update(t.id, { active: true });
      return tabInfo(t);
    }
    case "tab_claim": {
      const t = await browser.tabs.get(a.tabId);
      if (isMine(t)) return "Essa aba já está na janela do Claude.";
      const w = await ensureWindow();
      await browser.tabs.move(t.id, { windowId: claudeWin, index: -1 });
      await browser.tabs.update(t.id, { active: true });
      if (w.created && w.tabId) {
        const blank = await browser.tabs.get(w.tabId).catch(() => null);
        if (blank && blank.url === "about:blank") await browser.tabs.remove(blank.id);
      }
      await groupTabs([t.id]);
      indicator(t.id);
      return tabInfo(await browser.tabs.get(t.id));
    }
    case "navigate": {
      const u = (a.url || "").trim();
      if (a.tabId === undefined && claudeWin === null && !["back", "forward", "reload"].includes(u)) {
        const w = await ensureWindow(u);
        return tabInfo(await waitLoad(w.tabId));
      }
      const t = await getTab(a.tabId, cmd);
      activity(t, LABELS.navigate);
      if (u === "back") await browser.tabs.goBack(t.id);
      else if (u === "forward") await browser.tabs.goForward(t.id);
      else if (u === "reload") await browser.tabs.reload(t.id);
      else await browser.tabs.update(t.id, { url: fixUrl(u) });
      return tabInfo(await waitLoad(t.id));
    }
    case "screenshot": {
      const t = await getTab(a.tabId, cmd);
      if (!t.active) {
        if (!isMine(t)) throw new Error("Só dá para tirar print da aba visível. Essa aba do usuário está em segundo plano.");
        await browser.tabs.update(t.id, { active: true });
        await sleep(200);
      }
      await exec(t.id, "window.__claudeFx && window.__claudeFx('overlay_hide', {})").catch(() => {});
      await sleep(40);
      let dataUrl;
      try {
        dataUrl = await browser.tabs.captureVisibleTab(t.windowId, { format: "jpeg", quality: 70 });
      } finally {
        await exec(t.id, "window.__claudeFx && window.__claudeFx('overlay_show', {})").catch(() => {});
      }
      const dims = await exec(t.id, "[Math.round(innerWidth*devicePixelRatio), Math.round(innerHeight*devicePixelRatio)]").catch(() => [null, null]);
      return { tabId: t.id, mimeType: "image/jpeg", data: dataUrl.split(",")[1], width: dims[0], height: dims[1] };
    }
    case "javascript": {
      const t = await getTab(a.tabId, cmd);
      activity(t, LABELS.javascript);
      try {
        const r = await exec(t.id, a.code);
        return r === undefined ? "(sem retorno)" : r;
      } catch (e) {
        throw new Error("Erro no JavaScript: " + e.message + " (dica: retorne valores simples ou JSON.stringify(...); variáveis da página ficam em window.wrappedJSObject)");
      }
    }
    case "wait": {
      const t = await getTab(a.tabId, cmd);
      if (!a.text) {
        const s = Math.min(15, Math.max(0.2, a.seconds || 1));
        activity(t, `esperando ${s}s`);
        await sleep(s * 1000);
        return `Esperei ${s} s.`;
      }
      activity(t, LABELS.wait);
      return content(t.id, "wait_for", { text: a.text, gone: a.gone, timeout: a.timeout });
    }
    case "read_page":
    case "find":
    case "type":
    case "select_option":
    case "press_key":
    case "hover":
    case "scroll": {
      const t = await getTab(a.tabId, cmd);
      activity(t, LABELS[cmd]);
      const before = await countTabs();
      const r = await content(t.id, cmd, a);
      if (cmd === "press_key" || (cmd === "type" && a.submit)) return afterAction(t.id, r, before);
      return r;
    }
    case "click": {
      const t = await getTab(a.tabId, cmd);
      activity(t, LABELS.click);
      const before = await countTabs();
      let r;
      try {
        r = await content(t.id, cmd, a);
      } catch (e) {
        if (/ref|elemento|Elemento|coordenada|Informe|acessar/i.test(e.message)) throw e;
        r = "Clique feito (a página mudou durante o clique).";
      }
      return afterAction(t.id, r, before);
    }
    default:
      throw new Error("Comando desconhecido: " + cmd);
  }
}

// Depois de clicar/teclar: se a página começou a carregar, espera terminar.
// Também avisa se o clique abriu uma aba nova.
async function countTabs() {
  return claudeWin === null ? 0 : (await browser.tabs.query({ windowId: claudeWin })).length;
}

async function afterAction(tabId, r, before) {
  for (let i = 0; i < 4; i++) {
    await sleep(80);
    const t = await browser.tabs.get(tabId).catch(() => null);
    if (!t) return r;
    if (t.status === "loading") {
      const t2 = await waitLoad(tabId);
      r = `${r}\nA página carregou: ${t2.title} — ${t2.url}`;
      break;
    }
  }
  if (claudeWin !== null) {
    const tabs = await browser.tabs.query({ windowId: claudeWin });
    if (tabs.length > before) {
      const active = tabs.find((t) => t.active);
      r += `\nO clique abriu uma aba nova (aba ativa agora: ${active ? active.id + " — " + (active.title || active.url) : "?"}).`;
    }
  }
  return r;
}
