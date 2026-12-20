import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Wormhole — Files move faster together",
  description: "Create a room, invite your people, and exchange files instantly. No accounts or setup required.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={inter.className}>
      <body>
        <div className="frame">
          <div className="checker">
            <div className="panel-wrap">
              <div className="panel">{children}</div>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}
