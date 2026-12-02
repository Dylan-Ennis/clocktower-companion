export interface StSeat {
  id: string;
  playerId: string;
  seatNumber: number;
  displayName: string;
  released: boolean;
  currentCharacterId: string | null;
  drunkShownCharacterId: string | null;
  alignment: 'good' | 'evil' | null;
  isAlive: boolean;
  revealedRole: boolean;
}

export interface StCharacter {
  id: string;
  name: string;
  team: 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller';
  defaultAlignment: 'good' | 'evil';
  abilityText: string;
}

export interface StView {
  game: { id: string; roomCode: string; status: string; playerCount: number; currentPhase: string | null; isPractice: boolean; scriptId: string };
  seats: StSeat[];
  setup: { bluffs: (string | null)[]; redHerringSeatId: string | null; drunkShownCharacterId: string | null; baronInPlay: boolean } | null;
  characters: StCharacter[];
}
