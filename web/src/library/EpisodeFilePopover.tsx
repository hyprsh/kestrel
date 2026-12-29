import { useEffect, useRef, useState, type ReactElement } from "react";
import type { Episode } from "../api/queries";
import { StatusDot } from "../components/StatusDot";
import { cx } from "../ui";
import { dotOf, size, type Dot } from "./bits";
import { baseName } from "./cellDetail";
import type { MediaFacts } from "./media";
import { ReleaseFacts, type Row } from "./ReleaseFacts";
import { lastSearchLine } from "./WantedLine";
import { Button } from "../components/Button";
import { Popover } from "../components/Popover";

type EpisodeCell = NonNullable<Episode["versions"]["hd"]>;
type EpisodeFile = NonNullable<EpisodeCell["file"]>;

/** What the popover knows of a file; the fields an Episode's file and a Movie's FileSummary share. */
type FileFacts = MediaFacts & {
  path: string;
  release_name?: string;
  size: number;
  imported_at?: string;
  release_group?: string | null;
  score?: number | null;
  custom_formats?: { name: string; score: number }[];
};

/** "Oct 20" for a date this year, "Oct 20, 2024" for another; "" for an unreadable one. */
export function importedOn(iso: string | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}

/** Copies text, trying the Clipboard API first and a hidden textarea after it; resolves whether it worked. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }
}

/** A path on one line that gives up its start, not its end: "\u2026/Season 05/Breaking Bad - S05E01.mkv". The full path is its tooltip. */
export function EndOfPath({
  path,
  className,
}: {
  path: string;
  className?: string;
}) {
  // The right-to-left box clips and ellipsises at the start; <bdi> keeps the slashes and dots of the path in reading order.
  return (
    <span
      dir="rtl"
      title={path}
      className={cx(
        "font-mono text-xs block min-w-0 truncate text-left text-muted-foreground",
        className,
      )}
    >
      <bdi>{path}</bdi>
    </span>
  );
}

/**
 * The popover of a file: a header with a status dot and `heading`, the release name in mono, a grid of what is known of it
 * (Quality, Video, Audio, Size, Imported, Score), the Custom Formats it matched with their points, the path (its start cut off,
 * the file name kept), and the buttons: Upgrade Search when `onUpgrade` is given, Manual Search… when `onManual` is, and Copy Path. A row the data lacks is
 * left out, never guessed. Keys pressed in it stay out of the grid or the pane, apart from the Escape and Tab the popover
 * handles itself.
 */
export function FileDetailsPopover({
  label,
  heading,
  dot,
  file,
  note,
  lastSearch,
  trigger,
  onUpgrade,
  onManual,
  position = "bottom-end",
}: {
  label: string;
  heading: string;
  dot: Dot;
  file: FileFacts;
  note?: string;
  /** When the Version or episode was last searched, with what came of it; a row of the grid. */
  lastSearch?: string;
  trigger: ReactElement;
  onUpgrade?: () => void;
  onManual?: () => void;
  position?: "bottom-start" | "bottom-end";
}) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copyPath = () => {
    void copyText(file.path).then((ok) => {
      setCopy(ok ? "copied" : "failed");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopy("idle"), 2000);
    });
  };
  const on = importedOn(file.imported_at);
  const extra: Row[] = [];
  if (on) extra.push(["Imported", on]);
  if (lastSearch) extra.push(["Searched", lastSearch]);
  // The path's end is the file name; a release name that is the same name (with or without its extension) adds nothing.
  const fileName = baseName(file.path);
  const releaseName =
    file.release_name &&
    file.release_name !== fileName &&
    file.release_name !== fileName.replace(/\.[^.]+$/, "")
      ? file.release_name
      : "";
  return (
    <Popover trigger={trigger} label={label} position={position} width={340}>
      {({ close }) => (
        <div
          // The grid's arrows and Space, and the detail's Escape, must not fire; the popover keeps Escape and Tab.
          onKeyDown={(e) =>
            e.key !== "Escape" && e.key !== "Tab" && e.stopPropagation()
          }
          className="flex flex-col gap-2.5"
        >
          <div className="flex items-center gap-2">
            <StatusDot
              state={dot.state}
              variant={dot.variant}
              label={false}
              title={null}
              aria-hidden
            />
            <p className="text-sm font-medium">{heading}</p>
          </div>
          {releaseName && (
            <p className="font-mono text-xs break-all text-muted-foreground">
              {releaseName}
            </p>
          )}
          <ReleaseFacts
            layout="narrow"
            facts={{
              ...file,
              size: size(file.size),
              group: file.release_group,
              formats: file.custom_formats?.map((f) => ({
                name: f.name,
                points: f.score,
              })),
            }}
            extra={extra}
          />
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
          <EndOfPath path={file.path} />
          <div className="flex flex-wrap gap-2">
            {onUpgrade && (
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  close();
                  onUpgrade();
                }}
              >
                Upgrade Search
              </Button>
            )}
            {onManual && (
              <Button
                variant="secondary"
                size="small"
                onClick={() => {
                  close();
                  onManual();
                }}
              >
                Manual Search…
              </Button>
            )}
            <Button variant="tertiary" size="small" onClick={copyPath}>
              {copy === "copied" ? "Copied" : "Copy Path"}
            </Button>
          </div>
          <span className="sr-only" aria-live="polite">
            {copy === "copied"
              ? "Copied to clipboard"
              : copy === "failed"
                ? "Copy failed. Select the path and copy it manually."
                : ""}
          </span>
          {copy === "failed" && (
            <p className="text-xs text-destructive">
              Copy failed. Select the path and copy it manually.
            </p>
          )}
        </div>
      )}
    </Popover>
  );
}

/**
 * The popover of a filled episode cell: `heading` names the cell ("S05E01 \u00b7 Standard"), the cell's state is its dot, and
 * Upgrade Search runs the automatic search for a better Release in this Slot.
 */
export function EpisodeFilePopover({
  label,
  heading,
  cell,
  file,
  trigger,
  onUpgrade,
  onManual,
}: {
  label: string;
  heading: string;
  cell: EpisodeCell;
  file: EpisodeFile;
  trigger: ReactElement;
  onUpgrade?: () => void;
  onManual?: () => void;
}) {
  const others = file.episode_ids.length;
  return (
    <FileDetailsPopover
      label={`${label} file`}
      heading={heading}
      dot={dotOf(cell.state, false)}
      file={{ ...file, score: cell.score }}
      note={others > 1 ? `This file holds ${others} episodes` : undefined}
      lastSearch={
        cell.last_search
          ? lastSearchLine(cell.last_search, Date.now()).replace(
              /^Last searched /,
              "",
            )
          : undefined
      }
      trigger={trigger}
      onUpgrade={onUpgrade}
      onManual={onManual}
    />
  );
}
