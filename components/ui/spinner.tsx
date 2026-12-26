import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Spinner({ className, ...props }: React.ComponentProps<'svg'>) {
  return <LoaderCircle data-slot="spinner" aria-hidden="true" className={cn('size-4 motion-safe:animate-spin', className)} {...props}/>
}
