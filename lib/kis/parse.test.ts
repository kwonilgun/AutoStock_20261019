import { describe, expect, it } from "vitest";
import { kisContext, kisHasNext, parseKisDomesticHoldings, parseKisOverseasHoldings } from "./parse";

describe("한국투자증권 보유 응답", () => {
  it("국내 잔고의 수량, 현재가, 평균금액을 숫자로 읽는다", () => {
    expect(
      parseKisDomesticHoldings({
        output1: [
          { pdno: "005930", prdt_name: "삼성전자", hldg_qty: "0000000010", pchs_avg_pric: "65000.0000", prpr: "72000" },
          { pdno: "5930", prdt_name: "짧은코드", hldg_qty: "1", pchs_avg_pric: "1000", prpr: "1100" },
          { pdno: "000660", prdt_name: "없는 수량", hldg_qty: "0", pchs_avg_pric: "1000", prpr: "1000" },
        ],
      }),
    ).toEqual([
      {
        symbol: "005930",
        name: "삼성전자",
        currency: "KRW",
        marketCountry: "KR",
        quantity: 10,
        lastPrice: 72000,
        averagePurchasePrice: 65000,
      },
      {
        symbol: "005930",
        name: "짧은코드",
        currency: "KRW",
        marketCountry: "KR",
        quantity: 1,
        lastPrice: 1100,
        averagePurchasePrice: 1000,
      },
    ]);
  });

  it("국내 현재가가 없으면 평균금액을 확인용 가격으로 둔다", () => {
    expect(parseKisDomesticHoldings({ output1: { pdno: "069500", prdt_name: "KODEX 200", hldg_qty: "3", pchs_avg_pric: "35000", prpr: "0" } })).toEqual([
      expect.objectContaining({ symbol: "069500", lastPrice: 35000, averagePurchasePrice: 35000 }),
    ]);
  });

  it("해외는 달러 종목만 읽고 다른 통화는 뺀다", () => {
    expect(
      parseKisOverseasHoldings({
        output1: [
          {
            ovrs_pdno: "aapl",
            ovrs_item_name: "애플",
            tr_crcy_cd: "USD",
            ovrs_cblc_qty: "2.5",
            pchs_avg_pric: "150.25",
            now_pric2: "180",
          },
          {
            ovrs_pdno: "0700",
            ovrs_item_name: "텐센트",
            tr_crcy_cd: "HKD",
            ovrs_cblc_qty: "10",
            pchs_avg_pric: "300",
            now_pric2: "320",
          },
        ],
      }),
    ).toEqual([
      {
        symbol: "AAPL",
        name: "애플",
        currency: "USD",
        marketCountry: "US",
        quantity: 2.5,
        lastPrice: 180,
        averagePurchasePrice: 150.25,
      },
    ]);
  });

  it("연속조회 표시와 다음 키를 읽는다", () => {
    expect(kisHasNext("M")).toBe(true);
    expect(kisHasNext("F")).toBe(true);
    expect(kisHasNext("D")).toBe(false);
    expect(kisHasNext("")).toBe(false);
    expect(kisContext({ ctx_area_fk100: "fk", ctx_area_nk100: "nk" }, "ctx_area_fk100", "ctx_area_nk100")).toEqual({
      fk: "fk",
      nk: "nk",
    });
  });

  it("잔고 목록이 없으면 빈 배열이다", () => {
    expect(parseKisDomesticHoldings({ rt_cd: "0" })).toEqual([]);
    expect(parseKisOverseasHoldings({ output1: [] })).toEqual([]);
  });
});
