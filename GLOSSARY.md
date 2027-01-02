# Marketing Portal

The portal helps a marketing agency manage its clients: the marketing work, the sales follow-up and the results. Each company that uses it has its own workspace.

## Language

**Workspace**:
One company's separate area. Its leads, roles and settings are never visible from another workspace. Only a Super Admin can open every workspace.
_Avoid_: Tenant, account

**Client**:
A business that the workspace's company does work for. A workspace can have many clients, or none when the company only sells for itself.
_Avoid_: Client account, customer, brand

**Account manager**:
The one person who looks after a client. They can change its details, and it must be someone who can work on clients. A client has none again when that person leaves or becomes a Viewer or Managing director.
_Avoid_: Client owner, account director

**Client health**:
How a client is doing: At risk, Watch or Good. Rules decide it, and each one that matches gives a reason. A paused, ended or internal client has none.
_Avoid_: Score, rating

**Super Admin**:
A person with full access to every workspace, including all leads and settings.
_Avoid_: Platform admin, platform administrator

**Lead**:
One sales interest from one person or business, with its own source, owner and stage. The same person can have several leads.
_Avoid_: Contact, prospect

**Inquiry**:
One request from a person, from a form, a file or typed in. The first inquiry about an interest makes a lead.
_Avoid_: Submission, form lead

**Repeat inquiry**:
An inquiry with the phone number of a known contact. With the same interest it joins the open lead, which keeps its own details. What came with the inquiry is in the history of that lead. With another interest it is a new lead.
_Avoid_: Duplicate, merge

**Needs review**:
The page with everything that waits for a decision: assignments, unclear repeat inquiries and social inquiries.
_Avoid_: Approvals, duplicate review, capture review

**Hidden number**:
A phone number shown only by its start and last two digits, because the reader does not own the lead. Opening it is logged.
_Avoid_: Masked phone, private number

**Customer**:
A person the workspace has converted, by default through a first won deal.
_Avoid_: Client, buyer

**Deal**:
One possible sale to a lead, with its own name, value, stage and result. A lead can have several deals.
_Avoid_: Opportunity, reservation

**Stage**:
A lead's position in its pipeline, such as Follow Up, No Answer or Done deal. The default list and names are those the sales team used in 8X. A lead can move from any stage to any other.
_Avoid_: Status

**Phase**:
The group a stage belongs to: New, Contacted, Working, Qualified or Unqualified. Reports and the pipeline group stages by phase.
_Avoid_: Stage group, status group

**Follow-up**:
A planned contact with a lead at a set time, by its owner. It ends with an outcome.
_Avoid_: To-do, task

**Signal**:
A public post or comment collected from social media, sorted by feeling, topic and intent. It keeps the text and the link, not who wrote it.
_Avoid_: Mention, lead

**Source**:
A public page, a Facebook group or a TikTok search word from which signals are collected. It belongs to the client of its project and is the client's own, a competitor or the market.
_Avoid_: Feed, channel

**Competitor**:
A business that a client compares itself with. Its posts are in Competitor watch. They never alert anybody and never count for client health.
_Avoid_: Rival, other brand

**Complaint**:
A signal with a negative or sarcastic feeling. On the client's own page, or found by a search for its name, it alerts the people who work for the client and counts for client health until somebody reviews it. Elsewhere it only stays in the list.
_Avoid_: Negative mention, crisis

**Possible emergency**:
A signal about somebody's safety, such as a fire or an injury. It follows the rules of a complaint, but puts the client at risk at once.
_Avoid_: Crisis, incident

**Market description**:
A few sentences on a client: what it sells, to whom and where. AI reads them when it sorts the client's signals.
_Avoid_: Prompt, instructions, brief

**Market summary**:
The one notice a day about the signals of the day before, client by client. Each person gets only the clients whose signals they can read.
_Avoid_: Digest, newsletter, report

