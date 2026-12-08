import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ApolloWrapper } from "@/lib/apollo-wrapper";
import { Navbar } from "@/components/Navbar";
import Script from "next/script";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Hotel Booking",
  description: "Reserva las mejores habitaciones",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased bg-[#f8fafc] text-slate-900`}
      style={{ colorScheme: "light" }}
    >
      <body className="min-h-full flex flex-col bg-[#f8fafc] text-slate-800" style={{ colorScheme: "light" }}>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.conekta_antifraud_config_jsonp = function() {};`,
          }}
        />
        <Script 
          src="https://cdn.conekta.io/js/latest/conekta.js" 
          strategy="beforeInteractive" 
        />
        <ApolloWrapper>
          <Navbar />
          <main className="flex-1 bg-[#f8fafc]">
            {children}
          </main>
        </ApolloWrapper>
      </body>
    </html>
  );
}
