import { incomeImportKey } from "@/lib/income-import";

export const TOSS_INCOME_PAGE_LIMIT = 100;

export type TossCashIncome = {
  kind: "dividend" | "interest";
  market: "KR" | "US";
  date: string;
  currency: "KRW" | "USD";
  amount: number;
  note: string;
  /** 달러 건에 토스가 붙인 환율. 있으면 가져올 때 원화로 바꾸고, 없으면 비워 둔다. */
  exchangeRate: number | null;
};

export type TossIncomePage = {
  items: TossCashIncome[];
  nextCursor: string | null;
  hasNext: boolean;
};

function decimal(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 40);
}

function calendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export type TossIncomeRange = { from: string; to: string };

/** 배당·이자 또는 입금 페이지 경로. 기간은 결제일 기준이고, 커서는 응답 값을 그대로 싣는다. */
export function tossIncomePath(
  cursor: string | null,
  transactionTypes = "DIVIDEND,INTEREST",
  range?: TossIncomeRange | null,
): string {
  const query = new URLSearchParams({
    transactionTypes,
    limit: String(TOSS_INCOME_PAGE_LIMIT),
  });
  if (range) {
    query.set("from", range.from);
    query.set("to", range.to);
  }
  if (cursor) query.set("cursor", cursor);
  return `/api/v1/transactions?${query.toString()}`;
}

function mapTransaction(row: unknown): TossCashIncome | null {
  if (!row || typeof row !== "object") return null;
  const item = row as Record<string, unknown>;
  if (item.isCancellation === true || item.settled === false) return null;
  const symbol = text(item.symbol);
  const stockDeposit = item.transactionType === "DEPOSIT" && item.assetClass === "STOCK" && symbol;
  const kind = item.transactionType === "DIVIDEND" || stockDeposit ? "dividend" : item.transactionType === "INTEREST" ? "interest" : null;
  if (!kind) return null;
  const currency = item.currency === "USD" ? "USD" : item.currency === "KRW" ? "KRW" : null;
  if (!currency) return null;
  const market = item.marketCountry === "US" || item.marketCountry === "KR" ? item.marketCountry : currency === "USD" ? "US" : "KR";
  const net = decimal(item.netAmount);
  if (net == null || net <= 0) return null;
  const amount = currency === "USD" ? Math.round(net * 100) / 100 : Math.round(net);
  if (amount <= 0) return null;
  const date = typeof item.settlementDate === "string" ? item.settlementDate : "";
  if (!calendarDate(date)) return null;
  const note = symbol || text(item.isinCode);
  let exchangeRate: number | null = null;
  if (currency === "USD") {
    const rate = decimal(item.exchangeRate);
    if (rate != null && rate > 0 && rate <= 100_000) exchangeRate = rate;
  }
  return settleInWon({ kind, market, date, currency, amount, note, exchangeRate });
}

/** 달러 수익은 그 거래의 환율로 한 번만 원화로 고정한다. 환율이 없으면 달러로 남겨 현재 환율을 쓰게 한다. */
function settleInWon(income: TossCashIncome): TossCashIncome {
  if (income.currency !== "USD" || income.exchangeRate == null) return income;
  const wonAmount = Math.round(income.amount * income.exchangeRate);
  if (!Number.isFinite(wonAmount) || wonAmount <= 0 || wonAmount > 1_000_000_000_000) return income;
  return { ...income, currency: "KRW", amount: wonAmount, exchangeRate: null };
}

type BondLot = {
  date: string;
  qty: number;
  net: number;
  currency: "KRW" | "USD";
};

type BondOut = { date: string; qty: number; used: boolean };

type BondDeposit = {
  date: string;
  currency: "KRW" | "USD";
  market: "KR" | "US";
  net: number;
  exchangeRate: number | null;
};

function bondRows(row: unknown): { isin: string; lot?: BondLot; out?: BondOut; deposit?: BondDeposit } | null {
  if (!row || typeof row !== "object") return null;
  const item = row as Record<string, unknown>;
  if (item.assetClass !== "BOND" || item.isCancellation === true || item.settled === false) return null;
  const isin = text(item.isinCode);
  if (!isin) return null;
  const currency = item.currency === "USD" ? "USD" : item.currency === "KRW" ? "KRW" : null;
  if (!currency) return null;
  const date = typeof item.settlementDate === "string" ? item.settlementDate : "";
  if (!calendarDate(date)) return null;
  const market = item.marketCountry === "US" || item.marketCountry === "KR" ? item.marketCountry : currency === "USD" ? "US" : "KR";
  const net = decimal(item.netAmount) ?? 0;
  const qty = decimal(item.quantity) ?? 0;
  if (item.transactionType === "BUY" && qty > 0 && net > 0) return { isin, lot: { date, qty, net, currency } };
  if (item.transactionType === "SECURITIES_TRANSFER_OUT" && qty > 0) return { isin, out: { date, qty, used: false } };
  if (item.transactionType === "DEPOSIT" && net > 0) {
    let exchangeRate: number | null = null;
    if (currency === "USD") {
      const rate = decimal(item.exchangeRate);
      if (rate != null && rate > 0 && rate <= 100_000) exchangeRate = rate;
    }
    return { isin, deposit: { date, currency, market, net, exchangeRate } };
  }
  return null;
}

