// Only the platform persona in the large, synthetic browser workspace sees these rows.
export const googleClient = 'c7900000-0000-4000-8000-000000000009'
export const unmappedClient = 'c7900000-0000-4000-8000-000000000008'
export const googleMappings = ['ads','ads','ga4','search_console'].map((source,index)=>({
  id:'c7800000-0000-4000-8000-00000000000'+index, client_id:googleClient,source,
  resource_id:source==='search_console'?'sc-domain:example.test':String(1000000000+index),
  resource_name:'Synthetic resource '+index+' · اختبار التقارير',manager_id:null,
  currency:index===3 ? null : index===1 ? 'USD' : 'EGP',
  timezone:index===3?'America/Los_Angeles':'Africa/Cairo',
  history_days:90,refresh_hours:24,priorities:'',sync_enabled:true,status:index===1?'permission':'ready',
  last_error_code:index===1?'adsProduction':null,last_request_id:null,last_success_at:'2026-01-21T02:00:00Z',
}))

export async function googleFixture({route,url,request,response,json,readBody,largeWorkspace}) {
  if (url.searchParams.get('workspace_id')==='eq.'+largeWorkspace) {
    if (route==='/rest/v1/google_report_mappings') {
      const source=url.searchParams.get('source')
      const client=url.searchParams.get('client_id')
      const id=url.searchParams.get('id')
      const rows=googleMappings.filter(row=>(!client || client==='eq.'+row.client_id) && (!id || id==='eq.'+row.id) &&
        (!source || source==='eq.'+row.source || source==='in.(ads,ga4,search_console)'))
      return json(response,rows.slice(0,Number(url.searchParams.get('limit')??rows.length)))
    }
  }
  if (route==='/rest/v1/rpc/client_list') {
    const {wid}=await readBody(request)
    return json(response,{clients:wid!==largeWorkspace ? [] : [[unmappedClient,'First without reports'],[googleClient,'Google fixture · حساب تجريبي']].map(([id,name])=>({
      id,name,group:'ext',groupName:'External client',status:'active',contractEnd:null,manager:null,teams:[],health:null,canEdit:false,canManage:false}))})
  }
  if (route!=='/rest/v1/rpc/google_report_rollup') return false
  const {mapping}=await readBody(request)
  const item=googleMappings.find(row=>row.id===mapping)
  if (!item) return json(response,null)
  const key=item.source==='ads'?'campaign':item.source==='ga4'?'landingPage':'query'
  const metrics=index=>item.source==='ads'
    ? {spend:index*362.63,clicks:50,impressions:1000,conversions:0,interactions:50,conversionValue:0}
    :item.source==='ga4'
      ? {sessions:100,engagedSessions:index,users:80,keyEvents:4,keySessions:3,engagementSeconds:540}
      : {clicks:index,impressions:200,positionWeight:800}
  return json(response,{
    days:Array.from({length:14},(_,i)=>({date:'2026-01-'+String(i+1).padStart(2,'0'),metrics:metrics(i+1),limited:false})),
    rows:[{id:'2',grain:key==='campaign'?'campaign':'detail',dimensions:[{key,id:'2',label:'Autumn collection'}],
      metrics:metrics(6),previous:metrics(8)},
      {id:'1',grain:key==='campaign'?'campaign':'detail',dimensions:[{key,id:'1',label:'تقرير · Summer collection'}],
      metrics:metrics(3),previous:metrics(10)}],detailLimited:false,
  })
}
