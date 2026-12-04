/** 현재가에 퍼센트를 적용한 지정가. 호가 내림, 가격 제한, 1억 원 한도는 지정가 매수 프로그램과 같다. */

export const INSTRUMENTS = [
  { value: "stock", label: "주식" },
  { value: "etf", label: "ETF" },
  { value: "etn", label: "ETN" },
] as const;

export type Instrument = (typeof INSTRUMENTS)[number]["value"];

const SECURITY: Record<Instrument, string> = { stock: "STOCK", etf: "ETF", etn: "ETN" };
const CODE = /^[0-9A-Za-z]{6}$/;
const SCALE = BigInt(10000);
const ZERO = BigInt(0);
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export type DesignatedPlan = {
  reference: string;
  percent: string;
  raw: string;
  limit: number;
  quantity: number;
  amount: number;
};

export type DesignatedDesk = {
  ready: boolean;
  market: string | null;
  notice: string | null;
  orders: DesignatedOrderView[];
};

export type DesignatedOrderView = {
  id: string;
  code: string;
  name: string;
  quantity: number;
  mode: "paper" | "live";
  percent: string;
  referencePrice: string;
  limitPrice: number;
  amount: number;
  state: string;
  detail: string;
  orderId: string;
  createdLabel: string;
};

const STATE_LABEL: Record<string, string> = {
  submitting: "주문 전송 중",
  submitted: "주문 접수",
  unknown: "주문 확인 필요",
  reviewed: "사용자 확인 완료",
  error: "오류 · 주문 안 함",
  paper: "계산만 · 주문 안 함",
};

export function orderStateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}

export function isInstrument(value: string): value is Instrument {
  return value === "stock" || value === "etf" || value === "etn";
}

export class TradeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TradeError";
  }
}

function fail(message: string): never {
  throw new TradeError(message);
}

/** 서울 시계. 평일 08:00 이상 20:00 미만만 주문 시간이다. */
export function seoulClock(now: Date): { weekday: number; date: string; hms: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = WEEKDAY[pick("weekday")] ?? 0;
  const hour = pick("hour").padStart(2, "0");
  return {
    weekday,
    date: `${pick("year")}-${pick("month")}-${pick("day")}`,
    hms: `${hour}:${pick("minute").padStart(2, "0")}:${pick("second").padStart(2, "0")}`,
  };
}

export function withinOrderHours(now: Date): boolean {
  const clock = seoulClock(now);
  return clock.weekday >= 1 && clock.weekday <= 5 && clock.hms >= "08:00:00" && clock.hms < "20:00:00";
}

export function formatTradeStamp(date: Date): string {
  const clock = seoulClock(date);
  return `${clock.date} ${clock.hms.slice(0, 5)}`;
}

