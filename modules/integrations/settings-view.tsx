import { ConfirmAction } from '@/modules/workspace/record-controls'
import { formatPortalDate, formatPortalTime } from "@/lib/portal-time";
import { FormSelect } from "@/components/ui/filter-select";
import Link from "next/link";
import { Suspense } from "react";
import { ScrollToHash } from "@/components/scroll-to-hash";
import { ChevronDown, Gauge, Plug } from "lucide-react";
import { Field, Empty, Notice } from "@/components/fields";
import { PageHeading } from "@/components/page-heading";
import { Submit } from "@/components/submit";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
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
import { IntegrationRow, StandingMark } from "./integration-row";
import { integrationNeeds } from "./needs";
import { SetupSheet } from "./setup-sheet";
import { SocialSettings } from "./social-settings";
import { aiStanding, collectorStanding } from "./standing";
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
      <Progress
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
          Adjust limit
        </summary>
        <form action={action} className="mt-2 flex flex-wrap items-end gap-2">
          <input type="hidden" name="period" value="monthly" />
          <input type="hidden" name="account" value={account ?? ""} />
          <Field label="Monthly credit limit">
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
          <Submit secondary>Save limit</Submit>
        </form>
      </details>
    </li>
  );
}

function ProviderCredential({
  provider,
  title,
  saved,
  needed,
  action,
}: {
  provider: string;
  title: string;
  /** When the key was saved. The key itself never comes back. */
  saved?: string;
  /** The workspace waits for this key. Without it the service was only never set up. */
  needed?: boolean;
  action: (form: FormData) => Promise<void>;
}) {
  const configured = !!saved;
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
  return saved ? (
    <>
      <details className={styles.disclosure+" "+styles.savedKey}>
        <summary><StandingMark standing={{tone:"ok",label:"Key saved "+formatPortalDate(saved)}}/><span>Replace API key</span></summary>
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
    <>
      <StandingMark standing={{tone:needed ? "need" : "off",label:"API key required"}}/>
      {form}
    </>
  );
}

type IntegrationSettingsProps = {
  ctx: Context;
  query: Record<string, string | string[] | undefined>;
  classificationNotice?: string;
};

export function IntegrationSettings({ctx,query,classificationNotice}:IntegrationSettingsProps) {
  const admin = ctx.sectionLevels.integrations === "full" && sourceAdmins.includes(ctx.role);
  const loading = (what:string) => <section className="panel p-4" aria-busy="true" role="status">
    <span className="sr-only">Loading {what}…</span><Skeleton className="h-48"/>
  </section>;
  return <>
    <PageHeading title="Integrations" description="Connect data providers and grant your agents access to this workspace."/>
    {admin && <Suspense fallback={<p className={styles.needs} role="status">Checking what needs your input…</p>}><Needs ctx={ctx}/></Suspense>}
    <div className={styles.settingsGroup}>
      {admin && <Suspense fallback={loading("client settings")}><GoogleIntegrationSettings ctx={ctx} query={query}/></Suspense>}
      <Suspense fallback={loading("provider settings")}>
        <IntegrationDetails ctx={ctx} query={query} classificationNotice={classificationNotice}/>
      </Suspense>
    </div>
  </>;
}

async function Needs({ctx}:{ctx:Context}) {
  const {needs,checked} = await integrationNeeds(ctx);
  return <p className={styles.needs}>{needs.length ? <>
    <strong>{needs.length}</strong> {needs.length===1 ? "integration needs" : "integrations need"} your input
    {needs.map(({href,name})=><Link key={name} prefetch={false} scroll={false} href={href}>{name}</Link>)}
  </> : checked ? "Nothing needs your input" : "Not every integration could be checked"}</p>;
}

