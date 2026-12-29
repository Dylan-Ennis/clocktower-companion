import type { Resolution, StepResult } from './types';

/**
 * A step's result: nothing happens, apart from the parts given. Character modules may import
 * this file: it never imports the registry.
 */
export function resolution(outcome: string, parts: Partial<Omit<Resolution, 'outcome'>> = {}): Resolution {
  return {
    outcome, deaths: [], effects: [], roleChanges: [], revivals: [], choices: [], infoFor: [],
    abilityWorked: true, roleChangeCause: 'ability', ...parts,
  };
}

/**
 * Every result the Storyteller may confirm: the suggestion, with each of its choices made each
 * way. `may_revive` has too many ways to list, so it takes the one `wanted` asks for.
 */
export function allowedResults(suggestion: Resolution, wanted: StepResult): Resolution[] {
  return suggestion.choices.reduce<Resolution[]>((results, choice) => {
    switch (choice.kind) {
      case 'pick_drunk':
        return results.flatMap(r => {
          const at = r.effects.findIndex(e => e.effect === 'drunk' && choice.seatIds.includes(e.seatId));
          return at < 0 ? [r] : choice.seatIds.map(seatId => ({ ...r, effects: r.effects.map((e, i) => (i === at ? { ...e, seatId } : e)) }));
        });
      case 'pick_victim':
        return results.flatMap(r => [r, ...choice.victims.map(v => ({ ...r, deaths: [...r.deaths, v.death], effects: [...r.effects, ...v.effects] }))]);
      case 'pick_twin':
        return results.flatMap(r => choice.twins.map(t => ({ ...r, infoFor: [...r.infoFor, ...t.infoFor] })));
      case 'may_revive': {
        const back = choice.seatIds.filter(id => wanted.revivals.includes(id)).map(seatId => ({ seatId }));
        if (choice.atMost !== undefined && back.length > choice.atMost) return [];
        const [first] = back;
        return results.map(r => (first && r.revivalResults?.[first.seatId]) || {
          ...r, revivals: [...r.revivals.filter(v => !choice.seatIds.includes(v.seatId)), ...back],
        });
      }
      default:
        return results; // the kill box's own choices
    }
  }, [suggestion]);
}
