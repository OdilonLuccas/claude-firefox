#!/bin/bash
# Claude no Firefox — instalação completa (pode rodar de novo sem problema).
#  1. registra a ponte (host nativo) no Firefox
#  2. instala a extensão no perfil do Firefox, carregada direto desta pasta
#     (atualizações futuras não precisam reinstalar: basta `server.py --reload`)
#  3. registra o servidor no Claude Code e no Claude Desktop
set -e
D="$(cd "$(dirname "$0")" && pwd)"
ID="claude-firefox@claude-firefox.local"
ok() { printf '  \033[32m✔\033[0m %s\n' "$1"; }
echo "Instalando Claude no Firefox…"

chmod +x "$D/host.py" "$D/server.py" "$D/install.sh" "$D/uninstall.sh" 2>/dev/null || true

# 1. host nativo
mkdir -p ~/.mozilla/native-messaging-hosts
cat > ~/.mozilla/native-messaging-hosts/claude_firefox.json <<JSON
{
  "name": "claude_firefox",
  "description": "Claude no Firefox (ponte com o Claude)",
  "path": "$D/host.py",
  "type": "stdio",
  "allowed_extensions": ["$ID"]
}
JSON
ok "Ponte com o Firefox registrada"

# 2. extensão (perfil padrão do Firefox instalado; senão, o perfil marcado como padrão)
INI=~/.mozilla/firefox/profiles.ini
PROF=$(awk -F= '/^\[Install/{f=1} f&&/^Default=/{print $2; exit}' "$INI")
[ -z "$PROF" ] && PROF=$(awk -F= '/^Path=/{p=$2} /^Default=1/{print p; exit}' "$INI")
P=~/.mozilla/firefox/$PROF
[ -d "$P" ] || { echo "Perfil do Firefox não encontrado ($P). Abra o Firefox uma vez e rode de novo."; exit 1; }
mkdir -p "$P/extensions"
rm -f "$P"/extensions/claude-firefox@*.xpi "$D/claude-firefox.xpi"  # versões antigas empacotadas
echo "$D/extension" > "$P/extensions/$ID"
touch "$P/user.js"
sed -i '/xpinstall.signatures.required/d; /extensions.autoDisableScopes/d' "$P/user.js"
cat >> "$P/user.js" <<'PREFS'
user_pref("xpinstall.signatures.required", false);
user_pref("extensions.autoDisableScopes", 14);
PREFS
ok "Extensão instalada no perfil $PROF"

# 3a. Claude Code
if command -v claude >/dev/null 2>&1; then
  claude mcp remove --scope user firefox >/dev/null 2>&1 || true
  claude mcp add --scope user firefox -- python3 "$D/server.py" >/dev/null
  ok "Registrado no Claude Code (ferramentas mcp__firefox__*)"
else
  echo "  - Claude Code não encontrado (pulei)"
fi

# 3b. Claude Desktop
CFG=~/.config/Claude/claude_desktop_config.json
if [ -d ~/.config/Claude ]; then
  [ -f "$CFG" ] && cp "$CFG" "$CFG.bak-claude-firefox"
  python3 - "$CFG" "$D/server.py" <<'PY'
import json, os, sys
cfg, server = sys.argv[1], sys.argv[2]
d = json.load(open(cfg)) if os.path.exists(cfg) else {}
d.setdefault("mcpServers", {})["firefox"] = {"command": "python3", "args": [server]}
tmp = cfg + ".tmp"
json.dump(d, open(tmp, "w"), indent=2, ensure_ascii=False)
os.replace(tmp, cfg)
PY
  ok "Registrado no Claude Desktop (reinicie o Claude Desktop para aparecer)"
fi

echo
if pgrep -x "firefox-esr|firefox" >/dev/null; then
  echo "Falta só: FECHE e ABRA o Firefox para ativar a extensão."
else
  echo "Pronto! O Firefox abre sozinho quando o Claude precisar."
fi
