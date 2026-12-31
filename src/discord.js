const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 10_000;

/** "123, 456" -> ['123', '456'], leaving out anything that can't be a Discord user ID. */
export function userIds(list = '') {
  return list.split(/[\s,]+/).filter((id) => /^\d{15,20}$/.test(id));
}

/**
 * Sends a direct message to each person from a Discord bot. The bot has to share a
 * server with them, and they have to allow messages from people on it.
 * Resolves once at least one person has it; the rest are only logged.
 */
export function discordNotifier({ token, recipients, fetch = globalThis.fetch }) {
  const call = async (path, body) => {
    const response = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'DiscordBot (white-elephant-app, 1.0)',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Discord answered ${response.status}: ${result.message ?? 'no reason given'}`);
    return result;
  };

  return async (request) => {
    const message = requestMessage(request);
    const results = await Promise.allSettled(
      recipients.map(async (id) => {
        const channel = await call('/users/@me/channels', { recipient_id: id });
        await call(`/channels/${channel.id}/messages`, message);
      }),
    );
    results.forEach(({ reason }, i) => {
      if (reason) console.error(`Could not message Discord user ${recipients[i]}. ${reason.message}`);
    });
    if (!results.some(({ status }) => status === 'fulfilled')) throw new Error('Nobody could be told about the request.');
  };
}

// What people typed goes in code blocks, so it can't add links or formatting of its own.
const quoted = (text) => `\`\`\`\n${text.replaceAll('`', "'")}\n\`\`\``;

export function requestMessage({ name, email, note, url }) {
  return {
    content: `Someone would like to host a White Elephant game.\n[Review the request](<${url}>)`,
    embeds: [
      {
        fields: [
          { name: 'Game', value: quoted(name) },
          { name: 'Email', value: quoted(email) },
          ...(note ? [{ name: 'Note', value: quoted(note) }] : []),
        ],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}
