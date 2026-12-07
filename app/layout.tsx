import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Script from 'next/script'
import { GeistSans } from 'geist/font/sans'
import './globals.css'
import localFont from 'next/font/local'
import { themeBootstrap } from '@/lib/theme'

const oxanium = localFont({src:'./fonts/oxanium-latin.woff2',variable:'--font-oxanium',weight:'200 800',display:'swap'})

export const metadata: Metadata = {
  title: { default: 'Marketing Portal', template: '%s · Marketing Portal' },
  robots: { index:false, follow:false },
  description: 'A workspace for marketing work, social listening and time.',
  icons: { icon: { url: '/logo.svg', type: 'image/svg+xml' } },
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  // The theme bootstrap can update the document root before hydration.
  return <html lang="en" className={GeistSans.variable+' '+oxanium.variable} suppressHydrationWarning>
    <body>
      <Script id="portal-theme" strategy="beforeInteractive" nonce={nonce}>{themeBootstrap}</Script>
      {children}
    </body>
  </html>
}
