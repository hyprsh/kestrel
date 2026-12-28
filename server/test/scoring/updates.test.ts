import { describe, expect, test } from "bun:test";
import { withTrigger } from "../../src/history/trigger.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import type {
  Commit,
  Ref,
  TrashFiles,
  TrashSource,
} from "../../src/scoring/github.ts";
import { createUpdates, type UpdatesDeps } from "../../src/scoring/updates.ts";
import { asPerson, setup } from "../profiles/setup.ts";
import { Fake, titleSpec } from "./fake.ts";

const day = 24 * 3_600_000;
const at = (n: number) => `2026-10-0${n}T09:00:00Z`;

const fake = (score = 100) =>
  new Fake()
    .cf("radarr", "x", "X", { default: score }, titleSpec("x265"))
    .profile("radarr", "hd-bluray-web", "hd", { X: "x" });
const textsOf = (f: Fake): TrashFiles =>
  Object.fromEntries(
    Object.entries(f.complete()).map(([path, json]) => [
      path,
      JSON.stringify(json),
    ]),
  );
const bundle = (commit: string, n: number, f = fake()) => ({
  snapshot: f.load(commit, at(n)),
  files: () => textsOf(f),
});

class Source implements TrashSource {
  ref: Ref = { commit: "aaaaaaaaaa", committedAt: at(1) };
  files: TrashFiles = textsOf(fake());
  reasons: Commit[] | Error = [];
  down = false;
  cut = false;
  downloads = 0;
  async latest() {
    if (this.down) throw new Error("offline");
    return this.ref;
  }
  async download() {
    this.downloads++;
    if (this.cut) throw new Error("connection reset");
    return this.files;
  }
  async commits() {
    if (this.reasons instanceof Error) throw this.reasons;
    return this.reasons;
  }
  publish(commit: string, f: Fake) {
    this.ref = { commit, committedAt: at(2) };
    this.files = textsOf(f);
  }
}

function env(options: Partial<UpdatesDeps> = {}) {
  const { store, history, profiles } = setup();
  asPerson(() => profiles.setDefaults({ movie: { hd: "hd-primary" } }));
  const source = new Source();
  let time = 10 * day;
  let kicks = 0;
  const deps: UpdatesDeps = {
    store,
    history,
    source,
    used: () => profiles.used(),
    kick: () => kicks++,
    bundled: bundle("aaaaaaaaaa", 1),
    now: () => time,
    ...options,
  };
  const start = (more: Partial<UpdatesDeps> = {}) =>
    createUpdates({ ...deps, ...more });
  const updates = start();
  let outcome = "";
  const pass = async (u = updates) => {
    outcome = "";
    await u.loop.run({
      signal: new AbortController().signal,
      progress: () => {},
      outcome: (kind) => (outcome = kind),
    });
    return outcome;
  };
  const log = () => history.list().filter((e) => e.kind.startsWith("trash"));
  // Profiles as the server has them: resolved under whatever set is active
  const current = () =>
    createProfiles({ store, history, snapshot: updates.current });
  const changes = () =>
    history
      .list()
      .flatMap((e) =>
        e.kind === "settings_changed" && e.message.includes("trash")
          ? [e.message]
          : [],
      );
  return {
    changes,
    source,
    updates,
    start,
    pass,
    log,
    outcome: () => outcome,
    later: (ms: number) => (time += ms),
    kicks: () => kicks,
    profiles: current,
  };
}

describe("the daily check", () => {
  test("runs once a day, and does not download the same commit", async () => {
    const e = env();
    expect(await e.pass()).toBe("up_to_date");
    expect(await e.pass()).toBe("");
    e.later(day);
    expect(await e.pass()).toBe("up_to_date");
    expect(e.source.downloads).toBe(0);
    expect(e.log()).toEqual([]);
  });

  test("is on unless switched off", async () => {
    const e = env();
    expect(e.updates.status().autoUpdate).toBe(true);
    asPerson(() => e.updates.setAutoUpdate(false));
    expect([await e.pass(), e.updates.loop.disabledBy()]).toEqual([
      "",
      "trash_auto_update",
    ]);
  });

  test("takes a newer set and logs what changed, with the reasons", async () => {
    const e = env();
    e.source.publish("bbbbbbbbbb", fake(200));
    e.source.reasons = [{ sha: "bbbbbbbbbb", message: "raise X" }];
    expect(await e.pass()).toBe("updated");
    expect(e.updates.current().commit).toBe("bbbbbbbbbb");
    const [entry] = e.log();
    expect(entry!.message).toBe("TRaSH update aaaaaaa → bbbbbbb: 1 changed");
    expect(entry!.trigger.kind).toBe("job");
    expect(entry!.data).toMatchObject({
      changes: [
        {
          text: "X: 100 → 200 in HD, HD Original, Any and Any Original",
          commits: ["bbbbbbbbbb"],
        },
      ],
    });
  });

  test("is logged without reasons when GitHub cannot say them", async () => {
    const e = env();
    e.source.publish("bbbbbbbbbb", fake(200));
    e.source.reasons = new Error("rate limited");
    await e.pass();
    expect(e.log()[0]!.data).toMatchObject({ reasons_unavailable: true });
  });
});

