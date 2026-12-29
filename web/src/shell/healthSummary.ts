import { useSystem } from "../api/queries";
import { useVerdict } from "../health/problems";

/**
 * Kestrel's health in a few words and a colour, in step with the Health screen's verdict: green when all checks are OK,
 * amber with Warnings, red with Blocking issues or when the server cannot be reached. Null until it is known.
 */
export function useHealthSummary() {
  const { problems, ready } = useVerdict();
  const offline = useSystem().isError;
  if (!offline && !ready) return null;
  // The verdict's problems: the health rows of Needs attention (a Stuck download, Stalled Imports or a Silo Request are
  // rows too, but the Health screen does not list them) and any failing check not yet a row.
  const blocking = problems.filter((p) => p.severity === "blocking").length;
  const warning = problems.length - blocking;
  const parts = [
    blocking > 0 && `${blocking} Blocking`,
    warning > 0 && `${warning} ${warning === 1 ? "Warning" : "Warnings"}`,
  ].filter(Boolean);
  const dot: "error" | "warning" | "success" =
    offline || blocking > 0 ? "error" : warning > 0 ? "warning" : "success";
  const text = offline
    ? "Offline"
    : parts.length > 0
      ? parts.join(", ")
      : "All checks OK";
  return { text, dot };
}
