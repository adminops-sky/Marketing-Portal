/** The title and priority of a task that starts from a post. The title never names the client: more people read a task than may read its post. */
export function postTask({alert_type,sentiment,sources}:{alert_type:string|null;sentiment:string;sources?:{listening_purpose:string}|null}) {
  // Nobody answers on the page of a competitor.
  if (sources?.listening_purpose==='competitor') return {title:'Follow up on a post',priority:'normal'}
  if (alert_type) return {title:'Answer a complaint',priority:alert_type==='possible emergency' ? 'urgent' : 'high'}
  return {title:sentiment==='inquiry' ? 'Answer a question' : 'Follow up on a post',priority:'normal'}
}
