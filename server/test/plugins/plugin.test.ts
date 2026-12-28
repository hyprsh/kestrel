import { expect, test } from "bun:test";
import {
  checkConfig,
  createRegistry,
  type Field,
  type Manifest,
  type Plugin,
  withDefaults,
} from "../../src/plugins/plugin.ts";

const fields: Field[] = [
  { key: "url", label: "URL", type: "url", required: true },
  { key: "on", label: "On", type: "bool", default: true },
  {
    key: "mode",
    label: "Mode",
    type: "select",
    options: [{ value: "a", label: "A" }],
  },
];
const manifest: Manifest = {
  id: "x",
  name: "X",
  contract: "indexer.v1",
  version: "1",
  fields,
};
const plugin = (change: Partial<Manifest> = {}): Plugin => ({
  manifest: { ...manifest, ...change },
  test: async () => ({ message: "" }),
});
const wrong = (config: Record<string, unknown>) =>
  checkConfig(manifest, withDefaults(manifest, config)).map(
    (p) => `${p.field} ${p.code}`,
  );

test("checks each type of field", () => {
  expect(
    wrong({ url: "https://indexer.example", on: false, mode: "a" }),
  ).toEqual([]);
  expect(wrong({ url: "ftp://indexer.example", on: "yes", mode: "b" })).toEqual(
    ["url invalid", "on invalid", "mode invalid"],
  );
  expect(wrong({ url: "http://" })).toEqual(["url invalid"]);
});

test("refuses a broken manifest", () => {
  const url = fields[0]!;
  for (const broken of [
    [plugin(), plugin()],
    [plugin({ fields: [url, url] })],
    [plugin({ fields: [{ ...url, key: "" }] })],
    [plugin({ fields: [{ ...fields[1]!, default: "yes" }] })],
  ]) {
    expect(() => createRegistry(broken)).toThrow();
  }
  expect(createRegistry([plugin()]).get("x")).toBeDefined();
});
