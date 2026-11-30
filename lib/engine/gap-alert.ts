import type { GapBucket } from "./gap";
import { seoulClock } from "./kr-holiday";
import { formatPercent, formatPp } from "@/lib/format";

/** 화면과 같이 소수 한 자리로 반올림한 뒤, 회원이 정한 범위 밖이면 알린다. */
export const DEFAULT_GAP_ALERT_BAND = { over: 5, under: 5 };

export type GapAlertBand = { over: number; under: number };

/** 고른 시각부터 이 분 안에 한 번 보낸다. 창이 지난 뒤에는 그 회차를 보내지 않는다. */
export const ALERT_WINDOW_MINUTES = 30;
export const DEFAULT_ALERT_TIMES = { morning: 8 * 60, afternoon: 14 * 60 };

export type AlertTimes = { morning: number; afternoon: number };
export type AlertSlot = "am" | "pm";

export function parseGapBandInput(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim().replace(/%/g, "") : "";
  if (!text) return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0 || number > 100) return null;
  return Math.round(number * 10) / 10;
}

export function gapAlertBand(over: unknown, under: unknown): GapAlertBand {
  return {
    over: parseGapBandInput(over) ?? DEFAULT_GAP_ALERT_BAND.over,
    under: parseGapBandInput(under) ?? DEFAULT_GAP_ALERT_BAND.under,
  };
}

export function crossesGapAlert(gapPp: number, band: GapAlertBand = DEFAULT_GAP_ALERT_BAND): boolean {
  const rounded = Math.round(gapPp * 10) / 10;
  return rounded >= band.over || rounded <= -band.under;
}

/** 0:00부터 23:30. 30분 창이 같은 서울 날짜 안에 끝나게 한다. "8:00"과 "08:00:00"을 받는다. */
export function parseAlertClock(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return clockInRange(value);
  const text = typeof value === "string" ? value.trim() : "";
  const match = text.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return clockInRange(hour * 60 + minute);
}

function clockInRange(minutes: number): number | null {
  if (minutes < 0 || minutes > 24 * 60 - ALERT_WINDOW_MINUTES) return null;
  return minutes;
}

export function formatAlertClock(minutes: number): string {
  const safe = parseAlertClock(minutes) ?? DEFAULT_ALERT_TIMES.morning;
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function formatAlertClockLabel(minutes: number): string {
  const safe = parseAlertClock(minutes) ?? DEFAULT_ALERT_TIMES.morning;
  const hour = Math.floor(safe / 60);
  const period = hour < 12 ? "오전" : "오후";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${period} ${hour12}:${String(safe % 60).padStart(2, "0")}`;
}

export function alertTimes(morning: unknown, afternoon: unknown): AlertTimes {
  return {
    morning: parseAlertClock(morning) ?? DEFAULT_ALERT_TIMES.morning,
    afternoon: parseAlertClock(afternoon) ?? DEFAULT_ALERT_TIMES.afternoon,
  };
}

/** 두 창이 겹치면 같은 시각에 두 통이 나간다. */
export function alertTimeProblem(morning: number, afternoon: number): string | null {
  if (afternoon < morning + ALERT_WINDOW_MINUTES) return `오후 시각은 오전 시각보다 ${ALERT_WINDOW_MINUTES}분 뒤여야 합니다.`;
  return null;
}

/** 회차 기록. 시각이 바뀌면 같은 날이라도 다시 보낸다. */
export function alertSlotKey(slot: AlertSlot, times: AlertTimes = DEFAULT_ALERT_TIMES): string {
  return `${slot}:${slot === "am" ? times.morning : times.afternoon}`;
}

/** 같은 시각으로 이미 보낸 기록. 예전 8:00·14:00 기록만 그 기본 시각에 이어 붙인다. */
export function alertSlotKeys(slot: AlertSlot, times: AlertTimes = DEFAULT_ALERT_TIMES): string[] {
  const key = alertSlotKey(slot, times);
  if (slot === "am" && times.morning === DEFAULT_ALERT_TIMES.morning) return [key, "am", "08"];
  if (slot === "pm" && times.afternoon === DEFAULT_ALERT_TIMES.afternoon) return [key, "pm", "14"];
  return [key];
}

/** 회원이 고른 시각부터 30분. 그 시각에 바로 보고, 잠들었다 깨어난 맥은 그 안에만 보낸다. */
export function alertSlot(date = new Date(), times: AlertTimes = DEFAULT_ALERT_TIMES): AlertSlot | null {
  const clock = seoulClock(date);
  const minuteOfDay = clock.hour * 60 + clock.minute;
  if (minuteOfDay >= times.morning && minuteOfDay < times.morning + ALERT_WINDOW_MINUTES) return "am";
  if (minuteOfDay >= times.afternoon && minuteOfDay < times.afternoon + ALERT_WINDOW_MINUTES) return "pm";
  return null;
}

export function alertHits(buckets: GapBucket[], band: GapAlertBand = DEFAULT_GAP_ALERT_BAND): GapBucket[] {
  return buckets.filter((bucket) => crossesGapAlert(bucket.summary.gapPp, band));
}

function gapSide(bucket: GapBucket): string {
  if (bucket.summary.status === "over") return "과다";
  if (bucket.summary.status === "under") return "부족";
  if (bucket.summary.status === "match") return "일치";
  return "유지";
}

function writeBuckets(lines: string[], buckets: GapBucket[], band: GapAlertBand): void {
  for (const bucket of buckets) {
    const summary = bucket.summary;
    lines.push(`${bucket.label} ${gapSide(bucket)} ${formatPp(summary.gapPp)}`);
    lines.push(`지금 ${formatPercent(summary.currentWeight)} · 목표 ${formatPercent(summary.targetWeight)}`);
    for (const member of bucket.members) {
      if (!crossesGapAlert(member.gapPp, band)) continue;
      lines.push(`· ${member.label} ${formatPp(member.gapPp)}`);
    }
    lines.push("");
  }
}

export function formatGapAlert(
  when: string,
  buckets: GapBucket[],
  title = "에그발란스 괴리",
  band: GapAlertBand = DEFAULT_GAP_ALERT_BAND,
): string {
  const lines = [title, when, ""];
  writeBuckets(lines, buckets, band);
  return lines.join("\n").trim();
}

/** 텔레그램 /start 코드 또는 코드만 온 메시지에서 연결 코드를 꺼낸다. */
export function telegramStartCode(text: string): string | null {
  const trimmed = text.trim();
  const start = trimmed.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]+)$/);
  if (start?.[1]) return start[1];
  if (/^[A-Za-z0-9_-]{6,32}$/.test(trimmed)) return trimmed;
  return null;
}

/** 화면에는 /start 만 보이고 코드가 빠진 시작 메시지. */
export function isBareTelegramStart(text: string): boolean {
  return /^\/start(?:@\w+)?$/.test(text.trim());
}
