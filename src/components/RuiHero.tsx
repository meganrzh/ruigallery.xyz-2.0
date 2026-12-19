import React from 'react';
import { AppView } from '../types';

interface RuiHeroProps {
  onNavigate: (view: AppView) => void;
  onExploreWork?: () => void;
}

export const RuiHero: React.FC<RuiHeroProps> = () => {
  return (
    <section className="relative pt-8 pb-8 md:pt-14 md:pb-10 border-b border-[#E5E3DB] overflow-hidden">
      {/* Background fine grid watermark for archival alignment feel */}
      <div className="absolute inset-0 opacity-[0.03] pointer-events-none bg-[radial-gradient(#141413_1px,transparent_1px)] [background-size:24px_24px]" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="relative">
          {/* Top metadata register */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-archival text-[#8C8C82] pb-4 mb-4 border-b border-[#EFEFEA]">
            <div className="flex items-center space-x-3">
              <span className="text-[#9E2A2B] font-medium">[ ARCHIVE SYSTEM ]</span>
              <span>VOL. 01 / 2026</span>
              <span className="hidden sm:inline-block">LOS ANGELES</span>
            </div>
            <div className="flex items-center space-x-4">
              <span>LOC: 37.7749° N, 122.4194° W</span>
              <span className="hidden md:inline-block text-[#141413]">STATUS: ACTIVE VIEW</span>
            </div>
          </div>

          {/* Master Hero Typography */}
          <div className="max-w-5xl">
            <h1
              id="hero-main-title"
              className="font-bold leading-[0.85] tracking-tight text-[#141413] select-none text-[5rem] sm:text-[8rem] md:text-[10.5rem] lg:text-[200px]"
              style={{ fontFamily: '"Times New Roman", Times, serif', fontSize: '200px' }}
            >
              RUI
            </h1>

            {/* Subtitle / Conceptual Framing */}
            <p
              id="hero-subtitle-framing"
              className="mt-4 md:mt-6 text-[#4A4A44] max-w-2xl leading-relaxed text-[20px]"
              style={{ fontFamily: '"Times New Roman", Times, serif', fontSize: '20px' }}
            >
              For the rebels who dream.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
