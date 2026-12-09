/**
 * Stateless relay between the app's Ask loop and Claude.
 *
 * The app sends only the conversation; the system prompt and tool schemas are
 * fixed here (so the endpoint can't be used as a general-purpose Claude proxy),
 * and the API key stays on this machine. The app executes tool calls locally
 * and sends results back on the next request.
 */
import Anthropic from '@anthropic-ai/sdk';
import { ASK_SYSTEM, ASK_TOOLS } from '../engine/ask/tools';

let client: Anthropic | null = null;
function getClient() {
  client ??= new Anthropic();
  return client;
}

const MAX_TURNS_CHARS = 200_000;

export async function handleAsk(raw: string): Promise<{ status: number; body: unknown }> {
  let messages: Anthropic.Beta.BetaMessageParam[];
  try {
    messages = (JSON.parse(raw) as { messages: Anthropic.Beta.BetaMessageParam[] }).messages;
    if (!Array.isArray(messages) || messages.length === 0 || raw.length > MAX_TURNS_CHARS) throw new Error();
  } catch {
    return { status: 400, body: { error: 'Expected { messages: [...] }' } };
  }

  try {
    const response = await getClient().beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: ASK_SYSTEM, cache_control: { type: 'ephemeral' } }],
      tools: ASK_TOOLS.map((t) => ({ ...t, strict: true })) as Anthropic.Beta.BetaTool[],
      messages,
    });
    // The app appends `content` unchanged (thinking blocks included) to its history.
    return { status: 200, body: { stop_reason: response.stop_reason, content: response.content, model: response.model } };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { status: 503, body: { error: 'The simulator has no Claude credentials. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart it.' } };
    if (e instanceof Anthropic.RateLimitError) return { status: 429, body: { error: 'Rate limited, try again in a moment.' } };
    if (e instanceof Anthropic.APIError) return { status: 502, body: { error: `Claude API error ${e.status}: ${e.message}` } };
    if (e instanceof Error && /credentials|api key|apiKey/i.test(e.message)) return { status: 503, body: { error: 'The simulator has no Claude credentials. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart it.' } };
    throw e;
  }
}
