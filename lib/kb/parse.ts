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

function bodyOf(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  const record = payload as { dataBody?: unknown };
  if (record.dataBody && typeof record.dataBody === "object") return record.dataBody as Record<string, unknown>;
  return payload as Record<string, unknown>;
}

function rowsOf(payload: unknown, key: string): unknown[] {
  const body = bodyOf(payload);
  const output = body[key] ?? body[key.toLowerCase()];
  if (output == null) return [];
  if (Array.isArray(output)) return output;
  if (typeof output === "object") return [output];
  throw new Error("보유 응답 형식이 아닙니다.");
}

function domesticSymbol(value: string): string {
  if (/^\d+$/.test(value) && value.length < 6) return value.padStart(6, "0");
  return value;
}

function positive(item: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = decimal(item[key]);
    if (value != null && value > 0) return value;
  }
  return null;
}

/** 다음 페이지 키. 공백이면 더 없다. */
export function kbNextKey(payload: unknown): string {
  return text(bodyOf(payload).nxt_key, 100);
}

/**
 * 국내 체결기준 잔고 Record1을 보유 행으로 바꾼다.
 * 원화 주식만 남긴다. 현재가가 없으면 매입평균가를 확인용 가격으로 쓴다.
 */
export function parseKbDomesticHoldings(payload: unknown): TossHolding[] {
  const holdings: TossHolding[] = [];
  for (const row of rowsOf(payload, "Record1")) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const currency = text(item.crncy_cd, 8).toUpperCase();
    if (currency && currency !== "KRW") continue;
    const kind = text(item.clsf, 40);
    const name = text(item.is_nm, 80);
    if (/예수금|펀드|채권|CMA|ELS|DLS|신탁|발행어음|수익증권|파생|선물|옵션|\bRP\b|외화|현금|해외/.test(kind)) continue;
    if (/예수금/.test(name)) continue;
    const symbol = domesticSymbol(text(item.is_cd, 12));
    const quantity = positive(item, ["hld_q", "hld_q_p6"]);
    const averagePurchasePrice = decimal(item.byng_avr_prc);
    const quoted = decimal(item.now_prc);
    if (!symbol || !/^\d{6}$/.test(symbol) || !name || quantity == null) continue;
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

function isUsStock(item: Record<string, unknown>, symbol: string): boolean {
  const label = `${text(item.crncy_clsf_nm, 20)} ${text(item.mkt_clsf_nm, 20)}`.toUpperCase();
  if (/홍콩|일본|중국|유럽|영국|HKD|JPY|CNY|EUR|GBP/.test(label)) return false;
  if (/USD|달러|미국|나스닥|뉴욕|아멕스/.test(label)) return true;
  return label.trim() === "" && /^[A-Z][A-Z.]{0,15}$/.test(symbol);
}

/**
 * 해외 잔고 Record2를 보유 행으로 바꾼다.
 * 미국 달러 종목만 남긴다. 현재가가 없으면 매입평균가를 확인용 가격으로 쓴다.
 */
export function parseKbOverseasHoldings(payload: unknown): TossHolding[] {
  const holdings: TossHolding[] = [];
  for (const row of rowsOf(payload, "Record2")) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const symbol = text(item.is_cd, 32).toUpperCase();
    if (!isUsStock(item, symbol)) continue;
    const name = text(item.is_nm, 80);
    const quantity = positive(item, ["frgn_hld_q_p6", "frgn_hld_q"]);
    const averagePurchasePrice = positive(item, ["byng_avr_prc_p4", "byng_avr_prc"]);
    const quoted = positive(item, ["now_prc_p4", "now_prc"]);
    if (!symbol || !name || quantity == null || averagePurchasePrice == null) continue;
    holdings.push({
      symbol,
      name,
      currency: "USD",
      marketCountry: "US",
      quantity,
      lastPrice: quoted ?? averagePurchasePrice,
      averagePurchasePrice,
    });
  }
  return holdings;
}
