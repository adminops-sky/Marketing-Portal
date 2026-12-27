'use client'

import { createContext } from 'react'

/** Lists and date pickers call this when a person changes them, because they send no change event to their form. */
export const FormTouched = createContext<() => void>(() => {})
