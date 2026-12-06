import { PageHeading } from '@/components/page-heading'
import { Empty } from '@/components/fields'
import { Submit } from '@/components/submit'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { archiveTopic, saveTopic, toggleNotificationTopics } from '@/modules/notifications/topic-actions'
import { requireTopicAdmin } from '@/modules/notifications/topic-admin'
import { topicSettings } from '@/modules/notifications/topic-data'
import { TopicEditor } from '@/modules/notifications/topic-editor'
import styles from '@/modules/notifications/topics.module.css'

export const metadata = {title:'Notification topics'}

const notices:Record<string,string> = {
  enabled:'Topic controls enabled.',
  paused:'Topic controls paused. New events use standard workspace routing.',
  deleted:'Topic deleted. Historical notifications keep their label.',
  error:'Notification settings could not be changed. Try again.',
}

export default async function NotificationSettingsPage({params,searchParams}:{
  params:Promise<{workspace:string}>
  searchParams:Promise<{saved?:string}>
}) {
  const {workspace} = await params
  const {db} = await requireTopicAdmin(workspace)
  const [result,query] = await Promise.all([db.rpc('portal_notification_topic_settings',{wid:workspace}),searchParams])
  const settings = topicSettings.safeParse(result.data).data
  const message = query.saved && Object.hasOwn(notices,query.saved) ? notices[query.saved] : null
  const areas = new Map(settings?.catalog.map(area=>[area.area,area.label]))
  return <div className={styles.page}>
    <PageHeading title="Notification topics" description="Choose which new workspace events reach the notification inbox."/>
    {message && <p className={'notice '+(query.saved==='error'?'warning':'success')}
      role={query.saved==='error'?'alert':'status'}>{message}</p>}
    {!settings ? <div className="panel"><Empty title="Notification settings unavailable">Refresh the page to try again.</Empty></div> : <>
      <section className={styles.gate} aria-labelledby="notification-topic-controls">
        <div>
          <h2 id="notification-topic-controls">{settings.enabled?'Topic controls are active':'Standard workspace routing is active'}</h2>
          <p>{settings.enabled?'An event that matches several topics appears once.':'Enable topic controls to edit the workspace’s default topics.'}</p>
        </div>
        <form action={toggleNotificationTopics.bind(null,workspace,!settings.enabled)}>
          <Submit secondary={settings.enabled}>{settings.enabled?'Pause topic controls':'Enable topic controls'}</Submit>
        </form>
      </section>
      {(settings.enabled || settings.topics.length>0) && <section aria-labelledby="workspace-topics">
        <header className={styles.listHeader}>
          <div><h2 id="workspace-topics">Workspace topics</h2><p>Account approval notices are managed at the platform level.</p></div>
          {settings.topics.length<60 && <TopicEditor catalog={settings.catalog} action={saveTopic.bind(null,workspace,null,null)}/>}
        </header>
        {settings.topics.length ? <ul className={styles.topics}>{settings.topics.map(topic=>{
          const names = [...new Set(topic.mappings.map(mapping=>areas.get(mapping.split(':')[0])))].filter(Boolean)
          return <li key={topic.id}>
            <div><h3><bdi>{topic.name}</bdi></h3><p>{names.join(', ')} <span>({topic.mappings.length} {topic.mappings.length===1?'event':'events'})</span></p></div>
            <span className={styles.topicStatus} data-enabled={topic.enabled}>{topic.enabled?'Enabled':'Paused'}</span>
            <div className={styles.actions}>
              <TopicEditor topic={topic} catalog={settings.catalog} action={saveTopic.bind(null,workspace,topic.id,topic.revision)}/>
              <RecordRemovalDialog label="Delete topic" accessibleLabel={'Delete topic '+topic.name} size="sm" triggerVariant="ghost"
                description={<>Delete <strong><bdi>{topic.name}</bdi></strong> from future delivery? Past notifications keep their original label and read status.</>}
                action={archiveTopic.bind(null,workspace,topic.id,topic.revision)}/>
            </div>
          </li>
        })}</ul> : <Empty title="No workspace topics">Add a topic to deliver new matching events.</Empty>}
      </section>}
    </>}
  </div>
}
