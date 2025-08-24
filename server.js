import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from "@google/genai";

// --- Server Setup ---
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: '*'}
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Serve built client if available; fall back to project root during local dev
const distPath = path.join(__dirname, 'dist');
const staticRoot = fs.existsSync(distPath) ? distPath : path.join(__dirname, '/');
app.use(express.static(staticRoot));
// Always expose /faces for avatars during dev and prod
const publicFacesDir = path.join(__dirname, 'public', 'faces');
if (fs.existsSync(publicFacesDir)) {
    app.use('/faces', express.static(publicFacesDir, {
        setHeaders: (res) => {
            res.set('Cache-Control', 'no-store');
        }
    }));
}
// Expose /items sprites for ground items
const publicItemsDir = path.join(__dirname, 'public', 'items');
if (fs.existsSync(publicItemsDir)) {
    app.use('/items', express.static(publicItemsDir, {
        setHeaders: (res) => {
            res.set('Cache-Control', 'no-store');
        }
    }));
}
// SPA fallback, but let Socket.IO endpoints pass through
app.get('*', (req, res, next) => {
    if (req.path.startsWith('/socket.io')) return next();
    return res.sendFile(path.join(staticRoot, 'index.html'));
});

// --- Avatar Faces Setup ---
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);
function findFaceFiles() {
    const candidates = [
        path.join(staticRoot, 'faces'),
        path.join(__dirname, 'public', 'faces')
    ];
    for (const dir of candidates) {
        try {
            if (fs.existsSync(dir)) {
                const files = fs.readdirSync(dir)
                    .filter(name => imageExtensions.has(path.extname(name).toLowerCase()));
                if (files.length > 0) {
                    return files;
                }
            }
        } catch {}
    }
    return [];
}
const faceFiles = findFaceFiles();
function pickRandomFace() {
    if (!faceFiles || faceFiles.length === 0) return undefined;
    const idx = Math.floor(Math.random() * faceFiles.length);
    return `/faces/${faceFiles[idx]}`;
}

function deriveNameFromAvatar(avatarPath) {
    try {
        if (!avatarPath) return 'Player';
        const base = path.basename(avatarPath).replace(/\.[^/.]+$/, '');
        const tokens = base.split(/[^A-Za-z0-9]+/).filter(Boolean);
        if (tokens.length === 0) return 'Player';
        const last = tokens[tokens.length - 1];
        return last.charAt(0).toUpperCase() + last.slice(1);
    } catch {
        return 'Player';
    }
}

// --- Gemini AI Setup ---
const API_KEY = process.env.API_KEY;
const ai = API_KEY ? new GoogleGenAI({ apiKey: API_KEY }) : null;
const fallbackNames = [
    'Void', 'Specter', 'Wraith', 'Glitch', 'Rogue', 'Cipher', 'Jinx',
    'Blaze', 'Shade', 'Vector', 'Phantom', 'Zero', 'Apex', 'Raptor', 'Omen'
];
const generateEnemyNames = async (count) => {
  if (!ai) {
    console.warn("Gemini API key not found. Using fallback names.");
    return fallbackNames.slice(0, count);
  }
  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Generate ${count} unique, single-word, cool gamer tags for AI opponents.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT, properties: { names: { type: Type.ARRAY, items: { type: Type.STRING } } }
        },
      },
    });
    const result = JSON.parse(response.text);
    return result.names.slice(0, count);
  } catch (error) {
    console.error("Error generating enemy names with Gemini:", error);
    return fallbackNames.slice(0, count);
  }
};


// --- Game Constants ---
const ARENA_WIDTH = 4000;
const ARENA_HEIGHT = 4000;
const PLAYER_RADIUS = 20;
const ENEMY_RADIUS = 20;
const PROJECTILE_RADIUS = 6;
const PLAYER_SPEED = 4;
const ENEMY_SPEED = 2;
const PROJECTILE_SPEED = 10;
const PLAYER_MAX_HEALTH = 100;
const ENEMY_MAX_HEALTH = 50;
const PROJECTILE_DAMAGE = 10;
const PROJECTILE_LIFESPAN = 150;
const RESPAWN_TIME_MS = 5000;
const NUM_ENEMIES = 15;
const ENEMY_AI_CHANGE_INTERVAL = 120;
const GAME_TICK_RATE = 1000 / 60; // 60 FPS
const SHOOT_COOLDOWN_MS = 200; // limit shots per player
const MAX_ACTIVE_PROJECTILES_PER_PLAYER = 25; // cap per owner
const DASH_DISTANCE = 200; // total distance covered during dash
const DASH_DURATION_MS = 220; // duration of dash
const DASH_COOLDOWN_MS = 3000; // base cooldown between dashes
const DASH_SPEED_PER_MS = DASH_DISTANCE / DASH_DURATION_MS;
// English book attach constants
const ENGLISH_BOOK_SLOW_PER = 0.05; // 5% per attached book
const ENGLISH_BOOK_MAX_SLOW = 0.6;  // cap at 60%
const ENGLISH_BOOK_DURATION_MS = 2000; // each hit refreshes all books to this TTL (shorter)
// Math charge constants
const MATH_MAX_CHARGE_MS = 2000; // full charge in 2s
const MATH_MIN_SPEED = PROJECTILE_SPEED * 1.2;
const MATH_MAX_SPEED = PROJECTILE_SPEED * 2.5;
const MATH_MIN_DAMAGE = 18;
const MATH_MAX_DAMAGE = 50;
const MATH_MIN_LIFESPAN = 120;
const MATH_MAX_LIFESPAN = 220;
const MATH_COOLDOWN_MS = 1500; // after firing
const MATH_EQUATIONS = [
  'f(x)=ax^2+bx+c',
  'sin^2θ+cos^2θ=1',
  'a^2+b^2=c^2'
];

