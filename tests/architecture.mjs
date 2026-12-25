// Run from the portal root. Pass a second checkout as an argument to compare snapshots.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'

function scan(root) {
  const files = ['app','components','hooks','lib','modules','tests','supabase/functions'].flatMap(directory =>
    readdirSync(join(root, directory), {recursive: true})
      .filter(name => /\.[cm]?[jt]sx?$/.test(name) && !name.endsWith('.d.ts'))
      .map(name => join(directory, name)))
  files.push('proxy.ts')
  const paths = new Set(files)
  const graph = new Map()
  const client = new Set(), action = new Set(), serverOnly = new Set()
  const unresolved = [], directTests = new Set(), imports = new Map()
  const isTest = file => file.startsWith('tests/') || file.includes('.test.')
  for (const file of files.sort()) {
    const source = ts.createSourceFile(file, readFileSync(resolve(root,file),'utf8'), ts.ScriptTarget.Latest)
    const directive = source.statements[0]?.expression?.text
    if (directive === 'use client') client.add(file)
    if (directive === 'use server') action.add(file)
    const dependencies = new Set()
    if (!isTest(file)) graph.set(file, dependencies)
    function visit(node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const bindings = node.importClause?.namedBindings ?? node.exportClause
        if (node.isTypeOnly || node.importClause?.isTypeOnly ||
            (!node.importClause?.name && bindings?.elements?.length && bindings.elements.every(item => item.isTypeOnly))) return
        record(node.moduleSpecifier?.text)
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        record(node.arguments[0]?.text)
      } else ts.forEachChild(node, visit)
    }
    function record(name) {
      if (name === 'server-only') serverOnly.add(file)
      if (!name || !/^(?:@\/|\.)/.test(name) || /\.(?:css|json|svg)$/.test(name)) return
      const base = name.startsWith('@/') ? name.slice(2) : join(dirname(file), name)
      const target = ['', '.ts','.tsx','.js','.jsx','.mjs','/index.ts','/index.tsx']
        .map(suffix => base + suffix).find(path => paths.has(path))
      if (!target) unresolved.push([file,name])
      else if (isTest(file)) {
        if (!isTest(target)) directTests.add(target)
      } else if (!dependencies.has(target)) {
        dependencies.add(target)
        imports.set(target,(imports.get(target) ?? 0)+1)
      }
    }
    visit(source)
  }
  // Group files which can reach each other, including edges across server actions.
  const index = new Map(), low = new Map(), active = new Set(), stack = [], cycles = []
  function visit(file) {
    index.set(file,index.size)
    low.set(file,index.get(file))
    active.add(file)
    stack.push(file)
    for (const target of graph.get(file) ?? []) {
      if (!index.has(target)) {
        visit(target)
        low.set(file,Math.min(low.get(file),low.get(target)))
      } else if (active.has(target)) low.set(file,Math.min(low.get(file),index.get(target)))
    }
    if (low.get(file) === index.get(file)) {
      const group = []
      do {
        const item = stack.pop()
        active.delete(item)
        group.push(item)
      } while (group.at(-1) !== file)
      if (group.length > 1 || graph.get(file)?.has(file)) cycles.push(group.sort())
    }
  }
  for (const file of graph.keys()) if (!index.has(file)) visit(file)
  const clientReached = new Set()
  function walk(file) {
    if (action.has(file) || clientReached.has(file)) return
    clientReached.add(file)
    graph.get(file)?.forEach(walk)
  }
  client.forEach(walk)
  const fanIn = [...imports].sort((a,b) => b[1]-a[1])
  return {
    root: relative(process.cwd(),root) || '.', files: graph.size, edges: fanIn.reduce((n,[,count]) => n+count,0),
    cycles, unresolved, directTestTargets: directTests.size, clientEntries: client.size,
    serverOnlyInClientGraph: [...clientReached].filter(file=>serverOnly.has(file)),
    mostImported: fanIn.slice(0,8),
    mostDependencies: [...graph].map(([f,deps])=>[f,deps.size]).sort((a,b)=>b[1]-a[1]).slice(0,5),
  }
}
for (const root of process.argv.slice(2)) console.log(JSON.stringify(scan(resolve(root)),null,2))
const current = scan(process.cwd())
console.log(JSON.stringify(current,null,2))
if (current.cycles.length || current.unresolved.length || current.serverOnlyInClientGraph.length) process.exitCode = 1
