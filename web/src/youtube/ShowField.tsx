// The show videos go into: the one suggested, another there is, or a new name.
import { useState } from "react";
import { useChannels } from "../api/youtube";
import { Input } from "../components/Input";
import { Select } from "../components/Select";

// Not a name anyone can type.
const fresh = "\0new";

/**
 * `value` is null while the suggestion stands, so that it is not sent and the server decides; "" while a new show
 * has no name yet.
 */
export function ShowField({
  suggested,
  value,
  onChange,
}: {
  suggested: string;
  value: string | null;
  onChange: (show: string | null) => void;
}) {
  const [naming, setNaming] = useState(false);
  const titles = (useChannels().data ?? []).map((c) => c.title);
  const names = [...new Set([suggested, ...titles])];
  return (
    <>
      <Select
        className="min-w-40"
        label="Show"
        value={naming ? fresh : (value ?? suggested)}
        options={[
          ...names.map((n) => ({ value: n, label: n })),
          { value: fresh, label: "New show…" },
        ]}
        onChange={(e) => {
          const next = e.target.value;
          setNaming(next === fresh);
          onChange(next === fresh ? "" : next);
        }}
      />
      {naming && (
        <Input
          className="min-w-40"
          label="Show name"
          value={value ?? ""}
          maxLength={100}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  );
}
