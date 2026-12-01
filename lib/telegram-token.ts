/** BotFather 토큰. 숫자, 콜론, 암호 순이다. */
export function cleanTelegramToken(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length > 200) return null;
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(trimmed)) return null;
  return trimmed;
}

/** 토큰에서 콜론 앞의 봇 아이디. 회원마다 이 값 하나만 둔다. */
export function telegramBotId(token: string): string | null {
  const clean = cleanTelegramToken(token);
  if (!clean) return null;
  const id = clean.slice(0, clean.indexOf(":"));
  return id || null;
}