function consumeCost(lots: BondLot[], currency: "KRW" | "USD", qty: number, onOrBefore: string): number {
  let left = qty;
  let cost = 0;
  for (const lot of lots) {
    if (left <= 1e-8 || lot.currency !== currency || lot.date > onOrBefore || lot.qty <= 1e-8) continue;
    const take = Math.min(lot.qty, left);
    const taken = lot.net * (take / lot.qty);
    lot.qty -= take;
    lot.net -= taken;
    cost += taken;
    left -= take;
  }
  return cost;
}

/**
 * 채권 만기 입금은 원리금 전체다. 같은 종목의 매수 금액 중 상환된 수량만큼을 빼
 * 남은 차익만 이자로 만든다. 차익이 없거나 매수를 모르면 원금을 수익으로 넣지 않는다.
 */
export function bondMaturityIncomes(rows: unknown[]): TossCashIncome[] {
  const lots = new Map<string, BondLot[]>();
  const outs = new Map<string, BondOut[]>();
  const deposits = new Map<string, BondDeposit[]>();
  for (const row of rows) {
    const bond = bondRows(row);
    if (!bond) continue;
    if (bond.lot) {
      const list = lots.get(bond.isin) ?? [];
      list.push(bond.lot);
      lots.set(bond.isin, list);
    }
    if (bond.out) {
      const list = outs.get(bond.isin) ?? [];
      list.push(bond.out);
      outs.set(bond.isin, list);
    }
    if (bond.deposit) {
      const list = deposits.get(bond.isin) ?? [];
      list.push(bond.deposit);
      deposits.set(bond.isin, list);
    }
  }
  const incomes: TossCashIncome[] = [];
  for (const [isin, events] of deposits) {
    const book = (lots.get(isin) ?? []).sort((left, right) => left.date.localeCompare(right.date));
    const transfers = outs.get(isin) ?? [];
    for (const event of events.sort((left, right) => left.date.localeCompare(right.date))) {
      const sameDay = transfers.filter((leg) => !leg.used && leg.date === event.date);
      const sameDayQty = sameDay.reduce((sum, leg) => sum + leg.qty, 0);
      const open = book.filter((lot) => lot.currency === event.currency && lot.date <= event.date && lot.qty > 1e-8);
      const openQty = open.reduce((sum, lot) => sum + lot.qty, 0);
      let cost = 0;
      if (sameDayQty > 0) {
        if (openQty + 1e-6 < sameDayQty) continue;
        cost = consumeCost(book, event.currency, sameDayQty, event.date);
        for (const leg of sameDay) leg.used = true;
      } else if (transfers.length === 0) {
        if (openQty <= 1e-8 || book.some((lot) => lot.currency === event.currency && lot.qty > 1e-8 && lot.date > event.date)) continue;
        cost = consumeCost(book, event.currency, openQty, event.date);
      }
      if (cost <= 0) continue;
      const profit = event.net - cost;
      const amount = event.currency === "USD" ? Math.round(profit * 100) / 100 : Math.round(profit);
      if (amount <= 0) continue;
      incomes.push(
        settleInWon({
          kind: "interest",
          market: event.market,
          date: event.date,
          currency: event.currency,
          amount,
          note: isin,
          exchangeRate: event.exchangeRate,
        }),
      );
    }
  }
  return incomes;
}

/** 거래내역 한 페이지에서 배당·이자 실수령만 고른다. 매도, 취소, 입고는 뺀다. */
export function parseTossIncomePage(payload: unknown): TossIncomePage {
  const result = payload && typeof payload === "object" ? (payload as { result?: unknown }).result : null;
  const transactions = result && typeof result === "object" ? (result as { transactions?: unknown }).transactions : null;
  if (!Array.isArray(transactions)) throw new Error("거래 응답 형식이 아닙니다.");
  const page = result as { nextCursor?: unknown; hasNext?: unknown };
  const nextCursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : null;
  return {
    items: transactions.flatMap((row) => {
      const income = mapTransaction(row);
      return income ? [income] : [];
    }),
    nextCursor,
    hasNext: page.hasNext === true,
  };
}

/** 같은 날짜·종류·통화·금액·종목은 한 건만 남긴다. 먼저 온 행을 유지한다. */
export function uniqueTossIncomes(items: TossCashIncome[]): TossCashIncome[] {
  const seen = new Set<string>();
  const unique: TossCashIncome[] = [];
  for (const item of items) {
    const key = incomeImportKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}
