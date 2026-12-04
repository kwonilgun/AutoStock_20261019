import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/server/session";
import { TossHttpError, openTossSession, refreshTossSession, tossExchange, type TossSession } from "@/lib/server/toss";
import {
  TradeError,
  assertOrderSession,
  describeDesignated,
  describeMarket,
  designatedOrder,
  formatHundredths,
  formatTradeStamp,
  freshLastPrice,
  isInstrument,
  referenceLastPrice,
  parsePercentHundredths,
  priceBand,
  readCode,
  readQuantity,
  stockName,
  stockOrderError,
  type DesignatedDesk,
  type DesignatedOrderView,
  type Instrument,
  type MarketView,
} from "@/lib/trade/designated";

const STAGE_MS = 10_000;

export type { DesignatedDesk };

export type DesignatedQuote = {
  code: string;
  name: string;
  instrument: Instrument;
  price: string;
  tradedAt: string | null;
  lower: number;
  upper: number;
  market: string;
};

export type DesignatedStage = {
  token: string;
  summary: string;
  name: string;
  code: string;
  market: string;
};

type Fields = {
  code: string;
  instrument: Instrument;
  percent: string;
  quantity: number;
  mode: "paper" | "live";
};

type Staged = Fields & {
  token: string;
  userId: string;
  name: string;
  price: string;
  raw: string;
  limit: number;
  amount: number;
  at: number;
};

const stages = new Map<string, Staged>();
const gates = new Map<string, Promise<void>>();

class NotSent extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotSent";
  }
}

class Uncertain extends Error {
  constructor(message = "주문 결과를 확정할 수 없습니다. 자동으로 다시 보내지 않습니다. 토스증권 주문내역을 확인해 주세요.") {
    super(message);
    this.name = "Uncertain";
  }
}

function lock<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const previous = gates.get(userId) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  gates.set(userId, current);
  return previous.then(run, run).finally(release);
}

async function requireUser(): Promise<string> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") throw new TradeError("로그인 후 사용할 수 있습니다.");
  return user.id;
}

function tossMessage(error: unknown): string {
  if (error instanceof TradeError) return error.message;
  if (error instanceof TossHttpError) {
    if (error.status === 401 || error.code === "invalid_client" || error.code === "unauthorized" || error.code === "invalid-token") {
      return "토스증권 API 키를 확인해 주세요.";
    }
    if (error.status === 403 || error.code === "ip-not-allowed" || error.code === "access_denied") {
      return "이 서버 IP가 토스증권 허용 목록에 없습니다.";
    }
    if (error.status === 429 || error.code === "rate-limit-exceeded") return "토스증권 호출 한도에 걸렸습니다. 잠시 후 다시 열어 주세요.";
    if (error.code === "confirm-high-value-required") return "1억 원 이상 주문은 이 화면에서 전송하지 않습니다.";
    return "요청이 거절되었습니다. 입력 값과 서비스 이용 상태를 확인해 주세요.";
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "토스증권 응답이 지연되었습니다.";
  return "토스증권에 연결하지 못했습니다.";
}

function resultOf(payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || !("result" in payload)) throw new TradeError("토스증권 응답을 읽지 못했습니다.");
  return (payload as { result: unknown }).result;
}

async function tossGet(userId: string, path: string, account = false): Promise<unknown> {
  const opened = await openTossSession(userId);
  if (!opened.ok) throw new TradeError(opened.message);
  try {
    return resultOf(await tossExchange(opened.session, path, { account }));
  } catch (error) {
    if (!(error instanceof TossHttpError) || error.status !== 401) throw error;
    const session = await refreshTossSession(userId);
    return resultOf(await tossExchange(session, path, { account }));
  }
}

function marketLine(market: MarketView): string {
  return `${market.label} · 직전 영업일 ${market.previous}`;
}

