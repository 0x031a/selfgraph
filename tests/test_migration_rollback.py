import asyncio

import pytest

from selfgraph import SelfGraph, ValidationError
from selfgraph.runtime import _copy_graph
from selfgraph.stores.sqlite import SQLiteStore


@pytest.mark.parametrize("names", [("b",), ("a", "b")])
def test_migration_preserves_concurrent_writes(tmp_path, names):
    """Refuse an occupied target and undo only the import in any earlier namespace."""
    source = str(tmp_path / "source.sqlite")
    target = str(tmp_path / "target.sqlite")

    async def create(path, ns, name):
        async with SelfGraph(SQLiteStore(path), namespace=ns) as graph:
            await graph.entities.create(name, "Person")

    async def run():
        for ns in names:
            await create(source, ns, "Imported")
        reader = SQLiteStore(source)
        original = reader.match_nodes

        async def during_export(ns, *args, **kwargs):
            if ns == "b":
                reader.match_nodes = original
                for name in names:
                    async with SelfGraph(SQLiteStore(target), namespace=name) as other:
                        before = [entity.name for entity in (await other.entities.list()).items]
                        assert before == (["Imported"] if name == "a" else [])
                        await other.entities.create("Independent", "Person")
            return await original(ns, *args, **kwargs)

        reader.match_nodes = during_export
        with pytest.raises(ValidationError, match="already holds data"):
            await _copy_graph(reader, SQLiteStore(target), target, "hint", shared=True)

        for ns in names:
            async with SelfGraph(SQLiteStore(target), namespace=ns) as graph:
                assert [entity.name for entity in (await graph.entities.list()).items] == ["Independent"]

    asyncio.run(run())
