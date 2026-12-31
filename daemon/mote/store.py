import json
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Key = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9/_-]{0,119}$")]
Short = Annotated[str, Field(max_length=240)]


class Params(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Search(Params):
    query: Annotated[str, Field(max_length=500)] = ""
    scope: Annotated[str, Field(max_length=120)] = ""
    limit: Annotated[int, Field(ge=1, le=50)] = 12
    offset: Annotated[int, Field(ge=0, le=100000)] = 0
    archived: bool = False


class Read(Params):
    id: Key
    offset: Annotated[int, Field(ge=0)] = 0
    max_chars: Annotated[int, Field(ge=1, le=16000)] = 4000


class Write(Params):
    id: Key
    title: Annotated[str, Field(min_length=1, max_length=160)]
    summary: Short
    body: Annotated[str, Field(max_length=100000)]
    version: Annotated[int, Field(ge=0)] = 0
    kind: Literal["note", "decision", "fact", "task"] = "note"
    tags: Annotated[list[Annotated[str, Field(min_length=1, max_length=40)]], Field(max_length=12)] = []
    source: Annotated[str, Field(max_length=500)] = ""


class Archive(Params):
    id: Key
    version: Annotated[int, Field(ge=1)]
    archived: bool = True


class Context(Params):
    query: Annotated[str, Field(max_length=500)] = ""
    scope: Annotated[str, Field(max_length=120)] = ""
    token_budget: Annotated[int, Field(ge=128, le=16000)] = 2000


MODELS = {"search": Search, "read": Read, "write": Write, "archive": Archive, "context": Context, "status": Params}


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class Store:
    def __init__(self, path: Path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA busy_timeout=5000")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL,
                body TEXT NOT NULL, kind TEXT NOT NULL, tags TEXT NOT NULL,
                source TEXT NOT NULL, version INTEGER NOT NULL,
                archived INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
                id UNINDEXED, title, summary, body, tags, tokenize='unicode61'
            );
            CREATE TRIGGER IF NOT EXISTS memory_insert AFTER INSERT ON memories BEGIN
                INSERT INTO memory_fts(rowid,id,title,summary,body,tags)
                VALUES(new.rowid,new.id,new.title,new.summary,new.body,new.tags);
            END;
            CREATE TRIGGER IF NOT EXISTS memory_update AFTER UPDATE ON memories BEGIN
                DELETE FROM memory_fts WHERE rowid=old.rowid;
                INSERT INTO memory_fts(rowid,id,title,summary,body,tags)
                VALUES(new.rowid,new.id,new.title,new.summary,new.body,new.tags);
            END;
        """)

    def close(self):
        self.db.close()

    def call(self, method: str, params: dict):
        if method not in MODELS:
            raise ValueError("unknown method")
        return getattr(self, method)(MODELS[method].model_validate(params))

    def _get(self, id):
        row = self.db.execute("SELECT * FROM memories WHERE id=?", (id,)).fetchone()
        if row is None:
            raise ValueError("memory not found")
        return dict(row)

    def search(self, p: Search):
        words = re.findall(r"\w+", p.query, flags=re.UNICODE)[:32]
        args: list = [int(p.archived)]
        # instr is a literal prefix comparison: scopes never interpret SQL wildcards.
        where = "m.archived=?"
        if p.scope:
            where += " AND instr(m.id,?)=1"
            args.append(p.scope)
        source = "memories m"
        order = "m.updated_at DESC,m.id"
        if words:
            source += " JOIN memory_fts ON memory_fts.rowid=m.rowid"
            where += " AND memory_fts MATCH ?"
            args.append(" AND ".join('"' + word + '"' for word in words))
            order = "bm25(memory_fts,0,4,3,1,2),m.id"
        rows = self.db.execute(
            f"SELECT m.id,m.title,m.summary,m.kind,m.tags,m.version,m.updated_at "
            f"FROM {source} WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?",
            [*args, p.limit + 1, p.offset],
        ).fetchall()
        items = [dict(row) for row in rows[:p.limit]]
        for item in items:
            item["tags"] = json.loads(item["tags"])
        return {"items": items, "next_offset": p.offset + p.limit if len(rows) > p.limit else None}

    def read(self, p: Read):
        item = self._get(p.id)
        body = item["body"]
        item["body"] = body[p.offset:p.offset + p.max_chars]
        item["tags"] = json.loads(item["tags"])
        item["archived"] = bool(item["archived"])
        item["offset"] = p.offset
        item["next_offset"] = p.offset + p.max_chars if p.offset + p.max_chars < len(body) else None
        item["total_chars"] = len(body)
        return item

    def write(self, p: Write):
        if not p.title.strip() or not p.summary.strip():
            raise ValueError("title and summary must not be blank")
        now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            old = self.db.execute("SELECT version FROM memories WHERE id=?", (p.id,)).fetchone()
            current = old[0] if old else 0
            if p.version != current:
                raise ValueError(f"version conflict: expected {current}; read before retrying")
            self.db.execute("""
                INSERT INTO memories(id,title,summary,body,kind,tags,source,version,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                title=excluded.title,summary=excluded.summary,body=excluded.body,
                kind=excluded.kind,tags=excluded.tags,source=excluded.source,
                version=excluded.version,updated_at=excluded.updated_at
            """, (p.id, p.title.strip(), p.summary.strip(), p.body, p.kind,
                  compact(sorted(set(p.tags))), p.source, current + 1, now))
        return {"id": p.id, "version": current + 1}

    def archive(self, p: Archive):
        with self.db:
            result = self.db.execute(
                "UPDATE memories SET archived=?,version=version+1,updated_at=? WHERE id=? AND version=?",
                (int(p.archived), datetime.now(timezone.utc).isoformat(), p.id, p.version),
            )
            if not result.rowcount:
                raise ValueError("missing memory or version conflict; read before retrying")
        return {"id": p.id, "version": p.version + 1, "archived": p.archived}

    def context(self, p: Context):
        candidates = self.search(Search(query=p.query, scope=p.scope, limit=50))["items"]
        result = {"memories": [], "omitted": len(candidates)}
        for item in candidates:
            entry = {key: item[key] for key in ("id", "version", "summary")}
            result["memories"].append(entry)
            result["omitted"] -= 1
            # UTF-8 bytes bound byte-level tokenizer counts, including the JSON envelope.
            if len(compact(result).encode("utf-8")) > p.token_budget:
                result["memories"].pop()
                result["omitted"] += 1
        return result

    def status(self, _):
        counts = dict(self.db.execute("SELECT archived,count(*) FROM memories GROUP BY archived").fetchall())
        return {"active": counts.get(0, 0), "archived": counts.get(1, 0), "api_version": 1}
