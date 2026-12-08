import type { Metadata, Viewport } from 'next';
import { Cinzel_Decorative, Cormorant_Garamond } from 'next/font/google';
import { ConfirmProvider } from '@/components/ui/Confirm';
import './globals.css';

const display = Cinzel_Decorative({ variable: '--font-display-face', subsets: ['latin'], weight: ['400', '700'] });
const body = Cormorant_Garamond({ variable: '--font-body-face', subsets: ['latin'], weight: ['500', '600', '700'] });

export const metadata: Metadata = {
  title: 'Clocktower Companion',
  description: 'Run in-person Blood on the Clocktower nights from your phones.',
  appleWebApp: {
    capable: true,
    title: 'Clocktower Companion',
    statusBarStyle: 'default',
  },
};

export const viewport: Viewport = {
  themeColor: '#0d0a0b',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-dvh"><ConfirmProvider>{children}</ConfirmProvider></body>
    </html>
  );
}
