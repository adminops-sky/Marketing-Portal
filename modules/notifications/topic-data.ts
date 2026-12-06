import { z } from 'zod'

export const topicSettings = z.object({
  enabled: z.boolean(),
  catalog: z.array(z.object({area:z.string(),label:z.string(),actions:z.array(z.string())})),
  topics: z.array(z.object({
    id:z.uuid(),name:z.string(),enabled:z.boolean(),mappings:z.array(z.string()),defaultKey:z.string().nullable(),revision:z.number().int(),
  })),
})
export const topicPreview = z.array(z.object({id:z.string(),area:z.string(),action:z.string(),when:z.iso.datetime({offset:true})}))
export type NotificationTopic = z.infer<typeof topicSettings>['topics'][number]
export type NotificationTopicCatalog = z.infer<typeof topicSettings>['catalog']
export type TopicActionState = {
  error?:string
  saved?:boolean
  preview?:z.infer<typeof topicPreview>
}
