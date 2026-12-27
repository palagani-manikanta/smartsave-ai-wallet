import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { AppProviders } from "@/components/providers/AppProviders";
import { IS_DEMO } from "@/lib/demo";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "SmartSave AI Wallet",
    template: "%s | SmartSave",
  },
  description:
    "A savings wallet where money in strict savings can only be withdrawn with a bill for an essential expense.",
  icons: {
    icon: "/favicon.ico",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#09090B" },
    { media: "(prefers-color-scheme: light)", color: "#F8FAFC" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const page = (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        {/* Apply the saved theme before first paint to avoid a flash */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var t = localStorage.getItem('smartsave-theme') || 'dark';
                var r = t === 'system'
                  ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
                  : t;
                document.documentElement.setAttribute('data-theme', r);
              } catch(e) {
                document.documentElement.setAttribute('data-theme', 'dark');
              }
            `,
          }}
        />
      </head>
      <body className="bg-bg-base text-text-primary antialiased">
        <AppProviders>
          <div className="app-container">{children}</div>
        </AppProviders>
      </body>
    </html>
  );

  // Demo mode runs without Clerk, so no Clerk keys are needed.
  if (IS_DEMO) return page;
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-up">
      {page}
    </ClerkProvider>
  );
}
