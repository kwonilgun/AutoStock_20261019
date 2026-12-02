import type { TossHolding } from "@/lib/toss/parse";

function decimal(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.trim().replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, limit);
}

function rowsOf(payload: unknown): unknown[] {
  const output = payload && typeof payload === "object" ? (payload as { output1?: unknown }).output1 : undefined;
  if (output == null) return [];
  if (Array.isArray(output)) return output;
  if (typeof output === "object") return [output];
  throw new Error("보유 응답 형식이 아닙니다.");
}

function domesticSymbol(value: string): string {
  if (/^\d+$/.test(value) && value.length < 6) return value.padStart(6, "0");
  return value;
}

/** 연속조회 응답 헤더. M과 F는 다음 페이지가 있다. */
export function kisHasNext(trCont: string | null): boolean {
  const flag = (trCont ?? "").trim().toUpperCase();
  return flag === "M" || flag === "F";
}

/** 다음 페이지에 그대로 넣을 연속조회 키. 계좌번호는 여기 없다. */
export function kisContext(payload: unknown, fkKey: string, nkKey: string): { fk: string; nk: string } {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const read = (key: string) => {
    const found = body[key] ?? body[key.toLowerCase()] ?? body[key.toUpperCase()];
    return text(found, 200);
  };
  return { fk: read(fkKey), nk: read(nkKey) };
}

/**
 * 국내 주식잔고 output1을 보유 행으로 바꾼다.
 * 현재가가 없으면 매입평균가를 확인용 가격으로 쓴다. 수량 없는 행은 뺀다.
 */
export function parseKisDomesticHoldings(payload: unknown): TossHolding[] {
  const holdings: TossHolding[] = [];
  for (const row of rowsOf(payload)) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const symbol = domesticSymbol(text(item.pdno, 12));
    const name = text(item.prdt_name, 80);
    const quantity = decimal(item.hldg_qty);
    const averagePurchasePrice = decimal(item.pchs_avg_pric);
    const quoted = decimal(item.prpr);
    if (!symbol || !name || quantity == null || !(quantity > 0)) continue;
    if (averagePurchasePrice == null || !(averagePurchasePrice > 0)) continue;
    const lastPrice = quoted != null && quoted > 0 ? quoted : averagePurchasePrice;
    holdings.push({
      symbol,
      name,
      currency: "KRW",
      marketCountry: "KR",
      quantity,
      lastPrice,
      averagePurchasePrice,
    });
  }
  return holdings;
}

/**
 * 해외 주식잔고 output1을 보유 행으로 바꾼다.
 * 달러 종목만 남긴다. 현재가가 없으면 매입평균가를 확인용 가격으로 쓴다.
 */
export function parseKisOverseasHoldings(payload: unknown): TossHolding[] {
  const holdings: TossHolding[] = [];
  for (const row of rowsOf(payload)) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const currency = text(item.tr_crcy_cd, 8).toUpperCase();
    if (currency && currency !== "USD") continue;
    const symbol = text(item.ovrs_pdno, 32).toUpperCase();
    const name = text(item.ovrs_item_name, 80);
    const quantity = decimal(item.ovrs_cblc_qty);
    const averagePurchasePrice = decimal(item.pchs_avg_pric);
    const quoted = decimal(item.now_pric2);
    if (!symbol || !name || quantity == null || !(quantity > 0)) continue;
    if (averagePurchasePrice == null || !(averagePurchasePrice > 0)) continue;
    const lastPrice = quoted != null && quoted > 0 ? quoted : averagePurchasePrice;
    holdings.push({
      symbol,
      name,
      currency: "USD",
      marketCountry: "US",
      quantity,
      lastPrice,
      averagePurchasePrice,
    });
  }
  return holdings;
}
