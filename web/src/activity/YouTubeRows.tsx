// A YouTube download in Activity: its live row in In progress, and the poster and detail of its History row. It is no Grab:
// it can only be stopped or cleared, and it opens its channel's page.
// chrome: domain-visual
import { X } from "lucide-react";
import { channelPosterUrl, useChannels, type Download } from "../api/youtube";
import { Button } from "../components/Button";
import { DotsMenu, MenuItem } from "../components/Menu";
import { plural } from "../format";
import type { RowNav } from "../keys";
import { useOpenPlace } from "../place";
import { Poster } from "../poster";
import {
  downloadLink,
  downloadName,
  downloadPercent,
  downloadState,
  useStopDownload,
} from "../youtube/downloads";
import { LiveRow } from "./InProgress";

const useChannelOf = (d: Download) =>
  useChannels().data?.find((c) => c.id === d.channel_id);

/** Opens the page of the channel or show a download went into, where there is one. */
export function useOpenDownload() {
  const openPlace = useOpenPlace();
  return (d: Download) => {
    if (d.channel_id !== null) openPlace(`/library/youtube/${d.channel_id}`);
  };
}

export function DownloadPoster({ download }: { download: Download }) {
  const channel = useChannelOf(download);
  return (
    <Poster whole size="xs" src={channel ? channelPosterUrl(channel) : null} />
  );
}

/** A waiting or running download. */
export function YouTubeRow({
  download: d,
  nav,
}: {
  download: Download;
  nav: RowNav;
}) {
  const stop = useStopDownload();
  const open = useOpenDownload();
  const channel = useChannelOf(d);
  const name = downloadName(d);
  return (
    <LiveRow
      grab={{
        title: name,
        episodes: [],
        release_name: downloadLink(d),
        slot: null,
      }}
      poster={<DownloadPoster download={d} />}
      gist={{
        text: downloadState(d),
        tone: d.next_try_at ? "amber" : "blue",
        pct: downloadPercent(d),
      }}
      nav={nav}
      link={
        channel && (
          <Button
            variant="secondary"
            size="tiny"
            className="max-lg:hidden"
            aria-label={`Open ${channel.title}`}
            onClick={() => open(d)}
          >
            Open Channel
          </Button>
        )
      }
      actions={
        <Button
          variant="tertiary"
          size="tiny"
          svgOnly
          aria-label={`Stop ${name}`}
          disabled={stop.pending}
          onClick={() => void stop.run(d)}
        >
          <X aria-hidden className="size-4" />
        </Button>
      }
      more={
        <DotsMenu size="tiny" aria-label={`More for ${name}`} width={220}>
          <MenuItem disabled={stop.pending} onSelect={() => void stop.run(d)}>
            Stop
          </MenuItem>
          {channel && (
            <MenuItem
              onSelect={() => open(d)}
            >{`Open ${channel.title}`}</MenuItem>
          )}
        </DotsMenu>
      }
      below={
        <>
          <Button
            variant="secondary"
            size="small"
            disabled={stop.pending}
            onClick={() => void stop.run(d)}
          >
            Stop
          </Button>
          {channel && (
            <Button
              variant="tertiary"
              size="small"
              onClick={() => open(d)}
            >{`Open ${channel.title}`}</Button>
          )}
        </>
      }
    />
  );
}

/** What an opened History row shows of a done or failed download. */
export function YouTubeDetail({ download: d }: { download: Download }) {
  const stop = useStopDownload();
  const open = useOpenDownload();
  const channel = useChannelOf(d);
  return (
    <div className="flex flex-col gap-3 p-4">
      <span className="text-[13px]/5 text-muted-foreground">
        {d.status === "failed"
          ? d.error
          : `${d.done} of ${plural(d.total, "video")} done.`}
      </span>
      <a
        className="self-start text-[13px]/5 break-all text-muted-foreground underline underline-offset-4 hover:text-foreground"
        href={/^https?:\/\//i.test(d.url) ? d.url : `https://${d.url}`}
        target="_blank"
        rel="noreferrer"
      >
        {d.url}
      </a>
      <div className="flex flex-wrap gap-2">
        {channel && (
          <Button
            variant="secondary"
            size="small"
            onClick={() => open(d)}
          >{`Open ${channel.title}`}</Button>
        )}
        <Button
          variant="tertiary"
          size="small"
          disabled={stop.pending}
          onClick={() => void stop.run(d)}
        >
          Clear
        </Button>
      </div>
    </div>
  );
}
