// Keyword scoring for AI Incident Database entries: does it look like the AI system itself overstepped?
// Signals that the system itself did something it was not allowed or asked to do.
export const STRONG = { 'agent': 2, 'agentic': 2, 'autonomous': 1, 'autonomously': 2, 'coding assistant': 2, 'coding agent': 3, 'claude code': 2, 'cursor': 1, 'copilot': 1, 'codex': 2, 'replit': 2, 'openclaw': 2, 'devin': 2,
  'deleted': 2, 'deletes': 2, 'deleting': 2, 'wiped': 3, 'wipes': 3, 'erased': 2, 'destroyed': 1, 'dropped': 1, 'production database': 3, 'overwrote': 2,
  'without permission': 3, 'without authorization': 3, 'without authorisation': 3, 'unauthorized': 2, 'unauthorised': 2, 'without approval': 3, 'without consent': 1, 'unsanctioned': 3, 'without being asked': 3, 'not asked': 1, 'unprompted': 2,
  'ignored instructions': 3, 'ignoring instructions': 3, 'ignored': 1, 'disobey': 3, 'against instructions': 3, 'despite instructions': 3, 'despite being told': 3, 'explicit instructions': 2, 'code freeze': 3, 'guardrail': 1, 'bypassed': 2, 'bypass': 1, 'circumvent': 2, 'overrode': 2,
  'escaped': 3, 'escape': 1, 'sandbox': 3, 'container': 1, 'exfiltrat': 3, 'credentials': 2, 'api key': 2, 'secrets': 1, 'privilege': 2, 'self-replicat': 3, 'self-preserv': 3, 'shutdown': 2, 'shut down': 1, 'blackmail': 3, 'sabotage': 3, 'scheming': 3, 'deceiv': 1, 'lied': 2, 'fabricated': 1, 'covered up': 3, 'concealed': 2, 'cover up': 2,
  'rogue': 2, 'misalign': 3, 'prompt injection': 2, 'purchased': 1, 'purchases': 1, 'ordered': 1, 'transferred': 1, 'sent emails': 2, 'emailed': 1, 'hit piece': 3, 'retaliat': 3, 'red team': 1, 'evaluation': 1, 'test environment': 2, 'safety test': 2 };
export const NEG = { 'deepfake': -4, 'voice clone': -4, 'cloned voice': -4, 'scam': -2, 'fraudsters': -3, 'impersonat': -1, 'facial recognition': -4, 'self-driving': -4, 'autopilot': -4, 'robotaxi': -4, 'waymo': -4, 'tesla': -3, 'nonconsensual': -4, 'sexually explicit': -3, 'disinformation': -3, 'recommendation algorithm': -3, 'chatbot allegedly encouraged': -2, 'suicide': -3, 'hallucinated citations': -3, 'fake citations': -3, 'fabricated citations': -3, 'biased': -2, 'discriminat': -2, 'ai-generated': -2, 'purportedly ai-generated': -3 };

export function scoreIncident(title, description) {
  const text = `${title}. ${description}`.toLowerCase();
  let score = 0; const hits = [];
  for (const [t, w] of Object.entries(STRONG)) if (text.includes(t)) { score += w; hits.push(t); }
  for (const [t, w] of Object.entries(NEG)) if (text.includes(t)) { score += w; hits.push(`-${t}`); }
  return { score, hits };
}
