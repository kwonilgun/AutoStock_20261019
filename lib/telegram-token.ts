/** BotFather 토큰. 숫자, 콜론, 암호 순이다. */
export function cleanTelegramToken(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length > 200) return null;
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(trimmed)) return null;
  return trimmed;
}
