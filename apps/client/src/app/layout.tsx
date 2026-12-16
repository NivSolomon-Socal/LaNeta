import Script from 'next/script'
import type { Metadata, Viewport } from 'next'
import { ClerkProvider } from '@clerk/nextjs'
import { esES } from '@clerk/localizations'
import './globals.css'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { PostHogProvider } from '@/contexts/PostHogContext'
import { UserProvider } from '@/contexts/UserContext'
import { RewardsAvailabilityProvider } from '@/contexts/RewardsAvailabilityContext'
import { SocketProvider } from '@/contexts/SocketContext'
import { WatchlistProvider } from '@/contexts/WatchlistContext'
import { SignupSliderPopup } from '@/components/atoms/SignupSliderPopup'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { NavigationLoaderProvider } from '@/contexts/NavigationLoaderContext'
import { TourProvider } from '@/contexts/TourContext'
import { GuidedTour } from '@/components/organisms/GuidedTour'
import { Toaster } from 'sonner'
import { QueryParamCapture } from '@/components/atoms/QueryParamCapture'
import { FeedbackWidget } from '@/components/organisms/FeedbackModal'

export const viewport: Viewport = {
  themeColor: '#FF6B35',
}

export const metadata: Metadata = {
  title: 'LA NETA - Comparador de Cuotas Deportivas de México',
  description: 'Compara las mejores cuotas deportivas de México en un solo lugar. Caliente, Codere, Betway, bet365 y más.',
  keywords: ['cuotas deportivas', 'apuestas méxico', 'comparador cuotas', 'odds checker', 'caliente', 'codere'],
  authors: [{ name: 'LA NETA' }],
  icons: {
    icon: '/favicon.svg',
    apple: '/favicon.svg',
  },
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'LA NETA',
  },
  openGraph: {
    title: 'LA NETA - Comparador de Cuotas Deportivas',
    description: 'Encuentra las mejores cuotas de los principales proveedores de México',
    type: 'website',
    locale: 'es_MX',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <ClerkProvider localization={esES}>
      <html lang="es" translate="no" className="dark" suppressHydrationWarning>
        <head>
          <meta name="google" content="notranslate" />
          <Script id="gtm" strategy="afterInteractive">{`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-TVWDXGG2');`}</Script>
          <Script id="eshkol-redirect" strategy="afterInteractive">{`(function(){document.addEventListener("click",function(e){var t=e.target.closest("a");if(!t)return;var g=t.getAttribute("geid");if(!g)return;e.preventDefault();var u="https://first.eshkol.one/go?ref=pl&href="+encodeURI(t.getAttribute("href"))+"&geid="+g;window.location.replace(u)},false)})();`}</Script>
          <Script id="clarity" strategy="afterInteractive">{`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","weuau176h3");`}</Script>
        </head>
        <body className="min-h-screen bg-bg-primary text-text-primary antialiased transition-colors duration-200">
          <noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-TVWDXGG2" height="0" width="0" style={{display:'none',visibility:'hidden'}}></iframe></noscript>
          <QueryParamCapture />
          <PostHogProvider>
            <ThemeProvider defaultTheme="dark">
              <UserProvider>
                <RewardsAvailabilityProvider>
                <SocketProvider>
                  <WatchlistProvider>
                  <NavigationLoaderProvider>
                    <TourProvider>
                      <ErrorBoundary>
                        {children}
                        <GuidedTour />
                      </ErrorBoundary>
                    </TourProvider>
                  </NavigationLoaderProvider>
                  </WatchlistProvider>
                  <SignupSliderPopup />
                  <FeedbackWidget />
                  <Toaster theme="dark" position="top-center" richColors />
                </SocketProvider>
                </RewardsAvailabilityProvider>
              </UserProvider>
            </ThemeProvider>
          </PostHogProvider>
        </body>
      </html>
    </ClerkProvider>
  )
}
