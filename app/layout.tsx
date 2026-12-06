import type { Metadata } from 'next'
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

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Extensions can annotate the document root before React hydrates it.
  return <html lang="en" className={GeistSans.variable+' '+oxanium.variable} suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{__html:themeBootstrap}}/></head>
    <body>{children}</body>
  </html>
}
