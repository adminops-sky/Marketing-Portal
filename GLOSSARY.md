# Marketing Portal

The portal runs marketing work and sales follow-up for several companies. Each company has its own workspace.

## Language

**Workspace**:
One company's separate area. Its leads, roles and settings are never visible from another workspace.
_Avoid_: Tenant, account

**Lead**:
One sales interest from one person, with its own source, owner and stage. The same person can have several leads.
_Avoid_: Contact, prospect

**Customer**:
A person the workspace has converted, by default through a first won deal.
_Avoid_: Client, buyer

**Deal**:
The sale attached to a lead: its value, expected closing date and result. A lead has at most one deal.
_Avoid_: Opportunity, reservation

**Stage**:
A lead's position in its pipeline, such as Follow Up, No Answer or Done deal. The default list and names are those the sales team used in 8X. A lead can move from any stage to any other.
_Avoid_: Status

**Phase**:
The group a stage belongs to: New, Contacted, Working, Qualified or Unqualified. Reports and the pipeline group stages by phase.
_Avoid_: Stage group, status group

**Outcome**:
The recorded result of one call or WhatsApp attempt. An outcome such as "No answer" usually moves the lead to the stage of the same name, but the attempt and the stage are separate facts.
_Avoid_: Stage, status

**Untouched lead**:
An open lead with no recorded contact attempt by anyone.
_Avoid_: Fresh lead (that is a stage), cold lead

**Untouched by me**:
An open lead I own on which I have recorded no activity since it was assigned to me. A previous owner may already have contacted the person.

**No next action**:
An open lead with no scheduled follow-up or meeting. A lead with an overdue follow-up still has a next action.

**Saved filter**:
A named set of lead filters that belongs to the person who saved it.
_Avoid_: Saved view, segment

**Target**:
A number a person or sales group should reach in a period, measured from recorded milestones.
_Avoid_: Quota, goal

**Sales group**:
A named set of sales staff used for lead assignment and visibility.
_Avoid_: Department
