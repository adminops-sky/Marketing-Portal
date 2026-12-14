import 'server-only'

export function sendNotificationEmail(config:{apiKey:string;from:string;origin:string},address:string,id:string) {
  return fetch('https://api.resend.com/emails',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000),
    headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json','Idempotency-Key':'portal-notification/'+id},
    body:JSON.stringify({from:config.from,to:[address],subject:'New Marketing Portal notification',
      text:'You have a new notification. Open your portal inbox: '+config.origin+'/notifications'}),
  })
}
