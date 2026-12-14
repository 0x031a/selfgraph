from contextlib import suppress

import pytest
from helpers import AUTO_COMMIT, create_entities, cut_store_write, fresh_graph, instant, run

from selfgraph import NotFoundError


def _graph():
    g = fresh_graph("interrupted-delete")
    create_entities(g, "Person:Ann", "Person:Bob", "Company:Acme", "Temp:Old", "Temp:Older")
    run(g.relations.create("person:ann", "WORKS_AT", "company:acme", id="relation:works"))
    run(g.relations.create("person:ann", "KNOWS", "person:bob", id="relation:knows"))
    for rid in ("relation:x1", "relation:x2"):
        run(g.relations.create("person:bob", "KNOWS", "company:acme", id=rid))
    return g


OPERATIONS = {
    "entities_delete": lambda g: g.entities.delete("person:ann"),
    "relations_delete": lambda g: g.relations.delete("relation:knows"),
    "prune_orphaned": lambda g: g.maintenance.prune(orphaned=True, dry_run=False),
    "dedupe_relations": lambda g: g.maintenance.dedupe_relations(dry_run=False),
}


def _outcome(g, since):
    d = run(g.diff(since, instant()))
    return (
        sorted(t.id for t in d.entities_deleted),
        sorted(t.id for t in d.relations_deleted),
        sorted((r.id, r.revision) for r in d.relations_added),
    )


@pytest.mark.skipif(not AUTO_COMMIT, reason="only an auto-commit store keeps the writes before a cut")
@pytest.mark.parametrize("name", sorted(OPERATIONS))
def test_1569_a_delete_cut_off_at_any_write_is_recorded_once_after_a_retry(name, monkeypatch):
    operation = OPERATIONS[name]
    g = _graph()
    since = instant()
    with cut_store_write(g, monkeypatch) as writes:
        run(operation(g))
    clean = _outcome(g, since)
    assert any(clean[:2])
    for cut in range(len(writes)):
        g = _graph()
        since = instant()
        with cut_store_write(g, monkeypatch, cut), pytest.raises(ConnectionError):
            run(operation(g))
        with suppress(NotFoundError):
            run(operation(g))
        assert _outcome(g, since) == clean, f"{name} cut at write {cut}: {writes[cut]}"


def test_1569_pending_delete_keeps_entity_updates_and_relation_certifications():
    from selfgraph import _ops
    from selfgraph._serde import L_ENTITY

    g = _graph()
    ns = g.namespace
    since = instant()
    entity = run(_ops._nodes_by_id(g.store, ns, L_ENTITY, ["person:ann"]))["person:ann"]
    run(_ops.bury(g.store, ns, "delete", [entity], []))
    run(g.entities.update("person:ann", properties={"note": "updated"}))
    assert not run(g.diff(since, instant())).entities_deleted
    run(g.entities.delete("person:ann"))
    assert [t.id for t in run(g.diff(since, instant())).entities_deleted] == ["person:ann"]

    g = _graph()
    ns = g.namespace
    since = instant()
    history = run(_ops._relation_versions(g.store, ns, ["relation:knows"]))["relation:knows"]
    run(_ops.bury(g.store, ns, "delete", [], [history[-1]], history=history))
    run(g.relations.update("relation:knows", set_properties={"note": "updated"}))
    run(g.relations.certify("relation:knows", by="reviewer"))
    before = run(g.diff(since, instant()))
    assert not before.relations_deleted
    assert any(r.certifications for r in before.relations_certified)
    run(g.relations.delete("relation:knows"))
    after = run(g.diff(since, instant()))
    assert [t.id for t in after.relations_deleted] == ["relation:knows"]
    assert any(r.certifications for r in after.relations_certified)
    assert len([r for r in after.relations_revised if r.id == "relation:knows"]) == 1