async function loadSymbol(userId: string, code: string, instrument: Instrument, now: Date, reference = false) {
  try {
    const market = describeMarket(await tossGet(userId, "/api/v1/market-calendar/KR"), now);
    const stocks = await tossGet(userId, `/api/v1/stocks?symbols=${encodeURIComponent(code)}`);
    if (!Array.isArray(stocks) || stocks.length === 0) throw new TradeError("종목정보를 찾지 못했습니다.");
    const reason = stockOrderError(stocks[0], code, instrument);
    if (reason) throw new TradeError(reason);
    const prices = await tossGet(userId, `/api/v1/prices?symbols=${encodeURIComponent(code)}`);
    const price = reference ? referenceLastPrice(prices, code, now) : { price: freshLastPrice(prices, code, now), tradedAt: null };
    const band = priceBand(await tossGet(userId, `/api/v1/price-limits?symbol=${encodeURIComponent(code)}`));
    return { market, name: stockName(stocks[0], code), price: price.price, tradedAt: price.tradedAt, ...band };
  } catch (error) {
    if (error instanceof TradeError) throw error;
    throw new TradeError(tossMessage(error));
  }
}

function readFields(input: { code: string; instrument: string; percent: string; quantity: unknown; mode: string }): Fields {
  const code = readCode(input.code);
  if (!isInstrument(input.instrument)) throw new TradeError("종목 유형은 주식, ETF, ETN 중에서 선택해 주세요.");
  const hundredths = parsePercentHundredths(input.percent);
  if (hundredths == null) throw new TradeError("퍼센트는 -30부터 +30까지, 소수 둘째 자리까지 입력해 주세요.");
  if (input.mode !== "paper" && input.mode !== "live") throw new TradeError("실행 모드를 확인해 주세요.");
  return { code, instrument: input.instrument, percent: formatHundredths(hundredths), quantity: readQuantity(input.quantity), mode: input.mode };
}

async function recover(userId: string) {
  await prisma.designatedOrder.updateMany({
    where: { userId, state: "submitting" },
    data: { state: "unknown", detail: "주문 요청 중 종료되었습니다. 토스증권 주문내역을 확인해 주세요." },
  });
}

function toView(row: {
  id: string;
  code: string;
  name: string;
  quantity: number;
  mode: string;
  percent: string;
  referencePrice: string;
  limitPrice: number;
  amount: number;
  state: string;
  detail: string;
  orderId: string;
  createdAt: Date;
}): DesignatedOrderView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    quantity: row.quantity,
    mode: row.mode === "live" ? "live" : "paper",
    percent: row.percent,
    referencePrice: row.referencePrice,
    limitPrice: row.limitPrice,
    amount: row.amount,
    state: row.state,
    detail: row.detail,
    orderId: row.orderId,
    createdLabel: formatTradeStamp(row.createdAt),
  };
}

export async function listCurrentOrders(): Promise<DesignatedOrderView[]> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return [];
  const rows = await prisma.designatedOrder.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }],
    take: 30,
  });
  return rows.map(toView);
}

async function blocking(userId: string): Promise<boolean> {
  const row = await prisma.designatedOrder.findFirst({
    where: { userId, state: { in: ["submitting", "unknown"] } },
    select: { id: true },
  });
  return row != null;
}

export async function loadDesignatedDesk(): Promise<DesignatedDesk> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") {
    return { ready: false, market: null, notice: "회원 계정에서 사용할 수 있습니다.", orders: [] };
  }
  return lock(user.id, async () => {
    await recover(user.id);
    const orders = await listCurrentOrders();
    const opened = await openTossSession(user.id);
    if (!opened.ok) return { ready: false, market: null, notice: opened.message, orders };
    try {
      const market = describeMarket(await tossGet(user.id, "/api/v1/market-calendar/KR"), new Date());
      return { ready: true, market: marketLine(market), notice: null, orders };
    } catch (error) {
      return { ready: true, market: null, notice: tossMessage(error), orders };
    }
  });
}

export async function quoteDesignated(code: string, instrument: string): Promise<DesignatedQuote> {
  const userId = await requireUser();
  return lock(userId, async () => {
    const symbol = readCode(code);
    if (!isInstrument(instrument)) throw new TradeError("종목 유형은 주식, ETF, ETN 중에서 선택해 주세요.");
    const now = new Date();
    const loaded = await loadSymbol(userId, symbol, instrument, now, true);
    return {
      code: symbol,
      name: loaded.name,
      instrument,
      price: loaded.price,
      tradedAt: loaded.tradedAt == null ? null : formatTradeStamp(new Date(loaded.tradedAt)),
      lower: loaded.lower,
      upper: loaded.upper,
      market: marketLine(loaded.market),
    };
  });
}

