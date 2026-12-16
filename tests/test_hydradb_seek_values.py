import asyncio
import json
from unittest.mock import AsyncMock

from selfgraph import HydraDBStore
from selfgraph.models import CypherResult


def _row(id: str, ob: str) -> dict:
    return {"doc": json.dumps({"id": id, "ns": "seek"}), "stored_id": id, "stored_ns": "seek", "__ob": ob}


def test_a_value_list_sends_each_distinct_value_once_keeping_one_and_true_apart(monkeypatch):
    async def go():
        store = HydraDBStore("bolt://127.0.0.1:1", auth=("neo4j", "unused"))
        execute = AsyncMock(return_value=CypherResult())
        monkeypatch.setattr(store, "_exec", execute)
        try:
            await store.match_nodes("seek", "Source", any_of={"flag": [1, True, 1, True]})
        finally:
            await store.close()
        sent = [value for call in execute.await_args_list for value in call.args[1]["in0"]]
        assert [(type(value).__name__, value) for value in sent] == [("int", 1), ("bool", True)]
        assert all("n.`flag` IN $in0" in call.args[0] for call in execute.await_args_list)

    asyncio.run(go())


def test_a_node_more_than_one_chunk_returns_is_read_once(monkeypatch):
    async def go():
        store = HydraDBStore("bolt://127.0.0.1:1", auth=("neo4j", "unused"))
        rows = [_row("x:b", "x:b"), _row("x:a", "x:a")]
        execute = AsyncMock(return_value=CypherResult(rows=rows))
        monkeypatch.setattr(store, "_exec", execute)
        try:
            found = await store.match_nodes("seek", "Source", any_of={"flag": list(range(9))})
        finally:
            await store.close()
        assert [doc["id"] for doc in found] == ["x:a", "x:b"]
        assert [call.args[1]["in0"] for call in execute.await_args_list] == [list(range(8)), [8]]

    asyncio.run(go())
