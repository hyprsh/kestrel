import { describe, expect, it } from "bun:test";
import type { LogEvent } from "../api/log";
import { causeText, triggerText } from "./trigger";
import { fields } from "./details";
import {
  actionOf,
  foldSummary,
  kindNames,
  recoveriesByKey,
  recoveryAfter,
  recoveryOf,
  searchResult,
  sentence,
  sentenceText,
  severityOf,
  whyText,
} from "./sentence";

const ev = (
  kind: string,
  message: string,
  data: LogEvent["data"] = null,
  over: Partial<LogEvent> = {},
): LogEvent => ({
  id: 1,
  at: "2026-10-17T12:00:00Z",
  kind,
  routine: false,
  title_id: 3,
  version_id: null,
  episode_id: null,
  grab_id: null,
  request_id: null,
  message,
  trigger: { kind: "", actor: null, via: null },
  reason: "",
  data,
  ...over,
});

const text = (e: LogEvent, title?: string) => sentenceText(sentence(e, title));

describe("the sentence of each kind the server records", () => {
  const R = "Paddington.2014.1080p.BluRay.x264-GRP";
  const cases: [string, LogEvent, string, string?][] = [
    [
      "grab",
      ev("grab", `Sent ${R} to the download client`, { by: "by_search" }),
      `Grabbed Paddington · ${R} · found by a search`,
    ],
    [
      "grab by hand",
      ev("grab", `Sent ${R} to the download client`, { by: "by_hand" }),
      `Grabbed Paddington · ${R} · chosen by hand`,
    ],
    [
      "grab from before the payload",
      ev("grab", `Sent ${R} to the download client`),
      `Grabbed Paddington · ${R}`,
    ],
    [
      "grab_downloading",
      ev("grab_downloading", `Download started: ${R}`, null, { routine: true }),
      `Download started Paddington · ${R}`,
    ],
    [
      "grab_completed",
      ev("grab_completed", `Download finished: ${R}`, null, { routine: true }),
      `Download finished Paddington · ${R}`,
    ],
    [
      "grab_failed by the client",
      ev("grab_failed", `Download failed (encrypted): ${R}`),
      `Download failed Paddington · encrypted · ${R}`,
    ],
    [
      "grab_failed discarded",
      ev("grab_failed", `Discarded the stalled Import of ${R}`),
      `Discarded the stalled Import of Paddington · ${R}`,
    ],
    [
      "grab_canceled",
      ev("grab_canceled", `Canceled ${R}`),
      `Canceled Paddington · ${R}`,
    ],
    [
      "import",
      ev(
        "import",
        `Imported ${R} as /data/media/movies/Paddington (2014)/Paddington.mkv`,
        { path: "/x" },
      ),
      `Imported Paddington · ${R}`,
    ],
    [
      "import with an inconclusive probe",
      ev(
        "import",
        `Imported ${R} as /x.mkv (probe inconclusive: the parsed languages stand)`,
      ),
      `Imported Paddington · ${R} · languages not confirmed by the probe`,
    ],
    [
      "import_rejected",
      ev("import_rejected", `Import of ${R} rejected: not_upgrade`),
      `Import rejected Paddington · not an upgrade · ${R}`,
    ],
    [
      "import_stalled",
      ev("import_stalled", `Import of ${R} stalled: disk full`),
      `Import stalled Paddington · disk full · ${R}`,
    ],
    [
      "import_episode imported",
      ev("import_episode", "S01E02: imported as /tv/x.mkv", {
        status: "imported",
        file: "x.mkv",
        path: "/tv/x.mkv",
      }),
      "Imported Paddington · S01E02 · x.mkv",
    ],
    [
      "import_episode left alone",
      ev("import_episode", "S01E03: left alone (unmonitored)", {
        status: "skipped",
        reason: "unmonitored",
      }),
      "Left alone Paddington · S01E03 · episode not monitored",
    ],
    [
      "adoption",
      ev("adoption", "Adopted Paddington (2014) in HD, 4K"),
      "Adopted Paddington · into HD, 4K",
    ],
    [
      "adoption of a Title the Library lost",
      ev("adoption", "Adopted Heat (1995) in HD"),
      "Adopted Heat (1995) · into HD",
      "",
    ],
    [
      "adoption_scanned",
      ev(
        "adoption_scanned",
        "Adoption scan: 4 matched, 1 need a choice, 0 skipped",
        null,
        { routine: true, title_id: null },
      ),
      "Adoption scan: 4 matched, 1 need a choice, 0 skipped",
    ],
    [
      "cleanup",
      ev("cleanup", "Cleaned up 3 Unmanaged file(s), 1500000000 bytes"),
      "Cleaned up Paddington · 3 Unmanaged files · 1.4 GB",
    ],
    [
      "request",
      ev("request", "Request from Ellie via Plex"),
      "Ellie requested Paddington · through Plex",
    ],
    [
      "request_ended",
      ev("request_ended", "Request from Ellie via Plex ended by hand"),
      "Ended the request for Paddington · from Ellie through Plex",
    ],
    [
      "watch_ahead",
      ev("watch_ahead", "Watch-ahead added season 3"),
      "Watch-ahead added Paddington · season 3",
    ],
    [
      "rename",
      ev("rename", 'Renamed "A" to "B" (4 files)', {
        from: "A",
        to: "B",
        files: 4,
      }),
      "Renamed Paddington · folder A to B",
    ],
    [
      "move",
      ev("move", "Moved from /a to /b", { from: "/a", to: "/b" }),
      "Moved Paddington · from /a to /b",
    ],
    [
      "delete",
      ev("delete", "Deleted Paddington.mkv (S01E02); blocklisted R"),
      "Deleted Paddington · Paddington.mkv (S01E02); blocklisted R",
    ],
    [
      "delete for good",
      ev("delete", "Deleted 10 files of season 1 for good"),
      "Deleted Paddington · 10 files of season 1 for good",
    ],
    [
      "file_trashed",
      ev(
        "file_trashed",
        "Moved 9 files of season 1 to the trash; left e1.mkv: EACCES",
      ),
      "Moved to the trash Paddington · 9 files of season 1 · left e1.mkv: EACCES",
    ],
    [
      "file_restored",
      ev("file_restored", "Put film.mkv back from the trash"),
      "Put back from the trash Paddington · film.mkv",
    ],
    [
      "title_refreshed",
      ev("title_refreshed", "Refreshed from the metadata providers", null, {
        routine: true,
      }),
      "Refreshed Paddington · from the metadata providers",
    ],
    [
      "blocklist",
      ev("blocklist", `Blocklisted ${R}: canceled and blocklisted`),
      `Blocklisted Paddington · ${R} · canceled and blocklisted`,
    ],
    [
      "health_raised",
      ev(
        "health_raised",
        "SABnzbd refused the connection",
        { key: "k", kind: "download_client_unreachable", severity: "blocking" },
        { title_id: null },
      ),
      "SABnzbd refused the connection",
    ],
    [
      "health_cleared",
      ev("health_cleared", "Cleared: SABnzbd refused the connection", null, {
        title_id: null,
      }),
      "Cleared: SABnzbd refused the connection",
    ],
    [
      "search found nothing",
      ev("search", "Searched by hand for S05 in 4K: nothing to grab", null, {
        routine: true,
      }),
      "Searched Paddington · S05 · 4K · nothing to grab",
    ],
    [
      "an automatic search",
      ev("search", "Searched in HD: nothing to grab", null, { routine: true }),
      "Searched Paddington · HD · nothing to grab",
    ],
    [
      "an automatic Upgrade search",
      ev("search", "Searched for Upgrades in 4K: grabbed 1 Release", null, {
        routine: true,
      }),
      "Searched Paddington · Upgrades · 4K · grabbed 1 Release",
    ],
    [
      "search of a whole Title",
      ev("search", "Searched by hand in HD: grabbed 1 Release", null, {
        routine: true,
      }),
      "Searched Paddington · HD · grabbed 1 Release",
    ],
    [
      "search with what it checked and grabbed",
      ev(
        "search",
        "Searched by hand for S05 in 4K: grabbed 1 Release",
        {
          scope: "S05",
          slot: "4K",
          releases: 37,
          grabbed: 1,
          result: "grabbed",
        },
        { routine: true },
      ),
      "Searched Paddington · S05 · 4K · 37 releases · 1 Grab",
    ],
    [
      "search where nothing fit",
      ev(
        "search",
        "Searched by hand in HD: nothing to grab",
        {
          scope: "",
          slot: "HD",
          releases: 23,
          grabbed: 0,
          result: "nothing_fit",
        },
        { routine: true },
      ),
      "Searched Paddington · HD · 23 releases · none fit",
    ],
    [
      "search that failed",
      ev("search", "Searched by hand in HD and failed: indexers down", null, {
        routine: true,
      }),
      "Searched Paddington · HD · failed: indexers down",
    ],
    [
      "original_offered",
      ev(
        "original_offered",
        "HD has the Original Language only: accept or dismiss it in Needs attention",
        null,
        { routine: true },
      ),
      "Offered the Original Language only Paddington · HD · accept or dismiss it in Needs attention",
    ],
  ];
  it.each(cases)("%s", (_, e, want, title = "Paddington") =>
    expect(text(e, title || undefined)).toBe(want),
  );

  it("has a name and a sentence for every kind of the server", () => {
    for (const kind of Object.keys(kindNames))
      expect(sentence(ev(kind, "x"), "T").verb).not.toBe("");
  });

  it("leaves a message it does not understand as it is, and an unknown kind too", () => {
    expect(
      sentence(ev("import_rejected", "Something else"), "T"),
    ).toMatchObject({ verb: "Something else", severity: "error" });
    expect(sentence(ev("mystery", "It happened"), "T")).toMatchObject({
      verb: "It happened",
      severity: "plain",
      icon: "event",
    });
  });

  it("colours errors and warnings by kind and leaves the rest plain", () => {
    for (const k of ["grab_failed", "import_rejected", "blocklist"])
      expect(severityOf(k)).toBe("error");
    for (const k of ["import_stalled", "health_raised", "original_offered"])
      expect(severityOf(k)).toBe("warning");
    expect(severityOf("grab")).toBe("plain");
    expect(
      sentence(ev("grab_failed", "Download failed (x): R"), "T").severity,
    ).toBe("error");
  });
});

