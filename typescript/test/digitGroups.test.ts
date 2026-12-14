import { expect, it } from "vitest";

import { checkCitations } from "../src/index.js";
import { answerability } from "../src/retrieval.js";

const SEPARATE = [
  ["The deal closed on 2021-03-05 [1].", "The deal closed on 2021-05-03."],
  ["The deal closed on 3/5/2021 [1].", "The deal closed on 5/3/2021."],
  ["Call 555-1234 [1].", "Call 1234-555."],
  ["The meeting starts at 10:30 [1].", "The meeting starts at 30:10."],
  ["The deal closed on 2021-03-05 [1].", "The deal closed on 2021/03/05."],
] as const;
const MERGE = [
  ["The deal closed on 2021-03-05 [1].", "The deal closed on 2021-03-05."],
  ["Call 555-1234 [1].", "Call 555-1234 after noon."],
  ["The meeting starts at 10:30 [1].", "The meeting starts at 10:30-11:30 on Friday."],
  ["The deal closed on 2021-03-05 [1].", "The deal closed on 2021-03-05-14."],
] as const;

it.each(SEPARATE)("1528 check_citations rejects %s against %s", (answer, record) => {
  const report = checkCitations(answer, [{ n: 1, text: record }]);
  expect(report.ok).toBe(false);
  expect(report.unsupported).toHaveLength(1);
});

it("1528 check_citations accepts the same digit groups and rejects the changed ones", () => {
  const verdict = ([answer, record]: readonly [string, string]) => checkCitations(answer, [{ n: 1, text: record }]).ok;
  expect(MERGE.map(verdict)).toEqual(MERGE.map(() => true));
  expect(SEPARATE.map(verdict)).toEqual(SEPARATE.map(() => false));
});

const event = (name: string) => ({
  warnings: [],
  id: "event:one",
  type: "Event",
  name,
  aliases: [],
  external_ids: {},
  properties: {},
  source_count: 0,
  created_at: new Date("2026-01-01T00:00:00Z"),
  updated_at: new Date("2026-01-01T00:00:00Z"),
  outcome: null,
  relevance: null,
  relevance_at: null,
  placeholder: false,
});

it("1528 check_answerable keeps a digit group in order", () => {
  const rows = [
    ["Closing 2021-05-03", "2021-03-05", "missing"],
    ["Closing 2021-05-03", "2021-05-03", "entity"],
    ["Hearing 10:30-11:30", "30:10", "missing"],
    ["Hearing 10:30-11:30", "10:30", "entity"],
    ["Call 1234-555", "555-1234", "missing"],
  ] as const;
  const statuses = rows.map(
    ([name, term]) => answerability("when", [term], [event(name)], [], [], null, 3).terms[0]!.status,
  );
  expect(statuses).toEqual(rows.map(([, , status]) => status));
});
