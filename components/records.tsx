import type { ComponentProps, CSSProperties } from 'react'

type Paged = { page?:number; size?:number }

// The numbers are CSS counters (see "Record numbers" in globals.css), so a list only says how many records came before its page.
const numbered = (page=1,size=0,style?:CSSProperties) =>
  ({'data-records':'',style:{'--records-before':(page-1)*size,...style} as CSSProperties})

/** The table every page uses. It numbers its rows and keeps counting from one page to the next. */
export function RecordTable({page,size,style,...props}:ComponentProps<'table'> & Paged) {
  return <table {...numbered(page,size,style)} {...props}/>
}

/** The same numbers for records drawn as blocks. The class `record-number` goes on the text the number stands before. */
export function RecordList({page,size,style,...props}:ComponentProps<'div'> & Paged) {
  return <div {...numbered(page,size,style)} {...props}/>
}
