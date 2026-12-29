import { SidebarItem } from "./SidebarItem";
import { StatusDot } from "../components/StatusDot";
import { HeartPulse } from "lucide-react";
import { useSystem } from "../api/queries";
import { useVerdict } from "../health/problems";
import { useOpenPlace } from "../place";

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

/**
 * The sidebar's Health item: an icon with a status dot, its name saying it in full ("Health · 1 Blocking, 2 Warnings",
 * "Offline"). It opens the Health screen, where it shows as the current page.
 */
export function HealthButton({ active }: { active?: boolean }) {
  const openPlace = useOpenPlace();
  const summary = useHealthSummary();
  if (!summary) return null;
  const label =
    summary.text === "Offline" ? summary.text : `Health · ${summary.text}`;
  return (
    <SidebarItem
      label={label}
      // "Health · 1 Blocking, 2 Warnings" is cut off in the sidebar.
      title={label}
      icon={
        <span className="relative inline-flex">
          <HeartPulse />
          <span className="absolute -top-1 -right-1 inline-flex">
            <StatusDot state={summary.dot} label={false} aria-hidden="true" />
          </span>
        </span>
      }
      current={active}
      onClick={() => openPlace("/health")}
    />
  );
}
