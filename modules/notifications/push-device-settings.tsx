'use client'

import { ConfirmAction } from '@/modules/workspace/record-controls'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { withTimeLimit } from '@/lib/time-limit'

type Device = {
  registration: ServiceWorkerRegistration
  subscription: PushSubscription | null
  active: boolean
}

type DeviceOperation = 'lookup'|'bind'|'remove'
const deviceRequest = (operation: DeviceOperation, endpoint: string, viewer: string) =>
  withTimeLimit(8000,sendDeviceRequest(operation,endpoint,viewer))

async function sendDeviceRequest(operation: DeviceOperation, endpoint: string, viewer: string) {
  const response = await fetch('/api/notifications/device',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    body:JSON.stringify({operation,endpoint,viewer}),
  })
  if (!response.ok) throw new Error('Browser push device could not be updated')
  const result: {active: boolean} = await response.json()
  return result.active
}

function applicationKey(encoded: string) {
  return Uint8Array.from(atob(encoded.replaceAll('-','+').replaceAll('_','/')),value=>value.charCodeAt(0))
}

export function PushDeviceSettings({viewer,publicKey,enabled}: {
  viewer:string; publicKey:string|null; enabled:boolean
}) {
  const [device,setDevice] = useState<Device>()
  const [state,setState] = useState<'checking'|'ready'|'unsupported'|'blocked'|'error'>('checking')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [retry,setRetry] = useState(0)

  useEffect(()=>{
    if (!publicKey || !enabled) return
    let disposed = false
    const prepare = async () => {
      if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        if (!disposed) setState('unsupported')
        return
      }
      if (Notification.permission === 'denied') {
        if (!disposed) setState('blocked')
        return
      }
      await navigator.serviceWorker.register('/portal-push.js')
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      const active = subscription ? await deviceRequest('lookup',subscription.endpoint,viewer) : false
      if (!disposed) {
        setDevice({registration,subscription,active})
        setState('ready')
      }
    }
    void prepare().catch(()=>{ if (!disposed) setState('error') })
    return ()=>{ disposed=true }
  },[enabled,publicKey,retry,viewer])

  async function toggle() {
    if (!device || !publicKey || busy) return
    setBusy(true)
    setMessage('')
    try {
      if (device.subscription) {
        if (device.active) await deviceRequest('remove',device.subscription.endpoint,viewer)
        await device.subscription.unsubscribe()
        setDevice({...device,subscription:null,active:false})
        setMessage(device.active ? 'Notifications were removed from this browser.' : 'This browser is ready to enable.')
      } else {
        // Start subscription in the click handler so the browser can grant permission.
        const subscription = await device.registration.pushManager.subscribe({
          userVisibleOnly:true,applicationServerKey:applicationKey(publicKey),
        })
        try {
          if (!await deviceRequest('bind',subscription.endpoint,viewer)) throw new Error('Device was not bound')
        } catch (error) {
          await subscription.unsubscribe().catch(()=>undefined)
          throw error
        }
        setDevice({...device,subscription,active:true})
        setMessage('Notifications are enabled on this browser.')
      }
    } catch {
      setMessage(Notification.permission==='denied'
        ? 'Browser notifications are blocked. Allow them in your browser settings to try again.'
        : 'Could not update this browser. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!publicKey || !enabled) return null
  return <div className="grid gap-2 justify-items-start border-t border-border pt-3">
    {state==='checking' && <p role="status">Checking this browser…</p>}
    {state==='unsupported' && <p role="status">This browser does not support push notifications.</p>}
    {state==='blocked' && <p role="status">Push notifications are blocked in this browser. Change this in your browser settings.</p>}
    {state==='error' && <>
      <p role="status">Could not check this browser.</p>
      <Button type="button" variant="outline" size="sm" onClick={()=>{setState('checking');setRetry(value=>value+1)}}>Try again</Button>
    </>}
    {state==='ready' && (device?.subscription || device?.active
      ? <ConfirmAction label={device.active?'Remove this browser':'Reset this browser'} size="sm" variant="outline"
          disabled={busy} description="Remove this browser’s current push subscription?" onConfirm={()=>void toggle()}/>
      : <Button type="button" variant="outline" size="sm" onClick={()=>void toggle()} disabled={busy}>Enable this browser</Button>)}
    {!!message && <p role="status">{message}</p>}
  </div>
}
