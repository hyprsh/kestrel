// A titled card around a set of controls, in the look of shadcn's Card.
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  type FieldsetHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

const Ids = createContext({ title: "", subtitle: "" });

function Box({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const base = useId();
  return (
    <Ids.Provider
      value={{ title: `${base}-title`, subtitle: `${base}-subtitle` }}
    >
      <div
        className={cn(
          "relative flex min-w-0 flex-col rounded-2xl border bg-card",
          className,
        )}
        {...rest}
      >
        {children}
      </div>
    </Ids.Provider>
  );
}

/** The fieldset is named by its title and described by its subtitle, when it has them. */
function Content({
  className,
  children,
  ...rest
}: FieldsetHTMLAttributes<HTMLFieldSetElement>) {
  const ids = useContext(Ids);
  const ref = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    if (document.getElementById(ids.title))
      ref.current?.setAttribute("aria-labelledby", ids.title);
    if (document.getElementById(ids.subtitle))
      ref.current?.setAttribute("aria-describedby", ids.subtitle);
  });
  return (
    <fieldset
      ref={ref}
      className={cn("m-0 min-w-0 border-0 p-5", className)}
      {...rest}
    >
      {children}
    </fieldset>
  );
}

function Title({
  as: Tag = "h4",
  id,
  children,
}: {
  as?: "h2" | "h3" | "h4";
  id?: string;
  children: ReactNode;
}) {
  const ids = useContext(Ids);
  return (
    <Tag
      id={id ?? ids.title}
      className="m-0 text-lg font-medium tracking-tight text-balance"
    >
      {children}
    </Tag>
  );
}

function Subtitle({ children }: { children: ReactNode }) {
  return (
    <div
      id={useContext(Ids).subtitle}
      className="pt-2 pb-5 text-sm text-muted-foreground last:pb-0"
    >
      {children}
    </div>
  );
}

export const Fieldset = Object.assign(Box, { Content, Title, Subtitle });
