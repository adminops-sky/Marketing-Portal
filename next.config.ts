import type { NextConfig } from 'next'

const config: NextConfig = {
  // Lets npm run dev:test run beside npm run dev.
  distDir: process.env.PORTAL_LOCAL_PORT ? '.next/local' : '.next',
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  devIndicators: false,
  experimental: {
    serverActions: { bodySizeLimit: '4mb' },
    // Recompile on a dev-server restart instead of reusing stale Turbopack chunks.
    turbopackFileSystemCacheForDev: false,
    // Next 16.4.6's server Fast Refresh can retain stale exports after route and action edits.
    turbopackServerFastRefresh: false,
  },
  // The board and the deleted leads are views of the leads list. Links and bookmarks to their old pages keep their filters.
  async redirects() {
    return [
      { source:'/w/:workspace/crm/team-today', destination:'/w/:workspace/crm/today', permanent:false },
      { source:'/w/:workspace/crm/follow-ups', destination:'/w/:workspace/crm/today?view=followups', permanent:false },
      { source:'/w/:workspace/crm/meetings', destination:'/w/:workspace/crm/calendar?as=meetings', permanent:false },
      { source:'/w/:workspace/crm/pipeline', destination:'/w/:workspace/crm/leads?as=board', permanent:false },
      { source:'/w/:workspace/crm/approvals', destination:'/w/:workspace/crm/needs-review?by=assignments', permanent:false },
      { source:'/w/:workspace/crm/duplicates', destination:'/w/:workspace/crm/needs-review?by=repeats', permanent:false },
      { source:'/w/:workspace/crm/review', destination:'/w/:workspace/crm/needs-review?by=forms', permanent:false },
      { source:'/w/:workspace/crm/alerts', destination:'/w/:workspace/notifications?type=leads', permanent:false },
      { source:'/w/:workspace/crm/deleted', destination:'/w/:workspace/crm/leads?state=deleted', permanent:false },
    ]
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        // Preserve Origin on same-origin HTML POSTs while withholding cross-origin referrers.
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        ...(process.env.NODE_ENV === 'production'
          ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]
          : []),
      ],
    }, ...['/auth/confirm-email','/auth/staff-invitation','/auth/reset-password',
      '/join','/login','/register','/pending-approval'].map(source => ({
      source,
      headers: [{ key:'Referrer-Policy', value:'strict-origin' }],
    })), ...['/auth/callback','/api/auth/google/start','/api/auth/google/callback',
      '/api/auth/meta/login','/api/auth/meta/callback'].map(source => ({
      source,
      headers:[{ key:'Referrer-Policy', value:'no-referrer' }],
    }))]
  },
}
export default config
