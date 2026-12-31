import { z } from 'zod'
import { priorities, taskStates, type TaskState } from './contracts'

// What the server accepts from forms. Kept apart from the contracts, so browsers do not download the checks.
export const taskStatusInput = z.enum(Object.keys(taskStates) as TaskState[])
const formText = (name: string, max: number) => z.string().trim().min(1, 'Enter ' + name + '.').max(max)
// A form sends each line break as two characters. One is saved, so the same text always looks the same.
const optionalText = (max: number) => z.string().overwrite(text => text.replaceAll('\r\n','\n')).trim().max(max).default('')
const optionalId = z.preprocess(v => v || null, z.uuid().nullable())
const day = z.iso.date('Check the dates.')
const date = z.preprocess(v => v || null, day.nullable())
export const workspaceName = formText('a workspace name', 100)
export const projectInput = z.object({ name: formText('a project name', 100), client_id: optionalId, description: optionalText(2000) })
const taskDetails = z.object({
  title: formText('a task title',160), description: optionalText(3000), priority: z.enum(priorities), due_on: date,
  due_time: z.preprocess(v => v || null, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable()),
})
const timeHasDay = (task:{due_on:string|null;due_time:string|null}) => !task.due_time || !!task.due_on
/** What can change on a saved task. */
export const taskChange = taskDetails.refine(timeHasDay)
/** One link or none: a project, a client, or a campaign, which brings its project along. A lead can come with any of them, and a deal needs its lead. */
export const taskInput = taskDetails.extend({
  project_id: optionalId, client_account_id: optionalId, signal_id: optionalId, campaign_id: optionalId, lead_id: optionalId, deal_id: optionalId, assignee: optionalId,
}).refine(timeHasDay).refine(task => !(task.client_account_id && (task.project_id || task.campaign_id))
  && (!task.signal_id || !!task.project_id) && (!task.deal_id || !!task.lead_id))
const campaignFields = z.object({
  name: formText('a campaign name',100),objective:optionalText(1000),starts_on:date,ends_on:date,
})
const campaignDates = (row:{starts_on:string|null;ends_on:string|null}) => !row.starts_on || !row.ends_on || row.starts_on <= row.ends_on
const datesTurned = {message:'The end date cannot be before the start date.'}
export const campaignInput = campaignFields.extend({project_id:z.uuid('Choose a project.')}).refine(campaignDates,datesTurned)
export const campaignDetails = campaignFields.refine(campaignDates,datesTurned)
export const reportInput = z.object({
  title: formText('a report title', 100), period_start: day, period_end: day,
}).refine(row => row.period_start <= row.period_end && Date.parse(row.period_end)-Date.parse(row.period_start) <= 92*86400000, {
  message: 'A report covers 1 to 93 days. Check both dates.',
})
