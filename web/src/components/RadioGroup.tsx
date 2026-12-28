// One choice from a short list, on Base UI's RadioGroup with shadcn's styles.
import { Radio } from "@base-ui/react/radio";
import { RadioGroup as Base } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  "aria-label": string;
  name?: string;
  value?: string;
  onChange: (value: string) => void;
  className?: string;
  children: ReactNode;
};

export function RadioGroup({ onChange, className, children, ...rest }: Props) {
  return (
    <Base
      className={cn("flex flex-col gap-3", className)}
      onValueChange={(v) => onChange(v as string)}
      {...rest}
    >
      {children}
    </Base>
  );
}

export function RadioGroupItem({
  value,
  children,
}: {
  value: string;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-sm">
      <Radio.Root
        value={value}
        className="relative flex size-4 shrink-0 rounded-full border border-transparent bg-input/90 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:bg-primary"
      >
        <Radio.Indicator className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground" />
      </Radio.Root>
      {children}
    </label>
  );
}
