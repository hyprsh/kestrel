// The Health screen: the verdict first, in words, then what runs now, the checks in groups and the background jobs. The
// header's status says the version, the uptime and how fresh the checks are.
import { Note } from "../components/Note";
import { useEffect, useId, useRef } from "react";
import { useAttention, useStatus } from "../api/attention";
import { useJobs, useRunJob } from "../api/jobs";
import { SkeletonRows } from "../loading";
import { currentPlace } from "../place";
import { ago, span, useNow } from "../time";
import { useReport } from "../toasts";
import { BackgroundJobs } from "../activity/BackgroundJobs";
import type { Running } from "../activity/running";
import { RunningNow } from "../activity/RunningNow";
import { useSearchAll } from "../activity/useSearchAll";
import { PanelContent, SidePanel } from "../layout/SidePanel";
import { usePhone } from "../responsive";
import { HealthGroups } from "./HealthGroups";
import { healthOf } from "./tiles";
import { Verdict } from "./Verdict";
import { useVerdict } from "./problems";
import { Button } from "../components/Button";
import { DotsMenu, MenuItem } from "../components/Menu";

/** Runs the Health loop, which checks everything again; when its pass ends the status and the rows are read again. */
function useRunChecks() {
  const status = useStatus();
  const attention = useAttention();
  const run = useRunJob();
  const report = useReport();
  const ran = useJobs().data?.items.find((j) => j.name === "health")?.last_run
    ?.finished_at;
  const seen = useRef(ran);
  useEffect(() => {
    if (ran === seen.current) return;
    seen.current = ran;
    void status.refetch();
    void attention.refetch();
    // Only a new pass of the loop reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ran]);
  return {
    pending: run.isPending,
    run: () =>
      void report(run.mutateAsync("health"), {
        failed: "Could not run the checks",
      }),
  };
}

/** The Checks section: "10 ok · 1 failing" over the checks in their groups. */
function HealthChecks() {
  const status = useStatus();
  const title = useId();
  let body;
  let counts: string | null = null;
  if (status.isPending) body = <SkeletonRows count={4} />;
  else if (!status.data)
    body = <Note variant="error">Health could not be loaded.</Note>;
  else {
    const { groups, failing, warnings, ok } = healthOf(status.data);
    counts = [
      `${ok} ok`,
      `${failing} failing`,
      warnings > 0 && `${warnings} ${warnings === 1 ? "warning" : "warnings"}`,
    ]
      .filter(Boolean)
      .join(" · ");
    body = <HealthGroups groups={groups} />;
  }
  return (
    <section aria-labelledby={title} className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h3
          id={title}
          className="text-base font-semibold tracking-tight flex-1"
        >
          Checks
        </h3>
        {counts && (
          <span className="text-[13px]/4 text-muted-foreground">{counts}</span>
        )}
      </div>
      {body}
    </section>
  );
}

/** A phone's menu also runs the checks; a desktop has the button beside it. */
function HealthMenu({ phone }: { phone: boolean }) {
  const searchAll = useSearchAll();
  const checks = useRunChecks();
  return (
    <DotsMenu aria-label="Health actions" width={220}>
      {phone && (
        <MenuItem disabled={checks.pending} onSelect={checks.run}>
          Run Checks Again
        </MenuItem>
      )}
      <MenuItem disabled={searchAll.blocked} onSelect={searchAll.run}>
        Search All Wanted
      </MenuItem>
    </DotsMenu>
  );
}

/** The screen's one button. */
function RunChecksButton() {
  const checks = useRunChecks();
  return (
    <Button
      variant="default"
      size="small"
      loading={checks.pending}
      onClick={checks.run}
    >
      Run Checks Again
    </Button>
  );
}

/** "Kestrel 1.8.2 · up 6 d 4 h · checked 1 min ago", in the header; nothing until the status is known. */
function HealthFooter() {
  const status = useStatus();
  const now = useNow();
  if (!status.data) return null;
  const { version, started_at } = status.data;
  const parts = [
    `Kestrel ${version}`,
    `up ${span(now - Date.parse(started_at))}`,
    `checked ${ago(new Date(status.dataUpdatedAt).toISOString(), now)}`,
  ];
  return <span>{parts.join(" · ")}</span>;
}

/** The verdict at the top of the content: what is wrong and where it gets fixed, or "All good". */
function HealthVerdict() {
  const { problems, ready } = useVerdict();
  const status = useStatus().data;
  if (!ready || !status) return null;
  const { failing, warnings, ok } = healthOf(status);
  // The one problem is all that is wrong when nothing else fails or warns.
  return (
    <Verdict
      problems={problems}
      checks={ok + failing + warnings}
      restFine={failing + warnings <= 1}
    />
  );
}

/**
 * The verdict, what runs now (only while something does), the checks and the background jobs, in one column. The
 * sections have ids so a place can scroll to them: "/health/checks", "/health/running" and "/health/jobs".
 */
export function Health({
  running,
  onOpenAdoption,
  onOpenTitle,
}: {
  running: Running[];
  onOpenAdoption: () => void;
  onOpenTitle: (id: number) => void;
}) {
  const phone = usePhone();
  // A place that names a section (the Running indicator's "/health/jobs") opens scrolled to it.
  useEffect(() => {
    const { section } = currentPlace();
    if (section)
      document.getElementById(`health-${section}`)?.scrollIntoView?.();
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanel
        title="Health"
        actions={
          <>
            {!phone && <RunChecksButton />}
            <HealthMenu phone={phone} />
          </>
        }
        footer={<HealthFooter />}
      />
      <PanelContent>
        <div
          role="region"
          aria-label="Health"
          className="mx-auto flex w-full max-w-6xl flex-col gap-8"
        >
          <HealthVerdict />
          {running.length > 0 && (
            <div id="health-running">
              <RunningNow
                running={running}
                onOpenAdoption={onOpenAdoption}
                onOpenTitle={onOpenTitle}
              />
            </div>
          )}
          <div id="health-checks">
            <HealthChecks />
          </div>
          <div id="health-jobs">
            <BackgroundJobs onOpenTitle={onOpenTitle} />
          </div>
        </div>
      </PanelContent>
    </div>
  );
}