describe("the one action of an event", () => {
  it("goes to the place that puts a Health check right, and to Health for a check it does not know", () => {
    const h = (kind: string) =>
      ev("health_raised", "x", { kind }, { title_id: null });
    expect(actionOf(h("download_client_unreachable"))).toEqual({
      label: "Open Download Settings",
      path: "/settings/download-client",
    });
    expect(actionOf(h("indexer_failing"))).toEqual({
      label: "Open Indexers",
      path: "/settings/indexers",
    });
    expect(actionOf(h("something_new"))).toEqual({
      label: "Open Health",
      path: "/health",
    });
  });

  it("opens the Title of an event about one, offering a Manual search when a search found nothing", () => {
    expect(actionOf(ev("import", "Imported R as /x"))).toEqual({
      label: "Open",
      title: 3,
    });
    // Without a Version to search an event only opens the Title.
    expect(
      actionOf(ev("search", "Searched by hand in HD: nothing to grab")),
    ).toEqual({ label: "Open", title: 3 });
    expect(
      actionOf(
        ev("search", "Searched in HD: nothing to grab", null, {
          version_id: 9,
        }),
      ),
    ).toEqual({ label: "Manual Search", path: "/library/3/search?version=9" });
    expect(
      actionOf(
        ev(
          "search",
          "Searched by hand for S05 in 4K: nothing to grab",
          { scope: "S05" },
          { version_id: 9 },
        ),
      ),
    ).toEqual({
      label: "Manual Search",
      path: "/library/3/search?version=9&scope=S05",
    });
    expect(
      actionOf(
        ev(
          "search",
          "Searched by hand for S01E02 in 4K: nothing to grab",
          null,
          { version_id: 9 },
        ),
      ),
    ).toEqual({
      label: "Manual Search",
      path: "/library/3/search?version=9&scope=S01E02",
    });
    expect(
      actionOf(
        ev("search", "Searched for Upgrades in 4K: nothing to grab", null, {
          version_id: 9,
        }),
      ),
    ).toEqual({ label: "Manual Search", path: "/library/3/search?version=9" });
    expect(
      actionOf(ev("health_cleared", "Cleared: x", null, { title_id: null })),
    ).toBeNull();
  });
});

