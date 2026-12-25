import assert from 'node:assert/strict'
import ts from 'typescript'

// Compare the types actually used by the app, including mapped types and intersections.
// Some DB-only columns are intentionally omitted from this narrower application contract.
export async function checkContracts(db) {
  const file = 'lib/database.ts'
  const program = ts.createProgram([file], { strict: true, skipLibCheck: true })
  const checker = program.getTypeChecker()
  const declaration = program.getSourceFile(file).statements.find(
    node => ts.isTypeAliasDeclaration(node) && node.name.text === 'ApplicationDatabase'
  )
  assert.ok(declaration, 'ApplicationDatabase declaration is missing')
  function property(type, key) {
    const symbol = type.getProperty(key)
    assert.ok(symbol, `Missing application type for ${key}`)
    return checker.getTypeOfSymbolAtLocation(symbol, declaration)
  }
  const names = type => type.getProperties().map(symbol => symbol.name).sort()
  const schema = property(checker.getTypeAtLocation(declaration), 'public')
  const functions = property(schema, 'Functions')
  const tables = property(schema, 'Tables')
  const { rows: routines } = await db.query(`
    select proname as name, coalesce(proargnames[1:pronargs], '{}'::text[]) as args
    from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'
  `)
  const { rows: columns } = await db.query(`
    select table_name as name, array_agg(column_name::text) as fields
    from information_schema.columns where table_schema = 'public' group by table_name
  `)
  for (const name of names(functions)) {
    const expected = names(property(property(functions, name), 'Args'))
    const matches = routines.filter(row => row.name === name)
    assert.ok(matches.length, `Missing public RPC ${name}`)
    assert.ok(matches.some(row => row.args.length === expected.length && expected.every(key => row.args.includes(key))),
      `RPC argument names differ for ${name}, expected [${expected}], found [${matches.map(row => row.args)}]`)
  }
  for (const name of names(tables)) {
    const table = columns.find(row => row.name === name)
    assert.ok(table, `Missing public table ${name}`)
    for (const key of names(property(property(tables, name), 'Row'))) {
      assert.ok(table.fields.includes(key), `Missing column ${name}.${key}`)
    }
  }
  console.log('Application contracts passed', names(functions).length, 'RPCs and', names(tables).length, 'tables')
}
