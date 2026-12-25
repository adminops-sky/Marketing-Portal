const inbox = new URL('/notifications',self.location.origin).href

function refreshVisibleInbox(tab) {
  const channel = new MessageChannel()
  return new Promise(resolve => {
    const finish = refreshed => {
      clearTimeout(timer)
      channel.port1.close()
      resolve(refreshed)
    }
    const timer = setTimeout(()=>finish(false),300)
    channel.port1.onmessage = event => finish(event.data === true)
    try { tab.postMessage('portal-notifications-changed',[channel.port2]) }
    catch { finish(false) }
  })
}

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    try {
      const subscription = await self.registration.pushManager.getSubscription()
      if (!subscription) return
      const response = await fetch('/api/notifications/device',{
        method:'POST', credentials:'same-origin', cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({operation:'lookup',endpoint:subscription.endpoint,wakeup:true}),
      })
      if (!response.ok) return
      const {active,crm} = await response.json()
      if (!active) return
      if (crm) {
        await self.registration.showNotification('Marketing Portal',{
          body:'You have a CRM reminder.',icon:'/logo-email.png',tag:'crm-'+crm,data:{crm},
        })
        return
      }
      const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true})
      const visible = tabs.filter(tab => tab.visibilityState === 'visible')
      const refreshed = await Promise.all(visible.map(refreshVisibleInbox))
      if (refreshed.some(Boolean)) return
      await self.registration.showNotification('Marketing Portal',{
        body:'You have a new notification.',
        icon:'/logo-email.png',
        tag:'portal-inbox',
      })
    } catch {
      // A disconnected or signed-out browser can still read alerts after signing in.
    }
  })())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const crm = event.notification.data?.crm
    const target = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(crm)
      ? new URL('/w/'+crm+'/crm/alerts',self.location.origin).href : inbox
    const tabs = await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const existing = tabs.find(tab => new URL(tab.url).href===target)
    if (existing) await existing.focus()
    else await self.clients.openWindow(target)
  })())
})
