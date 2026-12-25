// Game types offered for a new AI game. romdev ships only five starters, so the others begin from the
// closest one and the prompt tells the agent what to turn it into.
export const GENRES = {
  platformer: 'platformer',
  shmup: 'shmup',
  puzzle: 'puzzle',
  sports: 'sports',
  racing: 'racing',
  adventure: 'platformer',
  'beat em up': 'platformer',
  fighting: 'sports',
  'endless runner': 'racing',
  rpg: 'puzzle',
  maze: 'puzzle',
  'tower defense': 'shmup',
} as const;
export type Genre = keyof typeof GENRES;
