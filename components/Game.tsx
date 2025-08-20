import React, { useRef, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Player, Enemy, Projectile, Vector2D } from '../types';
import { ARENA_WIDTH, ARENA_HEIGHT } from '../constants';
import Hud from './Hud';

// Define the shape of the game state received from the server
interface GameState {
  players: Record<string, Player>;
  enemies: Enemy[];
  projectiles: Projectile[];
}

const Game: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const animationFrameIdRef = useRef<number>(0);
  const gameStateRef = useRef<GameState>({ players: {}, enemies: [], projectiles: [] });
  const clientIdRef = useRef<string>('');

  const [gameState, setGameState] = useState<GameState>({ players: {}, enemies: [], projectiles: [] });
  const [clientId, setClientId] = useState<string>('');
  const [isConnected, setIsConnected] = useState(false);

  const keysPressedRef = useRef<Record<string, boolean>>({});
  const mousePositionRef = useRef<Vector2D>({ x: 0, y: 0 });
  const cameraRef = useRef<Vector2D>({ x: 0, y: 0 });
  const imageCacheRef = useRef<Record<string, HTMLImageElement>>({});

  useEffect(() => {
    // Connect to the server
    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log('Connected to server with id:', socket.id);
      setClientId(socket.id);
      clientIdRef.current = socket.id;
      setIsConnected(true);
    });

    socket.on('disconnect', () => {
      console.log('Disconnected from server');
      setIsConnected(false);
    });

    socket.on('state', (newState: GameState) => {
      // Debug: log counts and whether our player exists
      const playerCount = Object.keys(newState.players || {}).length;
      const hasMe = socket.id ? Boolean(newState.players?.[socket.id]) : false;
      console.log('[state]', { playerCount, enemyCount: newState.enemies?.length ?? 0, hasMe });
      gameStateRef.current = newState;
      setGameState(newState);
    });

    // Event listeners for input
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleKeyDown = (e: KeyboardEvent) => { keysPressedRef.current[e.key.toLowerCase()] = true; };
    const handleKeyUp = (e: KeyboardEvent) => { keysPressedRef.current[e.key.toLowerCase()] = false; };
    const handleMouseMove = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        mousePositionRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const handleMouseDown = (e: MouseEvent) => {
        const angle = Math.atan2(
            mousePositionRef.current.y - window.innerHeight / 2,
            mousePositionRef.current.x - window.innerWidth / 2
        );
        socket.emit('shoot', angle);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mousedown', handleMouseDown);

    // Game loop for sending inputs and drawing
    const gameLoop = () => {
      if (socket.connected) {
        socket.emit('input', keysPressedRef.current);
      }
      draw();
      animationFrameIdRef.current = requestAnimationFrame(gameLoop);
    };
    animationFrameIdRef.current = requestAnimationFrame(gameLoop);

    return () => {
      cancelAnimationFrame(animationFrameIdRef.current);
      socket.disconnect();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mousedown', handleMouseDown);
    };
  }, []);

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Resize canvas
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const gs = gameStateRef.current;
    const id = clientIdRef.current;
    const player = gs.players[id];

    // Camera
    if (player) {
      // Always center on player (can go negative near world origin; that's OK for panning)
      cameraRef.current.x = player.position.x - canvas.width / 2;
      cameraRef.current.y = player.position.y - canvas.height / 2;
    } else {
      cameraRef.current.x = 0;
      cameraRef.current.y = 0;
    }

    // Clear canvas
    ctx.fillStyle = '#111827'; // bg-gray-900
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    
    ctx.save();
    ctx.translate(-cameraRef.current.x, -cameraRef.current.y);

    // Arena Grid
    ctx.strokeStyle = '#374151';
    ctx.lineWidth = 1;
    for (let x = 0; x <= ARENA_WIDTH; x += 100) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ARENA_HEIGHT); ctx.stroke();
    }
    for (let y = 0; y <= ARENA_HEIGHT; y += 100) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(ARENA_WIDTH, y); ctx.stroke();
    }
    
    // Draw Game Objects
    const getImage = (src: string): HTMLImageElement => {
      const cache = imageCacheRef.current;
      if (!cache[src]) {
        const img = new Image();
        img.src = src;
        cache[src] = img;
      }
      return cache[src];
    };

    const drawObject = (obj: Player | Enemy | Projectile) => {
        // If avatar exists on a Player, draw the image; otherwise draw a circle
        if ((obj as Player).avatar) {
          const avatar = (obj as Player).avatar as string;
          const img = getImage(avatar);
          const size = obj.radius * 2;
          const x = obj.position.x - obj.radius;
          const y = obj.position.y - obj.radius;
          if (img.complete && img.naturalWidth > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(obj.position.x, obj.position.y, obj.radius, 0, Math.PI * 2);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(img, x, y, size, size);
            ctx.restore();
            ctx.strokeStyle = 'rgba(0,0,0,0.5)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(obj.position.x, obj.position.y, obj.radius, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(obj.position.x, obj.position.y, obj.radius, 0, Math.PI * 2);
            ctx.fillStyle = obj.color;
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.5)';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          return;
        }

        // Default circle for enemies and projectiles
        ctx.beginPath();
        ctx.arc(obj.position.x, obj.position.y, obj.radius, 0, Math.PI * 2);
        ctx.fillStyle = obj.color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 2;
        ctx.stroke();
    };

    const drawHealthBar = (obj: Player | Enemy) => {
        if(obj.health < obj.maxHealth) {
            const barWidth = obj.radius * 2;
            const barHeight = 7;
            const barX = obj.position.x - obj.radius;
            const barY = obj.position.y - obj.radius - 15;
            const healthPercentage = obj.health / obj.maxHealth;
            ctx.fillStyle = '#555';
            ctx.fillRect(barX, barY, barWidth, barHeight);
            ctx.fillStyle = healthPercentage > 0.5 ? '#22C55E' : healthPercentage > 0.2 ? '#FBBF24' : '#EF4444';
            ctx.fillRect(barX, barY, barWidth * healthPercentage, barHeight);
        }
    };
    
    const drawName = (obj: Player | Enemy) => {
      ctx.fillStyle = obj.id === clientId ? '#00FFFF' : '#FFF';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(obj.id === clientId ? 'You' : obj.name, obj.position.x, obj.position.y + obj.radius + 15);
    };

    try {
      // Render all game objects from state (draw players regardless of isDead for debugging)
      Object.values(gs.players).forEach(p => {
          drawObject(p);
          drawHealthBar(p);
          drawName(p);
      });
      gs.enemies.forEach(e => {
          drawObject(e);
          drawHealthBar(e);
          drawName(e);
      });
      gs.projectiles.forEach(drawObject);
    } catch (err) {
      console.error('draw error:', err, { player, gs });
    }

    // Debug marker removed
    ctx.restore();
    // Crosshair removed
  };
  
  const currentPlayer = gameState.players[clientId];

  return (
    <div className="relative w-full h-full">
      <canvas ref={canvasRef} className="absolute top-0 left-0 w-full h-full" />
      <div className="absolute top-8 left-2 text-xs text-gray-300 bg-black/50 px-2 py-1 rounded">
        <div>id: {clientId || '...'}</div>
        <div>connected: {String(isConnected)}</div>
        <div>players: {Object.keys(gameState.players || {}).length}</div>
        <div>hasMe: {String(Boolean(gameState.players?.[clientId]))}</div>
        {gameState.players?.[clientId] && (
          <div>
            <div>pos: {Math.round(gameState.players[clientId].position.x)}, {Math.round(gameState.players[clientId].position.y)}</div>
            <div>health: {gameState.players[clientId].health}</div>
          </div>
        )}
      </div>
      {currentPlayer ? (
        <Hud 
          health={currentPlayer.health}
          maxHealth={currentPlayer.maxHealth}
          isDead={currentPlayer.isDead || false}
          respawnTimer={Math.ceil((currentPlayer.respawnTimer || 0) / 1000)}
          kills={currentPlayer.kills}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-2xl animate-pulse text-cyan-300">
          Connecting to Arena...
        </div>
      )}
    </div>
  );
};

export default Game;
