import { Note } from "../components/Note";
import { SkeletonForm } from "../loading";
import { useState, type FormEvent } from "react";
import { ApiError } from "../api/queries";
import { useMetadata, useSaveMetadata } from "../api/settings";
import { Button } from "../components/Button";
import { Input } from "../components/Input";

/**
 * The metadata provider keys: an override of the TMDB and TheTVDB keys Kestrel
 * ships with or reads from the environment. The keys are secrets, so the page
 * only learns whether an override is set and never shows it again.
 */
export function ProviderKeysForm() {
  const settings = useMetadata();
  const patch = useSaveMetadata();
  const [tmdb, setTmdb] = useState("");
  const [tvdb, setTvdb] = useState("");
  if (!settings.data) return <SkeletonForm rows={2} />;
  const set = settings.data;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const metadata: { tmdb_api_key?: string; tvdb_api_key?: string } = {};
    if (tmdb.trim()) metadata.tmdb_api_key = tmdb.trim();
    if (tvdb.trim()) metadata.tvdb_api_key = tvdb.trim();
    patch.mutate(metadata, { onSuccess: () => (setTmdb(""), setTvdb("")) });
  };
  const clear = (which: "tmdb_api_key" | "tvdb_api_key") =>
    patch.mutate({ [which]: "" });

  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
      <Input
        size="small"
        label="TMDB API key"
        type="password"
        autoComplete="off"
        value={tmdb}
        onChange={(e) => setTmdb(e.target.value)}
        placeholder={
          set.tmdb_api_key_set ? "Override saved" : "Using the built-in key"
        }
      />
      {set.tmdb_api_key_set && (
        <Button
          size="small"
          disabled={patch.isPending}
          onClick={() => clear("tmdb_api_key")}
          className="self-start"
        >
          Remove TMDB Override
        </Button>
      )}
      <Input
        size="small"
        label="TheTVDB API key"
        type="password"
        autoComplete="off"
        value={tvdb}
        onChange={(e) => setTvdb(e.target.value)}
        placeholder={
          set.tvdb_api_key_set ? "Override saved" : "Using the built-in key"
        }
      />
      {set.tvdb_api_key_set && (
        <Button
          size="small"
          disabled={patch.isPending}
          onClick={() => clear("tvdb_api_key")}
          className="self-start"
        >
          Remove TheTVDB Override
        </Button>
      )}
      {patch.isError && (
        <Note variant="error" size="small">
          {patch.error instanceof ApiError
            ? patch.error.message
            : "Could not save. Try again."}
        </Note>
      )}
      <Button
        size="small"
        variant="primary"
        typeName="submit"
        disabled={patch.isPending || (!tmdb.trim() && !tvdb.trim())}
        className="self-start"
      >
        Save Keys
      </Button>
    </form>
  );
}
