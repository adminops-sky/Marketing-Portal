export type GroupLevel = 'deny' | 'view' | 'editor' | 'full'
export type GroupEntries = Record<string, { level:GroupLevel; blocked:string[] }>
export type PermissionGroup = {
  id:string; name:string; purpose:string; revision:number; archived:boolean
  member_count:number; assigned:boolean; entries:GroupEntries
}
export type TimeCapabilities = { start:boolean; update:boolean; remove:boolean; note:boolean; review:boolean }
export type SectionDecision = { feature:string; allowed:boolean; access_level:string; source:string }
export type AccessFunctions = {
  workspace_reporting_lines:{
    Args:{wid:string;members:string[]}
    Returns:{member_id:string;supervisor_name:string|null;supervisor_role:string|null}[]
  }
  workspace_time_capabilities:{Args:{wid:string};Returns:TimeCapabilities}
  workspace_permission_groups:{Args:{wid:string;member:string|null};Returns:PermissionGroup[]}
  save_permission_group:{
    Args:{wid:string;target:string|null;expected:number|null;title:string;description:string;entries:GroupEntries;archive:boolean}
    Returns:string
  }
  member_permission_groups:{
    Args:{wid:string;member:string;selection:Record<string,number>;previous:Record<string,number>;save:boolean}
    Returns:SectionDecision[]
  }
  issue_group_invitation:{
    Args:{wid:string;invite_email:string;invite_role:string;department:string|null;invite_name:string;invite_title:string;
      supervisor:string|null;send_email:boolean;selection:Record<string,number>}
    Returns:string
  }
}
