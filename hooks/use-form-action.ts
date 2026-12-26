import { useActionState } from 'react'
import { connectionLost } from '@/lib/connection-lost'

/** useActionState that keeps the form on screen when the server cannot be reached, instead of the error page. */
export function useFormAction<State extends string | { error?: string }>(
  action: (state: State, form: FormData) => Promise<State>, initial: State,
) {
  return useActionState<State, FormData>(async (state, form) => {
    try { return await action(state as State, form) }
    catch (error) {
      const message = connectionLost(error)
      return (typeof initial === 'string' ? message : { error: message }) as State
    }
  }, initial as Awaited<State>)
}
