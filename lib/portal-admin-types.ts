export type AdminDuties = { role: string | null; groups: Record<string, number> }

export type AdminAssignment = {
  member_id: string
  display_name: string
  platform: boolean
  duties: AdminDuties
}

export type PortalAdminFunctions = {
  workspace_admin_assignments: { Args: { wid: string }; Returns: AdminAssignment[] }
  save_workspace_admin_assignment: {
    Args: { wid: string; member: string; role_key: string | null; selection: Record<string, number>; expected: AdminDuties }
    Returns: undefined
  }
}
