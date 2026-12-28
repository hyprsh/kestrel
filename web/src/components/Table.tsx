// shadcn's Table: the parts are the elements, `Table.Root` is the box that scrolls sideways.
import type {
  ColgroupHTMLAttributes,
  HTMLAttributes,
  TableHTMLAttributes,
  TdHTMLAttributes,
  ThHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

type Align = "left" | "center" | "right";
/** How a cell takes its text: `wrap` breaks it, `truncate` fills the column and ends in an ellipsis. */
type CellShape = { align?: Align; wrap?: boolean; truncate?: boolean };
export type TableColumn = CellShape & {
  key: string;
  header: string;
  numeric?: boolean;
  mono?: boolean;
};
const aligned = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

function Root({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("min-w-0 overflow-x-auto", className)} {...rest} />;
}

function TableElement({
  className,
  ...rest
}: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table
      className={cn("w-full caption-bottom text-sm", className)}
      {...rest}
    />
  );
}

function Colgroup(props: ColgroupHTMLAttributes<HTMLTableColElement>) {
  return <colgroup {...props} />;
}

function Col(props: ColgroupHTMLAttributes<HTMLTableColElement>) {
  return <col {...props} />;
}

function Header({
  className,
  ...rest
}: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("[&_tr]:border-b", className)} {...rest} />;
}

function Body({
  bordered,
  interactive,
  className,
  ...rest
}: HTMLAttributes<HTMLTableSectionElement> & {
  bordered?: boolean;
  interactive?: boolean;
}) {
  return (
    <tbody
      className={cn(
        bordered && "[&>tr]:border-b",
        interactive && "[&>tr:hover:not([aria-hidden])]:bg-muted/50",
        className,
      )}
      {...rest}
    />
  );
}

function Row({
  selected,
  current,
  className,
  ...rest
}: HTMLAttributes<HTMLTableRowElement> & {
  selected?: boolean;
  current?: boolean;
}) {
  return (
    <tr
      aria-selected={selected || undefined}
      aria-current={current ? "true" : undefined}
      className={cn(
        "transition-colors aria-selected:bg-muted aria-[current=true]:bg-muted",
        className,
      )}
      {...rest}
    />
  );
}

function Head({
  align = "left",
  className,
  ...rest
}: Omit<ThHTMLAttributes<HTMLTableCellElement>, "align"> & { align?: Align }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-9 px-2 align-middle font-medium whitespace-nowrap text-muted-foreground",
        aligned[align],
        className,
      )}
      {...rest}
    />
  );
}

function Cell({
  align,
  wrap,
  truncate,
  className,
  ...rest
}: Omit<TdHTMLAttributes<HTMLTableCellElement>, "align"> & CellShape) {
  return (
    <td
      className={cn(
        "h-10 max-w-80 truncate px-2 py-2.5 align-middle",
        align && aligned[align],
        wrap && "max-w-none whitespace-normal wrap-anywhere",
        truncate && !wrap && "w-full max-w-0 min-w-0",
        className,
      )}
      {...rest}
    />
  );
}

/** A decorative row while the first rows load, each cell sized like its column. */
function SkeletonRow({
  columns,
  index = 0,
}: {
  columns: TableColumn[];
  index?: number;
}) {
  const widths = ["w-3/4", "w-1/2", "w-4/5", "w-2/3", "w-2/5"];
  return (
    <tr aria-hidden="true">
      {columns.map((c, i) => {
        const align = c.align ?? (c.numeric ? "right" : undefined);
        const width = c.numeric
          ? "w-1/3"
          : c.mono || c.truncate
            ? "w-3/5"
            : widths[(index + i * 2) % widths.length];
        return (
          <Cell key={c.key} align={align} wrap={c.wrap} truncate={c.truncate}>
            <div
              className={cn(
                "h-4 animate-pulse rounded-md bg-muted",
                width,
                align === "right" && "ml-auto",
              )}
            />
          </Cell>
        );
      })}
    </tr>
  );
}

export const Table = Object.assign(TableElement, {
  Root,
  Colgroup,
  Col,
  Header,
  Body,
  Row,
  Head,
  Cell,
  SkeletonRow,
});