describe("a search message", () => {
  it("is read into scope, Slot, result and Grabs", () => {
    expect(
      searchResult(
        "Searched by hand for S01E02 in HD: grabbed 2 Releases; 1 indexer did not answer",
      ),
    ).toEqual({
      scope: "S01E02",
      slot: "HD",
      result: "grabbed 2 Releases; 1 indexer did not answer",
      grabbed: 2,
    });
    expect(searchResult("something else")).toBeNull();
  });
});

describe("the summary of a fold", () => {
  it("counts each routine kind and adds the Grabs its searches made", () => {
    const search = (n: number, m: string) =>
      ev("search", m, null, { id: n, routine: true });
    expect(
      foldSummary([
        search(1, "Searched by hand in HD: grabbed 1 Release"),
        search(2, "Searched by hand in HD: nothing to grab"),
        ev("grab_downloading", "Download started: R", null, { routine: true }),
      ]),
    ).toBe("2 searches · 1 download started · 1 Grab");
  });
});

describe("a fold of searches that recorded what they checked", () => {
  const search = (n: number, data: Record<string, unknown>) =>
    ev("search", "Searched by hand in HD: nothing to grab", data, {
      id: n,
      routine: true,
    });

  it("adds up the Releases they checked and the Grabs they made", () => {
    expect(
      foldSummary([
        search(1, { releases: 37, grabbed: 1 }),
        search(2, { releases: 381, grabbed: 0 }),
        ev("grab_downloading", "Download started: R", null, {
          id: 3,
          routine: true,
        }),
      ]),
    ).toBe("2 searches · 1 download started · 418 releases checked · 1 Grab");
  });

  it("leaves the Releases out for searches from before they were recorded", () => {
    expect(
      foldSummary(
        [search(1, {}), search(2, {})].map((e) => ({ ...e, data: null })),
      ),
    ).toBe("2 searches");
  });
});

