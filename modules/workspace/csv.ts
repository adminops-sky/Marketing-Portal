export function csvRow(cells: readonly (string | number)[]) {
  return cells.map(cell => {
    const text = String(cell)
    const safe = /^[\t\r\n]|^\s*[=+@-]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(',') + '\r\n'
}
