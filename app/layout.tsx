import palette from "../mobile/src/shared/palette.json";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BusyBar } from "@/components/BusyBar";

export const metadata: Metadata = {
  title: "pingpingme",
  description: "Customer & business inbox with a mediated reseller network",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: palette.dark.bg }, { media: "(prefers-color-scheme: light)", color: palette.light.bg }] };

function variables(colors: typeof palette.light) {
  return Object.entries(colors).map(([key, value]) => `--bm-${key}:${value}`).join(";");
}

const themeScript = `try{var d=localStorage.getItem('bm-dark');if(d==='1'||(d===null&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <style>{`:root{${variables(palette.light)}}.dark{${variables(palette.dark)}}`}</style>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <BusyBar />
      </body>
    </html>
  );
}
