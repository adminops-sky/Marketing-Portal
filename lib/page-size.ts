export const pageSizes=[10,30,50,100]
export const defaultPageSize=10
export const pageSize=(value:unknown)=>pageSizes.find(size=>String(size)===value) ?? defaultPageSize
// The default size stays out of the address, like page 1.
export const sizeParam=(size:number):Record<string,string>=>size===defaultPageSize ? {} : {size:String(size)}
export const pageNumber=(value:unknown)=>typeof value==='string' && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 1

// For lists the server already holds in full. A page past the end shows the last one.
export function slicePage<T>(all:T[],wanted:number,size:number) {
  const page=Math.min(wanted,Math.max(1,Math.ceil(all.length/size)))
  return {rows:all.slice((page-1)*size,page*size),page}
}