async function IntegrationDetails({
  ctx,
  classificationNotice, query,
}: IntegrationSettingsProps) {
  const admin = ctx.sectionLevels.integrations === "full" && sourceAdmins.includes(ctx.role);
  const wid = ctx.workspace.id;
  // The database keeps the provider next to the keyword rules, which belong to Market Intelligence.
  const setsProvider = ctx.sectionLevels.listening === "full";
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
  const configuredProviders = new Map(
    settings?.data?.map((row) => [row.provider, row.updated_at]),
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
        "Collect posts and comments from approved social media sources, and search for businesses that pay for ads.",
    },
  ] as const;
  const models = [
    { key: "gemini", title: "Gemini" },
    { key: "openai", title: "OpenAI GPT" },
    { key: "anthropic", title: "Claude" },
  ] as const;

  const answer = typeof query.notice === "string" ? <Notice code={query.notice}/> : null;
  const collecting = providers.some(({key})=>configuredProviders.has(key));
  const ai = aiStanding({active:activeAI,keys:configuredProviders,collecting});
  const total = monthly?.data?.find((row) => row.account_id === null);
  return (
    <>
      <section className="panel" id="mcp" aria-labelledby="agent-heading">
        <header className="panel-header">
          <h2 id="agent-heading" className={styles.titled}>
            <Plug size={17} aria-hidden="true" /> Ask your agent
          </h2>
        </header>
        <ul className={styles.rows}>
          <IntegrationRow name="ChatGPT, Claude or Codex" about="Your own agent reads this workspace"
            standing={active.length ? {tone:"ok",label:active.length+(active.length===1 ? " agent" : " agents")} : {tone:"off",label:"No authorized agents"}}>
            <SetupSheet name="mcp" answer={answer} title="Ask your agent" description="Connect your own agent to this workspace."
              label={active.length ? "Manage" : "Set up"}>
              <div className={styles.guide}>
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
          <div className="text-xs text-muted-foreground">
            No authorized agents for your account.
          </div>
        )}
            </SetupSheet>
          </IntegrationRow>
        </ul>
      </section>

      {!admin && (
        <section className="panel"><Empty title="Provider settings">
          A workspace owner or admin can manage provider credentials.
        </Empty></section>
      )}
      {admin && (
        <>
          {hasMeta && apps && (
            <section
              id="meta"
              className="panel"
              aria-labelledby="integration-meta"
            >
              <SocialSettings wid={wid} platform={ctx.platformAdmin} metaAppId={apps.meta?.appId}
                writable={apps.writable} revision={apps.revision} tiktokReady={!!apps.tiktok}
                pageStatus={meta?.error ? "unknown" : connectedPage ? meta?.data?.status : undefined}
                instagramLinked={!!connectedPage && !!meta?.data?.instagram_id}
                accounts={social?.data??null} result={query.social}>
              <div className={styles.socialSetup}>
                <div>
                  <h3>Meta authorization</h3>
                  <p>{meta?.error ? "Saved Page status unavailable." : connectedPage
                    ? <><bdi>{connectedPage}</bdi>{meta?.data?.status==="access" ? " · Reconnect to restore access" : " · Saved Page"}
                      {meta?.data?.instagram_id ? " · Instagram linked" : " · No linked Instagram profile"}</>
                    : "Choose a Facebook Page and its linked Instagram professional profile."}</p>
                  {!metaConfigured && <p>Waiting for deployment setup. A Super Admin adds the Meta app first.</p>}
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
                      href={`/api/auth/meta/login?workspace=${wid}&retry=1`}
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
                      Only for a workspace that is not signed in with Facebook.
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
                      . Extend the User token in Meta’s Access Token Debugger
                      first, otherwise the Page token ends within hours. Connect
                      with Facebook is the normal way and also includes
                      Instagram.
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
              </SocialSettings>
            </section>
          )}
          <section
            className="panel"
            id="classification"
            aria-labelledby="integration-ai"
          >
            <ScrollToHash id="classification" />
            <header className="panel-header">
              <div>
                <h2 id="integration-ai">AI setup</h2>
                <p>
                  One provider for the whole workspace. It classifies new
                  signals, posts and campaigns, drafts marketing advice,
                  suggests market words and helps the CRM assistant.
                </p>
              </div>
            </header>
            <ul className={styles.rows}>
              <IntegrationRow name="Active provider" standing={ai}
                detail={<p>{models.find(({key})=>key===activeAI)?.title}</p>}>
                <SetupSheet name="ai" answer={<Notice code={classificationNotice} />} title="AI setup" description="One provider for the whole workspace."
                  label={ai.tone==="ok" ? "Manage" : "Set up"} primary={ai.tone==="need"}>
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
                    {setsProvider ? "Save a provider key below to enable it here."
                      : "Changing the provider needs Full access to Market Intelligence. Ask an Owner to check your permissions."}
                  </p>
                  <FormSelect
                    label="Active provider"
                    name="provider"
                    defaultValue={activeAI}
                    disabled={!setsProvider}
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
                  <Submit secondary disabled={!setsProvider}>Set provider</Submit>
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
                    <details key={key} open={ai.tone === "need" && key === activeAI}>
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
                        saved={configuredProviders.get(key)}
                        needed={ai.tone === "need" && key === activeAI}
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
                </SetupSheet>
              </IntegrationRow>
            </ul>
          </section>
          <section className="panel" aria-labelledby="integration-collection">
            <header className="panel-header">
              <div>
                <h2 id="integration-collection">Collection providers</h2>
                <p>
                  Every credit counts for the day and the month, also of business
                  searches. A request without a known price counts as 1.
                </p>
              </div>
            </header>
            <ul className={styles.rows}>
            {providers.map(({ key, title, description }) => {
              const configured = configuredProviders.has(key);
              const daily =
                limits?.data?.find((row) => row.provider === key)
                  ?.daily_credits ?? 0;
              const standing = collectorStanding(configured,daily);
              return (
                <IntegrationRow key={key} name={title} about={description} standing={standing}
                  detail={configured && <p>Daily credit limit {credits.format(daily)}</p>}>
                  <SetupSheet name={key} answer={answer} title={title} description={description} label={configured ? "Manage" : "Set up"}>
                  <ProviderCredential
                    provider={key}
                    title={title}
                    saved={configuredProviders.get(key)}
                    action={actions}
                  />
                  <p className="pt-3 text-xs text-muted-foreground">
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
                        max={1000}
                        defaultValue={daily}
                        required
                      />
                    </Field>
                    <Submit secondary>Save limit</Submit>
                    <p>0 to 1,000. With 0 this provider is paused.</p>
                  </form>
                  </SetupSheet>
                </IntegrationRow>
              );
            })}
            </ul>
          </section>
          <section className="panel" aria-labelledby="integration-credits">
            <header className="panel-header">
              <h2 id="integration-credits" className={styles.titled}>
                <Gauge size={16} aria-hidden="true" /> Monthly scraping
                credits
              </h2>
            </header>
            <ul className={styles.rows}>
              <IntegrationRow name="Workspace total"
                about={nextMonthlyReset && <>Usage resets <time dateTime={nextMonthlyReset.toISOString()}>{formatPortalTime(nextMonthlyReset)}</time>.</>}
                standing={total && total.used>=total.quota ? {tone:"paused",label:total.quota ? "Monthly limit reached" : "Collection paused"} : undefined}
                detail={total && <p>{credits.format(total.used)} / {credits.format(total.quota)} used</p>}>
                <SetupSheet name="credits" answer={answer} title="Monthly scraping credits" label="Manage"
                  description="Credits count for the workspace, and for the client of the source. A business search counts for the workspace only.">
            <ul className="grid gap-2.5">
              {monthly?.data?.map((usage) => (
                <CreditMeter
                  key={usage.account_id ?? wid}
                  usage={usage}
                  action={updateLimit}
                />
              ))}
            </ul>
                </SetupSheet>
              </IntegrationRow>
            </ul>
          </section>
        </>
      )}
    </>
  );
}
