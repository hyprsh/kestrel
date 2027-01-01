import { Bell, Download, Folder, Plus, Tv } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { useRootFolders } from "../api/settings";
import {
  useChannels,
  useLinkShow,
  type useAddDownload,
  type useFollow,
} from "../api/youtube";
import { CommandMenuGroup, CommandMenuList } from "../components/CommandMenu";
import { Note } from "../components/Note";
import { Separator } from "../components/ui/separator";
import { usePhone } from "../responsive";
import { existingLabel } from "../youtube/Following";
import type { LinkKind } from "../youtube/link";
import { useChoiceLabel, type Choice } from "./AddFlow";
import { matches, Page, PhoneAction, RootRows } from "./Page";
import { Hints, Row } from "./Rows";

/** A pasted YouTube link and what it names. */
export type PastedLink = { url: string; kind: LinkKind };

export const linkName: Record<LinkKind, string> = {
  video: "YouTube Video",
  playlist: "YouTube Playlist",
  channel: "YouTube Channel",
};

/** What a link brings, in a few words. */
export const linkNote: Record<LinkKind, string> = {
  video: "Video",
  playlist: "Playlist",
  channel: "Channel · its newest 50 videos",
};

/**
 * A YouTube link as a page inside the menu, like a Title's: the show its videos go into, the Root folder when there is more
 * than one, and the rows that download and follow. What is left alone is not sent, so that the server decides.
 */
