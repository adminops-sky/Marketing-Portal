'use client'

import { Button } from '@/components/ui/button'

export function PrintReport() {
  return <Button type="button" variant="outline" size="lg" onClick={()=>window.print()}>Print or save PDF</Button>
}
