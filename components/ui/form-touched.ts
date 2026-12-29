'use client'

import { createContext } from 'react'

/** Lists and date pickers call this with their form when a person changes them, because they send no change event to it.
    With `false` a form that keeps its text says that it is saved. */
export const FormTouched = createContext<(form?: HTMLFormElement | null, change?: boolean) => void>(() => {})
