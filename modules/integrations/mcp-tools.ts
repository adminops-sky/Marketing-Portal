import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Json } from '@/lib/database.types'
import { agentResponse, registerWorkspaceOperations, workspaceInput, type AgentResult } from './mcp-workspace-operations'

type AgentRead = (section: 'workspaces' | 'overview' | 'projects' | 'signal_topics', workspace: string | null) =>
  Promise<{ data: unknown; code?: string }>

const namedWorkspace = z.object({id:z.uuid(),name:z.string()})
const count = z.number().int().nonnegative().optional()
const toolResults = {
  workspaces:z.array(namedWorkspace).max(30),
  projects:z.array(namedWorkspace.extend({brand:z.string()})).max(30),
  overview:z.object({projects:count,open_tasks:count,collected_signals:count,unreviewed_signals:count}),
  signal_topics:z.array(z.object({
    topic:z.string(),signals:z.int().nonnegative(),negative:z.int().nonnegative(),pending:z.int().nonnegative(),
  })).max(20),
}

type Management = {
  operate: (workspace:string, operation:string, payload:Json) => Promise<AgentResult>
  classifications: (workspace:string) => Promise<AgentResult>
  saveClassification: (workspace:string,name:string,description:string) => Promise<AgentResult>
}
const classification = z.object({name:z.string(),description:z.string(),built_in:z.boolean()})
const classifications = z.array(classification).max(56)

export function jupiterMcp(read: AgentRead, management: Management) {
  const server = new McpServer({name:'Marketing Portal',version:'1.2.0'})
  const annotations = { readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false }
  const workspaceId = workspaceInput
  const respond = async (section: Parameters<AgentRead>[0], workspace: string | null) => {
    const result = await read(section,workspace).catch(()=>({data:null,code:'read_failed'}))
    const parsed = toolResults[section].safeParse(result.data)
    if (result.code || !parsed.success) {
      const message = result.code==='PT429' ? 'Rate limit reached. Wait a minute, then retry.'
        : result.code==='42501' ? 'Check your workspace grant and feature access in Marketing Portal.'
        : 'Workspace data is temporarily unavailable.'
      return {isError:true,content:[{type:'text' as const,text:message}]}
    }
    return {
      content:[{type:'text' as const,text:JSON.stringify(parsed.data)}],
      structuredContent:{result:parsed.data},
    }
  }
  server.registerTool('list_workspaces',{
    outputSchema:{result:toolResults.workspaces},
    title:'List authorized workspaces',
    description:'Read the workspace IDs and names that the signed-in user explicitly granted to this connector.',
    annotations,
  },()=>respond('workspaces',null))
  server.registerTool('get_workspace_overview',{
    outputSchema:{result:toolResults.overview},
    title:'Get a workspace overview',
    description:'Read project and open task counts, and how many public posts and comments were collected. The post counts leave out competitors, cover only the clients that the signed-in user can open, and are 0 without access to Market Intelligence.',
    inputSchema:workspaceId, annotations,
  },({workspace_id})=>respond('overview',workspace_id))
  server.registerTool('list_projects',{
    outputSchema:{result:toolResults.projects},
    title:'List workspace projects',
    description:'Read up to 30 project names and brands in an authorized workspace.',
    inputSchema:workspaceId, annotations,
  },({workspace_id})=>respond('projects',workspace_id))
  server.registerTool('get_recent_signal_topics',{
    outputSchema:{result:toolResults.signal_topics},
    title:'Get recent signal topics',
    description:'Read signal counts by topic for the last 30 days of collection, including negative or sarcastic signals and pending reviews. Leaves out competitors and covers only the clients that the signed-in user can open. Requires access to Market Intelligence.',
    inputSchema:workspaceId, annotations,
  },({workspace_id})=>respond('signal_topics',workspace_id))
  server.registerTool('list_competitor_classifications',{
    title:'List competitor classifications',
    description:'List the built-in and workspace-defined categories with their descriptions for Competitor Watch. Requires workspace management access and listening permissions.',
    inputSchema:workspaceId,outputSchema:{result:classifications},annotations,
  },({workspace_id})=>agentResponse(classifications,management.classifications(workspace_id)))
  server.registerTool('save_competitor_classification',{
    title:'Save competitor classification',
    description:'Add a custom classification or update its description by name. The portal uses the description when classifying competitor posts. Use a specific subject and explain what qualifies. Built-in categories are reserved. Requires workspace management access and listening permissions.',
    inputSchema:{
      ...workspaceId,
      name:z.string().trim().min(1).max(60),
      description:z.string().trim().min(1).max(500),
    },
    outputSchema:{result:classification},
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false},
  },({workspace_id,name,description})=>agentResponse(classification,management.saveClassification(workspace_id,name,description)))
  registerWorkspaceOperations(server,management.operate)
  return server
}
