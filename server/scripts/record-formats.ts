// Records which Custom Formats of the bundled TRaSH snapshot the pinned Radarr
// and Sonarr match for names built from a few Titles. Needs docker or podman,
// and the network, as the two look the Titles up:
//
//   bun scripts/record-formats.ts
import { join } from "node:path";
import { type App, apps, endpoint, pins, start, writeJson } from "./arr.ts";
import { trashDir } from "./gen-trash.ts";

const testdata = join(import.meta.dir, "../test/scoring/testdata/golden");

/** `id` is TMDB's for Radarr and TheTVDB's for Sonarr, `name` starts the release names. */
const TITLES = {
  radarr: [
    { key: "matrix", id: 603, name: "The.Matrix.1999" }, // English original
    { key: "dasboot", id: 387, name: "Das.Boot.1981" }, // German
    { key: "amelie", id: 194, name: "Amelie.2001" }, // French
    { key: "spirited", id: 129, name: "Spirited.Away.2001" }, // Japanese
  ],
  sonarr: [
    { key: "breakingbad", id: 81189, name: "Breaking.Bad" }, // English
    { key: "dark", id: 334824, name: "Dark" }, // German
    { key: "callmyagent", id: 300247, name: "Call.My.Agent" }, // French
  ],
};

const EPISODES = ["S01E01", "S01E01E02", "S01", "S02E05", "S01E03-E04", "S03"];

/** What follows the Title in a name, before the release group. */
const TAILS = [
  "1080p.BluRay.x264",
  "1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1",
  "2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.Atmos.7.1",
  "2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265",
  "2160p.WEB-DL.DDP5.1.HDR10Plus.H.265",
  "1080p.WEB-DL.DDP5.1.H.264",
  "1080p.WEBRip.x265",
  "720p.WEB-DL.DD5.1.H.264",
  "720p.BluRay.x264",
  "480p.DVDRip.x264",
  "576p.BluRay.x264",
  "German.DL.1080p.BluRay.x264",
  "German.DL.2160p.WEB-DL.DDP5.1.HDR.H.265",
  "German.1080p.WEB-DL.DD5.1.H.264",
  "German.AC3.DL.720p.BluRay.x264",
  "German.DL.1080p.WEB.H264",
  "GERMAN.ML.1080p.BluRay.x264",
  "German.DL.1080p.BluRay.x265",
  "German.AC3D.1080p.BluRay.x264",
  "German.DTS.DL.2160p.UHD.BluRay.x265",
  "German.Dubbed.LD.1080p.WEB-DL.x264",
  "German.MD.720p.BluRay.x264",
  "German.DL.1080p.WEB-DL.AV1",
  "German.DL.1080p.BluRay.REMUX.AVC",
  "GERMAN.DL.1080p.BluRay.x264.Upscaled",
  "German.1080p.BluRay.x264.Subbed",
  "Swissgerman.1080p.WEB-DL.H264",
  "TRUEFRENCH.1080p.BluRay.x264",
  "MULTi.VFF.1080p.BluRay.x264",
  "MULTi.VF2.2160p.WEB-DL.DDP5.1.HDR.H.265",
  "FRENCH.1080p.WEB-DL.DD5.1.H.264",
  "VOSTFR.1080p.BluRay.x264",
  "MULTi.TRUEFRENCH.720p.WEB.H264",
  "VFQ.1080p.WEB-DL.H264",
  "MULTi.VFi.1080p.BluRay.x265",
  "Japanese.1080p.BluRay.x264",
  "JPN.DL.1080p.BluRay.x264",
  "Dual.Audio.1080p.BluRay.x264",
  "Spanish.1080p.BluRay.x264",
  "Italian.1080p.WEB-DL.H264",
  "Korean.1080p.WEB-DL.H264",
  "iNTERNAL.1080p.BluRay.x264",
  "PROPER.1080p.BluRay.x264",
  "REPACK.1080p.WEB-DL.DD5.1.H.264",
  "EXTENDED.1080p.BluRay.x264",
  "IMAX.2160p.WEB-DL.DDP5.1.HDR.H.265",
  "Directors.Cut.1080p.BluRay.x264",
  "REMASTERED.1080p.BluRay.DTS-HD.MA.5.1.x264",
  "1080p.BDRip.x264",
  "1080p.BluRay.AV1.OPUS",
  "1080p.AMZN.WEB-DL.DDP5.1.H.264",
  "1080p.NF.WEB-DL.DDP5.1.Atmos.H.264",
  "1080p.DSNP.WEB-DL.DDP5.1.H.264",
  "2160p.BluRay.x265.10bit.HDR.DTS-HD.MA.5.1",
  "2160p.UHD.BluRay.DV.HEVC.TrueHD.7.1",
  "COMPLETE.BLURAY",
  "1080p.BluRay.AVC.BR-DISK",
  "1080p.HDTV.x264",
  "HDCAM.x264",
  "TS.x264",
  "SCR.x264",
  "3D.HSBS.1080p.BluRay.x264",
  "1080p.BluRay.x264.Hybrid",
  "Upscaled.2160p.WEB-DL.H265",
  "1080p.WEB-DL.DD2.0.H.264",
  "720p.HDTV.x264",
  "1080p.DTS-X.BluRay.x265",
];

