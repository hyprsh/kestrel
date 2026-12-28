// A short label shown on hover or focus, on Base UI's Tooltip with shadcn's surface.
import { Tooltip as Base } from '@base-ui/react/tooltip'
import { useId, useState, type ReactElement, type ReactNode } from 'react'

export function Tooltip({ text, position = 'top', children }: { text: ReactNode; position?: 'top' | 'bottom' | 'left' | 'right'; children: ReactElement }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <Base.Root open={open} onOpenChange={setOpen}>
      <Base.Trigger delay={150} render={children} aria-describedby={open ? id : undefined} />
      <Base.Portal>
        <Base.Positioner side={position} sideOffset={6} className="isolate z-(--z-tooltip)">
          <Base.Popup id={id} role="tooltip" className="w-fit max-w-xs rounded-xl bg-foreground px-3 py-1.5 text-xs text-background data-open:animate-in data-open:fade-in-0">
            {text}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  )
}
