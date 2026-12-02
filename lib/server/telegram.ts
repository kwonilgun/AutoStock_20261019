import { closeSync, mkdirSync, openSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "@/lib/db";
import { isBareTelegramStart, telegramStartCode } from "@/lib/engine/gap-alert";
import { cleanTelegramToken } from "@/lib/telegram-token";
import { hashTelegramToken } from "@/lib/server/telegram-hash";

const LINKED_TEXT = [
  "에그발란스 알림을 연결했습니다.",
  "평일에 설정한 오전·오후 시각이 되면 바로 보내고, 30분 안에 주식·채권·자산·현금이 설정에서 정한 괴리 범위를 벗어나면 이 채팅으로 보냅니다.",
  "주말과 공휴일에는 쉬고, 벗어난 묶음이 없으면 메시지를 보내지 않습니다.",
].join("\n");

const UNLINKED_TEXT = "설정에서 텔레그램 연결을 누른 뒤, 여기로 돌아와 시작을 다시 눌러 주세요.";

export const TELEGRAM_LINK_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 30 * 60 * 1000;
const POLL_LOCK_MS = 60 * 1000;

type TelegramChat = { id: number; type?: string };
type TelegramUpdate = {
  update_id: number;
  message?: { text?: string; date?: number; chat?: TelegramChat };
};

type StartMessage = { chatId: string; text: string; date: number };

export type TelegramLinkRow = {
  id: string;
  telegramChatId: string | null;
  telegramLinkCode: string | null;
  telegramLinkExpires: Date | null;
};

export type TelegramLinkMatch = { kind: "link"; userId: string } | { kind: "unlinked" } | { kind: "ignore" };

type BotPoll = { running: boolean; gen: number; token: string; chain: Promise<void>; until: number };
type Registry = { boot: number; bots: Map<string, BotPoll> };

const globalPoll = globalThis as unknown as { __eggTelegramPolls?: Registry };

function registry(): Registry {
  const current = globalPoll.__eggTelegramPolls;
  if (current?.bots) return current;
  const next: Registry = { boot: current?.boot ?? 0, bots: new Map() };
  globalPoll.__eggTelegramPolls = next;
  return next;
}

registry().boot += 1;
const bootGen = registry().boot;
for (const state of registry().bots.values()) state.running = false;

function botPoll(hash: string): BotPoll {
  const bots = registry().bots;
  let state = bots.get(hash);
  if (!state) {
    state = { running: false, gen: 0, token: "", chain: Promise.resolve(), until: 0 };
    bots.set(hash, state);
  }
  return state;
}

async function telegramCall<T>(token: string, method: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as { ok?: boolean; description?: string; result?: T };
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.description || "텔레그램 요청이 거절되었습니다.");
  }
  return payload.result as T;
}

export async function telegramUsername(token: string): Promise<string> {
  const me = await telegramCall<{ username?: string }>(token, "getMe", {});
  const username = me.username?.trim();
  if (!username) throw new Error("봇 사용자 이름이 없습니다.");
  return username;
}

function seoulStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

async function telegramRecipient(chatId: string, known?: string): Promise<string> {
  const named = known?.trim();
  if (named) return named;
  try {
    const user = await prisma.user.findFirst({
      where: { telegramChatId: chatId },
      select: { email: true },
    });
    if (user?.email) return user.email;
  } catch (error) {
    const message = error instanceof Error ? error.message : "fail";
    console.error(`[telegram] recipient lookup chat=${chatId} ${message}`);
  }
  return "";
}

export async function sendTelegram(token: string, chatId: string, text: string, recipient?: string): Promise<void> {
  await telegramCall(token, "sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  });
  const who = await telegramRecipient(chatId, recipient);
  const target = who ? `${who} chat=${chatId}` : `chat=${chatId}`;
  console.log(`[telegram] sent ${target} ${seoulStamp()}`);
}

export function makeLinkCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

/**
 * 이 봇을 기다리는 회원 중, 시작 메시지가 가리키는 계정을 고른다.
 * 같은 채팅이 이미 연결돼 있으면 다시 답하지 않는다.
 */
export function matchTelegramStart(rows: TelegramLinkRow[], start: StartMessage): TelegramLinkMatch {
  const linkedChat = rows.some((row) => row.telegramChatId === start.chatId);
  const code = telegramStartCode(start.text);
  if (!code) return linkedChat && isBareTelegramStart(start.text) ? { kind: "ignore" } : { kind: "unlinked" };
  const user = rows.find((row) => row.telegramLinkCode === code);
  if (!user || !user.telegramLinkExpires) return linkedChat ? { kind: "ignore" } : { kind: "unlinked" };
  if (user.telegramChatId) return { kind: "ignore" };
  const startedAt = user.telegramLinkExpires.getTime() - TELEGRAM_LINK_MS;
  if (start.date * 1000 < startedAt - 5000) return { kind: "ignore" };
  return { kind: "link", userId: user.id };
}

/** 계정 삭제나 토큰 교체 때 이 회원의 폴러와 커서를 치운다. 다른 회원이 같은 봇을 쓰면 그 줄은 남긴다. */
export async function dropTelegramRuntime(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { telegramBotHash: true },
  });
  await prisma.telegramCursor.deleteMany({ where: { id: userId } });
  const hash = user?.telegramBotHash;
  if (!hash) return;
  const others = await prisma.user.count({
    where: { telegramBotHash: hash, NOT: { id: userId }, telegramBotCipher: { not: "" } },
  });
  if (others > 0) return;
  retireTelegramPoller(hash);
  await prisma.telegramCursor.deleteMany({ where: { id: hash } });
}

function retireTelegramPoller(hash: string): void {
  const state = registry().bots.get(hash);
  if (!state) return;
  state.gen += 1;
  state.running = false;
  state.token = "";
  state.until = 0;
}

