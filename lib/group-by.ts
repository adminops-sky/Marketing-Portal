/** Map.groupBy, which Safari before 17.4 does not have. */
export function groupBy<Item,Key>(items:Iterable<Item>,key:(item:Item)=>Key) {
  const groups=new Map<Key,Item[]>()
  for (const item of items) {
    const group=groups.get(key(item))
    if (group) group.push(item)
    else groups.set(key(item),[item])
  }
  return groups
}
