import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";

type Props = { status: string; children?: ReactNode };

export function SiteHeader({ status, children }: Props) {
  return (
    <header className="topbar">
      <Link className="brand" href="/" aria-label="Wormhole home">
        <Image className="brand-logo" src="/wormhole-logo.png" width={720} height={226} alt="Wormhole" priority />
      </Link>
      <div className="topbar-actions">
        <span className="status-pill"><i className={status === "Connected" ? "status-dot online" : "status-dot"} />{status}</span>
        {children}
      </div>
    </header>
  );
}
