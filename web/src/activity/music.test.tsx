// Albums in Activity and on Home: their Grabs stand among the others.
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import {
  blockedEntry,
  fakeGrabs,
  fakeSteps,
  grabEntry,
  stepsOf,
} from "../test/grabs";
import { fakeQueue, queueItem } from "../test/queue";
import { server } from "../test/server";
import { settingsDefaults, settingsHandlers } from "../test/settings";

const NOW = new Date(2026, 9, 22, 12, 0, 0);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});
const ago = (min: number) =>
  new Date(NOW.getTime() - min * 60_000).toISOString();

const name = "The Examples – Paper Boats";
/** What the Grab of an Album has in place of a Title's. */
const ofAlbum = {
  album: { id: 3, artist: "The Examples", title: "Paper Boats" },
  title_id: null,
  version_id: null,
  title: "",
  year: null,
  kind: "music" as const,
  slot: null,
  score: 0,
  release_name: "The.Examples-Paper.Boats-FLAC-GRP",
};
const stalled = (reason: string) => ({
  reason,
  since: ago(20),
  next_at: ago(-5),
});

function music(on: boolean) {
  const defaults = settingsDefaults();
  server.use(
    ...settingsHandlers(
      {
        ...defaults,
        "root-folders": {
          ...defaults["root-folders"],
          music: on ? ["/data/music"] : [],
        },
      },
      () => {},
    ),
  );
}

function open(path: string) {
  history.replaceState(null, "", path);
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
}
const section = (title: string) => screen.findByRole("region", { name: title });

