import { describe, expect, it } from "vitest";
import { combineBrokerResults, type BrokerSourceResult } from "./holdings";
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

function source(patch: Partial<Extract<BrokerSourceResult, { status: "ready" }>> = {}): BrokerSourceResult {
  return { status: "ready", items: [holding()], notice: null, ...patch };
}

describe("증권사 보유 합치기", () => {
  it("키가 하나도 없으면 비어 있다", () => {
    expect(combineBrokerResults([{ status: "unconfigured" }, { status: "unconfigured" }])).toEqual({ status: "unconfigured" });
  });

  it("세 곳 중 키가 없는 곳은 빼고 나머지를 합친다", () => {
    const result = combineBrokerResults([
      source({ items: [holding({ quantity: 10, averagePurchasePrice: 60000 })] }),
      { status: "unconfigured" },
      source({ items: [holding({ quantity: 10, averagePurchasePrice: 80000, lastPrice: 81000 })] }),
    ]);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.items[0]).toMatchObject({ quantity: 20, averagePurchasePrice: 70000, lastPrice: 81000 });
  });

  it("한 곳만 있으면 그 보유만 쓴다", () => {
    const result = combineBrokerResults([source(), { status: "unconfigured" }]);
    expect(result).toEqual({ status: "ready", items: [holding()], notices: [] });
  });

  it("둘 다 있으면 같은 종목 수량을 합친다", () => {
    const result = combineBrokerResults([
      source({ items: [holding({ quantity: 10, averagePurchasePrice: 60000 })] }),
      source({ items: [holding({ quantity: 30, averagePurchasePrice: 70000, lastPrice: 71000 })] }),
    ]);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ symbol: "005930", quantity: 40, averagePurchasePrice: 67500, lastPrice: 71000 });
  });

  it("한쪽이 실패해도 읽힌 보유는 남기고 이유를 붙인다", () => {
    const result = combineBrokerResults([source({ notice: "해외 보유를 가져오지 못했습니다." }), { status: "error", message: "토스증권에 연결하지 못했습니다." }]);
    expect(result).toMatchObject({
      status: "ready",
      notices: ["해외 보유를 가져오지 못했습니다.", "토스증권에 연결하지 못했습니다."],
    });
  });

  it("읽힌 곳이 없으면 오류만 돌려준다", () => {
    expect(combineBrokerResults([{ status: "error", message: "한투 실패" }, { status: "unconfigured" }])).toEqual({
      status: "error",
      message: "한투 실패",
    });
  });
});
