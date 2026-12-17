import React, { useEffect, useState } from "react";
// import { CalienteLogo } from "./CalienteLogo";

interface ScreenLoaderProps {
  onLoadComplete?: () => void;
  minDuration?: number;
}

export const ScreenLoader = ({ onLoadComplete, minDuration = 2000 }: ScreenLoaderProps) => {
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsVisible(false);
      if (onLoadComplete) {
        setTimeout(onLoadComplete, 500); // Wait for fade out animation
      }
    }, minDuration);

    return () => clearTimeout(timer);
  }, [minDuration, onLoadComplete]);

  if (!isVisible) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] bg-black flex items-center justify-center transition-opacity duration-500 ${
        isVisible ? "opacity-100" : "opacity-0"
      }`}
    >
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-sm">
          <div className="text-center animate-pulse px-4">
            <div className="text-5xl xs:text-6xl sm:text-8xl font-black text-transparent bg-clip-text bg-gradient-to-r from-accent-primary to-accent-premium mb-3 xs:mb-4">
              LA NETA
            </div>
            <p className="text-text-muted text-base xs:text-lg tracking-wide">Entrando...</p>
          </div>
        </div>
    </div>
  );
};

