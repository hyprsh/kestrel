// The parts of the recorders (testdata/README.md) that need no Radarr or Sonarr.
import { expect, test } from "bun:test";
import { readCases } from "../../scripts/record-fixtures.ts";
import { corpus } from "../../scripts/record-parse.ts";
import { read } from "./fixtures.ts";

const args = (list: string) =>
  readCases(`[TestCase(${list})]\npublic void a_test(string x) { }`)[0]!.args;

test("rows go to the method below them, with its case sources last", () => {
  const source = String.raw`
    [TestFixture]
    public class SomeFixture : CoreTest
    {
        public static object[] Sources =
        {
            new object[] { "SD TV", QualitySource.TV, new[] { 1, 2 } },
            new object[] { "SD DVD", QualitySource.DVD, null },
        };

        // [TestCase("commented out")]
        /*[Test, TestCaseSource("Gone")]
        public void gone(string x) { }*/
        [TestCase("a // b", 1)] // why
        [TestCase("c", -2, Description = "about c")]
        public void first(string x, int y)
        {
            Call("[TestCase(1)]", '"');
        }

        [Test]
        public void no_rows() { }

        [TestCase("d")]
        [Test, TestCaseSource(nameof(Sources))]
        [TestCaseSource("Sources")]
        public static void second(string x) { }
    }`;
  const rows = [
    ["SD TV", { ident: "QualitySource.TV" }, [1, 2]],
    ["SD DVD", { ident: "QualitySource.DVD" }, null],
  ];
  expect(readCases(source)).toEqual([
    { method: "first", args: ["a // b", 1] },
    { method: "first", args: ["c", -2], description: "about c" },
    { method: "second", args: ["d"] },
    ...[...rows, ...rows].map((args) => ({ method: "second", args })),
  ]);
});

test("C# values become JSON", () => {
  expect(args(String.raw`"q\"\\\t\u00EB\ud83d\ude00", @"C:\a ""b"""`)).toEqual([
    'q"\\\të😀',
    'C:\\a "b"',
  ]);
  expect(args("true, false, null, 1.5, new string[0], new[] { 1, }")).toEqual([
    true,
    false,
    null,
    1.5,
    [],
    [1],
  ]);
  expect(args(String.raw`@"C:\x".AsOsAgnostic(), 1`)).toEqual(["C:\\x", 1]);
});

test("what it cannot read is an error, not a wrong row", () => {
  for (const list of [
    '"a" + "b"',
    '"""raw"""',
    '$"{x}"',
    '"\\x41"',
    "(int)1",
    "typeof(string)",
    "1.0f",
    'new DateTime(1), "a"',
    '"open',
  ])
    expect(() => args(list), list).toThrow();
  expect(() => readCases("[TestCaseSource(nameof(No))] void a() {}")).toThrow();
  expect(() => readCases('[TestCase("a")] public Task a() {}')).toThrow();
});

test.each(["radarr", "sonarr"] as const)(
  "%s was asked about every name in its fixtures",
  async (app) => {
    const { cases } = await read(`golden/${app}-parse.json`);
    expect(await corpus(app)).toEqual(cases.map((c: any) => c.title));
  },
);
