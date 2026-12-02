import { mergeTossHoldings } from "@/lib/toss/import";
import type { TossHolding } from "@/lib/toss/parse";

export type BrokerSourceResult =
  | { status: "ready"; items: TossHolding[]; notice?: string | null }
  | { status: "unconfigured" }
  | { status: "hidden" }
  | { status: "error"; message: string };

export type BrokerHoldingsResult =
  | { status: "hidden" }
  | { status: "unconfigured" }
  | { status: "ready"; items: TossHolding[]; notices: string[] }
  | { status: "error"; message: string };

/** 키가 있는 증권사만 모은다. 둘 다 있으면 같은 종목 수량을 합친다. */
export function combineBrokerResults(sources: BrokerSourceResult[]): BrokerHoldingsResult {
  if (sources.length === 0 || sources.every((source) => source.status === "hidden")) return { status: "hidden" };
  const configured = sources.filter((source) => source.status !== "unconfigured" && source.status !== "hidden");
  if (configured.length === 0) return { status: "unconfigured" };

  const ready = configured.filter((source) => source.status === "ready");
  const failed = configured.filter((source) => source.status === "error");
  if (ready.length === 0) {
    return { status: "error", message: failed.map((source) => (source.status === "error" ? source.message : "")).filter(Boolean).join(" ") };
  }

  const notices = [
    ...ready.map((source) => (source.status === "ready" ? source.notice : null)),
    ...failed.map((source) => (source.status === "error" ? source.message : null)),
  ].filter((notice): notice is string => Boolean(notice));
  const items = mergeTossHoldings(ready.flatMap((source) => (source.status === "ready" ? source.items : [])));
  return { status: "ready", items, notices };
}
