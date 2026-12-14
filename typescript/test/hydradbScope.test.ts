import { describe, expect, it } from "vitest";

import { HydraDBStore, ValidationError } from "../src/index.js";

const databaseOf = (store: HydraDBStore): string => (store as unknown as { database: string }).database;

describe("HydraDB tenant scope", () => {
  it("scopes the database name as HydraDB spells it", async () => {
    const stores = [
      new HydraDBStore("bolt://127.0.0.1:1", { tenant: "tenant-a" }),
      new HydraDBStore("bolt://127.0.0.1:1", { database: "hydradb", tenant: "acme", sub_tenant: "team-1" }),
      new HydraDBStore("bolt://127.0.0.1:1", { tenant: "acme", sub_tenant: "" }),
      new HydraDBStore("bolt://127.0.0.1:1", { database: "work" }),
    ];
    expect(stores.map(databaseOf)).toEqual([
      "default.scope1.dGVuYW50LWE._",
      "hydradb.scope1.YWNtZQ.dGVhbS0x",
      "default.scope1.YWNtZQ._",
      "work",
    ]);
    for (const store of stores) await store.close();
  });

  it.each([
    [{ tenant: "" }, "tenant", "HydraDB tenant must be a nonempty string with no control characters"],
    [{ tenant: "a\u0085b" }, "tenant", "HydraDB tenant must be a nonempty string with no control characters"],
    [
      { tenant: "a", sub_tenant: "b\nc" },
      "sub_tenant",
      "HydraDB sub_tenant must be a nonempty string with no control characters",
    ],
    [{ sub_tenant: "team-1" }, "sub_tenant", "HydraDB sub_tenant needs a tenant"],
    [
      { tenant: "x".repeat(200) },
      "tenant",
      "HydraDB scoped database name is 284 bytes, over the 255-byte limit; use a shorter tenant or sub_tenant",
    ],
  ])("refuses %o with the option named", (options, field, message) => {
    let caught: unknown;
    try {
      new HydraDBStore("bolt://127.0.0.1:1", options);
    } catch (exc) {
      caught = exc;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    const err = caught as ValidationError;
    expect([err.code, err.field, err.message]).toEqual(["invalid_argument", field, message]);
  });
});
