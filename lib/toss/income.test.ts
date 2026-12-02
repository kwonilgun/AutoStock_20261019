import { describe, expect, it } from "vitest";
import { bondMaturityIncomes, parseTossIncomePage, tossIncomePath, uniqueTossIncomes } from "./income";

const page = {
  result: {
    transactions: [
      {
        transactionType: "DEPOSIT",
        marketCountry: "KR",
        currency: "KRW",
        symbol: "000660",
        assetClass: "STOCK",
        amount: "12000",
        tax: "1848",
        netAmount: "10152",
        settlementDate: "2026-05-20",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DEPOSIT",
        marketCountry: "KR",
        currency: "KRW",
        symbol: null,
        assetClass: null,
        amount: "4000000",
        netAmount: "4000000",
        settlementDate: "2026-09-10",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DIVIDEND",
        currency: "KRW",
        symbol: "005930",
        isinCode: "KR7005930003",
        amount: "3610",
        tax: "556",
        netAmount: "3054",
        exchangeRate: null,
        settlementDate: "2026-09-15",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "INTEREST",
        currency: "KRW",
        symbol: null,
        isinCode: null,
        amount: "1230",
        tax: "180",
        netAmount: "1050",
        settlementDate: "2026-09-14",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DIVIDEND",
        currency: "USD",
        symbol: "AAPL",
        amount: "12.5",
        tax: "0",
        netAmount: "12.50",
        exchangeRate: "1384.8",
        settlementDate: "2026-09-13",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DIVIDEND",
        currency: "USD",
        symbol: "MSFT",
        amount: "3",
        netAmount: "3",
        exchangeRate: null,
        settlementDate: "2026-09-11",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "INTEREST",
        currency: "USD",
        symbol: null,
        assetClass: "BOND",
        isinCode: "US912810TV08",
        amount: "21.25",
        netAmount: "21.25",
        exchangeRate: "1384.5",
        settlementDate: "2026-09-12",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "SELL",
        currency: "KRW",
        symbol: "005930",
        amount: "710000",
        netAmount: "707160",
        settlementDate: "2026-09-30",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DIVIDEND",
        currency: "KRW",
        symbol: "005930",
        netAmount: "1000",
        settlementDate: "2026-09-01",
        settled: true,
        isCancellation: true,
      },
      {
        transactionType: "SECURITIES_TRANSFER_IN",
        currency: "KRW",
        symbol: "005930",
        quantity: "10",
        netAmount: null,
        settlementDate: "2026-09-18",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DIVIDEND",
        currency: "KRW",
        symbol: "000660",
        netAmount: "0",
        settlementDate: "2026-08-01",
        settled: true,
        isCancellation: false,
      },
      {
        transactionType: "DEPOSIT",
        assetClass: "BOND",
        currency: "USD",
        isinCode: "US912810TV08",
        amount: "1000",
        netAmount: "1000",
        settlementDate: "2026-11-15",
        settled: true,
        isCancellation: false,
      },
    ],
    nextCursor: "cursor-2",
    hasNext: true,
  },
};

