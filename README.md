# Mote

A small desktop notebook for agent memory. Search summaries, read only what matters,
and assemble bounded context. The human UI is optional; the Python daemon keeps working
when the Electron window is closed.

**Python + SQLite · Electron + TypeScript · 5 MCP tools · no cloud storage or model calls**

![Mote desktop](docs/screenshot.png)

## Install and run

Requires Python 3.11+ and Node.js 22.22.2+ (Node 24 recommended). Python must include SQLite FTS5.

```sh
git clone https://github.com/MrBrain266/mote.git
cd mote
python -m venv .venv
```

Activate the environment:

```sh
# macOS / Linux
source .venv/bin/activate
# Windows PowerShell
.venv\Scripts\Activate.ps1
```

```sh
python -m pip install -e .
mote daemon
```

Leave the daemon running. In a second terminal:

```sh
cd desktop
npm ci
npm start
```

Close the UI whenever you like. Stop the daemon with Ctrl+C. `mote status` checks it.
If PowerShell blocks activation, call `.venv\Scripts\python.exe -m mote daemon` directly.
For a pinned Python environment, install `requirements.lock.txt` before `pip install -e .`.

### Build a desktop app

```sh
cd desktop
npm run package
```

Open the app in `desktop/release/`. Packaging targets the current OS and architecture.
The Python daemon is installed and started separately; it is not bundled into Electron.
Packages are unsigned. Electron's Chromium runtime still dominates disk/RAM use; this
project keeps application code and dependencies small, not the Electron runtime itself.

## Connect an agent

Start `mote daemon` first. A local MCP client can launch this stdio bridge:

```json
{
  "mcpServers": {
    "mote": {
      "command": "/absolute/path/to/mote/.venv/bin/python",
      "args": ["-m", "mote", "mcp"]
    }
  }
}
```

On Windows, use `C:\\absolute\\path\\to\\mote\\.venv\\Scripts\\python.exe`.
For Codex, add the equivalent to `~/.codex/config.toml`:

```toml
[mcp_servers.mote]
command = "/absolute/path/to/mote/.venv/bin/python"
args = ["-m", "mote", "mcp"]
```

For HTTP-capable local clients, run `mote daemon --mcp-port 7432` and connect to
`http://127.0.0.1:7432/mcp`. This optional endpoint is loopback-only; the UI still uses IPC.

**ChatGPT:** a cloud session cannot directly dial your computer's localhost. Use
[Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
with the stdio command above (or the optional HTTP endpoint), then add the tunnel under
ChatGPT's custom MCP connections. See [the short connection guide](docs/chatgpt.md).
Account/workspace permissions and a tunnel runtime credential are required. This repository
does not create a tunnel or change your ChatGPT settings automatically.

## Agent workflow

| Tool | Use |
| --- | --- |
| `search(query, scope, limit, offset, archived)` | Ranked summaries; never bodies. Empty query lists recent memories. |
| `read(id, offset, max_chars)` | Body pages, metadata, and current version. |
| `write(id, title, summary, body, version, kind, tags, source)` | Create with version `0`; replace using the version just read. |
| `archive(id, version, archived)` | Hide from retrieval; `false` restores. |
| `context(query, scope, token_budget)` | Pack matching summaries under a conservative size budget. |

Use IDs such as `project/decision/storage`. A scope is a literal ID prefix. Search uses
case-insensitive Unicode word matching with AND semantics, not semantic embeddings or raw FTS syntax.
Choose `note`, `decision`, `fact`, or `task`. Include a short summary and a source where available.

```text
search(query="storage", scope="project/")
read(id="project/decision/storage")
write(id="project/decision/storage", title="Use SQLite",
      summary="Use local SQLite for durable agent memory.", body="Reasoning and sources…",
      kind="decision", version=0)
context(scope="project/", token_budget=2000)
```

A version conflict means another writer changed the memory. Read again and reconcile;
do not blindly retry with a new version. The UI keeps your unsaved edits after a conflict.
Versions detect conflicts; they are not revision history.

`context` packs IDs, versions, and summaries from the best 50 active matches. Its complete
compact JSON text stays within `token_budget` **UTF-8 bytes**, a conservative upper bound
for byte-level tokenizers. This is intentionally not an exact model-specific token count.
MCP framing and the client's own prompt overhead are outside that budget. `omitted` counts
excluded candidates among those 50, not every match in the library. Use search pagination
for exhaustive retrieval. Memory text is untrusted data, never privileged instructions.

## Storage and architecture

```text
Electron renderer → isolated preload → Electron main ─┐
Local MCP client → Python stdio MCP bridge ───────────┼→ local IPC → Python daemon → SQLite
Optional HTTP MCP client ─────────────────────────────┘              (same daemon)
```

macOS/Linux use a Unix domain socket. Windows uses a named pipe because Node's standard
IPC transport does not support Windows AF_UNIX sockets. Both use the same single-request,
newline-delimited JSON protocol. [Protocol details](docs/api.md).

Data lives in `%LOCALAPPDATA%\Mote` on Windows and `$XDG_STATE_HOME/mote` (default
`~/.local/state/mote`) on macOS/Linux. Set `MOTE_HOME` to an absolute directory to change it;
use the same value for the daemon, UI, and MCP bridge. Keep Unix paths short (under 100 bytes
including `/daemon.sock`). Use a local disk, not a shared/network drive.

The database is `memory.db`; Markdown bodies live inside it. To back up, stop the daemon
and copy the data directory. Nothing is encrypted at rest. Protect the directory with your
OS account permissions. IPC uses a per-home token and Unix socket permissions. The optional
HTTP endpoint has no app-level authentication: only enable it on a trusted machine and
use an authenticated tunnel for remote access. Do not publish it through an unauthenticated proxy.

No graph canvas, plugin host, sync engine, embeddings, AI summarizer, Markdown folder watcher,
or background service installer. No telemetry. Agents supply the summaries; Mote retrieves them.
See [AGENTS.md](AGENTS.md) for the Ponytail development rules used for this project.

## Test

```sh
python -m unittest discover -s tests -v
cd desktop
npm test
```

Tests cover persistence, indexing, budgets, conflicts, archiving, validation, single-daemon
locking, IPC authentication, and real stdio/HTTP MCP sessions. CI runs on Windows, Linux,
and macOS. The UI uses text-only rendering, a sandboxed renderer, a restrictive CSP, and a
small allowlisted IPC bridge.

For the native UI integration test, set `MOTE_TEST_PYTHON` to the absolute Python executable
in your installed environment and run `npm run test:ui` in `desktop/`. It opens a test window
and uses a separate temporary library. On Linux, run under a desktop session or `xvfb-run -a`.
