"use client"

import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card"
import { cn } from "cn"

type PreviewCardActions = PreviewCardPrimitive.Root.Actions

/** More about a link, on hover and keyboard focus. Touch opens the link instead, so the card never holds something only it can show. */
function PreviewCard({ ...props }: PreviewCardPrimitive.Root.Props) {
  return <PreviewCardPrimitive.Root
    data-slot="preview-card"
    onOpenChange={(open, details) => {
      if (!open || details.reason !== "trigger-focus") return
      // A drawer that closes gives the focus back to the link. Nobody asked for the card then.
      const { relatedTarget } = details.event
      if (!(relatedTarget instanceof Element) || relatedTarget.closest("[role=dialog]")) details.cancel()
    }}
    {...props}
  />
}

function PreviewCardTrigger({ ...props }: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger data-slot="preview-card-trigger" {...props} />
}

function PreviewCardContent({ className, anchor, ...props }: PreviewCardPrimitive.Popup.Props & Pick<PreviewCardPrimitive.Positioner.Props, "anchor">) {
  return (
    <PreviewCardPrimitive.Portal>
      <PreviewCardPrimitive.Positioner anchor={anchor} sideOffset={4} collisionPadding={12} className="isolate z-50">
        <PreviewCardPrimitive.Popup
          data-slot="preview-card-content"
          className={cn(
            "z-50 flex max-h-(--available-height) w-80 max-w-(--available-width) origin-(--transform-origin) flex-col gap-2.5 overflow-auto rounded-none bg-popover p-2.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  )
}

export { PreviewCard, PreviewCardContent, PreviewCardTrigger, type PreviewCardActions }
