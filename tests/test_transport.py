import asyncio
import json
import os
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamablehttp_client

from mote.ipc import call, endpoint


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.directory = Path(self.tmp.name).resolve()
        self.env = {**os.environ, "MOTE_HOME": str(self.directory), "PYTHONPATH": os.pathsep.join(sys.path)}
        # Windows venv executables redirect to a child; launch the real interpreter for reliable cleanup.
        self.python = sys._base_executable if os.name == "nt" else sys.executable
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.process = subprocess.Popen([self.python, "-m", "mote", "daemon", "--mcp-port", str(self.port)],
                                        env=self.env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        for _ in range(150):
            if self.process.poll() is not None:
                self.fail(self.process.stderr.read().decode())
            try:
                await call("status", {}, self.directory)
                reader, writer = await asyncio.open_connection("127.0.0.1", self.port)
                writer.close()
                await writer.wait_closed()
                break
            except (RuntimeError, ConnectionError, OSError):
                await asyncio.sleep(.1)
        else:
            self.fail("daemon did not start")

    async def asyncTearDown(self):
        self.process.terminate()
        self.process.wait(timeout=10)
        self.process.stderr.close()
        self.tmp.cleanup()

    async def test_ipc_and_single_instance(self):
        result = await call("write", {"id": "test/ipc", "title": "IPC", "summary": "Works locally", "body": "hello"}, self.directory)
        self.assertEqual(1, result["version"])
        self.assertEqual("hello", (await call("read", {"id": "test/ipc"}, self.directory))["body"])
        second = await asyncio.create_subprocess_exec(self.python, "-m", "mote", "daemon", env=self.env,
                                                       stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        _, stderr = await asyncio.wait_for(second.communicate(), 10)
        self.assertNotEqual(0, second.returncode)
        self.assertIn(b"already running", stderr)
        self.assertEqual(1, (await call("status", {}, self.directory))["active"])
        with self.assertRaisesRegex(ValueError, "unknown method"):
            await call("bad", {}, self.directory)

    async def test_wrong_ipc_token_rejected(self):
        path = self.directory / "ipc.token"
        correct = path.read_text()
        path.write_text("wrong")
        try:
            with self.assertRaisesRegex(ValueError, "unauthorized"):
                await call("status", {}, self.directory)
        finally:
            path.write_text(correct)

    async def check_mcp(self, session):
        await session.initialize()
        tools = await session.list_tools()
        self.assertEqual({"search", "read", "write", "archive", "context"}, {tool.name for tool in tools.tools})
        written = await session.call_tool("write", {"id": "test/mcp", "title": "MCP", "summary": "Protocol works", "body": "Details"})
        self.assertFalse(written.isError, written)
        self.assertEqual(1, json.loads(written.content[0].text)["version"])
        result = await session.call_tool("read", {"id": "test/mcp"})
        self.assertEqual("Details", json.loads(result.content[0].text)["body"])
        conflict = await session.call_tool("write", {"id": "test/mcp", "title": "MCP", "summary": "Oops", "body": "lost"})
        self.assertTrue(conflict.isError)
        context = await session.call_tool("context", {"token_budget": 128})
        self.assertFalse(context.isError)
        self.assertLessEqual(len(context.content[0].text.encode()), 128)

    async def test_stdio_mcp_round_trip(self):
        params = StdioServerParameters(command=sys.executable, args=["-m", "mote", "mcp"], env=self.env)
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await self.check_mcp(session)

    async def test_http_mcp_round_trip(self):
        async with streamablehttp_client(f"http://127.0.0.1:{self.port}/mcp") as (read, write, _):
            async with ClientSession(read, write) as session:
                await self.check_mcp(session)


if __name__ == "__main__":
    unittest.main()
