import { expect, it } from "vitest";
import { NotFoundError, type SelfGraph } from "../src/index.js";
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
});
