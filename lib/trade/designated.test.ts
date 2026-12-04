import { describe, expect, it } from "vitest";
import {
  TradeError,
  describeDesignated,
  describeMarket,
  designatedOrder,
  freshLastPrice,
  referenceLastPrice,
  stockOrderError,
  withinOrderHours,
} from "./designated";

const active = {
  symbol: "005930",
  name: "삼성전자",
  market: "KOSPI",
  status: "ACTIVE",
  securityType: "STOCK",
  koreanMarketDetail: { liquidationTrading: false, krxTradingSuspended: false, nxtTradingSuspended: false, nxtSupported: true },
};

describe("지정가 계산", () => {
  it("현재가에 퍼센트를 적용하고 호가 단위로 내린다", () => {
    const order = designatedOrder({ price: "70500", percent: "-2", quantity: 10, instrument: "stock", lower: 1000, upper: 200000 });
    expect(order.limit).toBe(69000);
    expect(order.amount).toBe(690000);
    expect(designatedOrder({ price: "10000", percent: "+0.05", quantity: 1, instrument: "stock", lower: 1000, upper: 200000 }).limit).toBe(10000);
    expect(designatedOrder({ price: "2500", percent: "+0.3", quantity: 1, instrument: "etf", lower: 1, upper: 10000 }).limit).toBe(2505);
  });

  it("가격 제한을 벗어나면 계산하지 않는다", () => {
    expect(() => designatedOrder({ price: "9000", percent: "+30", quantity: 1, instrument: "stock", lower: 1000, upper: 10000 })).toThrow(TradeError);
  });

  it("마이너스 퍼센트는 현재가보다 낮은 지정가로 설명한다", () => {
    const plan = designatedOrder({ price: "70500", percent: "-2", quantity: 1, instrument: "stock", lower: 1000, upper: 200000 });
    expect(describeDesignated(plan)).toContain("현재가보다 낮은 지정가");
    expect(describeDesignated(plan)).toContain("69,000원");
  });
});

describe("주문 가능 시간", () => {
  it("평일 서울 08시부터 20시 전만 허용한다", () => {
    expect(withinOrderHours(new Date("2026-12-04T00:00:00.000Z"))).toBe(true);
    expect(withinOrderHours(new Date("2026-12-04T10:59:59.000Z"))).toBe(true);
    expect(withinOrderHours(new Date("2026-12-04T11:00:00.000Z"))).toBe(false);
    expect(withinOrderHours(new Date("2026-12-05T01:00:00.000Z"))).toBe(false);
  });

  it("정규장 세션을 주문 가능으로 본다", () => {
    const now = new Date("2026-12-04T01:00:00.000Z");
    const market = describeMarket(
      {
        today: {
          date: "2026-12-04",
          integrated: {
            regularMarket: { startTime: "2026-12-04T09:00:00+09:00", endTime: "2026-12-04T15:30:00+09:00" },
          },
        },
        previousBusinessDay: { date: "2026-12-03" },
      },
      now,
    );
    expect(market).toMatchObject({ label: "정규장", open: true, previous: "2026-12-03" });
  });

  it("통합 세션이 없으면 휴장이다", () => {
    const market = describeMarket(
      { today: { date: "2026-12-04" }, previousBusinessDay: { date: "2026-12-03" } },
      new Date("2026-12-04T01:00:00.000Z"),
    );
    expect(market).toMatchObject({ label: "휴장", open: false });
  });
});

describe("종목과 현재가", () => {
  it("코스피 주식만 지정가 매수 대상으로 본다", () => {
    expect(stockOrderError(active, "005930", "stock")).toBeNull();
    expect(stockOrderError({ ...active, securityType: "ETF" }, "005930", "stock")).toBe("선택한 종목 유형과 종목정보가 일치하지 않아 주문하지 않습니다.");
    expect(stockOrderError({ ...active, koreanMarketDetail: { liquidationTrading: true } }, "005930", "stock")).toBe("정리매매 종목이어서 주문하지 않습니다.");
  });

  it("2분이 지난 현재가는 주문에서만 거절한다", () => {
    const now = new Date("2026-12-04T01:00:00.000Z");
    expect(freshLastPrice([{ symbol: "005930", timestamp: "2026-12-04T09:59:30+09:00", lastPrice: "70500" }], "005930", now)).toBe("70500");
    expect(freshLastPrice([{ symbol: "005930", timestamp: "2026-12-04T10:00:20+09:00", lastPrice: "70500" }], "005930", now)).toBe("70500");
    expect(() => freshLastPrice([{ symbol: "005930", timestamp: "2026-12-04T09:57:00+09:00", lastPrice: "70500" }], "005930", now)).toThrow(/2분/);
    expect(referenceLastPrice([{ symbol: "005930", timestamp: "2026-12-04T09:00:00+0900", lastPrice: "70500" }], "005930", now)).toEqual({
      price: "70500",
      tradedAt: Date.parse("2026-12-04T09:00:00+09:00"),
    });
    expect(referenceLastPrice([{ symbol: "005930", timestamp: null, lastPrice: "70500" }], "005930", now)).toEqual({
      price: "70500",
      tradedAt: null,
    });
  });
});