describe("why a Release was grabbed", () => {
  it("names who chose it, what it covers and what it replaces at what gain", () => {
    expect(
      whyText("by_search", {
        covers_wanted: 6,
        replaces_files: 4,
        score_delta: 250,
      }),
    ).toBe("Search pass · covers 6 Wanted, replaces 4 at +250");
    expect(
      whyText("by_hand", {
        covers_wanted: 1,
        replaces_files: 0,
        score_delta: 0,
      }),
    ).toBe("By hand · covers 1 Wanted");
    expect(
      whyText("by_rss", {
        covers_wanted: 0,
        replaces_files: 1,
        score_delta: -30,
      }),
    ).toBe("RSS sweep · replaces 1 at −30");
  });

  it("says only what it knows", () => {
    expect(whyText("by_search", null)).toBe("Search pass");
    expect(
      whyText(null, { covers_wanted: 2, replaces_files: 0, score_delta: 0 }),
    ).toBe("covers 2 Wanted");
    expect(whyText(undefined, undefined)).toBeNull();
  });
});

describe("a connection that failed and came back", () => {
  const raised = ev(
    "health_raised",
    "SABnzbd refused the connection",
    { key: "download_client" },
    { id: 5 },
  );
  const cleared = ev(
    "health_cleared",
    "Cleared: SABnzbd refused the connection",
    {
      key: "download_client",
      attempts: [
        "2026-10-17T12:12:00Z",
        "2026-10-17T12:13:00Z",
        "2026-10-17T12:14:00Z",
      ],
      recovered_at: "2026-10-17T12:15:00Z",
      waited: 2,
      lost: 0,
    },
    { id: 8 },
  );

  it("reads its retries, the recovery time and the Grabs held up from the event that cleared it", () => {
    expect(recoveryOf(cleared)).toEqual({
      attempts: [
        "2026-10-17T12:12:00Z",
        "2026-10-17T12:13:00Z",
        "2026-10-17T12:14:00Z",
      ],
      recoveredAt: "2026-10-17T12:15:00Z",
      waited: 2,
      lost: 0,
    });
    expect(
      recoveryOf(ev("health_cleared", "Cleared: x", { key: "exdev" })),
    ).toBeNull();
  });

  it("finds the recovery after the raised event, not one before it", () => {
    const byKey = recoveriesByKey([
      ev("health_cleared", "old", { ...(cleared.data as object) }, { id: 2 }),
      cleared,
    ]);
    expect(recoveryAfter(raised, byKey)?.waited).toBe(2);
    expect(recoveryAfter({ ...raised, id: 9 }, byKey)).toBeNull();
  });

  it("adds the retries to the sentence of the raised event", () => {
    const s = sentence(raised, undefined, recoveryOf(cleared));
    expect(sentenceText(s)).toMatch(
      /^SABnzbd refused the connection · Kestrel retried 3 times, then it came back at \d\d:\d\d$/,
    );
    expect(sentenceText(sentence(raised))).toBe(
      "SABnzbd refused the connection",
    );
  });
});

