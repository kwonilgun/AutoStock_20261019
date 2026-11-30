import { describe, expect, it } from "vitest";
import { mergeTossHoldings, tossPreviewRows } from "@/lib/toss/import";
import type { TossHolding } from "@/lib/toss/parse";

function holding(patch: Partial<TossHolding> = {}): TossHolding {
  return {
    symbol: "005930",
    name: "삼성전자",
    currency: "KRW",
    marketCountry: "KR",
    quantity: 10,
    lastPrice: 72000,
    averagePurchasePrice: 65000,
    ...patch,
  };
}

describe("토스 보유를 확인 행으로", () => {
  it("새 종목은 포함하고 수량과 평균이 같으면 빼 둔다", () => {
    const rows = tossPreviewRows(
      [holding(), holding({ symbol: "aapl", name: "Apple", currency: "USD", marketCountry: "US", quantity: 2, averagePurchasePrice: 150, lastPrice: 180 })],
      [{ ticker: "005930", quantity: 10, avgPrice: 65000 }],
    );
    expect(rows[0]).toMatchObject({ ticker: "005930", include: false });
    expect(rows[1]).toMatchObject({ ticker: "AAPL", market: "US", include: true, quantity: "2", avgPrice: "150.00" });
  });

  it("수량이 다르면 바꾼다", () => {
    const rows = tossPreviewRows([holding({ quantity: 12 })], [{ ticker: "005930", quantity: 10, avgPrice: 65000 }]);
    expect(rows[0]?.include).toBe(true);
    expect(rows[0]?.quantity).toBe("12");
  });

  it("현재가와 같은 평균금액도 유지한다", () => {
    const rows = tossPreviewRows([holding({ averagePurchasePrice: 72000, lastPrice: 72000 })], []);
    expect(rows[0]).toMatchObject({ avgPrice: "72000.00", currentPrice: 72000, include: true });
  });

  it("같은 종목은 수량을 합치고 평균금액을 가중한다", () => {
    const [row] = mergeTossHoldings([
      holding({ quantity: 10, averagePurchasePrice: 60000 }),
      holding({ quantity: 30, averagePurchasePrice: 70000, lastPrice: 71000 }),
    ]);
    expect(row?.quantity).toBe(40);
    expect(row?.averagePurchasePrice).toBe(67500);
    expect(row?.lastPrice).toBe(71000);
    expect(row?.symbol).toBe("005930");
  });
});
