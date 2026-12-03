import type { Metadata, Viewport } from 'next';
import { Cinzel, EB_Garamond } from 'next/font/google';
import { ConfirmProvider } from '@/components/ui/Confirm';
import './globals.css';

const cinzel = Cinzel({ variable: '--font-cinzel', subsets: ['latin'], weight: ['500', '700'] });
const garamond = EB_Garamond({ variable: '--font-garamond', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Clocktower Companion',
  description: 'Run in-person Blood on the Clocktower nights from your phones.',
};

export const viewport: Viewport = {
  themeColor: '#0d0a0b',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${cinzel.variable} ${garamond.variable} h-full antialiased`}>
      <body className="min-h-dvh"><ConfirmProvider>{children}</ConfirmProvider></body>
    </html>
  );
}
