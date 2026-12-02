import { normalizeTicker } from "@/lib/engine/classify";
import { isKrCode, isPlainCashTicker } from "@/lib/quotes/symbol";

/** 현재가 다건 조회의 한 번에 실을 수 있는 종목 수. */
export const TOSS_PRICE_LIMIT = 200;

export type TossQuote = {
  price: number;
  currency: "KRW" | "USD";
};

export type TossPrice = TossQuote & {
  symbol: string;
};

function decimal(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function priceOf(value: unknown): number | null {
  const parsed = decimal(value);
  if (parsed == null || !(parsed > 0)) return null;
  return Math.round(parsed * 100) / 100;
}

function currencyOf(value: unknown): "KRW" | "USD" | null {
  if (value === "KRW" || value === "USD") return value;
  return null;
}

function priceRows(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return null;
  const result = (payload as { result?: unknown }).result;
  if (Array.isArray(result)) return result;
  if (result && typeof result === "object") return [result];
  return null;
}

/** `GET /api/v1/prices?symbols=005930,AAPL`. 쉼표는 인코딩하지 않는다. */
export function tossPricesPath(symbols: string[]): string {
  const joined = symbols.map((symbol) => encodeURIComponent(symbol)).join(",");
  return `/api/v1/prices?symbols=${joined}`;
}

/**
 * 토스에 물어볼 종목 코드. 현금·비트코인·이름이 아닌 코드는 빼서, 한 종목이 묶음 조회를 막지 않게 한다.
 */
export function tossPriceSymbols(tickers: string[]): string[] {
  const symbols: string[] = [];
  const seen = new Set<string>();
  for (const ticker of tickers) {
    const key = normalizeTicker(ticker);
    if (!key || seen.has(key) || key === "BTC" || isPlainCashTicker(key)) continue;
    if (!isKrCode(key) && !/^[A-Z][A-Z0-9.-]{0,9}$/.test(key)) continue;
    seen.add(key);
    symbols.push(key);
  }
  return symbols;
}

/** 현재가 응답의 result를 종목 시세로 바꾼다. 가격이나 통화가 없는 줄은 뺀다. */
export function parseTossPrices(payload: unknown): TossPrice[] {
  const rows = priceRows(payload);
  if (!rows) throw new Error("시세 응답 형식이 아닙니다.");
  const prices: TossPrice[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as { symbol?: unknown; lastPrice?: unknown; currency?: unknown };
    const symbol = typeof item.symbol === "string" ? normalizeTicker(item.symbol) : "";
    const price = priceOf(item.lastPrice);
    const currency = currencyOf(item.currency);
    if (!symbol || price == null || !currency) continue;
    prices.push({ symbol, price, currency });
  }
  return prices;
}

/**
 * 통화가 보유와 같은 토스 시세만 받는다. 없거나 통화가 다르면 기존 시세로 넘길 종목에 넣는다.
 */
export function partitionTossQuotes(
  tickers: string[],
  holdings: { ticker: string; currency: string }[],
  quotes: ReadonlyMap<string, TossQuote>,
): { accepted: Map<string, TossQuote>; fallback: string[] } {
  const accepted = new Map<string, TossQuote>();
  const fallback: string[] = [];
  for (const ticker of tickers) {
    const key = normalizeTicker(ticker);
    if (!key) continue;
    const quote = quotes.get(key);
    const fits =
      quote != null &&
      holdings.some((holding) => normalizeTicker(holding.ticker) === key && holding.currency === quote.currency);
    if (quote && fits) accepted.set(key, quote);
    else fallback.push(key);
  }
  return { accepted, fallback };
}