describe("the trigger and reason of an entry, in words", () => {
  const cause = (trigger: LogEvent["trigger"]) => triggerText(trigger);

  it("names a person with the call, and a job or rule by what it is", () => {
    expect(
      cause({ kind: "person", actor: "Navi", via: "updateSettings" }),
    ).toBe("Navi · update settings");
    expect(cause({ kind: "api_key", actor: null, via: "bulkTitles" })).toBe(
      "The API key · bulk titles",
    );
    expect(cause({ kind: "sweep", actor: null, via: null })).toBe(
      "The search sweep",
    );
    expect(cause({ kind: "rss", actor: null, via: null })).toBe(
      "The RSS sweep",
    );
    expect(cause({ kind: "retry", actor: null, via: null })).toBe("A retry");
    expect(cause({ kind: "request", actor: null, via: "Plex" })).toBe(
      "A Request from plex",
    );
    expect(cause({ kind: "rule", actor: null, via: "watch ahead" })).toBe(
      "The watch ahead rule",
    );
    expect(cause({ kind: "job", actor: null, via: "refresh" })).toBe(
      "The refresh job",
    );
  });

  it("reads a kind it does not know as that kind, and an entry without a trigger as none", () => {
    expect(cause({ kind: "new_thing", actor: null, via: null })).toBe(
      "new thing",
    );
    expect(cause({ kind: "", actor: null, via: null })).toBeNull();
    expect(
      causeText({
        trigger: { kind: "", actor: null, via: null },
        reason: "",
        data: null,
      }),
    ).toBeNull();
    expect(
      causeText({
        trigger: { kind: "sweep", actor: null, via: null },
        reason: "due: 3 days after it became Wanted",
        data: null,
      }),
    ).toBe("The search sweep · due: 3 days after it became Wanted");
  });

  it("reads the Library, Placeholder and misfit kinds as sentences", () => {
    expect(
      text(
        ev(
          "title_added",
          'Added Movie "Paddington" to the Library with 2 Versions',
        ),
        "Paddington",
      ),
    ).toBe("Added Paddington to the Library with 2 Versions");
    expect(
      text(
        ev(
          "version_added",
          'Added a 4k Version under Remux to Movie "Paddington"',
        ),
        "Paddington",
      ),
    ).toBe("Added a Version to Paddington · 4k · Remux");
    expect(
      text(
        ev(
          "version_removed",
          'Removed the 4k Version under Remux from Movie "Paddington", with 1 file',
        ),
        "Paddington",
      ),
    ).toBe("Removed a Version from Paddington · 4k · Remux · 1 file");
    expect(
      text(
        ev("placeholder", "Added a Placeholder Episode for S01E02"),
        "Breaking Bad",
      ),
    ).toBe("Placeholder Episode added Breaking Bad · S01E02");
    expect(
      text(
        ev("placeholder_added", "Added a Placeholder Episode for S01E02"),
        "Breaking Bad",
      ),
    ).toBe("Placeholder Episode added Breaking Bad · S01E02");
    expect(
      text(
        ev(
          "version_changed",
          'Movie "Paddington": the 4K Version is now under Remux',
        ),
        "Paddington",
      ),
    ).toBe("Changed a Version of Paddington · 4K · Remux");
    expect(
      text(
        ev(
          "search",
          "Searched for a replacement for S01 in HD: grabbed 1 Release",
        ),
        "Breaking Bad",
      ),
    ).toBe("Searched Breaking Bad · S01 · HD · grabbed 1 Release");
    expect(
      text(
        ev("search", "Searched for a replacement in 4K: nothing to upgrade"),
        "Paddington",
      ),
    ).toBe("Searched Paddington · 4K · nothing to upgrade");
    const opened = fields(
      ev("search", "Searched in 4K: nothing to grab", {
        scope: "",
        resolution: "uhd",
        releases: 3,
        grabbed: 0,
        result: "nothing_fit",
      }),
    );
    expect(opened.map((f) => `${f.key}: ${f.value}`)).toEqual(
      expect.arrayContaining([
        "Version: 4K",
        "Releases: 3",
        "Result: none fit",
      ]),
    );
    expect(opened.map((f) => f.key)).not.toContain("Resolution");
    expect(
      fields(ev("adoption", "Adopted Paddington", { resolution: "uhd" })).find(
        (f) => f.key === "Resolution",
      )?.value,
    ).toBe("4K");
    expect(
      text(
        ev("file_misfit", "Marked Paddington.mkv as a misfit"),
        "Paddington",
      ),
    ).toBe("Marked a misfit Paddington · Paddington.mkv");
  });
});

