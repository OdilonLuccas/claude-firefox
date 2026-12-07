// Claude no Firefox — script injetado nas páginas sob demanda.
// Lê a página, age nela (clicar, digitar...) e desenha o indicador visual
// (borda, barrinha com Pausar e cursor laranja) nas abas da janela do Claude.
(() => {
  if (typeof window.__claudeFx === "function") return;

  const OVERLAY_TAG = "claude-firefox-overlay";
  const INTERACTIVE = [
    "a[href]", "button", 'input:not([type="hidden"])', "select", "textarea", "summary", "label[for]",
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="tab"]', '[role="menuitem"]',
    '[role="menuitemcheckbox"]', '[role="menuitemradio"]', '[role="option"]', '[role="switch"]', '[role="combobox"]',
    '[role="textbox"]', '[role="searchbox"]', '[role="slider"]', '[role="spinbutton"]', '[role="treeitem"]',
    '[contenteditable=""]', '[contenteditable="true"]', "[onclick]", '[tabindex]:not([tabindex="-1"])',
  ].join(",");

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s, n = 80) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);

  // ------------------------------------------------------------ referências (e1, e2...)
  // Guardadas em memória (não mexemos no HTML da página); funcionam dentro de shadow DOM.
  const refToEl = new Map();
  const elToRef = new WeakMap();
  let counter = 0;

  function refOf(el) {
    let r = elToRef.get(el);
    if (!r) {
      r = "e" + ++counter;
      elToRef.set(el, r);
      refToEl.set(r, el);
    }
    return r;
  }

  function getEl(ref) {
    const el = refToEl.get(String(ref).replace(/^\[|\]$/g, ""));
    if (!el || !el.isConnected)
      throw new Error(`Elemento ${ref} não encontrado (a página mudou — rode read_page ou find de novo).`);
    return el;
  }

  // ------------------------------------------------------------ varredura da página
  // Todos os elementos, inclusive dentro de shadow DOM (abertos e fechados), exceto o nosso overlay.
  function allElements(root = document, out = []) {
    for (const el of root.querySelectorAll("*")) {
      if (el.localName === OVERLAY_TAG) continue;
      out.push(el);
      const sr = el.openOrClosedShadowRoot || el.shadowRoot;
      if (sr) allElements(sr, out);
    }
    return out;
  }

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity) > 0.05;
  }

  function inView(el) {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }

  // Interativos "oficiais" + elementos com cursor de mãozinha (divs clicáveis de sites modernos).
  function interactive() {
    const els = allElements();
    const out = [];
    const seen = new Set();
    for (const el of els) {
      let ok = el.matches(INTERACTIVE);
      if (!ok && el.children.length < 8) {
        const s = getComputedStyle(el);
        if (s.cursor === "pointer") {
          const p = el.parentElement;
          ok = !(p && getComputedStyle(p).cursor === "pointer") && !el.closest(INTERACTIVE);
        }
      }
      if (ok && !seen.has(el) && visible(el)) {
        seen.add(el);
        out.push(el);
      }
    }
    // o que está na tela primeiro
    return out.filter(inView).concat(out.filter((e) => !inView(e)));
  }

  function labelOf(el) {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map((e) => e.innerText).join(" ");
      if (clean(t)) return clean(t);
    }
    if (el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) return clean(l.innerText);
      } catch (e) {}
    }
    const l = el.closest("label");
    return l && l !== el ? clean(l.innerText) : "";
  }

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role");
    const type = el.getAttribute("type");
    let kind = role || tag;
    if (tag === "input") kind = "input:" + (type || "text");
    if (tag === "a" && !role) kind = "link";
    if (!el.matches(INTERACTIVE)) kind = "clicável:" + tag;
    const name =
      clean(el.getAttribute("aria-label")) ||
      labelOf(el) ||
      clean(el.innerText) ||
      clean(el.getAttribute("placeholder")) ||
      clean(el.getAttribute("title")) ||
      clean(el.getAttribute("alt")) ||
      clean(el.getAttribute("name")) ||
      (el.querySelector && el.querySelector("img[alt]") ? clean(el.querySelector("img[alt]").alt) : "") ||
      (el.querySelector && el.querySelector("svg title") ? clean(el.querySelector("svg title").textContent) : "");
    const extra = [];
    if (["input", "textarea"].includes(tag) && type !== "password" && el.value) extra.push(`valor="${clean(el.value, 60)}"`);
    if (type === "password" && el.value) extra.push("valor=(preenchido)");
    const ph = el.getAttribute("placeholder");
    if (ph && name !== clean(ph)) extra.push(`placeholder="${clean(ph, 40)}"`);
    if (tag === "select") extra.push(`selecionado="${clean(el.selectedOptions[0] && el.selectedOptions[0].text, 40)}"`);
    if (el.checked || el.getAttribute("aria-checked") === "true") extra.push("marcado");
    if (el.getAttribute("aria-expanded")) extra.push(el.getAttribute("aria-expanded") === "true" ? "aberto" : "fechado");
    if (el.disabled || el.getAttribute("aria-disabled") === "true") extra.push("desativado");
    if (tag === "a") {
      const h = el.getAttribute("href") || "";
      if (h && !h.startsWith("javascript:")) extra.push("href=" + clean(h, 70));
    }
    if (!inView(el)) extra.push("(fora da tela)");
    return `[${refOf(el)}] ${kind} "${name}"${extra.length ? " " + extra.join(" ") : ""}`;
  }

  // ------------------------------------------------------------ caixas de diálogo
  // Nas abas do Claude, alert/confirm/prompt não travam o navegador: são registrados
  // e respondidos automaticamente (confirm = NÃO, a menos que acceptDialogs=true).
  const dialogs = [];
  let acceptDialogs = false;
  let guarded = false;

  function guardDialogs() {
    if (guarded || typeof exportFunction !== "function") return;
    guarded = true;
    try {
      const w = window.wrappedJSObject;
      exportFunction((m) => void dialogs.push(`alert: "${clean(String(m), 200)}"`), w, { defineAs: "alert" });
      exportFunction(
        (m) => {
          dialogs.push(`confirm: "${clean(String(m), 200)}" → respondido ${acceptDialogs ? "SIM" : "NÃO"} automaticamente`);
          return acceptDialogs;
        },
        w,
        { defineAs: "confirm" }
      );
      exportFunction(
        (m) => {
          dialogs.push(`prompt: "${clean(String(m), 200)}" → cancelado automaticamente`);
          return null;
        },
        w,
        { defineAs: "prompt" }
      );
    } catch (e) {}
  }

  function drainDialogs() {
    if (!dialogs.length) return "";
    const s = "\n⚠ A página abriu caixas de diálogo:\n- " + dialogs.join("\n- ") +
      (dialogs.some((d) => d.includes("NÃO")) ? "\n(Para responder SIM, pergunte ao usuário e repita a ação com acceptDialogs=true.)" : "");
    dialogs.length = 0;
    return s;
  }

  // ------------------------------------------------------------ indicador visual
  // Tudo dentro de um shadow DOM fechado: o CSS da página não interfere e os
  // elementos não aparecem em read_page/find.
  let host = null,
    ui = null,
    curX = null,
    curY = null;

  function buildOverlay() {
    if (host && host.isConnected) return;
    // restos de uma versão anterior da extensão (ex.: depois de recarregar)
    document.querySelectorAll(OVERLAY_TAG).forEach((e) => e.remove());
    host = document.createElement(OVERLAY_TAG);
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .frame{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 3px #D97757, inset 0 0 18px 2px rgba(217,119,87,.45);transition:box-shadow .3s}
        .frame.paused{box-shadow:inset 0 0 0 3px #8a8a8a}
        .pill{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:10px;
          background:#1f1e1d;color:#f5f4ef;font:500 13px/1.2 system-ui,sans-serif;padding:7px 8px 7px 14px;border-radius:999px;
          box-shadow:0 4px 18px rgba(0,0,0,.35);border:1px solid #D97757;user-select:none;white-space:nowrap;transition:opacity .2s}
        .pill:hover{opacity:.25}.pill:hover:has(button:hover){opacity:1}
        .pill.paused{border-color:#8a8a8a}
        .star{color:#D97757;font-size:16px;display:inline-block;animation:spin 3s linear infinite}
        .paused .star{animation:none;color:#8a8a8a}
        .act{color:#a8a69f;font-size:12px}
        @keyframes spin{to{transform:rotate(360deg)}}
        button{all:unset;cursor:pointer;background:#D97757;color:#fff;font:600 12px system-ui,sans-serif;padding:5px 12px;border-radius:999px}
        button:hover{filter:brightness(1.1)}
        .paused button{background:#4a8f5c}
        .cursor{position:fixed;left:0;top:0;width:22px;height:22px;pointer-events:none;opacity:0;
          transition:transform .3s cubic-bezier(.25,.8,.25,1),opacity .2s;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5));will-change:transform}
        .hl{position:fixed;pointer-events:none;border:2px solid #D97757;border-radius:6px;background:rgba(217,119,87,.12);
          box-shadow:0 0 0 4px rgba(217,119,87,.18);transition:opacity .35s;opacity:1}
        .ripple{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #D97757;pointer-events:none;
          animation:rip .55s ease-out forwards}
        @keyframes rip{from{transform:scale(.2);opacity:1}to{transform:scale(1.4);opacity:0}}
      </style>
      <div class="frame"></div>
      <div class="pill"><span class="star">✱</span><span class="txt"></span><span class="act"></span><button></button></div>
      <svg class="cursor" viewBox="0 0 24 24"><path d="M3 2 L3 19 L8 14.5 L11.5 22 L14.5 20.6 L11 13.3 L17.5 13.3 Z" fill="#D97757" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
    ui = {
      root,
      frame: root.querySelector(".frame"),
      pill: root.querySelector(".pill"),
      txt: root.querySelector(".txt"),
      act: root.querySelector(".act"),
      btn: root.querySelector("button"),
      cursor: root.querySelector(".cursor"),
    };
    ui.btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const resume = ui.pill.classList.contains("paused");
      browser.runtime.sendMessage({ claude: resume ? "resume" : "pause" });
      setPausedUI(!resume);
    });
    document.documentElement.appendChild(host);
  }

  function setPausedUI(p) {
    if (!ui) return;
    ui.frame.classList.toggle("paused", p);
    ui.pill.classList.toggle("paused", p);
    ui.txt.textContent = p ? "Claude pausado" : "Claude está controlando esta janela";
    ui.btn.textContent = p ? "Continuar" : "Pausar";
    if (p) ui.act.textContent = "";
  }

  let actTimer = null;
  function setActivity(label) {
    if (!ui) return;
    ui.act.textContent = label ? "· " + label + "…" : "";
    clearTimeout(actTimer);
    if (label) actTimer = setTimeout(() => (ui.act.textContent = ""), 2500);
  }

  function placeCursor(x, y) {
    const c = ui.cursor;
    c.style.transition = "none";
    c.style.transform = `translate(${x - 3}px, ${y - 2}px)`;
    c.getBoundingClientRect();
    c.style.transition = "";
    c.style.opacity = "1";
    curX = x;
    curY = y;
  }

  // Desliza o cursor até (x, y); a duração acompanha a distância (rápido e suave).
  async function moveCursor(x, y) {
    if (!ui || !host.isConnected) return;
    if (curX === null) placeCursor(innerWidth / 2, innerHeight / 2);
    const dist = Math.hypot(x - curX, y - curY);
    const ms = Math.round(Math.min(380, Math.max(140, 120 + dist * 0.35)));
    const c = ui.cursor;
    c.style.transition = `transform ${ms}ms cubic-bezier(.25,.8,.25,1), opacity .2s`;
    c.style.opacity = "1";
    c.style.transform = `translate(${x - 3}px, ${y - 2}px)`;
    curX = x;
    curY = y;
    try {
      browser.runtime.sendMessage({ claude: "cursor", x, y });
    } catch (e) {}
    await wait(ms + 20);
  }

  // Contorno laranja rápido no elemento que vai receber a ação.
  function highlight(el) {
    if (!ui || !el || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    const b = document.createElement("div");
    b.className = "hl";
    b.style.left = r.left - 3 + "px";
    b.style.top = r.top - 3 + "px";
    b.style.width = r.width + 6 + "px";
    b.style.height = r.height + 6 + "px";
    ui.root.appendChild(b);
    setTimeout(() => (b.style.opacity = "0"), 450);
    setTimeout(() => b.remove(), 850);
  }

  function ripple(x, y) {
    if (!ui) return;
    const r = document.createElement("div");
    r.className = "ripple";
    r.style.left = x + "px";
    r.style.top = y + "px";
    ui.root.appendChild(r);
    setTimeout(() => r.remove(), 600);
  }

  // ------------------------------------------------------------ ações
  // Rolagem suave: anima e espera terminar.
  async function smoothScroll(top) {
    const target = Math.max(0, Math.min(top, document.documentElement.scrollHeight - innerHeight));
    if (Math.abs(target - scrollY) < 2) return;
    scrollTo({ top: target, behavior: "smooth" });
    const end = Date.now() + 700;
    let last = -1;
    while (Date.now() < end) {
      await wait(50);
      if (Math.abs(scrollY - target) < 2 || scrollY === last) break;
      last = scrollY;
    }
  }

  // Leva o elemento para a tela (rolagem suave se estiver longe) e devolve o centro dele.
  async function center(el) {
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) {
      await smoothScroll(scrollY + r.top - innerHeight / 2 + r.height / 2);
      r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) {
        el.scrollIntoView({ block: "center" }); // elemento dentro de área com rolagem própria
        r = el.getBoundingClientRect();
      }
    }
    if (r.left < 0 || r.right > innerWidth) {
      el.scrollIntoView({ block: "nearest", inline: "center" });
      r = el.getBoundingClientRect();
    }
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  function elementAt(x, y) {
    if (host) host.style.display = "none";
    let el = document.elementFromPoint(x, y);
    // desce em shadow DOM
    while (el) {
      const sr = el.openOrClosedShadowRoot || el.shadowRoot;
      const inner = sr && sr.elementFromPoint ? sr.elementFromPoint(x, y) : null;
      if (!inner || inner === el) break;
      el = inner;
    }
    if (host) host.style.display = "";
    return el;
  }

  function mouse(el, x, y, opts = {}) {
    const button = opts.button === "right" ? 2 : opts.button === "middle" ? 1 : 0;
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button, buttons: 1 << button };
    el.dispatchEvent(new PointerEvent("pointerover", o));
    el.dispatchEvent(new MouseEvent("mouseover", o));
    el.dispatchEvent(new PointerEvent("pointerdown", o));
    el.dispatchEvent(new MouseEvent("mousedown", o));
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    el.dispatchEvent(new PointerEvent("pointerup", o));
    el.dispatchEvent(new MouseEvent("mouseup", o));
    if (button === 2) {
      el.dispatchEvent(new MouseEvent("contextmenu", o));
      return;
    }
    if (button === 1) {
      el.dispatchEvent(new MouseEvent("auxclick", o));
      return;
    }
    el.click();
    if (opts.double) {
      el.click();
      el.dispatchEvent(new MouseEvent("dblclick", { ...o, detail: 2 }));
    }
  }

  function hoverEvents(el, x, y) {
    const o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y };
    for (const t of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) {
      const E = t.startsWith("pointer") ? PointerEvent : MouseEvent;
      el.dispatchEvent(new E(t, { ...o, bubbles: !t.endsWith("enter") }));
    }
  }

  function setValue(el, v, change = true) {
    const proto =
      el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    if (change) el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Divide o texto em pedaços para a digitação durar no máximo ~1 s.
  function chunks(text) {
    const n = Math.max(1, Math.ceil(text.length / 60));
    const out = [];
    for (let i = 0; i < text.length; i += n) out.push(text.slice(i, i + n));
    return out;
  }

  function parseKey(spec) {
    const parts = spec.split("+").map((s) => s.trim());
    let key = parts.pop() || spec;
    const mods = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
    for (const m of parts.map((p) => p.toLowerCase())) {
      if (m === "ctrl" || m === "control") mods.ctrlKey = true;
      else if (m === "shift") mods.shiftKey = true;
      else if (m === "alt") mods.altKey = true;
      else if (m === "meta" || m === "cmd" || m === "super") mods.metaKey = true;
    }
    const alias = { esc: "Escape", return: "Enter", space: " ", del: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
    key = alias[key.toLowerCase()] || key;
    return { key, mods };
  }

  function keyEvents(el, key, mods) {
    const code = key.length === 1 ? (/[a-z]/i.test(key) ? "Key" + key.toUpperCase() : /\d/.test(key) ? "Digit" + key : "") : key;
    const o = { key, code, bubbles: true, cancelable: true, composed: true, ...mods };
    const notCancelled = el.dispatchEvent(new KeyboardEvent("keydown", o));
    if ((key.length === 1 || key === "Enter") && !mods.ctrlKey && !mods.metaKey) el.dispatchEvent(new KeyboardEvent("keypress", o));
    el.dispatchEvent(new KeyboardEvent("keyup", o));
    return notCancelled;
  }

  function focusables() {
    return allElements().filter((e) => e.matches(INTERACTIVE) && !e.disabled && visible(e));
  }

  function activeEl() {
    let el = document.activeElement;
    while (el && (el.openOrClosedShadowRoot || el.shadowRoot) && (el.openOrClosedShadowRoot || el.shadowRoot).activeElement)
      el = (el.openOrClosedShadowRoot || el.shadowRoot).activeElement;
    return el;
  }

  const isTextField = (el) =>
    el && ((el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|image|range|color)$/i.test(el.type)) || el.tagName === "TEXTAREA");

  async function typeInto(el, text, clear) {
    if (el.isContentEditable) {
      el.focus();
      if (clear) document.execCommand("selectAll", false);
      for (const ch of chunks(text)) {
        document.execCommand("insertText", false, ch);
        await wait(14);
      }
      return;
    }
    if (!("value" in el)) throw new Error("Esse elemento não aceita texto.");
    el.focus();
    // efeito de digitação: rápido (no máximo ~1 s), só "input" a cada pedaço, "change" no fim
    let v = clear ? "" : el.value;
    if (clear && el.value) setValue(el, "", false);
    for (const ch of chunks(text)) {
      v += ch;
      setValue(el, v, false);
      await wait(14);
    }
    await wait(30);
    if (el.value !== v) setValue(el, v, false); // a página mexeu no campo? corrige
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function submitFrom(el) {
    if (el.form) {
      el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ comandos
  const cmds = {
    overlay(a) {
      buildOverlay();
      guardDialogs();
      setPausedUI(!!a.paused);
      if (a.cursor && curX === null) placeCursor(a.cursor.x, a.cursor.y);
      return "ok";
    },
    overlay_status(a) {
      setActivity(a.label || "");
      return "ok";
    },
    overlay_hide() {
      if (host) host.style.display = "none";
      return "ok";
    },
    overlay_show() {
      if (host) host.style.display = "";
      return "ok";
    },
    overlay_remove() {
      if (host) host.remove();
      host = ui = null;
      curX = curY = null;
      return "ok";
    },

    read_page(a) {
      const els = interactive();
      const max = Math.min(els.length, a.maxElements || 400);
      const lines = els.slice(0, max).map(describe);
      const frames = document.querySelectorAll("iframe").length;
      let out = `Título: ${document.title}\nURL: ${location.href}\nRolagem: ${Math.round(scrollY)} de ${Math.max(0, document.documentElement.scrollHeight - innerHeight)} px`;
      if (frames) out += `\n(${frames} iframe(s) na página — o conteúdo deles não é lido; use screenshot se precisar)`;
      out += `\n\nElementos interativos (${els.length}${els.length > max ? `, mostrando ${max}` : ""}):\n` + lines.join("\n");
      if (a.filter !== "interactive") {
        const lim = a.maxChars || 15000;
        let txt = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").trim();
        if (txt.length > lim) txt = txt.slice(0, lim) + `\n… (texto cortado; ${txt.length} caracteres no total — use scroll + read_page ou find)`;
        out += `\n\nTexto da página:\n${txt}`;
      }
      return out + drainDialogs();
    },

    find(a) {
      const q = a.query.toLowerCase();
      const inter = interactive();
      let hits = inter.filter((el) => describe(el).toLowerCase().includes(q));
      if (hits.length < 5) {
        const extra = [];
        for (const el of allElements()) {
          if (extra.length >= 30) break;
          const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ");
          if (own.toLowerCase().includes(q) && visible(el)) {
            const target = inter.find((i) => i.contains(el)) || el;
            if (!hits.includes(target) && !extra.includes(target)) extra.push(target);
          }
        }
        hits = hits.concat(extra);
      }
      if (!hits.length) return `Nada encontrado para "${a.query}".`;
      return hits.slice(0, 30).map(describe).join("\n");
    },

    async click(a) {
      let el, x, y;
      if (a.ref) {
        el = getEl(a.ref);
        [x, y] = await center(el);
      } else {
        if (a.x === undefined || a.y === undefined) throw new Error("Informe ref ou coordenadas x,y.");
        x = a.x / devicePixelRatio;
        y = a.y / devicePixelRatio;
        el = elementAt(x, y);
        if (!el) throw new Error("Nenhum elemento nessa coordenada.");
      }
      highlight(a.ref ? el : el.closest(INTERACTIVE) || el);
      await moveCursor(x, y);
      ripple(x, y);
      acceptDialogs = !!a.acceptDialogs;
      try {
        mouse(el, x, y, { button: a.button, double: a.double });
      } finally {
        acceptDialogs = false;
      }
      const what = a.button === "right" ? "Clique direito" : a.double ? "Clique duplo" : "Cliquei";
      return `${what} em ${describe(a.ref ? el : el.closest(INTERACTIVE) || el)}` + drainDialogs();
    },

    async hover(a) {
      let el, x, y;
      if (a.ref) {
        el = getEl(a.ref);
        [x, y] = await center(el);
      } else {
        if (a.x === undefined || a.y === undefined) throw new Error("Informe ref ou coordenadas x,y.");
        x = a.x / devicePixelRatio;
        y = a.y / devicePixelRatio;
        el = elementAt(x, y);
        if (!el) throw new Error("Nenhum elemento nessa coordenada.");
      }
      await moveCursor(x, y);
      hoverEvents(el, x, y);
      await wait(250);
      return `Mouse sobre ${describe(el.closest(INTERACTIVE) || el)}`;
    },

    async type(a) {
      const el = a.ref ? getEl(a.ref) : activeEl();
      if (!el || el === document.body || el === document.documentElement) throw new Error("Nenhum campo focado — informe ref.");
      const [cx, cy] = await center(el);
      highlight(el);
      await moveCursor(cx, cy);
      await typeInto(el, a.text, a.clear);
      let out = `Digitei em ${describe(el)}`;
      if (a.submit) {
        if (keyEvents(el, "Enter", {}) && isTextField(el) && el.tagName === "INPUT" && submitFrom(el)) out += "\nEnter: formulário enviado.";
        else out += "\nEnter pressionado.";
      }
      return out + drainDialogs();
    },

    async select_option(a) {
      const el = getEl(a.ref);
      if (el.tagName !== "SELECT") throw new Error("Esse elemento não é um <select> — para menus personalizados use click.");
      const [cx, cy] = await center(el);
      highlight(el);
      await moveCursor(cx, cy);
      const v = a.value.toLowerCase();
      const opts = [...el.options];
      const opt = opts.find((o) => o.value.toLowerCase() === v) || opts.find((o) => o.text.trim().toLowerCase() === v) || opts.find((o) => o.text.toLowerCase().includes(v));
      if (!opt) throw new Error("Opção não encontrada. Opções: " + opts.map((o) => o.text.trim()).join(" | "));
      setValue(el, opt.value);
      return `Selecionei "${opt.text.trim()}" em ${describe(el)}`;
    },

    press_key(a) {
      const el = activeEl() || document.body;
      const { key, mods } = parseKey(a.key);
      const notCancelled = keyEvents(el, key, mods);
      const where = el === document.body ? "a página" : describe(el);
      if (!notCancelled) return `Tecla ${a.key} enviada para ${where} (a página tratou).` + drainDialogs();
      // comportamento padrão que eventos sintéticos não fazem sozinhos
      if (key === "Enter" && !mods.ctrlKey) {
        if (isTextField(el) && el.tagName === "INPUT" && submitFrom(el)) return "Enter: formulário enviado." + drainDialogs();
        if (el.matches && el.matches("button, a[href], [role=button], [role=link], summary")) {
          el.click();
          return `Enter: ativei ${where}` + drainDialogs();
        }
      } else if (key === "Tab") {
        const f = focusables();
        const i = f.indexOf(el);
        const next = f[(i + (mods.shiftKey ? -1 : 1) + f.length) % f.length];
        if (next) next.focus();
        return `Foco em ${next ? describe(next) : "nada"}`;
      } else if (key === " " && el.matches && el.matches("button, [role=button], [role=checkbox], input[type=checkbox], input[type=radio]")) {
        el.click();
        return `Espaço: ativei ${where}` + drainDialogs();
      } else if (isTextField(el)) {
        if (mods.ctrlKey && key.toLowerCase() === "a") {
          el.select();
          return "Selecionei todo o texto do campo.";
        }
        if (key === "Backspace") setValue(el, mods.ctrlKey ? "" : el.value.slice(0, -1), false);
        else if (key.length === 1 && !mods.ctrlKey && !mods.altKey && !mods.metaKey) setValue(el, el.value + key, false);
      } else if (mods.ctrlKey && key.toLowerCase() === "a") {
        document.execCommand("selectAll", false);
      }
      return `Tecla ${a.key} enviada para ${where}` + drainDialogs();
    },

    async scroll(a) {
      if (a.ref) {
        await center(getEl(a.ref));
      } else {
        const amt = a.amount || innerHeight * 0.8;
        const d = a.direction || "down";
        if (d === "top") await smoothScroll(0);
        else if (d === "bottom") await smoothScroll(document.documentElement.scrollHeight);
        else await smoothScroll(scrollY + (d === "up" ? -amt : amt));
      }
      return `Rolagem: ${Math.round(scrollY)} de ${Math.max(0, document.documentElement.scrollHeight - innerHeight)} px`;
    },

    async wait_for(a) {
      const end = Date.now() + Math.min(20, a.timeout || 10) * 1000;
      const q = (a.text || "").toLowerCase();
      while (Date.now() < end) {
        const body = document.body ? document.body.innerText.toLowerCase() : "";
        const found = body.includes(q);
        if (a.gone ? !found : found) return a.gone ? `O texto "${a.text}" sumiu da página.` : `O texto "${a.text}" apareceu na página.`;
        await wait(250);
      }
      throw new Error(`Tempo esgotado esperando ${a.gone ? "sumir" : "aparecer"}: "${a.text}".`);
    },
  };

  window.__claudeFx = async (cmd, a) => {
    const f = cmds[cmd];
    if (!f) throw new Error("Comando desconhecido: " + cmd);
    return f(a || {});
  };
})();
