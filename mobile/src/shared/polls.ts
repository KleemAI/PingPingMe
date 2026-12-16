// Readable on older clients. The existing message envelope covers both polls and replies.
const prefix = "📊 Poll · ";
const ballot = "🗳️ Vote · ";
const retract = "🗳️ Vote withdrawn";
export const MAX_OPTIONS = 10;
export type Poll = { question: string; options: string[]; counts: number[]; total: number; mine?: number };
export type Vote = (id: string, text: string) => Promise<void>;
type Row = {
  id: string; authorId?: string; text: string; replyTo?: string; direction?: string;
  deleted?: boolean; disappeared?: boolean; forwarded?: boolean; local?: unknown;
  system?: boolean; createdAt: number; attachments?: unknown[];
};

export function pollError(question: string, options: string[]) {
  if (!question.trim() || question.trim().length > 160) return "Enter a question of up to 160 characters.";
  if (options.length < 2 || options.length > MAX_OPTIONS || options.some(o => !o.trim() || o.trim().length > 80))
    return "Enter 2–10 options of up to 80 characters each.";
  if ([question, ...options].some(s => /[\r\n]/.test(s))) return "Use one line per field.";
  if (new Set(options.map(o => o.trim().normalize().toLowerCase())).size !== options.length)
    return "Give each option a different name.";
  return "";
}

export function pollText(question: string, options: string[]) {
  const problem = pollError(question, options);
  if (problem) throw new Error(problem);
  return prefix + question.trim() + options.map(o => "\n• " + o.trim()).join("");
}

export function isPollText(text: string) {
  return text.startsWith(prefix) || text.startsWith(ballot) || text === retract;
}
export function voteText(poll: Poll, index: number) {
  return index === poll.mine ? retract : ballot + poll.options[index];
}

export function collectPolls(rows: Row[]) {
  const polls = new Map<string, Poll>();
  const eligible = (m: Row) => !m.deleted && !m.disappeared && !m.system && !m.attachments?.length;
  for (const m of rows) {
    if (!eligible(m) || !m.text.startsWith(prefix)) continue;
    const [question, ...options] = m.text.slice(prefix.length).split("\n• ");
    if (!pollError(question, options)) polls.set(m.id, { question, options, counts: options.map(() => 0), total: 0 });
  }
  if (!polls.size) return polls;
  const latest = new Map<string, Row>();
  for (const m of rows) {
    if (!m.replyTo || !m.authorId || m.local || m.forwarded || !eligible(m)) continue;
    const poll = polls.get(m.replyTo);
    if (!poll || (m.text !== retract && !poll.options.some(o => ballot + o === m.text))) continue;
    const key = JSON.stringify([m.replyTo, m.authorId]);
    const prev = latest.get(key);
    if (!prev || prev.createdAt < m.createdAt || (prev.createdAt === m.createdAt && prev.id < m.id)) latest.set(key, m);
  }
  for (const m of latest.values()) {
    if (m.text === retract) continue;
    const poll = polls.get(m.replyTo!)!;
    const index = poll.options.indexOf(m.text.slice(ballot.length));
    poll.counts[index]++;
    poll.total++;
    if (m.direction === "out") poll.mine = index;
  }
  return polls;
}
