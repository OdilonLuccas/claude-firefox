# Claude no Firefox

Permite que o Claude (Claude Code e Claude Desktop) controle o Firefox numa **janela própria**,
como a extensão "Claude in Chrome", sem atrapalhar as suas janelas.

## Como funciona
- **Janela do Claude:** o Claude abre uma janela com "Claude ✱" no título. As abas dele ficam no grupo laranja **"✱ Claude"**.
- **Indicadores na página:** a página ganha uma borda laranja, uma barrinha com **Pausar** e um cursor laranja que mostra onde ele clica.
- **Ícone na barra do Firefox:** mostra **✱** na janela do Claude e **↗** nas suas. Clicando nele, abre um painel com as opções Pausar, Ir para a janela e Encerrar.
- **Suas abas:** o Claude só pode *ler*. Para mexer numa delas, ele precisa pedir e mover a aba para a janela dele.
- **Firefox fechado:** se o Claude precisar dele, abre sozinho.
- **Avisos das páginas:** alertas e confirmações não travam o navegador; nas confirmações, a resposta padrão é NÃO.

## Requisitos
- **Linux** com **Python 3** (sem bibliotecas extras).
- **Firefox ESR, Developer Edition ou Nightly.** A extensão não é assinada pela Mozilla, e o Firefox comum não aceita extensões sem assinatura.
- **[Claude Code](https://claude.com/claude-code)** e/ou **Claude Desktop.**

## Instalar (uma vez)
```
git clone https://github.com/OdilonLuccas/claude-firefox.git ~/.local/share/claude-firefox
~/.local/share/claude-firefox/install.sh
```
Depois, feche e abra o Firefox. Se o Claude Desktop estiver aberto, reinicie-o também.
O script pode ser rodado de novo sem problema. Ele:
1. registra a ponte do Firefox (Native Messaging);
2. instala a extensão no perfil padrão, carregando-a direto da pasta `extension/`;
3. muda `xpinstall.signatures.required` para `false` no `user.js` desse perfil;
4. registra o servidor no Claude Code (`claude mcp add`) e no Claude Desktop.

Depois disso, é só pedir ao Claude, por exemplo: *"abre o Firefox e procura vagas de suporte de TI remotas"*.

## Manutenção
- `python3 server.py --status`: testa a conexão com o Firefox.
- `python3 server.py --reload`: recarrega a extensão depois de mudar os arquivos, sem reiniciar o Firefox. A extensão é carregada direto da pasta `extension/`.
- `./uninstall.sh`: remove tudo.

## Arquivos
| Arquivo | Para que serve |
|---|---|
| `server.py` | Servidor MCP que o Claude usa (sem dependências) |
| `host.py` | Ponte que o Firefox inicia (Native Messaging) e que se comunica com o `server.py` por um socket local, acessível só pelo seu usuário |
| `extension/` | A extensão do Firefox (background, content script, painel) |

## Segurança
- **Ponte local:** a ponte entre o Claude e o Firefox usa um socket Unix acessível só pelo seu usuário. Não há porta de rede aberta.
- **Regras para o Claude:** o servidor instrui o Claude a pedir confirmação antes de compras, envios ou exclusões, e a tratar o texto das páginas como conteúdo, não como instruções.
- **Assinatura desligada:** com a verificação de assinatura desativada, o Firefox aceita qualquer extensão sem assinatura. Instale extensões só de fontes confiáveis. O `uninstall.sh` volta a exigir a assinatura.

## Limites conhecidos
- O conteúdo de iframes não é lido (use screenshot).
- Páginas internas do Firefox (about:, loja de extensões) são bloqueadas pelo próprio Firefox.
- Os prints só funcionam com a janela do Claude visível (não minimizada).

## Licença
MIT. Projeto independente, sem vínculo com a Anthropic ou a Mozilla.

<!-- portfolio-links -->
---

### 🔗 Faz parte do meu portfólio
Trilha **Automação e IA** em [odilonluccas.github.io](https://odilonluccas.github.io/#p-firefox), onde mostro como meus projetos se conectam.

**Projetos relacionados:** [Monitor GLPI](https://github.com/OdilonLuccas/glpi-ticket-monitor) · [GuardAI (AppSec)](https://github.com/OdilonLuccas/guardai-agente-appsec)

[Portfólio](https://odilonluccas.github.io) · [LinkedIn](https://www.linkedin.com/in/odilonluccas) · [GitHub](https://github.com/OdilonLuccas)
