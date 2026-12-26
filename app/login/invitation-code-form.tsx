import { openInvitation } from '../auth/actions'
import { AuthForm } from './auth-form'

export function InvitationCodeForm() {
  return <AuthForm form="invitation" action={openInvitation} submit="Continue with code" working="Checking code…"
    fields={[{ id:'invitation-code', name:'invite', label:'Invitation code', kind:'code', hint:'The 64-character code from your invitation.' }]}/>
}
