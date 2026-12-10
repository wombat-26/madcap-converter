import type { Metadata } from "next"
import { Inter } from "next/font/google"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { NotificationProvider } from "@/components/NotificationProvider"

const inter = Inter({ subsets: ["latin"] })

export const metadata: Metadata = {
  title: "MadCap Converter UI",
  description: "Turn MadCap Flare projects and Word documents into AsciiDoc books or Writerside help modules, with variables, snippets, glossaries, conditions and TOCs kept intact.",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={inter.className}>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <NotificationProvider />
        </ThemeProvider>
      </body>
    </html>
  )
}