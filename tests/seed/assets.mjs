// Local PDF payloads matching the seeded object revisions. Never contact storage.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'

const {PGHOST,PGPORT,PGUSER,PGDATABASE,PATH}=process.env
assert.match(PGHOST,/^(?:\/private)?\/tmp\/portal-seed-[a-zA-Z0-9]{10}\/socket$/)
assert.match(PGDATABASE,/^portal_demo_(minimal|realistic|stress)$/)
const inventory=execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','-c',`
 select a.object_revision,a.byte_size from public.workspace_assets a
 join demo.assets d on d.asset_id=a.id
 where a.file_format='pdf' and a.state='ready' and current_setting('listen_addresses')=''
 and exists(select from demo.manifest m where m.root=current_setting('data_directory') and m.seeded_at is not null)
 order by a.object_revision`],{env:{PGHOST,PGPORT,PGUSER,PGDATABASE,PATH},encoding:'utf8'}).trim().split('\n')
const dest=join(dirname(PGHOST),PGDATABASE+'-assets')
mkdirSync(dest,{recursive:true,mode:0o700})
for(const row of inventory){
  const [id,size]=row.split('|')
  assert.match(id,/^[a-f0-9-]{36}$/)
  const stream='BT /F1 18 Tf 55 728 Td (Demo creative brief) Tj 0 -32 Td /F1 11 Tf (Review the campaign copy and approve the landing page.) Tj 0 -28 Td ('+id+') Tj ET\n'
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream',
  ]
  let pdf='%PDF-1.4\n'
  const entries=objects.map((body,i)=>{
    const offset=String(pdf.length).padStart(10,'0')
    pdf+=(i+1)+' 0 obj\n'+body+'\nendobj\n'
    return offset+' 00000 n \n'
  })
  pdf+='xref\n0 6\n0000000000 65535 f \n'+entries.join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n'
  pdf=pdf.padEnd(Number(size)-6,' ')+'%%EOF\n'
  assert.equal(Buffer.byteLength(pdf),Number(size))
  const file=join(dest,id+'.pdf')
  try {writeFileSync(file,pdf,{flag:'wx',mode:0o600})}
  catch(error){if(error.code!=='EEXIST')throw error}
  assert.equal(readFileSync(file,'utf8'),pdf)
}
console.log(inventory.length+' fixture PDFs verified')
