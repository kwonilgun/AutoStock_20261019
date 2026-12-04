import { getCurrentUser } from "@/lib/server/session";
import { readTossCredentials } from "@/lib/server/toss-keys";
import {
  bondMaturityIncomes,
  parseTossIncomePage,
  tossIncomePath,
  uniqueTossIncomes,
  type TossCashIncome,
  type TossIncomeRange,
} from "@/lib/toss/income";
import { parseTossAccountSeq, parseTossHoldings, type TossHolding } from "@/lib/toss/parse";
import { parseTossPrices, TOSS_PRICE_LIMIT, tossPricesPath, type TossPrice, type TossQuote } from "@/lib/toss/price";

const BASE_URL = "https://openapi.tossinvest.com";

export type TossHoldingsResult =
  | { status: "ready"; items: TossHolding[] }
  | { status: "unconfigured" }
  | { status: "hidden" }
  | { status: "error"; message: string };

export type TossIncomesResult =
  | { status: "ready"; items: TossCashIncome[]; truncated: boolean }
  | { status: "unconfigured" }
  | { status: "hidden" }
  | { status: "error"; message: string };

const INCOME_PAGE_CAP = 30;

export class TossHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super("toss");
  }
}

export type TossSession = { token: string; expiresAt: number; accountSeq: number };

type Session = TossSession;

const sessions = new Map<string, Session>();

export function forgetTossSession(userId: string) {
  sessions.delete(userId);
}

function errorCode(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const oauth = (body as { error?: unknown }).error;
  if (typeof oauth === "string") return oauth;
  const code = oauth && typeof oauth === "object" ? (oauth as { code?: unknown }).code : "";
  return typeof code === "string" ? code : "";
}

function messageFor(error: unknown, topic: "holdings" | "income" = "holdings"): string {
  const failed = topic === "income" ? "토스증권 배당과 이자를 가져오지 못했습니다." : "토스증권 보유 종목을 가져오지 못했습니다.";
  const unread = topic === "income" ? "토스증권 배당과 이자를 읽지 못했습니다." : "토스증권 보유 종목을 읽지 못했습니다.";
  if (error instanceof TossHttpError) {
    if (error.status === 401 || error.code === "invalid_client") return "토스증권 API 키를 확인해 주세요.";
    if (error.status === 403) return "이 서버 IP가 토스증권 허용 목록에 없습니다.";
    if (error.status === 429) return "토스증권 호출 한도에 걸렸습니다. 잠시 후 다시 열어 주세요.";
    return failed;
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "토스증권 응답이 지연되었습니다.";
  }
  if (
    error instanceof Error &&
    (error.message === "보유 응답 형식이 아닙니다." || error.message === "거래 응답 형식이 아닙니다.")
  ) {
    return unread;
  }
  return "토스증권에 연결하지 못했습니다.";
}

async function tossFetch(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new TossHttpError(response.status, errorCode(body));
  return body;
}

async function accessToken(clientId: string, clientSecret: string): Promise<{ token: string; expiresAt: number }> {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  });
  const payload = await tossFetch("/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
  });
  const token = payload && typeof payload === "object" ? (payload as { access_token?: unknown }).access_token : "";
  const expiresIn = payload && typeof payload === "object" ? (payload as { expires_in?: unknown }).expires_in : 0;
  if (typeof token !== "string" || !token) throw new Error("token");
  const seconds = typeof expiresIn === "number" && expiresIn > 120 ? expiresIn : 3600;
  return { token, expiresAt: Date.now() + (seconds - 60) * 1000 };
}

