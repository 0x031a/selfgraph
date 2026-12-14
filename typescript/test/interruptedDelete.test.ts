import { expect, it } from "vitest";
import { NotFoundError, type SelfGraph } from "../src/index.js";
import { L_ENTITY } from "../src/labels.js";
import { bury, nodesById, relationVersions } from "../src/ops.js";
import { countStoreWrites, forEachStore, freshGraphs } from "./helpers.js";

const OPERATIONS: Record<string, (g: SelfGraph) => Promise<unknown>> = {
  entities_delete: (g) => g.entities.delete("person:ann"),
  relations_delete: (g) => g.relations.delete("relation:knows"),
  prune_orphaned: (g) => g.maintenance.prune({ orphaned: true, dry_run: false }),
  dedupe_relations: (g) => g.maintenance.dedupeRelations({ dry_run: false }),
};

async function instant(): Promise<Date> {
  await new Promise((resolve) => setTimeout(resolve, 10));
  const stamp = new Date();
  await new Promise((resolve) => setTimeout(resolve, 10));
  return stamp;
}

await forEachStore("interrupted delete (#1569)", (spec) => {
  const open = freshGraphs(spec, "interrupted-delete");

  const seed = async () => {
    const g = open();
    for (const [name, type] of [
      ["Ann", "Person"],
      ["Bob", "Person"],
      ["Acme", "Company"],
      ["Old", "Temp"],
      ["Older", "Temp"],
    ] as const) {
      await g.entities.create(name, type);
    }
    await g.relations.create("person:ann", "WORKS_AT", "company:acme", { id: "relation:works" });
    await g.relations.create("person:ann", "KNOWS", "person:bob", { id: "relation:knows" });
    for (const id of ["relation:x1", "relation:x2"]) {
      await g.relations.create("person:bob", "KNOWS", "company:acme", { id });
    }
    return g;
  };

  const outcome = async (g: SelfGraph, since: Date) => {
    const d = await g.diff(since, await instant());
    return [
      d.entities_deleted.map((t) => t.id).sort(),
      d.relations_deleted.map((t) => t.id).sort(),
      d.relations_added.map((r) => [r.id, r.revision]).sort(),
    ];
  };

  it.runIf(!spec.transactional)(
    "records a delete cut off at any write once after a retry",
    async () => {
      for (const [name, operation] of Object.entries(OPERATIONS)) {
        const clean = await seed();
        const since = await instant();
        const writes = await countStoreWrites(clean, null, async () => void (await operation(clean)));
        const whole = await outcome(clean, since);
        expect(whole[0]!.length + whole[1]!.length).toBeGreaterThan(0);
        for (let cut = 0; cut < writes.length; cut++) {
          const g = await seed();
          const start = await instant();
          await countStoreWrites(g, cut, async () => {
            await expect(operation(g)).rejects.toThrow("connection lost");
          });
          await operation(g).catch((err: unknown) => {
            if (!(err instanceof NotFoundError)) throw err;
          });
          expect(await outcome(g, start), `${name} cut at write ${cut}: ${writes[cut]}`).toEqual(whole);
        }
      }
    },
    120_000,
  );
  it("retains updates and certifications after a pending deletion", async () => {
    const g = await seed();
    const since = await instant();
    const entity = (await nodesById(g.store, g.namespace, L_ENTITY, ["person:ann"])).get("person:ann")!;
    await bury(g.store, g.namespace, "delete", [entity], []);
    await g.entities.update("person:ann", { properties: { note: "updated" } });
    expect((await g.diff(since, await instant())).entities_deleted).toHaveLength(0);
    await g.entities.delete("person:ann");
    expect((await g.diff(since, await instant())).entities_deleted.map((t) => t.id)).toEqual(["person:ann"]);

    const h = await seed();
    const start = await instant();
    const history = (await relationVersions(h.store, h.namespace, ["relation:knows"])).get("relation:knows")!;
    await bury(h.store, h.namespace, "delete", [], [history[history.length - 1]!], undefined, history);
    await h.relations.update("relation:knows", { set_properties: { note: "updated" } });
    await h.relations.certify("relation:knows", { by: "reviewer" });
    const before = await h.diff(start, await instant());
    expect(before.relations_deleted).toHaveLength(0);
    expect(before.relations_certified.some((r) => r.certifications.length > 0)).toBe(true);
    await h.relations.delete("relation:knows");
    const after = await h.diff(start, await instant());
    expect(after.relations_deleted.map((t) => t.id)).toEqual(["relation:knows"]);
    expect(after.relations_certified.some((r) => r.certifications.length > 0)).toBe(true);
    expect(after.relations_revised.filter((r) => r.id === "relation:knows")).toHaveLength(1);
  });
});
