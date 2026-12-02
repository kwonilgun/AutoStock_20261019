import { getCurrentUser } from "@/lib/server/session";
import { readKisCredentials } from "@/lib/server/kis-keys";
import { kisContext, kisHasNext, parseKisDomesticHoldings, parseKisOverseasHoldings } from "@/lib/kis/parse";
import type { TossHolding } from "@/lib/toss/parse";

const BASE_URL = "https://openapi.koreainvestment.com:9443";
const PAGE_CAP = 20;
const CALL_GAP_MS = 300;

export type KisHoldingsResult =
  | { status: "ready"; items: TossHolding[]; notice: string | null }
  | { status: "unconfigured" }
  | { status: "hidden" }
  | { status: "error"; message: string };

type Account = { appKey: string; appSecret: string; accountNo: string; productCode: string };
type Session = { token: string; expiresAt: number; appKey: string; appSecret: string };

const sessions = new Map<string, Session>();

export function forgetKisSession(userId: string) {
  sessions.delete(userId);
}

class KisHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
  ) {
    super("kis");
  }
}

function errorCode(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as { error_code?: unknown; msg_cd?: unknown };
  if (typeof record.error_code === "string") return record.error_code;
  if (typeof record.msg_cd === "string") return record.msg_cd;
  return "";
}

function errorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as { error_description?: unknown; msg1?: unknown };
  if (typeof record.error_description === "string") return record.error_description;
  if (typeof record.msg1 === "string") return record.msg1;
  return "";
}

function messageFor(error: unknown, market: "domestic" | "overseas" | "both" = "both"): string {
  const failed =
    market === "domestic"
      ? "한국투자증권 국내 보유 종목을 가져오지 못했습니다."
      : market === "overseas"
        ? "한국투자증권 해외 보유 종목을 가져오지 못했습니다."
        : "한국투자증권 보유 종목을 가져오지 못했습니다.";
  if (error instanceof KisHttpError) {
    if (error.status === 401 || error.code === "EGW00103" || error.code === "EGW00105" || error.code === "EGW00121" || error.code === "EGW00123") {
      return "한국투자증권 API 키를 확인해 주세요.";
    }
    if (error.code === "EGW00133") return "한국투자증권 접근 토큰을 잠시 뒤에 다시 받아 주세요.";
    if (error.status === 403 || /IP|단말/.test(error.detail)) return "이 서버 IP가 한국투자증권 허용 목록에 없습니다.";
    if (error.status === 429 || error.code === "EGW00201") return "한국투자증권 호출 한도에 걸렸습니다. 잠시 후 다시 열어 주세요.";
    if (/계좌/.test(error.detail)) return "한국투자증권 계좌번호를 확인해 주세요.";
    return failed;
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "한국투자증권 응답이 지연되었습니다.";
  }
  if (error instanceof Error && error.message === "보유 응답 형식이 아닙니다.") {
    return "한국투자증권 보유 종목을 읽지 못했습니다.";
  }
  return "한국투자증권에 연결하지 못했습니다.";
}

function tokenRejected(error: unknown): boolean {
  return error instanceof KisHttpError && (error.status === 401 || error.code === "EGW00121" || error.code === "EGW00123");
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, CALL_GAP_MS));
}

async function kisFetch(path: string, init: RequestInit): Promise<{ body: unknown; trCont: string }> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new KisHttpError(response.status, errorCode(body), errorDetail(body));
  return { body, trCont: response.headers.get("tr_cont") ?? "" };
}

function assertOk(body: unknown) {
  if (!body || typeof body !== "object") throw new Error("보유 응답 형식이 아닙니다.");
  const record = body as { rt_cd?: unknown; msg_cd?: unknown; msg1?: unknown };
  if (record.rt_cd == null) return;
  if (record.rt_cd === "0") return;
  const code = typeof record.msg_cd === "string" ? record.msg_cd : "";
  const detail = typeof record.msg1 === "string" ? record.msg1 : "";
  throw new KisHttpError(200, code, detail);
}

async function accessToken(appKey: string, appSecret: string): Promise<{ token: string; expiresAt: number }> {
  const { body } = await kisFetch("/oauth2/tokenP", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", appkey: appKey, appsecret: appSecret }),
  });
  const token = body && typeof body === "object" ? (body as { access_token?: unknown }).access_token : "";
  const expiresIn = body && typeof body === "object" ? (body as { expires_in?: unknown }).expires_in : 0;
  if (typeof token !== "string" || !token) {
    const code = errorCode(body);
    if (code || errorDetail(body)) throw new KisHttpError(200, code, errorDetail(body));
    throw new Error("token");
  }
  const seconds = typeof expiresIn === "number" ? expiresIn : Number(expiresIn);
  const lifetime = Number.isFinite(seconds) && seconds > 120 ? seconds : 86_400;
  return { token, expiresAt: Date.now() + (lifetime - 60) * 1000 };
}

async function openSession(userId: string, keys: Account): Promise<Session> {
  const cached = sessions.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const issued = await accessToken(keys.appKey, keys.appSecret);
  const session = { token: issued.token, expiresAt: issued.expiresAt, appKey: keys.appKey, appSecret: keys.appSecret };
  sessions.set(userId, session);
  return session;
}

