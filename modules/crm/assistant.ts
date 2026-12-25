import type { Lead } from './journey'
import type { ReportData } from './report-data'

export const features={
  search:'Smart search', summary:'Lead summary', qualification:'Qualification review',
  draft:'Reply draft', next:'Next action', duplicates:'Possible duplicates',
  campaign:'Campaign insights', manager:'Team workload',
}
export type Feature=keyof typeof features
export const featureKeys=Object.keys(features) as Feature[]
export type Policy={mode:'off'|'local'|'openai';features:Feature[];limit:number;budget:number;reserve:number;activity:boolean;reports:boolean;criteria:boolean}
export type Settings={policy:Policy;used:number;reserved:number;revision:string}
export type Facts={
  interest?:string;source?:string;closed?:string;attempted?:boolean;connected?:boolean;stage?:string;pipeline?:string;method?:string
  activity?:{kind:string;at:string}[];eligible?:boolean;missing?:string[];matches?:{id:string;interest:string}[]
  campaigns?:ReportData['campaigns'];agents?:ReportData['agents']
}
export type Run={run:string;external:boolean;reserve:number;data:Facts}
export function needsLead(f:Feature) {return !['search','manager','campaign'].includes(f)}

const vocabulary={
  period:{Today:'today|اليوم|النهارده|النهاردة',Yesterday:'yesterday|أمس|امس|امبارح','Last 7 days':'last 7 days|آخر 7 أيام|اخر 7 ايام'},
  source:{Facebook:'facebook|fb|فيسبوك|فيس بوك',Website:'website|site|الموقع|ويب',WhatsApp:'whatsapp|واتساب|واتس اب'},
  status:{Open:'open|المفتوحة|مفتوح',New:'new|الجدد|جديد',Qualified:'qualified|المؤهلين|مؤهل',Won:'won|فوز|الناجحة',Lost:'lost|خسارة|الخاسرة',Unassigned:'unassigned|غير مسندة'},
}
export type Filters=Partial<Record<keyof typeof vocabulary,string>>
export const filterKeys=Object.keys(vocabulary) as (keyof Filters)[]
export function options(key:keyof Filters){return Object.keys(vocabulary[key])}
export function parseFilters(text:string) {
  if (!text || text.length>160) return null
  let rest=' '+text.toLowerCase().replaceAll('٧','7').replace(/[؟?]$/,'').trim().replace(/\s+/g,' ')+' '
  const filters:Filters={}
  for (const key of filterKeys) {
    for (const [label,terms] of Object.entries(vocabulary[key])) {
      for (const word of terms.split('|')) {
        if (!rest.includes(' '+word+' ')) continue
        if (filters[key]) return null
        filters[key]=label
        rest=rest.replace(' '+word+' ',' ')
      }
    }
  }
  const filler=['show','me','find','leads','lead','inquiries','from','for','the','اعرض','لي','العملاء','طلبات','من','عملاء']
  return Object.keys(filters).length && rest.split(' ').every(word=>!word || filler.includes(word)) ? filters : null
}

type Entry=Pick<Lead,'id'|'owner_id'|'received_at'|'source'|'stage'|'qualified_at'|'closed'>
export function filterLeads<T extends Entry>(rows:T[],filters:Filters,now:number,zone:string) {
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:zone})
  const today=Date.parse(day.format(now))
  return rows.filter(l=>{
    if (filters.source) {
      const key=l.source.toLowerCase().replace(/^demo · /,'')
      if (!(key===filters.source.toLowerCase() || (filters.source==='Website' && key==='web'))) return false
    }
    if (filters.period) {
      const received=Date.parse(l.received_at)
      if (!Number.isFinite(received) || received>now) return false
      const age=(today-Date.parse(day.format(received)))/86400000
      if (!(filters.period==='Today'?age===0:filters.period==='Yesterday'?age===1:age>=0 && age<7)) return false
    }
    switch (filters.status) {
      case 'New':return !l.closed && l.stage==='new'
      case 'Open':return !l.closed
      case 'Unassigned':return !l.owner_id
      case 'Qualified':return !!l.qualified_at
      case 'Won':case 'Lost':return l.closed===filters.status.toLowerCase()
      default:return true
    }
  })
}

// Use the same order for the numeric provider projection and the evidence list.
export function rankReports(d:Facts) {
  return {...d,
    campaigns:d.campaigns?.filter(r=>r.inquiries || r.qualified || r.won || r.handoffs)
      .sort((a,b)=>b.won-a.won || b.qualified-a.qualified || b.inquiries-a.inquiries),
    agents:d.agents?.filter(r=>r.open || r.overdue).sort((a,b)=>b.overdue-a.overdue || b.open-a.open),
  }
}

