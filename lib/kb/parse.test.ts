import { describe, expect, it } from "vitest";
import { kbNextKey, parseKbDomesticHoldings, parseKbOverseasHoldings } from "./parse";

describe("KB증권 보유 응답", () => {
  it("국내 체결 잔고의 수량, 현재가, 평균금액을 숫자로 읽는다", () => {
    expect(
      parseKbDomesticHoldings({
        Record1: [
          { is_cd: "005930", is_nm: "삼성전자", crncy_cd: "KRW", clsf: "주식", hld_q: "0000000010", byng_avr_prc: "65000", now_prc: "72000" },
          { is_cd: "5930", is_nm: "짧은코드", crncy_cd: "KRW", hld_q: "1", byng_avr_prc: "1000", now_prc: "1100" },
          { is_cd: "000660", is_nm: "없는 수량", crncy_cd: "KRW", hld_q: "0", byng_avr_prc: "1000", now_prc: "1000" },
          { is_cd: "", is_nm: "예수금", clsf: "예수금", hld_q: "1000000", byng_avr_prc: "1", now_prc: "1" },
          { is_cd: "KR5223", is_nm: "채권형", clsf: "펀드", crncy_cd: "KRW", hld_q: "3", byng_avr_prc: "1000", now_prc: "1000" },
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
    expect(parseKbDomesticHoldings({ dataBody: { Record1: [{ is_cd: "069500", is_nm: "KODEX 200", hld_q: "3", byng_avr_prc: "35000", now_prc: "0" }] } })).toEqual([
      expect.objectContaining({ symbol: "069500", lastPrice: 35000, averagePurchasePrice: 35000 }),
    ]);
  });

  it("해외는 달러 종목만 읽고 다른 시장은 뺀다", () => {
    expect(
      parseKbOverseasHoldings({
        Record2: [
          { is_cd: "aapl", is_nm: "애플", crncy_clsf_nm: "USD", mkt_clsf_nm: "미국", frgn_hld_q_p6: "2.5", byng_avr_prc_p4: "150.25", now_prc_p4: "180" },
          { is_cd: "0700", is_nm: "텐센트", crncy_clsf_nm: "HKD", mkt_clsf_nm: "홍콩", frgn_hld_q_p6: "10", byng_avr_prc_p4: "300", now_prc_p4: "320" },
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

  it("연속조회 키를 읽는다", () => {
    expect(kbNextKey({ nxt_key: " next " })).toBe("next");
    expect(kbNextKey({ dataBody: { nxt_key: "   " } })).toBe("");
    expect(kbNextKey({})).toBe("");
  });

  it("잔고 목록이 없으면 빈 배열이다", () => {
    expect(parseKbDomesticHoldings({ o_msg: "" })).toEqual([]);
    expect(parseKbOverseasHoldings({ Record2: [] })).toEqual([]);
  });
});