function pollLockPath(hash: string): string {
  const dir = join(tmpdir(), "eggbalance-telegram");
  mkdirSync(dir, { recursive: true });
  return join(dir, `${hash}.lock`);
}

/** 서버 번들이 둘로 나뉘어도 getUpdates는 봇당 하나만 나간다. */
function acquirePollLock(hash: string): boolean {
  const path = pollLockPath(hash);
  const claim = () => {
    closeSync(openSync(path, "wx"));
  };
  try {
    claim();
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code !== "EEXIST") throw error;
    try {
      if (Date.now() - statSync(path).mtimeMs < POLL_LOCK_MS) return false;
      unlinkSync(path);
    } catch {
      return false;
    }
    try {
      claim();
      return true;
    } catch {
      return false;
    }
  }
}

function releasePollLock(hash: string): void {
  try {
    unlinkSync(pollLockPath(hash));
  } catch {
    /* 이미 없거나 다른 폴러가 갱신했다 */
  }
}

/** 이 봇에 쌓인 시작 메시지를 회원별 연결 코드와 맞춘다. 잠금을 못 얻으면 조회하지 않는다. */
export function consumeTelegramLinks(token: string, timeout = 0): Promise<boolean> {
  const clean = cleanTelegramToken(token);
  if (!clean) return Promise.resolve(false);
  const state = botPoll(hashTelegramToken(clean));
  const job = state.chain.then(() => readTelegramLinks(clean, timeout));
  state.chain = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}

async function readTelegramLinks(token: string, timeout: number): Promise<boolean> {
  const hash = hashTelegramToken(token);
  if (!acquirePollLock(hash)) return false;
  try {
    await readTelegramLinksLocked(token, hash, timeout);
    return true;
  } finally {
    releasePollLock(hash);
  }
}

async function readTelegramLinksLocked(token: string, hash: string, timeout: number): Promise<void> {
  const cursor = await prisma.telegramCursor.upsert({
    where: { id: hash },
    create: { id: hash, updateId: 0 },
    update: {},
  });
  let offset = cursor.updateId;
  const starts: StartMessage[] = [];
  for (let page = 0; page < 5; page += 1) {
    const updates = await telegramCall<TelegramUpdate[]>(token, "getUpdates", {
      offset,
      timeout,
      limit: 100,
      allowed_updates: ["message"],
    });
    if (updates.length === 0) break;
    for (const update of updates) {
      if (update.update_id >= offset) offset = update.update_id + 1;
      const chat = update.message?.chat;
      const text = update.message?.text ?? "";
      const date = update.message?.date;
      if (!chat || chat.type !== "private" || typeof date !== "number") continue;
      if (!isBareTelegramStart(text) && !telegramStartCode(text)) continue;
      starts.push({ chatId: String(chat.id), text, date });
    }
    await prisma.telegramCursor.update({ where: { id: hash }, data: { updateId: offset } });
    if (updates.length < 100) break;
  }
  for (const start of starts) await applyStart(hash, token, start);
}

async function applyStart(hash: string, token: string, start: StartMessage): Promise<void> {
  const rows = await prisma.user.findMany({
    where: { telegramBotHash: hash },
    select: { id: true, email: true, telegramChatId: true, telegramLinkCode: true, telegramLinkExpires: true },
  });
  const matched = matchTelegramStart(rows, start);
  if (matched.kind === "ignore") return;
  if (matched.kind === "unlinked") {
    await sendTelegram(token, start.chatId, UNLINKED_TEXT);
    return;
  }
  const user = rows.find((row) => row.id === matched.userId);
  await sendTelegram(token, start.chatId, LINKED_TEXT, user?.email ?? matched.userId);
  await prisma.$transaction([
    prisma.user.updateMany({
      where: { telegramBotHash: hash, telegramChatId: start.chatId, NOT: { id: matched.userId } },
      data: { telegramChatId: null },
    }),
    prisma.user.update({
      where: { id: matched.userId },
      data: { telegramChatId: start.chatId, telegramLinkCode: null, telegramLinkExpires: null },
    }),
  ]);
  console.log(`[telegram] linked ${user?.email ?? matched.userId}`);
}

/** 이 봇으로 연결을 기다리는 회원이 있는 동안 시작 메시지를 본다. 봇마다 폴러는 하나다. */
export function ensureTelegramPoller(token: string): void {
  const clean = cleanTelegramToken(token);
  if (!clean) return;
  const hash = hashTelegramToken(clean);
  const state = botPoll(hash);
  const until = Date.now() + POLL_MS;
  if (state.running && state.token === clean) {
    if (until > state.until) state.until = until;
    return;
  }
  state.gen += 1;
  state.token = clean;
  state.running = true;
  state.until = until;
  const gen = state.gen;
  void watchTelegramLinks(hash, clean, gen).finally(() => {
    const current = botPoll(hash);
    if (current.gen === gen) current.running = false;
  });
}

async function watchTelegramLinks(hash: string, token: string, gen: number): Promise<void> {
  await telegramCall(token, "deleteWebhook", { drop_pending_updates: false }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`[telegram] webhook clear failed ${message}`);
  });
  while (Date.now() < botPoll(hash).until && registry().boot === bootGen && botPoll(hash).gen === gen) {
    const pending = await prisma.user.findFirst({
      where: { telegramBotHash: hash, telegramLinkCode: { not: null }, telegramChatId: null },
      select: { id: true },
    });
    if (!pending || registry().boot !== bootGen || botPoll(hash).gen !== gen) return;
    try {
      const polled = await consumeTelegramLinks(token, 20);
      if (!polled) await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      if (message.includes("terminated by other getUpdates")) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        continue;
      }
      console.error(`[telegram] poll ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}
