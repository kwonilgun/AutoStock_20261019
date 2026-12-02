import { combineBrokerResults, type BrokerHoldingsResult } from "@/lib/broker/holdings";
import { loadKbHoldings } from "@/lib/server/kb";
import { loadKisHoldings } from "@/lib/server/kis";
import { loadTossHoldings } from "@/lib/server/toss";

/** 토스·한국투자증권·KB증권 중 키가 있는 곳의 보유를 읽는다. */
export async function loadBrokerHoldings(): Promise<BrokerHoldingsResult> {
  const [toss, kis, kb] = await Promise.all([loadTossHoldings(), loadKisHoldings(), loadKbHoldings()]);
  return combineBrokerResults([toss, kis, kb]);
}