describe("an Album in Activity", () => {
  it("has its cover while it downloads and opens its page", async () => {
    music(true);
    fakeQueue([queueItem(ofAlbum)]);
    open("/activity");
    const row = within(await section("In progress")).getByRole("listitem");
    expect(row).toHaveTextContent(name);
    await waitFor(() =>
      expect(row.querySelector("img")?.src).toContain("/music/albums/3/cover"),
    );
    await userEvent.click(
      within(row).getByRole("button", { name: `More for ${name}` }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: `Open ${name}` }),
    );
    expect(location.pathname).toBe("/library/music/3");
  });

  it("from YouTube has no Release to blocklist and is in no download client", async () => {
    music(true);
    const youtube = { ...ofAlbum, from_youtube: true };
    fakeQueue([queueItem(youtube)]);
    fakeGrabs([
      grabEntry({
        ...youtube,
        grab_id: 7,
        state: "failed",
        failure: "download_failed",
        failure_message: "This video is not available",
      }),
    ]);
    fakeSteps([
      stepsOf({
        grab_id: 7,
        files: [],
        formats: [],
        download_started_at: ago(9),
        download_finished_at: null,
      }),
    ]);
    open("/activity");
    const row = within(await section("In progress")).getByRole("listitem");
    await userEvent.click(
      within(row).getByRole("button", { name: `More for ${name}` }),
    );
    await screen.findByRole("menuitem", { name: "Cancel" });
    expect(
      screen.queryByRole("menuitem", { name: /Blocklist|^Open in/ }),
    ).toBeNull();
    await userEvent.keyboard("{Escape}");
    const past = await section("History");
    await userEvent.click(
      within(past).getByRole("button", { name: new RegExp(name) }),
    );
    await within(past).findByText("Download started from YouTube");
    await within(past).findByText(/nothing is blocklisted/);
  });

  it("opens its page with ↵", async () => {
    music(true);
    fakeQueue([queueItem(ofAlbum)]);
    open("/activity");
    const row = within(await section("In progress")).getByRole("listitem");
    await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(location.pathname).toBe("/library/music/3"));
  });

  it("says why its Import waits and what to do, and that discarding searches for nothing", async () => {
    music(true);
    const { sent } = fakeGrabs([
      grabEntry({
        ...ofAlbum,
        grab_id: 6,
        state: "importing",
        stalled: stalled("The Examples/Paper Boats is there already"),
      }),
    ]);
    open("/activity");
    const row = within(await section("In progress")).getByRole("listitem");
    expect(row).toHaveTextContent(
      "The Examples/Paper Boats is there already. Kestrel never changes an album folder. To keep the one you have, discard the download.",
    );
    await userEvent.click(
      within(row).getByRole("button", { name: `Discard ${name}` }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "Its downloaded files are deleted. Nothing in the music folder changes.",
    );
    expect(dialog).not.toHaveTextContent("searched");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Discard" }),
    );
    await waitFor(() => expect(sent).toEqual(["discard 6"]));
  });

  it("tells in the History why it failed, without a Title's words", async () => {
    music(true);
    fakeGrabs([
      grabEntry({
        ...ofAlbum,
        state: "failed",
        failure: "broken_file",
        blocklist_reason: "import rejected: broken_file",
      }),
    ]);
    fakeSteps([stepsOf({ files: [], formats: [], blocklist_id: 7 })]);
    open("/activity");
    const history = await section("History");
    await userEvent.click(
      within(history).getByRole("button", { name: new RegExp(name) }),
    );
    await within(history).findByText(
      "Import rejected: one of its files is broken",
    );
    expect(
      within(history).getByText("The release is blocklisted."),
    ).toBeInTheDocument();
    expect(history).not.toHaveTextContent(/Wanted|Score 0|Search|in Log/);
    await userEvent.click(
      within(history).getByRole("button", { name: `Open ${name}` }),
    );
    expect(location.pathname).toBe("/library/music/3");
  });

  it("speaks of no Title once the Album is removed", async () => {
    music(true);
    fakeGrabs([
      grabEntry({ ...ofAlbum, album: null, state: "failed", failure: "lost" }),
    ]);
    fakeSteps([stepsOf({ files: [], formats: [] })]);
    open("/activity");
    const history = await section("History");
    await userEvent.click(
      within(history).getByRole("button", { name: /Paper\.Boats/ }),
    );
    await within(history).findByText(/The release is not blocklisted/);
    expect(history).not.toHaveTextContent(/Title is|Deleted|scores|in Log/);
  });

  it("names a canceled and blocklisted one, and a removed one by its Release", async () => {
    music(true);
    fakeGrabs(
      [],
      [
        blockedEntry({ title_id: null, album: ofAlbum.album }),
        blockedEntry({ id: 8, title_id: null, release_name: "Gone-FLAC-GRP" }),
      ],
    );
    open("/activity");
    const history = await section("History");
    await waitFor(() =>
      expect(within(history).getAllByText("Gone-FLAC-GRP")).toHaveLength(2),
    );
    expect(within(history).getByText(name)).toBeInTheDocument();
    expect(history).not.toHaveTextContent("Deleted Title");
  });

  it("is a kind to filter by, in progress and ended", async () => {
    music(true);
    fakeQueue([queueItem(ofAlbum), queueItem({ grab_id: 2 })]);
    const { queries } = fakeGrabs([
      grabEntry({ ...ofAlbum, grab_id: 4 }),
      grabEntry({ grab_id: 5 }),
    ]);
    open("/activity?q=kind:music");
    await waitFor(() =>
      expect(queries.at(-1)?.getAll("kind")).toEqual(["music"]),
    );
    await waitFor(() => expect(screen.getAllByText(name)).toHaveLength(2));
    expect(screen.queryByText("Paddington")).toBeNull();
  });
});

describe("with Music off", () => {
  it("offers no Music filter and keeps the words for what is gone", async () => {
    music(false);
    fakeGrabs([], [blockedEntry({ title_id: null })]);
    open("/activity");
    expect(await screen.findByText("Deleted Title")).toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("combobox", { name: "Filter Activity" }),
      "kind:",
    );
    expect(
      await screen.findByRole("option", { name: /youtube/i }),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/music|album/i);
  });
});

it("Home's download of an Album has its cover and opens its page", async () => {
  music(true);
  fakeQueue([queueItem(ofAlbum)]);
  open("/");
  const title = await screen.findByText(name);
  await waitFor(() =>
    expect(
      document.querySelector('img[src*="/music/albums/3/cover"]'),
    ).not.toBeNull(),
  );
  await userEvent.click(title);
  expect(location.pathname).toBe("/library/music/3");
});
