import { normalizeTicker } from "@/lib/engine/classify";
import { formatFixedNumber } from "@/lib/format";
import { holdingImportChange, type HeldPosition } from "@/lib/holdings-import";
import type { TossHolding } from "@/lib/toss/parse";

export type TossPreview = {
  name: string;
  ticker: string;
  market: "KR" | "US";
  quantity: string;
  avgPrice: string;
  currentPrice: number;
  include: boolean;
};

function amountText(value: number): string {
  if (!Number.isFinite(value)) return "";
  const rounded = Math.round(value * 1e6) / 1e6;
  return String(rounded);
}

/** 같은 종목은 수량을 합치고 1주 평균금액은 수량 가중으로 둔다. */
export function mergeTossHoldings(items: TossHolding[]): TossHolding[] {
  const merged: TossHolding[] = [];
  for (const item of items) {
    const ticker = normalizeTicker(item.symbol);
    if (!ticker) continue;
    const index = merged.findIndex((row) => normalizeTicker(row.symbol) === ticker);
    if (index < 0) {
      merged.push({ ...item, symbol: ticker });
      continue;
    }
    const prev = merged[index];
    if (prev.currency !== item.currency || prev.marketCountry !== item.marketCountry) {
      if (item.quantity > prev.quantity) merged[index] = { ...item, symbol: ticker };
      continue;
    }
    const quantity = prev.quantity + item.quantity;
    merged[index] = {
      ...prev,
      quantity,
      averagePurchasePrice:
        quantity > 0
          ? (prev.averagePurchasePrice * prev.quantity + item.averagePurchasePrice * item.quantity) / quantity
          : prev.averagePurchasePrice,
      lastPrice: item.lastPrice,
    };
  }
  return merged;
}

/** 토스 보유를 확인 화면 행으로 바꾼다. 코드는 이미 알고, 같은 보유는 빼 둔다. */
export function tossPreviewRows(items: TossHolding[], held: HeldPosition[]): TossPreview[] {
  return mergeTossHoldings(items).map((item) => {
    const ticker = normalizeTicker(item.symbol);
    const heldRow = held.find((row) => row.ticker === ticker);
    const avgPrice = Number(formatFixedNumber(item.averagePurchasePrice));
    const change = holdingImportChange(
      heldRow?.avgPrice == null ? heldRow : { ...heldRow, avgPrice: Number(formatFixedNumber(heldRow.avgPrice)) },
      { quantity: item.quantity, avgPrice },
    );
    return {
      name: item.name.trim() || ticker,
      ticker,
      market: item.marketCountry,
      quantity: amountText(item.quantity),
      avgPrice: formatFixedNumber(avgPrice),
      currentPrice: item.lastPrice,
      include: change !== "same",
    };
  });
}
