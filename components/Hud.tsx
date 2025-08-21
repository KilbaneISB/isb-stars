
import React from 'react';

interface HudProps {
  health: number;
  maxHealth: number;
  isDead: boolean;
  respawnTimer: number;
  kills: number;
  subject?: string;
  subjectXp?: Record<string, number>;
}

const Hud: React.FC<HudProps> = ({ health, maxHealth, isDead, respawnTimer, kills, subject, subjectXp }) => {
  const healthPercentage = (health / maxHealth) * 100;
  const subjects: Array<{ key: string; label: string }> = [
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

      {/* Educated Counter + Current Subject */}
       <div className="absolute top-5 right-5 text-right">
        <p className="text-xl font-bold text-gray-300">EDUCATED</p>
        <p className="text-5xl font-mono font-bold text-cyan-300 drop-shadow-[0_2px_2px_rgba(0,255,255,0.5)]">{kills}</p>
        <div className="mt-1 text-sm text-gray-300">
          <span className="font-bold">Current Subject:</span> {subject ? subject[0].toUpperCase() + subject.slice(1) : 'None'}
        </div>
        {/* Subject XP Bars */}
        <div className="mt-3 w-56 max-w-[14rem] ml-auto">
          {subjects.map(s => {
            const xp = Math.min(100, Math.max(0, (subjectXp?.[s.key] ?? 0)));
            return (
              <div key={s.key} className="mb-1">
                <div className="flex justify-between text-[11px] text-gray-300">
                  <span>{s.label}</span>
                  <span className="font-mono">{xp}%</span>
                </div>
                <div className="w-full bg-gray-700 rounded-full h-2 overflow-hidden border border-gray-600">
                  <div className="bg-cyan-400 h-full" style={{ width: `${xp}%` }}></div>
                </div>
              </div>
            );
          })}
        </div>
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
