export function supabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  return url && key ? { url, key } : null
}

const productionOrigin = 'https://marketing-portal-brown.vercel.app'
// 3226 is the local test environment (npm run dev:test).
const localOrigins = ['http://localhost:3000','http://localhost:3226']

export function appOrigin(configuredOrigin: string | undefined) {
  return [productionOrigin, ...localOrigins].find(origin => configuredOrigin === origin || configuredOrigin === origin + '/') ?? null
}

export function canonicalAppOrigin(env: Readonly<Record<string, string | undefined>> = process.env) {
  const configured = appOrigin(env.APP_URL)
  if (!env.VERCEL_ENV || env.VERCEL_ENV === 'development') return configured
  if (configured === productionOrigin) return productionOrigin
  const platformOrigin = appOrigin(env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL)
  return platformOrigin === productionOrigin ? platformOrigin : null
}