describe("a set that cannot be used", () => {
  const broken = async (files: (e: ReturnType<typeof env>) => void) => {
    const e = env();
    e.source.publish("bbbbbbbbbb", fake());
    files(e);
    await expect(e.pass()).rejects.toThrow();
    expect([e.outcome(), e.updates.current().commit]).toEqual([
      "rejected",
      "aaaaaaaaaa",
    ]);
    expect(e.log()[0]).toMatchObject({
      kind: "trash_rejected",
      data: { commit: "bbbbbbbbbb" },
    });
    // and a restart does not take it either
    expect(e.start().current().commit).toBe("aaaaaaaaaa");
  };

  test("does not load", () =>
    broken((e) => (e.source.files["radarr/cf/x.json"] = "{")));

  test("has no TRaSH profile for a Profile in use", () =>
    broken(
      (e) =>
        delete e.source.files["radarr/quality-profiles/hd-bluray-web.json"],
    ));
});

test("an unreachable TRaSH changes nothing and is asked again at the next pass", async () => {
  const e = env();
  e.source.down = true;
  await expect(e.pass()).rejects.toThrow("unreachable");
  expect([e.outcome(), e.updates.status().checkedAt]).toEqual([
    "unreachable",
    null,
  ]);
  e.source.down = false;
  expect(await e.pass()).toBe("up_to_date");
});

test("a download that fails is tried again at the next pass", async () => {
  const e = env();
  e.source.publish("bbbbbbbbbb", fake(200));
  e.source.cut = true;
  await expect(e.pass()).rejects.toThrow("unreachable");
  e.source.cut = false;
  expect(await e.pass()).toBe("updated");
});

test("a set that takes away the TRaSH profile of an unused Profile is taken, and that Profile cannot then be used", async () => {
  const e = env();
  const without = (score: number) => {
    const files = textsOf(fake(score));
    delete files["radarr/quality-profiles/uhd-bluray-web.json"];
    return files;
  };
  e.source.publish("bbbbbbbbbb", fake());
  e.source.files = without(100);
  expect(await e.pass()).toBe("updated");
  expect(() =>
    e.profiles().setDefaults({ movie: { uhd: "4k-primary" } }),
  ).toThrow("does not apply");
  // and it holds no later set back
  e.source.ref = { commit: "cccccccccc", committedAt: at(3) };
  e.source.files = without(300);
  e.later(day);
  expect(await e.pass()).toBe("updated");
});

test("switching the daily check is logged once", () => {
  const e = env();
  asPerson(() => {
    e.updates.setAutoUpdate(false);
    e.updates.setAutoUpdate(false);
  });
  expect(e.changes()).toEqual(["Settings changed: trash.auto_update"]);
});

test('"Update from TRaSH" runs whatever the switch says, once, in the name of who asked', async () => {
  const e = env();
  asPerson(() => e.updates.setAutoUpdate(false));
  e.source.publish("bbbbbbbbbb", fake(200));
  withTrigger({ kind: "person", actor: "admin", via: "updateTrash" }, () => {
    e.updates.requestUpdate();
    e.updates.requestUpdate();
  });
  expect(e.kicks()).toBe(1);
  expect(await e.pass()).toBe("updated");
  expect(e.log()[0]!.trigger.actor).toBe("admin");
});

describe("at startup", () => {
  test("the newer of the kept and the bundled set is used", async () => {
    const e = env();
    e.source.publish("bbbbbbbbbb", fake(200));
    await e.pass();
    expect(e.start().current().commit).toBe("bbbbbbbbbb");
    expect(e.start({ bundled: bundle("cccccccccc", 3) }).current().commit).toBe(
      "cccccccccc",
    );
  });

  test("a newer bundled set is logged as an update, once", async () => {
    const e = env();
    e.source.ref = { commit: "cccccccccc", committedAt: at(3) };
    const next = e.start({ bundled: bundle("cccccccccc", 3, fake(300)) });
    await e.pass(next);
    await e.pass(next);
    expect(e.log().map((entry) => [entry.trigger.kind, entry.message])).toEqual(
      [["startup", "TRaSH update aaaaaaa → ccccccc: 1 changed"]],
    );
  });

  test("the first start logs nothing", async () => {
    const e = env();
    await e.pass();
    expect(e.log()).toEqual([]);
  });
});