function requestHeaders(session: Session, trId: string, trCont: string): HeadersInit {
  return {
    "Content-Type": "application/json; charset=utf-8",
    Accept: "application/json",
    authorization: `Bearer ${session.token}`,
    appkey: session.appKey,
    appsecret: session.appSecret,
    tr_id: trId,
    custtype: "P",
    tr_cont: trCont,
  };
}

async function readPages(
  session: Session,
  path: string,
  trId: string,
  params: Record<string, string>,
  fkKey: string,
  nkKey: string,
  parse: (payload: unknown) => TossHolding[],
): Promise<{ items: TossHolding[]; truncated: boolean }> {
  const items: TossHolding[] = [];
  let fk = "";
  let nk = "";
  let trCont = "";
  let truncated = false;
  for (let page = 0; page < PAGE_CAP; page += 1) {
    if (page > 0) await pause();
    const query = new URLSearchParams({ ...params, [fkKey]: fk, [nkKey]: nk });
    const payload = await kisFetch(`${path}?${query}`, { headers: requestHeaders(session, trId, trCont) });
    assertOk(payload.body);
    items.push(...parse(payload.body));
    if (!kisHasNext(payload.trCont)) break;
    const next = kisContext(payload.body, fkKey.toLowerCase(), nkKey.toLowerCase());
    if ((!next.fk && !next.nk) || (next.fk === fk && next.nk === nk) || page === PAGE_CAP - 1) {
      truncated = true;
      break;
    }
    fk = next.fk;
    nk = next.nk;
    trCont = "N";
  }
  return { items, truncated };
}

async function readMarkets(session: Session, account: Account): Promise<{ items: TossHolding[]; notice: string | null }> {
  const notices: string[] = [];
  let domestic: TossHolding[] = [];
  let overseas: TossHolding[] = [];
  let domesticFailed = false;
  let overseasFailed = false;
  const base = { CANO: account.accountNo, ACNT_PRDT_CD: account.productCode };
  try {
    const page = await readPages(
      session,
      "/uapi/domestic-stock/v1/trading/inquire-balance",
      "TTTC8434R",
      {
        ...base,
        AFHR_FLPR_YN: "N",
        OFL_YN: "",
        INQR_DVSN: "02",
        UNPR_DVSN: "01",
        FUND_STTL_ICLD_YN: "N",
        FNCG_AMT_AUTO_RDPT_YN: "N",
        PRCS_DVSN: "00",
      },
      "CTX_AREA_FK100",
      "CTX_AREA_NK100",
      parseKisDomesticHoldings,
    );
    domestic = page.items;
    if (page.truncated) notices.push("한국투자증권 국내 보유 일부만 가져왔습니다.");
  } catch (error) {
    if (tokenRejected(error)) throw error;
    domesticFailed = true;
    notices.push(messageFor(error, "domestic"));
  }
  await pause();
  try {
    // 실전에서 NASD는 미국 전체다. 뉴욕·아멕스를 따로 부르면 같은 종목이 두 번 들어온다.
    const page = await readPages(
      session,
      "/uapi/overseas-stock/v1/trading/inquire-balance",
      "TTTS3012R",
      { ...base, OVRS_EXCG_CD: "NASD", TR_CRCY_CD: "USD" },
      "CTX_AREA_FK200",
      "CTX_AREA_NK200",
      parseKisOverseasHoldings,
    );
    overseas = page.items;
    if (page.truncated) notices.push("한국투자증권 해외 보유 일부만 가져왔습니다.");
  } catch (error) {
    if (tokenRejected(error)) throw error;
    overseasFailed = true;
    notices.push(messageFor(error, "overseas"));
  }
  const notice = [...new Set(notices)].join(" ");
  if (domesticFailed && overseasFailed) throw new Error(notice);
  return { items: [...domestic, ...overseas], notice: notice || null };
}

/** 로그인한 회원이 설정에 저장한 키로 실전 보유 종목을 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadKisHoldings(): Promise<KisHoldingsResult> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { status: "hidden" };
  const keys = await readKisCredentials(user.id);
  if (keys === "corrupt") return { status: "error", message: "저장된 한국투자증권 키를 읽지 못했습니다. 설정에서 다시 저장해 주세요." };
  if (!keys) return { status: "unconfigured" };
  try {
    let session = await openSession(user.id, keys);
    try {
      const read = await readMarkets(session, keys);
      return { status: "ready", ...read };
    } catch (error) {
      if (!tokenRejected(error)) throw error;
      forgetKisSession(user.id);
      session = await openSession(user.id, keys);
      const read = await readMarkets(session, keys);
      return { status: "ready", ...read };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "token") {
      return { status: "error", message: "한국투자증권 API 키를 확인해 주세요." };
    }
    if (error instanceof Error && error.message !== "kis" && !(error instanceof KisHttpError) && !error.message.startsWith("한국투자증권")) {
      return { status: "error", message: messageFor(error) };
    }
    if (error instanceof Error && error.message.startsWith("한국투자증권")) {
      return { status: "error", message: error.message };
    }
    return { status: "error", message: messageFor(error) };
  }
}
