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
  dashCooldownMs?: number;
  dashCooldownTotalMs?: number;
  lastMoveDirection?: Vector2D;
  lastShotAt?: number;
  subjectXp?: Record<string, number>;
  codingLaneIdx?: number;
  pendingDash?: boolean;
  lastAimAngle?: number;
  lastAimMagnitude?: number;
  // Status effects
  statusSlowLevel?: number; // 0..1 fraction; applied to movement and decays over time
  attachedBooks?: AttachedBook[];
  // Math charge state
  mathChargingStart?: number;
  mathEquation?: string;
  mathEquationProgress?: number; // 0..1 while charging
  mathChargeMs?: number;
}

export interface Enemy extends GameObject {
  health: number;
  maxHealth: number;
  name: string;
  // For simple AI
  moveTarget: Vector2D | null;
  moveTimer: number;
  // Status effects
  statusSlowLevel?: number; // 0..1 fraction
  attachedBooks?: AttachedBook[];
}

export interface Projectile extends GameObject {
  ownerId: string; // To know who shot it
  damage: number;
  lifeSpan: number;
  sprite?: string; // optional sprite for image-based projectiles
  // Optional text projectile fields (when subject is None)
  text?: string;
  angle?: number; // radians
  rotationSpeed?: number; // radians per tick
  fontSize?: number; // px
  // Subject-specific behavior
  behavior?: 'orbit' | 'hazard' | 'splitter' | 'tape' | 'cone';
  anchorOwnerId?: string; // who to orbit / anchor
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
  dirX?: number;
  dirY?: number;
  length?: number;
  maxLength?: number;
  growPerTick?: number;
  width?: number;
  tipLength?: number;
  bodyColor?: string;
  tipColor?: string;
  tipDamagePerTick?: number;
  bodyDamagePerTick?: number;
  // Drama cone fields
  angleWidth?: number;
  range?: number;
  slowFactorOwner?: number;
  slowFactorTargets?: number;
  tickDamage?: number;
  // Ballistic fields (for P.E.)
  z?: number; // vertical height for lob visuals
  vz?: number; // vertical velocity
  gravity?: number; // gravity per tick
}

export interface AttachedBook {
  expiresAt: number; // ms epoch
  angle: number; // radians around target center
  distance: number; // px from center
  durationMs?: number; // used by client to compute shrink
  sprite?: string; // optional sprite to render
}

export interface Item {
  id: string;
  kind: string; // e.g., 'math', 'physics', etc.
  position: Vector2D;
  radius: number;
  sprite?: string; // optional image path under /items
}
