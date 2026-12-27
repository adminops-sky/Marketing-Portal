import { ConfirmAction } from '@/modules/workspace/record-controls'
import { formatPortalTime } from "@/lib/portal-time";
import { FormSelect } from "@/components/ui/filter-select";
import Link from "next/link";
import { Suspense } from "react";
import { ScrollToHash } from "@/components/scroll-to-hash";
import { ChevronDown, Database, Gauge, Plug } from "lucide-react";
import { Field, Empty, Notice } from "@/components/fields";
import { PageHeading } from "@/components/page-heading";
import { Submit } from "@/components/submit";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GoogleIntegrationSettings } from "@/modules/google/settings-view";
import type { ApplicationDatabase } from "@/lib/database";
import { workspaceViewPath } from "@/modules/workspace/navigation";
import { requireWorkspace } from "@/modules/workspace/session";
import { sourceAdmins } from "@/modules/workspace/contracts";
import {
  credentialAction,
  revokeConnector,
  setConnectorManagement,
  runSignalClassification,
  selectSignalProvider,
  updateCreditLimit,
} from "./actions";
import { connectorResource } from "./urls";
import { AgentPrompts } from "./agent-prompts";
import { connectMetaPageToken, connectMetaToken } from "@/modules/meta/actions";
import { socialApps } from "@/modules/meta/app-config";
import { SocialSettings } from "./social-settings";
import styles from "./settings.module.css";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
type Usage =
  ApplicationDatabase["public"]["Functions"]["collection_monthly_usage"]["Returns"][number];
const credits = new Intl.NumberFormat("en");

function CreditMeter({
  usage,
  action,
}: {
  usage: Usage;
  action: (form: FormData) => Promise<void>;
}) {
  const { account_id: account, account_name: name, used, quota } = usage;
  const label = account ? name : "Workspace total";
  return (
    <li className="grid min-w-0 content-start gap-2.5 border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-1.5">
        <h3 className="min-w-0 wrap-break-word text-sm font-semibold">
          {label}
        </h3>
        <span className="text-sm tabular-nums">
          {credits.format(used)} / {credits.format(quota)} used
        </span>
      </div>
      <progress
        aria-label={label + " monthly scraping credits used"}
        value={quota ? Math.min(used, quota) : 1}
        max={quota || 1}
      />
      {used >= quota ? (
        <p className="text-xs text-muted-foreground">
          {quota ? "Monthly limit reached" : "Collection paused"}
        </p>
      ) : null}
      <details>
        <summary className="cursor-pointer text-xs font-medium underline-offset-4 hover:underline">
          Adjust quota
        </summary>
        <form action={action} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="period" value="monthly" />
          <input type="hidden" name="account" value={account ?? ""} />
          <Field label="Monthly quota">
            <Input
              name="quota"
              type="number"
              inputMode="numeric"
              min={0}
              max={2147483647}
              defaultValue={quota}
              required
            />
          </Field>
          <Submit secondary>Save quota</Submit>
        </form>
      </details>
    </li>
  );
}

function ProviderCredential({
  provider,
  title,
  configured,
  action,
}: {
  provider: string;
  title: string;
  configured: boolean;
  action: (form: FormData) => Promise<void>;
}) {
  const form = (
    <form
      action={action}
      className={configured ? undefined : "form-grid single"}
    >
      <input type="hidden" name="provider" value={provider} />
      <Field label={title + " API key"}>
        <Input
          name="secret"
          type="password"
          required
          minLength={8}
          maxLength={2048}
          autoComplete="off"
        />
      </Field>
      <div className="form-actions">
        <Submit>{configured ? "Replace API key" : "Save API key"}</Submit>
      </div>
    </form>
  );
  return configured ? (
    <>
      <details className={styles.disclosure}>
        <summary>Replace API key</summary>
        {form}
      </details>
      <details className="integration-remove">
        <summary>Remove saved credential</summary>
        <form action={action}>
          <input type="hidden" name="provider" value={provider} />
          <input type="hidden" name="operation" value="remove" />
          <FormSelect
            label="Confirm removal"
            name="confirm"
            placeholder="Select confirmation"
            required
            options={[{ value: "yes", label: "Remove credential" }]}
          />
          <ConfirmAction label="Remove credential" description={'Remove the saved '+title+' credential? Requests using it will stop working.'}/>
        </form>
      </details>
    </>
  ) : (
    form
  );
}

