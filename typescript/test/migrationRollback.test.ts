import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyGraph } from "../src/cli.js";
import { SelfGraph, SQLiteStore } from "../src/index.js";
import { tempDir } from "./helpers.js";

const sqlite = process.getBuiltinModule?.("node:sqlite");

/** Seed one namespace in the migration source. */
async function create(path: string, namespace: string, name: string): Promise<void> {
  const graph = new SelfGraph(new SQLiteStore(path), { namespace });
  try {
    await graph.entities.create(name, "Person");
  } finally {
    await graph.close();
  }
}

describe.skipIf(!sqlite)("migration rollback", () => {
  for (const names of [["b"], ["a", "b"]]) {
    const dir = tempDir("selfgraph-rollback-");
    it(`preserves concurrent writes across ${names.length} namespace(s)`, async () => {
      const source = join(dir, "source.sqlite");
      const target = join(dir, "target.sqlite");
      for (const ns of names) await create(source, ns, "Imported");
      const reader = new SQLiteStore(source);
      const original = reader.matchNodes.bind(reader);
      reader.matchNodes = async (ns, label, options) => {
        if (ns === "b") {
          reader.matchNodes = original;
          for (const namespace of names) {
            const other = new SelfGraph(new SQLiteStore(target), { namespace });
            try {
              const before = (await other.entities.list()).items.map((entity) => entity.name);
              expect(before).toEqual(namespace === "a" ? ["Imported"] : []);
              await other.entities.create("Independent", "Person");
            } finally {
              await other.close();
            }
          }
        }
        return original(ns, label, options);
      };
      await expect(copyGraph(reader, new SQLiteStore(target), target, "hint", undefined, true)).rejects.toThrow(
        "already holds data",
      );
      for (const namespace of names) {
        const graph = new SelfGraph(new SQLiteStore(target), { namespace });
        try {
          expect((await graph.entities.list()).items.map((entity) => entity.name)).toEqual(["Independent"]);
        } finally {
          await graph.close();
        }
      }
    });
  }
});
