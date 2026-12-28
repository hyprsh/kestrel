// Segments that switch what is shown below, on Base UI's Tabs with shadcn's pill list.
import { Tabs as Base } from "@base-ui/react/tabs";

type Tab = { value: string; title: string };

export function Tabs({
  tabs,
  selected,
  onChange,
  ...rest
}: {
  tabs: readonly Tab[];
  selected: string;
  onChange: (value: string) => void;
  "aria-label": string;
}) {
  return (
    <Base.Root value={selected} onValueChange={(v) => onChange(v as string)}>
      <Base.List
        activateOnFocus
        className="flex max-w-full gap-1 overflow-x-auto rounded-4xl bg-muted p-1"
        {...rest}
      >
        {tabs.map((t) => (
          <Base.Tab
            key={t.value}
            value={t.value}
            className="rounded-4xl px-3 py-1 text-sm whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/30 data-active:bg-background data-active:text-foreground data-active:shadow-sm"
          >
            {t.title}
          </Base.Tab>
        ))}
      </Base.List>
    </Base.Root>
  );
}
