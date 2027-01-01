import { Entity } from "../components/Entity";
import { Note } from "../components/Note";
import { MiddlePath } from "../layout/MiddlePath";
import { SkeletonForm } from "../loading";
import { useState, type FormEvent } from "react";
import { ApiError, usePluginInstances } from "../api/queries";
import {
  useRootFolders,
  useSaveRootFolders,
  type RootFolders,
} from "../api/settings";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Input } from "../components/Input";

type Kind = "movies" | "series" | "music";
type Folders = RootFolders;

const kinds: { key: Kind; label: string }[] = [
  { key: "movies", label: "Movies" },
  { key: "series", label: "Series" },
  { key: "music", label: "Music" },
];

/**
 * The Root folders, shared by the wizard and Settings: one or more per kind,
 * prefilled from the server. The first of each kind is the default when adding
 * a Title. The server checks that each exists, is a directory and is writable.
 * `compact` (Settings) reads them as a list first and opens the form on Edit. Music, which a folder turns on, is only
 * offered there.
 */
export function RootFoldersForm({ compact }: { compact?: boolean }) {
  const { data, isError } = useRootFolders();
  if (isError)
    return (
      <Note variant="error" size="small">
        Could not load the root folders.
      </Note>
    );
  if (!data) return <SkeletonForm rows={2} />;
  return (
    <Form saved={data} declared={data.from_config_file} compact={compact} />
  );
}

/** What a music folder does, and what SABnzbd needs for it. */
function MusicNote({ on }: { on: boolean }) {
  const client = usePluginInstances().data?.find(
    (i) => i.contract === "download_client.v1" && i.enabled,
  );
  const category = client?.config.music_category || "music";
  return (
    <p className="text-[13px]/4.5 text-muted-foreground">
      {on
        ? `SABnzbd needs the category “${String(category)}” for albums. If it is not there, add it in SABnzbd under Config > Categories.`
        : "No folder, so Music is off. Add one to have albums in the Library."}
    </p>
  );
}

function Form({
  saved,
  declared,
  compact,
}: {
  saved: Folders;
  declared: boolean;
  compact?: boolean;
}) {
  const offered = kinds.filter((k) => compact || k.key !== "music");
  const [folders, setFolders] = useState<Pick<Folders, Kind>>(saved);
  const [editing, setEditing] = useState(!compact);
  const save = useSaveRootFolders();

  const set = (kind: Kind, list: string[]) =>
    setFolders((f) => ({ ...f, [kind]: list }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        movies: folders.movies.map((p) => p.trim()),
        series: folders.series.map((p) => p.trim()),
        ...(compact && { music: folders.music.map((p) => p.trim()) }),
      },
      { onSuccess: () => compact && setEditing(false) },
    );
  };
  const cancel = () => {
    setFolders(saved);
    save.reset();
    setEditing(false);
  };
  const fields = save.error instanceof ApiError ? save.error.fields : [];
  const otherError = save.isError && fields.length === 0;

  if (!editing)
    return (
      <div className="flex max-w-xl flex-col gap-4">
        {offered.map(({ key, label }) => (
          <section key={key} aria-label={label} className="flex flex-col gap-1">
            <h4 className="text-[13px]/4 text-muted-foreground">{label}</h4>
            <Entity.List aria-label={`${label} folders`}>
              {saved[key].map((path, i) => (
                <Entity
                  key={path}
                  right={
                    i === 0 && (
                      <Badge
                        contrast="low"
                        size="sm"
                        title={`The default ${label} folder`}
                      >
                        Default
                      </Badge>
                    )
                  }
                >
                  <Entity.Content
                    fill
                    title={<MiddlePath path={path} code />}
                  />
                </Entity>
              ))}
            </Entity.List>
            {key === "music" && <MusicNote on={saved.music.length > 0} />}
          </section>
        ))}
        <Button
          size="small"
          className="self-start"
          disabled={declared}
          onClick={() => setEditing(true)}
        >
          Edit Root Folders
        </Button>
        {declared && (
          <Note size="small">
            The Config File sets the root folders, so they cannot be changed
            here. Change the file and restart Kestrel instead.
          </Note>
        )}
      </div>
    );

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-5">
      {offered.map(({ key, label }) => (
        <fieldset key={key} disabled={declared} className="flex flex-col gap-2">
          <legend className="text-[13px]/4 mb-1 text-muted-foreground">
            {label}
          </legend>
          {folders[key].map((path, i) => {
            const name = `${label} folder ${i + 1}`;
            const problem = fields.find((f) => f.field === `${key}[${i}]`);
            return (
              <div key={i} className="flex items-start gap-2">
                <Input
                  size="small"
                  aria-label={name}
                  error={problem?.message}
                  mono
                  className="min-w-0 flex-1"
                  value={path}
                  onChange={(e) =>
                    set(
                      key,
                      folders[key].map((p, j) =>
                        j === i ? e.target.value : p,
                      ),
                    )
                  }
                />
                {i === 0 ? (
                  <span className="text-[13px]/4 flex h-8 w-[5.5rem] shrink-0 items-center justify-center text-muted-foreground">
                    Default
                  </span>
                ) : (
                  <Button
                    size="small"
                    aria-label={`Make ${name} the default`}
                    className="shrink-0"
                    onClick={() =>
                      set(key, [
                        path,
                        ...folders[key].filter((_, j) => j !== i),
                      ])
                    }
                  >
                    Make Default
                  </Button>
                )}
                <Button
                  size="small"
                  aria-label={`Remove ${name}`}
                  disabled={key !== "music" && folders[key].length === 1}
                  onClick={() =>
                    set(
                      key,
                      folders[key].filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove
                </Button>
              </div>
            );
          })}
          {key === "music" && <MusicNote on={folders.music.length > 0} />}
          <Button
            size="small"
            aria-label={`Add ${label} folder`}
            className="self-start"
            onClick={() => set(key, [...folders[key], ""])}
          >
            Add Folder
          </Button>
          {fields
            .filter((f) => f.field === key)
            .map((f) => (
              <Note key={f.field} variant="error" size="small">
                {f.message}
              </Note>
            ))}
        </fieldset>
      ))}
      <p className="text-[13px]/4.5 text-muted-foreground">
        Each folder must exist and be writable by Kestrel. Keep them on the same
        mount as your downloads so Imports can hardlink.
      </p>
      {otherError && (
        <Note variant="error" size="small">
          Could not save. Try again.
        </Note>
      )}
      {save.isSuccess && (
        <Note variant="success" size="small">
          Saved.
        </Note>
      )}
      <div className="flex gap-2">
        <Button
          size="small"
          variant="primary"
          typeName="submit"
          disabled={save.isPending || declared}
        >
          Save Root Folders
        </Button>
        {compact && (
          <Button size="small" onClick={cancel}>
            Cancel
          </Button>
        )}
      </div>
      {declared && (
        <Note size="small">
          The Config File sets the root folders, so they cannot be changed here.
          Change the file and restart Kestrel instead.
        </Note>
      )}
    </form>
  );
}