export async function stageDesignated(input: {
  code: string;
  instrument: string;
  percent: string;
  quantity: unknown;
}): Promise<DesignatedStage> {
  const userId = await requireUser();
  return lock(userId, async () => {
    const fields = readFields({ ...input, mode: "live" });
    if (await blocking(userId)) {
      throw new TradeError("확인이 필요한 주문이 있습니다. 먼저 토스증권 주문내역을 확인해 주세요.");
    }
    const now = new Date();
    const loaded = await loadSymbol(userId, fields.code, fields.instrument, now);
    assertOrderSession(loaded.market, now);
    const plan = designatedOrder({
      price: loaded.price,
      percent: fields.percent,
      quantity: fields.quantity,
      instrument: fields.instrument,
      lower: loaded.lower,
      upper: loaded.upper,
    });
    const token = randomBytes(16).toString("hex");
    stages.set(userId, {
      ...fields,
      token,
      userId,
      name: loaded.name,
      price: plan.reference,
      raw: plan.raw,
      limit: plan.limit,
      amount: plan.amount,
      at: now.getTime(),
    });
    return { token, summary: describeDesignated(plan), name: loaded.name, code: fields.code, market: marketLine(loaded.market) };
  });
}

async function transition(userId: string, id: string, from: string, state: string, detail: string, orderId?: string) {
  await prisma.designatedOrder.updateMany({
    where: { id, userId, state: from },
    data: { state, detail, ...(orderId ? { orderId } : {}) },
  });
}