type IntegrationSettingsProps = {
  ctx: Context;
  query: Record<string, string | string[] | undefined>;
  classificationNotice?: string;
};

export function IntegrationSettings({ctx,query,classificationNotice}:IntegrationSettingsProps) {
  const admin = ctx.sectionLevels.integrations === "full" && sourceAdmins.includes(ctx.role);
  return <>
    <PageHeading title="Integrations" description="Connect data providers and grant your agents access to this workspace."/>
    <div className={styles.settingsGroup}>
      {admin && <Suspense fallback={<section className="panel" aria-busy="true" id="google">
        <Empty title="Google reporting">Loading client settings…</Empty>
      </section>}><GoogleIntegrationSettings ctx={ctx} query={query}/></Suspense>}
      <Suspense fallback={<section className="panel" aria-busy="true"><Empty title="Other integrations">Loading provider settings…</Empty></section>}>
        <IntegrationDetails ctx={ctx} query={query} classificationNotice={classificationNotice}/>
      </Suspense>
    </div>
  </>;
}

async function IntegrationDetails({
  ctx,
  classificationNotice, query,
}: IntegrationSettingsProps) {
  const admin = ctx.sectionLevels.integrations === "full" && sourceAdmins.includes(ctx.role);
  const wid = ctx.workspace.id;
  const hasMeta = admin && ctx.features.includes("portfolio") && ctx.sectionLevels.portfolio==="full";
  const [settings, grants, limits, monthly, meta, classifier, apps, social] =
    await Promise.all([
      admin ? ctx.db.rpc("integration_settings", { wid }) : null,
      ctx.db.rpc("agent_workspace_access", { wid }),
      admin ? ctx.db.rpc("collection_credit_limits", { wid }) : null,
      admin ? ctx.db.rpc("collection_monthly_usage", { wid }) : null,
      hasMeta
        ? ctx.db
            .from("meta_portfolios")
            .select("page_name,origin,status,instagram_id")
            .eq("workspace_id", wid)
            .maybeSingle()
        : null,
      admin ? ctx.db.rpc("signal_ai_provider", { wid }) : null,
      hasMeta ? socialApps() : null,
      hasMeta ? ctx.db.rpc("social_accounts",{wid}).abortSignal(AbortSignal.timeout(5000)) : null,
    ]);
  const monthlyPeriod = monthly?.data?.find((row) => row.account_id === null)?.period_start;
  const nextMonthlyReset = monthlyPeriod ? new Date(monthlyPeriod) : null;
  if (nextMonthlyReset) nextMonthlyReset.setUTCMonth(nextMonthlyReset.getUTCMonth() + 1);
  if (
    settings?.error ||
    grants.error ||
    limits?.error ||
    monthly?.error
  )
    throw new Error("Integration settings could not load");
  const configuredProviders = new Set(
    settings?.data?.map((row) => row.provider),
  );
  const active = grants.data ?? [];
  const actions = credentialAction.bind(null, wid);
  const revoke = revokeConnector.bind(null, wid);
  const manageConnector = setConnectorManagement.bind(null, wid);
  const updateLimit = updateCreditLimit.bind(null, wid);
  const metaTokenReady = hasMeta && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
  const metaConfigured = metaTokenReady && !!apps?.meta;
  const activeAI = classifier?.data;
  const connectedPage =
    meta?.data?.origin === "graph" ? meta.data.page_name : null;
  const providers = [
    {
      key: "creatorcrawl",
      title: "CreatorCrawl",
      description:
        "Collect posts and comments from approved social media sources.",
    },
    {
      key: "scrapecreators",
      title: "ScrapeCreators",
      description:
        "Collect posts and comments from approved social media sources.",
    },
  ] as const;
  const models = [
    { key: "gemini", title: "Gemini" },
    { key: "openai", title: "OpenAI GPT" },
    { key: "anthropic", title: "Claude" },
  ] as const;

  return (
    <>
      <section
        className={`panel integration-card ${styles.agent}`}
        id="mcp"
        aria-labelledby="agent-heading"
      >
        <header className="panel-header">
          <div>
            <h2 id="agent-heading">
              <Plug size={17} aria-hidden="true" /> Ask your agent
            </h2>
            <p>
              Add this MCP endpoint to ChatGPT, Claude, or Codex. Sign in,
              approve this workspace, then copy a prompt into your agent. For
              an existing connection, you can change its access below.
            </p>
            <div className={styles.connectActions}>
              <a
                className="quiet-link"
                href="https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/"
                target="_blank"
                rel="noreferrer"
              >
                Set up ChatGPT
              </a>
              <a
                className="quiet-link"
                href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
                target="_blank"
                rel="noreferrer"
              >
                Set up Claude
              </a>
            </div>
          </div>
        </header>
        <AgentPrompts
          endpoint={connectorResource()}
          workspace={ctx.workspace.name}
          listening={ctx.listeningWrite}
          projects={ctx.features.includes("projects")}
          management={admin && active.some(row=>row.management_enabled)}
        />
        {active.length ? (
          <ul className="connector-grants">
            {active.map((row) => (
              <li key={row.oauth_client_id + row.resource_uri}>
                <div>
                  <strong>{row.management_enabled ? "Workspace management" : "Read only"}</strong>
                  <small>
                    {row.oauth_client_id} · expires{" "}
                    <time dateTime={row.expires_at}>{formatPortalTime(row.expires_at)}</time>
                  </small>
                </div>
                {ctx.sectionLevels.integrations === "full" && <div className="flex shrink-0 flex-wrap items-start gap-2">
                  {admin && <form action={manageConnector}>
                    <input type="hidden" name="client_identifier" value={row.oauth_client_id} />
                    <input type="hidden" name="resource" value={row.resource_uri} />
                    <input type="hidden" name="mode" value={row.management_enabled ? "read" : "manage"} />
                    <Submit secondary>{row.management_enabled ? "Switch to read only" : "Allow management"}</Submit>
                  </form>}
                  <form action={revoke}>
                    <input
                      type="hidden"
                      name="client_identifier"
                      value={row.oauth_client_id}
                    />
                    <input
                      type="hidden"
                      name="resource"
                      value={row.resource_uri}
                    />
                    <ConfirmAction label="Revoke" description="Revoke this connector’s access to the workspace?" />
                  </form>
                </div>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-4 pb-4 text-xs text-muted-foreground">
            No authorized agents for your account.
          </div>
        )}
      </section>

      {!admin && (
        <Empty title="Provider settings">
          A workspace owner or admin can manage provider credentials.
        </Empty>
      )}
      {admin && (
        <div className={styles.settingsGroup}>
          {hasMeta && apps && (
            <section
              id="meta"
              className="panel integration-card"
              aria-labelledby="integration-meta"
            >
              <SocialSettings wid={wid} platform={ctx.platformAdmin} metaAppId={apps.meta?.appId}
                writable={apps.writable} revision={apps.revision} tiktokReady={!!apps.tiktok}
                pageStatus={meta?.error ? "unknown" : connectedPage ? meta?.data?.status : undefined}
                instagramLinked={!!connectedPage && !!meta?.data?.instagram_id}
                accounts={social?.data??null} result={query.social}/>
              <div className={styles.socialSetup}>
                <div>
                  <h3>Meta authorization</h3>
                  <p>{meta?.error ? "Saved Page status unavailable." : connectedPage
                    ? <><bdi>{connectedPage}</bdi>{meta?.data?.status==="access" ? " · Reconnect to restore access" : " · Saved Page"}
                      {meta?.data?.instagram_id ? " · Instagram linked" : " · No linked Instagram profile"}</>
                    : "Choose a Facebook Page and its linked Instagram professional profile."}</p>
                  {!metaTokenReady && (
                    <p>
                      The deployment needs a server service-role key to store
                      the Page token.
                    </p>
                  )}
                </div>
                <div className={styles.connectActions}>
                  {metaConfigured && social?.data && (
                    <a
                      href={`/api/auth/meta/login?workspace=${wid}${connectedPage?"&retry=1":""}`}
                      className={buttonVariants({ size: "lg" })}
                    >
                      {connectedPage?"Reconnect with Facebook":"Connect with Facebook"}
                    </a>
                  )}
                </div>
              </div>
              {metaTokenReady && (
                <details
                  className={styles.disclosure}
                >
                  <summary>
                    {connectedPage
                      ? "Replace with a Page access token"
                      : "Connect a company Page with an access token"}
                  </summary>
                  <form action={connectMetaPageToken.bind(null, wid)}>
                    <Field label="Facebook Page ID">
                      <Input
                        name="page_id"
                        inputMode="numeric"
                        pattern="[0-9]+"
                        maxLength={32}
                        required
                      />
                    </Field>
                    <Field label="Facebook Page access token">
                      <Input
                        type="password"
                        name="token"
                        minLength={8}
                        maxLength={8192}
                        autoComplete="off"
                        required
                      />
                    </Field>
                    <Submit>Connect Page</Submit>
                    <p className="basis-full text-xs text-muted-foreground">
                      Copy the Page ID and Page access token from the same{" "}
                      <code>me/accounts</code> result in{" "}
                      <a
                        className="quiet-link"
                        href="https://developers.facebook.com/tools/explorer/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Graph API Explorer
                      </a>
                      . Use Facebook OAuth to include a linked Instagram
                      professional account.
                    </p>
                  </form>
                </details>
              )}
              {metaConfigured && (
                <details className={styles.disclosure}>
                  <summary>Use a Meta User access token</summary>
                  <form action={connectMetaToken.bind(null, wid)}>
                    <Field label="Meta User access token">
                      <Input
                        type="password"
                        name="token"
                        required
                        minLength={8}
                        maxLength={8192}
                        autoComplete="off"
                      />
                    </Field>
                    <Submit>Verify token</Submit>
                    <p className="basis-full text-xs text-muted-foreground">
                      Use a token issued for the portal’s Meta app, with access
                      to a Page you manage. Choose the Page after verification.
                    </p>
                  </form>
                </details>
              )}
              {metaConfigured && ctx.features.includes("campaigns") && (
                <div className={`panel-footer ${styles.connectActions}`}>
                  <a
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                    href={`/api/auth/meta/login?workspace=${wid}&ads=1&retry=1`}
                  >
                    Authorize ad account access
                  </a>
                  <Link
                    className="quiet-link"
                    href={workspaceViewPath(wid, "campaigns")}
                  >
                    Go to campaigns
                  </Link>
                </div>
              )}
            </section>
          )}
          <section
            className={`panel integration-card ${styles.classification}`}
            id="classification"
            aria-labelledby="integration-ai"
          >
            <ScrollToHash id="classification" />
            <header className="panel-header">
              <div>
                <h2 id="integration-ai">AI setup</h2>
                <p>
                  One provider for the whole workspace. It classifies new
                  signals, posts and campaigns, drafts marketing advice and
                  helps the CRM assistant.
                </p>
              </div>
            </header>
            <Notice code={classificationNotice} />
            {activeAI ? (
              <>
                <form
                  action={selectSignalProvider.bind(null, wid)}
                  className={styles.aiChoice}
                >
                  <p
                    className={styles.classificationHelp}
                    id="classification-help"
                  >
                    Save a provider key below to enable it here.
                  </p>
                  <FormSelect
                    label="Active provider"
                    name="provider"
                    defaultValue={activeAI}
                    aria-describedby="classification-help"
                    options={[
                      { value: "off", label: "Keyword rules only" },
                      ...models.map(({ key, title }) => {
                        const needsKey =
                          key !== "gemini" && !configuredProviders.has(key);
                        return {
                          value: key,
                          label: title,
                          disabled: needsKey && activeAI !== key,
                          detail: needsKey ? "API key required" : undefined,
                        };
                      }),
                    ]}
                  />
                  <Submit secondary>Set provider</Submit>
                </form>
                {activeAI !== "off" && ctx.listeningWrite && (
                  <div className={styles.aiRun}>
                    <div>
                      <h3>Verify classification</h3>
                      <p>Test with a sample or classify the next batch of existing signals.</p>
                    </div>
                    <form action={runSignalClassification.bind(null,wid)}>
                      <Submit secondary name="mode" value="test">Test provider</Submit>
                      <Submit name="mode" value="backlog">Classify pending signals</Submit>
                    </form>
                  </div>
                )}
                <div
                  className={styles.providerList}
                  aria-labelledby="classification-keys"
                >
                  <h3 id="classification-keys">Provider API keys</h3>
                  {models.map(({ key, title }) => (
                    <details key={key}>
                      <summary>
                        {title}
                        <span
                          className={
                            configuredProviders.has(key)
                              ? "badge badge-green"
                              : "badge"
                          }
                        >
                          {configuredProviders.has(key)
                            ? "Key saved"
                            : "Add API key"}
                        </span>
                        <ChevronDown size={16} aria-hidden="true" />
                      </summary>
                      {key === "gemini" && !configuredProviders.has(key) && (
                        <p className="text-xs text-muted-foreground">
                          Gemini can also use a server key for its configured workspace.
                        </p>
                      )}
                      <ProviderCredential
                        provider={key}
                        title={title}
                        configured={configuredProviders.has(key)}
                        action={actions}
                      />
                    </details>
                  ))}
                </div>
              </>
            ) : (
              <p role="status" className={styles.classificationStatus}>
                {classifier?.error?.code === "PGRST202"
                  ? "Provider setup will be available after the database update."
                  : "AI classification settings could not load. Refresh this page and try again."}
              </p>
            )}
          </section>
          <h2>Collection providers</h2>
          <div className="integration-grid">
            {providers.map(({ key, title, description }) => {
              const configured = configuredProviders.has(key);
              const daily =
                limits?.data?.find((row) => row.provider === key)
                  ?.daily_credits ?? 0;
              return (
                <section className="panel integration-card" key={key} id={key}>
                  <header className="panel-header">
                    <div>
                      <h2>
                        <Database size={16} aria-hidden="true" /> {title}
                      </h2>
                      <p>{description}</p>
                    </div>
                    <span
                      className={
                        configured && daily ? "badge badge-green" : "badge"
                      }
                    >
                      {!configured
                        ? "Setup required"
                        : daily
                          ? "Key saved"
                          : "Paused"}
                    </span>
                  </header>
                  <ProviderCredential
                    provider={key}
                    title={title}
                    configured={configured}
                    action={actions}
                  />
                  <p className="px-4 text-xs text-muted-foreground pb-2">
                    Save a key and a positive daily limit, then collect or set a schedule in Sources.
                  </p>
                  <form action={updateLimit} className={styles.daily}>
                    <input type="hidden" name="period" value="daily" />
                    <input type="hidden" name="provider" value={key} />
                    <Field label="Daily credit limit">
                      <Input
                        name="quota"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={20}
                        defaultValue={daily}
                        required
                      />
                    </Field>
                    <Submit secondary>Save limit</Submit>
                    <p>Set to 0 to pause collection. Only runs that save new signals count toward this limit.</p>
                  </form>
                </section>
              );
            })}
          </div>
          <section className="panel integration-card">
            <header className="panel-header">
              <div>
                <h2>
                  <Gauge size={16} aria-hidden="true" /> Monthly scraping
                  credits
                </h2>
                <p>
                  Charges count against the workspace and the linked client account.
                  {nextMonthlyReset && <> Usage resets <time dateTime={nextMonthlyReset.toISOString()}>{formatPortalTime(nextMonthlyReset)}</time>.</>}
                </p>
              </div>
            </header>
            <ul className="grid gap-2.5 px-4 pb-4 sm:grid-cols-2">
              {monthly?.data?.map((usage) => (
                <CreditMeter
                  key={usage.account_id ?? wid}
                  usage={usage}
                  action={updateLimit}
                />
              ))}
            </ul>
          </section>
        </div>
      )}
    </>
  );
}
