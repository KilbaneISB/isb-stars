
export const ARENA_WIDTH = 4000;
export const ARENA_HEIGHT = 4000;

export const PLAYER_RADIUS = 20;
export const ENEMY_RADIUS = 20;
export const PROJECTILE_RADIUS = 6;

export const PLAYER_SPEED = 4;
export const ENEMY_SPEED = 2;
export const PROJECTILE_SPEED = 10;

export const PLAYER_MAX_HEALTH = 100;
export const ENEMY_MAX_HEALTH = 50;
export const PROJECTILE_DAMAGE = 10;
export const PROJECTILE_LIFESPAN = 150; // frames

export const RESPAWN_TIME_SECONDS = 5;

export const NUM_ENEMIES = 15;
export const ENEMY_AI_CHANGE_INTERVAL = 120; // frames

export const SUBJECTS: Array<{ key: string; label: string }> = [
  { key: 'pe', label: 'P.E.' },
  { key: 'english', label: 'English' },
  { key: 'design', label: 'Design' },
  { key: 'coding', label: 'Coding' },
  { key: 'physics', label: 'Physics' },
  { key: 'chemistry', label: 'Chemistry' },
  { key: 'biology', label: 'Biology' },
  { key: 'math', label: 'Math' },
  { key: 'art', label: 'Art' },
  { key: 'drama', label: 'Drama' },
];

export const MAX_SUBJECT_XP = 100;
