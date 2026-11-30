import { prisma } from "@/lib/db";
import { isBareTelegramStart, telegramStartCode } from "@/lib/engine/gap-alert";
import { cleanTelegramToken } from "@/lib/telegram-token";

const LINKED_TEXT = [
  "에그발란스 알림을 연결했습니다.",
  "평일 오전 8시와 오후 2시에, 주식·채권·자산·현금이 설정에서 정한 괴리 범위를 벗어나면 이 채팅으로 보냅니다.",
  "주말과 공휴일에는 쉬고, 벗어난 묶음이 없으면 메시지를 보내지 않습니다.",
].join("\n");

const UNLINKED_TEXT = "설정에서 텔레그램 연결을 누른 뒤, 여기로 돌아와 시작을 다시 눌러 주세요.";

export const TELEGRAM_LINK_MS = 24 * 60 * 60 * 1000;
const POLL_MS = 30 * 60 * 1000;

type TelegramChat = { id: number; type?: string };
type TelegramUpdate = {
  update_id: number;
  message?: { text?: string; date?: number; chat?: TelegramChat };
};

type UserPoll = { running: boolean; gen: number; token: string; chain: Promise<void> };
type Registry = { boot: number; users: Map<string, UserPoll> };

const globalPoll = globalThis as unknown as { __eggTelegramPolls?: Registry };

function registry(): Registry {
  if (!globalPoll.__eggTelegramPolls) {
    globalPoll.__eggTelegramPolls = { boot: 0, users: new Map() };
  }
  return globalPoll.__eggTelegramPolls;
}

registry().boot += 1;
const bootGen = registry().boot;
for (const state of registry().users.values()) state.running = false;

function userPoll(userId: string): UserPoll {
  const users = registry().users;
  let state = users.get(userId);
  if (!state) {
    state = { running: false, gen: 0, token: "", chain: Promise.resolve() };
    users.set(userId, state);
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

export async function sendTelegram(token: string, chatId: string, text: string): Promise<void> {
  await telegramCall(token, "sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  });
}

export function makeLinkCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

/** 계정 삭제나 토큰 교체 때 폴러와 업데이트 커서를 치운다. */
export async function dropTelegramRuntime(userId: string): Promise<void> {
  retireTelegramPoller(userId);
  await prisma.telegramCursor.deleteMany({ where: { id: userId } });
}

function retireTelegramPoller(userId: string): void {
  const state = registry().users.get(userId);
  if (!state) return;
  state.gen += 1;
  state.running = false;
  state.token = "";
}

/** 이 회원의 봇에 쌓인 시작 메시지를 코드와 맞춘다. */
export function consumeTelegramLinks(userId: string, token: string, timeout = 0): Promise<void> {
  const state = userPoll(userId);
  const job = state.chain.then(() => readTelegramLinks(userId, token, timeout));
  state.chain = job.catch(() => undefined);
  return job;
}

async function readTelegramLinks(userId: string, token: string, timeout: number): Promise<void> {
  const cursor = await prisma.telegramCursor.upsert({
    where: { id: userId },
    create: { id: userId, updateId: 0 },
    update: {},
  });
  let offset = cursor.updateId;
  let latest: { chatId: string; text: string; date: number } | null = null;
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
      latest = { chatId: String(chat.id), text, date };
    }
    await prisma.telegramCursor.update({ where: { id: userId }, data: { updateId: offset } });
    if (updates.length < 100) break;
  }
  if (latest) await applyStart(userId, token, latest);
}

async function applyStart(
  userId: string,
  token: string,
  start: { chatId: string; text: string; date: number },
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.telegramChatId || !user.telegramLinkCode || !user.telegramLinkExpires) return;
  const startedAt = user.telegramLinkExpires.getTime() - TELEGRAM_LINK_MS;
  if (start.date * 1000 < startedAt - 5000) return;
  const code = telegramStartCode(start.text);
  if (code !== user.telegramLinkCode) {
    await sendTelegram(token, start.chatId, UNLINKED_TEXT);
    return;
  }
  await sendTelegram(token, start.chatId, LINKED_TEXT);
  await prisma.user.update({
    where: { id: user.id },
    data: { telegramChatId: start.chatId, telegramLinkCode: null, telegramLinkExpires: null },
  });
  console.log(`[telegram] linked ${user.email}`);
}

/** 이 회원이 연결을 기다리는 동안 그 봇의 시작 메시지를 본다. */
export function ensureTelegramPoller(userId: string, token: string): void {
  const clean = cleanTelegramToken(token);
  if (!clean) return;
  const state = userPoll(userId);
  if (state.running && state.token === clean) return;
  state.gen += 1;
  state.token = clean;
  state.running = true;
  const gen = state.gen;
  void watchTelegramLinks(userId, clean, gen).finally(() => {
    const current = userPoll(userId);
    if (current.gen === gen) current.running = false;
  });
}

async function watchTelegramLinks(userId: string, token: string, gen: number): Promise<void> {
  await telegramCall(token, "deleteWebhook", { drop_pending_updates: false }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`[telegram] webhook clear failed ${message}`);
  });
  const deadline = Date.now() + POLL_MS;
  while (Date.now() < deadline && registry().boot === bootGen && userPoll(userId).gen === gen) {
    const pending = await prisma.user.findFirst({
      where: { id: userId, telegramLinkCode: { not: null }, telegramChatId: null },
      select: { id: true },
    });
    if (!pending || registry().boot !== bootGen || userPoll(userId).gen !== gen) return;
    try {
      await consumeTelegramLinks(userId, token, 20);
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      console.error(`[telegram] poll ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

