// The status histogram covers every page for the selected assignee.
export function assignmentCounts(statuses:Record<string,number>) {
  const {backlog=0,todo=0,doing=0,changes=0,review=0,approved=0,done=0} = statuses
  const active = backlog + todo + doing + changes
  const open = active + review
  const finished = approved + done
  return {active,in_review:review,finished,open,all:open+finished}
}
