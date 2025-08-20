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
  kills: number;
  isDead?: boolean; // Optional on client, but sent from server
  respawnTimer?: number;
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
}