function parseScaled(value: string): bigint | null {
  const text = value.trim();
  if (!/^\d+(\.\d{1,4})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const scaled = BigInt(whole + fraction.padEnd(4, "0"));
  return scaled > ZERO ? scaled : null;
}

function formatScaled(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(4, "0").replace(/0+$/, "");
  return fraction ? `${whole.toString()}.${fraction}` : whole.toString();
}

/** 퍼센트는 -30부터 +30까지, 소수 둘째 자리. 반환은 0.01% 단위다. */
export function parsePercentHundredths(value: string): number | null {
  const text = value.trim().replace(/%$/, "").trim();
  if (!/^[+-]?\d{1,2}(?:\.\d{1,2})?$/.test(text)) return null;
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace(/^[+-]/, "").split(".");
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  const signed = negative ? -hundredths : hundredths;
  if (signed < -3000 || signed > 3000) return null;
  return signed;
}

export function formatHundredths(hundredths: number): string {
  const sign = hundredths < 0 ? "-" : "";
  const absolute = Math.abs(hundredths);
  const whole = Math.floor(absolute / 100);
  const fraction = absolute % 100;
  if (fraction === 0) return `${sign}${whole}`;
  if (fraction % 10 === 0) return `${sign}${whole}.${fraction / 10}`;
  return `${sign}${whole}.${String(fraction).padStart(2, "0")}`;
}

function tickWon(price: bigint, instrument: Instrument): bigint {
  const below = (boundary: number) => price < BigInt(boundary) * SCALE;
  if (instrument === "etf" || instrument === "etn") return below(2000) ? BigInt(1) : BigInt(5);
  if (below(2000)) return BigInt(1);
  if (below(5000)) return BigInt(5);
  if (below(20000)) return BigInt(10);
  if (below(50000)) return BigInt(50);
  if (below(200000)) return BigInt(100);
  if (below(500000)) return BigInt(500);
  return BigInt(1000);
}

function floorToTick(price: bigint, instrument: Instrument): bigint {
  let tick = tickWon(price, instrument) * SCALE;
  let floored = (price / tick) * tick;
  if (floored <= ZERO) fail("지정가가 주문가격 범위를 벗어났습니다.");
  tick = tickWon(floored, instrument) * SCALE;
  if (floored % tick !== ZERO) floored = (floored / tick) * tick;
  if (floored % SCALE !== ZERO || floored <= ZERO) fail("지정가가 주문가격 범위를 벗어났습니다.");
  const won = floored / SCALE;
  if (won > BigInt(999999999)) fail("지정가가 주문가격 범위를 벗어났습니다.");
  return won;
}

export function wholeWon(value: unknown): number {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!/^\d+(\.0+)?$/.test(text)) fail("가격이 원 단위가 아닙니다.");
  const won = Number(text.split(".")[0]);
  if (!Number.isSafeInteger(won) || won <= 0) fail("가격이 원 단위가 아닙니다.");
  return won;
}

export function readQuantity(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) fail("매수 수량은 1 이상 999999 이하의 정수로 입력해 주세요.");
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    value = Number(value.trim());
  } else {
    fail("매수 수량은 1 이상 999999 이하의 정수로 입력해 주세요.");
  }
  const quantity = value as number;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999999) {
    fail("매수 수량은 1 이상 999999 이하의 정수로 입력해 주세요.");
  }
  return quantity;
}

export function readCode(value: unknown): string {
  const code = typeof value === "string" ? value.trim() : "";
  if (!CODE.test(code)) fail("종목코드는 영문·숫자 6자리로 입력해 주세요.");
  return code;
}

export function designatedOrder(input: {
  price: string;
  percent: string;
  quantity: unknown;
  instrument: string;
  lower: unknown;
  upper: unknown;
}): DesignatedPlan {
  if (!isInstrument(input.instrument)) fail("종목 유형은 주식, ETF, ETN 중에서 선택해 주세요.");
  const reference = parseScaled(input.price);
  if (reference == null) fail("가격 데이터가 없거나 올바르지 않습니다.");
  const hundredths = parsePercentHundredths(input.percent);
  if (hundredths == null) fail("퍼센트는 -30부터 +30까지, 소수 둘째 자리까지 입력해 주세요.");
  const shares = readQuantity(input.quantity);
  const lower = wholeWon(input.lower);
  const upper = wholeWon(input.upper);
  if (lower >= upper) fail("하한가가 상한가보다 낮아야 합니다.");
  const raw = (reference * (SCALE + BigInt(hundredths))) / SCALE;
  if (raw <= ZERO) fail("계산된 지정가가 0 이하입니다.");
  const limit = Number(floorToTick(raw, input.instrument));
  if (limit < lower || limit > upper) fail("지정가가 하한가와 상한가 사이가 아니어서 주문하지 않습니다.");
  const amount = limit * shares;
  if (!Number.isSafeInteger(amount) || amount >= 100_000_000) fail("주문 금액이 1억 원 이상이어서 전송하지 않습니다.");
  return {
    reference: formatScaled(reference),
    percent: formatHundredths(hundredths),
    raw: formatScaled(raw),
    limit,
    quantity: shares,
    amount,
  };
}

export function formatTradeWon(value: string | number): string {
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) return `${text}원`;
  const negative = text.startsWith("-");
  const [whole, fraction] = text.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const rest = fraction?.replace(/0+$/, "");
  return `${negative ? "-" : ""}${rest ? `${grouped}.${rest}` : grouped}원`;
}