**Found business**:
A business with active ads that a person found by a market word. Nothing about it is stored until somebody adds it as a lead.
_Avoid_: Prospect, suggestion

**Task**:
A piece of internal work for one person, with a status and an optional due date. It can name a client, project, campaign, lead or deal.
_Avoid_: Follow-up, to-do

**Private lead**:
The lead of a task, for a reader who may not open that lead. They read these two words and nothing else about it.
_Avoid_: Hidden lead, unknown lead

**Task comment**:
A short text that somebody wrote on a task. Everyone who can open the task reads it. It can be removed but not changed.
_Avoid_: Note, reply, message

**Task file**:
A photo or PDF kept with one task. Whoever can open the task may open the file. It never appears on the Files page.
_Avoid_: Attachment, asset

**Task risk**:
How likely it is that an open task gets late, or that it is late already: High or Medium. Fixed rules decide it, the task shows the reason, and everyone sees the same one.
_Avoid_: Risk alone (that is about a lead), priority

**Outcome**:
The recorded result of one call or WhatsApp attempt. An outcome such as "No answer" usually moves the lead to the stage of the same name, but the attempt and the stage are separate facts.
_Avoid_: Stage, status

**Lead file**:
A document or photo kept with one lead, such as a contract or an ID. Whoever may open the lead and see its contact details may open the file. It never appears on the Files page.
_Avoid_: Attachment, asset

**Untouched lead**:
An open lead with no recorded contact attempt by anyone.
_Avoid_: Fresh lead (that is a stage), cold lead

**Untouched by me**:
An open lead I own on which I have recorded no activity since it was assigned to me. A previous owner may already have contacted the person.

**No next action**:
An open lead with no scheduled follow-up or meeting. A lead with an overdue follow-up still has a next action.

**Rating**:
How promising people on the team think a lead is: Hot, Qualified, Warm, Not qualified or Cold. A lead without one has no rating. It is an opinion and never moves the lead to another stage.
_Avoid_: Score, quality, stage

**Tag**:
A short label from the workspace's own list that groups leads across stages and teams. People who lead a team can add a name to the list; everyone else chooses from it.
_Avoid_: Label, list, classification

**Board**:
The open leads of one pipeline drawn as one column per stage. It is a view of the lead list, with the same filters.
_Avoid_: Pipeline page, kanban

**Saved filter**:
A named set of lead filters that belongs to the person who saved it.
_Avoid_: Saved view, segment

**Target**:
A number a person or team should reach in one week, month or quarter, measured from recorded milestones. Progress is compared with the working days that have passed.
_Avoid_: Quota, goal

**Risk**:
How likely it is that an open lead gets lost because nobody follows it up: High, Medium or Low. Rules decide it, and the lead always shows which rule matched. Each workspace sets the limits.
_Avoid_: Rating, score, health

**Late follow-up**:
A follow-up whose time has passed. The lead becomes a high risk only when it is later than the workspace allows.
_Avoid_: Overdue task

**Today**:
The page a person starts with. It shows what waits for them or their team. A role that sees no leads gets the totals of this month.
_Avoid_: Team Today, home, dashboard

**Sales overview**:
Every lead a manager may see, as it stands now and without dates: by phase, person and source, with what waits.
_Avoid_: CRM dashboard, Report

**Market word**:
The word that Find businesses looks for in active ads. A person keeps their own list in the setup of the page, and the AI provider of the workspace can suggest some.
_Avoid_: Keyword, search term

**Deep search**:
A search in Find businesses that reads page after page by itself, over one or all market words and countries of a person, until the pages or the credits of the run end.
_Avoid_: Bulk search, full scan, crawl

**Report**:
The one overview of a period for everything a role may see: leads, speed, work, deals, campaigns and targets.
_Avoid_: Sales reports, dashboard

**Team**:
A named set of people in one workspace who share clients, leads and tasks. A team can sit under another team, and a person can be in several.
_Avoid_: Sales group, department
