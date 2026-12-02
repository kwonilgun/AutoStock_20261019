import dgram from "node:dgram";
import os from "node:os";
import { kbNextKey, parseKbDomesticHoldings, parseKbOverseasHoldings } from "@/lib/kb/parse";
import { readKbCredentials } from "@/lib/server/kb-keys";
import { getCurrentUser } from "@/lib/server/session";
import type { TossHolding } from "@/lib/toss/parse";

const BASE_URL = "https://developer.kbsec.com:32484";
const PAGE_CAP = 20;
const CALL_GAP_MS = 300;
const OK_PROCESS = new Set(["", "0024", "2149"]);

export type KbHoldingsResult =
  | { status: "ready"; items: TossHolding[]; notice: string | null }
  | { status: "unconfigured" }
  | { status: "hidden" }
  | { status: "error"; message: string };

type Keys = { appKey: string; appSecret: string };
type Session = { token: string; expiresAt: number };
type Endpoint = { ip: string; mac: string };

const sessions = new Map<string, Session>();
let endpointCache: Endpoint | null = null;

export function forgetKbSession(userId: string) {
  sessions.delete(userId);
}

class KbHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
  ) {
    super("kb");
  }
}

function headerOf(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  const header = (payload as { dataHeader?: unknown }).dataHeader;
  return header && typeof header === "object" ? (header as Record<string, unknown>) : {};
}

function bodyOf(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  const body = (payload as { dataBody?: unknown }).dataBody;
  if (body && typeof body === "object") return body as Record<string, unknown>;
  return payload as Record<string, unknown>;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function errorCode(payload: unknown): string {
  const header = headerOf(payload);
  return textOf(header.processCode) || textOf(header.resultCode) || textOf(bodyOf(payload).o_clsf);
}

function errorDetail(payload: unknown): string {
  const header = headerOf(payload);
  const body = bodyOf(payload);
  return textOf(header.processMessage) || textOf(header.resultMessage) || textOf(body.o_msg) || textOf(body.msg);
}

function messageFor(error: unknown, market: "domestic" | "overseas" | "both" = "both"): string {
  const failed =
    market === "domestic"
      ? "KB증권 국내 보유 종목을 가져오지 못했습니다."
      : market === "overseas"
        ? "KB증권 해외 보유 종목을 가져오지 못했습니다."
        : "KB증권 보유 종목을 가져오지 못했습니다.";
  if (error instanceof KbHttpError) {
    if (error.status === 401 || error.code === "I446" || error.code === "T045" || error.code === "I613") {
      return "KB증권 API 키를 확인해 주세요.";
    }
    if (error.status === 429 || error.code === "I435" || error.code === "E041" || error.code === "E042") {
      return "KB증권 호출 한도에 걸렸습니다. 잠시 후 다시 열어 주세요.";
    }
    if (/IP|MAC|맥|단말|주소/.test(error.detail)) return "이 서버 주소가 KB증권 인증과 맞지 않습니다. 잠시 후 다시 열어 주세요.";
    if (/계좌/.test(error.detail)) return "KB증권 계좌 권한을 확인해 주세요.";
    return failed;
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "KB증권 응답이 지연되었습니다.";
  }
  if (error instanceof Error && error.message === "보유 응답 형식이 아닙니다.") {
    return "KB증권 보유 종목을 읽지 못했습니다.";
  }
  if (error instanceof Error && error.message === "network") {
    return "이 서버의 네트워크 주소를 확인하지 못했습니다.";
  }
  return "KB증권에 연결하지 못했습니다.";
}

function tokenRejected(error: unknown): boolean {
  return error instanceof KbHttpError && error.status === 401;
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, CALL_GAP_MS));
}

function macOf(address: string): string {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== "IPv4" || entry.address !== address) continue;
      if (!entry.mac || entry.mac === "00:00:00:00:00:00") continue;
      return entry.mac.replace(/:/g, "-").toUpperCase();
    }
  }
  return "";
}

function routeAddress(): Promise<string> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const finish = (address: string) => {
      socket.close();
      resolve(address);
    };
    const timer = setTimeout(() => finish(""), 300);
    socket.once("error", () => {
      clearTimeout(timer);
      finish("");
    });
    socket.connect(80, "8.8.8.8", () => {
      clearTimeout(timer);
      const address = socket.address();
      finish(typeof address === "object" ? address.address : "");
    });
  });
}

async function networkEndpoint(): Promise<Endpoint> {
  if (endpointCache) return endpointCache;
  const routed = await routeAddress();
  const mac = routed ? macOf(routed) : "";
  if (routed && mac) {
    endpointCache = { ip: routed, mac };
    return endpointCache;
  }
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== "IPv4" || !entry.address) continue;
      if (!entry.mac || entry.mac === "00:00:00:00:00:00") continue;
      endpointCache = { ip: entry.address, mac: entry.mac.replace(/:/g, "-").toUpperCase() };
      return endpointCache;
    }
  }
  throw new Error("network");
}