export function describeDesignated(plan: DesignatedPlan): string {
  const rate = Number(plan.percent);
  const sign = rate > 0 ? "+" : "";
  const note =
    rate < 0
      ? "현재가보다 낮은 지정가입니다. 이 가격까지 내려와야 체결됩니다."
      : rate > 0
        ? "현재가보다 높은 지정가입니다. 이 가격 이하의 매도호가가 있으면 체결될 수 있습니다."
        : "현재가와 같은 지정가입니다.";
  return `현재가 ${formatTradeWon(plan.reference)} · ${sign}${plan.percent}% 적용 ${formatTradeWon(plan.raw)} · 지정가 ${plan.limit.toLocaleString("ko-KR")}원 · ${plan.quantity}주 · ${plan.amount.toLocaleString("ko-KR")}원 (수수료 별도). ${note}`;
}

export type MarketView = { label: string; open: boolean; today: string; previous: string };

const QUOTE_OFFSET = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;
const CLOCK_SKEW_SECONDS = 30;

function epochMillis(value: number): number | null {
  if (value > 1e12 && value < 1e14) return value;
  if (value > 1e9 && value < 1e11) return value * 1000;
  return null;
}

function moment(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return epochMillis(value);
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^\d{10,13}$/.test(text)) return epochMillis(Number(text));
  const normalized = text.replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  if (!QUOTE_OFFSET.test(normalized)) return null;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function inside(session: unknown, now: Date): boolean {
  if (!session || typeof session !== "object") return false;
  const row = session as { startTime?: unknown; endTime?: unknown };
  const start = moment(row.startTime);
  const end = moment(row.endTime);
  if (start == null || end == null) return false;
  const at = now.getTime();
  return start <= at && at < end;
}

export function describeMarket(body: unknown, now: Date): MarketView {
  if (!body || typeof body !== "object") fail("장 운영 응답이 올바르지 않습니다.");
  const today = (body as { today?: unknown }).today;
  const previous = (body as { previousBusinessDay?: unknown }).previousBusinessDay;
  const todayDate = today && typeof today === "object" ? (today as { date?: unknown }).date : "";
  const previousDate = previous && typeof previous === "object" ? (previous as { date?: unknown }).date : "";
  if (typeof todayDate !== "string" || typeof previousDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(todayDate) || !/^\d{4}-\d{2}-\d{2}$/.test(previousDate)) {
    fail("장 운영 날짜를 확인할 수 없습니다.");
  }
  if (previousDate >= todayDate) fail("직전 영업일이 오늘보다 이전이어야 합니다.");
  const clock = seoulClock(now);
  if (todayDate !== clock.date) {
    return { label: "장 달력 기준일이 오늘과 다릅니다.", open: false, today: todayDate, previous: previousDate };
  }
  const integrated = (today as { integrated?: unknown }).integrated;
  if (!integrated) return { label: "휴장", open: false, today: todayDate, previous: previousDate };
  if (inside((integrated as { preMarket?: unknown }).preMarket, now)) {
    return { label: "프리마켓", open: true, today: todayDate, previous: previousDate };
  }
  if (inside((integrated as { regularMarket?: unknown }).regularMarket, now)) {
    return { label: "정규장", open: true, today: todayDate, previous: previousDate };
  }
  if (inside((integrated as { afterMarket?: unknown }).afterMarket, now)) {
    return { label: "애프터마켓", open: true, today: todayDate, previous: previousDate };
  }
  return { label: "장 마감 · 주문 가능 세션 아님", open: false, today: todayDate, previous: previousDate };
}

export function assertOrderSession(market: MarketView, now: Date) {
  if (!withinOrderHours(now) || !market.open) fail("주문 가능 세션이 아니므로 주문하지 않습니다.");
}

