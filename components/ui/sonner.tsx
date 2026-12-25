'use client'

import { CircleCheck, CircleAlert, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { Toaster as Sonner } from 'sonner'
import s from './sonner.module.css'

export function Toaster() {
  return <Sonner
    position="bottom-right"
    closeButton
    visibleToasts={3}
    duration={4500}
    mobileOffset={16}
    icons={{
      success:<CircleCheck size={18} aria-hidden/>,
      info:<Info size={18} aria-hidden/>,
      warning:<TriangleAlert size={18} aria-hidden/>,
      error:<CircleAlert size={18} aria-hidden/>,
      loading:<LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden/>,
      close:<X size={16} aria-hidden/>,
    }}
    toastOptions={{
      unstyled:true,
      closeButtonAriaLabel:'Dismiss notification',
      classNames:{toast:s.toast,icon:s.icon,content:s.content,title:s.title,description:s.description,closeButton:s.close},
    }}
  />
}
