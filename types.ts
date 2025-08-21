export interface Vector2D {
  x: number;
  y: number;
}

export interface GameObject {
  id: string;
  position: Vector2D;
  velocity: Vector2D;
  radius: number;
  color: string;
}

export interface Player extends GameObject {
  health: number;
  maxHealth: number;
  name: string;
  avatar?: string;
  subject?: string;
  kills: number;
  isDead?: boolean; // Optional on client, but sent from server
  respawnTimer?: number;
  // Server-managed, optional in client state
  lastDashAt?: number;
  isDashing?: boolean;
  dashRemainingMs?: number;
  lastMoveDirection?: Vector2D;
  lastShotAt?: number;
  subjectXp?: Record<string, number>;
  codingLaneIdx?: number;
}

export interface Enemy extends GameObject {
  health: number;
  maxHealth: number;
  name: string;
  // For simple AI
  moveTarget: Vector2D | null;
  moveTimer: number;
}

export interface Projectile extends GameObject {
  ownerId: string; // To know who shot it
  damage: number;
  lifeSpan: number;
  // Optional text projectile fields (when subject is None)
  text?: string;
  angle?: number; // radians
  rotationSpeed?: number; // radians per tick
  fontSize?: number; // px
  // Subject-specific behavior
  behavior?: 'orbit' | 'hazard' | 'splitter' | 'tape';
  anchorOwnerId?: string; // who to orbit
  orbitRadius?: number;
  orbitAngularSpeed?: number; // radians per tick
  // Hazard fields (for Chemistry)
  shrinkPerTick?: number;
  damagePerTick?: number;
  // Splitter fields (for Design)
  splitAtDistance?: number;
  distanceTraveled?: number;
  hasSplit?: boolean;
  originalDirX?: number;
  originalDirY?: number;
  // Tape measure fields (for Design alt)
  anchorOwnerId?: string;
  dirX?: number;
  dirY?: number;
  length?: number;
  maxLength?: number;
  growPerTick?: number;
  width?: number;
  tipLength?: number;
  bodyColor?: string;
  tipColor?: string;
  damagePerTick?: number;
}

export interface Item {
  id: string;
  kind: string; // e.g., 'math', 'physics', etc.
  position: Vector2D;
  radius: number;
  sprite?: string; // optional image path under /items
}
