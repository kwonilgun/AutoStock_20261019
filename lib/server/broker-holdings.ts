import { combineBrokerResults, type BrokerHoldingsResult } from "@/lib/broker/holdings";
import { loadKisHoldings } from "@/lib/server/kis";
import { loadTossHoldings } from "@/lib/server/toss";

/** 토스 키가 있으면 토스 보유를, 한국투자증권 키가 있으면 한투 보유를 읽는다. */
export async function loadBrokerHoldings(): Promise<BrokerHoldingsResult> {
  const [toss, kis] = await Promise.all([loadTossHoldings(), loadKisHoldings()]);
  return combineBrokerResults([toss, kis]);
}
