import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

const THEME_INIT_INLINE_SCRIPT = `(function(){try{var saved=window.localStorage.getItem("tanda-theme");var isDark=saved==="dark";var root=document.documentElement;root.classList.toggle("dark",isDark);root.style.colorScheme=isDark?"dark":"light";var color=isDark?"#0B1120":"#FAFBFD";var metas=document.querySelectorAll('meta[name="theme-color"]');if(metas.length>0){metas.forEach(function(m){m.setAttribute("content",color);});}else{var meta=document.createElement("meta");meta.name="theme-color";meta.content=color;document.head.appendChild(meta);}}catch(e){}})();`;

export const metadata: Metadata = {
  title: "Pengingat Jadwal",
  description:
    "Asisten pengingat absen harian WIB, jadwal dinas, dan undangan itinerary yang hangat, ringkas, dan selalu sinkron.",
  appleWebApp: {
    capable: true,
    title: "Pengingat Jadwal",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FAFBFD",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={plusJakartaSans.variable} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Outfit:wght@500;600;700;800&display=swap"
          rel="stylesheet"
          crossOrigin="anonymous"
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_INLINE_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
