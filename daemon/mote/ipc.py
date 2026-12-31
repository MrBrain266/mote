import asyncio
import hashlib
import json
import os
import secrets
import stat
from contextlib import contextmanager
from pathlib import Path

from .store import compact

MAX_FRAME = 1024 * 1024


def home():
    default = (Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Mote") if os.name == "nt" else (
        Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "mote")
    return Path(os.environ.get("MOTE_HOME", default)).expanduser().resolve()


def endpoint(directory):
    if os.name == "nt":
        digest = hashlib.sha256(str(directory).lower().encode()).hexdigest()[:16]
        return rf"\\.\pipe\mote-{digest}"
    return str(directory / "daemon.sock")


@contextmanager
def locked_home(directory):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != "nt":
        directory.chmod(0o700)
    with (directory / "daemon.lock").open("a+b") as lock:
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                raise RuntimeError("Mote daemon is already running for this home") from exc
        else:
            import fcntl
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                raise RuntimeError("Mote daemon is already running for this home") from exc
        yield


def secret(directory):
    path = directory / "ipc.token"
    if not path.exists():
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as file:
            file.write(secrets.token_urlsafe(32))
    return path.read_text().strip()


async def serve(store, directory):
    token = secret(directory)

    async def handle(reader, writer):
        try:
            line = await asyncio.wait_for(reader.readline(), 10)
            request = json.loads(line)
            if not isinstance(request, dict) or not secrets.compare_digest(str(request.get("token", "")), token):
                raise ValueError("unauthorized")
            result = store.call(request.get("method", ""), request.get("params", {}))
            reply = {"ok": True, "result": result}
        except (ValueError, TypeError, asyncio.TimeoutError) as exc:
            reply = {"ok": False, "error": str(exc)[:500] or "invalid request"}
        except Exception:
            import logging
            logging.exception("IPC request failed")
            reply = {"ok": False, "error": "internal error; see daemon log"}
        try:
            writer.write((compact(reply) + "\n").encode())
            await asyncio.wait_for(writer.drain(), 10)
        except (ConnectionError, asyncio.TimeoutError):
            pass
        finally:
            writer.close()

    address = endpoint(directory)
    if os.name == "nt":
        loop = asyncio.get_running_loop()

        def protocol():
            return asyncio.StreamReaderProtocol(asyncio.StreamReader(limit=MAX_FRAME), handle)

        servers = await loop.start_serving_pipe(protocol, address)
        return servers
    path = Path(address)
    if path.exists():
        if not stat.S_ISSOCK(path.lstat().st_mode):
            raise RuntimeError("Socket path is occupied by a non-socket file")
        path.unlink()  # The home lock proves the old daemon is no longer serving.
    if len(os.fsencode(address)) > 100:
        raise RuntimeError("MOTE_HOME path is too long for a Unix socket; use a shorter path")
    server = await asyncio.start_unix_server(handle, path=address, limit=MAX_FRAME)
    path.chmod(0o600)
    return [server]


async def call(method, params, directory=None):
    directory = directory or home()
    try:
        token = (directory / "ipc.token").read_text().strip()
        if os.name == "nt":
            loop = asyncio.get_running_loop()
            reader = asyncio.StreamReader(limit=MAX_FRAME)
            protocol = asyncio.StreamReaderProtocol(reader)
            transport, _ = await loop.create_pipe_connection(lambda: protocol, endpoint(directory))
            writer = asyncio.StreamWriter(transport, protocol, reader, loop)
        else:
            reader, writer = await asyncio.open_unix_connection(endpoint(directory), limit=MAX_FRAME)
    except OSError as exc:
        raise RuntimeError("Mote daemon is offline. Start: mote daemon") from exc
    try:
        writer.write((compact({"method": method, "params": params, "token": token}) + "\n").encode())
        await asyncio.wait_for(writer.drain(), 10)
        reply = json.loads(await asyncio.wait_for(reader.readline(), 10))
        if not reply["ok"]:
            raise ValueError(reply["error"])
        return reply["result"]
    finally:
        writer.close()
