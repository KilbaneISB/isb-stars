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
const DASH_COOLDOWN_MS = 5000; // cooldown between dashes
const DASH_SPEED_PER_MS = DASH_DISTANCE / DASH_DURATION_MS;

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
        player.velocity = { x: 0, y: 0 };
        if (inputs.w) player.velocity.y = -PLAYER_SPEED;
        if (inputs.s) player.velocity.y = PLAYER_SPEED;
        if (inputs.a) player.velocity.x = -PLAYER_SPEED;
        if (inputs.d) player.velocity.x = PLAYER_SPEED;

        // Update last non-zero move direction
        if (player.velocity.x !== 0 || player.velocity.y !== 0) {
            const len = Math.hypot(player.velocity.x, player.velocity.y) || 1;
            player.lastMoveDirection = { x: player.velocity.x / len, y: player.velocity.y / len };
        }

        // Start dash if requested and off cooldown
        if (inputs._dashRequested) {
            const now = Date.now();
            if (!player.lastDashAt || now - player.lastDashAt >= DASH_COOLDOWN_MS) {
                const dir = player.lastMoveDirection || { x: 1, y: 0 };
                player.isDashing = true;
                player.dashRemainingMs = DASH_DURATION_MS;
                player.lastDashAt = now;
                // Optionally zero out normal velocity during dash
                player.velocity = { x: 0, y: 0 };
            }
            inputs._dashRequested = false;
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
        enemy.position.x = Math.max(enemy.radius, Math.min(ARENA_WIDTH - enemy.radius, enemy.position.x + enemy.velocity.x));
        enemy.position.y = Math.max(enemy.radius, Math.min(ARENA_HEIGHT - enemy.radius, enemy.position.y + enemy.velocity.y));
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
        } else {
            proj.position.x += proj.velocity.x;
            proj.position.y += proj.velocity.y;
            // Track distance for splitters (Design)
            if (proj.behavior === 'splitter') {
                const step = Math.hypot(proj.velocity.x, proj.velocity.y);
                proj.distanceTraveled = (proj.distanceTraveled || 0) + step;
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
        io.emit('state', { players, enemies, projectiles, items });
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
        }
    });

    socket.on('shoot', (angle) => {
        const player = players[socket.id];
        if (player && !player.isDead) {
            const now = Date.now();
            const last = player.lastShotAt || 0;
            const subjKey = normalizeSubjectKey(player.subject || '');
            const subjectCooldown = subjKey === 'coding' ? 60 : (subjKey === 'physics' ? 2500 : SHOOT_COOLDOWN_MS);
            // For Physics: allow re-cast early if all orbiting bullets are gone
            let hasActiveOrbiters = false;
            if (subjKey === 'physics') {
                hasActiveOrbiters = projectiles.some(p => p.behavior === 'orbit' && p.anchorOwnerId === socket.id);
            }
            if (now - last < subjectCooldown && (subjKey !== 'physics' || hasActiveOrbiters)) return;
            const currentCount = ownerActiveProjectileCounts.get(socket.id) || 0;
            const capacityLeft = Math.max(0, MAX_ACTIVE_PROJECTILES_PER_PLAYER - currentCount);
            if (capacityLeft <= 0) return;
            player.lastShotAt = now;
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
                    damagePerTick: 2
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
