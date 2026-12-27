import { z } from 'zod'
import { priorities, taskStates, type TaskState } from './contracts'

// What the server accepts from forms. Kept apart from the contracts, so browsers do not download the checks.
export const taskStatusInput = z.enum(Object.keys(taskStates) as TaskState[])
const formText = (name: string, max: number) => z.string().trim().min(1, 'Enter ' + name + '.').max(max)
const optionalText = (max: number) => z.string().trim().max(max).default('')
const optionalId = z.preprocess(v => v || null, z.uuid().nullable())
const date = z.preprocess(v => v || null, z.iso.date().nullable())
export const workspaceName = formText('a workspace name', 100)
export const projectInput = z.object({ name: formText('a project name', 100), brand: optionalText(100), description: optionalText(2000) })
export const taskInput = z.object({
  project_id: optionalId, client_account_id: optionalId,
  signal_id: optionalId, campaign_id: optionalId, assignee: optionalId, title: formText('a task title',160),
  description: optionalText(3000), priority: z.enum(priorities), due_on: date,
}).refine(task => task.project_id
  ? !task.client_account_id
  : !!task.client_account_id && !task.signal_id && !task.campaign_id)
const campaignFields = z.object({
  name: formText('a campaign name',100),objective:optionalText(1000),starts_on:date,ends_on:date,
})
const campaignDates = (row:{starts_on:string|null;ends_on:string|null}) => !row.starts_on || !row.ends_on || row.starts_on <= row.ends_on
export const campaignInput = campaignFields.extend({project_id:z.uuid()}).refine(campaignDates,{message:'End date must follow start date.'})
export const campaignDetails = campaignFields.refine(campaignDates,{message:'End date must follow start date.'})
export const reportInput = z.object({
  title: formText('a report title', 100), period_start: z.iso.date(), period_end: z.iso.date(),
}).refine(row => row.period_start <= row.period_end && Date.parse(row.period_end)-Date.parse(row.period_start) <= 92*86400000, {
  message: 'Select a date range of up to 93 calendar days.',
})