/** The snapshot's Custom Formats, in file order. */
async function customFormats(app: App): Promise<any[]> {
  const files = [...new Bun.Glob(`${app}/cf/*.json`).scanSync(trashDir)];
  return Promise.all(
    files.sort().map((f) => Bun.file(join(trashDir, f)).json()),
  );
}

/** The groups that Custom Formats name on their own, such as TRaSH's tiers. */
function releaseGroups(formats: any[]): string[] {
  const groups = formats
    .flatMap((cf) => cf.specifications)
    .filter((s) => s.implementation === "ReleaseGroupSpecification")
    .map((s) => /^\^\(([\w.-]+)\)\$$/.exec(s.fields.value)?.[1])
    .filter((group) => group !== undefined);
  return [...new Set(groups)];
}

async function record(app: App) {
  const { version, image, imageDigest } = pins[app];
  const { api, parse, exec } = await start(app);

  const formats = await customFormats(app);
  for (const cf of formats)
    await api("/customformat", {
      name: cf.name,
      includeCustomFormatWhenRenaming: cf.includeCustomFormatWhenRenaming,
      specifications: cf.specifications.map((s: any) => ({
        ...s,
        fields: Object.entries(s.fields).map(([name, value]) => ({
          name,
          value,
        })),
      })),
    });
  const trashIds = new Map(formats.map((cf) => [cf.name, cf.trash_id]));

  exec("sh", "-c", "mkdir -p /media && chown hotio:hotio /media");
  await api("/rootfolder", { path: "/media" });
  const [profile] = await api("/qualityprofile");
  const titles = [];
  for (const { key, id } of TITLES[app]) {
    const found =
      app === "radarr"
        ? await api(`/movie/lookup/tmdb?tmdbId=${id}`)
        : (await api(`/series/lookup?term=tvdb:${id}`))[0];
    const added = await api(app === "radarr" ? "/movie" : "/series", {
      ...found,
      qualityProfileId: profile.id,
      rootFolderPath: "/media",
      monitored: false,
      addOptions: { monitor: "none" },
    });
    titles.push({
      key,
      name: added.title,
      year: added.year,
      originalLanguage: added.originalLanguage,
    });
  }
  await Bun.sleep(10_000); // both refresh a new Title in the background

  const groups = releaseGroups(formats);
  if (groups.length < 50)
    throw new Error(`only ${groups.length} release groups in ${app}'s formats`);
  const cases = [];
  for (const { key, name: prefix } of TITLES[app])
    for (const [i, tail] of TAILS.entries())
      for (const g of [0, 1, 2]) {
        const group = g
          ? groups[(cases.length * 7 + g * 13) % groups.length]
          : "GRP";
        const episode =
          app === "sonarr" ? `.${EPISODES[(i + g) % EPISODES.length]}` : "";
        const name = `${prefix}${episode}.${tail}-${group}`;
        const answer = await parse(name);
        if (!(answer.movie ?? answer.series))
          throw new Error(`${app} did not match ${name} to its Title`);
        const info = answer.parsedEpisodeInfo;
        cases.push({
          title: key,
          name,
          languages: answer.languages,
          matched: answer.customFormats
            .map((cf: any) => {
              const id = trashIds.get(cf.name);
              if (!id) throw new Error(`unknown Custom Format ${cf.name}`);
              return id;
            })
            .sort(),
          // What Sonarr's Custom Formats saw of the name.
          ...(app === "sonarr" && {
            parsed: {
              languages: info.languages,
              quality: info.quality,
              releaseGroup: info.releaseGroup ?? null,
              releaseTitle: info.releaseTitle,
              releaseType: info.releaseType,
            },
          }),
        });
      }

  const trashCommit = (await Bun.file(join(trashDir, "COMMIT")).text()).trim();
  await writeJson(`${testdata}/${app}-cf.json`, {
    app,
    version,
    image,
    imageDigest,
    trashCommit,
    endpoint,
    titles,
    cases,
  });
  console.log(`${app}: ${cases.length} names, ${formats.length} formats`);
}

if (import.meta.main) {
  for (const app of apps) await record(app);
  process.exit();
}
