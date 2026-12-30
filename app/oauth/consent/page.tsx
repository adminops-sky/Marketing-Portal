import { FormSelect } from "@/components/ui/filter-select";
import { buttonVariants } from "@/components/ui/button";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Submit } from "@/components/submit";
import { oauthAuthorizationId } from "@/lib/invite-continuation";
import { authenticated } from "@/lib/supabase";
import { endUnusedConsents } from "@/modules/integrations/consents";
import { consentToConnector } from "./actions";
import { AuthLayout } from "../../login/auth-layout";
import links from "../../login/login.module.css";
import styles from "./consent.module.css";

export default async function ConnectorConsent({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string; notice?: string }>;
}) {
  const query = await searchParams;
  const authorization = oauthAuthorizationId.safeParse(query.authorization_id);
  if (!authorization.success) return <ConsentError />;
  const { db, user } = await authenticated(undefined, authorization.data);
  // First, because Supabase approves an agent it remembers as soon as the request is read.
  const checked = await endUnusedConsents(db);
  const [details, workspaces] = await Promise.all([
    db.auth.oauth.getAuthorizationDetails(authorization.data),
    // An agent works only for a member, so a Super Admin does not choose among all workspaces here.
    db.from("workspaces").select("id,name,workspace_members!inner()").eq("workspace_members.user_id",user).order("name").limit(100),
  ]);
  if (details.error || workspaces.error || !details.data)
    return <ConsentError />;
  if ("redirect_url" in details.data) {
    // Without the check this could be an agent whose access ended. It would only get refusals.
    if (!checked) return <ConsentError />;
    redirect(details.data.redirect_url);
  }
  if (details.data.user.id !== user) return <ConsentError />;
  return (
    <AuthLayout
      title={"Connect " + (details.data.client.name || "an agent")}
      description="Choose a workspace and what this agent can do there. Access lasts 90 days and can be revoked in Integrations."
    >
          <dl className={styles.connectionDetails}>
            <div>
              <dt>Return to</dt>
              <dd>
                <bdi>{new URL(details.data.redirect_uri).hostname}</bdi>
              </dd>
            </div>
            {details.data.scope && (
              <div>
                <dt>Sign-in scopes</dt>
                <dd>{details.data.scope}</dd>
              </div>
            )}
          </dl>
          {query.notice ? (
            <Alert variant="destructive">
              <AlertDescription>
                {query.notice === "management"
                  ? "Management needs an Owner or Admin with Full access in the selected workspace. Choose Read only or select another workspace."
                  : "Access could not be saved. Check your workspace permissions and try again."}
              </AlertDescription>
            </Alert>
          ) : null}
          {workspaces.data.length ? (
            <form className="form-grid single" action={consentToConnector}>
              <input
                type="hidden"
                name="authorization"
                value={authorization.data}
              />
              <FormSelect
                className="pt-2"
                label="Workspace"
                name="workspace"
                placeholder="Choose a workspace"
                required
                options={workspaces.data.map((row) => ({
                  value: row.id,
                  label: row.name,
                }))}
              />
              <FormSelect
                label="Access"
                name="access"
                defaultValue="read"
                aria-describedby="agent-access-details"
                options={[
                  {
                    value: "read",
                    label: "Read only",
                    detail:
                      "Read project names, workspace counts and recent topic totals.",
                  },
                  {
                    value: "manage",
                    label: "Manage workspace",
                    detail:
                      "Read and change classifications, projects, tasks, campaigns and listening records.",
                  },
                ]}
              />
              <p id="agent-access-details" className={styles.accessHelp}>
                Workspace Owners and Admins with Full access can grant
                management.
              </p>
              <Submit name="decision" value="allow">
                Allow access
              </Submit>
            </form>
          ) : (
            <p>
              Create or join a workspace before granting connector access.{" "}
              <Link className="quiet-link" href="/">
                Open Marketing Portal
              </Link>
            </p>
          )}
          <form className={links.links} action={consentToConnector}>
            <input
              type="hidden"
              name="authorization"
              value={authorization.data}
            />
            <Submit secondary name="decision" value="deny">
              Deny access
            </Submit>
          </form>
    </AuthLayout>
  );
}

function ConsentError() {
  return (
    <AuthLayout
      title="Connection unavailable"
      description="Restart authorization from your MCP client."
    >
      <Link className={buttonVariants({ size: "lg", className: "w-fit" })} href="/">
        Back to Marketing Portal
      </Link>
    </AuthLayout>
  );
}
