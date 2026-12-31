# Local API

One connection per request. Send a UTF-8 JSON object followed by a newline. Receive one
JSON object followed by a newline, then EOF. Maximum frame: 1 MiB. Timeout: 10 seconds.

```json
{"method":"search","params":{"query":"SQLite","limit":5},"token":"<contents of ipc.token>"}
```

```json
{"ok":true,"result":{"items":[],"next_offset":null}}
```

Errors use `{"ok":false,"error":"description"}`. Methods are `search`, `read`, `write`,
`archive`, `context`, and UI-only `status`. MCP exposes the first five with identical
parameters and compact JSON text results. Invalid MCP calls return tool errors.

| Method | Defaults / limits |
| --- | --- |
| search | query `""` (500 chars), scope `""` (120 chars), limit `12` (1–50), offset `0` (0–100000), archived `false` |
| read | id required; offset `0`; max_chars `4000` (1–16000); next_offset is null at end |
| write | id/title/summary/body required; version `0`; kind `note`; tags `[]`; source `""` |
| archive | id and version required; archived `true` |
| context | query/scope `""`; token_budget `2000` (128–16000) |
| status | no parameters; active/archived counts and api_version |

IDs match `[a-z0-9][a-z0-9/_-]{0,119}`. Title: 1–160 chars. Summary: nonblank, at most 240.
Body: at most 100000 chars. Source: at most 500 chars. Up to 12 tags, each 1–40 chars.
Unknown parameters are rejected. All writes are atomic SQLite transactions. Existing
memories require their current integer version. Creating an existing ID with version 0 fails.
Writing an archived memory does not restore it; use `archive(archived=false)`.

`read` returns body, title, summary, kind, tags, source, version, archived, updated_at,
offset, next_offset, and total_chars. If joining multiple pages, verify that every page
has the same version. UI page assembly already performs that check.

Endpoint: `MOTE_HOME/daemon.sock` on Unix; on Windows,
`\\.\pipe\mote-` followed by the first 16 hexadecimal characters of SHA-256 over the
lowercase absolute data-directory path. The directory is resolved in both clients.
`ipc.token` is a random capability shared only with local clients. Do not log or commit it.

The daemon holds an OS file lock for its lifetime. Only the lock holder may remove a
stale socket. Closing Electron never owns, stops, or restarts the daemon.
