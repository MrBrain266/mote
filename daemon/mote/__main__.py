import argparse
import asyncio
import logging

from .ipc import call, endpoint, home, locked_home, serve
from .store import Store, compact


async def run_daemon(port):
    directory = home()
    with locked_home(directory):
        store = Store(directory / "memory.db")
        servers = []
        try:
            servers = await serve(store, directory)
            logging.warning("Mote ready: %s", endpoint(directory))
            if port:
                import uvicorn
                from .mcp_server import create_server

                async def invoke(method, params):
                    return store.call(method, params)

                app = create_server(invoke).streamable_http_app()
                await uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")).serve()
            else:
                await asyncio.Event().wait()
        finally:
            for server in servers:
                server.close()
            store.close()
            if servers and not endpoint(directory).startswith("\\\\"):
                (directory / "daemon.sock").unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Mote — small, local agent memory")
    sub = parser.add_subparsers(dest="command", required=True)
    daemon = sub.add_parser("daemon", help="Run storage and local IPC; independent of UI")
    daemon.add_argument("--mcp-port", type=int, default=0, help="Also serve MCP on loopback HTTP (e.g. 7432)")
    sub.add_parser("mcp", help="Serve MCP over stdio, forwarding to the running daemon")
    sub.add_parser("status", help="Check the running daemon")
    args = parser.parse_args()
    try:
        if args.command == "daemon":
            if not 0 <= args.mcp_port <= 65535:
                parser.error("port must be 0–65535")
            asyncio.run(run_daemon(args.mcp_port))
        elif args.command == "mcp":
            from .mcp_server import create_server
            create_server().run(transport="stdio")
        else:
            print(compact(asyncio.run(call("status", {}))))
    except KeyboardInterrupt:
        pass
    except (RuntimeError, ValueError, OSError) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
