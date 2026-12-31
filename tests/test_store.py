import json
import tempfile
import unittest
from pathlib import Path

from mote.store import Store, compact


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / "memory.db")

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def put(self, id="project/local", **changes):
        return self.store.call("write", dict(id=id, title="Local storage", summary="Keep memory local.",
                                             body="Use SQLite instead of a cloud database.", **changes))

    def test_conflicting_writers_and_index_update(self):
        self.put()
        with self.assertRaisesRegex(ValueError, "version conflict"):
            self.put()
        self.store.call("write", dict(id="project/local", title="New title", summary="Use a local socket.",
                                     body="Unix IPC", version=1))
        self.assertEqual([], self.store.call("search", {"query": "cloud"})["items"])
        self.assertEqual(2, self.store.call("search", {"query": "socket"})["items"][0]["version"])
        self.assertEqual(1, self.store.call("status", {})["active"])

    def test_search_literal_scope_paging_and_no_body(self):
        for i in range(4):
            self.put(id=f"project/{i}")
        result = self.store.call("search", {"query": 'SQLite OR "', "limit": 2})
        self.assertEqual([], result["items"])  # OR is a literal search term, never FTS syntax.
        result = self.store.call("search", {"query": "SQLite", "limit": 2})
        self.assertEqual(2, len(result["items"]))
        self.assertEqual(2, result["next_offset"])
        self.assertNotIn("body", result["items"][0])
        self.assertEqual([], self.store.call("search", {"scope": "project/%"})["items"])
        self.assertEqual(2, len(self.store.call("search", {"offset": 2})["items"]))

    def test_archive_restore_with_versions(self):
        self.put()
        self.store.call("archive", {"id": "project/local", "version": 1})
        self.assertEqual([], self.store.call("search", {})["items"])
        self.assertEqual(1, len(self.store.call("search", {"archived": True})["items"]))
        self.assertEqual(2, self.store.call("read", {"id": "project/local"})["version"])
        with self.assertRaises(ValueError):
            self.store.call("archive", {"id": "project/local", "version": 1, "archived": False})
        self.store.call("archive", {"id": "project/local", "version": 2, "archived": False})
        self.assertEqual(1, self.store.call("status", {})["active"])

    def test_read_pages_and_persistence(self):
        self.put()
        first = self.store.call("read", {"id": "project/local", "max_chars": 8})
        rest = self.store.call("read", {"id": "project/local", "offset": first["next_offset"]})
        self.assertEqual("Use SQLite instead of a cloud database.", first["body"] + rest["body"])
        self.assertIsNone(rest["next_offset"])
        self.store.close()
        self.store = Store(Path(self.tmp.name) / "memory.db")
        self.assertEqual(1, self.store.call("status", {})["active"])

    def test_bounded_context_unicode_and_metadata(self):
        for i in range(8):
            self.store.call("write", dict(id=f"project/{i}", title="Unicode", summary="记忆🌱" * (i + 1), body="x" * 5000))
        for budget in (128, 200, 1000, 16000):
            result = self.store.call("context", {"token_budget": budget})
            self.assertLessEqual(len(compact(result).encode()), budget)
            self.assertEqual(8, len(result["memories"]) + result["omitted"])
            self.assertTrue(all(set(m) == {"id", "version", "summary"} for m in result["memories"]))

    def test_validation(self):
        for method, params in [("search", {"limit": 51}), ("context", {"token_budget": 1}),
                               ("read", {"id": "../escape"}), ("search", {"archived": "false"}),
                               ("status", {"unknown": 1}), ("drop", {})]:
            with self.subTest(method=method, params=params), self.assertRaises(ValueError):
                self.store.call(method, params)
        with self.assertRaises(ValueError):
            self.store.call("write", {"id": "blank", "title": " ", "summary": "x", "body": ""})


if __name__ == "__main__":
    unittest.main()
