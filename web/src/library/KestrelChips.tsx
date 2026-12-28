// chrome: domain-visual
// The Kestrel block of a Title's header: one row of chips after the overview. Slot chips come from TitleBadges; this file holds the others,
// each a small button whose popover says its full sentence: monitoring and the Cutoff, the release, and who requested the Title (a link to their Request).
import type { MouseEvent } from "react";
import type { TitleDetail } from "../api/queries";
import { placePath, useOpenPlace } from "../place";
import { sourceName } from "../requests/source";
import { isMonitored, useMonitoringText } from "./MonitorButton";
import { Button, ButtonLink } from "../components/Button";
import { Popover } from "../components/Popover";

const chipClass = "text-xs shrink-0 bg-muted px-2 whitespace-nowrap";

/** A chip with its full sentence in a popover (and as its tooltip). */
export function SentenceChip({
  text,
  sentence,
  name,
}: {
  text: string;
  sentence: string;
  name: string;
}) {
  return (
    <Popover
      trigger={
        <Button
          variant="tertiary"
          size="tiny"
          title={sentence}
          aria-label={`${name}: ${sentence}`}
          className={chipClass}
        >
          {text}
        </Button>
      }
      label={name}
      position="bottom-start"
      width={320}
    >
      <p className="text-[13px]/4">{sentence}</p>
    </Popover>
  );
}

export const monitoringChip = (title: TitleDetail): string =>
  isMonitored(title) ? "Monitored" : "Not monitored";

export function MonitoringChip({ title }: { title: TitleDetail }) {
  const sentence = useMonitoringText(title);
  return (
    <SentenceChip
      name="Kestrel monitoring"
      text={monitoringChip(title)}
      sentence={sentence}
    />
  );
}

const medium = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const when = (iso: string) => medium.format(new Date(iso));

/** The chip of a Request: who asked and through what, linking to the Requests screen filtered to it. */
export function RequestChips({ title }: { title: TitleDetail }) {
  const openPlace = useOpenPlace();
  return title.requests.map((r) => {
    const path = placePath("requests", "", String(r.id));
    const sentence = `Requested by ${r.requester_name} via ${sourceName(r.source)} on ${when(r.created_at)}. Open the Request.`;
    return (
      <ButtonLink
        key={r.id}
        href={`.${path}`}
        variant="tertiary"
        size="tiny"
        title={sentence}
        aria-label={`Request: ${sentence}`}
        className={chipClass}
        onClick={(e: MouseEvent<HTMLElement>) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          openPlace(path);
        }}
      >
        {`Requested by ${r.requester_name} · ${sourceName(r.source)}`}
      </ButtonLink>
    );
  });
}
