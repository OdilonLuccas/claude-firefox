#!/bin/bash
# Claude no Firefox — desinstalação (os arquivos desta pasta ficam; apague-a se quiser).
D="$(cd "$(dirname "$0")" && pwd)"
ID="claude-firefox@claude-firefox.local"
for P in ~/.mozilla/firefox/*/; do
  rm -f "$P"/extensions/claude-firefox@*
  if [ -f "$P/user.js" ]; then
    sed -i '/xpinstall.signatures.required/d; /extensions.autoDisableScopes/d' "$P/user.js"
    printf 'user_pref("xpinstall.signatures.required", true);\nuser_pref("extensions.autoDisableScopes", 15);\n' >> "$P/user.js"
  fi
done
rm -f ~/.mozilla/native-messaging-hosts/claude_firefox.json
command -v claude >/dev/null 2>&1 && claude mcp remove --scope user firefox >/dev/null 2>&1
CFG=~/.config/Claude/claude_desktop_config.json
[ -f "$CFG" ] && python3 - "$CFG" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p))
d.get("mcpServers", {}).pop("firefox", None)
json.dump(d, open(p, "w"), indent=2, ensure_ascii=False)
PY
echo "Claude no Firefox desinstalado. Feche e abra o Firefox para concluir."
echo "(Para apagar os arquivos também: rm -rf \"$D\")"
