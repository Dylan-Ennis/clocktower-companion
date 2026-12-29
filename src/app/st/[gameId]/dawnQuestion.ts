import type { NightRowCharacter, NightView } from './types';
import { listed } from './words';

/** What the Storyteller is asked before dawn: what is still open, if anything, and who lives because of it. `deadSeatIds`: dead already, so no step is still to kill them. */
export function dawnQuestion(night: NightView, nameOf: (seatId: string) => string, deadSeatIds: string[] = []): string {
  const imp = night.rows.find((r): r is NightRowCharacter => r.kind === 'character' && r.kill !== null);
  const triggers = night.rows.flatMap(r => {
    if (r.kind !== 'character' || !r.trigger) return [];
    if (r.trigger.state === 'ready') return [`${nameOf(r.seatId)} still needs their prompt`];
    if (r.trigger.state === 'sent') return [`waiting for ${nameOf(r.seatId)}`];
    return [];
  });
  const unconfirmed = night.rows.flatMap(r => (r.kind === 'character' && r.step && !r.step.confirmed ? [r.step] : []));
  const due = [...new Set(unconfirmed.flatMap(s => s.prefill.deaths.map(d => d.seatId)))].filter(id => !deadSeatIds.includes(id)).map(nameOf);
  const toPick = unconfirmed.some(s => s.choices.some(c => c.kind === 'pick_victim'));
  const noTwin = unconfirmed.some(s => s.choices.some(c => c.kind === 'pick_twin'));
  const open = [
    due.length ? `${listed(due)} ${due.length === 1 ? 'is' : 'are'} due to die` : '',
    toPick ? 'who dies is still to be picked' : '',
    noTwin ? 'the good twin is still to be picked' : '',
  ].filter(Boolean).join(', ');
  const worries = [
    night.progress.waitingOnSeatIds.length ? `${night.progress.waitingOnSeatIds.length} still choosing` : '',
    imp && !imp.kill?.confirmed ? 'the kill is not confirmed' : '',
    ...triggers,
    unconfirmed.length
      ? `${unconfirmed.length} ${unconfirmed.length === 1 ? 'step is' : 'steps are'} not confirmed${open ? `: ${open}` : ''}` : '',
  ].filter(Boolean);
  return worries.length ? `Dawn now? (${worries.join(', ')}.) Open prompts will close.` : 'Dawn: end the night?';
}
