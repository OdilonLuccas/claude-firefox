const $ = (id) => document.getElementById(id);
const send = (m) => browser.runtime.sendMessage(m);

async function render() {
  const s = await send({ claude: "status" });
  const cur = await browser.windows.getCurrent();
  $("ver").textContent = s.version ? "v" + s.version : "";
  const dot = $("dot");
  dot.className = "dot" + (!s.connected ? "" : s.paused ? " paused" : " on");
  const has = s.window !== null;
  if (!s.connected) {
    $("state").textContent = "Desconectado";
    $("detail").textContent = "O Claude Code não está conectado a este Firefox.";
  } else if (!has) {
    $("state").textContent = "Pronto — nenhuma janela em uso";
    $("detail").textContent = "Quando o Claude precisar, ele abre uma janela própria (\"Claude ✱\").";
  } else {
    const here = cur.id === s.window;
    $("state").textContent = (s.paused ? "⏸ Pausado" : "✱ Controlando") + (here ? " ESTA janela" : " a janela \"Claude ✱\"");
    $("detail").textContent = (here ? "" : "Esta janela é sua — o Claude não mexe aqui. ") + (s.lastAction ? "Última ação: " + s.lastAction : "");
  }
  const ul = $("tabs");
  ul.textContent = "";
  for (const t of s.tabs) {
    const li = document.createElement("li");
    li.textContent = t.title || t.url;
    li.title = t.url;
    if (t.active) li.className = "active";
    ul.appendChild(li);
  }
  $("pause").textContent = s.paused ? "Continuar" : "Pausar";
  $("pause").disabled = !has;
  $("focus").disabled = !has || cur.id === s.window;
  $("end").disabled = !has;
  $("pause").onclick = async () => { await send({ claude: s.paused ? "resume" : "pause" }); render(); };
  $("focus").onclick = async () => { await send({ claude: "focus" }); window.close(); };
  $("end").onclick = async () => { await send({ claude: "end" }); render(); };
}
render();
setInterval(render, 1500);
