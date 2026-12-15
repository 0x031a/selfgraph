import pytest

from selfgraph import HydraDBStore, ValidationError


def test_tenant_scopes_the_database_name_as_hydradb_spells_it():
    assert HydraDBStore("bolt://127.0.0.1:1", tenant="tenant-a")._database == "default.scope1.dGVuYW50LWE._"
    scoped = HydraDBStore("bolt://127.0.0.1:1", database="hydradb", tenant="acme", sub_tenant="team-1")
    assert scoped._database == "hydradb.scope1.YWNtZQ.dGVhbS0x"
    assert HydraDBStore("bolt://127.0.0.1:1", tenant="acme", sub_tenant="")._database == "default.scope1.YWNtZQ._"
    assert HydraDBStore("bolt://127.0.0.1:1", database="work")._database == "work"


@pytest.mark.parametrize(
    ("options", "field", "message"),
    [
        ({"tenant": ""}, "tenant", "HydraDB tenant must be a nonempty string with no control characters"),
        ({"tenant": "a\x85b"}, "tenant", "HydraDB tenant must be a nonempty string with no control characters"),
        (
            {"tenant": "a", "sub_tenant": "b\nc"},
            "sub_tenant",
            "HydraDB sub_tenant must be a nonempty string with no control characters",
        ),
        ({"sub_tenant": "team-1"}, "sub_tenant", "HydraDB sub_tenant needs a tenant"),
        (
            {"tenant": "x" * 200},
            "tenant",
            "HydraDB scoped database name is 284 bytes, over the 255-byte limit; use a shorter tenant or sub_tenant",
        ),
    ],
)
def test_bad_tenant_is_refused_with_the_option_named(options, field, message):
    with pytest.raises(ValidationError) as err:
        HydraDBStore("bolt://127.0.0.1:1", **options)
    assert (err.value.code, err.value.field, str(err.value)) == ("invalid_setting", field, message)


def test_tenant_settings_reach_the_hydradb_store_and_are_ignored_elsewhere():
    from selfgraph.runtime import GraphSettings, _build_store, ignored_settings

    hydradb = GraphSettings(store="hydradb", uri="bolt://127.0.0.1:1", tenant="acme", sub_tenant="team-1")
    assert _build_store(hydradb)._database == "default.scope1.YWNtZQ.dGVhbS0x"
    assert ignored_settings(hydradb) == []
    for store in ("neo4j", "cypher", "memgraph", "falkordb", "postgres", "kuzu", "ladybug", "sqlite"):
        settings = GraphSettings(store=store, tenant="acme", sub_tenant="team-1")
        assert ignored_settings(settings)[-2:] == ["tenant", "sub_tenant"], store