function classify(error: unknown): "auth" | "retry" | "uncertain" | "rejected" {
  if (error instanceof Uncertain) return "uncertain";
  if (error instanceof NotSent) return "rejected";
  if (error instanceof TossHttpError) {
    if (error.status === 401 || error.code === "invalid_client" || error.code === "unauthorized" || error.code === "invalid-token") return "auth";
    if (error.status === 409) return "uncertain";
    if (error.status >= 500) return "retry";
    return "rejected";
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError" || error.name === "TypeError")) return "retry";
  return "uncertain";
}

function readOrderId(payload: unknown, clientOrderId: string): string {
  let result: unknown;
  try {
    result = resultOf(payload);
  } catch {
    throw new Uncertain();
  }
  if (!result || typeof result !== "object") throw new Uncertain();
  const orderId = String((result as { orderId?: unknown }).orderId ?? "").trim();
  const echoed = (result as { clientOrderId?: unknown }).clientOrderId;
  if (!orderId || (echoed != null && echoed !== clientOrderId)) throw new Uncertain();
  return orderId;
}

async function submitBuy(userId: string, staged: Staged, clientOrderId: string, session: TossSession): Promise<string> {
  const body = {
    clientOrderId,
    symbol: staged.code,
    side: "BUY",
    orderType: "LIMIT",
    timeInForce: "DAY",
    quantity: String(staged.quantity),
    price: String(staged.limit),
  };
  const beforeSend = () => {
    if (Date.now() - staged.at > STAGE_MS) throw new NotSent("전송 직전 지연이 감지되어 주문을 보내지 않았습니다.");
  };
  const once = async (current: TossSession) => {
    const payload = await tossExchange(current, "/api/v1/orders", { method: "POST", body, account: true, beforeSend });
    return readOrderId(payload, clientOrderId);
  };
  try {
    return await once(session);
  } catch (error) {
    if (error instanceof NotSent) throw error;
    const kind = classify(error);
    if (kind === "auth") {
      let next: TossSession;
      try {
        next = await refreshTossSession(userId);
      } catch {
        throw new TradeError("토스증권 API 키를 확인해 주세요.");
      }
      try {
        return await once(next);
      } catch (second) {
        if (second instanceof NotSent) throw second;
        const again = classify(second);
        if (again === "auth" || again === "rejected") throw new TradeError(tossMessage(second));
        throw new Uncertain();
      }
    }
    if (kind === "retry") {
      try {
        return await once(session);
      } catch (second) {
        if (second instanceof NotSent) throw new TradeError("통신 결과 확인 전에 지연되어 주문 결과를 확정할 수 없습니다.");
        throw new Uncertain();
      }
    }
    if (kind === "rejected") throw new TradeError(tossMessage(error));
    throw error instanceof Uncertain ? error : new Uncertain();
  }
}

async function recordOrder(userId: string, staged: { code: string; name: string; quantity: number; percent: string; price: string; raw: string; limit: number; amount: number }, mode: "paper" | "live", state: string, detail: string) {
  const id = randomBytes(16).toString("hex");
  await prisma.designatedOrder.create({
    data: {
      id,
      userId,
      code: staged.code,
      name: staged.name,
      quantity: staged.quantity,
      mode,
      percent: staged.percent,
      referencePrice: staged.price,
      limitPrice: staged.limit,
      amount: staged.amount,
      state,
      detail,
      result: JSON.stringify({
        price: staged.price,
        percent: staged.percent,
        raw: staged.raw,
        limit_price: staged.limit,
        max_amount: staged.amount,
      }),
    },
  });
  return id;
}

export async function executeDesignated(input: {
  code: string;
  instrument: string;
  percent: string;
  quantity: unknown;
  mode: string;
  stageToken?: string;
}): Promise<string> {
  const userId = await requireUser();
  return lock(userId, async () => {
    await recover(userId);
    const fields = readFields(input);
    if (fields.mode === "paper") {
      const now = new Date();
      const loaded = await loadSymbol(userId, fields.code, fields.instrument, now);
      assertOrderSession(loaded.market, now);
      const plan = designatedOrder({
        price: loaded.price,
        percent: fields.percent,
        quantity: fields.quantity,
        instrument: fields.instrument,
        lower: loaded.lower,
        upper: loaded.upper,
      });
      await recordOrder(
        userId,
        { code: fields.code, name: loaded.name, quantity: plan.quantity, percent: plan.percent, price: plan.reference, raw: plan.raw, limit: plan.limit, amount: plan.amount },
        "paper",
        "paper",
        "조건 확인만 모드이므로 주문하지 않았습니다.",
      );
      return `현재가 ${plan.reference}원 · 지정가 ${plan.limit.toLocaleString("ko-KR")}원 · ${plan.quantity}주. 주문은 보내지 않았습니다.`;
    }
    const staged = stages.get(userId);
    if (
      !staged ||
      !input.stageToken ||
      staged.token !== input.stageToken ||
      staged.code !== fields.code ||
      staged.instrument !== fields.instrument ||
      staged.percent !== fields.percent ||
      staged.quantity !== fields.quantity
    ) {
      throw new TradeError("주문 내용을 다시 확인해 주세요.");
    }
    if (Date.now() - staged.at > STAGE_MS) {
      stages.delete(userId);
      throw new TradeError("현재가 확인 후 10초가 지나 주문하지 않습니다. 다시 실행해 주세요.");
    }
    if (await blocking(userId)) {
      throw new TradeError("확인이 필요한 주문이 있습니다. 먼저 토스증권 주문내역을 확인해 주세요.");
    }
    const now = new Date();
    let market: MarketView;
    try {
      market = describeMarket(await tossGet(userId, "/api/v1/market-calendar/KR"), now);
    } catch (error) {
      throw new TradeError(tossMessage(error));
    }
    assertOrderSession(market, now);
    const opened = await openTossSession(userId);
    if (!opened.ok) throw new TradeError(opened.message);
    stages.delete(userId);
    const id = await recordOrder(
      userId,
      { code: staged.code, name: staged.name, quantity: staged.quantity, percent: staged.percent, price: staged.price, raw: staged.raw, limit: staged.limit, amount: staged.amount },
      "live",
      "submitting",
      "지정가 매수 요청을 전송합니다. 같은 주문을 다시 보내지 않습니다.",
    );
    try {
      const orderId = await submitBuy(userId, staged, id, opened.session);
      await transition(userId, id, "submitting", "submitted", "매수 주문을 접수했습니다. 체결 여부는 주문내역에서 확인해 주세요.", orderId);
      return `현재가 ${staged.price}원 · 지정가 ${staged.limit.toLocaleString("ko-KR")}원 · ${staged.quantity}주 주문을 접수했습니다.`;
    } catch (error) {
      if (error instanceof NotSent || error instanceof TradeError) {
        const message = error.message;
        await transition(userId, id, "submitting", "error", message);
        throw new TradeError(message);
      }
      const message = error instanceof Uncertain ? error.message : "주문 결과를 확정할 수 없습니다. 자동으로 다시 보내지 않습니다.";
      await transition(userId, id, "submitting", "unknown", message);
      throw new TradeError(message);
    }
  });
}

function orderQuery(symbol: string, day: string, status: "OPEN" | "CLOSED"): string {
  const query = new URLSearchParams({ symbol, from: day, to: day, status });
  if (status === "CLOSED") query.set("limit", "100");
  return `/api/v1/orders?${query.toString()}`;
}

function readOrderPage(payload: unknown): { orders: Record<string, unknown>[]; hasNext: boolean } {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { orders?: unknown }).orders)) {
    throw new TradeError("주문 목록 응답이 올바르지 않습니다.");
  }
  const page = payload as { orders: unknown[]; hasNext?: unknown };
  return {
    orders: page.orders.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object"),
    hasNext: Boolean(page.hasNext),
  };
}

