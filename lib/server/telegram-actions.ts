"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import {
  ALERT_WINDOW_MINUTES,
  alertTimeProblem,
  alertTimes,
  formatAlertClock,
  formatAlertClockLabel,
  gapAlertBand,
  parseAlertClock,
  parseGapBandInput,
} from "@/lib/engine/gap-alert";
import { cleanTelegramToken } from "@/lib/telegram-token";
import { sendCurrentGap } from "@/lib/server/gap-alert-run";
import { SecretBoxError } from "@/lib/server/secret-box";
import { getCurrentUser } from "@/lib/server/session";
import { clearTelegramBot, persistTelegramBot, readUserTelegramToken } from "@/lib/server/telegram-bot";
import { TELEGRAM_LINK_MS, consumeTelegramLinks, ensureTelegramPoller, makeLinkCode, telegramUsername } from "@/lib/server/telegram";

async function memberId(): Promise<string | null> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return null;
  return user.id;
}

export async function readTelegramLink(userId: string): Promise<{
  linked: boolean;
  botReady: boolean;
  botLast4: string;
  botId: string;
  over: number;
  under: number;
  morning: string;
  afternoon: string;
}> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      telegramChatId: true,
      telegramLinkCode: true,
      telegramBotCipher: true,
      telegramBotLast4: true,
      telegramBotId: true,
      telegramGapOver: true,
      telegramGapUnder: true,
      telegramMorning: true,
      telegramAfternoon: true,
    },
  });
  if (user?.telegramLinkCode && !user.telegramChatId && user.telegramBotCipher) {
    const token = await readUserTelegramToken(userId);
    if (token) ensureTelegramPoller(token);
  }
  const band = gapAlertBand(user?.telegramGapOver, user?.telegramGapUnder);
  const times = alertTimes(user?.telegramMorning, user?.telegramAfternoon);
  return {
    linked: Boolean(user?.telegramChatId),
    botReady: Boolean(user?.telegramBotCipher),
    botLast4: user?.telegramBotLast4 ?? "",
    botId: user?.telegramBotId ?? "",
    over: band.over,
    under: band.under,
    morning: formatAlertClock(times.morning),
    afternoon: formatAlertClock(times.afternoon),
  };
}

export async function saveTelegramBotToken(
  raw: string,
): Promise<{ ok: true; message: string; last4: string; botId: string; linked: boolean } | { ok: false; message: string }> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인한 회원만 저장할 수 있습니다." };
  const token = cleanTelegramToken(raw);
  if (!token) return { ok: false, message: "BotFather 토큰 형식이 아닙니다. 숫자, 콜론, 암호 순서로 붙여 넣으세요." };
  try {
    await telegramUsername(token);
    const saved = await persistTelegramBot(userId, token);
    const row = await prisma.user.findUnique({ where: { id: userId }, select: { telegramChatId: true } });
    revalidatePath("/settings");
    return {
      ok: true,
      message: saved.relink ? "봇 토큰을 저장했습니다. 이 계정의 봇으로 연결하세요." : "봇 토큰을 저장했습니다.",
      last4: saved.last4,
      botId: saved.botId,
      linked: Boolean(row?.telegramChatId),
    };
  } catch (error) {
    if (error instanceof SecretBoxError) return { ok: false, message: "서버에 키 암호화 설정이 없습니다." };
    const message = error instanceof Error ? error.message : "봇 토큰을 확인하지 못했습니다.";
    return { ok: false, message };
  }
}

export async function deleteTelegramBotToken(): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인한 회원만 지울 수 있습니다." };
  await clearTelegramBot(userId);
  revalidatePath("/settings");
  return { ok: true, message: "봇 토큰을 지웠습니다. 텔레그램 연결도 해제했습니다." };
}

