import { describe, expect, it } from "vitest";
import { parseTossPrices, partitionTossQuotes, tossPriceSymbols, tossPricesPath } from "./price";

describe("토스 현재가", () => {
  it("여러 종목의 현재가와 통화를 읽는다", () => {
    expect(
      parseTossPrices({
        result: [
          { symbol: "005930", timestamp: "2026-12-02T00:00:00Z", lastPrice: "72000", currency: "KRW" },
          { symbol: "aapl", lastPrice: "178.555", currency: "USD" },
          { symbol: "000000", lastPrice: "0", currency: "KRW" },
        ],
      }),
    ).toEqual([
      { symbol: "005930", price: 72000, currency: "KRW" },
      { symbol: "AAPL", price: 178.56, currency: "USD" },
    ]);
  });

  it("result가 한 종목 객체여도 읽는다", () => {
    expect(parseTossPrices({ result: { symbol: "005930", lastPrice: 71500, currency: "KRW" } })).toEqual([
      { symbol: "005930", price: 71500, currency: "KRW" },
    ]);
  });

  it("result가 없으면 거절한다", () => {
    expect(() => parseTossPrices({ error: {} })).toThrow("시세 응답 형식이 아닙니다.");
  });

  it("경로는 쉼표로 종목을 잇는다", () => {
    expect(tossPricesPath(["005930", "AAPL"])).toBe("/api/v1/prices?symbols=005930,AAPL");
  });

  it("현금과 비트코인은 토스에 묻지 않고, 같은 코드는 한 번만 둔다", () => {
    expect(tossPriceSymbols(["005930.KS", "AAPL", "aapl", "BTC", "CASH", "USD", "삼성전자"])).toEqual([
      "005930",
      "AAPL",
    ]);
  });

  it("통화가 같은 종목만 토스 시세로 받고 나머지는 기존 시세로 넘긴다", () => {
    const quotes = new Map([
      ["005930", { price: 72000, currency: "KRW" as const }],
      ["AAPL", { price: 180, currency: "KRW" as const }],
    ]);
    const split = partitionTossQuotes(
      ["005930", "AAPL", "TLT"],
      [
        { ticker: "005930", currency: "KRW" },
        { ticker: "AAPL", currency: "USD" },
        { ticker: "TLT", currency: "USD" },
      ],
      quotes,
    );
    expect([...split.accepted]).toEqual([["005930", { price: 72000, currency: "KRW" }]]);
    expect(split.fallback).toEqual(["AAPL", "TLT"]);
  });
});
