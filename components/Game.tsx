import React, { useRef, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Player, Enemy, Projectile, Vector2D, Item } from '../types';
import { ARENA_WIDTH, ARENA_HEIGHT } from '../constants';
import Hud from './Hud';

// Define the shape of the game state received from the server
interface GameState {
  players: Record<string, Player>;
  enemies: Enemy[];
  projectiles: Projectile[];
  items: Item[];
}

const Game: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const animationFrameIdRef = useRef<number>(0);
  const gameStateRef = useRef<GameState>({ players: {}, enemies: [], projectiles: [], items: [] });
  const clientIdRef = useRef<string>('');

  const [gameState, setGameState] = useState<GameState>({ players: {}, enemies: [], projectiles: [], items: [] });
  const [clientId, setClientId] = useState<string>('');
  const [isConnected, setIsConnected] = useState(false);

  const keysPressedRef = useRef<Record<string, boolean>>({});
  const mousePositionRef = useRef<Vector2D>({ x: 0, y: 0 });
  const cameraRef = useRef<Vector2D>({ x: 0, y: 0 });
  const imageCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const mouseDownRef = useRef<boolean>(false);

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

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      keysPressedRef.current[key] = true;
      if (key === 'q') {
        socket.emit('cycleSubject');
      }
      if (e.code === 'Space') {
        // Edge trigger a dash request
        socket.emit('input', { ...keysPressedRef.current, _dashRequested: true });
      }
    };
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
        mouseDownRef.current = true;
    };
    const handleMouseUp = (e: MouseEvent) => {
        mouseDownRef.current = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('mouseup', handleMouseUp);

    // Game loop for sending inputs and drawing
    const gameLoop = () => {
      if (socket.connected) {
        socket.emit('input', keysPressedRef.current);
        if (mouseDownRef.current) {
          const angleWhileHeld = Math.atan2(
            mousePositionRef.current.y - window.innerHeight / 2,
            mousePositionRef.current.x - window.innerWidth / 2
          );
          socket.emit('shoot', angleWhileHeld);
        }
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
      canvas.removeEventListener('mouseup', handleMouseUp);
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

        // Text projectile rendering
        if ((obj as Projectile).text) {
          const proj = obj as Projectile;
          const angle = proj.angle || 0;
          const fontSize = (proj.fontSize || 20);
          ctx.save();
          ctx.translate(proj.position.x, proj.position.y);
          ctx.rotate(angle);
          ctx.font = `${fontSize}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const text = proj.text || '';
          // background
          const metrics = ctx.measureText(text);
          const paddingX = 10;
          const paddingY = 6;
          const w = (metrics.width || text.length * fontSize * 0.6) + paddingX * 2;
          const h = fontSize + paddingY * 2;
          ctx.fillStyle = 'rgba(0,0,0,0.55)';
          ctx.fillRect(-w / 2, -h / 2, w, h);

          // text
          ctx.fillStyle = (proj as any).color || '#F0F9FF';
          ctx.strokeStyle = 'rgba(0,0,0,0.75)';
          ctx.lineWidth = 3;
          ctx.strokeText(text, 0, 0);
          ctx.fillText(text, 0, 0);
          ctx.restore();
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
      const isSelf = obj.id === clientId;
      const baseName = isSelf ? 'You' : obj.name;
      const displayName = isSelf ? baseName : `ดรู ${baseName}`;
      ctx.fillStyle = isSelf ? '#00FFFF' : '#FFF';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(displayName, obj.position.x, obj.position.y + obj.radius + 15);
    };

    const drawDashCooldown = (p: Player) => {
      const cooldownTotal = 5000;
      const last = (p as any).lastDashAt || 0;
      // Estimate server time progression by assuming client and server clocks are close
      const elapsed = Date.now() - last;
      const remaining = Math.max(0, cooldownTotal - elapsed);
      if (remaining <= 0) return;
      const pct = 1 - (remaining / cooldownTotal);
      // Bar under the name
      const width = p.radius * 2;
      const height = 4;
      const x = p.position.x - p.radius;
      const y = p.position.y + p.radius + 20;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(x, y, width, height);
      ctx.fillStyle = '#FDE047'; // yellow-300
      ctx.fillRect(x, y, width * pct, height);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, width, height);
    };

    const drawItem = (item: Item) => {
      if (item.sprite) {
        const img = getImage(item.sprite);
        const size = item.radius * 2;
        const x = item.position.x - item.radius;
        const y = item.position.y - item.radius;
        if (img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, x, y, size, size);
          return;
        }
      }
      // fallback: simple square/diamond
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(item.position.x, item.position.y - item.radius);
      ctx.lineTo(item.position.x + item.radius, item.position.y);
      ctx.lineTo(item.position.x, item.position.y + item.radius);
      ctx.lineTo(item.position.x - item.radius, item.position.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    try {
      // Render all game objects from state (draw players regardless of isDead for debugging)
      Object.values(gs.players).forEach(p => {
          drawObject(p);
          drawHealthBar(p);
          drawName(p);
          drawDashCooldown(p);
      });
      gs.enemies.forEach(e => {
          drawObject(e);
          drawHealthBar(e);
          drawName(e);
      });
      gs.projectiles.forEach(drawObject);
      (gs.items || []).forEach(it => {
        // temp debug
        // console.log('draw item', it);
        drawItem(it);
      });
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
          subject={currentPlayer.subject}
          subjectXp={currentPlayer.subjectXp}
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
