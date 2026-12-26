import { CircleAlert } from 'lucide-react'
import { loadProblem, type LoadError } from '@/lib/load-problem'
import { Alert, AlertDescription, AlertTitle } from './ui/alert'
import { RetryButton } from './retry-button'

const advice = {
  setup:'The database is missing an update this page needs. Ask a Super Admin to apply the pending database migrations.',
  access:'Your access does not include this. Ask a workspace administrator to check your role.',
  slow:'The database took too long to answer. Try again in a moment.',
  failed:'Something went wrong while loading. Try again, or share the error code with your administrator.',
  empty:'No data came back. Try again, or ask a workspace administrator to check your access.',
}

/** Server component. Logs the real cause and tells the person what they can do about it. */
export function LoadFailure({ what, error, from }: { what:string; error?:LoadError; from:string }) {
  const problem=loadProblem(error)
  // One line of text: the error overlay and the browser log show an object as {}.
  console.error([from+' failed to load',problem,error?.code,error?.message].filter(Boolean).join(' | '))
  return <Alert className="my-4 max-w-2xl p-4">
    <CircleAlert aria-hidden="true"/>
    <AlertTitle className="text-sm">{what} could not be loaded</AlertTitle>
    <AlertDescription className="grid gap-3 text-sm">
      <p>{advice[problem]}{error?.code && <> Error code <bdi>{error.code}</bdi>.</>}</p>
      <div><RetryButton/></div>
    </AlertDescription>
  </Alert>
}
