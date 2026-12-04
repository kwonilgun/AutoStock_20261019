"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function TradeButton() {
  const pathname = usePathname();
  const active = pathname === "/trade";

  return (
    <Link
      href="/trade"
      aria-current={active ? "page" : undefined}
      className={`flex h-10 shrink-0 items-center justify-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap ${
        active ? "bg-[#3182f6] text-white" : "bg-white text-[#4e5968]"
      }`}
    >
      자동매매
    </Link>
  );
}