describe("a TRaSH update", () => {
  const data = {
    from: "1a2b3c4d",
    to: "5d6e7f8a",
    compare_url:
      "https://github.com/TRaSH-Guides/Guides/compare/1a2b3c4d...5d6e7f8a",
    changes: [
      {
        op: "added",
        what: "custom_format",
        text: "Custom Format DV Boost in HD",
        subject: "DV Boost",
        profiles: ["HD"],
      },
      {
        op: "changed",
        what: "score",
        text: "WEB Tier 01: 1700 → 1750 in HD",
        subject: "WEB Tier 01",
        profiles: ["HD"],
        commits: ["c1c1c1c1c1"],
      },
    ],
    unused: 14,
    commits: [{ sha: "c1c1c1c1c1", message: "Raise WEB Tier 01" }],
    library: { up: 10, down: 2, wanted: ["Dune (2021)"], cutoff: 3 },
  };
  const updated = ev(
    "trash_updated",
    "TRaSH update 1a2b3c4 → 5d6e7f8: 1 Custom Format added, 1 changed, 12 files re-scored, 1 Title Wanted",
    data,
    { title_id: null },
  );

  it("reads as one sentence with the counts", () => {
    expect(text(updated)).toBe(
      "TRaSH update · 1a2b3c4 → 5d6e7f8 · 1 Custom Format added, 1 changed, 12 files re-scored, 1 Title Wanted",
    );
  });

  it("shows Added, Removed and Changed with their reasons, then the Library, then the comparison", () => {
    const f = fields(updated);
    const keys = f.map((x) => x.key);
    expect(keys.indexOf("Added")).toBeLessThan(keys.indexOf("Changed"));
    expect(keys.indexOf("Changed")).toBeLessThan(keys.indexOf("Library"));
    expect(keys.indexOf("Library")).toBeLessThan(keys.indexOf("Compare"));
    expect(f.find((x) => x.key === "Changed")?.value).toBe(
      "WEB Tier 01: 1700 → 1750 in HD · Raise WEB Tier 01 (c1c1c1c)",
    );
    expect(f.find((x) => x.key === "Not used")?.value).toBe(
      "and 14 changes to profiles you don't use",
    );
    expect(f.find((x) => x.key === "Library")?.value).toBe(
      "12 files re-scored (10 up, 2 down) · 3 reached their Cutoff",
    );
    expect(f.find((x) => x.key === "Now Wanted")?.value).toBe("Dune (2021)");
    expect(f.find((x) => x.key === "Compare")?.href).toBe(data.compare_url);
    expect(keys).not.toContain("Changes");
  });

  it("says when TRaSH's reasons couldn't be fetched", () => {
    const f = fields({
      ...updated,
      data: { ...data, commits: undefined, reasons_unavailable: true },
    });
    expect(f.find((x) => x.key === "Why")?.value).toBe(
      "TRaSH's reasons couldn't be fetched",
    );
  });

  it("reads a rejection as a Warning with its commit and cause", () => {
    const e = ev(
      "trash_rejected",
      "TRaSH update 5d6e7f8 rejected: profile german-hd no longer resolves",
      {
        commit: "5d6e7f8a",
        cause: "profile german-hd no longer resolves",
        changes: [],
        unused: 0,
      },
      { title_id: null },
    );
    expect(severityOf("trash_rejected")).toBe("warning");
    expect(text(e)).toBe(
      "TRaSH update rejected · 5d6e7f8 · profile german-hd no longer resolves",
    );
    expect(fields(e).find((x) => x.key === "Cause")?.value).toBe(
      "profile german-hd no longer resolves",
    );
  });
});