export type Suggestion={choices:Record<string,string>;evidence:string[]}
export function suggest(feature:Feature,d:Facts,ar:boolean):Suggestion {
  const choices:Record<string,string>={}
  const evidence:string[]=[]
  const t=(en:string,arabic:string)=>ar?arabic:en
  const topic=d.interest && d.interest!=='Interest pending'?d.interest:''
  if (feature==='campaign' || feature==='manager') {
    const rows=feature==='campaign'
      ? (d.campaigns??[])
        .map(r=>r.label+' · '+t(`${r.inquiries} inquiries, ${r.qualified} qualified, ${r.handoffs} handoffs, ${r.won} won`,`${r.inquiries} طلب، ${r.qualified} مؤهل، ${r.handoffs} تحويل، ${r.won} فوز`))
      : (d.agents??[])
        .map(r=>r.label+' · '+t(`${r.open} open, ${r.overdue} overdue`,`${r.open} مفتوح، ${r.overdue} متأخر`))
    if (rows.length) {
      choices.primary=rows[0]
      if (rows.length>1) choices.compare=rows[1]
      evidence.push(...rows.slice(0,5))
      if (feature==='manager' && d.agents && d.agents.length>1) {
        const open=d.agents.map(a=>a.open)
        evidence.push(t('Open workload range','نطاق الطلبات المفتوحة')+' · '+Math.min(...open)+' – '+Math.max(...open))
      }
    } else choices.empty=t('No recorded activity for this comparison.','لا توجد بيانات للمقارنة.')
    return {choices,evidence}
  }
  evidence.push([d.source,d.pipeline,d.stage,d.closed].filter(Boolean).join(' · '),
    d.connected?t('Contact reached','تم التواصل'):d.attempted?t('Attempt logged','تم تسجيل محاولة'):t('No attempt recorded','لا توجد محاولة مسجلة'))
  for (const a of d.activity??[]) evidence.push(a.kind+' · '+a.at.slice(0,10)+' UTC')
  if (feature==='duplicates') {
    choices.review=d.matches?.length?t('Review the matching open inquiries below.','راجع الطلبات المفتوحة المتطابقة.'):t('No visible open matches under the current rules.','لا توجد طلبات مفتوحة متطابقة ضمن الصلاحيات الحالية.')
  } else if (feature==='qualification') {
    choices.review=d.eligible?t('Ready for human review. Check the evidence before qualifying.','جاهز للمراجعة البشرية. راجع الأدلة قبل التأهيل.'):t('More information or a manager review is needed.','مطلوب معلومات إضافية أو مراجعة المدير.')
    if (!d.connected) choices.verify_contact=t('Verify the customer’s interest directly before deciding.','تأكد من اهتمام العميل مباشرة قبل اتخاذ القرار.')
    if (d.missing?.length) choices.collect=t('Collect the missing answers before requesting a decision.','استكمل البيانات الناقصة قبل طلب القرار.')
    if (!topic) evidence.push(t('Interest missing','الاهتمام غير محدد'))
    if (d.missing?.length) evidence.push(t('Missing fields','الحقول الناقصة')+' · '+d.missing.join('، '))
    if (d.eligible) evidence.push(t('Required fields and configured conditions passed.','تم استيفاء الحقول والشروط المطلوبة.'))
  } else if (feature==='draft') {
    const subject=topic?t(' about ',' بخصوص ')+topic:''
    choices.ask=t('Hello, thank you for your inquiry','أهلاً، شكراً لاستفسارك')+subject+t('. What would you like to know?','. كيف يمكنني مساعدتك؟')
    choices.schedule=t('Hello, when would be a good time to discuss your inquiry','أهلاً، ما الوقت المناسب لمناقشة استفسارك')+subject+t('?','؟')
  } else if (feature==='next') {
    if (d.closed) choices.closed=t('Closed inquiry. Review the outcome.','الطلب مغلق. راجع النتيجة.')
    else {
      if (!d.attempted) choices.first_call=t('Call to confirm the customer’s interest.','اتصل لتأكيد اهتمام العميل.')
      if (d.connected) choices.meeting=t('Check the calendar and propose a meeting.','راجع التقويم واقترح موعداً.')
      choices.follow_up=t('Check existing tasks before scheduling a follow-up.','راجع المهام قبل تحديد موعد للمتابعة.')
    }
  } else if (feature==='summary') {
    const subject=topic||t('Interest pending','الاهتمام غير محدد')
    choices.stage=[subject,d.stage,d.closed,evidence[1]].filter(Boolean).join(' · ')
    choices.source=[subject,d.source,d.pipeline,evidence[1]].filter(Boolean).join(' · ')
    if (d.activity?.length) choices.recent=[subject,evidence[1],evidence[2]].join(' · ')
  }
  return {choices,evidence}
}
