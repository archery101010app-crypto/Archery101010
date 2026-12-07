"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { motion } from "framer-motion";
import { useLanguage } from "@/lib/contexts/LanguageContext";

const INTRO_SEEN_STORAGE_KEY = "archery101010_intro_seen_v1";

interface IntroScreenProps {
  onComplete: () => void;
}

export default function IntroScreen({ onComplete }: IntroScreenProps) {
  const { language, t } = useLanguage();
  const [isExiting, setIsExiting] = useState(false);
  const completedRef = useRef(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeLang =
    language ||
    (typeof window !== "undefined" ? localStorage.getItem("preferred_language") : null) ||
    "es";
  const isSpanish = activeLang.trim().toLowerCase().startsWith("es");

  const markIntroSeen = useCallback(() => {
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem(INTRO_SEEN_STORAGE_KEY, "1");
      }
    } catch {}
  }, []);

  const finishIntro = useCallback(
    (fadeMs: number) => {
      if (completedRef.current) return;
      completedRef.current = true;
      markIntroSeen();
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setIsExiting(true);
      completeTimerRef.current = setTimeout(() => {
        completeTimerRef.current = null;
        onComplete();
      }, fadeMs);
    },
    [markIntroSeen, onComplete]
  );

  useEffect(() => {
    let alreadySeen = false;
    try {
      if (typeof window !== "undefined") {
        alreadySeen = localStorage.getItem(INTRO_SEEN_STORAGE_KEY) === "1";
      }
    } catch {}

    // Returning launches finish quickly (~900ms); first launch shows full branding animation
    const displayDurationMs = alreadySeen ? 600 : 6000;
    const fadeDurationMs = alreadySeen ? 300 : 700;

    exitTimerRef.current = setTimeout(() => {
      finishIntro(fadeDurationMs);
    }, displayDurationMs);

    return () => {
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      if (completeTimerRef.current) {
        clearTimeout(completeTimerRef.current);
        completeTimerRef.current = null;
      }
    };
  }, [finishIntro]);

  const handleSkip = useCallback(() => {
    finishIntro(250);
  }, [finishIntro]);

  return (
    <div
      onClick={handleSkip}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleSkip();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={isSpanish ? "Tocar para saltar introducción" : "Tap anywhere to skip intro"}
      className={`absolute inset-0 z-[60] bg-black flex flex-col items-center justify-between py-16 px-0 overflow-hidden transition-opacity duration-500 cursor-pointer ${
        isExiting ? "opacity-0 pointer-events-none" : "opacity-100"
      }`}
    >
      {/* Skip Button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleSkip();
        }}
        aria-label={isSpanish ? "Saltar introducción" : "Skip intro"}
        className="intro-skip-btn absolute top-6 end-6 z-[70] px-3.5 py-1.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/20 active:scale-95 text-[10.5px] font-black uppercase tracking-widest text-white hover:text-white transition-all cursor-pointer"
      >
        {isSpanish ? "Saltar" : t("skip")}
      </button>

      {/* Top spacing placeholder */}
      <div className="h-2" />

      {/* Central HUD with concentric circles and giant full-width logo */}
      <div className="relative flex items-center justify-center w-full flex-1 my-2 px-0">
        {/* Concentric HUD Rings */}
        <motion.div
          animate={{ rotate: 360 }}
          transition={{ duration: 25, repeat: Infinity, ease: "linear" }}
          className="absolute w-72 h-72 rounded-full border border-dashed border-cyan-neon/15 flex items-center justify-center pointer-events-none"
        >
          <div className="w-64 h-64 rounded-full border border-dotted border-red-rival/10" />
        </motion.div>

        <motion.div
          animate={{ rotate: -360 }}
          transition={{ duration: 18, repeat: Infinity, ease: "linear" }}
          className="absolute w-56 h-56 rounded-full border border-cyan-neon/20 border-t-transparent border-b-transparent pointer-events-none"
        />

        {/* Centered Logo 101010 */}
        <div className="relative z-10 flex items-center justify-center w-[76.5%] mx-auto px-0">
          <motion.img
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ 
              duration: 1.5, 
              ease: [0.25, 1, 0.5, 1],
              delay: 0.15 
            }}
            src="/images/logo_final.png?v=7"
            alt="Archery 101010 Logo"
            className="w-full h-auto max-h-[290px] object-contain"
          />
        </div>
      </div>

      {/* Bottom Slogan - subido 10% y 20% más grande texto y línea */}
      <div className="w-full flex flex-col items-center justify-center min-h-[90px] px-6 -translate-y-8 sm:-translate-y-12">
        <motion.h1
          translate="no"
          dir="ltr"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7, duration: 0.8, ease: "easeOut" }}
          className={`${!isSpanish ? "notranslate " : ""}text-white text-[16.5px] sm:text-[19.8px] font-black uppercase tracking-[0.28em] text-center${
            !isSpanish ? " ps-[0.28em]" : ""
          }`}
          style={{ fontFamily: "var(--font-family-logo, 'Good Times', sans-serif)" }}
        >
          Your Archery App
        </motion.h1>

        {/* Dynamic tricolor underline stroke - 20% más grande */}
        <div className="w-[235px] sm:w-[265px] h-7 relative overflow-hidden mt-1.5">
          <svg
            width="100%"
            height="100%"
            viewBox="0 0 200 20"
            className="absolute inset-0 pointer-events-none opacity-85"
          >
            <motion.path
              d="M 12,5 Q 100,15 188,5"
              fill="none"
              stroke="url(#slogan-gradient)"
              strokeWidth="2.5"
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 1.5, ease: "easeInOut", delay: 1.0 }}
            />
            <defs>
              <linearGradient id="slogan-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#00BFFF" /> {/* Cyan */}
                <stop offset="50%" stopColor="#FF0000" /> {/* Red */}
                <stop offset="100%" stopColor="#FFE500" /> {/* Yellow */}
              </linearGradient>
            </defs>
          </svg>
        </div>
      </div>
    </div>
  );
}
