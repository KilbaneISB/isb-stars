
import React from 'react';
import Game from './components/Game';

function App() {
  return (
    <div className="w-screen h-screen bg-gray-900 text-white flex flex-col items-center justify-center overflow-hidden">
      <header className="absolute top-0 left-0 p-4 z-20">
        <h1 className="text-3xl font-bold tracking-wider text-cyan-300 drop-shadow-[0_2px_2px_rgba(0,0,0,0.8)]">
          ISB-Stars
        </h1>
      </header>
      <Game />
    </div>
  );
}

export default App;