describe("토스 배당·이자", () => {
  it("실수령액만 배당과 이자로 고르고 매도·취소·입고는 뺀다", () => {
    expect(parseTossIncomePage(page)).toEqual({
      items: [
        { kind: "dividend", market: "KR", date: "2026-05-20", currency: "KRW", amount: 10152, note: "000660", exchangeRate: null },
        { kind: "dividend", market: "KR", date: "2026-09-15", currency: "KRW", amount: 3054, note: "005930", exchangeRate: null },
        { kind: "interest", market: "KR", date: "2026-09-14", currency: "KRW", amount: 1050, note: "", exchangeRate: null },
        { kind: "dividend", market: "US", date: "2026-09-13", currency: "KRW", amount: 17310, note: "AAPL", exchangeRate: null },
        { kind: "dividend", market: "US", date: "2026-09-11", currency: "USD", amount: 3, note: "MSFT", exchangeRate: null },
        {
          kind: "interest",
          market: "US",
          date: "2026-09-12",
          currency: "KRW",
          amount: 29421,
          note: "US912810TV08",
          exchangeRate: null,
        },
      ],
      nextCursor: "cursor-2",
      hasNext: true,
    });
  });

  it("거래 목록이 없으면 거절한다", () => {
    expect(() => parseTossIncomePage({ result: {} })).toThrow("거래 응답 형식이 아닙니다.");
  });

  it("같은 수익은 한 건만 남긴다", () => {
    const row = {
      kind: "dividend" as const,
      market: "KR" as const,
      date: "2026-09-15",
      currency: "KRW" as const,
      amount: 3054,
      note: "005930",
      exchangeRate: null,
    };
    expect(uniqueTossIncomes([row, { ...row }, { ...row, amount: 1000 }])).toEqual([row, { ...row, amount: 1000 }]);
  });

  it("국채 만기 입금에서는 매수 금액을 뺀 차익만 이자로 남긴다", () => {
    const isin = "US912810TV08";
    const buy = {
      transactionType: "BUY",
      assetClass: "BOND",
      marketCountry: "US",
      currency: "USD",
      isinCode: isin,
      quantity: "1",
      filledPrice: "985",
      netAmount: "985",
      settlementDate: "2024-11-01",
      settled: true,
      isCancellation: false,
    };
    const out = {
      transactionType: "SECURITIES_TRANSFER_OUT",
      assetClass: "BOND",
      currency: "USD",
      isinCode: isin,
      quantity: "1",
      settlementDate: "2026-11-15",
      settled: true,
      isCancellation: false,
    };
    const deposit = {
      transactionType: "DEPOSIT",
      assetClass: "BOND",
      marketCountry: "US",
      currency: "USD",
      isinCode: isin,
      netAmount: "1000",
      exchangeRate: "1450.2",
      settlementDate: "2026-11-15",
      settled: true,
      isCancellation: false,
    };
    const gain = {
      kind: "interest" as const,
      market: "US" as const,
      date: "2026-11-15",
      currency: "KRW" as const,
      amount: 21753,
      note: isin,
      exchangeRate: null,
    };
    expect(bondMaturityIncomes([buy, out, deposit])).toEqual([gain]);
    expect(bondMaturityIncomes([deposit])).toEqual([]);
    expect(bondMaturityIncomes([{ ...buy, netAmount: "1000" }, out, deposit])).toEqual([]);
    expect(
      bondMaturityIncomes([
        { ...buy, quantity: "10", netAmount: "900" },
        { ...out, quantity: "4" },
        { ...deposit, netAmount: "400" },
      ]),
    ).toEqual([{ ...gain, amount: 58008 }]);
    expect(
      bondMaturityIncomes([
        {
          ...buy,
          marketCountry: "KR",
          currency: "KRW",
          isinCode: "KR103501GA34",
          netAmount: "985000",
        },
        { ...out, currency: "KRW", isinCode: "KR103501GA34" },
        {
          ...deposit,
          marketCountry: "KR",
          currency: "KRW",
          isinCode: "KR103501GA34",
          netAmount: "1000000",
          exchangeRate: null,
        },
      ]),
    ).toEqual([{ ...gain, market: "KR", currency: "KRW", amount: 15000, note: "KR103501GA34", exchangeRate: null }]);
    expect(bondMaturityIncomes([buy, deposit])).toEqual([gain]);
    expect(bondMaturityIncomes([buy, out, { ...deposit, exchangeRate: null }])).toEqual([
      { ...gain, currency: "USD", amount: 15, exchangeRate: null },
    ]);
    expect(parseTossIncomePage(page).items.some((item) => item.amount === 1000)).toBe(false);
  });

  it("배당과 이자만 결제일 조회에 요청한다", () => {
    const path = tossIncomePath("abc");
    expect(path.startsWith("/api/v1/transactions?")).toBe(true);
    const query = new URLSearchParams(path.slice(path.indexOf("?") + 1));
    expect(query.get("transactionTypes")).toBe("DIVIDEND,INTEREST");
    expect(query.get("limit")).toBe("100");
    expect(query.get("cursor")).toBe("abc");
    expect(query.get("from")).toBeNull();
    expect(tossIncomePath(null)).not.toContain("cursor=");
    const ranged = new URLSearchParams(tossIncomePath(null, "DEPOSIT", { from: "2026-03-01", to: "2026-03-31" }).split("?")[1]);
    expect(ranged.get("transactionTypes")).toBe("DEPOSIT");
    expect(ranged.get("from")).toBe("2026-03-01");
    expect(ranged.get("to")).toBe("2026-03-31");
  });
});
