import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { useContext, useEffect, useState, type FormEvent } from "react";
import { PrimaryDraft } from "./recipe";
import { ApiError } from "../api/queries";
import {
  useLanguageRegion,
  useSaveLanguageRegion,
  type LanguageRegion,
} from "../api/settings";
import { useReport } from "../toasts";
import { SkeletonForm } from "../loading";
import { Button } from "../components/Button";
import { Input } from "../components/Input";

type Language = LanguageRegion["primary_language"];

const languages: { value: Language; label: string; country: string }[] = [
  { value: "en", label: "English", country: "US" },
  { value: "de", label: "German", country: "DE" },
  { value: "fr", label: "French", country: "FR" },
];

/**
 * The household's Primary Language and release-date country, shared by the
 * wizard and Settings. Picking a language prefills the country (US, DE, FR);
 * the country stays editable.
 */
export function LanguageForm() {
  const { data, isError } = useLanguageRegion();
  if (isError)
    return (
      <Note variant="error" size="small">
        Could not load the language settings.
      </Note>
    );
  if (!data) return <SkeletonForm rows={2} />;
  // A re-mount when the saved Language changes puts the form back on it.
  return <Form key={data.primary_language} saved={data} />;
}

function Form({ saved }: { saved: LanguageRegion }) {
  const declared = saved.from_config_file;
  const [language, setLanguage] = useState<Language>(saved.primary_language);
  const [country, setCountry] = useState(saved.release_date_country);
  const save = useSaveLanguageRegion();
  const report = useReport();
  // The wizard's Profiles step names the language picked here before it is saved.
  const setDraft = useContext(PrimaryDraft)?.setDraft;
  useEffect(() => {
    setDraft?.(language);
    return () => setDraft?.(undefined);
  }, [language, setDraft]);

  const pick = (value: Language) => {
    setLanguage(value);
    setCountry(languages.find((l) => l.value === value)?.country ?? country);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void report(
      save.mutateAsync({
        primary_language: language,
        release_date_country: country.trim().toUpperCase(),
      }),
      { done: "Language saved" },
    );
  };

  return (
    <form onSubmit={submit} className="flex max-w-md flex-col gap-3">
      <p className="text-[13px]/4.5 text-muted-foreground">
        The Primary Language sets the required audio of your Profiles, what DL
        and MULTi mean in release names, and the language of title search.
        Changing it later re-scores every file you already have under the new
        Profiles, without renaming or searching.
      </p>
      <Select
        size="small"
        label="Primary Language"
        value={language}
        disabled={declared}
        onChange={(e) => pick(e.target.value as Language)}
        options={languages.map((l) => ({ value: l.value, label: l.label }))}
      />
      <Input
        size="small"
        label="Release-date country"
        maxLength={2}
        value={country}
        disabled={declared}
        onChange={(e) => setCountry(e.target.value.toUpperCase())}
        className="w-24"
      />
      <p className="text-[13px]/4.5 text-muted-foreground">
        The country decides when a Title counts as released. It follows the
        language until you edit it.
      </p>
      {save.isError && (
        <Note variant="error" size="small">
          {save.error instanceof ApiError && save.error.status === 422
            ? save.error.message
            : "Could not save. Try again."}
        </Note>
      )}
      <Button
        size="small"
        variant="primary"
        typeName="submit"
        disabled={save.isPending || declared}
        className="self-start"
      >
        Save Language
      </Button>
      {declared && (
        <Note size="small">
          The Config File sets the language and country, so they cannot be
          changed here. Change the file and restart Kestrel instead.
        </Note>
      )}
    </form>
  );
}