async function accountSeq(token: string): Promise<number> {
  const payload = await tossFetch("/api/v1/accounts", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  const seq = parseTossAccountSeq(payload);
  if (seq == null) throw new Error("account");
  return seq;
}

async function openSession(userId: string, keys: { clientId: string; clientSecret: string }): Promise<Session> {
  const cached = sessions.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const issued = await accessToken(keys.clientId, keys.clientSecret);
  const seq = await accountSeq(issued.token);
  const session = { token: issued.token, expiresAt: issued.expiresAt, accountSeq: seq };
  sessions.set(userId, session);
  return session;
}

async function readIncomePages(
  session: Session,
  range: TossIncomeRange,
): Promise<{ items: TossCashIncome[]; truncated: boolean }> {
  const dividends = await readIncomeType(session, "DIVIDEND,INTEREST", range);
  const deposits = await readIncomeType(session, "DEPOSIT", range);
  const buys = await readIncomeType(session, "BUY", range);
  const matured = await readIncomeType(session, "SECURITIES_TRANSFER_OUT", range);
  const gains = bondMaturityIncomes([...deposits.rows, ...buys.rows, ...matured.rows]);
  const items = uniqueTossIncomes([...dividends.items, ...deposits.items, ...gains])
    .filter((item) => item.date >= range.from && item.date <= range.to)
    .sort((left, right) => right.date.localeCompare(left.date));
  return { items, truncated: dividends.truncated || deposits.truncated || buys.truncated || matured.truncated };
}

/** 국내 주식 배당은 DIVIDEND가 아니라 종목 입금(DEPOSIT)으로 오는 경우가 있다. 채권 만기 차익은 입금·매수·출고를 맞춰 계산한다. */
async function readIncomeType(
  session: Session,
  transactionTypes: string,
  range: TossIncomeRange,
): Promise<{ items: TossCashIncome[]; rows: unknown[]; truncated: boolean }> {
  const collected: TossCashIncome[] = [];
  const rows: unknown[] = [];
  let cursor: string | null = null;
  let truncated = false;
  for (let page = 0; page < INCOME_PAGE_CAP; page += 1) {
    const payload = await tossFetch(tossIncomePath(cursor, transactionTypes, range), {
      headers: {
        Authorization: `Bearer ${session.token}`,
        Accept: "application/json",
        "X-Tossinvest-Account": String(session.accountSeq),
      },
    });
    const parsed = parseTossIncomePage(payload);
    const transactions = payload && typeof payload === "object" ? (payload as { result?: { transactions?: unknown } }).result?.transactions : null;
    if (Array.isArray(transactions)) rows.push(...transactions);
    collected.push(...parsed.items);
    if (!parsed.hasNext) break;
    if (!parsed.nextCursor || parsed.nextCursor === cursor || page === INCOME_PAGE_CAP - 1) {
      truncated = true;
      break;
    }
    cursor = parsed.nextCursor;
  }
  return { items: collected, rows, truncated };
}

async function readPrices(session: Session, symbols: string[]): Promise<TossPrice[]> {
  if (symbols.length === 0) return [];
  try {
    const payload = await tossFetch(tossPricesPath(symbols), {
      headers: { Authorization: `Bearer ${session.token}`, Accept: "application/json" },
    });
    return parseTossPrices(payload);
  } catch (error) {
    if (error instanceof TossHttpError && (error.status === 400 || error.status === 404) && symbols.length > 1) {
      const mid = Math.ceil(symbols.length / 2);
      const [left, right] = await Promise.all([
        readPrices(session, symbols.slice(0, mid)),
        readPrices(session, symbols.slice(mid)),
      ]);
      return [...left, ...right];
    }
    if (error instanceof TossHttpError && (error.status === 400 || error.status === 404)) return [];
    throw error;
  }
}

function priceChunks(symbols: string[]): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < symbols.length; index += TOSS_PRICE_LIMIT) {
    chunks.push(symbols.slice(index, index + TOSS_PRICE_LIMIT));
  }
  return chunks;
}

/**
 * 회원 키로 현재가를 읽는다. 키 없음·연결 실패·응답에 없는 종목은 맵에 넣지 않아, 호출자가 기존 시세를 쓰게 한다.
 * 시세는 계좌 헤더 없이 토큰만 쓴다. 키와 계좌번호는 반환하지 않는다.
 */
export async function loadTossPrices(userId: string, symbols: string[]): Promise<Map<string, TossQuote>> {
  const quotes = new Map<string, TossQuote>();
  if (!userId || symbols.length === 0) return quotes;
  const keys = await readTossCredentials(userId).catch(() => null);
  if (!keys || keys === "corrupt") return quotes;
  try {
    let session = await openSession(userId, keys);
    for (const chunk of priceChunks(symbols)) {
      try {
        for (const row of await readPrices(session, chunk)) {
          quotes.set(row.symbol, { price: row.price, currency: row.currency });
        }
      } catch (error) {
        if (!(error instanceof TossHttpError) || error.status !== 401) continue;
        try {
          forgetTossSession(userId);
          session = await openSession(userId, keys);
          for (const row of await readPrices(session, chunk)) {
            quotes.set(row.symbol, { price: row.price, currency: row.currency });
          }
        } catch {
          // 이 묶음은 기존 시세로 넘긴다.
        }
      }
    }
  } catch {
    return quotes;
  }
  return quotes;
}