export function YouTubeFlow({
  link,
  trail,
  query,
  inputRef,
  addRef,
  request,
  following,
  onDownload,
  onFollow,
  onPush,
  onPop,
}: {
  link: PastedLink;
  trail: Choice[];
  query: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Receives the function that downloads with the choices as they stand (⌘↵ on the page). */
  addRef: RefObject<(() => void) | null>;
  request: ReturnType<typeof useAddDownload>;
  following: ReturnType<typeof useFollow>;
  onDownload: (choices: { show?: string; root_folder?: string }) => void;
  onFollow: (choices: {
    show?: string;
    root_folder?: string;
    existing: boolean;
  }) => void;
  onPush: (c: Choice) => void;
  onPop: () => void;
}) {
  const phone = usePhone();
  const choiceLabel = useChoiceLabel();
  const lookup = useLinkShow(link.url);
  const channels = useChannels().data ?? [];
  const roots = useRootFolders().data?.series ?? [];
  // Null while the default stands.
  const [show, setShow] = useState<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);

  // The last request may be for another link.
  const mine = request.variables?.url === link.url;
  const pending = mine && request.isPending;
  const suggested = lookup.data || "Picked by Kestrel";
  const summary = [show ?? lookup.data, root ?? roots[0]]
    .filter(Boolean)
    .join(" · ");
  const choices = {
    ...(show !== null && { show }),
    ...(root !== null && { root_folder: root }),
  };
  const download = () => onDownload(choices);
  const followed = following.variables?.url === link.url;
  const { kind } = link;
  useEffect(() => {
    addRef.current = download;
    return () => {
      addRef.current = null;
    };
  });

  const pageRows = () => {
    const rows = [
      matches(query, "Show", show ?? suggested) && (
        <Row
          key="show"
          icon={<Tv />}
          title="Show"
          sub={show ?? (lookup.isPending ? "Looking it up…" : suggested)}
          trail={show === null ? "Default" : "Changed"}
          trailTone={show === null ? undefined : "accent"}
          chevron={phone}
          run={() => onPush({ id: "show" })}
        />
      ),
      roots.length > 1 && matches(query, "Root Folder", root ?? roots[0]) && (
        <Row
          key="root"
          icon={<Folder />}
          title="Root Folder"
          sub={root ?? roots[0]}
          trail={root === null ? "Default" : "Changed"}
          trailTone={root === null ? undefined : "accent"}
          chevron={phone}
          run={() => onPush({ id: "root" })}
        />
      ),
    ].filter(Boolean);
    return (
      <>
        {rows.length > 0 && (
          <CommandMenuGroup heading="Choices">{rows}</CommandMenuGroup>
        )}
        {(!phone || kind !== "video") && (
          <CommandMenuGroup>
            {!phone && matches(query, "Download") && (
              <Row
                icon={<Download />}
                title="Download"
                sub={summary}
                keys={[{ meta: true, key: "↵" }]}
                disabled={pending}
                run={download}
              />
            )}
            {kind !== "video" && matches(query, "Follow") && (
              <Row
                icon={<Bell />}
                title="Follow"
                sub="New videos come by themselves"
                chevron
                run={() => onPush({ id: "follow" })}
              />
            )}
          </CommandMenuGroup>
        )}
      </>
    );
  };

  const showRows = () => {
    // As long as the server keeps it.
    const name = query.trim().slice(0, 100);
    const pick = (to: string | null) => () => {
      setShow(to);
      onPop();
    };
    const others = [
      ...new Set([
        ...(show === null ? [] : [show]),
        ...channels.map((c) => c.title),
      ]),
    ].filter((t) => t !== lookup.data);
    const taken = [lookup.data ?? "", ...others].some(
      (t) => t.toLowerCase() === name.toLowerCase(),
    );
    return (
      <CommandMenuGroup>
        {matches(query, suggested) && (
          <Row
            icon={<Tv />}
            title={suggested}
            sub={
              lookup.isPending
                ? "Looking it up…"
                : "Where the videos go unless told otherwise"
            }
            check={show === null}
            run={pick(null)}
          />
        )}
        {others
          .filter((t) => matches(query, t))
          .map((t) => (
            <Row
              key={t}
              icon={<Tv />}
              title={t}
              check={t === show}
              run={pick(t)}
            />
          ))}
        {name && !taken && (
          <Row icon={<Plus />} title={`New show “${name}”`} run={pick(name)} />
        )}
      </CommandMenuGroup>
    );
  };

  const followRows = () =>
    kind !== "video" && (
      <CommandMenuGroup>
        {[false, true].map((existing) => {
          const title = existing ? existingLabel[kind] : "Only new videos";
          return (
            matches(query, title) && (
              <Row
                key={title}
                icon={existing ? <Download /> : <Bell />}
                title={title}
                sub={summary}
                disabled={followed && following.isPending}
                run={() => onFollow({ ...choices, existing })}
              />
            )
          );
        })}
      </CommandMenuGroup>
    );

  const level = trail.at(-1);
  return (
    <Page
      crumbs={[linkName[link.kind], ...trail.map(choiceLabel)]}
      inputRef={inputRef}
      onPop={onPop}
      field={level?.id === "show" ? "Filter, or name a new show…" : undefined}
    >
      {!level && (
        <div className="shrink-0">
          <div className="flex flex-col gap-1 px-4 py-3.5">
            <div className="text-base font-semibold tracking-tight">
              {linkName[link.kind]}
            </div>
            <p className="text-xs truncate text-muted-foreground">{link.url}</p>
            {link.kind === "channel" && (
              <p className="text-xs text-muted-foreground">
                Download brings its newest 50 videos.
              </p>
            )}
          </div>
          <Separator />
        </div>
      )}
      {!level && lookup.isError && (
        <div className="shrink-0 px-3 pt-2">
          <Note variant="warning" size="small">
            Could not look up the show: {lookup.error.message}
          </Note>
        </div>
      )}
      {mine && request.isError && (
        <div className="shrink-0 px-3 pt-2">
          <Note variant="error" size="small">
            {request.error.message}
          </Note>
        </div>
      )}
      {followed && following.isError && (
        <div className="shrink-0 px-3 pt-2">
          <Note variant="error" size="small">
            {following.error.message}
          </Note>
        </div>
      )}
      <CommandMenuList>
        {!level ? (
          pageRows()
        ) : level.id === "show" ? (
          showRows()
        ) : level.id === "follow" ? (
          followRows()
        ) : (
          <RootRows
            roots={roots}
            root={root}
            onChoose={(r) => {
              setRoot(r);
              onPop();
            }}
          />
        )}
      </CommandMenuList>
      {phone && !level && (
        <PhoneAction
          label="Download"
          summary={summary}
          loading={pending}
          onClick={download}
        />
      )}
      <Hints
        hints={
          level
            ? [
                { label: "Choose", keys: [{ key: "↵" }] },
                { label: "Back", keys: [{ key: "Esc" }] },
              ]
            : [
                { label: "Change", keys: [{ key: "↵" }] },
                { label: "Download", keys: [{ meta: true, key: "↵" }] },
                { label: "Back", keys: [{ key: "Esc" }] },
              ]
        }
      />
    </Page>
  );
}
