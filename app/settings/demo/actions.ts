'use server'

import { redirect } from 'next/navigation'
import { authenticated } from '@/lib/supabase'

export async function openDemoWorkspace(fromPlatform: boolean) {
  const { db } = await authenticated()
  const { data, error } = await db.rpc('create_demo_workspace')
  if (error || !data) {
    if (error) console.error('Demo workspace creation failed', { code:error.code })
    redirect('/settings/demo?notice=create' + (fromPlatform ? '&from=platform' : ''))
  }
  redirect('/w/' + data)
}

export async function deleteDemoWorkspace(fromPlatform: boolean) {
  const { db } = await authenticated()
  const { error } = await db.rpc('remove_demo_workspace')
  if (error) {
    console.error('Demo workspace removal failed', { code:error.code })
    return error.code === '23514'
      ? 'Remove additional members from the demo workspace, then try again.'
      : 'The demo workspace couldn’t be deleted. Try again in a moment.'
  }
  redirect('/settings/demo?notice=removed' + (fromPlatform ? '&from=platform' : ''))
}