export async function lookupDesignated(id: string): Promise<{ message: string; lines: string[] }> {
  const userId = await requireUser();
  const row = await prisma.designatedOrder.findFirst({ where: { id, userId } });
  if (!row || (row.state !== "submitted" && row.state !== "unknown" && row.state !== "reviewed")) {
    throw new TradeError("조회할 주문 접수 또는 확인 보류 기록이 없습니다.");
  }
  const day = formatTradeStamp(row.createdAt).slice(0, 10);
  try {
    const opened = readOrderPage(await tossGet(userId, orderQuery(row.code, day, "OPEN"), true));
    const closed = readOrderPage(await tossGet(userId, orderQuery(row.code, day, "CLOSED"), true));
    const orders = [...opened.orders, ...closed.orders];
    let selected = orders.filter((item) => !row.orderId || item.orderId === row.orderId);
    if (!row.orderId) {
      selected = selected.filter(
        (item) => item.side === "BUY" && String(item.quantity) === String(row.quantity) && String(item.price) === String(row.limitPrice),
      );
    }
    const lines = selected.map((item) => {
      const execution = item.execution && typeof item.execution === "object" ? (item.execution as { filledQuantity?: unknown }) : {};
      return `${String(item.status ?? "")} · 체결 ${String(execution.filledQuantity ?? "")} · ${String(item.orderId ?? "")}`;
    });
    let message: string;
    if (row.orderId && selected.length === 1) message = "접수한 주문의 상태를 조회했습니다.";
    else if (!row.orderId && selected.length === 1) {
      message = "같은 종목·수량·가격의 주문이 1건 있습니다. 본인 주문인지 토스증권 화면에서 확인해 주세요. 재주문하지 않습니다.";
    } else message = "해당 주문을 하나로 확정할 수 없습니다. 토스증권 주문내역을 확인해 주세요. 재주문하지 않습니다.";
    if (opened.hasNext || closed.hasNext) message += " 종료 주문에 다음 페이지가 있습니다.";
    return { message, lines };
  } catch (error) {
    throw new TradeError(error instanceof TradeError ? error.message : "주문내역 조회에 실패했습니다. 토스증권 앱에서 확인해 주세요. 재전송하지 않습니다.");
  }
}

export async function acknowledgeDesignated(id: string): Promise<string> {
  const userId = await requireUser();
  const changed = await prisma.designatedOrder.updateMany({
    where: { id, userId, state: "unknown" },
    data: { state: "reviewed", detail: "사용자가 주문내역을 확인하고 보류를 해제했습니다. 재전송하지 않습니다." },
  });
  if (changed.count !== 1) throw new TradeError("확인 보류 상태의 주문만 해제할 수 있습니다.");
  return "확인 후 보류를 해제했습니다. 같은 주문은 다시 보내지 않습니다.";
}
