import "server-only";

/** Telegram's limit is 4096 characters per message; stay a little under it. */
const MAX_LEN = 3900;

/** Escape text for Telegram's HTML parse mode. */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const telegramConfigured = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

/** Split on line breaks so no part exceeds Telegram's message limit. */
export function splitMessage(text: string, max = MAX_LEN): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur && cur.length + 1 + line.length > max) {
      parts.push(cur);
      cur = "";
    }
    if (line.length <= max) {
      cur = cur ? `${cur}\n${line}` : line;
      continue;
    }
    // A single over-long line: split it at spaces (never drop text). Callers keep tags short and escape text,
    // so a break between words does not land inside a tag or an entity.
    let rest = line;
    while (rest.length > max) {
      const at = rest.lastIndexOf(" ", max);
      const cut = at > 0 ? at : max;
      parts.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    cur = rest;
  }
  if (cur) parts.push(cur);
  return parts;
}

/** Send an HTML-formatted message to TELEGRAM_CHAT_ID. Throws if Telegram is not configured or refuses it. */
export async function sendTelegram(html: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set");
  for (const text of splitMessage(html)) {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { description?: string } | null;
      throw new Error(`Telegram: ${body?.description ?? `HTTP ${res.status}`}`);
    }
  }
}
