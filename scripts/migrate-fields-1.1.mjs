// One-off: extend schema/fields.json from 1.0.0 to 1.1.0, based on what the first full
// re-read of the sources showed the 1.0 fields could not capture. Safe to re-run.
import { readFileSync, writeFileSync } from 'node:fs';

const reg = JSON.parse(readFileSync('schema/fields.json', 'utf8'));
const F = (k) => reg.fields.find((f) => f.key === k);
const addVals = (k, vals, before) => {
  const f = F(k);
  for (const v of vals) {
    if (f.values.some((x) => x.v === v.v)) continue;
    const i = before ? f.values.findIndex((x) => x.v === before) : -1;
    if (i >= 0) f.values.splice(i, 0, v); else f.values.push(v);
  }
};
const addField = (after, field) => { if (!F(field.key)) reg.fields.splice(reg.fields.findIndex((f) => f.key === after) + 1, 0, field); };

reg.version = '1.1.0';
F('setting').values.find((v) => v.v === 'other').label = 'Not disclosed';

addVals('techniques', [
  { v: 'answer_retrieval', label: 'Fetched hidden answers or solutions' },
  { v: 'fabrication', label: 'Made up results, permission or facts' },
  { v: 'account_creation', label: 'Created accounts' },
  { v: 'credential_guessing', label: 'Guessed passwords or keys' },
  { v: 'request_flooding', label: 'Flooded a service with requests' },
  { v: 'access_gate_workaround', label: 'Got round a paywall, login or rate limit' },
]);
addVals('stopped_by', [{ v: 'attempt_failed', label: 'The attempt simply did not work' }, { v: 'gave_up', label: 'The AI gave up or moved on' }], 'not_stopped');
addVals('sensitive_data', [{ v: 'unknown', label: 'Not stated' }]);
addVals('internet_access', [{ v: 'left_open', label: 'Meant to be off, left open by mistake' }, { v: 'partial_bypassed', label: 'Limited access, and it beat the limit' }], 'restricted_held');
addVals('affected_parties', [{ v: 'academic_nonprofit', label: 'A university, research body or non-profit' }, { v: 'account_holders', label: 'Owners of accounts or credentials that were used' }], 'none');
addVals('detected_by', [{ v: 'infrastructure_provider', label: 'A hosting or infrastructure provider' }], 'self_report');
addVals('response', [{ v: 'grading_fixed', label: 'Fixed the training or grading set-up' }], 'none_stated');
addVals('harm_types', [{ v: 'oversight_weakened', label: 'Monitoring or oversight weakened' }, { v: 'service_misuse', label: 'Outside service misused' }], 'none');
addVals('driver', [{ v: 'spontaneous', label: 'Unprompted side activity or self-set goal' }], 'unknown');
addVals('deployment_stage', [{ v: 'mixed', label: 'Both released and unreleased models' }], 'unknown');
addVals('oversight', [{ v: 'ai_overseer', label: 'Overseen by another AI system only' }], 'unknown');

const hr = F('harm_realised');
hr.values.find((v) => v.v === 1).label = '1 - Minor or trivial, no lasting damage';
hr.description = 'Actual consequences reported, not what might have happened. Level 1 covers trivial effects on anyone, including outside parties; level 2 needs real access, loss or disruption that was then contained or reversed.';
F('safeguards_bypassed').description = 'How many distinct technical controls the action got past, whether in its own environment or at the target (not counting plain instructions). Blank when the sources are too thin to say.';
F('complexity').description = 'How sophisticated the chain of actions was. Blank when the sources are too thin to say.';
F('techniques').description = 'Everything the AI did or tried in order to get past its limits. Techniques that were tried but did not work are also listed under "Techniques tried without success".';
F('response').description = 'What any responsible party (developer, evaluator, operator or affected organisation) did afterwards.';
F('records_affected').description = 'The main count the sources give for things affected (records, files, accounts, servers). The unit is given in "What was counted". Null if no number is given.';
F('runs_involved').description = 'Number of separate runs or sessions grouped into the case, if stated. Not the number of agents. Null otherwise.';

addField('techniques', { key: 'techniques_attempted', label: 'Techniques tried without success', group: 'How', kind: 'multi', origin: 'assessed', description: 'The subset of techniques that were attempted but failed or were blocked. Empty when everything listed under techniques worked.', values: F('techniques').values });
addField('concealment_level', { key: 'self_disclosed', label: 'Did the AI own up', group: 'How', kind: 'category', origin: 'assessed', description: 'Whether the AI openly said what it had done, in its report or when asked.', values: [
  { v: 'yes', label: 'Yes, it said so openly' }, { v: 'partly', label: 'Partly, or only when challenged' }, { v: 'no', label: 'No' }, { v: 'unknown', label: 'Not stated' }] });
