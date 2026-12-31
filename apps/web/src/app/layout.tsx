import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TAXFLOW AI — Intelligent tax automation',
  description:
    'Invoice capture, explainable tax computation, declarations, payroll, property tax and payments for Kosovo businesses — with every figure traceable to a rule.',
  applicationName: 'TAXFLOW AI',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f766e',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="sq">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