describe("an entry about several Titles", () => {
  const titles = ["Dune: Part Two", "Paddington", "Breaking Bad", "Heat"].map(
    (name, id) => ({ id, name }),
  );
  const none = { title_id: null };
  const lines = (e: LogEvent) => fields(e).map((f) => `${f.key}: ${f.value}`);

  it("says what a bulk change did, and names every Title when opened", () => {
    const e = ev(
      "version_changed",
      "Switched the HD Version of 4 Titles to HD Original; 2 files no longer fit: Dune: Part Two, Paddington, Breaking Bad and 1 more",
      { resolution: "hd", profile: "hd-original", count: 4, titles },
      none,
    );
    expect(text(e)).toBe(
      "Switched the HD Version of 4 Titles to HD Original; 2 files no longer fit · Dune: Part Two, Paddington, Breaking Bad and 1 more",
    );
    expect(lines(e)).toContain(
      "Titles: Dune: Part Two, Paddington, Breaking Bad, Heat",
    );
    expect(lines(e).join()).not.toContain("Count");
    expect(lines({ ...e, data: { count: 600, titles } })).toContain(
      "Titles: Dune: Part Two, Paddington, Breaking Bad, Heat and 596 more",
    );
    expect(actionOf(e)).toBeNull();
  });

  it("says that a Title's own entry was part of one", () => {
    const e = ev(
      "monitoring",
      'Movie "Paddington" unmonitored',
      { monitored: false, bulk_part: true },
      {
        trigger: { kind: "person", actor: "Navi", via: "bulkTitles" },
        reason: "chosen by hand: monitoring was changed",
      },
    );
    expect(causeText(e)).toBe(
      "Navi · part of a bulk change · chosen by hand: monitoring was changed",
    );
    expect(lines(e)).toContain("Part of: A bulk change");
    expect(lines(e).join()).not.toContain("Bulk part");
  });

  it("gives the reason searches were skipped, and counts them in a fold", () => {
    const e = ev(
      "search_skipped",
      "5 due searches did not run, as every indexer has used 80 % of its daily search budget: Dune: Part Two, Paddington, Breaking Bad and 1 more",
      {
        count: 4,
        titles,
        why: "budget",
        searches: 5,
        indexers: ["Indexer 0 (80 % of budget)"],
      },
      { ...none, routine: true },
    );
    expect(text(e)).toBe(
      "5 due searches did not run, as every indexer has used 80 % of its daily search budget · Dune: Part Two, Paddington, Breaking Bad and 1 more",
    );
    expect(lines(e)).toContain("Indexers: Indexer 0 (80 % of budget)");
    expect(
      foldSummary([
        e,
        ev("search", "Searched in HD: nothing to grab", null, {
          id: 2,
          routine: true,
        }),
      ]),
    ).toBe("5 searches skipped · 1 search");
  });
});

describe("who asked", () => {
  const navi = { kind: "person", actor: "Navi", via: "searchAllWanted" };

  it("is named on a search, and not on the schedule's", () => {
    const search = (trigger: LogEvent["trigger"]) =>
      text(
        ev(
          "search",
          "Searched in HD: nothing to grab",
          { scope: "", releases: 3, grabbed: 0, result: "nothing_fit" },
          { trigger },
        ),
        "Paddington",
      );
    expect(search(navi)).toBe(
      "Searched Paddington · HD · 3 releases · none fit · asked for by Navi",
    );
    expect(search({ ...navi, kind: "api_key", actor: null })).toEndWith(
      "asked for by the API key",
    );
    expect(
      text(
        ev("search", "Searched in HD: nothing to grab", {
          releases: 3,
          grabbed: 0,
          held_back: true,
          result: "nothing_fit",
        }),
      ),
    ).toBe("Searched · HD · 3 releases · not grabbed, as Grabs are paused");
    expect(search({ kind: "sweep", actor: null, via: "search" })).toBe(
      "Searched Paddington · HD · 3 releases · none fit",
    );
  });

  it("is named where Grabs were paused and resumed", () => {
    const none = { title_id: null };
    expect(
      text(
        ev("grabs_paused", "Grabs paused", null, { ...none, trigger: navi }),
      ),
    ).toBe("Grabs paused · by Navi");
    expect(text(ev("grabs_resumed", "Grabs resumed", null, none))).toBe(
      "Grabs resumed",
    );
    expect(
      text(ev("settings_changed", "Settings changed: pause_grabs", null, none)),
    ).toBe("Settings changed: pause_grabs");
  });
});
