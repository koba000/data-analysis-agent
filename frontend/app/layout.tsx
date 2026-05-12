import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Data Analysis Agent",
  description: "CSV/Excel をアップロードして自然言語でデータ分析",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja" className="dark">
      <body className="h-full bg-ink-950 text-ink-100">{children}</body>
    </html>
  );
}
