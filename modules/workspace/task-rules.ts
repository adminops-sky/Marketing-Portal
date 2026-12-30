import { canAssignTaskTo, canReviewTaskAssignee, closedTasks, sourceAdmins, taskMoves, taskOperators, type Role, type TaskState } from './contracts.ts'

type Member = { member_id:string; member_role:string; department_code:string|null }
type Viewer = { user:string; role:Role; department:string|null }

/** Who is offered for a task. `answer` is what the database says (`task_assignees`). Without it only the portal role decides.
    `leadsTeam` is for a Member or Analyst who leads a CRM team. */
export function taskPeople<M extends Member>({user,role,department}:Viewer, members:M[], answer?:readonly string[]|null, leadsTeam=false) {
  const byRole = (member:Member) => canAssignTaskTo(role,department,member.member_role as Role,member.department_code,member.member_id===user)
  const offered = members.filter(member => answer ? answer.includes(member.member_id) : member.member_id===user || byRole(member))
  // Led only through a CRM team or "Reports to". For a leader it holds themselves too, as in private.crm_team_people, and also people who may not work on tasks any more: their work can still be taken back.
  // shortcut: a Team lead and above gets no button for such a person outside their department, until the database names the people of a CRM team.
  const team:ReadonlySet<string> = new Set((leadsTeam ? members.filter(member => ['member','analyst','viewer'].includes(member.member_role))
    : offered.filter(member => member.member_id!==user && !byRole(member))).map(member => member.member_id))
  return {offered,team}
}

/** What this person may do with one task. The database decides (move_task, assign_workspace_task, review_workspace_task, change_task and
    delete_workspace_task), and this only keeps away the buttons that it would refuse. */
export function taskRights({user,role,department,level,team}:Viewer & {level:'view'|'editor'|'full';team:ReadonlySet<string>},
  {status,assignee,created_by,reviewed_at}:{status:TaskState;assignee:string|null;created_by:string|null;reviewed_at:string|null}, member?:Pick<Member,'member_role'|'department_code'>) {
  const edits = level!=='view' && role!=='viewer'
  const operator = taskOperators.includes(role)
  const person = member && ([member.member_role as Role,member.department_code] as const)
  const own = assignee===user, ledInCrm = !!assignee && team.has(assignee)
  // The same as private.can_assign_team_member.
  const leads = edits && (!assignee ? operator : ledInCrm || (own ? operator : !!person && canAssignTaskTo(role,department,...person,false)))
  const made = edits && own && created_by===user
  const review = leads && !!assignee && !own && ['review','approved','done'].includes(status)
    && (ledInCrm || (!!person && canReviewTaskAssignee(role,department,...person)))
  return {
    give:leads,
    moves:taskMoves[status].filter(next => next==='approved' ? leads && !own
      : leads || (edits && own && (['todo','doing','review'].includes(next) || (made && !reviewed_at && status!=='approved')))),
    review, sendBack:review && status!=='done',
    edit:!closedTasks.includes(status) && (made || (leads && (!own || sourceAdmins.includes(role)))),
    remove:leads && operator && level==='full',
  }
}

/** The risk of a task in words, from the number that the database gives (`task_risks`). Both days look like "2026-09-08". */
export function taskRisk(risk:number, due:string|null, today:string) {
  if (!risk || !due) return null
  const days = (Date.parse(due) - Date.parse(today)) / 864e5
  return { level:risk>2 ? 'High' : 'Medium', reason:risk===4 ? 'Late' : risk===1 ? '5 or more tasks on this day'
    : `Due ${days<1 ? 'today' : days<2 ? 'tomorrow' : `in ${days} days`}, not started` }
}
