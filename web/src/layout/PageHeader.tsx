// chrome: layout
// The top of a desktop page: where it sits (a breadcrumb) and, at the end, what can be done on it.
import type { MouseEvent, ReactNode } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

export function PageHeader({
  title,
  parent,
  actions,
}: {
  title: string;
  /** The page this one was opened from. Without it, `title` is the page's h1. */
  parent?: { label: string; href: string; onClick: () => void };
  actions?: ReactNode;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          {parent ? (
            <>
              <BreadcrumbItem>
                <BreadcrumbLink
                  href={parent.href}
                  onClick={(e: MouseEvent) => {
                    // A modified click opens the link in a tab, as links do.
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    parent.onClick();
                  }}
                >
                  {parent.label}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage className="truncate">{title}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          ) : (
            <BreadcrumbItem>
              <h1 className="text-base font-medium text-foreground">{title}</h1>
            </BreadcrumbItem>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      {actions}
    </header>
  );
}
