import { StatusDot } from "../components/StatusDot";
import { useSystem } from "../api/queries";
import { versionLabel } from "../about/versionLabel";

/** The status dot and the version: in the top bar on a desktop, in the More sheet on a phone. */
export function ServerStatus() {
  const { data, isError } = useSystem();
  return (
    <span className="text-[13px]/4 shrink-0 text-muted-foreground">
      <StatusDot
        state={isError ? "error" : data ? "success" : "pending"}
        label={
          isError
            ? "Offline"
            : data
              ? `Kestrel ${versionLabel(data.version, data.commit)}`
              : "Connecting…"
        }
      />
    </span>
  );
}
