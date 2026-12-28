'use client'

import { Menu } from '@base-ui/react/menu'
import { cn } from 'cn'

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuItem = Menu.Item
export const DropdownMenuLink = Menu.LinkItem
export const DropdownMenuSeparator = Menu.Separator
export const DropdownMenuGroup = Menu.Group
export const DropdownMenuLabel = Menu.GroupLabel
export const DropdownMenuCheckboxItem = Menu.CheckboxItem
export const DropdownMenuCheckboxItemIndicator = Menu.CheckboxItemIndicator
export const DropdownMenuRadioGroup = Menu.RadioGroup
export const DropdownMenuRadioItem = Menu.RadioItem
export const DropdownMenuRadioItemIndicator = Menu.RadioItemIndicator

export function DropdownMenuContent({ children, className, side = 'bottom', align = 'end', positionMethod, ...props }:
  Menu.Popup.Props & Pick<Menu.Positioner.Props, 'side' | 'align' | 'positionMethod'>) {
  return <Menu.Portal><Menu.Positioner className="menu-positioner" side={side} align={align} positionMethod={positionMethod} sideOffset={8} collisionPadding={10}>
    <Menu.Popup className={cn('menu-popup', className)} {...props}>{children}</Menu.Popup>
  </Menu.Positioner></Menu.Portal>
}
