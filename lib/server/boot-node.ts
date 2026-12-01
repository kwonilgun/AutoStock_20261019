import { loadPickClaudeSetting } from "@/lib/server/pick-llm";
import { resumeTelegramPollers, separateSharedTelegramBots } from "@/lib/server/telegram-bot";

/** Node 서버가 켜질 때만 부른다. Edge 번들에는 넣지 않는다. */
export async function bootNode(): Promise<void> {
  try {
    await loadPickClaudeSetting();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`[pick] claude setting load failed ${message}`);
  }
  try {
    await separateSharedTelegramBots();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`[telegram] separate shared bots failed ${message}`);
  }
  try {
    await resumeTelegramPollers();
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`[telegram] resume failed ${message}`);
  }
}