function assertProcess(payload: unknown) {
  const header = headerOf(payload);
  const result = textOf(header.resultCode);
  const process = textOf(header.processCode);
  if (!result && !process) return;
  if (result === "200" && OK_PROCESS.has(process)) return;
  if (!result && OK_PROCESS.has(process)) return;
  throw new KbHttpError(200, process || result, errorDetail(payload));
}

async function kbFetch(path: string, dataBody: Record<string, string>, token?: string): Promise<unknown> {
  const endpoint = await networkEndpoint();
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ dataHeader: { ipAddr: endpoint.ip, macAddr: endpoint.mac }, dataBody }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new KbHttpError(response.status, errorCode(payload), errorDetail(payload));
  assertProcess(payload);
  return payload;
}

async function accessToken(keys: Keys): Promise<{ token: string; expiresAt: number }> {
  const payload = await kbFetch("/oauth2/token", { grantType: "client_credentials", appKey: keys.appKey, appSecret: keys.appSecret });
  const body = bodyOf(payload);
  const token = textOf(body.access_token);
  if (!token) throw new Error("token");
  const seconds = Number(body.expires_in);
  const lifetime = Number.isFinite(seconds) && seconds > 120 ? seconds : 86_400;
  return { token, expiresAt: Date.now() + (lifetime - 60) * 1000 };
}

async function openSession(userId: string, keys: Keys): Promise<Session> {
  const cached = sessions.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const issued = await accessToken(keys);
  const session = { token: issued.token, expiresAt: issued.expiresAt };
  sessions.set(userId, session);
  return session;
}

async function readDomestic(token: string): Promise<{ items: TossHolding[]; truncated: boolean }> {
  const payload = await kbFetch("/api/v1/ssqm2952", { excg_mktpr_ccd: "A" }, token);
  const body = bodyOf(payload);
  const items = parseKbDomesticHoldings(payload);
  const total = Number(textOf(body.tl_data_cnt));
  const page = Array.isArray(body.Record1) ? body.Record1.length : items.length;
  return { items, truncated: Number.isFinite(total) && total > page };
}

async function readOverseas(token: string): Promise<{ items: TossHolding[]; truncated: boolean }> {
  const items: TossHolding[] = [];
  let next = "";
  let truncated = false;
  for (let page = 0; page < PAGE_CAP; page += 1) {
    if (page > 0) await pause();
    const payload = await kbFetch(
      "/api/v1/spqm2226",
      {
        std_crncy_f: "1",
        exch_r_aplc_f: "1",
        fee_clsf: "1",
        cn_f: next ? "1" : "",
        nxt_key: next,
        mktpr_aplc_clsf: "",
      },
      token,
    );
    items.push(...parseKbOverseasHoldings(payload));
    const upcoming = kbNextKey(payload);
    if (!upcoming || upcoming === next || page === PAGE_CAP - 1) {
      truncated = Boolean(upcoming);
      break;
    }
    next = upcoming;
  }
  return { items, truncated };
}

async function readMarkets(token: string): Promise<{ items: TossHolding[]; notice: string | null }> {
  const notices: string[] = [];
  let domestic: TossHolding[] = [];
  let overseas: TossHolding[] = [];
  let domesticFailed = false;
  let overseasFailed = false;
  try {
    const page = await readDomestic(token);
    domestic = page.items;
    if (page.truncated) notices.push("KB증권 국내 보유 일부만 가져왔습니다.");
  } catch (error) {
    if (tokenRejected(error)) throw error;
    domesticFailed = true;
    notices.push(messageFor(error, "domestic"));
  }
  await pause();
  try {
    const page = await readOverseas(token);
    overseas = page.items;
    if (page.truncated) notices.push("KB증권 해외 보유 일부만 가져왔습니다.");
  } catch (error) {
    if (tokenRejected(error)) throw error;
    overseasFailed = true;
    notices.push(messageFor(error, "overseas"));
  }
  const notice = [...new Set(notices)].join(" ");
  if (domesticFailed && overseasFailed) throw new Error(notice);
  return { items: [...domestic, ...overseas], notice: notice || null };
}

/** 로그인한 회원이 설정에 저장한 키로 실전 보유 종목을 읽는다. 키는 반환하지 않는다. */
export async function loadKbHoldings(): Promise<KbHoldingsResult> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { status: "hidden" };
  const keys = await readKbCredentials(user.id);
  if (keys === "corrupt") return { status: "error", message: "저장된 KB증권 키를 읽지 못했습니다. 설정에서 다시 저장해 주세요." };
  if (!keys) return { status: "unconfigured" };
  try {
    let session = await openSession(user.id, keys);
    try {
      const read = await readMarkets(session.token);
      return { status: "ready", ...read };
    } catch (error) {
      if (!tokenRejected(error)) throw error;
      forgetKbSession(user.id);
      session = await openSession(user.id, keys);
      const read = await readMarkets(session.token);
      return { status: "ready", ...read };
    }
  } catch (error) {
    if (error instanceof Error && error.message === "token") {
      return { status: "error", message: "KB증권 API 키를 확인해 주세요." };
    }
    if (error instanceof Error && error.message.startsWith("KB증권")) {
      return { status: "error", message: error.message };
    }
    return { status: "error", message: messageFor(error) };
  }
}
