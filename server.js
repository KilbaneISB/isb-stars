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
    app.use('/faces', express.static(publicFacesDir));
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

// --- Game State ---
let players = {};
let enemies = [];
let projectiles = [];

// --- Game Logic ---

function spawnPlayer(socket) {
    players[socket.id] = {
        id: socket.id,
        name: 'Player', // Can be customized later
        position: { x: Math.random() * ARENA_WIDTH, y: Math.random() * ARENA_HEIGHT },
        velocity: { x: 0, y: 0 },
        radius: PLAYER_RADIUS,
        color: '#00FFFF',
        avatar: pickRandomFace(),
        health: PLAYER_MAX_HEALTH,
        maxHealth: PLAYER_MAX_HEALTH,
        isDead: false,
        respawnTimer: 0,
        kills: 0,
        inputs: {},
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
        
        player.position.x = Math.max(player.radius, Math.min(ARENA_WIDTH - player.radius, player.position.x + player.velocity.x));
        player.position.y = Math.max(player.radius, Math.min(ARENA_HEIGHT - player.radius, player.position.y + player.velocity.y));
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
        proj.position.x += proj.velocity.x;
        proj.position.y += proj.velocity.y;
        proj.lifeSpan--;
        
        if (proj.position.x < 0 || proj.position.x > ARENA_WIDTH || proj.position.y < 0 || proj.position.y > ARENA_HEIGHT || proj.lifeSpan <= 0) {
            return false;
        }

        // Check enemy hits
        for(let i = enemies.length - 1; i >= 0; i--) {
            const enemy = enemies[i];
            const dist = Math.hypot(proj.position.x - enemy.position.x, proj.position.y - enemy.position.y);
            if (dist < proj.radius + enemy.radius) {
                enemy.health -= proj.damage;
                if(players[proj.ownerId]) {
                    if (enemy.health <= 0) {
                        players[proj.ownerId].kills++;
                        enemies.splice(i, 1);
                        setTimeout(() => spawnEnemy(`Bot ${Math.floor(Math.random() * 1000)}`), 3000);
                    }
                }
                return false; // projectile is gone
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
                }
                return false; // projectile is gone
            }
        }

        return true;
    });


    io.emit('state', { players, enemies, projectiles });
}

// --- Socket.IO Handling ---
io.on('connection', (socket) => {
    console.log(`Player connected: ${socket.id}`);
    spawnPlayer(socket);

    socket.on('input', (inputs) => {
        if (players[socket.id]) {
            players[socket.id].inputs = inputs;
        }
    });

    socket.on('shoot', (angle) => {
        const player = players[socket.id];
        if (player && !player.isDead) {
            projectiles.push({
                id: `proj-${Math.random()}`,
                ownerId: socket.id,
                position: { ...player.position },
                velocity: { x: Math.cos(angle) * PROJECTILE_SPEED, y: Math.sin(angle) * PROJECTILE_SPEED },
                radius: PROJECTILE_RADIUS,
                color: '#7FDBFF',
                damage: PROJECTILE_DAMAGE,
                lifeSpan: PROJECTILE_LIFESPAN
            });
        }
    });

    socket.on('disconnect', () => {
        console.log(`Player disconnected: ${socket.id}`);
        delete players[socket.id];
    });
});

// --- Server Start ---
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
    spawnInitialEnemies();
    setInterval(gameLoop, GAME_TICK_RATE);
});
