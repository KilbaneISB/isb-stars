
import React from 'react';

interface HudProps {
  health: number;
  maxHealth: number;
  isDead: boolean;
  respawnTimer: number;
  kills: number;
}

const Hud: React.FC<HudProps> = ({ health, maxHealth, isDead, respawnTimer, kills }) => {
  const healthPercentage = (health / maxHealth) * 100;

  return (
    <div className="absolute inset-0 z-10 pointer-events-none">
      {/* Health Bar */}
      <div className="absolute bottom-10 left-10 w-64 bg-black bg-opacity-50 rounded-lg p-2 backdrop-blur-sm">
        <div className="flex justify-between items-center mb-1 text-sm">
          <span className="font-bold text-white">HEALTH</span>
          <span className="font-mono text-cyan-300">{health} / {maxHealth}</span>
        </div>
        <div className="w-full bg-gray-700 rounded-full h-4 overflow-hidden border-2 border-gray-600">
          <div
            className="bg-green-500 h-full rounded-full transition-all duration-300 ease-out"
            style={{ width: `${healthPercentage}%` }}
          ></div>
        </div>
      </div>

      {/* Educated Counter */}
       <div className="absolute top-5 right-5 text-right">
        <p className="text-xl font-bold text-gray-300">EDUCATED</p>
        <p className="text-5xl font-mono font-bold text-cyan-300 drop-shadow-[0_2px_2px_rgba(0,255,255,0.5)]">{kills}</p>
      </div>


      {/* Death Screen */}
      {isDead && (
        <div className="absolute inset-0 bg-black bg-opacity-70 flex flex-col justify-center items-center backdrop-blur-sm">
          <h2 className="text-8xl font-bold text-red-500 tracking-wider">YOU DIED</h2>
          <p className="mt-4 text-3xl text-white">Respawning in <span className="font-mono text-cyan-300">{respawnTimer}</span></p>
        </div>
      )}
    </div>
  );
};

export default Hud;