export function stockOrderError(info: unknown, code: string, instrument: Instrument): string | null {
  if (!info || typeof info !== "object") return "종목정보 응답의 종목코드가 다릅니다.";
  const row = info as {
    symbol?: unknown;
    market?: unknown;
    status?: unknown;
    securityType?: unknown;
    koreanMarketDetail?: unknown;
  };
  if (typeof row.symbol !== "string" || row.symbol.trim() !== code) return "종목정보 응답의 종목코드가 다릅니다.";
  if (row.market !== "KOSPI" && row.market !== "KOSDAQ") return "코스피·코스닥 종목만 지원합니다.";
  if (row.status !== "ACTIVE") return "거래 가능한 상장 종목이 아니어서 주문하지 않습니다.";
  if (row.securityType !== SECURITY[instrument]) return "선택한 종목 유형과 종목정보가 일치하지 않아 주문하지 않습니다.";
  const detail = row.koreanMarketDetail ?? {};
  if (!detail || typeof detail !== "object") return "국내 종목 거래 상태를 확인할 수 없습니다.";
  const market = detail as { liquidationTrading?: unknown; krxTradingSuspended?: unknown; nxtTradingSuspended?: unknown; nxtSupported?: unknown };
  if (market.liquidationTrading) return "정리매매 종목이어서 주문하지 않습니다.";
  const krxStopped = Boolean(market.krxTradingSuspended);
  const nxtStopped = market.nxtTradingSuspended !== false || !market.nxtSupported;
  if (krxStopped && nxtStopped) return "거래정지 상태로 확인되어 주문하지 않습니다.";
  return null;
}

export function stockName(info: unknown, code: string): string {
  const name = info && typeof info === "object" ? (info as { name?: unknown }).name : "";
  const text = typeof name === "string" ? name.trim() : "";
  return text || code;
}

function lastPriceRow(items: unknown, code: string): { timestamp?: unknown; lastPrice?: unknown } {
  if (!Array.isArray(items)) fail("현재가 응답이 올바르지 않습니다.");
  const selected = items.filter((item) => item && typeof item === "object" && String((item as { symbol?: unknown }).symbol ?? "").trim() === code);
  if (selected.length !== 1) fail("현재가 응답의 종목코드가 다릅니다.");
  return selected[0] as { timestamp?: unknown; lastPrice?: unknown };
}

function priceText(row: { lastPrice?: unknown }): string {
  const text = typeof row.lastPrice === "number" && Number.isFinite(row.lastPrice) ? String(row.lastPrice) : typeof row.lastPrice === "string" ? row.lastPrice.trim() : "";
  if (parseScaled(text) == null) fail("가격 데이터가 없거나 올바르지 않습니다.");
  return formatScaled(parseScaled(text) as bigint);
}

/** 조회용 현재가. 체결 시각이 2분을 지나도 마지막 가격을 돌려준다. */
export function referenceLastPrice(items: unknown, code: string, now: Date): { price: string; tradedAt: number | null } {
  const row = lastPriceRow(items, code);
  const quoted = moment(row.timestamp);
  if (quoted != null && (now.getTime() - quoted) / 1000 < -CLOCK_SKEW_SECONDS) fail("현재가 시각이 올바르지 않습니다.");
  return { price: priceText(row), tradedAt: quoted };
}

export function freshLastPrice(items: unknown, code: string, now: Date): string {
  const row = lastPriceRow(items, code);
  const quoted = moment(row.timestamp);
  if (quoted == null) fail("최근 2분 이내 현재가 시각을 확인할 수 없어 주문하지 않습니다.");
  const age = (now.getTime() - quoted) / 1000;
  if (!(age >= -CLOCK_SKEW_SECONDS && age <= 120)) fail("최근 2분 이내 현재가 시각을 확인할 수 없어 주문하지 않습니다.");
  return priceText(row);
}

export function priceBand(body: unknown): { lower: number; upper: number } {
  if (!body || typeof body !== "object") fail("가격제한 응답이 올바르지 않습니다.");
  const row = body as { lowerLimitPrice?: unknown; upperLimitPrice?: unknown };
  const lower = wholeWon(row.lowerLimitPrice);
  const upper = wholeWon(row.upperLimitPrice);
  if (lower >= upper) fail("하한가가 상한가보다 낮아야 합니다.");
  return { lower, upper };
}