export async function startTelegramLink(): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 연결할 수 있습니다." };
  const token = await readUserTelegramToken(user.id);
  if (!token) return { ok: false, message: "먼저 이 계정의 봇 토큰을 저장하세요." };
  try {
    const username = await telegramUsername(token);
    const code = makeLinkCode();
    await prisma.user.update({
      where: { id: user.id },
      data: { telegramLinkCode: code, telegramLinkExpires: new Date(Date.now() + TELEGRAM_LINK_MS) },
    });
    ensureTelegramPoller(token);
    return { ok: true, url: `https://t.me/${username}?start=${code}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : "텔레그램에 연결하지 못했습니다.";
    return { ok: false, message };
  }
}

export async function refreshTelegramLink(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return false;
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { telegramChatId: true },
  });
  if (!row?.telegramChatId) {
    const token = await readUserTelegramToken(user.id);
    if (token) ensureTelegramPoller(token);
  }
  return Boolean(row?.telegramChatId);
}

export async function confirmTelegramLink(): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 연결할 수 있습니다." };
  const token = await readUserTelegramToken(user.id);
  if (!token) return { ok: false, message: "먼저 이 계정의 봇 토큰을 저장하세요." };
  ensureTelegramPoller(token);
  try {
    await consumeTelegramLinks(token, 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : "텔레그램 메시지를 확인하지 못했습니다.";
    return { ok: false, message };
  }
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { telegramChatId: true },
  });
  if (!row?.telegramChatId) {
    return { ok: false, message: "아직 시작 메시지가 오지 않았습니다. 텔레그램에서 시작을 누르면 연결 안내가 옵니다." };
  }
  return { ok: true, message: "연결했습니다. 평일에 설정한 시각이 되면 바로 보내고, 30분 안에 범위를 벗어난 괴리만 옵니다." };
}

export async function saveTelegramAlertTimes(
  morningText: string,
  afternoonText: string,
): Promise<{ ok: true; message: string; morning: string; afternoon: string } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 저장할 수 있습니다." };
  const morning = parseAlertClock(morningText);
  const afternoon = parseAlertClock(afternoonText);
  if (morning === null || afternoon === null) {
    return { ok: false, message: `0:00부터 ${formatAlertClock(24 * 60 - ALERT_WINDOW_MINUTES)}까지 고르세요.` };
  }
  const problem = alertTimeProblem(morning, afternoon);
  if (problem) return { ok: false, message: problem };
  await prisma.user.update({
    where: { id: user.id },
    data: { telegramMorning: morning, telegramAfternoon: afternoon },
  });
  return {
    ok: true,
    message: `${formatAlertClockLabel(morning)}, ${formatAlertClockLabel(afternoon)}에 바로 보내고, ${ALERT_WINDOW_MINUTES}분 안에 한 번만 보냅니다.`,
    morning: formatAlertClock(morning),
    afternoon: formatAlertClock(afternoon),
  };
}

export async function saveTelegramGapBand(
  overText: string,
  underText: string,
): Promise<{ ok: true; message: string; over: number; under: number } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 저장할 수 있습니다." };
  const over = parseGapBandInput(overText);
  const under = parseGapBandInput(underText);
  if (over === null || under === null) return { ok: false, message: "0에서 100 사이의 숫자를 입력하세요." };
  await prisma.user.update({
    where: { id: user.id },
    data: { telegramGapOver: over, telegramGapUnder: under },
  });
  return { ok: true, message: `플러스 ${over}%p 이상, 마이너스 ${under}%p 이하이면 보냅니다.`, over, under };
}

export async function sendTelegramGapNow(
  overText: string,
  underText: string,
): Promise<{ ok: true; message: string; over: number; under: number } | { ok: false; message: string; over?: number; under?: number }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 보낼 수 있습니다." };
  const over = parseGapBandInput(overText);
  const under = parseGapBandInput(underText);
  if (over === null || under === null) return { ok: false, message: "0에서 100 사이의 숫자를 입력하세요." };
  await prisma.user.update({
    where: { id: user.id },
    data: { telegramGapOver: over, telegramGapUnder: under },
  });
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!row) return { ok: false, message: "계정을 찾지 못했습니다." };
  const sent = await sendCurrentGap(row);
  return { ...sent, over, under };
}

export async function unlinkTelegram(): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return { ok: false, message: "로그인한 회원만 해제할 수 있습니다." };
  await prisma.user.update({
    where: { id: user.id },
    data: { telegramChatId: null, telegramLinkCode: null, telegramLinkExpires: null },
  });
  return { ok: true, message: "텔레그램 연결을 해제했습니다." };
}