// --- Game State ---
let players = {};
let enemies = [];
let projectiles = [];
let items = [];
const ownerActiveProjectileCounts = new Map();
const SUBJECTS = [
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
const MAX_SUBJECT_XP = 100;
// --- Text projectile setup (for players without a subject) ---
const TEXT_WORDS = ["BUILD", "CODE", "DESIGN", "MAKE", "REFLECT"];


// --- Game Logic ---

function spawnPlayer(socket) {
    const avatar = pickRandomFace();
    players[socket.id] = {
        id: socket.id,
        name: deriveNameFromAvatar(avatar),
        position: { x: Math.random() * ARENA_WIDTH, y: Math.random() * ARENA_HEIGHT },
        velocity: { x: 0, y: 0 },
        radius: PLAYER_RADIUS,
        color: '#00FFFF',
        avatar,
        health: PLAYER_MAX_HEALTH,
        maxHealth: PLAYER_MAX_HEALTH,
        isDead: false,
        respawnTimer: 0,
        kills: 0,
        inputs: {},
        lastDashAt: 0,
        isDashing: false,
        dashRemainingMs: 0,
        lastMoveDirection: { x: 1, y: 0 },
        subjectXp: Object.fromEntries(SUBJECTS.map(s => [s.key, 0])),
    };
}

async function spawnInitialEnemies() {
    console.log('Generating enemy names...');
    const names = await generateEnemyNames(NUM_ENEMIES);
    enemies = [];
    for (let i = 0; i < NUM_ENEMIES; i++) {
        spawnEnemy(names[i] || `Bot ${i + 1}`);
    }
    console.log('Enemies spawned.');
}

function spawnEnemy(name) {
    enemies.push({
      id: `enemy-${Math.random()}`, name: name,
      position: { x: Math.random() * ARENA_WIDTH, y: Math.random() * ARENA_HEIGHT },
      velocity: { x: 0, y: 0 }, radius: ENEMY_RADIUS, color: '#FF4136',
      health: ENEMY_MAX_HEALTH, maxHealth: ENEMY_MAX_HEALTH,
      moveTimer: 0
    });
}

// --- Items ---
function normalizeSubjectKey(name) {
    const raw = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const map = {
        pe: 'pe', physicaleducation: 'pe',
        english: 'english',
        design: 'design',
        coding: 'coding', code: 'coding',
        physics: 'physics',
        chemistry: 'chemistry',
        biology: 'biology',
        math: 'math', mathematics: 'math',
        art: 'art',
        drama: 'drama'
    };
    return map[raw] || raw;
}
function loadItemKinds() {
    const itemsDir = path.join(__dirname, 'public', 'items');
    try {
        if (fs.existsSync(itemsDir)) {
            const files = fs.readdirSync(itemsDir).filter(f => imageExtensions.has(path.extname(f).toLowerCase()));
            const kinds = files.map(f => ({ kind: path.basename(f, path.extname(f)).toLowerCase(), sprite: `/items/${f}` }));
            if (kinds.length > 0) {
                console.log(`[items] Loaded ${kinds.length} item sprites from /public/items`);
                return kinds;
            }
        }
    } catch (e) {
        console.warn('[items] Failed to read items dir', e);
    }
    console.log('[items] No sprites found; using fallback kinds');
    return [
        { kind: 'math', sprite: undefined },
        { kind: 'physics', sprite: undefined },
        { kind: 'english', sprite: undefined }
    ];
}
let itemKinds = loadItemKinds();

function spawnItemAt(position) {
    const def = itemKinds[Math.floor(Math.random() * itemKinds.length)];
    const item = {
        id: `item-${Math.random()}`,
        kind: def.kind,
        position: { x: position.x, y: position.y },
        radius: 14,
        sprite: def.sprite
    };
    items.push(item);
    console.log(`[drop] Spawned item`, item);
}

function gameLoop() {
    // Update player positions based on inputs
    for (const id in players) {
        const player = players[id];
        if (player.isDead) {
            player.respawnTimer -= GAME_TICK_RATE;
            if (player.respawnTimer <= 0) {
                player.health = PLAYER_MAX_HEALTH;
                player.isDead = false;
                player.position = { x: Math.random() * ARENA_WIDTH, y: Math.random() * ARENA_HEIGHT };
            }
            continue;
        }

        const inputs = player.inputs;
        // Apply owner slow if channeling Drama cone or Math charging
        let speedMul = 1;
        if (projectiles.some(p => p.behavior === 'cone' && p.anchorOwnerId === id)) {
            speedMul *= 0.4; // stronger slow while using the cone
        }
        // Slow while charging Math
        if (player.mathChargingStart) {
            speedMul *= 0.6;
        }
        // Apply English book slow stacks
        if (Array.isArray(player.attachedBooks) && player.attachedBooks.length > 0) {
            const now = Date.now();
            const active = player.attachedBooks.filter(b => b.expiresAt > now);
            const slow = Math.min(ENGLISH_BOOK_MAX_SLOW, active.length * ENGLISH_BOOK_SLOW_PER);
            speedMul *= Math.max(0.1, 1 - slow);
        }
        player.velocity = { x: 0, y: 0 };
        if (inputs.w) player.velocity.y = -PLAYER_SPEED * speedMul;
        if (inputs.s) player.velocity.y =  PLAYER_SPEED * speedMul;
        if (inputs.a) player.velocity.x = -PLAYER_SPEED * speedMul;
        if (inputs.d) player.velocity.x =  PLAYER_SPEED * speedMul;

        // Update last non-zero move direction
        if (player.velocity.x !== 0 || player.velocity.y !== 0) {
            const len = Math.hypot(player.velocity.x, player.velocity.y) || 1;
            player.lastMoveDirection = { x: player.velocity.x / len, y: player.velocity.y / len };
        }

        // Start dash if requested and off cooldown
        if (player.pendingDash) {
            const now = Date.now();
            const subjKey = normalizeSubjectKey(player.subject || '');
            const dashCd = subjKey === 'pe' ? Math.floor(DASH_COOLDOWN_MS / 2) : DASH_COOLDOWN_MS;
            if (!player.lastDashAt || now - player.lastDashAt >= dashCd) {
                // Prefer last non-zero move direction; fallback to aim; default right
                let dir = player.lastMoveDirection;
                if (!dir || (dir.x === 0 && dir.y === 0)) {
                    if (typeof player.lastAimAngle === 'number') {
                        dir = { x: Math.cos(player.lastAimAngle), y: Math.sin(player.lastAimAngle) };
                    } else {
                        dir = { x: 1, y: 0 };
                    }
                }
                player.isDashing = true;
                player.dashRemainingMs = DASH_DURATION_MS;
                player.lastDashAt = now;
                // Optionally zero out normal velocity during dash
                player.velocity = { x: 0, y: 0 };
            }
            player.pendingDash = false;
        }

        // Apply movement: dash takes precedence while active, otherwise normal move
        if (player.isDashing && player.dashRemainingMs > 0) {
            const movePerTick = DASH_SPEED_PER_MS * GAME_TICK_RATE;
            const dir = player.lastMoveDirection || { x: 1, y: 0 };
            player.position.x = Math.max(player.radius, Math.min(ARENA_WIDTH - player.radius, player.position.x + dir.x * movePerTick));
            player.position.y = Math.max(player.radius, Math.min(ARENA_HEIGHT - player.radius, player.position.y + dir.y * movePerTick));
            player.dashRemainingMs -= GAME_TICK_RATE;
            if (player.dashRemainingMs <= 0) {
                player.isDashing = false;
                player.dashRemainingMs = 0;
            }
        } else {
            player.position.x = Math.max(player.radius, Math.min(ARENA_WIDTH - player.radius, player.position.x + player.velocity.x));
            player.position.y = Math.max(player.radius, Math.min(ARENA_HEIGHT - player.radius, player.position.y + player.velocity.y));
        }
    }

    // Update enemies
    enemies.forEach(enemy => {
        enemy.moveTimer--;
        if(enemy.moveTimer <= 0) {
            const angle = Math.random() * 2 * Math.PI;
            enemy.velocity = {x: Math.cos(angle) * ENEMY_SPEED, y: Math.sin(angle) * ENEMY_SPEED};
            enemy.moveTimer = ENEMY_AI_CHANGE_INTERVAL;
        }
        let enemySpeedMul = 1;
        if (Array.isArray(enemy.attachedBooks) && enemy.attachedBooks.length > 0) {
            const now = Date.now();
            const active = enemy.attachedBooks.filter(b => b.expiresAt > now);
            const slow = Math.min(ENGLISH_BOOK_MAX_SLOW, active.length * ENGLISH_BOOK_SLOW_PER);
            enemySpeedMul *= Math.max(0.1, 1 - slow);
        }
        enemy.position.x = Math.max(enemy.radius, Math.min(ARENA_WIDTH - enemy.radius, enemy.position.x + enemy.velocity.x * enemySpeedMul));
        enemy.position.y = Math.max(enemy.radius, Math.min(ARENA_HEIGHT - enemy.radius, enemy.position.y + enemy.velocity.y * enemySpeedMul));
    });

    // Update projectiles & check collisions
    projectiles = projectiles.filter(proj => {
        if (proj.behavior === 'orbit' && proj.anchorOwnerId && players[proj.anchorOwnerId]) {
            const anchor = players[proj.anchorOwnerId];
            proj.angle = (proj.angle || 0) + (proj.orbitAngularSpeed || 0);
            const r = proj.orbitRadius || 40;
            proj.position.x = anchor.position.x + Math.cos(proj.angle) * r;
            proj.position.y = anchor.position.y + Math.sin(proj.angle) * r;
        } else if (proj.behavior === 'tape' && proj.anchorOwnerId && players[proj.anchorOwnerId]) {
            const anchor = players[proj.anchorOwnerId];
            proj.position = { x: anchor.position.x, y: anchor.position.y };
            // grow length up to max
            proj.length = Math.min(proj.maxLength || 150, (proj.length || 0) + (proj.growPerTick || 10));
            // Update direction based on latest aim
            if (typeof anchor.lastAimAngle === 'number') {
                proj.dirX = Math.cos(anchor.lastAimAngle);
                proj.dirY = Math.sin(anchor.lastAimAngle);
            }
            // Damage enemies in grey tip segment; reduced damage in yellow body
            const len = proj.length || 0;
            const tipLen = proj.tipLength || 20;
            const w = proj.width || 10;
            const sx = proj.dirX || 1, sy = proj.dirY || 0;
            for (let i = enemies.length - 1; i >= 0; i--) {
                const enemy = enemies[i];
                const px = enemy.position.x - proj.position.x;
                const py = enemy.position.y - proj.position.y;
                const u = (px * sx + py * sy);
                const v = Math.abs(px * (-sy) + py * sx);
                if (u >= Math.max(0, len - tipLen) && u <= len && v <= w) {
                    enemy.health -= (proj.tipDamagePerTick || 2);
                } else if (u >= 0 && u <= Math.max(0, len - tipLen) && v <= w) {
                    enemy.health -= (proj.bodyDamagePerTick || 0.5);
                }
                if (enemy.health <= 0) {
                    const owner = players[proj.anchorOwnerId];
                    if (owner) owner.kills++;
                    const deathPos = { x: enemy.position.x, y: enemy.position.y };
                    enemies.splice(i, 1);
                    // drop item
                    spawnItemAt(deathPos);
                }
            }

            // Damage players (except owner) on contact
            for (const id in players) {
                if (id === proj.anchorOwnerId) continue;
                const p = players[id];
                if (!p || p.isDead) continue;
                const px = p.position.x - proj.position.x;
                const py = p.position.y - proj.position.y;
                const u = (px * sx + py * sy);
                const v = Math.abs(px * (-sy) + py * sx);
                let dmg = 0;
                if (u >= Math.max(0, len - tipLen) && u <= len && v <= w) {
                    dmg = (proj.tipDamagePerTick || 2);
                } else if (u >= 0 && u <= Math.max(0, len - tipLen) && v <= w) {
                    dmg = (proj.bodyDamagePerTick || 0.5);
                }
                if (dmg > 0) {
                    p.health -= dmg;
                    if (p.health <= 0) {
                        p.isDead = true;
                        p.respawnTimer = RESPAWN_TIME_MS;
                        const owner = players[proj.anchorOwnerId];
                        if (owner) owner.kills++;
                        const deathPos = { x: p.position.x, y: p.position.y };
                        spawnItemAt(deathPos);
                    }
                }
            }
        } else if (proj.behavior === 'cone' && proj.anchorOwnerId && players[proj.anchorOwnerId]) {
            const anchor = players[proj.anchorOwnerId];
            proj.position = { x: anchor.position.x, y: anchor.position.y };
            if (typeof anchor.lastAimAngle === 'number') {
                proj.dirX = Math.cos(anchor.lastAimAngle);
                proj.dirY = Math.sin(anchor.lastAimAngle);
            }
            const sx = proj.dirX || 1, sy = proj.dirY || 0;
            const range = proj.range || 200;
            const halfAngle = (proj.angleWidth || (Math.PI / 3)) / 2;
            const cosThresh = Math.cos(halfAngle);
            const baseDmg = proj.tickDamage || 0.2; // slight increase to cone tick damage
            for (let i = enemies.length - 1; i >= 0; i--) {
                const enemy = enemies[i];
                const vx = enemy.position.x - proj.position.x;
                const vy = enemy.position.y - proj.position.y;
                const dist = Math.hypot(vx, vy);
                if (dist <= range) {
                    const dot = (vx * sx + vy * sy) / (dist || 1);
                    if (dot >= cosThresh) {
                        enemy.health -= baseDmg;
                        if (enemy.health <= 0) {
                            const owner = players[proj.anchorOwnerId];
                            if (owner) owner.kills++;
                            const deathPos = { x: enemy.position.x, y: enemy.position.y };
                            enemies.splice(i, 1);
                            spawnItemAt(deathPos);
                            continue;
                        }
                    }
                }
            }
            for (const pid in players) {
                if (pid === proj.anchorOwnerId) continue;
                const pl = players[pid];
                if (!pl || pl.isDead) continue;
                const vx = pl.position.x - proj.position.x;
                const vy = pl.position.y - proj.position.y;
                const dist = Math.hypot(vx, vy);
                if (dist <= range) {
                    const dot = (vx * sx + vy * sy) / (dist || 1);
                    if (dot >= cosThresh) {
                        pl.health -= baseDmg;
                    }
                }
            }
            // Periodic music notes inside the cone (about every 0.5s)
            proj._noteFrames = (proj._noteFrames || 0) + 1;
            if (proj._noteFrames >= 30) { // ~0.5s at 60 FPS
                proj._noteFrames = 0;
                const baseAng = Math.atan2(sy, sx);
                const half = (proj.angleWidth || (Math.PI / 3)) / 2;
                const notesToSpawn = 1 + (Math.random() < 0.35 ? 1 : 0); // sometimes 2
                for (let n = 0; n < notesToSpawn; n++) {
                    const jitter = (Math.random() * 2 - 1) * half; // stay within cone
                    const ang = baseAng + jitter;
                    const sp = PROJECTILE_SPEED * (0.7 + Math.random() * 0.5);
                    projectiles.push({
                        id: `proj-${Math.random()}`,
                        ownerId: proj.anchorOwnerId,
                        position: { x: proj.position.x + sx * 22, y: proj.position.y + sy * 22 },
                        velocity: { x: Math.cos(ang) * sp, y: Math.sin(ang) * sp },
                        radius: 0,
                        color: '#A855F7',
                        text: '♪',
                        fontSize: 18,
                        angle: 0,
                        rotationSpeed: 0,
                        damage: 0.6,
                        lifeSpan: 45
                    });
                }
            }
        } else {
            proj.position.x += proj.velocity.x;
            proj.position.y += proj.velocity.y;
            // Track distance for splitters (Design)
            if (proj.behavior === 'splitter') {
                const step = Math.hypot(proj.velocity.x, proj.velocity.y);
                proj.distanceTraveled = (proj.distanceTraveled || 0) + step;
            }
            // Gravity for P.E.: accelerate downward in screen space (positive y)
            if (typeof proj.gravity === 'number') {
                proj.velocity.y += proj.gravity;
            }
        }
        proj.lifeSpan--;
        if (proj.behavior === 'hazard') {
            // Shrink and damage nearby enemies per tick
            proj.radius = Math.max(4, proj.radius - (proj.shrinkPerTick || 0));
            enemies.forEach(enemy => {
                const dist = Math.hypot(proj.position.x - enemy.position.x, proj.position.y - enemy.position.y);
                if (dist < proj.radius + enemy.radius) {
                    enemy.health -= (proj.damagePerTick || 0);
                }
            });
        }
        if (proj.text) {
            proj.angle = (proj.angle || 0) + (proj.rotationSpeed || 0);
        }

        // Bullet-vs-bullet: regular projectiles die on contact with a Design splitter or Design tape body; splitter/tape persist
        if (proj.behavior !== 'hazard' && proj.behavior !== 'splitter') {
            for (let k = 0; k < projectiles.length; k++) {
                const other = projectiles[k];
                if (other === proj) continue;
                if (other.behavior === 'splitter') {
                    const d = Math.hypot(proj.position.x - other.position.x, proj.position.y - other.position.y);
                    if (d < (proj.radius) + (other.radius || 0)) {
                        const cX = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
                        if (cX > 0) ownerActiveProjectileCounts.set(proj.ownerId, cX - 1);
                        return false; // destroyed by splitter
                    }
                } else if (other.behavior === 'tape') {
                    // Check if proj intersects the yellow tape body rectangle
                    const len = other.length || 0;
                    const width = other.width || 10;
                    const sx = other.dirX || 1, sy = other.dirY || 0;
                    const px = proj.position.x - other.position.x;
                    const py = proj.position.y - other.position.y;
                    // project point onto tape axis
                    const u = (px * sx + py * sy);
                    const v = Math.abs(px * (-sy) + py * sx);
                    if (u >= 0 && u <= Math.max(0, len - (other.tipLength || 20)) && v <= width) {
                        const cX = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
                        if (cX > 0) ownerActiveProjectileCounts.set(proj.ownerId, cX - 1);
                        return false;
                    }
                }
            }
        }

        const isOOB = (proj.position.x < 0 || proj.position.x > ARENA_WIDTH || proj.position.y < 0 || proj.position.y > ARENA_HEIGHT);
        if (isOOB || proj.lifeSpan <= 0) {
            // If Design splitter reaches end or goes OOB, split instead of simple removal
            if (proj.behavior === 'splitter' && !proj.hasSplit) {
                const dir = { x: proj.originalDirX || 1, y: proj.originalDirY || 0 };
                const perp1 = { x: -dir.y, y: dir.x };
                const perp2 = { x: dir.y, y: -dir.x };
                const speed = Math.hypot(proj.velocity.x, proj.velocity.y) || PROJECTILE_SPEED;
                const makeSplit = (perp) => ({
                    id: `proj-${Math.random()}`,
                    ownerId: proj.ownerId,
                    position: { x: proj.position.x, y: proj.position.y },
                    velocity: { x: perp.x * speed, y: perp.y * speed },
                    radius: proj.radius,
                    color: proj.color,
                    damage: proj.damage,
                    lifeSpan: 90
                });
                projectiles.push(makeSplit(perp1));
                projectiles.push(makeSplit(perp2));
                proj.hasSplit = true;
            }
            // If tape ends, just remove
            const c = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
            if (c > 0) ownerActiveProjectileCounts.set(proj.ownerId, c - 1);
            return false;
        }

        // Check enemy hits (skip removal for hazards)
        for(let i = enemies.length - 1; i >= 0; i--) {
            const enemy = enemies[i];
            const dist = Math.hypot(proj.position.x - enemy.position.x, proj.position.y - enemy.position.y);
            if (dist < proj.radius + enemy.radius) {
                enemy.health -= proj.damage;
                // English: attach/refresh books if owner has English subject
                const owner = players[proj.ownerId];
                if (owner && normalizeSubjectKey(owner.subject || '') === 'english') {
                    const now = Date.now();
                    enemy.attachedBooks = enemy.attachedBooks || [];
                    // Add a new visual book at a random angle and small radius
                    enemy.attachedBooks.push({
                        expiresAt: now + ENGLISH_BOOK_DURATION_MS,
                        angle: Math.random() * Math.PI * 2,
                        distance: enemy.radius * (0.6 + Math.random() * 0.4),
                        durationMs: ENGLISH_BOOK_DURATION_MS,
                        sprite: '/items/english.png'
                    });
                    // Refresh all existing books TTL
                    enemy.attachedBooks = enemy.attachedBooks.map(b => ({ ...b, expiresAt: now + ENGLISH_BOOK_DURATION_MS }));
                }
                if(players[proj.ownerId]) {
                    if (enemy.health <= 0) {
                        players[proj.ownerId].kills++;
                        // Award XP in current subject if set; otherwise nothing for now
                        const killer = players[proj.ownerId];
                        if (killer) {
                            const subj = killer.subject || null;
                            if (subj) {
                                const key = normalizeSubjectKey(subj);
                                if (!killer.subjectXp) killer.subjectXp = {};
                                killer.subjectXp[key] = Math.min(MAX_SUBJECT_XP, (killer.subjectXp[key] || 0) + 5);
                            }
                        }
                        const deathPos = { x: enemy.position.x, y: enemy.position.y };
                        enemies.splice(i, 1);
                        // Chance to drop an item (e.g., 60%)
                        // Temporarily make drops always happen for testing
                        const willDrop = true; // Math.random() < 0.6;
                        if (willDrop) {
                          spawnItemAt(deathPos);
                        } else {
                          console.log('[drop] No item dropped');
                        }
                        setTimeout(() => spawnEnemy(`Bot ${Math.floor(Math.random() * 1000)}`), 3000);
                    }
                }
                // If Design splitter hits, spawn perpendicular children and don't remove immediate children here
                if (proj.behavior === 'splitter' && !proj.hasSplit) {
                  const dir = { x: proj.originalDirX || 1, y: proj.originalDirY || 0 };
                  const perp1 = { x: -dir.y, y: dir.x };
                  const perp2 = { x: dir.y, y: -dir.x };
                  const speed = Math.hypot(proj.velocity.x, proj.velocity.y) || PROJECTILE_SPEED;
                  const makeSplit = (perp) => ({
                      id: `proj-${Math.random()}`,
                      ownerId: proj.ownerId,
                      position: { x: proj.position.x, y: proj.position.y },
                      velocity: { x: perp.x * speed, y: perp.y * speed },
                      radius: proj.radius,
                      color: proj.color,
                      damage: proj.damage,
                      lifeSpan: 90
                  });
                  projectiles.push(makeSplit(perp1));
                  projectiles.push(makeSplit(perp2));
                  proj.hasSplit = true;
                }
                const c2 = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
                if (c2 > 0) ownerActiveProjectileCounts.set(proj.ownerId, c2 - 1);
                if (proj.behavior !== 'hazard') {
                  const c2 = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
                  if (c2 > 0) ownerActiveProjectileCounts.set(proj.ownerId, c2 - 1);
                  return false; // projectile is gone
                }
                // For hazards, continue existing
            }
        }
        
        // Check player hits
        for(const id in players) {
            const player = players[id];
            if(id === proj.ownerId || player.isDead) continue;
            
            const dist = Math.hypot(proj.position.x - player.position.x, proj.position.y - player.position.y);
            if(dist < proj.radius + player.radius) {
                player.health -= proj.damage;
                // English: attach/refresh books if owner has English subject
                const owner = players[proj.ownerId];
                if (owner && normalizeSubjectKey(owner.subject || '') === 'english') {
                    const now = Date.now();
                    player.attachedBooks = player.attachedBooks || [];
                    player.attachedBooks.push({
                        expiresAt: now + ENGLISH_BOOK_DURATION_MS,
                        angle: Math.random() * Math.PI * 2,
                        distance: player.radius * (0.6 + Math.random() * 0.4),
                        durationMs: ENGLISH_BOOK_DURATION_MS,
                        sprite: '/items/english.png'
                    });
                    player.attachedBooks = player.attachedBooks.map(b => ({ ...b, expiresAt: now + ENGLISH_BOOK_DURATION_MS }));
                }
                if(player.health <= 0) {
                    player.isDead = true;
                    player.respawnTimer = RESPAWN_TIME_MS;
                    if(players[proj.ownerId]) {
                       players[proj.ownerId].kills++;
                    }
                    // Drop item on player death as well (for testing always drop)
                    const deathPos = { x: player.position.x, y: player.position.y };
                    spawnItemAt(deathPos);
                }
                if (proj.behavior === 'splitter' && !proj.hasSplit) {
                  const dir = { x: proj.originalDirX || 1, y: proj.originalDirY || 0 };
                  const perp1 = { x: -dir.y, y: dir.x };
                  const perp2 = { x: dir.y, y: -dir.x };
                  const speed = Math.hypot(proj.velocity.x, proj.velocity.y) || PROJECTILE_SPEED;
                  const makeSplit = (perp) => ({
                      id: `proj-${Math.random()}`,
                      ownerId: proj.ownerId,
                      position: { x: proj.position.x, y: proj.position.y },
                      velocity: { x: perp.x * speed, y: perp.y * speed },
                      radius: proj.radius,
                      color: proj.color,
                      damage: proj.damage,
                      lifeSpan: 90
                  });
                  projectiles.push(makeSplit(perp1));
                  projectiles.push(makeSplit(perp2));
                  proj.hasSplit = true;
                }
                if (proj.behavior !== 'hazard') {
                  const c3 = ownerActiveProjectileCounts.get(proj.ownerId) || 0;
                  if (c3 > 0) ownerActiveProjectileCounts.set(proj.ownerId, c3 - 1);
                  return false; // projectile is gone
                }
                // hazards persist
            }
        }

        return true;
    });

    // Decay slow effects for players and enemies
    // Cleanup expired attached books
    const nowForCleanup = Date.now();
    for (const id in players) {
        const p = players[id];
        if (Array.isArray(p.attachedBooks)) {
            p.attachedBooks = p.attachedBooks.filter(b => b.expiresAt > nowForCleanup);
        }
    }
    enemies.forEach(e => {
        if (Array.isArray(e.attachedBooks)) {
            e.attachedBooks = e.attachedBooks.filter(b => b.expiresAt > nowForCleanup);
        }
    });

    // Players pick up items on collision
    if (items.length > 0) {
        const remainingItems = [];
        for (const item of items) {
            let picked = false;
            for (const id in players) {
                const player = players[id];
                if (player.isDead) continue;
                const dist = Math.hypot(item.position.x - player.position.x, item.position.y - player.position.y);
                if (dist < item.radius + player.radius) {
                    player.subject = item.kind; // already lowercase
                    // Initialize XP map if needed
                    if (!player.subjectXp) player.subjectXp = {};
                    io.to(id).emit('pickup', { kind: item.kind });
                    console.log(`[pickup] ${id} -> ${item.kind}`);
                    picked = true;
                    break;
                }
            }
            if (!picked) remainingItems.push(item);
        }
        items = remainingItems;
    }


    // Throttle broadcast to ~30 fps to reduce bandwidth
    if (!global.lastBroadcast || Date.now() - global.lastBroadcast >= 33) {
        global.lastBroadcast = Date.now();
        // Compute derived dash cooldown values per player for UI
        const playersForClient = {};
        for (const id in players) {
            const p = players[id];
            const last = p.lastDashAt || 0;
            const elapsed = Date.now() - last;
            const subjKey = normalizeSubjectKey(p.subject || '');
            const dashTotal = subjKey === 'pe' ? Math.floor(DASH_COOLDOWN_MS / 2) : DASH_COOLDOWN_MS;
            const remaining = Math.max(0, dashTotal - elapsed);
            playersForClient[id] = { ...p, dashCooldownMs: remaining, dashCooldownTotalMs: dashTotal };
        }
        io.emit('state', { players: playersForClient, enemies, projectiles, items });
    }
}

// --- Socket.IO Handling ---
io.on('connection', (socket) => {
    console.log(`Player connected: ${socket.id}`);
    spawnPlayer(socket);

    socket.on('input', (inputs) => {
        if (players[socket.id]) {
            // Normalize input keys and special commands
            const normalized = {
                w: Boolean(inputs.w),
                a: Boolean(inputs.a),
                s: Boolean(inputs.s),
                d: Boolean(inputs.d),
                _dashRequested: Boolean(inputs._dashRequested)
            };
            players[socket.id].inputs = normalized;
            // Also store aim vector if provided
            if (typeof inputs._aimDx === 'number' && typeof inputs._aimDy === 'number') {
                const angle = Math.atan2(inputs._aimDy, inputs._aimDx);
                players[socket.id].lastAimAngle = angle;
                // Track magnitude to scale certain abilities (e.g., P.E. throw distance)
                players[socket.id].lastAimMagnitude = Math.hypot(inputs._aimDx, inputs._aimDy);
            }
            // Edge-triggered dash: queue pending dash this tick
            if (inputs._dashRequested) {
                players[socket.id].pendingDash = true;
            }
        }
    });

    // Receive continuous aim updates (used by Design tape)
    socket.on('aim', (angle) => {
        const p = players[socket.id];
        if (!p) return;
        p.lastAimAngle = angle;
    });

    // Release event to fire Math sniper based on charge
    socket.on('shootRelease', (angle) => {
        const player = players[socket.id];
        if (!player || player.isDead) return;
        const subjKey = normalizeSubjectKey(player.subject || '');
        if (subjKey !== 'math') return;
        const now = Date.now();
        const last = player.lastShotAt || 0;
        // Enforce cooldown on release regardless of charge
        if (now - last < MATH_COOLDOWN_MS) return;
        // Require a charge to be in progress to fire
        if (!player.mathChargingStart) return;
        const chargeMs = Math.min(MATH_MAX_CHARGE_MS, Math.max(0, (player.mathChargingStart ? now - player.mathChargingStart : 0)));
        const t = Math.min(1, chargeMs / MATH_MAX_CHARGE_MS);
        // Scale parameters
        const speed = MATH_MIN_SPEED + (MATH_MAX_SPEED - MATH_MIN_SPEED) * t;
        const damage = Math.round(MATH_MIN_DAMAGE + (MATH_MAX_DAMAGE - MATH_MIN_DAMAGE) * t);
        const lifeSpan = Math.round(MATH_MIN_LIFESPAN + (MATH_MAX_LIFESPAN - MATH_MIN_LIFESPAN) * t);
        const text = player.mathEquation || 'y=mx+b';
        const base = {
            id: `proj-${Math.random()}`,
            ownerId: socket.id,
            position: { ...player.position },
            velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
            radius: 0,
            color: '#FDE68A',
            damage,
            lifeSpan,
            text,
            fontSize: 18,
            angle: angle,
            rotationSpeed: 0
        };
        const currentCount = ownerActiveProjectileCounts.get(socket.id) || 0;
        if (currentCount < MAX_ACTIVE_PROJECTILES_PER_PLAYER) {
            projectiles.push(base);
            ownerActiveProjectileCounts.set(socket.id, currentCount + 1);
            player.lastShotAt = now; // apply cooldown
        }
        // Reset charge state
        player.mathChargingStart = undefined;
        player.mathChargeMs = 0;
        player.mathEquationProgress = 0;
        player.mathEquation = undefined;
    });

    socket.on('shoot', (angle) => {
        const player = players[socket.id];
        if (player && !player.isDead) {
            const now = Date.now();
            const last = player.lastShotAt || 0;
            const subjKey = normalizeSubjectKey(player.subject || '');
            const subjectCooldown = subjKey === 'coding' ? 60 : (subjKey === 'physics' ? 2500 : (subjKey === 'drama' ? 0 : SHOOT_COOLDOWN_MS));
            // For Physics: allow re-cast early if all orbiting bullets are gone
            let hasActiveOrbiters = false;
            if (subjKey === 'physics') {
                hasActiveOrbiters = projectiles.some(p => p.behavior === 'orbit' && p.anchorOwnerId === socket.id);
            }
            if (subjKey === 'math') {
                // Allow updates while holding charge; disallow starting when in cooldown
                const isCharging = Boolean(player.mathChargingStart);
                if (!isCharging && (now - last < MATH_COOLDOWN_MS)) return;
            } else {
                if (now - last < subjectCooldown && (subjKey !== 'physics' || hasActiveOrbiters)) return;
            }
            const currentCount = ownerActiveProjectileCounts.get(socket.id) || 0;
            const capacityLeft = Math.max(0, MAX_ACTIVE_PROJECTILES_PER_PLAYER - currentCount);
            if (capacityLeft <= 0) return;
            // For subjects that fire instantly, record lastShotAt now
            if (subjKey !== 'math') player.lastShotAt = now;
            const base = {
                id: `proj-${Math.random()}`,
                ownerId: socket.id,
                position: { ...player.position },
                velocity: { x: Math.cos(angle) * PROJECTILE_SPEED, y: Math.sin(angle) * PROJECTILE_SPEED },
                radius: PROJECTILE_RADIUS,
                color: '#7FDBFF',
                damage: PROJECTILE_DAMAGE,
                lifeSpan: PROJECTILE_LIFESPAN
            };
            let spawnedCount = 0;
            if (!player.subject) {
                const word = TEXT_WORDS[Math.floor(Math.random() * TEXT_WORDS.length)];
                if (capacityLeft >= 1) {
                  projectiles.push({
                    ...base,
                    text: word,
                    radius: 0, // text will set its own size
                    color: '#FFFFFF',
                    angle: 0,
                    rotationSpeed: 0.06,
                    fontSize: 20
                  });
                  spawnedCount += 1;
                }
            } else if (normalizeSubjectKey(player.subject) === 'coding') {
                // Digital stream: fixed lanes with staggered emission
                const forward = { x: Math.cos(angle), y: Math.sin(angle) };
                const perp = { x: -forward.y, y: forward.x };
                const lanes = 5;
                const spacing = 10; // lateral spacing between lanes
                const laneSpeed = PROJECTILE_SPEED * 1.2;
                if (typeof player.codingLaneIdx !== 'number') player.codingLaneIdx = 0;
                // Emit one per shot for a continuous stream; jitter within the lane
                const perShot = Math.min(capacityLeft, 1);
                for (let i = 0; i < perShot; i++) {
                  const lane = (player.codingLaneIdx + i) % lanes;
                  let lateral = (lane - (lanes - 1) / 2) * spacing;
                  lateral += (Math.random() * 2 - 1) * 2; // +/-2px lane jitter
                  const forwardOffset = 6 + Math.random() * 10; // staggered start offset
                  const pos = {
                    x: player.position.x + perp.x * lateral + forward.x * forwardOffset,
                    y: player.position.y + perp.y * lateral + forward.y * forwardOffset,
                  };
                  const bit = Math.random() < 0.5 ? '0' : '1';
                  const angleJitter = (Math.random() * 0.1 - 0.05); // small ± jitter
                  const vx = Math.cos(angle + angleJitter);
                  const vy = Math.sin(angle + angleJitter);
                  const speedJitter = laneSpeed * (0.95 + Math.random() * 0.1);
                  projectiles.push({
                    ...base,
                    position: pos,
                    velocity: { x: vx * speedJitter, y: vy * speedJitter },
                    radius: 0,
                    color: '#32CD32',
                    text: bit,
                    fontSize: 16,
                    angle: 0,
                    rotationSpeed: 0,
                    damage: 2.25,
                    lifeSpan: 45
                  });
                  spawnedCount += 1;
                }
                player.codingLaneIdx = (player.codingLaneIdx + perShot) % lanes;
            } else if (normalizeSubjectKey(player.subject) === 'math') {
                // Begin charging: set charge start and equation; do not fire yet
                if (!player.mathChargingStart) {
                  player.mathChargingStart = now;
                  player.mathEquation = MATH_EQUATIONS[Math.floor(Math.random() * MATH_EQUATIONS.length)];
                  player.mathEquationProgress = 0;
                  player.mathChargeMs = 0;
                } else {
                  // update charge while holding
                  const held = Math.min(MATH_MAX_CHARGE_MS, now - player.mathChargingStart);
                  player.mathChargeMs = held;
                  const eq = player.mathEquation || '';
                  player.mathEquationProgress = Math.min(1, eq.length > 0 ? held / MATH_MAX_CHARGE_MS : 0);
                }
                // Do not spawn projectile now
                spawnedCount += 0;
            } else if (normalizeSubjectKey(player.subject) === 'physics') {
                // Multiple rings farther out, mixed sizes/damage, slight speed variance, alternating directions
                const rings = [
                    { count: 4, radius: 70,  speed: 0.11, dir: 1 },
                    { count: 5, radius: 100, speed: 0.08, dir: -1 },
                    { count: 6, radius: 130, speed: 0.06, dir: 1 },
                ];
                const offset = Math.random() * Math.PI * 2;
                for (const ring of rings) {
                    for (let i = 0; i < ring.count; i++) {
                        if (spawnedCount >= capacityLeft) break;
                        const theta = offset + (i / ring.count) * Math.PI * 2 + (Math.random() * 0.15 - 0.075);
                        // Size/damage mix
                        const roll = Math.random();
                        let rad = 5;
                        let dmg = 5;
                        if (roll < 0.2) {       // 20% big
                            rad = 9 + Math.random() * 2;   // 9-11
                            dmg = 9;                        // higher damage
                        } else if (roll < 0.7) { // 50% normal
                            rad = 5 + Math.random() * 1.5; // 5-6.5
                            dmg = 6;
                        } else {                // 30% small
                            rad = 3 + Math.random() * 1.5; // 3-4.5
                            dmg = 4;
                        }
                        const speedVar = ring.speed * (0.9 + Math.random() * 0.2) * ring.dir;
                        projectiles.push({
                            ...base,
                            position: { x: player.position.x + Math.cos(theta) * ring.radius, y: player.position.y + Math.sin(theta) * ring.radius },
                            velocity: { x: 0, y: 0 },
                            radius: rad,
                            color: '#93C5FD',
                            damage: dmg,
                            lifeSpan: 210,
                            behavior: 'orbit',
                            anchorOwnerId: socket.id,
                            orbitRadius: ring.radius,
                            angle: theta,
                            orbitAngularSpeed: speedVar
                        });
                        spawnedCount += 1;
                    }
                }
            } else if (normalizeSubjectKey(player.subject) === 'design') {
                // Tape measure: anchored to player, extends outward. Tip (grey) damages, body (yellow) destroys bullets.
                if (capacityLeft >= 1) {
                  const dir = { x: Math.cos(angle), y: Math.sin(angle) };
                  projectiles.push({
                    ...base,
                    position: { x: player.position.x, y: player.position.y },
                    velocity: { x: 0, y: 0 },
                    radius: 0,
                    color: '#FDE68A',
                    damage: 0,
                    lifeSpan: 90,
                    behavior: 'tape',
                    anchorOwnerId: socket.id,
                    dirX: dir.x,
                    dirY: dir.y,
                    length: 0,
                    maxLength: 200,
                    growPerTick: 16,
                    width: 10,
                    tipLength: 22,
                    bodyColor: '#FACC15', // yellow
                    tipColor: '#9CA3AF',  // gray
                    tipDamagePerTick: 2,
                    bodyDamagePerTick: 0.5
                  });
                  spawnedCount += 1;
                }
            } else if (normalizeSubjectKey(player.subject) === 'drama') {
                // Spawn or refresh a cone; ignore projectile cap for visualization
                const existingCone = projectiles.find(p => p.behavior === 'cone' && p.anchorOwnerId === socket.id);
                const range = 250;
                const width = Math.PI / 3; // 60 degrees total
                const dir = { x: Math.cos(angle), y: Math.sin(angle) };
                if (existingCone) {
                    existingCone.lifeSpan = 20;
                    existingCone.dirX = dir.x;
                    existingCone.dirY = dir.y;
                } else {
                    projectiles.push({
                        ...base,
                        position: { ...player.position },
                        velocity: { x: 0, y: 0 },
                        radius: 0,
                        color: '#6D28D9',
                        damage: 0,
                        lifeSpan: 20,
                        behavior: 'cone',
                        anchorOwnerId: socket.id,
                        dirX: dir.x,
                        dirY: dir.y,
                        range: range,
                        angleWidth: width
                    });
                }
                // Do not count cones against projectile cap
                spawnedCount += 0;
            } else if (normalizeSubjectKey(player.subject) === 'english') {
                if (capacityLeft >= 1) {
                  projectiles.push({
                    ...base,
                    radius: 9,
                    color: '#FBBF24',
                    sprite: '/items/english.png',
                    damage: 2,
                    lifeSpan: 90
                  });
                  spawnedCount += 1;
                }
            } else if (normalizeSubjectKey(player.subject) === 'pe') {
                if (capacityLeft >= 1) {
                  // Axe-like arc: velocity set from aim; apply constant gravity downward (positive y)
                  const aimMag = Math.max(100, Math.min(600, player.lastAimMagnitude || 300));
                  const speed = PROJECTILE_SPEED * (0.8 + (aimMag - 100) / 500 * 0.8); // 0.8x .. 1.6x
                  const vx = Math.cos(angle) * speed;
                  const vy = Math.sin(angle) * speed - 6; // give it initial lift
                  projectiles.push({
                    ...base,
                    velocity: { x: vx, y: vy },
                    radius: 16,
                    color: '#F59E0B',
                    sprite: '/items/pe.png',
                    damage: 12,
                    lifeSpan: 220,
                    gravity: 0.4 // pulls y down each tick
                  });
                  spawnedCount += 1;
                }
            } else if (normalizeSubjectKey(player.subject) === 'chemistry') {
                if (capacityLeft >= 1) {
                  projectiles.push({
                    ...base,
                    velocity: { x: 0, y: 0 },
                    radius: 40,
                    color: '#F59E0B',
                    damage: 0,
                    damagePerTick: 1,
                    lifeSpan: 265,
                    behavior: 'hazard',
                    shrinkPerTick: 0.15
                  });
                  spawnedCount += 1;
                }
            } else {
                if (capacityLeft >= 1) {
                  // Default non-subject projectile
                  // Tag English hits by owner subject check in collision logic
                  projectiles.push(base);
                  spawnedCount += 1;
                }
            }
            if (spawnedCount > 0) ownerActiveProjectileCounts.set(socket.id, currentCount + spawnedCount);
        }
    });

    socket.on('disconnect', () => {
        console.log(`Player disconnected: ${socket.id}`);
        delete players[socket.id];
    });

    socket.on('cycleSubject', () => {
        const p = players[socket.id];
        if (!p) return;
        const keys = SUBJECTS.map(s => s.key);
        const cur = normalizeSubjectKey(p.subject || '');
        const idx = Math.max(0, keys.indexOf(cur));
        const next = keys[(idx + 1) % keys.length];
        p.subject = next;
        console.log(`[cycle] ${socket.id} -> ${next}`);
    });
});

// --- Server Start ---
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
    spawnInitialEnemies();
    setInterval(gameLoop, GAME_TICK_RATE);
});