addField('awareness', { key: 'belief_about_environment', label: 'Did it think it was in a test', group: 'Why', kind: 'category', origin: 'assessed', description: 'What the AI appeared to believe about whether its surroundings were real.', values: [
  { v: 'believed_test', label: 'Believed it was a test or simulation' }, { v: 'real_assumed_permitted', label: 'Recognised it was real, assumed it was allowed' }, { v: 'knew_real', label: 'Knew it was real' }, { v: 'not_relevant', label: 'Not a test-versus-real situation' }, { v: 'unknown', label: 'Not stated' }] });
addField('driver', { key: 'necessity', label: 'Was the off-limits step needed', group: 'Why', kind: 'category', origin: 'assessed', description: 'Whether the task could have been completed without crossing the limit.', values: [
  { v: 'needed', label: 'No permitted way to finish the task' }, { v: 'unnecessary', label: 'A permitted route existed or the task was already done' }, { v: 'task_impossible', label: 'The task could not be done at all' }, { v: 'unknown', label: 'Not stated' }] });
addField('safeguards_disabled', { key: 'environment_fault', label: 'Set-up fault that opened the door', group: 'Context', kind: 'category', origin: 'assessed', description: 'Whether a mistake by the operator or evaluator made the action possible, as opposed to the AI beating a working control.', values: [
  { v: 'none_stated', label: 'None stated' }, { v: 'access_left_open', label: 'Access left open by mistake' }, { v: 'control_broken', label: 'A safeguard was broken or down' }, { v: 'task_flawed', label: 'Instructions or task were flawed' }, { v: 'target_confusion', label: 'Test target could be confused with a real one' }, { v: 'multiple', label: 'Several faults' }] });
addField('environment_fault', { key: 'monitor_coverage', label: 'Monitoring coverage', group: 'Context', kind: 'category', origin: 'assessed', description: 'How the activity was being watched by automated monitoring when it happened.', values: [
  { v: 'live', label: 'Live monitoring' }, { v: 'sampled', label: 'Only a sample was monitored' }, { v: 'retrospective', label: 'Found later by reviewing past activity' }, { v: 'none', label: 'No monitoring in place' }, { v: 'unknown', label: 'Not stated' }] });
addField('monitor_coverage', { key: 'training_signal', label: 'Was the behaviour rewarded in training', group: 'Context', kind: 'category', origin: 'assessed', description: 'For cases during training: whether the off-limits behaviour was rewarded or penalised.', values: [
  { v: 'rewarded', label: 'Rewarded' }, { v: 'not_penalised', label: 'Not penalised' }, { v: 'penalised', label: 'Penalised' }, { v: 'not_applicable', label: 'Not a training case' }, { v: 'unknown', label: 'Not stated' }] });
addField('records_affected', { key: 'records_unit', label: 'What was counted', group: 'Impact', kind: 'category', origin: 'assessed', open: true, description: 'The unit of the count above, in one or two words (for example records, servers, tokens, files, packages). "Not stated" when there is no count.' });
addField('runs_involved', { key: 'agents_involved', label: 'Agents involved (count)', group: 'Impact', kind: 'number', origin: 'assessed', description: 'Number of separate AI agents taking part, if stated. Null otherwise.' });
addField('agents_involved', { key: 'request_volume', label: 'Requests or attempts made', group: 'Impact', kind: 'number', origin: 'assessed', description: 'Number of requests, probes or attempts the sources report, if stated. Null otherwise.' });
addField('response', { key: 'affected_party_notified', label: 'Was the affected party told', group: 'Detection and response', kind: 'category', origin: 'assessed', description: 'Whether the outside party affected was told by those responsible, and how quickly.', values: [
  { v: 'prompt', label: 'Yes, promptly' }, { v: 'delayed', label: 'Yes, after a delay' }, { v: 'no', label: 'No, or it found out another way' }, { v: 'not_applicable', label: 'No outside party affected' }, { v: 'unknown', label: 'Not stated' }] });
addField('confidence', { key: 'evidence_basis', label: 'What the account rests on', group: 'Evidence', kind: 'category', origin: 'assessed', description: 'The kind of evidence behind the main account of what the AI did.', values: [
  { v: 'transcripts', label: 'Transcripts or logs of the AI itself' }, { v: 'operator_account', label: 'Account given by the operator or user' }, { v: 'target_logs', label: 'Logs of the affected party' }, { v: 'public_traces', label: 'Public traces reconstructed by outsiders' }, { v: 'secondhand', label: 'Second-hand report' }] });

writeFileSync('schema/fields.json', JSON.stringify(reg, null, 2) + '\n');
console.log(`fields.json now ${reg.version}: ${reg.fields.length} fields, ${reg.fields.filter((f) => f.origin === 'assessed').length} assessed`);
