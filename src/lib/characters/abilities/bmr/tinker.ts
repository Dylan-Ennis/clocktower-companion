import type { CharacterModule } from '../types';

/** Has no step: the Storyteller marks the death whenever they like, and what keeps others alive stops it too. */
export const tinker: CharacterModule = { id: 'tinker', diesAnytime: true };
