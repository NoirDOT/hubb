import type { Sentiment } from './curator';

const COLORS: Record<Sentiment, number> = { 'risk-on': 0x22c55e, 'risk-off': 0xef4444, neutral: 0xeab308, mixed: 0xf59e0b };

function parseBriefing(content: string, sentiment: Sentiment) {
  const titleMatch = content.match(/📊\s*\*\*(.+?)\*\*/);
  const title = titleMatch ? titleMatch[1] : 'Macro Daily Briefing';
  const sections = content.split(/(?=🇺🇸|📈|🛢️|🧠|⚠️)/).filter(Boolean);
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  let description = '';

  for (const section of sections) {
    const trimmed = section.trim();
    if (!trimmed || trimmed.startsWith('📊') || trimmed.startsWith('━')) continue;
    if (trimmed.includes('🧠')) {
      description = trimmed.replace(/🧠\s*\*\*ALICE'S TAKE\*\*\n?/i, '').replace(/\[RISK-ON\]|\[RISK-OFF\]|\[NEUTRAL\]|\[MIXED\]/gi, '').trim();
    } else if (trimmed.includes('⚠️')) {
      const watchContent = trimmed.replace(/⚠️\s*\*\*WATCH\*\*\n?/i, '').trim();
      if (description.length + watchContent.length < 400) description += '\n\n' + watchContent;
      else fields.push({ name: '⚠️ Watch', value: watchContent.slice(0, 1024), inline: false });
    } else {
      const headerMatch = trimmed.match(/^(.+?)\n/);
      fields.push({ name: headerMatch?.[1]?.replace(/\*\*/g, '').trim() ?? 'Data', value: trimmed.replace(/^.+?\n/, '').trim().slice(0, 1024), inline: false });
    }
  }

  return { title: `📊 ${title}`, description: description || '', color: COLORS[sentiment], timestamp: new Date().toISOString(), footer: { text: 'OpenAlice Macro Briefing' }, fields: fields.length > 0 ? fields.slice(0, 25) : undefined };
}

export async function sendToDiscord(webhookUrl: string, content: string, sentiment: Sentiment) {
  if (!webhookUrl.startsWith('https://discord.com/api/webhooks/') && !webhookUrl.startsWith('https://discordapp.com/api/webhooks/')) {
    return { success: false, error: 'Invalid Discord webhook URL format.' };
  }
  try {
    const embed = parseBriefing(content, sentiment);
    const res = await fetch(webhookUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Alice Macro', embeds: [embed] }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) { const body = await res.text(); return { success: false, error: `Discord ${res.status}: ${body.slice(0, 200)}` }; }
    const json = await res.json();
    return { success: true, messageId: json.id };
  } catch (err) { return { success: false, error: err instanceof Error ? err.message : 'Unknown error' }; }
}
