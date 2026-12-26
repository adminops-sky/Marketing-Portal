"use client"

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area"
import { cn } from "cn"

/** `viewport` reaches the scrolling element, so a list can be the scroll container itself. */
function ScrollArea({
  className,
  children,
  viewport,
  ...props
}: ScrollAreaPrimitive.Root.Props & { viewport?: ScrollAreaPrimitive.Viewport.Props }) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={cn("relative flex min-h-0 flex-col overflow-hidden", className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        {...viewport}
        className={cn(
          "min-h-0 flex-1 overscroll-contain [scrollbar-width:none] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          viewport?.className
        )}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar
        data-slot="scroll-area-scrollbar"
        className="z-10 flex w-2.5 touch-none p-0.5 opacity-60 transition-opacity select-none data-hovering:opacity-100 data-scrolling:opacity-100"
      >
        <ScrollAreaPrimitive.Thumb
          data-slot="scroll-area-thumb"
          className="relative flex-1 rounded-none bg-muted-foreground/60"
        />
      </ScrollAreaPrimitive.Scrollbar>
    </ScrollAreaPrimitive.Root>
  )
}

export { ScrollArea }
