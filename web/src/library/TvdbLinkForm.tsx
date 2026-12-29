import { useState, type FormEvent } from "react";
import { ApiError, useLinkSeries } from "../api/queries";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { Note } from "../components/Note";

/** For a Series Kestrel cannot find on TheTVDB: asks for its id or link there. */
export function TvdbLinkForm({
  tmdbId,
  title,
  onLinked,
}: {
  tmdbId: number;
  title: string;
  onLinked?: () => void;
}) {
  const link = useLinkSeries();
  const [tvdb, setTvdb] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    link.mutate({ tmdbId, tvdb }, { onSuccess: onLinked });
  };
  return (
    <form onSubmit={submit} className="flex max-w-md flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        Kestrel could not find {title} on TheTVDB. Paste its TheTVDB link or id.
      </p>
      <div className="flex gap-2">
        <Input
          size="small"
          className="flex-1"
          value={tvdb}
          onChange={(e) => setTvdb(e.target.value)}
          // The menu around it would take these keys for its own list.
          onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
          placeholder="thetvdb.com/series/…"
          aria-label={`TheTVDB link or id for ${title}`}
        />
        <Button
          size="small"
          typeName="submit"
          loading={link.isPending}
          disabled={!tvdb.trim()}
        >
          Save
        </Button>
      </div>
      {link.error && (
        <Note variant="error" size="small">
          {link.error instanceof ApiError
            ? (link.error.fields[0]?.message ?? link.error.message)
            : "Could not save it."}
        </Note>
      )}
    </form>
  );
}
