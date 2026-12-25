import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Brand } from '@/components/brand'
import { Submit } from '@/components/submit'
import { emailLinkCredentials } from '@/lib/email-link'
import { confirmEmail } from '../actions'

export const metadata: Metadata = { title:'Verify email', referrer:'strict-origin' }

export default async function ConfirmEmail({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>
}) {
  const query = await searchParams
  if (typeof query.code==='string' && /^[A-Za-z0-9_-]{1,2048}$/.test(query.code)) {
    redirect('/auth/callback?code='+query.code)
  }
  const credentials = emailLinkCredentials(query)
  return <main className="entry"><div className="entry-inner"><Brand/>
    <section className="entry-card">
      <h1>Verify your email</h1>
      {credentials ? <>
        <p>Confirm this email link to sign in to Marketing Portal.</p>
        <form className="form-grid single" action={confirmEmail}>
          <input name="token_hash" type="hidden" value={credentials.token_hash}/>
          <input name="type" type="hidden" value={credentials.type}/>
          <Submit>Verify and sign in</Submit>
        </form>
      </> : <>
        <p>This link is incomplete or expired. Open a newer email or sign in with your password.</p>
        <Link className="quiet-link" href="/login">Go to sign in</Link>
      </>}
    </section>
  </div></main>
}
