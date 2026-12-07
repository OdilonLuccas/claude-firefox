#!/usr/bin/env python3
"""Claude no Firefox — host de Native Messaging.

O Firefox inicia este programa quando a extensão chama connectNative("claude_firefox").
Ele abre um socket Unix (só o seu usuário acessa) por onde os servidores MCP
(server.py, um por sessão do Claude Code) mandam comandos, e repassa para a extensão.
"""
import asyncio, itertools, json, os, struct, sys

SOCK = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or os.path.expanduser("~/.cache"), "claude-firefox.sock")
ids = itertools.count(1)
pending = {}  # id global -> (writer do cliente, id original)
out = sys.stdout.buffer


def to_ext(obj):
    data = json.dumps(obj).encode("utf-8")
    out.write(struct.pack("<I", len(data)) + data)
    out.flush()


async def client(reader, writer):
    try:
        while True:
            line = await reader.readline()
            if not line:
                break
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if msg.get("cmd") == "__ping":
                writer.write((json.dumps({"id": msg.get("id"), "result": "ok"}) + "\n").encode()); await writer.drain()
                continue
            gid = next(ids)
            pending[gid] = (writer, msg.get("id"))
            to_ext({"id": gid, "cmd": msg.get("cmd"), "args": msg.get("args") or {}})
    except Exception:
        pass
    finally:
        for k, (w, _) in list(pending.items()):
            if w is writer:
                pending.pop(k, None)
        writer.close()


async def from_ext():
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=256 * 1024 * 1024)
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    while True:
        try:
            n = struct.unpack("<I", await reader.readexactly(4))[0]
            msg = json.loads(await reader.readexactly(n))
        except (asyncio.IncompleteReadError, ValueError):
            return  # Firefox fechou
        dest = pending.pop(msg.get("id"), None)
        if dest:
            w, orig = dest
            msg["id"] = orig
            try:
                w.write((json.dumps(msg, ensure_ascii=False) + "\n").encode("utf-8")); await w.drain()
            except Exception:
                pass


async def main():
    try:
        os.unlink(SOCK)
    except FileNotFoundError:
        pass
    old = os.umask(0o077)
    server = await asyncio.start_unix_server(client, SOCK, limit=256 * 1024 * 1024)
    os.umask(old)
    mine = os.stat(SOCK).st_ino
    try:
        await from_ext()
    finally:
        server.close()
        # só apaga o socket se ainda for o nosso (ao recarregar a extensão, um host novo
        # pode já ter criado o dele antes de este terminar)
        try:
            if os.stat(SOCK).st_ino == mine:
                os.unlink(SOCK)
        except OSError:
            pass


if __name__ == "__main__":
    asyncio.run(main())
