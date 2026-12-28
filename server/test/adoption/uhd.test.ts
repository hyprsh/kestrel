import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { clip, write } from "../imports/harness.ts";
import { start } from "./harness.ts";

const show = "Breaking Bad (2008)";
const uhdVideo = { width: 3840, height: 2160 };

/** The episodes by S/E, with whether each is wanted in UHD and what state its UHD Version is in. */
async function episodes(h: any, id: number) {
  const { items } = (await h.call("GET", `/titles/${id}/episodes`)).body;
  return Object.fromEntries(
    items
      .filter((e: any) => e.season > 0)
      .map((e: any) => [
        `${e.season}x${e.number}`,
        [e.uhd, e.versions.uhd?.state],
      ]),
  );
}

test("one UHD episode among HD ones does not make the Series want the others in UHD", async () => {
  const h = await start();
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`);
  h.episode(`${show}/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo);
  await h.scan();
  await h.commit();
  const [title] = await h.titles();
  const detail = (await h.call("GET", `/titles/${title.id}`)).body;
  expect(detail.uhd_new_episodes).toBe(false);
  const found = await episodes(h, title.id);
  expect(found["1x2"]).toEqual([true, "filled"]);
  expect(found["1x1"]).toEqual([false, "unmonitored"]);
  expect(detail.versions.hd.coverage.filled).toBe(1);

  // Turned on by episode, then by season, then for what is still to come.
  const one = (
    await h.call("GET", `/titles/${title.id}/episodes`)
  ).body.items.find((e: any) => e.season === 1 && e.number === 1);
  expect(
    (
      await h.call("POST", `/titles/${title.id}/episodes/monitor`, {
        episode_ids: [one.id],
        uhd: true,
      })
    ).status,
  ).toBe(204);
  expect((await episodes(h, title.id))["1x1"]).toEqual([true, "wanted"]);
  expect(
    (await h.call("PATCH", `/titles/${title.id}/seasons/1`, { uhd: false }))
      .status,
  ).toBe(204);
  expect((await episodes(h, title.id))["1x2"]).toEqual([false, "filled"]);
  expect(
    (await h.call("PATCH", `/titles/${title.id}`, { uhd_new_episodes: true }))
      .body.uhd_new_episodes,
  ).toBe(true);
  expect(
    (await h.call("PATCH", `/titles/${title.id}/seasons/1`, {})).status,
  ).toBe(422);
});

test("a Series on disk only in UHD stays wanted in UHD", async () => {
  const h = await start();
  h.episode(`${show}/Breaking.Bad.S01E01.2160p.mkv`, uhdVideo);
  await h.scan();
  await h.commit();
  const [title] = await h.titles();
  expect(
    (await h.call("GET", `/titles/${title.id}`)).body.uhd_new_episodes,
  ).toBe(true);
  expect(
    Object.values(await episodes(h, title.id)).every((e: any) => e[0]),
  ).toBe(true);
});

test("HD and UHD in folders of their own are judged together, and a UHD Version added by hand wants everything", async () => {
  const h = await start();
  h.episode(`${show} [4K]/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo);
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`);
  await h.scan();
  await h.commit();
  const [title] = await h.titles();
  expect((await episodes(h, title.id))["1x1"]).toEqual([false, "unmonitored"]);

  await h.call("DELETE", `/titles/${title.id}/versions/uhd`);
  await h.call("PUT", `/titles/${title.id}/versions/uhd`, {
    profile_key: "4k-primary",
  });
  expect(
    (await h.call("GET", `/titles/${title.id}`)).body.uhd_new_episodes,
  ).toBe(true);
  expect((await episodes(h, title.id))["1x1"][0]).toBe(true);
});

/** Which of season 1 is wanted in UHD, and what a new episode takes. */
async function kept(h: any) {
  const [title] = await h.titles();
  const found = await episodes(h, title.id);
  const detail = (await h.call("GET", `/titles/${title.id}`)).body;
  return {
    on: ["1x1", "1x2", "1x3"].filter((k) => found[k][0]),
    next: detail.uhd_new_episodes,
    id: title.id,
  };
}

test("a 4K file left unticked in another folder is not one that is kept", async () => {
  const h = await start();
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`);
  h.episode(`${show}/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo);
  h.episode(`${show} [4K]/Breaking.Bad.S01E03.2160p.mkv`, uhdVideo);
  await h.scan();
  const row = await h.rowOf("[4K]");
  await h.call("PATCH", `/adoption/rows/${row.id}`, { ticked: false });
  await h.commit();
  expect(await kept(h)).toMatchObject({ on: ["1x2"], next: false });
});

test("HD adopted after the 4K folder was taken as the whole Series decides again", async () => {
  const h = await start();
  const k = join(h.dir, "tv4k");
  mkdirSync(k);
  await h.call("PATCH", "/settings/root-folders", { series: [h.tv, k] });
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`);
  write(
    join(k, `${show}/Breaking.Bad.S01E02.2160p.mkv`),
    clip({ minutes: 47, ...uhdVideo }),
  );
  expect(
    (await h.call("POST", "/adoption/scan", { root_folders: [k] })).status,
  ).toBe(202);
  await h.settled();
  await h.commit();
  expect((await kept(h)).next).toBe(true);
  expect(
    (await h.call("POST", "/adoption/scan", { root_folders: [h.tv] })).status,
  ).toBe(202);
  await h.settled();
  await h.commit();
  expect(await kept(h)).toMatchObject({ on: ["1x2"], next: false });
});

test("a later adoption keeps what was turned off, and a Version adopted anew starts from the files", async () => {
  const h = await start();
  h.episode(`${show}/Breaking.Bad.S01E01.2160p.mkv`, uhdVideo);
  await h.scan();
  await h.commit();
  const { id } = await kept(h);
  await h.call("PATCH", `/titles/${id}/seasons/1`, { uhd: false });
  h.episode(`${show}/Breaking.Bad.S02E01.2160p.mkv`, uhdVideo);
  await h.scan();
  await h.commit();
  expect((await kept(h)).on).toEqual([]);

  await h.call("PATCH", `/titles/${id}`, { uhd_new_episodes: false });
  await h.call("DELETE", `/titles/${id}/versions/uhd`);
  h.episode(`${show}/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo);
  await h.scan();
  await h.commit();
  expect(await kept(h)).toMatchObject({
    on: ["1x1", "1x2", "1x3"],
    next: true,
  });
});