async function readHoldings(session: Session): Promise<TossHolding[]> {
  const payload = await tossFetch("/api/v1/holdings", {
    headers: {
      Authorization: `Bearer ${session.token}`,
      Accept: "application/json",
      "X-Tossinvest-Account": String(session.accountSeq),
    },
  });
  return parseTossHoldings(payload);
}

/** 로그인한 회원이 설정에 저장한 키로 보유 종목을 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadTossHoldings(): Promise<TossHoldingsResult> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { status: "hidden" };
  const keys = await readTossCredentials(user.id);
  if (keys === "corrupt") return { status: "error", message: "저장된 토스 키를 읽지 못했습니다. 설정에서 다시 저장해 주세요." };
  if (!keys) return { status: "unconfigured" };
  try {
    let session = await openSession(user.id, keys);
    try {
      return { status: "ready", items: await readHoldings(session) };
    } catch (error) {
      if (!(error instanceof TossHttpError) || error.status !== 401) throw error;
      forgetTossSession(user.id);
      session = await openSession(user.id, keys);
      return { status: "ready", items: await readHoldings(session) };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "account") {
      return { status: "error", message: "종합매매 계좌를 찾지 못했습니다." };
    }
    if (error instanceof Error && error.message === "token") {
      return { status: "error", message: "토스증권 API 키를 확인해 주세요." };
    }
    return { status: "error", message: messageFor(error) };
  }
}

/** 로그인한 회원의 키로 고른 결제일 범위의 배당과 이자 실수령을 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadTossIncomes(range: TossIncomeRange): Promise<TossIncomesResult> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { status: "hidden" };
  const keys = await readTossCredentials(user.id);
  if (keys === "corrupt") return { status: "error", message: "저장된 토스 키를 읽지 못했습니다. 설정에서 다시 저장해 주세요." };
  if (!keys) return { status: "unconfigured" };
  try {
    let session = await openSession(user.id, keys);
    try {
      return { status: "ready", ...(await readIncomePages(session, range)) };
    } catch (error) {
      if (!(error instanceof TossHttpError) || error.status !== 401) throw error;
      forgetTossSession(user.id);
      session = await openSession(user.id, keys);
      return { status: "ready", ...(await readIncomePages(session, range)) };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "account") {
      return { status: "error", message: "종합매매 계좌를 찾지 못했습니다." };
    }
    if (error instanceof Error && error.message === "token") {
      return { status: "error", message: "토스증권 API 키를 확인해 주세요." };
    }
    return { status: "error", message: messageFor(error, "income") };
  }
}

export type TossSessionOpen =
  | { ok: true; session: TossSession }
  | { ok: false; message: string };

/** 회원 키로 토스 세션을 연다. 키 값은 반환하지 않는다. */
export async function openTossSession(userId: string): Promise<TossSessionOpen> {
  const keys = await readTossCredentials(userId);
  if (keys === "corrupt") {
    return { ok: false, message: "저장된 토스 키를 읽지 못했습니다. 설정에서 다시 저장해 주세요." };
  }
  if (!keys) {
    return { ok: false, message: "설정에 토스증권 키를 저장해 주세요. 조건 확인만 모드도 실제 시세를 조회합니다." };
  }
  try {
    return { ok: true, session: await openSession(userId, keys) };
  } catch (error) {
    if (error instanceof Error && error.message === "account") {
      return { ok: false, message: "종합매매 계좌를 찾지 못했습니다." };
    }
    if (error instanceof Error && error.message === "token") {
      return { ok: false, message: "토스증권 API 키를 확인해 주세요." };
    }
    if (error instanceof TossHttpError && error.status === 403) {
      return { ok: false, message: "이 서버 IP가 토스증권 허용 목록에 없습니다." };
    }
    return { ok: false, message: "토스증권에 연결하지 못했습니다." };
  }
}

export async function refreshTossSession(userId: string): Promise<TossSession> {
  forgetTossSession(userId);
  const keys = await readTossCredentials(userId);
  if (!keys || keys === "corrupt") throw new Error("token");
  return openSession(userId, keys);
}

/** 열린 세션으로 토스 API를 호출한다. 반환은 응답 JSON 전체다. 전송 직전 검사는 fetch 바로 앞에서 실행한다. */
export async function tossExchange(
  session: TossSession,
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    account?: boolean;
    beforeSend?: () => void;
  } = {},
): Promise<unknown> {
  options.beforeSend?.();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.token}`,
    Accept: "application/json",
  };
  if (options.account) headers["X-Tossinvest-Account"] = String(session.accountSeq);
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return tossFetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}
