import { Brand } from '@/components/brand'
import { DeleteAccountForm } from './delete-account-form'

export function DeleteAccountView({ email, back }: { email: string; back: string }) {
  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card">
    <h1>Delete your account</h1>
    <p>Your sign-in, personal time entries and demo workspace will be permanently deleted. You’ll lose access to every workspace.</p>
    <p>If you’re the only owner of a workspace, make somebody else an Owner in Staff management first.</p>
    <DeleteAccountForm email={email} back={back}/>
  </section></div></main>
}
