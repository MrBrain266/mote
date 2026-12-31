# Connect Mote to ChatGPT

Mote implements standard MCP over stdio and optional Streamable HTTP. ChatGPT connection
availability depends on your account and workspace. A remote ChatGPT session cannot use
a localhost URL without a supported bridge.

## Private connection with Secure MCP Tunnel

1. Install Mote and start `mote daemon`.
2. Follow OpenAI's [Secure MCP Tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).
   Create/select a tunnel associated with the intended ChatGPT workspace and obtain its
   runtime credential through the official setup. Keep credentials out of this repository.
3. Configure the tunnel's local stdio command to the **absolute** Python executable in
   Mote's environment, with arguments `-m mote mcp`. For example:
   `/home/you/mote/.venv/bin/python -m mote mcp`.
   On Windows use `C:\path\to\mote\.venv\Scripts\python.exe -m mote mcp`.
   Set `MOTE_HOME` in the tunnel process environment if you changed the data directory.
4. Run the tunnel client's health check and keep it running.
5. In ChatGPT's custom MCP connection flow, choose **Tunnel**, select that tunnel, and
   finish the account/workspace authentication steps. Check that five tools appear.
6. Ask ChatGPT to search the memory library, then create a test note and read it back.
   Confirm it appears in the desktop UI after Refresh.

As an alternative local target for the tunnel, start `mote daemon --mcp-port 7432` and
configure the tunnel to forward to `http://127.0.0.1:7432/mcp`.

Mote does not supply an OAuth server or public hosting. For internet-facing deployments,
put an authenticated MCP-compatible gateway in front of it; do not expose the local HTTP
endpoint directly. Prefer the private tunnel for this single-user desktop app.

Official references: [connect and test](https://developers.openai.com/plugins/deploy/connect-chatgpt),
[local MCP configuration](https://learn.chatgpt.com/docs/extend/mcp).
No ChatGPT-side connection is claimed until a tool call succeeds in your account.
