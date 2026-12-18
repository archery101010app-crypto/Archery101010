"use client";

import React, { useState, useEffect, useRef } from "react";
import { UserProfile } from "@/lib/authService";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Check, RotateCcw, HelpCircle, Sparkles, Trophy, Mic, MicOff, Volume2, Phone, AlertTriangle, RefreshCw, Share2 } from "lucide-react";
import { saveLocalSession, generateResilientId, addToSyncQueue, sanitizeForFirestore } from "@/lib/db/indexedDB";
import { showOledAlert, showOledConfirm } from "@/lib/oledDialog";
import { db } from "@/lib/firebase";
import { doc, onSnapshot, setDoc, getDoc, updateDoc, deleteDoc, arrayUnion } from "firebase/firestore";
import ClubLogoIcon from "../ui/ClubLogoIcon";
import confetti from "canvas-confetti";
import { playWABeepStart, playWABeepWarning, playWABeepEnd, playRadioStatic, startRingingSound, stopRingingSound } from "@/lib/soundUtils";
import { DIANA_PRESETS, getDianaPresetKey } from "../scoring/ScoringView";
import { calculateDispersionStats, getExactTargetDimensions } from "@/lib/scoring/dispersionAnalytics";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import { getSpeechLocale, pickVoiceForLanguage } from "@/lib/i18n/regionalUtils";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";
import { logger } from "@/lib/logger";

const MATCHPLAY_RULES_SEEN_KEY = "archery101010_matchplay_rules_seen_v1";

import { COUNTRIES } from "@/lib/countries";

interface MatchplayGameViewProps {
  user: UserProfile;
  config: any; // { id, bowType, distance, system, rival: { uid, fullName, country, clubName, clubLogo, clubCountry, rating }, ...draftsStates }
  onBack: () => void;
  onDuelSaved: () => void;
}

export interface ShotImpact {
  endIdx: number;
  arrowIdx: number;
  x: number;
  y: number;
  value: string;
}

export default function MatchplayGameView({ user, config, onBack, onDuelSaved }: MatchplayGameViewProps) {
  const { language, tx, isRtl } = useLanguage();
  const isEs = language === "es";
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  const txCurrent = (esText: string, enText: string) =>
    languageRef.current === "es" ? esText : enText;
  const isCompound = config.system === "cumulative" || config.bowType === "Compound";
  const dianaPresetKey = getDianaPresetKey(
    config.bowType || (isCompound ? "Compound" : "Recurve"),
    Number(config.distance) || (isCompound ? 50 : 70),
    config.format,
    config.targetType
  );
  const presetRings = DIANA_PRESETS[dianaPresetKey] || DIANA_PRESETS.WA_10_122;

  const getSafeInitials = (rawName?: string | null): string =>
    (rawName || "?").trim().slice(0, 2).toUpperCase() || "?";

  const getValNumeric = (val: string | number): number => {
    if (val === "X" || val === 10) return 10;
    if (val === "M" || val === 0 || val === "") return 0;
    return Number(val) || 0;
  };

  const getCumulativeTotal = (tiros: (string | number)[][]): number => {
    return tiros.reduce(
      (sum: number, end) => sum + end.reduce((endSum: number, b) => endSum + getValNumeric(b), 0),
      0
    );
  };

  const triggerConfetti = () => {
    confetti({
      particleCount: 120,
      spread: 70,
      origin: { y: 0.6 }
    });
  };

  const getRingScoreFromSvgCoords = (svgX: number, svgY: number): string => {
    const clampedX = Math.max(0, Math.min(100, Number(svgX) || 50));
    const clampedY = Math.max(0, Math.min(100, Number(svgY) || 50));
    const dist = Math.hypot(clampedX - 50, clampedY - 50);
    const sortedRings = [...presetRings].sort((a, b) => a.r - b.r);
    const matchingRing = sortedRings.find((ring) => dist <= ring.r);
    return matchingRing ? matchingRing.v : "M";
  };
  
  // Game states (initialized from config in case of resuming a draft)
  const [currentEnd, setCurrentEnd] = useState<number>(config.currentEnd ?? 0);
  const [currentArrow, setCurrentArrow] = useState<number>(config.currentArrow ?? 0); // 0, 1, 2
  const [userTiros, setUserTiros] = useState<(string | number)[][]>(config.userTiros ?? [[], [], [], [], []]);
  const [rivalTiros, setRivalTiros] = useState<(string | number)[][]>(config.rivalTiros ?? [[], [], [], [], []]);
  const [userSetPoints, setUserSetPoints] = useState<number>(config.userSetPoints ?? 0);
  const [rivalSetPoints, setRivalSetPoints] = useState<number>(config.rivalSetPoints ?? 0);

  const [isShootOff, setIsShootOff] = useState<boolean>(config.isShootOff ?? false);
  const [userShootOffShot, setUserShootOffShot] = useState<number | null>(config.userShootOffShot ?? null);
  const [rivalShootOffShot, setRivalShootOffShot] = useState<number | null>(config.rivalShootOffShot ?? null);
  const [userShootOffDistCm, setUserShootOffDistCm] = useState<number | null>(config.userShootOffDistCm ?? null);
  const [rivalShootOffDistCm, setRivalShootOffDistCm] = useState<number | null>(config.rivalShootOffDistCm ?? null);
  
  const [duelFinished, setDuelFinished] = useState<boolean>(config.duelFinished ?? false);
  const [winner, setWinner] = useState<"USER" | "RIVAL" | "TIE" | null>(config.winner ?? null);
  const [impacts, setImpacts] = useState<ShotImpact[]>(config.impacts ?? []);
  const [confirmedEndIdx, setConfirmedEndIdx] = useState<number>(-1);
  const [isConnectingVoiceCall, setIsConnectingVoiceCall] = useState<boolean>(false);
  const pendingVoiceDialRef = useRef<boolean>(false);
  const pendingVoiceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Scoring input mode: TARGET (diana) vs KEYBOARD (teclado)
  const [mode, setMode] = useState<"TARGET" | "KEYBOARD">("TARGET");

  // Photo Validation States
  const [validationPhase, setValidationPhase] = useState<"IDLE" | "UPLOAD" | "REVIEW">("IDLE");
  const [userPhoto, setUserPhoto] = useState<string | null>(null);
  const [rivalPhoto, setRivalPhoto] = useState<string | null>(null);
  const [rivalInputMode, setRivalInputMode] = useState<"TARGET" | "KEYBOARD">("TARGET");
  const [rivalImpacts, setRivalImpacts] = useState<ShotImpact[]>([]);
  const [reviewTab, setReviewTab] = useState<"PHOTO" | "TARGET">("PHOTO");
  const [endSummaryMsg, setEndSummaryMsg] = useState<string | null>(null);

  // Friend duel detection (RIV-BOT-* and legacy RIV-1..5 are bots; all real UIDs & RIV-FRIEND-* are real online friends)
  const isBotRival = /^RIV-(BOT-|\d+$)/i.test(config?.rival?.uid || "");
  const isFriendDuel = !isBotRival;

  // General overlays (persist rules seen in localStorage so it only auto-opens the first time)
  const [showRules, setShowRules] = useState<boolean>(() => {
    if (config.currentEnd) return false;
    if (typeof window !== "undefined") {
      try {
        return window.localStorage.getItem(MATCHPLAY_RULES_SEEN_KEY) !== "1";
      } catch {
        return true;
      }
    }
    return true;
  });

  const handleDismissRules = () => {
    setShowRules(false);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(MATCHPLAY_RULES_SEEN_KEY, "1");
      } catch {
        // Ignore storage errors in private mode
      }
    }
  };

  useEffect(() => {
    if (showRules) {
      return registerModalDismiss(handleDismissRules);
    }
  }, [showRules]);

  const [endSummary, setEndSummary] = useState<string | null>(null);
  const endSummaryRef = useRef<string | null>(null);
  const pendingRemoteNextEndRef = useRef<number | null>(null);
  useEffect(() => {
    endSummaryRef.current = endSummary;
  }, [endSummary]);

  // Ready Check States (only active for online friend duels; skipped for Bot / Solo matches)
  const [isReadyCheckActive, setIsReadyCheckActive] = useState<boolean>(isFriendDuel);
  const [isUserPresent, setIsUserPresent] = useState<boolean>(false);
  const [isRivalPresent, setIsRivalPresent] = useState<boolean>(false);
  const [isUserReady, setIsUserReady] = useState<boolean>(false);
  const [isRivalReady, setIsRivalReady] = useState<boolean>(false);
  const [readyCountdown, setReadyCountdown] = useState<number | null>(null);

  const [isRivalConnected, setIsRivalConnected] = useState<boolean>(!isFriendDuel);
  const isRivalFirestoreConnectedRef = useRef<boolean>(!isFriendDuel);
  const rivalUidRef = useRef<string>(
    config?.rival?.uid && !String(config.rival.uid).startsWith("RIV-FRIEND-")
      ? String(config.rival.uid)
      : ""
  );
  const duelFinishedRef = useRef<boolean>(config.duelFinished ?? false);
  const forfeitHandledRef = useRef<boolean>(false);
  const localVoluntaryForfeitRef = useRef<boolean>(false);
  const [photoUploadCountdown, setPhotoUploadCountdown] = useState<number>(60);

  useEffect(() => {
    duelFinishedRef.current = duelFinished;
  }, [duelFinished]);

  // 60-second countdown during "UPLOAD" photo validation phase so local player is never stuck forever
  useEffect(() => {
    if (validationPhase !== "UPLOAD") {
      setPhotoUploadCountdown(60);
      return;
    }
    if (rivalPhoto) return;
    setPhotoUploadCountdown(60);
    const timer = setInterval(() => {
      setPhotoUploadCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [validationPhase, Boolean(rivalPhoto)]);

  const [isCreatorRole, setIsCreatorRole] = useState<boolean>(config.isCreator === true || config.rival.uid === "RIV-FRIEND-PLAYER");
  const isCreatorRoleRef = useRef<boolean>(config.isCreator === true || config.rival.uid === "RIV-FRIEND-PLAYER");

  useEffect(() => {
    isCreatorRoleRef.current = isCreatorRole;
  }, [isCreatorRole]);

  // Phone/VoIP Call States
  const [callState, setCallState] = useState<"IDLE" | "DIALING" | "RINGING" | "ACTIVE">("IDLE");
  const [callDuration, setCallDuration] = useState<number>(0);
  const [isRivalSpeaking, setIsRivalSpeaking] = useState<boolean>(false);
  const [walkieWaveAnim, setWalkieWaveAnim] = useState<number[]>([10, 10, 10, 10]);
  const [microphoneAllowed, setMicrophoneAllowed] = useState<boolean>(false);

  const [isWalkieTalkieActive, setIsWalkieTalkieActive] = useState<boolean>(false);
  const [isRivalWalkieActive, setIsRivalWalkieActive] = useState<boolean>(false);
  const [isIncomingCall, setIsIncomingCall] = useState<boolean>(false);
  const [walkieText, setWalkieText] = useState<string | null>(null);
  const [connectionBanner, setConnectionBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!connectionBanner) return;
    const t = setTimeout(() => setConnectionBanner(null), 3500);
    return () => clearTimeout(t);
  }, [connectionBanner]);

  const currentEndRef = useRef<number>(0);
  const callStateRef = useRef<"IDLE" | "DIALING" | "RINGING" | "ACTIVE">("IDLE");

  useEffect(() => {
    currentEndRef.current = currentEnd;
  }, [currentEnd]);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  const gameStateRef = useRef({
    userTiros,
    currentEnd,
    currentArrow,
    validationPhase,
    isUserReady,
    isUserPresent,
    userPhoto,
    impacts,
    mode,
    userShootOffShot,
    userShootOffDistCm
  });

  useEffect(() => {
    gameStateRef.current = {
      userTiros,
      currentEnd,
      currentArrow,
      validationPhase,
      isUserReady,
      isUserPresent,
      userPhoto,
      impacts,
      mode,
      userShootOffShot,
      userShootOffDistCm
    };
  }, [userTiros, currentEnd, currentArrow, validationPhase, isUserReady, isUserPresent, userPhoto, impacts, mode, userShootOffShot, userShootOffDistCm]);

  const isMountedRef = useRef<boolean>(true);
  const microphoneStreamRef = useRef<MediaStream | null>(null);
  const walkieAudioCtxRef = useRef<AudioContext | null>(null);
  const walkieMicStreamRef = useRef<MediaStream | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const micAnimFrameId = useRef<number | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const remoteAudioRef = useRef<HTMLVideoElement | null>(null);
  const candidatesHandledRef = useRef<number>(0);
  const remoteCandidatesQueue = useRef<any[]>([]);

  // UX animation and thinking states
  const [rivalThinking, setRivalThinking] = useState(false);
  const [cursorPos, setCursorPos] = useState({ x: 50, y: 50 });
  const [isDianaZoomed, setIsDianaZoomed] = useState(false);
  
  // Magnifier (Lupa) tactile states
  const [lupaState, setLupaState] = useState({
    active: false,
    x: 50,
    y: 50,
    clientX: 0,
    clientY: 0,
    value: ""
  });

  // Animated value popping up after each shot
  const [animatingValue, setAnimatingValue] = useState<{ value: string; id: number } | null>(null);

  const dianaRef = useRef<SVGSVGElement | null>(null);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const estaScrolleandoRef = useRef(false);
  const lupaTimer = useRef<NodeJS.Timeout | null>(null);
  const lupaStateRef = useRef(lupaState);

  useEffect(() => {
    lupaStateRef.current = lupaState;
  }, [lupaState]);

  const popVariants: any = {
    initial: { scale: 0.9, opacity: 0 },
    animate: { scale: 1, opacity: 1, transition: { type: "spring", stiffness: 300, damping: 20 } }
  };



  // Clear animating shot value after 900ms
  useEffect(() => {
    if (!animatingValue) return;
    const timer = setTimeout(() => {
      setAnimatingValue(null);
    }, 900);
    return () => clearTimeout(timer);
  }, [animatingValue]);

  // Automated draft saving on state changes
  useEffect(() => {
    if (duelFinished) return;

    // Check if there are any shots entered to avoid saving empty drafts
    const hasShots = userTiros.some(end => end.length > 0) || rivalTiros.some(end => end.length > 0);
    if (!hasShots) return;

    const draftSession = {
      id: config.id,
      uid: config.id,
      userId: user.uid,
      userUid: user.uid,
      userName: user.fullName || user.nickname || "Arquero",
      timestamp: Date.now(),
      practiceType: "Control",
      bowConfig: { 
        type: config.bowType, 
        brand: user?.bowConfig?.brand || "Generic", 
        model: user?.bowConfig?.model || "Model", 
        poundage: user?.bowConfig?.poundage || 35 
      },
      endsCount: userTiros.filter(e => e.length > 0).length,
      arrowsPerEnd: 3,
      distance: config.distance,
      score: userTiros.flat().reduce((sum: number, b) => sum + getValNumeric(b), 0) + (userShootOffShot || 0),
      maxScore: userTiros.filter(e => e.length > 0).length * 30 + (userShootOffShot !== null ? 10 : 0),
      warmupArrows: 0,
      isDuel: true,
      isDraft: true,
      opponent: config.rival?.fullName || "Rival",
      opponentCountry: config.rival?.country,
      opponentClubName: config.rival?.clubName,
      opponentClubLogo: config.rival?.clubLogo,
      
      // Full game states for rehydration
      config: config,
      currentEnd,
      currentArrow,
      userTiros,
      rivalTiros,
      userSetPoints,
      rivalSetPoints,
      isShootOff,
      userShootOffShot,
      rivalShootOffShot,
      duelFinished,
      impacts
    };

    saveLocalSession(config.id, draftSession).catch((err) => {
      console.error("Error auto-saving duel draft:", err);
    });
  }, [
    userTiros,
    rivalTiros,
    currentEnd,
    currentArrow,
    userSetPoints,
    rivalSetPoints,
    isShootOff,
    userShootOffShot,
    rivalShootOffShot,
    duelFinished,
    impacts,
    user,
    config
  ]);

  // Compress image to Base64 (guaranteed <= 120KB JPEG so Firestore fallback thumbnail always fits)
  const compressImageToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const maxDim = 320;
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxDim) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            }
          } else {
            if (height > maxDim) {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx?.drawImage(img, 0, 0, width, height);
          let quality = 0.6;
          let compressedBase64 = canvas.toDataURL("image/jpeg", quality);
          while (compressedBase64.length > 120000 && quality > 0.25) {
            quality = Number((quality - 0.12).toFixed(2));
            compressedBase64 = canvas.toDataURL("image/jpeg", quality);
          }
          resolve(compressedBase64);
        };
        img.onerror = (err) => reject(err);
      };
      reader.onerror = (err) => reject(err);
    });
  };

  // WebRTC data channel messaging helper
  const dataChannelRef = useRef<RTCDataChannel | null>(null);
  const [isP2PActive, setIsP2PActive] = useState<boolean>(false);
  const isP2PActiveRef = useRef<boolean>(false);

  useEffect(() => {
    isP2PActiveRef.current = isP2PActive;
  }, [isP2PActive]);

  const sendDataMessage = (msg: any) => {
    if (dataChannelRef.current && dataChannelRef.current.readyState === "open") {
      try {
        dataChannelRef.current.send(JSON.stringify(msg));
        logger.debug("[WebRTC DataChannel] Sent:", msg);
      } catch (e) {
        logger.error("Error sending WebRTC data message:", e);
      }
    }
  };

  // Mirror local shot history (up to 60 items) to Firestore active_duels/{roomCode} for 4G/5G CGNAT fallback
  const syncLocalShotsToFirestore = async (
    nextTiros: (string | number)[][],
    nextImpacts: ShotImpact[]
  ) => {
    if (!isFriendDuel || !config.id) return;
    try {
      const shotsPayload: Array<{
        end: number;
        idx: number;
        score: number;
        label: string;
        x?: number;
        y?: number;
      }> = [];
      for (let eIdx = 0; eIdx < nextTiros.length; eIdx++) {
        const endArr = nextTiros[eIdx] || [];
        for (let aIdx = 0; aIdx < endArr.length; aIdx++) {
          if (shotsPayload.length >= 60) break;
          const rawVal = endArr[aIdx];
          const numScore =
            rawVal === "X" || rawVal === 10
              ? 10
              : rawVal === "M" || rawVal === 0 || rawVal === ""
              ? 0
              : Number(rawVal) || 0;
          const imp = nextImpacts.find((im) => im.endIdx === eIdx && im.arrowIdx === aIdx);
          const item: {
            end: number;
            idx: number;
            score: number;
            label: string;
            x?: number;
            y?: number;
          } = {
            end: eIdx,
            idx: aIdx,
            score: numScore,
            label: String(rawVal)
          };
          if (imp && Number.isFinite(imp.x) && Number.isFinite(imp.y)) {
            item.x = Number(imp.x.toFixed(2));
            item.y = Number(imp.y.toFixed(2));
          }
          shotsPayload.push(item);
        }
      }

      const docRef = doc(db, "active_duels", config.id);
      await updateDoc(docRef, {
        [isCreatorRoleRef.current ? "creatorShots" : "playerShots"]: shotsPayload,
        updatedAt: Date.now()
      });
    } catch (err) {
      logger.warn("[Firestore Relay] Could not mirror shots:", err);
    }
  };

  // Mirror local shoot-off arrow to Firestore active_duels/{roomCode} for 4G/5G CGNAT fallback
  const syncLocalShootOffToFirestore = async (
    shootOffPayload: { score: number; distanceToCenter?: number } | null
  ) => {
    if (!isFriendDuel || !config.id) return;
    try {
      const docRef = doc(db, "active_duels", config.id);
      await updateDoc(docRef, {
        [isCreatorRoleRef.current ? "creatorShootoff" : "playerShootoff"]: shootOffPayload,
        updatedAt: Date.now()
      });
    } catch (err) {
      logger.warn("[Firestore Relay] Could not mirror shoot-off:", err);
    }
  };

  // Wipe Base64 validation photos & WebRTC SDP from Firestore upon match completion
  const cleanupFinishedDuelInFirestore = async () => {
    if (!isFriendDuel || !config.id) return;
    try {
      const docRef = doc(db, "active_duels", config.id);
      await updateDoc(docRef, {
        status: "finished",
        creatorPhoto: null,
        playerPhoto: null,
        webrtcOffer: null,
        webrtcAnswer: null,
        updatedAt: Date.now()
      });
    } catch (err) {
      logger.warn("Could not clean up finished duel in Firestore:", err);
    }
  };

  // Award Victoria por Abandono (W.O.) when rival forfeits or disconnects >= 30s
  const awardForfeitVictory = async () => {
    if (forfeitHandledRef.current || localVoluntaryForfeitRef.current || duelFinishedRef.current) {
      return;
    }
    forfeitHandledRef.current = true;
    duelFinishedRef.current = true;

    const latestTiros = gameStateRef.current.userTiros;
    const latestShootOff = gameStateRef.current.userShootOffShot;
    const shotArrows = latestTiros.flat().length + (latestShootOff !== null ? 1 : 0);
    const rawUserScore =
      latestTiros.flat().reduce((sum: number, b) => {
        const num =
          b === "X" || b === 10 ? 10 : b === "M" || b === 0 || b === "" ? 0 : Number(b) || 0;
        return sum + num;
      }, 0) + (latestShootOff || 0);

    const finalUserScore = isCompound ? Math.max(rawUserScore, 1) : rawUserScore;

    if (!isCompound) {
      setUserSetPoints(6);
      setRivalSetPoints(0);
    }
    setWinner("USER");
    setDuelFinished(true);
    setIsRivalConnected(false);
    setIsP2PActive(false);

    if (isFriendDuel && config.id) {
      await updateDoc(doc(db, "active_duels", config.id), {
        status: "forfeited",
        winnerUid: user.uid,
        creatorPhoto: null,
        playerPhoto: null,
        webrtcOffer: null,
        webrtcAnswer: null,
        updatedAt: Date.now()
      }).catch((err) => logger.warn("Could not record W.O. victory in active_duels:", err));
    }

    const duelId = config.id || generateResilientId("DUE");
    const nowTs = Date.now();
    const endsPlayed = Math.max(1, latestTiros.filter((e) => e.length > 0).length);

    const woSession = sanitizeForFirestore({
      id: duelId,
      uid: duelId,
      userId: user.uid,
      userUid: user.uid,
      userName: user.fullName || user.nickname || txCurrent("Arquero", "Archer"),
      clubId: user.clubId || null,
      timestamp: nowTs,
      updatedAt: nowTs,
      practiceType: "Control",
      bowType: config.bowType,
      format: "Duelo 1v1 (W.O.)",
      bowConfig: {
        type: config.bowType,
        brand: user?.bowConfig?.brand || "Generic",
        model: user?.bowConfig?.model || "Model",
        poundage: user?.bowConfig?.poundage || 35
      },
      endsCount: Math.min(100, endsPlayed),
      arrowsPerEnd: 3,
      distance: config.distance,
      score: Math.min(2000, finalUserScore),
      maxScore: Math.min(2000, Math.max(endsPlayed * 30, finalUserScore)),
      totalArrowsVolume: shotArrows,
      warmupArrows: 0,
      sessionNote: isCompound
        ? "Victoria por Abandono (W.O.) · Puntaje acumulado ganador"
        : "Victoria por Abandono (W.O.) · 6–0 en sets",
      isDuel: true,
      isDraft: false,
      opponent: config.rival.fullName,
      opponentCountry: config.rival.country,
      opponentClubName: config.rival.clubName,
      opponentClubLogo: config.rival.clubLogo,
      outcome: "win"
    });

    try {
      await saveLocalSession(duelId, woSession);
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "INSERT",
        payloadId: duelId,
        payload: woSession,
        timestamp: nowTs
      });
    } catch (saveErr) {
      logger.error("Error saving W.O. duel session:", saveErr);
    }

    try {
      confetti({
        particleCount: 120,
        spread: 70,
        origin: { y: 0.6 }
      });
    } catch {}

    await showOledAlert(
      isCompound
        ? txCurrent(
            `Victoria por Abandono (W.O.) adjudicada frente a ${config.rival.fullName}. Tu victoria ha sido guardada en el historial.`,
            `Walkover Victory (W.O.) awarded against ${config.rival.fullName}. Your win has been saved to history.`
          )
        : txCurrent(
            `Victoria por Abandono (W.O. · 6–0) adjudicada frente a ${config.rival.fullName}. Tu victoria ha sido guardada en el historial.`,
            `Walkover Victory (W.O. · 6–0) awarded against ${config.rival.fullName}. Your win has been saved to history.`
          )
    );
    onBack();
  };

  // WebRTC DataChannel message handler
  const handleDataMessage = (event: MessageEvent) => {
    try {
      const msg = JSON.parse(event.data);
      logger.debug("[WebRTC DataChannel] Received:", msg);

      switch (msg.type) {
        case "sync-state": {
          logger.debug("[WebRTC Sync] Received full rival state sync:", msg);
          if (msg.userTiros) {
            setRivalTiros(msg.userTiros);
          }
          if (msg.impacts) {
            setRivalImpacts(msg.impacts);
          }
          if (msg.mode) {
            setRivalInputMode(msg.mode);
          }
          if (msg.userPhoto) {
            setRivalPhoto(msg.userPhoto);
          }
          if (msg.isUserReady !== undefined) {
            setIsRivalReady(Boolean(msg.isUserReady));
          }
          if (msg.isUserPresent !== undefined) {
            setIsRivalPresent(Boolean(msg.isUserPresent));
          }
          if (msg.userShootOffShot !== undefined) {
            setRivalShootOffShot(msg.userShootOffShot);
          }
          if (typeof msg.shootOffDistCm === "number") {
            setRivalShootOffDistCm(msg.shootOffDistCm);
          }
          
          const ourCurrentEnd = currentEndRef.current;
          if (msg.currentEnd !== undefined && msg.currentEnd > ourCurrentEnd) {
            setCurrentEnd(msg.currentEnd);
            setCurrentArrow(msg.currentArrow ?? 0);
            setValidationPhase(msg.validationPhase ?? "IDLE");
            setEndSummary(null);
            setEndSummaryMsg(null);
          }
          break;
        }
        case "presence-state":
          setIsRivalPresent(Boolean(msg.present));
          break;
        case "ready-state":
          setIsRivalReady(Boolean(msg.ready));
          break;
        case "ready":
          setIsRivalReady(Boolean(msg.ready));
          break;
        case "shot": {
          setRivalTiros((prev) => {
            const updatedRival = [...prev];
            const cEnd = currentEndRef.current;
            updatedRival[cEnd] = [...(updatedRival[cEnd] || []), msg.value];
            return updatedRival;
          });
          if (msg.x !== undefined && msg.y !== undefined) {
            setRivalImpacts((prev) => [
              ...prev,
              {
                endIdx: currentEndRef.current,
                arrowIdx: msg.arrowIdx ?? 0,
                x: msg.x,
                y: msg.y,
                value: String(msg.value)
              }
            ]);
          }
          if (msg.mode) {
            setRivalInputMode(msg.mode);
          }
          break;
        }
        case "undo": {
          setRivalTiros((prev) => {
            const updatedRival = [...prev];
            const cEnd = currentEndRef.current;
            if (updatedRival[cEnd] && updatedRival[cEnd].length > 0) {
              updatedRival[cEnd] = updatedRival[cEnd].slice(0, -1);
            }
            return updatedRival;
          });
          setRivalImpacts((prev) => {
            const updated = [...prev];
            const cEnd = currentEndRef.current;
            const lastIdx = updated.map((imp, idx) => ({ imp, idx }))
                                   .filter(x => x.imp.endIdx === cEnd)
                                   .pop()?.idx;
            if (lastIdx !== undefined) {
              updated.splice(lastIdx, 1);
            }
            return updated;
          });
          break;
        }
        case "shootoff":
          setRivalShootOffShot(msg.value);
          if (typeof msg.distCm === "number") {
            setRivalShootOffDistCm(msg.distCm);
          }
          break;
        case "undo-shootoff":
          setRivalShootOffShot(null);
          setRivalShootOffDistCm(null);
          break;
        case "photo":
          setRivalPhoto(msg.photo);
          if (msg.mode) {
            setRivalInputMode(msg.mode);
          }
          break;
        case "next-end": {
          if (duelFinishedRef.current) break;
          const targetNextEnd =
            typeof msg.nextEnd === "number" ? msg.nextEnd : currentEndRef.current + 1;
          // Preserve active end validation / summary review for the local archer (`AUD-WEB-03`)
          if (
            gameStateRef.current.validationPhase !== "IDLE" ||
            endSummaryRef.current !== null
          ) {
            pendingRemoteNextEndRef.current = Math.max(
              pendingRemoteNextEndRef.current ?? 0,
              targetNextEnd
            );
            break;
          }
          pendingRemoteNextEndRef.current = null;
          setEndSummary(null);
          setEndSummaryMsg(null);
          setValidationPhase("IDLE");
          setUserPhoto(null);
          setRivalPhoto(null);
          setReviewTab("PHOTO");
          setRivalInputMode("TARGET");
          setCurrentEnd((prev) => Math.max(prev, targetNextEnd));
          setCurrentArrow(0);
          setIsUserPresent(false);
          setIsRivalPresent(false);
          setIsUserReady(false);
          setIsRivalReady(false);
          setIsReadyCheckActive(true);
          break;
        }
        case "walkie":
          setIsRivalWalkieActive(msg.active);
          setIsRivalSpeaking(msg.active);
          if (msg.active) {
            if (!isWalkieTalkieActive) {
              setIsIncomingCall(true);
              startRingingSound();
            }
          } else {
            setIsIncomingCall(false);
            stopRingingSound();
          }
          break;
        case "dial":
          if (callStateRef.current === "IDLE") {
            setCallState("RINGING");
            setIsIncomingCall(true);
            startRingingSound();
          }
          break;
        case "call-accept":
          if (callStateRef.current === "DIALING") {
            setCallState("ACTIVE");
            setIsWalkieTalkieActive(true);
            setLocalAudioTrackActive(true);
            setCallDuration(0);
            if (remoteAudioRef.current) {
              remoteAudioRef.current.muted = false;
              remoteAudioRef.current.volume = 1.0;
              remoteAudioRef.current.play().catch(e => console.warn("[WebRTC] Play remote audio error:", e));
            }
          }
          break;
        case "call-decline":
          if (callStateRef.current === "DIALING") {
            setCallState("IDLE");
            void showOledAlert(
              txCurrent("El rival ha rechazado la llamada.", "The opponent declined the call.")
            );
          }
          break;
        case "call-cancel":
          if (callStateRef.current === "RINGING") {
            setCallState("IDLE");
            setIsIncomingCall(false);
            stopRingingSound();
          }
          break;
        case "call-hangup":
          if (callStateRef.current === "ACTIVE") {
            setCallState("IDLE");
            setIsWalkieTalkieActive(false);
            setLocalAudioTrackActive(false);
            setCallDuration(0);
          }
          break;
        case "exit":
          if (!duelFinishedRef.current && !msg.finished) {
            void awardForfeitVictory();
          }
          break;
      }
    } catch (e) {
      logger.error("Error parsing WebRTC data message:", e);
    }
  };

  // Acquire microphone stream
  const acquireMicrophoneStream = async () => {
    if (microphoneStreamRef.current) return microphoneStreamRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      microphoneStreamRef.current = stream;
      setMicrophoneAllowed(true);
      return stream;
    } catch (err) {
      logger.warn("[WebRTC] Microphone access denied:", err);
      setMicrophoneAllowed(false);
      return null;
    }
  };

  // Replace or add local audio track on peer connection
  const setLocalAudioTrackActive = async (active: boolean) => {
    try {
      const pc = peerConnectionRef.current;
      if (!pc) return;

      if (active) {
        const stream = await acquireMicrophoneStream();
        if (stream) {
          const track = stream.getAudioTracks()[0];
          track.enabled = true;

          // Robust search for the audio transceiver
          const audioTransceiver = pc.getTransceivers().find(
            t => t.receiver?.track?.kind === "audio"
          );

          if (audioTransceiver) {
            logger.debug("[WebRTC] Found audio transceiver, replacing track on its sender");
            audioTransceiver.direction = "sendrecv";
            await audioTransceiver.sender.replaceTrack(track);
          } else {
            // Fallback to searching senders or adding track
            const sender = pc.getSenders().find(s => s.track?.kind === "audio" || s.dtmf !== null);
            if (sender) {
              logger.debug("[WebRTC] Replacing track on fallback audio sender");
              await sender.replaceTrack(track);
            } else {
              logger.debug("[WebRTC] Adding audio track to connection (no transceiver found)");
              pc.addTrack(track, stream);
            }
          }
        }
      } else {
        // Stop and release local audio tracks (turns off the device recording light and saves power)
        if (microphoneStreamRef.current) {
          logger.debug("[WebRTC] Stopping local microphone tracks");
          microphoneStreamRef.current.getTracks().forEach(t => t.stop());
          microphoneStreamRef.current = null;
        }
        setMicrophoneAllowed(false);

        // Remove track from the transceiver sender to stop transmitting silence
        const audioTransceiver = pc.getTransceivers().find(
          t => t.receiver?.track?.kind === "audio"
        );
        if (audioTransceiver && audioTransceiver.sender) {
          logger.debug("[WebRTC] Removing track from audio transceiver sender (hangup)");
          await audioTransceiver.sender.replaceTrack(null);
        }
      }
    } catch (e) {
      logger.error("Error setting local audio track active:", e);
    }
  };

  // Helper to create a silent audio track programmatically using Web Audio API
  const createSilentAudioTrack = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return null;
      const ctx = new AudioContextClass();
      const gainNode = ctx.createGain();
      gainNode.gain.value = 0;
      const oscillator = ctx.createOscillator();
      oscillator.connect(gainNode);
      const dst = ctx.createMediaStreamDestination();
      gainNode.connect(dst);
      oscillator.start();
      const track = dst.stream.getAudioTracks()[0];
      if (track) {
        // Store references so we can stop them on cleanup
        (track as any)._dummySource = oscillator;
        (track as any)._dummyCtx = ctx;
      }
      return track;
    } catch (e) {
      logger.warn("[WebRTC] Failed to create silent audio track:", e);
      return null;
    }
  };

  const handleDataChannelOpen = () => {
    logger.debug("[WebRTC DataChannel] Open! Sending sync-state...");
    setIsP2PActive(true);
    setIsRivalConnected(true);
    setIsConnectingVoiceCall(false);

    if (pendingVoiceTimeoutRef.current) {
      clearTimeout(pendingVoiceTimeoutRef.current);
      pendingVoiceTimeoutRef.current = null;
    }

    const state = gameStateRef.current;
    sendDataMessage({
      type: "sync-state",
      userTiros: state.userTiros,
      currentEnd: state.currentEnd,
      currentArrow: state.currentArrow,
      validationPhase: state.validationPhase,
      isUserReady: state.isUserReady,
      isUserPresent: state.isUserPresent,
      userPhoto: state.userPhoto,
      impacts: state.impacts.filter(imp => imp.endIdx <= state.currentEnd),
      mode: state.mode,
      userShootOffShot: state.userShootOffShot !== null ? state.userShootOffShot : undefined,
      shootOffDistCm: state.userShootOffDistCm !== null ? state.userShootOffDistCm : undefined
    });

    if (pendingVoiceDialRef.current && callStateRef.current === "IDLE") {
      pendingVoiceDialRef.current = false;
      setCallState("DIALING");
      sendDataMessage({ type: "dial" });
    }
  };

  // WebRTC initialization (P2P Connection)
  const initWebRTC = async (isCreator: boolean, data: any) => {
    logger.debug("[WebRTC] Initializing P2P connection. Offerer:", isCreator);
    try {
      if (peerConnectionRef.current) return;

      const customTurnServers: RTCIceServer[] = process.env.NEXT_PUBLIC_TURN_URL
        ? [
            {
              urls: process.env.NEXT_PUBLIC_TURN_URL.split(",")
                .map((u) => u.trim())
                .filter(Boolean),
              ...(process.env.NEXT_PUBLIC_TURN_USERNAME
                ? { username: process.env.NEXT_PUBLIC_TURN_USERNAME }
                : {}),
              ...(process.env.NEXT_PUBLIC_TURN_CREDENTIAL
                ? { credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL }
                : {})
            }
          ]
        : [
            {
              urls: [
                "turn:standard.relay.metered.ca:80",
                "turn:standard.relay.metered.ca:80?transport=tcp",
                "turn:standard.relay.metered.ca:443",
                "turns:standard.relay.metered.ca:443?transport=tcp"
              ],
              username: "openrelayproject",
              credential: "openrelayproject"
            }
          ];

      const iceServers: RTCIceServer[] = [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun.cloudflare.com:3478" },
        { urls: "stun:stun.relay.metered.ca:80" },
        ...customTurnServers
      ];

      const pc = new RTCPeerConnection({
        iceServers,
        iceCandidatePoolSize: 4
      });
      peerConnectionRef.current = pc;
      candidatesHandledRef.current = 0;
      remoteCandidatesQueue.current = [];

      // Connection state monitoring (preserve Firestore relay connection on strict 4G/5G CGNAT)
      pc.onconnectionstatechange = () => {
        logger.debug("[WebRTC] Connection state changed to:", pc.connectionState);
        if (pc.connectionState === "connected") {
          setIsRivalConnected(true);
        } else if (
          pc.connectionState === "disconnected" ||
          pc.connectionState === "failed" ||
          pc.connectionState === "closed"
        ) {
          setIsP2PActive(false);
          if (!isRivalFirestoreConnectedRef.current) {
            setIsRivalConnected(false);
          }
        }
      };

      // Handle ICE Candidates
      pc.onicecandidate = async (event) => {
        if (event.candidate) {
          const docRef = doc(db, "active_duels", config.id);
          const candidateJson = event.candidate.toJSON();
          try {
            await updateDoc(docRef, {
              [isCreator ? "creatorCandidates" : "playerCandidates"]: arrayUnion(JSON.stringify(candidateJson)),
              updatedAt: Date.now()
            });
            logger.debug("[WebRTC] Wrote ICE candidate to Firestore");
          } catch (e) {
            logger.error("Error writing ICE candidate:", e);
          }
        }
      };

      // Handle incoming remote audio stream track
      pc.ontrack = (event) => {
        logger.debug("[WebRTC] Got remote stream track!", event.track);
        if (remoteAudioRef.current) {
          const stream = event.streams[0] || new MediaStream([event.track]);
          remoteAudioRef.current.srcObject = stream;
          remoteAudioRef.current.muted = false;
          remoteAudioRef.current.volume = 1.0;
          
          // Only play if the VoIP call is currently active to prevent strict mobile autoplay policies
          // from freezing the thread during initial lobby/game connection setup
          if (callStateRef.current === "ACTIVE") {
            remoteAudioRef.current.play().catch(err => {
              logger.warn("[WebRTC] Autoplay prevented remote audio playback ontrack:", err);
            });
          }
        }
      };

      // Add silent audio track initially to negotiate "sendrecv" direction on both sides
      // We do NOT call acquireMicrophoneStream() here to prevent blocking the initial P2P connection
      const silentTrack = createSilentAudioTrack();
      if (silentTrack) {
        logger.debug("[WebRTC] Injecting initial silent audio track for full-duplex negotiation");
        pc.addTrack(silentTrack, new MediaStream([silentTrack]));
      } else {
        try {
          pc.addTransceiver("audio", { direction: "sendrecv" });
        } catch (e) {
          logger.warn("[WebRTC] Failed to add transceiver:", e);
        }
      }

      // Configure DataChannel
      if (isCreator) {
        // Offerer creates data channel
        const dc = pc.createDataChannel("game-sync");
        dataChannelRef.current = dc;
        dc.onopen = () => {
          handleDataChannelOpen();
        };
        dc.onclose = () => {
          logger.debug("[WebRTC DataChannel] Closed!");
          setIsP2PActive(false);
          if (!isRivalFirestoreConnectedRef.current) {
            setIsRivalConnected(false);
          }
        };
        dc.onmessage = handleDataMessage;

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const docRef = doc(db, "active_duels", config.id);
        await updateDoc(docRef, {
          webrtcOffer: JSON.stringify(offer),
          updatedAt: Date.now()
        });
      } else {
        // Answerer listens for data channel
        pc.ondatachannel = (event) => {
          const dc = event.channel;
          dataChannelRef.current = dc;
          dc.onopen = () => {
            handleDataChannelOpen();
          };
          dc.onclose = () => {
            logger.debug("[WebRTC DataChannel] Closed!");
            setIsP2PActive(false);
            if (!isRivalFirestoreConnectedRef.current) {
              setIsRivalConnected(false);
            }
          };
          dc.onmessage = handleDataMessage;
        };
      }
    } catch (err) {
      logger.error("Error initializing WebRTC:", err);
    }
  };

  // WebRTC signaling updates
  const handleSignalingUpdate = async (isCreator: boolean, data: any) => {
    const pc = peerConnectionRef.current;
    if (!pc) return;

    try {
      if (isCreator) {
        // Creator: we sent offer, waiting for answer
        if (data.webrtcAnswer && pc.signalingState === "have-local-offer") {
          const answer = JSON.parse(data.webrtcAnswer);
          await pc.setRemoteDescription(new RTCSessionDescription(answer));
          logger.debug("[WebRTC] Creator set remote answer!");

          // Process queued candidates
          const queued = remoteCandidatesQueue.current;
          remoteCandidatesQueue.current = [];
          for (const candInit of queued) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(candInit));
              logger.debug("[WebRTC] Applied queued candidate");
            } catch (e) {
              logger.warn("[WebRTC] Error applying queued candidate:", e);
            }
          }
        }

        // Process Player Candidates (per-candidate try/catch so one malformed candidate never stalls P2P)
        if (Array.isArray(data.playerCandidates) && data.playerCandidates.length > 0) {
          const handledCount = candidatesHandledRef.current;
          if (data.playerCandidates.length > handledCount) {
            for (let i = handledCount; i < data.playerCandidates.length; i++) {
              try {
                const cand = JSON.parse(data.playerCandidates[i]);
                if (pc.remoteDescription && pc.remoteDescription.type) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                  logger.debug("[WebRTC] Added remote candidate directly");
                } else {
                  logger.debug("[WebRTC] Queued remote candidate (remoteDescription not set)");
                  remoteCandidatesQueue.current.push(cand);
                }
              } catch (candErr) {
                logger.warn("[WebRTC] Skipping invalid player ICE candidate:", candErr);
              } finally {
                candidatesHandledRef.current = i + 1;
              }
            }
          }
        }
      } else {
        // Player: receiver
        if (data.webrtcOffer && pc.signalingState === "stable") {
          const offer = JSON.parse(data.webrtcOffer);
          await pc.setRemoteDescription(new RTCSessionDescription(offer));
          logger.debug("[WebRTC] Player set remote offer!");

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          const docRef = doc(db, "active_duels", config.id);
          await updateDoc(docRef, {
            webrtcAnswer: JSON.stringify(answer),
            updatedAt: Date.now()
          });

          // Process queued candidates
          const queued = remoteCandidatesQueue.current;
          remoteCandidatesQueue.current = [];
          for (const candInit of queued) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(candInit));
              logger.debug("[WebRTC] Applied queued candidate");
            } catch (e) {
              logger.warn("[WebRTC] Error applying queued candidate:", e);
            }
          }
        }

        // Process Creator Candidates (per-candidate try/catch so one malformed candidate never stalls P2P)
        if (Array.isArray(data.creatorCandidates) && data.creatorCandidates.length > 0) {
          const handledCount = candidatesHandledRef.current;
          if (data.creatorCandidates.length > handledCount) {
            for (let i = handledCount; i < data.creatorCandidates.length; i++) {
              try {
                const cand = JSON.parse(data.creatorCandidates[i]);
                if (pc.remoteDescription && pc.remoteDescription.type) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                  logger.debug("[WebRTC] Added remote candidate directly");
                } else {
                  logger.debug("[WebRTC] Queued remote candidate (remoteDescription not set)");
                  remoteCandidatesQueue.current.push(cand);
                }
              } catch (candErr) {
                logger.warn("[WebRTC] Skipping invalid creator ICE candidate:", candErr);
              } finally {
                candidatesHandledRef.current = i + 1;
              }
            }
          }
        }
      }
    } catch (err) {
      logger.error("Error handling WebRTC signaling update:", err);
    }
  };

  const [disconnectSeconds, setDisconnectSeconds] = useState<number>(0);
  const disconnectSecondsRef = useRef<number>(0);
  const isReconnectingRef = useRef<boolean>(false);
  const [hasConnectedOnce, setHasConnectedOnce] = useState<boolean>(false);
  const hasConnectedOnceRef = useRef<boolean>(false);

  useEffect(() => {
    if (isRivalConnected) {
      hasConnectedOnceRef.current = true;
      setHasConnectedOnce(true);
    }
  }, [isRivalConnected]);

  // Auto-increment disconnect seconds
  useEffect(() => {
    if (isFriendDuel && !isRivalConnected && !duelFinished && hasConnectedOnceRef.current) {
      disconnectSecondsRef.current = 0;
      setDisconnectSeconds(0);
      const timer = setInterval(() => {
        setDisconnectSeconds((prev) => {
          const next = prev + 1;
          disconnectSecondsRef.current = next;
          return next;
        });
      }, 1000);
      return () => clearInterval(timer);
    } else {
      disconnectSecondsRef.current = 0;
      setDisconnectSeconds(0);
    }
  }, [isRivalConnected, isFriendDuel, duelFinished]);

  const closeWebRTC = () => {
    logger.debug("[WebRTC] Closing peer connection.");
    if (peerConnectionRef.current) {
      // Clean up any silent audio track context to prevent memory leaks or audio node issues
      try {
        peerConnectionRef.current.getSenders().forEach((sender) => {
          const track = sender.track;
          if (track && (track as any)._dummySource) {
            logger.debug("[WebRTC] Cleaning up dummy silent audio track source");
            try {
              (track as any)._dummySource.stop();
            } catch {}
            try {
              (track as any)._dummyCtx.close();
            } catch {}
          }
        });
      } catch {}

      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    if (dataChannelRef.current) {
      dataChannelRef.current.close();
      dataChannelRef.current = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
    if (microphoneStreamRef.current) {
      microphoneStreamRef.current.getTracks().forEach((track) => track.stop());
      microphoneStreamRef.current = null;
    }
    candidatesHandledRef.current = 0;
    setIsP2PActive(false);
  };

  // Auto-reconnect sequence (side-isolated: each player only resets their OWN signaling fields)
  const triggerAutoReconnect = async () => {
    if (isReconnectingRef.current) return;
    isReconnectingRef.current = true;
    logger.debug("[WebRTC Auto-Reconnect] Starting auto-reconnect cycle");
    try {
      const docRef = doc(db, "active_duels", config.id);
      const isCreator = isCreatorRoleRef.current;
      if (isCreator) {
        closeWebRTC();
        await updateDoc(docRef, {
          creatorConnected: true,
          creatorConnectedAt: Date.now(),
          webrtcOffer: null,
          webrtcAnswer: null,
          creatorCandidates: [],
          updatedAt: Date.now()
        });
        logger.debug("[WebRTC Auto-Reconnect] Creator reset own signaling fields.");
      } else if (disconnectSecondsRef.current > 20) {
        closeWebRTC();
        await updateDoc(docRef, {
          playerConnected: true,
          playerConnectedAt: Date.now(),
          webrtcAnswer: null,
          playerCandidates: [],
          updatedAt: Date.now()
        });
        logger.debug("[WebRTC Auto-Reconnect] Player (>20s disconnected) reset own signaling fields.");
      } else {
        closeWebRTC();
        await updateDoc(docRef, {
          playerConnected: true,
          playerConnectedAt: Date.now(),
          updatedAt: Date.now()
        });
        logger.debug("[WebRTC Auto-Reconnect] Player waiting for incoming creator webrtcOffer");
      }
    } catch (err) {
      logger.error("[WebRTC Auto-Reconnect] Error during auto-reconnect:", err);
    } finally {
      isReconnectingRef.current = false;
    }
  };

  useEffect(() => {
    if (!isFriendDuel || duelFinished || !hasConnectedOnceRef.current) return;

    let interval: NodeJS.Timeout;
    if (!isRivalConnected) {
      triggerAutoReconnect();
      interval = setInterval(() => {
        logger.debug("[WebRTC Reconnect loop] Still disconnected. Retrying");
        triggerAutoReconnect();
      }, 8000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isRivalConnected, isFriendDuel, duelFinished]);

  // Background P2P recovery when opponent IS connected via Firestore Relay (4G/5G CGNAT) but WebRTC hasn't opened yet
  useEffect(() => {
    if (!isFriendDuel || duelFinished || !isRivalConnected || isP2PActive) return;

    const retryTimer = setInterval(() => {
      const pc = peerConnectionRef.current;
      const state = pc?.connectionState;
      if (!pc || state === "failed" || state === "disconnected" || state === "closed" || state === "new") {
        logger.debug("[WebRTC] Opponent online via relay; retrying P2P negotiation for VoIP...");
        void triggerAutoReconnect();
      }
    }, 10000);

    return () => clearInterval(retryTimer);
  }, [isFriendDuel, duelFinished, isRivalConnected, isP2PActive]);

  // VoIP call controls
  const dialCall = () => {
    if (!isFriendDuel) {
      void showOledAlert(
        tx(
          "Las llamadas de voz VoIP solo están disponibles en duelos con arqueros reales en línea.",
          "VoIP voice calls are only available in matches with live online archers."
        )
      );
      return;
    }
    if (!isRivalConnected) {
      void showOledAlert(
        tx(
          "Espera a que tu rival entre a la sala para iniciar la llamada.",
          "Wait for your opponent to join the room to start the call."
        )
      );
      return;
    }

    // Unlock remote audio element on caller side inside this direct user click gesture
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1.0;
      remoteAudioRef.current.play().catch(e => logger.debug("[WebRTC] Unlocking remote audio on dial:", e));
    }

    if (!isP2PActive) {
      if (isConnectingVoiceCall) return;
      pendingVoiceDialRef.current = true;
      setIsConnectingVoiceCall(true);
      setConnectionBanner(
        tx("Conectando canal de voz con tu rival...", "Connecting voice channel with your opponent...")
      );
      void triggerAutoReconnect();

      if (pendingVoiceTimeoutRef.current) {
        clearTimeout(pendingVoiceTimeoutRef.current);
      }
      pendingVoiceTimeoutRef.current = setTimeout(() => {
        pendingVoiceTimeoutRef.current = null;
        if (pendingVoiceDialRef.current) {
          pendingVoiceDialRef.current = false;
          setIsConnectingVoiceCall(false);
          void showOledAlert(
            tx(
              "No se pudo abrir el audio directo en esta red móvil. Intenta de nuevo en unos segundos.",
              "Could not open direct audio on this mobile network. Please try again in a few seconds."
            )
          );
        }
      }, 12000);
      return;
    }

    if (callStateRef.current !== "IDLE") return;
    setCallState("DIALING");
    sendDataMessage({ type: "dial" });
  };

  const cancelCall = () => {
    if (callStateRef.current !== "DIALING") return;
    setCallState("IDLE");
    sendDataMessage({ type: "call-cancel" });
  };

  const acceptCall = () => {
    if (callStateRef.current !== "RINGING") return;
    setCallState("ACTIVE");
    setIsIncomingCall(false);
    setIsWalkieTalkieActive(true);
    stopRingingSound();
    setLocalAudioTrackActive(true);
    setCallDuration(0);
    sendDataMessage({ type: "call-accept" });
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1.0;
      remoteAudioRef.current.play().catch(e => logger.warn("[WebRTC] Play remote audio error:", e));
    }
  };

  const declineCall = () => {
    if (callStateRef.current !== "RINGING") return;
    setCallState("IDLE");
    setIsIncomingCall(false);
    stopRingingSound();
    sendDataMessage({ type: "call-decline" });
  };

  const hangupCall = () => {
    if (callStateRef.current !== "ACTIVE") return;
    setCallState("IDLE");
    setIsWalkieTalkieActive(false);
    setLocalAudioTrackActive(false);
    setCallDuration(0);
    sendDataMessage({ type: "call-hangup" });
  };

  const handleCallAction = () => {
    if (navigator.vibrate) {
      navigator.vibrate(40);
    }
    if (callState === "ACTIVE") {
      hangupCall();
    } else if (callState === "DIALING") {
      cancelCall();
    } else if (callState === "RINGING") {
      acceptCall();
    } else {
      dialCall();
    }
  };

  const formatCallDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Call Duration Timer
  useEffect(() => {
    let timer: NodeJS.Timeout | null = null;
    if (callState === "ACTIVE") {
      timer = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } else {
      setCallDuration(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [callState]);

  // Toggle Walkie-Talkie status
  const toggleWalkieTalkie = async () => {
    if (isIncomingCall) {
      setIsIncomingCall(false);
      stopRingingSound();
    }

    const nextActive = !isWalkieTalkieActive;
    setIsWalkieTalkieActive(nextActive);

    // If P2P is active, toggle mic track and send signal
    if (microphoneStreamRef.current) {
      microphoneStreamRef.current.getTracks().forEach(t => t.enabled = nextActive);
    }
    sendDataMessage({ type: "walkie", active: nextActive });
  };

  // Helper to update our own ready state in Firestore
  const updateOurReadyState = async (ready: boolean) => {
    if (!isFriendDuel || !config.id) return;
    try {
      const docRef = doc(db, "active_duels", config.id);
      if (isCreatorRoleRef.current) {
        await updateDoc(docRef, {
          creatorReady: ready,
          updatedAt: Date.now()
        });
      } else {
        await updateDoc(docRef, {
          playerReady: ready,
          updatedAt: Date.now()
        });
      }
    } catch (err) {
      logger.warn("Error updating ready state in Firestore:", err);
    }
  };

  const stopMicrophoneAnalysis = () => {
    if (micAnimFrameId.current !== null) {
      cancelAnimationFrame(micAnimFrameId.current);
      micAnimFrameId.current = null;
    }
    if (walkieMicStreamRef.current) {
      walkieMicStreamRef.current.getTracks().forEach((t) => t.stop());
      walkieMicStreamRef.current = null;
    }
    if (callStateRef.current !== "ACTIVE" && microphoneStreamRef.current) {
      microphoneStreamRef.current.getTracks().forEach((t) => t.stop());
      microphoneStreamRef.current = null;
      setMicrophoneAllowed(false);
    }
    if (walkieAudioCtxRef.current) {
      walkieAudioCtxRef.current.close().catch(() => {});
      walkieAudioCtxRef.current = null;
    }
    audioAnalyserRef.current = null;
    setWalkieWaveAnim([10, 10, 10, 10]);
  };

  const RIVAL_PHRASE_EN_MAP: Record<string, string> = {
    "¡Venga! A ver qué tal tiras esta flecha.": "Let's go! Let's see how you shoot this arrow.",
    "Mucha concentración en esta línea.": "Full focus on the shooting line.",
    "El viento está un poco inestable hoy, ¿eh?": "Wind feels a bit tricky today, right?",
    "¡Buen tiro! Mantén el ritmo.": "Nice shooting! Keep up the rhythm.",
    "Siento un poco de presión en la línea de tiro.": "Feeling the pressure on the shooting line.",
    "Tu turno. ¡Apunta bien!": "Your turn. Aim steady!",
    "¡Impresionante! ¡Qué centro!": "Impressive! Dead center!",
    "¡Un diez perfecto! Qué gran tiro.": "A perfect ten! Great shot.",
    "Vaya tiro en el amarillo. Me pones presión.": "Right in the gold. Putting the pressure on me!",
    "¡Bien hecho! Excelente ejecución.": "Well done! Clean execution.",
    "Una flecha difícil, el viento debió moverla.": "Tough arrow, the wind must have caught it.",
    "No te preocupes, el próximo tiro será mejor.": "No worries, the next shot will be better.",
    "Tranquilo, sacúdete ese tiro y concéntrate.": "Shake that one off and stay focused.",
    "Eso dolió, ¡recuperemos en la siguiente!": "Tough break, let's bounce back on the next arrow!",
    "¡Excelente duelo! Has tirado de maravilla. ¡Felicitaciones por la victoria!": "Great match! You shot brilliantly. Congratulations on the win!",
    "¡Qué buen enfrentamiento! Estuvo muy reñido de principio a fin. Buen juego.": "What a great match! Close from start to finish. Good game!",
    "¡Un empate increíble! Vaya nivel de competencia.": "Incredible tie! Amazing level of competition."
  };

  const resolveActiveBotLang = (): string => {
    const stored =
      typeof window !== "undefined" ? localStorage.getItem("preferred_language") : null;
    return stored || languageRef.current || language || "es";
  };

  const speakRivalPhrase = (text: string) => {
    if (isFriendDuel || !isMountedRef.current) return;
    const activeLang = resolveActiveBotLang();
    const isSpanish = activeLang.toLowerCase().startsWith("es");
    const spokenText = isSpanish ? text : RIVAL_PHRASE_EN_MAP[text] || text;

    playRadioStatic();
    setWalkieText(spokenText);
    setIsRivalSpeaking(true);

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.lang = getSpeechLocale(activeLang);

      const voices = window.speechSynthesis.getVoices();
      const isFemale = ["Daniela", "Laura", "Sofia", "Emma", "Yuna", "Sakura"].some((n) =>
        (config?.rival?.fullName || "").includes(n)
      );
      const selectedVoice =
        pickVoiceForLanguage(voices, activeLang, isFemale) ||
        (!isSpanish ? pickVoiceForLanguage(voices, "en", isFemale) : undefined);

      if (selectedVoice) {
        utterance.voice = selectedVoice;
      }

      utterance.rate = 1.05;
      utterance.pitch = isFemale ? 1.15 : 0.95;

      utterance.onend = () => {
        setIsRivalSpeaking(false);
        playRadioStatic();
        setTimeout(() => setWalkieText(null), 2500);
      };

      utterance.onerror = () => {
        setIsRivalSpeaking(false);
        setTimeout(() => setWalkieText(null), 2500);
      };

      window.speechSynthesis.speak(utterance);
    } else {
      setTimeout(() => {
        setIsRivalSpeaking(false);
        playRadioStatic();
        setTimeout(() => setWalkieText(null), 2500);
      }, 3000);
    }
  };

  const speakRivalPhraseOnTurnStart = () => {
    if (isFriendDuel || !isWalkieTalkieActive || Math.random() > 0.3) return;
    const isSpanish = resolveActiveBotLang().toLowerCase().startsWith("es");
    const phrases = isSpanish
      ? [
          "¡Venga! A ver qué tal tiras esta flecha.",
          "Mucha concentración en esta línea.",
          "El viento está un poco inestable hoy, ¿eh?",
          "¡Buen tiro! Mantén el ritmo.",
          "Siento un poco de presión en la línea de tiro.",
          "Tu turno. ¡Apunta bien!"
        ]
      : [
          "Let's go! Let's see how you shoot this arrow.",
          "Full focus on the shooting line.",
          "Wind feels a bit tricky today, right?",
          "Nice shooting! Keep up the rhythm.",
          "Feeling the pressure on the shooting line.",
          "Your turn. Aim steady!"
        ];
    speakRivalPhrase(phrases[Math.floor(Math.random() * phrases.length)]);
  };

  const speakRivalPhraseOnShot = (score: number) => {
    if (isFriendDuel || !isWalkieTalkieActive) return;
    setTimeout(() => {
      const isSpanish = resolveActiveBotLang().toLowerCase().startsWith("es");
      if (score === 10) {
        const phrases = isSpanish
          ? [
              "¡Impresionante! ¡Qué centro!",
              "¡Un diez perfecto! Qué gran tiro.",
              "Vaya tiro en el amarillo. Me pones presión.",
              "¡Bien hecho! Excelente ejecución."
            ]
          : [
              "Impressive! Dead center!",
              "A perfect ten! Great shot.",
              "Right in the gold. Putting the pressure on me!",
              "Well done! Clean execution."
            ];
        speakRivalPhrase(phrases[Math.floor(Math.random() * phrases.length)]);
      } else if (score <= 6) {
        const phrases = isSpanish
          ? [
              "Una flecha difícil, el viento debió moverla.",
              "No te preocupes, el próximo tiro será mejor.",
              "Tranquilo, sacúdete ese tiro y concéntrate.",
              "Eso dolió, ¡recuperemos en la siguiente!"
            ]
          : [
              "Tough arrow, the wind must have caught it.",
              "No worries, the next shot will be better.",
              "Shake that one off and stay focused.",
              "Tough break, let's bounce back on the next arrow!"
            ];
        speakRivalPhrase(phrases[Math.floor(Math.random() * phrases.length)]);
      }
    }, 1000);
  };

  const speakRivalPhraseOnMatchEnd = (userWon: boolean | null) => {
    if (isFriendDuel || !isWalkieTalkieActive) return;
    setTimeout(() => {
      const isSpanish = resolveActiveBotLang().toLowerCase().startsWith("es");
      if (userWon === true) {
        speakRivalPhrase(
          isSpanish
            ? "¡Excelente duelo! Has tirado de maravilla. ¡Felicitaciones por la victoria!"
            : "Great match! You shot brilliantly. Congratulations on the win!"
        );
      } else if (userWon === false) {
        speakRivalPhrase(
          isSpanish
            ? "¡Qué buen enfrentamiento! Estuvo muy reñido de principio a fin. Buen juego."
            : "What a great match! Close from start to finish. Good game!"
        );
      } else {
        speakRivalPhrase(
          isSpanish
            ? "¡Un empate increíble! Vaya nivel de competencia."
            : "Incredible tie! Amazing level of competition."
        );
      }
    }, 1500);
  };

  // Subscribe to real-time duel doc in Firestore for friend duels
  useEffect(() => {
    if (!isFriendDuel || !config.id) return;

    const docRef = doc(db, "active_duels", config.id);
    let lastConnectedState = false;

    // Helper to update our own connection status in Firestore
    const updateOurStatus = async (connected: boolean) => {
      try {
        if (isCreatorRoleRef.current) {
          // We are creator
          await updateDoc(docRef, {
            creatorConnected: connected,
            creatorConnectedAt: Date.now(),
            updatedAt: Date.now()
          });
        } else {
          // We are player
          await updateDoc(docRef, {
            playerConnected: connected,
            playerConnectedAt: Date.now(),
            updatedAt: Date.now()
          });
        }
      } catch (err) {
        logger.warn("Error updating connection status in Firestore:", err);
      }
    };

    updateOurStatus(true).catch(() => {});

    // Reset our ready states locally and on Firestore to guarantee fresh starts
    setIsUserReady(false);
    setIsRivalReady(false);
    updateOurReadyState(false).catch(() => {});

    // Bind beforeunload to handle abrupt page closes (side-isolated signaling cleanup)
    const handleBeforeUnload = () => {
      updateOurStatus(false).catch(() => {});
      try {
        const isCreator = isCreatorRoleRef.current;
        const ownSignalingCleanup = isCreator
          ? {
              walkieActiveCreator: false,
              webrtcOffer: null,
              creatorCandidates: [],
              updatedAt: Date.now()
            }
          : {
              walkieActivePlayer: false,
              webrtcAnswer: null,
              playerCandidates: [],
              updatedAt: Date.now()
            };
        updateDoc(docRef, ownSignalingCleanup).catch(() => {});
      } catch {}
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    // Subscribe to Firestore changes
    const unsubscribe = onSnapshot(docRef, async (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        let connected = false;

        const isCreator = isCreatorRoleRef.current;
        if (isCreator) {
          // We are creator. Rival is player.
          connected = data.playerConnected === true;
          if (typeof data.playerUid === "string" && data.playerUid.trim()) {
            rivalUidRef.current = data.playerUid.trim();
          }
          if (data.playerName && config.rival.fullName !== data.playerName) {
            config.rival.fullName = data.playerName;
          }
        } else {
          // We are player. Rival is creator.
          connected = data.creatorConnected === true;
          if (typeof data.creatorUid === "string" && data.creatorUid.trim()) {
            rivalUidRef.current = data.creatorUid.trim();
          }
          if (data.creatorName && config.rival.fullName !== data.creatorName) {
            config.rival.fullName = data.creatorName;
          }
        }

        // Detect opponent voluntary forfeit via Firestore
        if (
          data.status === "forfeited" &&
          data.forfeitByUid &&
          data.forfeitByUid !== user.uid &&
          !duelFinishedRef.current
        ) {
          void awardForfeitVictory();
          return;
        }

        isRivalFirestoreConnectedRef.current =
          connected && data.status !== "forfeited" && data.status !== "cancelled";

        // Monitor connection status: trust Firestore whenever P2P DataChannel isn't open (e.g. 4G/5G CGNAT)
        if (!isP2PActiveRef.current) {
          setIsRivalConnected(isRivalFirestoreConnectedRef.current);
        }

        // Reliable Firestore fallback for ready states & target verification photo
        const remoteReady = isCreator ? data.playerReady : data.creatorReady;
        if (remoteReady === true) {
          setIsRivalPresent(true);
          setIsRivalReady(true);
        } else if (!isP2PActiveRef.current && remoteReady !== undefined) {
          setIsRivalReady(false);
        }

        const remotePhoto = isCreator ? data.playerPhoto : data.creatorPhoto;
        if (typeof remotePhoto === "string" && remotePhoto.length > 0) {
          setRivalPhoto(remotePhoto);
        }

        // Firestore 4G/5G Relay Fallback: idempotently reconcile opponent shots & shoot-off by (end, idx)
        const remoteShotsRaw = isCreator ? data.playerShots : data.creatorShots;
        if (Array.isArray(remoteShotsRaw)) {
          setRivalTiros((prev) => {
            let changed = false;
            const nextTiros = prev.map((arr) => [...(arr || [])]);
            while (nextTiros.length < 5) nextTiros.push([]);

            for (let eIdx = 0; eIdx < 5; eIdx++) {
              const endItems = remoteShotsRaw
                .filter((s: any) => s && typeof s.end === "number" && s.end === eIdx)
                .sort((a: any, b: any) => Number(a.idx ?? 0) - Number(b.idx ?? 0))
                .slice(0, 3);
              const remoteVals = endItems.map((s: any) =>
                s.label !== undefined && s.label !== null && String(s.label).length > 0
                  ? s.label
                  : Number(s.score ?? 0)
              );
              const localEnd = nextTiros[eIdx] || [];

              if (!isP2PActiveRef.current) {
                const same =
                  localEnd.length === remoteVals.length &&
                  localEnd.every((v, idx) => String(v) === String(remoteVals[idx]));
                if (!same) {
                  nextTiros[eIdx] = remoteVals;
                  changed = true;
                }
              } else if (remoteVals.length > localEnd.length) {
                nextTiros[eIdx] = [...localEnd, ...remoteVals.slice(localEnd.length)];
                changed = true;
              }
            }
            return changed ? nextTiros : prev;
          });

          setRivalImpacts((prev) => {
            const validCoords = remoteShotsRaw.filter(
              (s: any) =>
                s &&
                typeof s.end === "number" &&
                typeof s.idx === "number" &&
                typeof s.x === "number" &&
                typeof s.y === "number"
            );
            if (!isP2PActiveRef.current) {
              const mapped: ShotImpact[] = validCoords.map((s: any) => ({
                endIdx: s.end,
                arrowIdx: s.idx,
                x: s.x,
                y: s.y,
                value: String(s.label ?? s.score ?? "0")
              }));
              const same =
                prev.length === mapped.length &&
                prev.every(
                  (p, i) =>
                    p.endIdx === mapped[i].endIdx &&
                    p.arrowIdx === mapped[i].arrowIdx &&
                    p.value === mapped[i].value
                );
              return same ? prev : mapped;
            }
            let added = false;
            const nextImpacts = [...prev];
            for (const s of validCoords) {
              const exists = nextImpacts.some(
                (imp) => imp.endIdx === s.end && imp.arrowIdx === s.idx
              );
              if (!exists) {
                nextImpacts.push({
                  endIdx: s.end,
                  arrowIdx: s.idx,
                  x: s.x,
                  y: s.y,
                  value: String(s.label ?? s.score ?? "0")
                });
                added = true;
              }
            }
            return added ? nextImpacts : prev;
          });
        }

        const remoteShootoff = isCreator ? data.playerShootoff : data.creatorShootoff;
        if (remoteShootoff && typeof remoteShootoff.score === "number") {
          setRivalShootOffShot((prev) =>
            prev === remoteShootoff.score ? prev : remoteShootoff.score
          );
          if (typeof remoteShootoff.distanceToCenter === "number") {
            setRivalShootOffDistCm((prev) =>
              prev === remoteShootoff.distanceToCenter ? prev : remoteShootoff.distanceToCenter
            );
          }
        } else if (remoteShootoff === null && !isP2PActiveRef.current) {
          setRivalShootOffShot((prev) => (prev === null ? prev : null));
          setRivalShootOffDistCm((prev) => (prev === null ? prev : null));
        }

        // Non-blocking UI banner and vibrate on connection established
        if (connected && !lastConnectedState) {
          setConnectionBanner(
            txCurrent("Oponente conectado a la arena", "Opponent connected to the arena")
          );
          if (navigator.vibrate) {
            navigator.vibrate([30, 50, 30]);
          }
        }
        lastConnectedState = connected;

        // Auto-start WebRTC once both Creator and Player are connected
        const bothConnected = data.creatorConnected === true && data.playerConnected === true;
        if (bothConnected) {
          if (!peerConnectionRef.current) {
            await initWebRTC(isCreator, data);
          }
          await handleSignalingUpdate(isCreator, data);
        }
      }
    });

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      unsubscribe();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      // Notify remote peer cleanly without triggering false mid-game forfeit when match already ended
      sendDataMessage({ type: "exit", finished: duelFinishedRef.current });
      // Mark ourselves as offline when unmounting (guarded against unhandledrejection)
      updateOurStatus(false).catch(() => {});
      // Clean up ONLY our own walkie & WebRTC signaling fields (`AUD-FB-13` side isolation)
      try {
        const isCreator = isCreatorRoleRef.current;
        const ownSignalingCleanup = isCreator
          ? {
              walkieActiveCreator: false,
              webrtcOffer: null,
              creatorCandidates: [],
              updatedAt: Date.now()
            }
          : {
              walkieActivePlayer: false,
              webrtcAnswer: null,
              playerCandidates: [],
              updatedAt: Date.now()
            };
        updateDoc(docRef, ownSignalingCleanup).catch(() => {});
      } catch {}
      stopMicrophoneAnalysis();
      closeWebRTC();
      stopRingingSound();
      if (pendingVoiceTimeoutRef.current) {
        clearTimeout(pendingVoiceTimeoutRef.current);
        pendingVoiceTimeoutRef.current = null;
      }
      pendingVoiceDialRef.current = false;
    };
  }, [isFriendDuel, config.id]);

  // Rival Ready Simulation (Only for Bots)
  useEffect(() => {
    if (!isReadyCheckActive || duelFinished || isFriendDuel) return;

    // Simulate bot reporting "Estoy en la línea"
    if (!isRivalPresent) {
      const timer = setTimeout(() => {
        setIsRivalPresent(true);
      }, 600 + Math.random() * 800);
      return () => clearTimeout(timer);
    }

    // Simulate bot clicking "Iniciar Tirada" once user is present
    if (isRivalPresent && !isRivalReady && isUserPresent) {
      const timer = setTimeout(() => {
        setIsRivalReady(true);
        if (navigator.vibrate) {
          navigator.vibrate(15);
        }
      }, 800 + Math.random() * 1000);
      return () => clearTimeout(timer);
    }
  }, [isReadyCheckActive, isRivalPresent, isRivalReady, isUserPresent, duelFinished, isFriendDuel]);

  // Countdown when both ready
  useEffect(() => {
    if (isReadyCheckActive && isUserReady && isRivalReady && !duelFinished) {
      setReadyCountdown(3);
    }
  }, [isReadyCheckActive, isUserReady, isRivalReady, duelFinished]);

  useEffect(() => {
    if (readyCountdown === null) return;

    if (readyCountdown > 0) {
      const timer = setTimeout(() => {
        setReadyCountdown(readyCountdown - 1);
        if (navigator.vibrate) {
          navigator.vibrate(20);
        }
      }, 1000);
      return () => clearTimeout(timer);
    } else {
      setIsReadyCheckActive(false);
      setReadyCountdown(null);
      // Play Olympic beep (1 beep starting the shot)!
      playWABeepStart();
      // Occasionally trigger oponent speech at the start of shot
      speakRivalPhraseOnTurnStart();
    }
  }, [readyCountdown]);

  // Walkie-Talkie mic handler (isolated stream + AudioContext refs so Android mic indicator turns off immediately)
  const startMicrophoneAnalysis = async () => {
    try {
      if (micAnimFrameId.current !== null) {
        cancelAnimationFrame(micAnimFrameId.current);
        micAnimFrameId.current = null;
      }
      if (walkieMicStreamRef.current) {
        walkieMicStreamRef.current.getTracks().forEach((t) => t.stop());
        walkieMicStreamRef.current = null;
      }
      if (walkieAudioCtxRef.current) {
        walkieAudioCtxRef.current.close().catch(() => {});
        walkieAudioCtxRef.current = null;
      }

      let stream: MediaStream | null = null;
      const existingLiveTracks = microphoneStreamRef.current
        ? microphoneStreamRef.current.getAudioTracks().filter((t) => t.readyState === "live")
        : [];
      if (existingLiveTracks.length > 0) {
        stream = new MediaStream(existingLiveTracks.map((t) => t.clone()));
      } else {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          setMicrophoneAllowed(true);
        } catch (micErr) {
          logger.warn("[WebRTC] Walkie microphone access denied:", micErr);
          setMicrophoneAllowed(false);
        }
      }

      if (!isMountedRef.current) {
        if (stream) {
          stream.getTracks().forEach((t) => t.stop());
        }
        return;
      }

      if (!stream) {
        simulateStaticWave();
        return;
      }

      walkieMicStreamRef.current = stream;

      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new AudioContextClass();
      walkieAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 32;
      source.connect(analyser);
      audioAnalyserRef.current = analyser;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const updateWave = () => {
        if (!audioAnalyserRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        
        const newWaves = Array.from(dataArray)
          .slice(0, 4)
          .map((v) => Math.max(10, Math.min(50, (v / 255) * 45 + 10)));
          
        setWalkieWaveAnim(newWaves.length ? newWaves : [10, 10, 10, 10]);
        micAnimFrameId.current = requestAnimationFrame(updateWave);
      };

      updateWave();
    } catch (e) {
      logger.warn("Microphone analysis failed:", e);
      simulateStaticWave();
    }
  };

  const simulateStaticWave = () => {
    const update = () => {
      setWalkieWaveAnim([
        Math.random() * 20 + 10,
        Math.random() * 30 + 10,
        Math.random() * 25 + 10,
        Math.random() * 15 + 10
      ]);
      micAnimFrameId.current = requestAnimationFrame(update);
    };
    update();
  };

  useEffect(() => {
    if (isWalkieTalkieActive) {
      startMicrophoneAnalysis();
    } else {
      stopMicrophoneAnalysis();
    }
    return () => {
      stopMicrophoneAnalysis();
    };
  }, [isWalkieTalkieActive]);

  // Unconditional unmount cleanup for both bot and live duels (cancels speechSynthesis, rAF, mic streams & AudioContext)
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (micAnimFrameId.current !== null) {
        cancelAnimationFrame(micAnimFrameId.current);
        micAnimFrameId.current = null;
      }
      if (walkieMicStreamRef.current) {
        walkieMicStreamRef.current.getTracks().forEach((t) => t.stop());
        walkieMicStreamRef.current = null;
      }
      if (microphoneStreamRef.current) {
        microphoneStreamRef.current.getTracks().forEach((t) => t.stop());
        microphoneStreamRef.current = null;
      }
      if (walkieAudioCtxRef.current) {
        walkieAudioCtxRef.current.close().catch(() => {});
        walkieAudioCtxRef.current = null;
      }
      audioAnalyserRef.current = null;
      stopRingingSound();
    };
  }, []);

  // Convert coordinate on SVG target grid to score value
  const getCoordsFromClient = (clientX: number, clientY: number) => {
    const svgElement = dianaRef.current;
    if (!svgElement) return null;

    const rect = svgElement.getBoundingClientRect();
    const pctX = ((clientX - rect.left) / rect.width) * 100;
    const pctY = ((clientY - rect.top) / rect.height) * 100;

    // Clamp coordinates inside diana bounds (0 to 100)
    const clampedX = Math.max(0, Math.min(100, pctX));
    const clampedY = Math.max(0, Math.min(100, pctY));

    // Calculate score value based on distance from center (50, 50)
    const dx = clampedX - 50;
    const dy = clampedY - 50;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Find the corresponding ring
    const sortedRings = [...presetRings].sort((a, b) => a.r - b.r);
    const matchingRing = sortedRings.find((ring) => distance <= ring.r);
    const value = matchingRing ? matchingRing.v : "M";

    return { x: clampedX, y: clampedY, value };
  };

  // Calculate coordinates for keyboard values to plot them on target
  const getCoordinatesForScore = (val: string, randomizeWithinRing = false) => {
    const sorted = [...presetRings].sort((a, b) => a.r - b.r);
    if (val === "X") {
      if (!randomizeWithinRing) return { x: 50, y: 50 };
      const xRing = sorted.find((r) => r.v === "X");
      const tenRing = sorted.find((r) => r.v === "10");
      const outerR = xRing ? xRing.r : tenRing ? tenRing.r * 0.5 : 2.4;
      const radius = (0.08 + Math.random() * 0.84) * outerR;
      const angle = Math.random() * Math.PI * 2;
      return {
        x: Math.max(1, Math.min(99, 50 + Math.cos(angle) * radius)),
        y: Math.max(1, Math.min(99, 50 + Math.sin(angle) * radius))
      };
    }
    const idx = sorted.findIndex((r) => r.v === val);
    if (idx !== -1) {
      const innerR = idx > 0 ? sorted[idx - 1].r : 0;
      const outerR = sorted[idx].r;
      if (randomizeWithinRing) {
        const radius = innerR + (0.08 + Math.random() * 0.84) * Math.max(0.4, outerR - innerR);
        const angle = Math.random() * Math.PI * 2;
        return {
          x: Math.max(1, Math.min(99, 50 + Math.cos(angle) * radius)),
          y: Math.max(1, Math.min(99, 50 + Math.sin(angle) * radius))
        };
      }
      const midR = (innerR + outerR) / 2;
      return { x: 50, y: Math.min(99, 50 + midR) };
    }
    if (randomizeWithinRing) {
      const maxRingR = sorted.length > 0 ? sorted[sorted.length - 1].r : 48;
      const radius = maxRingR + 0.5 + Math.random() * 1.5;
      const angle = Math.random() * Math.PI * 2;
      return {
        x: Math.max(1, Math.min(99, 50 + Math.cos(angle) * radius)),
        y: Math.max(1, Math.min(99, 50 + Math.sin(angle) * radius))
      };
    }
    return { x: 50, y: 99 }; // Miss (M)
  };

  // Evaluate points after end completion
  const evaluateEndCompletion = (userEndShots: (string | number)[], rivalEndShots: (string | number)[]) => {
    const userSum = userEndShots.reduce((sum: number, b) => sum + getValNumeric(b), 0);
    const rivalSum = rivalEndShots.reduce((sum: number, b) => sum + getValNumeric(b), 0);

    let summaryMsg = "";

    if (isCompound) {
      if (userSum > rivalSum) {
        summaryMsg = tx(
          `¡Ganaste la ronda! +${userSum} a +${rivalSum}`,
          `You won the end! +${userSum} to +${rivalSum}`
        );
      } else if (rivalSum > userSum) {
        summaryMsg = tx(
          `El rival ganó la ronda. +${rivalSum} a +${userSum}`,
          `Opponent won the end. +${rivalSum} to +${userSum}`
        );
      } else {
        summaryMsg = tx(
          `Ronda empatada a ${userSum} puntos`,
          `End tied at ${userSum} points`
        );
      }
    } else {
      if (userSum > rivalSum) {
        setUserSetPoints((prev) => prev + 2);
        summaryMsg = tx(
          `¡Ganaste el Set! +2 Pts (Tus tiros: ${userSum} vs ${rivalSum})`,
          `You won the Set! +2 Pts (Your end: ${userSum} vs ${rivalSum})`
        );
      } else if (rivalSum > userSum) {
        setRivalSetPoints((prev) => prev + 2);
        summaryMsg = tx(
          `Set para el rival. +2 Pts (Tus tiros: ${userSum} vs ${rivalSum})`,
          `Set goes to opponent. +2 Pts (Your end: ${userSum} vs ${rivalSum})`
        );
      } else {
        setUserSetPoints((prev) => prev + 1);
        setRivalSetPoints((prev) => prev + 1);
        summaryMsg = tx(
          `Set empatado. +1 Pt cada uno (${userSum} vs ${rivalSum})`,
          `Set tied. +1 Pt each (${userSum} vs ${rivalSum})`
        );
      }
    }

    setEndSummaryMsg(summaryMsg);
    if (isFriendDuel) {
      setUserPhoto(null);
      setRivalPhoto(null);
      setValidationPhase("UPLOAD");
    } else {
      // Bot / Solo matches skip mandatory photo verification and advance smoothly to end summary
      setValidationPhase("IDLE");
      setEndSummary(summaryMsg);
    }
  };

  // Simulate rival shoot-off arrow
  const simulateRivalShootOff = () => {
    setRivalThinking(true);
    setTimeout(() => {
      const rand = Math.random();
      const ratingVal = config.rival.rating;
      let score = 9;

      if (ratingVal >= 9.5) {
        score = rand > 0.35 ? 10 : rand > 0.05 ? 9 : 8;
      } else if (ratingVal >= 9.0) {
        score = rand > 0.6 ? 10 : rand > 0.15 ? 9 : rand > 0.03 ? 8 : 7;
      } else if (ratingVal >= 8.0) {
        score = rand > 0.8 ? 10 : rand > 0.35 ? 9 : rand > 0.1 ? 8 : 7;
      } else {
        score = rand > 0.9 ? 10 : rand > 0.6 ? 9 : rand > 0.25 ? 8 : rand > 0.1 ? 7 : 6;
      }
      const targetSpec = getExactTargetDimensions(
        Number(config.distance) || (isCompound ? 50 : 70),
        config.bowType || (isCompound ? "Compound" : "Recurve"),
        dianaPresetKey
      );
      const ringW = targetSpec.ringWidthCm;
      const ringIdxFromCenter = Math.max(0, 10 - score);
      const simulatedDistCm = Number(((ringIdxFromCenter + 0.12 + Math.random() * 0.76) * ringW).toFixed(4));
      setRivalShootOffShot(score);
      setRivalShootOffDistCm(simulatedDistCm);
      setRivalThinking(false);
    }, 1800);
  };

  // Simulate rival shot
  const simulateRivalShot = (nextArrow: number, userEndShots: (string | number)[]) => {
    setRivalThinking(true);
    const delay = 1200 + Math.random() * 1200;
    setTimeout(() => {
      const updatedRival = [...rivalTiros];
      const ratingVal = config.rival.rating;
      const rand = Math.random();

      let rivalScore = "9";
      if (ratingVal >= 9.5) {
        rivalScore = rand > 0.35 ? "10" : rand > 0.05 ? "9" : "8";
      } else if (ratingVal >= 9.0) {
        rivalScore = rand > 0.6 ? "10" : rand > 0.15 ? "9" : rand > 0.03 ? "8" : "7";
      } else if (ratingVal >= 8.0) {
        rivalScore = rand > 0.8 ? "10" : rand > 0.35 ? "9" : rand > 0.1 ? "8" : rand > 0.02 ? "7" : "6";
      } else {
        rivalScore = rand > 0.9 ? "10" : rand > 0.6 ? "9" : rand > 0.25 ? "8" : rand > 0.1 ? "7" : rand > 0.02 ? "6" : "5";
      }

      updatedRival[currentEnd] = [...(updatedRival[currentEnd] || []), rivalScore];
      setRivalTiros(updatedRival);
      setRivalThinking(false);
    }, delay);
  };

  const registerShot = (x: number, y: number, value: string) => {
    const numericValue = getValNumeric(value);

    setAnimatingValue({ value, id: Date.now() });

    const arrowIndexForShot = isShootOff ? 99 : userTiros[currentEnd].length;
    const newImpact: ShotImpact = {
      endIdx: currentEnd,
      arrowIdx: arrowIndexForShot,
      x,
      y,
      value
    };
    const nextImpacts = [...impacts, newImpact];
    setImpacts(nextImpacts);

    speakRivalPhraseOnShot(numericValue);

    if (isShootOff) {
      const targetSpec = getExactTargetDimensions(
        Number(config.distance) || (isCompound ? 50 : 70),
        config.bowType || (isCompound ? "Compound" : "Recurve"),
        dianaPresetKey
      );
      const svgDist = Math.hypot(x - 50, y - 50);
      const distCm = Number(((svgDist / 48) * targetSpec.visibleRadiusCm).toFixed(4));
      setUserShootOffShot(numericValue);
      setUserShootOffDistCm(distCm);
      if (isFriendDuel) {
        sendDataMessage({ type: "shootoff", value: numericValue, distCm });
        void syncLocalShootOffToFirestore({
          score: numericValue,
          ...(Number.isFinite(distCm) ? { distanceToCenter: distCm } : {})
        });
      } else {
        simulateRivalShootOff();
      }
      return;
    }

    const updatedTiros = [...userTiros];
    const currentEndShots = [...updatedTiros[currentEnd], value];
    updatedTiros[currentEnd] = currentEndShots;
    setUserTiros(updatedTiros);

    const nextArrow = currentArrow + 1;
    setCurrentArrow(nextArrow);

    if (typeof navigator !== "undefined" && navigator.vibrate) {
      if (value === "10" || value === "X") {
        navigator.vibrate([25, 40, 35]);
      } else if (value === "M") {
        navigator.vibrate([45, 30, 45]);
      } else {
        navigator.vibrate(20);
      }
    }

    if (isFriendDuel) {
      // Arrows 1 & 2 sync live; arrow 3 waits for explicit "Confirmar Ronda" so the archer can review or undo first
      if (currentEndShots.length < 3) {
        sendDataMessage({
          type: "shot",
          value,
          x,
          y,
          arrowIdx: arrowIndexForShot,
          mode
        });
        void syncLocalShotsToFirestore(updatedTiros, nextImpacts);
      }
    } else {
      simulateRivalShot(nextArrow, currentEndShots);
    }
  };

  // Attaches touch events for sliding magnifier zoom on target SVG
  useEffect(() => {
    const diana = dianaRef.current;
    if (!diana || mode !== "TARGET" || rivalThinking || duelFinished || validationPhase !== "IDLE") return;

    const onStart = (clientX: number, clientY: number) => {
      if (isShootOff && userShootOffShot !== null) return;
      if (!isShootOff && userTiros[currentEnd].length >= 3) return;

      touchStartX.current = clientX;
      touchStartY.current = clientY;
      estaScrolleandoRef.current = false;

      const coords = getCoordsFromClient(clientX, clientY);
      if (!coords) return;

      if (lupaTimer.current) clearTimeout(lupaTimer.current);

      lupaTimer.current = setTimeout(() => {
        if (!estaScrolleandoRef.current) {
          setLupaState({
            active: true,
            x: coords.x,
            y: coords.y,
            clientX,
            clientY,
            value: coords.value
          });
          if (navigator.vibrate) {
            navigator.vibrate(20);
          }
        }
      }, 220);
    };

    const onMove = (clientX: number, clientY: number, e: Event) => {
      const dx = clientX - touchStartX.current;
      const dy = clientY - touchStartY.current;

      if (!lupaStateRef.current.active && Math.sqrt(dx * dx + dy * dy) > 10) {
        estaScrolleandoRef.current = true;
        if (lupaTimer.current) {
          clearTimeout(lupaTimer.current);
          lupaTimer.current = null;
        }
      }

      if (lupaStateRef.current.active || lupaTimer.current) {
        if (e.cancelable) {
          e.preventDefault();
        }

        const coords = getCoordsFromClient(clientX, clientY);
        if (coords) {
          setLupaState(prev => {
            if (!prev.active) return prev;
            return {
              ...prev,
              x: coords.x,
              y: coords.y,
              clientX,
              clientY,
              value: coords.value
            };
          });
        }
      }
    };

    const onEnd = (clientX: number, clientY: number, e: Event) => {
      if (lupaTimer.current) {
        clearTimeout(lupaTimer.current);
        lupaTimer.current = null;
      }

      const active = lupaStateRef.current.active;
      const x = lupaStateRef.current.x;
      const y = lupaStateRef.current.y;
      const value = lupaStateRef.current.value;

      if (active) {
        registerShot(x, y, value);
        setLupaState({ active: false, x: 50, y: 50, clientX: 0, clientY: 0, value: "" });
        if (e.cancelable) e.preventDefault();
      } else if (!estaScrolleandoRef.current) {
        const coords = getCoordsFromClient(clientX, clientY);
        if (coords) {
          registerShot(coords.x, coords.y, coords.value);
        }
        if (e.cancelable) e.preventDefault();
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      if (e.touches.length > 1) return; // Allow pinch-to-zoom
      onStart(e.touches[0].clientX, e.touches[0].clientY);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      if (e.touches.length > 1) return; // Allow pinch-to-zoom
      onMove(e.touches[0].clientX, e.touches[0].clientY, e);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.changedTouches.length === 0) return;
      onEnd(e.changedTouches[0].clientX, e.changedTouches[0].clientY, e);
    };

    const handleMouseDown = (e: MouseEvent) => {
      onStart(e.clientX, e.clientY);
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    };

    const handleMouseMove = (e: MouseEvent) => {
      onMove(e.clientX, e.clientY, e);
    };

    const handleMouseUp = (e: MouseEvent) => {
      onEnd(e.clientX, e.clientY, e);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    diana.addEventListener("touchstart", handleTouchStart, { passive: false });
    diana.addEventListener("touchmove", handleTouchMove, { passive: false });
    diana.addEventListener("touchend", handleTouchEnd, { passive: false });
    diana.addEventListener("mousedown", handleMouseDown);

    return () => {
      diana.removeEventListener("touchstart", handleTouchStart);
      diana.removeEventListener("touchmove", handleTouchMove);
      diana.removeEventListener("touchend", handleTouchEnd);
      diana.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [mode, currentEnd, currentArrow, isShootOff, userShootOffShot, userTiros, rivalThinking, duelFinished, validationPhase, isReadyCheckActive]);

  // Keyboard button click handler
  const handleScoreInput = (value: string) => {
    if (rivalThinking || duelFinished || validationPhase !== "IDLE") return;
    if (isShootOff && userShootOffShot !== null) return;
    if (!isShootOff && userTiros[currentEnd].length >= 3) return;

    const coords = getCoordinatesForScore(value, isShootOff);
    registerShot(coords.x, coords.y, value);
  };

  // Explicit Round Confirmation button ("Confirmar Ronda")
  const handleConfirmRound = () => {
    if (rivalThinking || duelFinished || validationPhase !== "IDLE" || isShootOff) return;
    const endShots = userTiros[currentEnd] || [];
    if (endShots.length < 3 || confirmedEndIdx === currentEnd) return;

    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate([25, 35, 25]);
    }

    setConfirmedEndIdx(currentEnd);

    if (isFriendDuel) {
      const thirdImpact = impacts.find(
        (imp) => imp.endIdx === currentEnd && imp.arrowIdx === 2
      );
      const thirdValue = String(endShots[2] ?? "0");
      sendDataMessage({
        type: "shot",
        value: thirdValue,
        x: thirdImpact?.x ?? 50,
        y: thirdImpact?.y ?? 50,
        arrowIdx: 2,
        mode
      });
      void syncLocalShotsToFirestore(userTiros, impacts);
    }
  };

  // Undo button / backspace key handler
  const handleUndo = () => {
    if (rivalThinking || duelFinished || validationPhase !== "IDLE") return;
    if (!isShootOff && confirmedEndIdx === currentEnd) return;

    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(30);
    }

    if (isShootOff) {
      setUserShootOffShot(null);
      setUserShootOffDistCm(null);
      if (isFriendDuel) {
        sendDataMessage({ type: "undo-shootoff" });
        void syncLocalShootOffToFirestore(null);
      }
      return;
    }

    const shotsCount = userTiros[currentEnd].length;
    if (shotsCount === 0) return;

    // Remove last impact point
    const filteredImpacts = impacts.filter(
      (imp) => !(imp.endIdx === currentEnd && imp.arrowIdx === shotsCount - 1)
    );
    setImpacts(filteredImpacts);

    // Remove last shot
    const updatedTiros = [...userTiros];
    updatedTiros[currentEnd] = updatedTiros[currentEnd].slice(0, -1);
    setUserTiros(updatedTiros);
    setCurrentArrow(shotsCount - 1);

    if (isFriendDuel) {
      sendDataMessage({ type: "undo" });
      void syncLocalShotsToFirestore(updatedTiros, filteredImpacts);
    } else {
      // Also remove rival corresponding shot
      const updatedRivalTiros = [...rivalTiros];
      if (updatedRivalTiros[currentEnd].length > updatedTiros[currentEnd].length) {
        updatedRivalTiros[currentEnd] = updatedRivalTiros[currentEnd].slice(0, updatedTiros[currentEnd].length);
        setRivalTiros(updatedRivalTiros);
      }
    }
  };

  // Universal Duel Result Sharing (Web Share API prioritized + Messaging fallback)
  const handleShareDuelWhatsApp = async () => {
    const userTotal = userTiros.flat().reduce((sum: number, val) => sum + getValNumeric(val), 0);
    const rivalTotal = rivalTiros.flat().reduce((sum: number, val) => sum + getValNumeric(val), 0);
    const isSpanish = resolveActiveBotLang().toLowerCase().startsWith("es");
    const outcomeText = isSpanish
      ? winner === "USER"
        ? "¡VICTORIA!"
        : winner === "RIVAL"
        ? "Derrota"
        : "Empate"
      : winner === "USER"
      ? "VICTORY!"
      : winner === "RIVAL"
      ? "Defeat"
      : "Tie";

    const message = isSpanish
      ? `*ELIMINATORIAS ONLINE · 101010 THE APP*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `• *Resultado:* ${outcomeText}\n` +
        `• *Formato:* ${config.bowType} · ${config.distance}m\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `• *${user.fullName || "Tú"}:* ${userTotal} pts ${!isCompound ? `(${userSetPoints} SP)` : ""}\n` +
        `• *${config.rival.fullName}:* ${rivalTotal} pts ${!isCompound ? `(${rivalSetPoints} SP)` : ""}\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `🎯 *101010 THE APP*`
      : `*ONLINE MATCH · 101010 THE APP*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `• *Result:* ${outcomeText}\n` +
        `• *Format:* ${config.bowType} · ${config.distance}m\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `• *${user.fullName || "You"}:* ${userTotal} pts ${!isCompound ? `(${userSetPoints} SP)` : ""}\n` +
        `• *${config.rival.fullName}:* ${rivalTotal} pts ${!isCompound ? `(${rivalSetPoints} SP)` : ""}\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `🎯 *101010 THE APP*`;

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: isSpanish ? `Duelo 1v1 - 101010 THE APP` : `1v1 Match - 101010 THE APP`,
          text: message
        });
        return;
      } catch (err: any) {
        if (err.name === "AbortError") return;
        console.error("Share error:", err);
      }
    }

    if (typeof window !== "undefined" && (window as any).ArcheryNativeShare?.shareWhatsAppText) {
      (window as any).ArcheryNativeShare.shareWhatsAppText(message);
      return;
    }

    const encoded = encodeURIComponent(message);
    window.open(`https://wa.me/?text=${encoded}`, "_blank", "noopener,noreferrer");
  };

  const handleBackspace = () => {
    handleUndo();
  };

  // Calculate Centroid & Dispersion of user's active set impacts
  const getCentroidAndDispersion = () => {
    const imps = impacts.filter(imp => imp.endIdx === currentEnd);
    if (imps.length === 0) return null;

    let sumX = 0;
    let sumY = 0;
    imps.forEach(imp => {
      sumX += imp.x;
      sumY += imp.y;
    });
    const cx = sumX / imps.length;
    const cy = sumY / imps.length;

    let sumDist = 0;
    imps.forEach(imp => {
      const dx = imp.x - cx;
      const dy = imp.y - cy;
      sumDist += Math.sqrt(dx * dx + dy * dy);
    });
    const dispersion = sumDist / imps.length;

    return { cx, cy, dispersion };
  };

  // Check shoot-off winner (Reglamento WA: Mayor puntaje o flecha más cercana al centro en cm/mm)
  useEffect(() => {
    if (isShootOff && userShootOffShot !== null && rivalShootOffShot !== null) {
      setTimeout(() => {
        if (userShootOffShot > rivalShootOffShot) {
          setWinner("USER");
          setDuelFinished(true);
          triggerConfetti();
          speakRivalPhraseOnMatchEnd(true);
        } else if (rivalShootOffShot > userShootOffShot) {
          setWinner("RIVAL");
          setDuelFinished(true);
          speakRivalPhraseOnMatchEnd(false);
        } else if (
          userShootOffDistCm !== null &&
          rivalShootOffDistCm !== null &&
          Math.abs(userShootOffDistCm - rivalShootOffDistCm) > 0.0001
        ) {
          if (userShootOffDistCm < rivalShootOffDistCm) {
            setWinner("USER");
            setDuelFinished(true);
            triggerConfetti();
            speakRivalPhraseOnMatchEnd(true);
          } else {
            setWinner("RIVAL");
            setDuelFinished(true);
            speakRivalPhraseOnMatchEnd(false);
          }
        } else {
          void showOledAlert(
            tx(
              "¡Empate exacto en distancia al centro! Se dispara otra flecha de desempate.",
              "Exact tie in distance to center! Shoot another shoot-off arrow."
            )
          );
          setUserShootOffShot(null);
          setRivalShootOffShot(null);
          setUserShootOffDistCm(null);
          setRivalShootOffDistCm(null);
          if (isFriendDuel) {
            void syncLocalShootOffToFirestore(null);
          }
        }
      }, 800);
    }
  }, [isShootOff, userShootOffShot, rivalShootOffShot, userShootOffDistCm, rivalShootOffDistCm]);

  // Trigger end completion evaluation once the user explicitly confirms their 3-arrow round AND rival has 3 arrows
  useEffect(() => {
    if (validationPhase !== "IDLE" || endSummary !== null || duelFinished || isShootOff) return;
    if (confirmedEndIdx !== currentEnd) return;

    const userEndShots = userTiros[currentEnd] || [];
    const rivalEndShots = rivalTiros[currentEnd] || [];

    if (userEndShots.length === 3 && rivalEndShots.length === 3) {
      evaluateEndCompletion(userEndShots, rivalEndShots);
    }
  }, [userTiros, rivalTiros, currentEnd, confirmedEndIdx, isShootOff, validationPhase, endSummary, duelFinished]);

  // Simulate rival upload delay
  const simulateRivalUpload = () => {
    setTimeout(() => {
      setRivalPhoto("rival_done");
    }, 1500);
  };

  // Evaluate set/match winner after points update
  useEffect(() => {
    if (endSummary === null) return;

    const nextEnd = currentEnd + 1;
    let matchOver = false;
    let finalWinner: "USER" | "RIVAL" | "TIE" | null = null;

    if (isCompound) {
      if (nextEnd === 5) {
        matchOver = true;
        const userTotal = getCumulativeTotal(userTiros);
        const rivalTotal = getCumulativeTotal(rivalTiros);
        
        if (userTotal > rivalTotal) {
          finalWinner = "USER";
        } else if (rivalTotal > userTotal) {
          finalWinner = "RIVAL";
        } else {
          finalWinner = "TIE";
        }
      }
    } else {
      if (userSetPoints >= 6 && userSetPoints > rivalSetPoints) {
        matchOver = true;
        finalWinner = "USER";
      } else if (rivalSetPoints >= 6 && rivalSetPoints > userSetPoints) {
        matchOver = true;
        finalWinner = "RIVAL";
      } else if (nextEnd === 5) {
        if (userSetPoints === rivalSetPoints) {
          finalWinner = "TIE";
        } else if (userSetPoints > rivalSetPoints) {
          matchOver = true;
          finalWinner = "USER";
        } else {
          matchOver = true;
          finalWinner = "RIVAL";
        }
      }
    }

    if (matchOver) {
      if (finalWinner === "TIE") {
        setIsShootOff(true);
        setEndSummary(
          tx(
            "¡Match empatado! Vamos a flecha de desempate (Shoot-off).",
            "Match tied! Advancing to single-arrow Shoot-off."
          )
        );
      } else {
        setWinner(finalWinner);
        setDuelFinished(true);
        if (finalWinner === "USER") triggerConfetti();
        speakRivalPhraseOnMatchEnd(finalWinner === "USER");
      }
    }
  }, [userSetPoints, rivalSetPoints, endSummary]);

  const handleNextEnd = () => {
    const queuedRemote = pendingRemoteNextEndRef.current;
    pendingRemoteNextEndRef.current = null;
    const targetNextEnd = Math.max(currentEnd + 1, queuedRemote ?? 0);
    setEndSummary(null);
    setEndSummaryMsg(null);
    setValidationPhase("IDLE");
    setUserPhoto(null);
    setRivalPhoto(null);
    setReviewTab("PHOTO");
    setRivalInputMode("TARGET");
    setCurrentEnd((prev) => Math.max(prev, targetNextEnd));
    setCurrentArrow(0);
    setConfirmedEndIdx(-1);
    setIsUserPresent(false);
    setIsRivalPresent(false);
    setIsUserReady(false);
    setIsRivalReady(false);
    setIsReadyCheckActive(isFriendDuel);
    if (isFriendDuel) {
      sendDataMessage({ type: "next-end", nextEnd: targetNextEnd });
      updateOurReadyState(false);
      // Clean photos in Firestore for the new end
      const docRef = doc(db, "active_duels", config.id);
      const isCreator = isCreatorRole;
      updateDoc(docRef, {
        [isCreator ? "creatorPhoto" : "playerPhoto"]: null,
        updatedAt: Date.now()
      }).catch((err) => logger.warn("Error clearing photo on next end:", err));
    }
  };

  // Automatically wipe Base64 validation photos & WebRTC SDP in Firestore as soon as the duel concludes
  useEffect(() => {
    if (duelFinished && isFriendDuel && !forfeitHandledRef.current && !localVoluntaryForfeitRef.current) {
      void cleanupFinishedDuelInFirestore();
    }
  }, [duelFinished, isFriendDuel]);

  // Save completed duel session to IndexedDB
  const handleSaveAndExit = async () => {
    const totalUserArrows = userTiros.flat().length + (userShootOffShot !== null ? 1 : 0);
    const userTotalScore = userTiros.flat().reduce((sum: number, b) => sum + getValNumeric(b), 0) + (userShootOffShot || 0);
    const duelId = config.id || generateResilientId("DUE");

    const nowTs = Date.now();
    const newSession = sanitizeForFirestore({
      id: duelId,
      uid: duelId,
      userId: user.uid,
      userUid: user.uid,
      userName: user.fullName || user.nickname || tx("Arquero", "Archer"),
      clubId: user.clubId || null,
      timestamp: nowTs,
      updatedAt: nowTs,
      practiceType: "Control",
      bowType: config.bowType,
      format: "Duelo 1v1",
      bowConfig: { 
        type: config.bowType, 
        brand: user?.bowConfig?.brand || "Generic", 
        model: user?.bowConfig?.model || "Model", 
        poundage: user?.bowConfig?.poundage || 35 
      },
      endsCount: Math.min(100, userTiros.filter(e => e.length > 0).length),
      arrowsPerEnd: 3,
      distance: config.distance,
      score: Math.min(2000, userTotalScore),
      maxScore: Math.min(2000, userTiros.filter(e => e.length > 0).length * 30 + (userShootOffShot !== null ? 10 : 0)),
      totalArrowsVolume: totalUserArrows,
      warmupArrows: 0,
      isDuel: true,
      isDraft: false, // Mark completed to distinguish from drafts!
      opponent: config.rival.fullName,
      opponentCountry: config.rival.country,
      opponentClubName: config.rival.clubName,
      opponentClubLogo: config.rival.clubLogo,
      outcome: winner === "USER" ? "win" : winner === "RIVAL" ? "loss" : "tie"
    });

    try {
      if (isFriendDuel && !forfeitHandledRef.current) {
        await cleanupFinishedDuelInFirestore();
      }
      await saveLocalSession(duelId, newSession);
      // Persist duel result to the cloud so it survives reinstall and reaches the Coach
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "INSERT",
        payloadId: duelId,
        payload: newSession,
        timestamp: nowTs
      });
      onDuelSaved();
    } catch (e) {
      logger.error("Error saving duel session", e);
      onDuelSaved();
    }
  };

  const currentRivalName = config.rival.fullName;
  const currentRivalFlag = COUNTRIES.find(c => c.code === config.rival.country)?.flag || "🇲🇽 MEX";
  const userFlag = COUNTRIES.find(c => c.code === user.country)?.flag || "🇨🇷 CRC";

  const bowDivisionLabel =
    config.bowType === "Recurve"
      ? tx("Recurvo", "Recurve")
      : config.bowType === "Compound"
      ? tx("Compuesto", "Compound")
      : config.bowType;

  // Confirm and go back warning if match in progress (voluntary exit mid-game in online duel triggers forfeit)
  const handleBackWithConfirm = async () => {
    if (duelFinished) {
      onBack();
      return;
    }

    if (isFriendDuel) {
      const isActiveOnlineMatch =
        hasConnectedOnceRef.current || isRivalConnected || Boolean(rivalUidRef.current);

      if (isActiveOnlineMatch) {
        const confirmForfeit = await showOledConfirm(
          tx(
            "¿Seguro que deseas abandonar el duelo en línea? Se adjudicará Victoria por Abandono (W.O.) a tu oponente.",
            "Are you sure you want to leave this online match? A Walkover Victory (W.O.) will be awarded to your opponent."
          ),
          {
            confirmLabel: tx("Abandonar Duelo", "Forfeit Match"),
            cancelLabel: tx("Seguir en Arena", "Stay in Arena")
          }
        );
        if (!confirmForfeit) return;

        localVoluntaryForfeitRef.current = true;
        sendDataMessage({ type: "exit", forfeited: true });
        if (config.id) {
          await updateDoc(doc(db, "active_duels", config.id), {
            status: "forfeited",
            forfeitByUid: user.uid,
            winnerUid: rivalUidRef.current || "",
            creatorPhoto: null,
            playerPhoto: null,
            webrtcOffer: null,
            webrtcAnswer: null,
            updatedAt: Date.now()
          }).catch((err) => logger.warn("Error recording voluntary forfeit:", err));
        }
        onBack();
        return;
      }

      const confirmCancelWaiting = await showOledConfirm(
        tx(
          "¿Deseas cerrar esta sala en espera y volver al lobby?",
          "Close this waiting room and return to the lobby?"
        )
      );
      if (confirmCancelWaiting) {
        localVoluntaryForfeitRef.current = true;
        if (config.id) {
          const roomRef = doc(db, "active_duels", config.id);
          await deleteDoc(roomRef).catch(async () => {
            await updateDoc(roomRef, {
              status: "cancelled",
              webrtcOffer: null,
              webrtcAnswer: null,
              updatedAt: Date.now()
            }).catch(() => {});
          });
        }
        onBack();
      }
      return;
    }

    const confirmExit = await showOledConfirm(
      tx(
        "¿Seguro que quieres salir? El progreso del duelo se guardará automáticamente como borrador.",
        "Are you sure you want to leave? Match progress will be saved automatically as a draft."
      )
    );
    if (confirmExit) {
      onBack();
    }
  };

  return (
    <div className="flex flex-col gap-4 py-3 min-h-full relative overflow-hidden select-none">
      {/* Arena Header Status bar */}
      <div className="flex items-center justify-between border-b border-white/[0.06] pb-2 z-10">
        <button
          onClick={handleBackWithConfirm}
          disabled={rivalThinking}
          aria-label={tx("Salir del duelo", "Leave match")}
          className={`w-9 h-9 rounded-xl bg-[#0D1017] border border-white/[0.08] text-white hover:text-white flex items-center justify-center transition ${
            rivalThinking ? "opacity-30 cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          <ArrowLeft size={15} className={isRtl ? "rotate-180" : ""} />
        </button>
        <div className="flex items-center gap-1.5 bg-[#0D1017] border border-white/[0.08] py-1 px-3 rounded-full">
          <span className="text-[11.6px] text-cyan-neon font-black tracking-wider uppercase whitespace-nowrap tabular-nums">
            {isShootOff
              ? tx("Desempate", "Shoot-Off")
              : tx(`Set ${currentEnd + 1} de 5`, `Set ${currentEnd + 1} of 5`)}
          </span>
          {isFriendDuel && (
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isP2PActive
                  ? "bg-cyan-neon animate-pulse"
                  : isRivalConnected
                  ? "bg-emerald-400"
                  : "bg-red-500 animate-ping"
              }`}
              title={
                isP2PActive
                  ? tx("Conexión Directa P2P Activa", "Direct P2P Connection Active")
                  : isRivalConnected
                  ? tx("Modo Relay 4G/5G Activo", "4G/5G Relay Mode Active")
                  : tx("Buscando conexión", "Searching for connection")
              }
            />
          )}
        </div>
        
        {/* Reopen 1v1 Official Rules (?) button */}
        <button
          type="button"
          onClick={() => setShowRules(true)}
          aria-label={tx("Reglas Oficiales 1v1", "Official 1v1 Rules")}
          title={tx("Reglas Oficiales 1v1", "Official 1v1 Rules")}
          className="w-9 h-9 rounded-xl bg-[#0D1017] border border-white/[0.08] text-white hover:border-cyan-neon/40 hover:text-cyan-neon flex items-center justify-center cursor-pointer transition shrink-0"
        >
          <HelpCircle size={16} aria-hidden="true" />
        </button>
      </div>

      {connectionBanner && (
        <div className="bg-[#0D1017] border border-cyan-neon/30 rounded-2xl px-3.5 py-2 flex items-center justify-center gap-2 z-10">
          <span className="w-2 h-2 rounded-full bg-cyan-neon animate-pulse shrink-0" />
          <span className="text-[11.5px] font-black uppercase tracking-wider text-cyan-neon">
            {connectionBanner}
          </span>
        </div>
      )}

      {/* Duelist panels and live scoreboard */}
      <div className="bg-[#0D1017] border border-white/[0.08] rounded-3xl p-4 flex flex-col gap-3.5 z-10 relative overflow-hidden">
        
        {/* Score grid */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {/* Athlete (User) Panel */}
          <div className="min-w-0 flex flex-col items-center gap-1 text-center">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-xl bg-cyan-neon/10 border border-cyan-neon/35 flex items-center justify-center text-cyan-neon font-black text-sm relative">
                {getSafeInitials(user.fullName)}
              </div>
              <span className="absolute -bottom-1 -end-2 text-[9.3px] font-black uppercase tracking-wider bg-neutral-950/95 border border-white/15 text-cyan-neon px-1 py-0.5 rounded leading-none whitespace-nowrap">{userFlag}</span>
            </div>
            <span className="text-[12.8px] text-white font-extrabold break-words leading-tight max-w-full mt-1">
              {tx("Tú", "You")} ({bowDivisionLabel})
            </span>
            <span className="text-[10.5px] text-white flex items-center justify-center gap-0.5 max-w-full break-words leading-tight mt-0.5">
              <ClubLogoIcon logo={user.clubLogo || "0"} className="w-3 h-3 shrink-0" />
              <span className="break-words leading-tight">{user.clubName || tx("Independiente", "Independent")}</span>
            </span>
          </div>

          {/* Central score digits */}
          <div className="shrink-0 flex flex-col items-center justify-center">
            {isCompound ? (
              <div className="flex justify-center items-baseline gap-1 bg-black/50 px-3 py-1.5 rounded-xl border border-white/[0.06] tabular-nums whitespace-nowrap">
                <span className="text-xl font-black text-cyan-neon">
                  {getCumulativeTotal(userTiros) + (userShootOffShot || 0)}
                </span>
                <span className="text-[10.5px] text-white font-bold">-</span>
                <span className="text-xl font-black text-red-rival">
                  {getCumulativeTotal(rivalTiros) + (rivalShootOffShot || 0)}
                </span>
              </div>
            ) : (
              <div className="flex justify-center items-center gap-2 bg-black/50 px-3 py-1.5 rounded-xl border border-white/[0.06] tabular-nums whitespace-nowrap">
                <span className="text-2xl font-black text-cyan-neon">
                  {userSetPoints}
                </span>
                <span className="text-[11.6px] text-white font-bold">:</span>
                <span className="text-2xl font-black text-red-rival">
                  {rivalSetPoints}
                </span>
              </div>
            )}
            <span className="text-[9.3px] text-white font-bold uppercase tracking-wider mt-1.5 whitespace-nowrap">
              {isCompound ? tx("Total Pts", "Total Pts") : tx("Sets", "Sets")}
            </span>
          </div>

          {/* Rival Panel */}
          <div className="min-w-0 flex flex-col items-center gap-1 text-center">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-xl bg-red-rival/10 border border-red-rival/35 flex items-center justify-center text-red-rival font-black text-sm relative">
                {getSafeInitials(currentRivalName)}
              </div>
              <span className="absolute -bottom-1 -end-2 text-[9.3px] font-black uppercase tracking-wider bg-neutral-950/95 border border-white/15 text-red-rival px-1 py-0.5 rounded leading-none whitespace-nowrap">{currentRivalFlag}</span>
            </div>
            <span className="text-[12.8px] text-white font-extrabold break-words leading-tight max-w-full mt-1">
              {currentRivalName}
            </span>
            <span className="text-[10.5px] text-white flex items-center justify-center gap-0.5 max-w-full break-words leading-tight mt-0.5">
              <ClubLogoIcon logo={config.rival.clubLogo || "0"} className="w-3 h-3 shrink-0" />
              <span className="break-words leading-tight">{config.rival.clubName || tx("Club Rival", "Rival Club")}</span>
            </span>
          </div>
        </div>

        {/* Shoot-off shot visual markers */}
        {isShootOff && (
          <div className="border-t border-white/[0.03] pt-3 grid grid-cols-2 gap-4 text-center">
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[9.3px] text-white font-black uppercase">
                {tx("Tu Desempate", "Your Shoot-Off")}
              </span>
              <span className="text-xl font-black text-cyan-neon tabular-nums">
                {userShootOffShot !== null ? userShootOffShot : "—"}
              </span>
              {userShootOffDistCm !== null && (
                <span className="text-[10.5px] tabular-nums font-bold text-cyan-neon">
                  {tx(
                    `a ${userShootOffDistCm.toFixed(1)} cm del centro`,
                    `${userShootOffDistCm.toFixed(1)} cm from center`
                  )}
                </span>
              )}
            </div>
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[9.3px] text-white font-black uppercase">
                {tx("Rival Desempate", "Opponent Shoot-Off")}
              </span>
              <span className="text-xl font-black text-red-rival tabular-nums">
                {rivalThinking ? (
                  <span className="inline-block animate-pulse text-[11.6px] text-red-rival">
                    {tx("Apuntando", "Aiming")}
                  </span>
                ) : rivalShootOffShot !== null ? (
                  rivalShootOffShot
                ) : (
                  "—"
                )}
              </span>
              {!rivalThinking && rivalShootOffDistCm !== null && (
                <span className="text-[10.5px] tabular-nums font-bold text-red-rival">
                  {tx(
                    `a ${rivalShootOffDistCm.toFixed(1)} cm del centro`,
                    `${rivalShootOffDistCm.toFixed(1)} cm from center`
                  )}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Live arrow-by-arrow scoring list for current end */}
        {!isShootOff && (
          <div className="border-t border-white/[0.05] pt-2.5 flex flex-col gap-1.5">
            <div className="flex justify-between items-center px-1 text-[10.5px] font-black uppercase tracking-wider">
              <span className="text-cyan-neon">{tx("Tus Flechas", "Your Arrows")}</span>
              <span className="text-white tabular-nums">
                {tx(
                  `Flecha ${Math.min(3, currentArrow + 1)} de 3`,
                  `Arrow ${Math.min(3, currentArrow + 1)} of 3`
                )}
              </span>
              <span className="text-red-rival">{tx("Flechas Rival", "Opponent Arrows")}</span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {/* User shots */}
              <div className="flex justify-end gap-1.5">
                {[0, 1, 2].map((idx) => {
                  const val = userTiros[currentEnd]?.[idx];
                  const isCurrent = idx === currentArrow && !duelFinished;
                  return (
                    <div
                      key={idx}
                      className={`w-7 h-7 rounded-full border flex items-center justify-center text-xs font-black tabular-nums transition-all ${
                        val !== undefined
                          ? "bg-cyan-neon/15 border-cyan-neon text-cyan-neon shadow-glow-cyan"
                          : isCurrent
                          ? "border-cyan-neon/80 bg-cyan-neon/5 text-cyan-neon ring-1 ring-cyan-neon animate-pulse"
                          : "bg-neutral-950/60 border-white/10 text-white"
                      }`}
                    >
                      {val !== undefined ? val : idx + 1}
                    </div>
                  );
                })}
              </div>

              {/* Rival shots */}
              <div className="flex justify-start gap-1.5">
                {[0, 1, 2].map((idx) => {
                  const val = rivalTiros[currentEnd]?.[idx];
                  const isLoading = idx === (userTiros[currentEnd]?.length ?? 0) - 1 && rivalThinking;
                  return (
                    <div
                      key={idx}
                      className={`w-7 h-7 rounded-full border flex items-center justify-center text-xs font-black tabular-nums transition-all ${
                        val !== undefined
                          ? "bg-red-rival/15 border-red-rival text-red-rival shadow-glow-red"
                          : isLoading
                          ? "border-red-rival text-red-rival animate-spin bg-red-rival/10"
                          : "bg-neutral-950/60 border-white/10 text-white"
                      }`}
                    >
                      {val !== undefined ? val : isLoading ? "●" : idx + 1}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Ready Check Panel */}
      {isReadyCheckActive && !duelFinished && (
        <div className="flex-1 flex flex-col justify-center items-center py-6 px-4 z-10 relative bg-neutral-900/30 border border-white/5 rounded-3xl min-h-[300px] text-center shadow-inner overflow-hidden my-auto">
          <div className="absolute inset-0 bg-radial-glow opacity-5 pointer-events-none" />
          
          <div className="relative z-10 flex flex-col items-center gap-4 w-full max-w-[280px]">
            {/* Header / Subtitle */}
            <div className="flex flex-col gap-1">
              <span className="text-[11.6px] text-cyan-neon font-black tracking-widest uppercase block animate-pulse">
                {tx("LÍNEA DE TIRO", "SHOOTING LINE")}
              </span>
              <h3 className="text-white text-base font-black uppercase tracking-wide tabular-nums">
                {tx(`Preparación de Flecha ${currentArrow + 1}`, `Arrow ${currentArrow + 1} Prep`)}
              </h3>
              <p className="text-[10.5px] text-white uppercase font-bold">
                {tx("Ambos arqueros deben reportarse listos", "Both archers must report ready")}
              </p>
            </div>

            {/* Duelists status cards */}
            <div className="grid grid-cols-2 gap-3 w-full my-3">
              {/* User ready box */}
              <div className={`p-3 rounded-2xl border flex flex-col items-center gap-2 transition-all duration-200 ${
                isUserReady 
                  ? "bg-cyan-neon/10 border-cyan-neon/35 text-cyan-neon font-black" 
                  : isUserPresent
                  ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-400 font-bold"
                  : "bg-[#0D1017] border-white/[0.08] text-white"
              }`}>
                <div className="w-10 h-10 rounded-full bg-neutral-950 border border-white/10 flex items-center justify-center text-xs font-black relative">
                  {getSafeInitials(user.fullName)}
                  <span
                    className={`absolute -bottom-0.5 -end-0.5 w-3 h-3 rounded-full border-2 border-neutral-950 ${
                      isUserReady ? "bg-cyan-neon" : isUserPresent ? "bg-emerald-400" : "bg-neutral-600"
                    }`}
                  />
                </div>
                <span className="text-[11.6px] font-bold break-words leading-tight max-w-full">{tx("Tú", "You")}</span>
                <span className="text-[10.5px] font-black uppercase tracking-wider whitespace-nowrap">
                  {isUserReady
                    ? tx("Listo", "Ready")
                    : isUserPresent
                    ? tx("En la línea", "On line")
                    : tx("En espera", "Waiting")}
                </span>
              </div>

              {/* Rival ready box */}
              {isFriendDuel && !isRivalConnected ? (
                <div className="p-3 rounded-2xl border bg-[#0D1017] border-white/15 text-white flex flex-col items-center gap-2 transition-all duration-200">
                  <div className="w-10 h-10 rounded-full bg-neutral-950 border border-white/15 flex items-center justify-center text-xs font-black relative">
                    {getSafeInitials(config.rival?.fullName)}
                    <span className="absolute -bottom-0.5 -end-0.5 w-3 h-3 rounded-full bg-white border-2 border-neutral-950" />
                  </div>
                  <span className="text-[11.6px] font-bold break-words leading-tight max-w-full">{config.rival.fullName}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white text-black font-black uppercase tracking-wider whitespace-nowrap">
                    {tx("Desconectado", "Disconnected")}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const docRef = doc(db, "active_duels", config.id);
                        const snap = await getDoc(docRef);
                        if (snap.exists()) {
                          const data = snap.data();
                          const connected = isCreatorRole 
                            ? data.playerConnected === true 
                            : data.creatorConnected === true;
                          if (connected) {
                            setIsRivalConnected(true);
                            setConnectionBanner(
                              tx("Oponente conectado a la arena", "Opponent connected to the arena")
                            );
                          } else {
                            await showOledAlert(
                              tx(
                                "El oponente aún no ha ingresado al duelo.",
                                "Opponent has not joined the match yet."
                              )
                            );
                          }
                        } else {
                          await showOledAlert(
                            tx(
                              "El código del duelo no se encuentra registrado.",
                              "Match code is not registered."
                            )
                          );
                        }
                      } catch (err) {
                        await showOledAlert(
                          tx("Error al verificar la conexión.", "Error checking connection.")
                        );
                      }
                    }}
                    className="mt-1 px-2.5 py-1 rounded-lg bg-white hover:bg-neutral-200 border border-white text-black font-black text-[9.3px] uppercase tracking-wider transition-all cursor-pointer"
                  >
                    {tx("Verificar", "Check")}
                  </button>
                </div>
              ) : (
                <div className={`p-3 rounded-2xl border flex flex-col items-center gap-2 transition-all duration-200 ${
                  isRivalReady 
                    ? "bg-red-rival/10 border-red-rival/35 text-red-rival font-black" 
                    : isRivalPresent
                    ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-400 font-bold"
                    : "bg-[#0D1017] border-white/[0.08] text-white"
                }`}>
                  <div className="w-10 h-10 rounded-full bg-neutral-950 border border-white/10 flex items-center justify-center text-xs font-black relative">
                    {getSafeInitials(config.rival?.fullName)}
                    <span
                      className={`absolute -bottom-0.5 -end-0.5 w-3 h-3 rounded-full border-2 border-neutral-950 ${
                        isRivalReady ? "bg-red-rival" : isRivalPresent ? "bg-emerald-400" : "bg-neutral-600"
                      }`}
                    />
                  </div>
                  <span className="text-[11.6px] font-bold break-words leading-tight max-w-full">{config.rival.fullName}</span>
                  <span className="text-[10.5px] font-black uppercase tracking-wider whitespace-nowrap">
                    {isRivalReady
                      ? tx("Listo", "Ready")
                      : isRivalPresent
                      ? tx("En la línea", "On line")
                      : tx("En espera", "Waiting")}
                  </span>
                </div>
              )}
            </div>

            {/* Countdown Overlay or Ready CTA */}
            {readyCountdown !== null ? (
              <div className="flex flex-col items-center justify-center my-2">
                <span className="text-[11.6px] text-yellow-gold font-black tracking-widest uppercase mb-1">
                  {tx("COMIENZO EN", "STARTING IN")}
                </span>
                <motion.div
                  key={readyCountdown}
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1.2, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 400, damping: 15 }}
                  className="text-4xl font-black text-white tabular-nums"
                >
                  {readyCountdown > 0 ? readyCountdown : tx("¡TIRO!", "SHOOT!")}
                </motion.div>
              </div>
            ) : !isUserPresent ? (
              <button
                onClick={() => {
                  setIsUserPresent(true);
                  if (navigator.vibrate) {
                    navigator.vibrate(30);
                  }
                  if (isFriendDuel) {
                    sendDataMessage({ type: "presence-state", present: true });
                  }
                }}
                className="w-full h-11 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center whitespace-nowrap transition-all duration-200 bg-emerald-500 hover:bg-emerald-400 text-black active:scale-98 cursor-pointer"
              >
                {tx("Estoy en la Línea", "I'm on the Line")}
              </button>
            ) : !isUserReady ? (
              <div className="w-full flex flex-col gap-2">
                <button
                  onClick={() => {
                    setIsUserReady(true);
                    if (navigator.vibrate) {
                      navigator.vibrate(30);
                    }
                    if (isFriendDuel) {
                      sendDataMessage({ type: "ready-state", ready: true });
                      updateOurReadyState(true);
                    }
                  }}
                  disabled={!isRivalPresent && !(isFriendDuel && isRivalConnected && !isP2PActive)}
                  className={`w-full h-11 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center whitespace-nowrap transition-all duration-200 ${
                    isRivalPresent || (isFriendDuel && isRivalConnected && !isP2PActive)
                      ? "bg-cyan-neon hover:bg-[#19c8ff] text-black active:scale-98 cursor-pointer"
                      : "bg-[#0D1017] border border-white/5 text-white cursor-not-allowed opacity-50"
                  }`}
                >
                  {tx("Iniciar Tirada", "Start End")}
                </button>
                {!isRivalPresent && (
                  <span className="text-[10.5px] text-yellow-gold font-bold uppercase animate-pulse">
                    {tx(
                      "Esperando a que el rival esté en la línea",
                      "Waiting for opponent on the line"
                    )}
                  </span>
                )}
              </div>
            ) : (
              <div className="w-full h-11 rounded-xl font-black text-xs uppercase tracking-widest bg-[#0D1017] border border-white/5 text-white flex items-center justify-center whitespace-nowrap">
                {tx("Esperando al Rival", "Waiting for Opponent")}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mode Selector Toggle */}
      {!duelFinished && !isReadyCheckActive && (
        <div className="flex bg-neutral-900 border border-white/10 p-0.5 rounded-xl max-w-[200px] mx-auto z-10 relative">
          <button
            onClick={() => setMode("TARGET")}
            className={`flex-1 py-1 px-3 rounded-lg text-[11.6px] font-black uppercase transition-all ${
              mode === "TARGET"
                ? "bg-cyan-neon text-black shadow-glow-cyan"
                : "text-white hover:text-white"
            }`}
          >
            {tx("Diana", "Target")}
          </button>
          <button
            onClick={() => setMode("KEYBOARD")}
            className={`flex-1 py-1 px-3 rounded-lg text-[11.6px] font-black uppercase transition-all ${
              mode === "KEYBOARD"
                ? "bg-cyan-neon text-black shadow-glow-cyan"
                : "text-white hover:text-white"
            }`}
          >
            {tx("Teclado", "Keypad")}
          </button>
        </div>
      )}

      {/* Target Arena (Diana Mode) */}
      {!duelFinished && !isReadyCheckActive && mode === "TARGET" && (
        <div className="flex-1 flex flex-col justify-center items-center gap-3 z-10 relative">
          
          {/* Floating Animated Shot Value Badge */}
          <AnimatePresence>
            {animatingValue && (
              <motion.div
                key={animatingValue.id}
                initial={{ scale: 0.3, opacity: 0, y: 10 }}
                animate={{ scale: [1, 1.4, 1], opacity: [0, 1, 1, 0], y: [0, -30, -50] }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.8, ease: "easeOut" }}
                style={{
                  position: "absolute",
                  left: "50%",
                  top: "45%",
                  transform: "translate(-50%, -50%)",
                  zIndex: 9999,
                  pointerEvents: "none"
                }}
                className={`px-6 py-4 rounded-3xl border-2 font-black text-4xl shadow-2xl flex items-center justify-center ${
                  animatingValue.value === "X" || animatingValue.value === "10" || animatingValue.value === "9"
                    ? "bg-yellow-gold border-yellow-gold text-black"
                    : animatingValue.value === "8" || animatingValue.value === "7"
                    ? "bg-red-500 border-red-500 text-white"
                    : animatingValue.value === "6" || animatingValue.value === "5"
                    ? "bg-blue-500 border-blue-500 text-white"
                    : animatingValue.value === "4" || animatingValue.value === "3"
                    ? "bg-neutral-900 border-neutral-700 text-white"
                    : "bg-red-rival border-red-rival text-white"
                }`}
              >
                {animatingValue.value}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Backdrop overlay when zoomed */}
          {isDianaZoomed && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDianaZoomed(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm z-40"
            />
          )}

          {/* Instruction Banner when zoomed */}
          {isDianaZoomed && (
            <div className="fixed top-12 inset-x-0 z-50 flex justify-center pointer-events-none px-4">
              <div className="bg-neutral-900/90 border border-cyan-neon/30 backdrop-blur-md px-4 py-2 rounded-full shadow-glow-cyan text-center">
                <span className="text-[11.6px] text-cyan-neon font-black tracking-widest uppercase block leading-none">
                  {tx("Diana Ampliada", "Zoomed Target")}
                </span>
                <span className="text-[10.5px] text-white mt-1 block leading-none">
                  {tx(
                    "Arrastra o toca para precisar · Suelta para registrar",
                    "Drag or touch to aim · Release to plot"
                  )}
                </span>
              </div>
            </div>
          )}

          {/* Zoom coordinate info & value */}
          <div className="flex gap-3 items-center justify-center bg-[#0D1017] px-4 py-1.5 rounded-full border border-white/[0.08] text-[11.6px] font-bold z-10">
            <span className="text-white">{tx("Puntuación Estimada:", "Estimated Score:")}</span>
            <span className="text-yellow-gold font-extrabold text-xs tabular-nums">
              {getRingScoreFromSvgCoords(cursorPos.x, cursorPos.y)} Pts
            </span>
          </div>

          {/* Interactive target SVG (100x100 base) */}
          <div className="relative w-full max-w-[275px] aspect-square bg-neutral-950/30 rounded-full border border-white/5 flex items-center justify-center shadow-2xl overflow-visible">
            
            <motion.svg
              ref={dianaRef}
              viewBox="0 0 100 100"
              animate={{ scale: isDianaZoomed ? 2.2 : 1 }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className={`w-full h-full cursor-crosshair select-none overflow-visible relative transition-all duration-300 ${
                isDianaZoomed ? "z-50" : "z-10"
              }`}
            >
              {/* Draw rings */}
              {[...presetRings].sort((a, b) => b.r - a.r).map((ring, idx) => (
                <circle
                  key={idx}
                  cx="50"
                  cy="50"
                  r={ring.r}
                  fill={ring.fill}
                  stroke={ring.stroke}
                  strokeWidth="0.3"
                />
              ))}

              {/* Cursor Point */}
              <circle
                cx={cursorPos.x}
                cy={cursorPos.y}
                r="1.5"
                className="fill-cyan-neon stroke-white stroke-[0.4px] shadow-glow-cyan pointer-events-none"
              />
              
              {/* Crosshair on cursor */}
              <line x1={cursorPos.x - 3} y1={cursorPos.y} x2={cursorPos.x + 3} y2={cursorPos.y} stroke="white" strokeWidth="0.25" />
              <line x1={cursorPos.x} y1={cursorPos.y - 3} x2={cursorPos.x} y2={cursorPos.y + 3} stroke="white" strokeWidth="0.25" />
              
              {/* Centroid, Convex Hull Grouping Polygon & Crosshair (+) */}
              {(() => {
                const endImps = impacts.filter(imp => imp.endIdx === currentEnd);
                const disp = calculateDispersionStats(
                  endImps,
                  Number(config.distance) || (isCompound ? 50 : 70),
                  config.bowType || (isCompound ? "Compound" : "Recurve"),
                  config.format,
                  config.targetType
                );
                if (!disp) return null;
                return (
                  <g className="pointer-events-none">
                    {disp.hullPolygon.length >= 3 && (
                      <polygon
                        points={disp.hullPolygon.map(p => `${p.x},${p.y}`).join(" ")}
                        fill="rgba(0, 229, 255, 0.14)"
                        stroke="#00E5FF"
                        strokeWidth="0.45"
                        strokeDasharray="1.2,0.8"
                      />
                    )}
                    {disp.hullPolygon.length === 2 && (
                      <line
                        x1={disp.hullPolygon[0].x}
                        y1={disp.hullPolygon[0].y}
                        x2={disp.hullPolygon[1].x}
                        y2={disp.hullPolygon[1].y}
                        stroke="#00E5FF"
                        strokeWidth="0.45"
                        strokeDasharray="1.2,0.8"
                      />
                    )}
                    <line x1={disp.centroidX - 2.2} y1={disp.centroidY} x2={disp.centroidX + 2.2} y2={disp.centroidY} stroke="#000000" strokeWidth="0.9" strokeLinecap="round" />
                    <line x1={disp.centroidX} y1={disp.centroidY - 2.2} x2={disp.centroidX} y2={disp.centroidY + 2.2} stroke="#000000" strokeWidth="0.9" strokeLinecap="round" />
                    <line x1={disp.centroidX - 2.0} y1={disp.centroidY} x2={disp.centroidX + 2.0} y2={disp.centroidY} stroke="#00E5FF" strokeWidth="0.55" strokeLinecap="round" />
                    <line x1={disp.centroidX} y1={disp.centroidY - 2.0} x2={disp.centroidX} y2={disp.centroidY + 2.0} stroke="#00E5FF" strokeWidth="0.55" strokeLinecap="round" />
                  </g>
                );
              })()}

              {/* User Impact points */}
              {impacts.filter(imp => imp.endIdx === currentEnd).map((imp, idx) => (
                <g key={idx}>
                  {/* Connection line to center */}
                  <line
                    x1={imp.x}
                    y1={imp.y}
                    x2="50"
                    y2="50"
                    stroke="#FFF200"
                    strokeWidth="0.3"
                    strokeDasharray="1 1"
                    opacity="0.5"
                  />
                  {/* Bullet point shadow */}
                  <circle cx={imp.x} cy={imp.y} r="2.8" fill="rgba(0,0,0,0.55)" />
                  {/* Yellow point */}
                  <circle cx={imp.x} cy={imp.y} r="2" className="fill-yellow-gold stroke-black stroke-[0.4px]" />
                  {/* Show arrow VALUE (X, 10, 9...) on top */}
                  <text
                    x={imp.x}
                    y={imp.y + 0.75}
                    textAnchor="middle"
                    fontSize="1.8"
                    fontWeight="bold"
                    fill="black"
                  >
                    {imp.value}
                  </text>
                </g>
              ))}
            </motion.svg>
          </div>

          <span className="text-[9.3px] text-white font-bold uppercase text-center mt-1 z-10">
            {tx(
              "Desliza sobre la diana para ampliarla · Suelta para registrar",
              "Slide on the target to zoom · Release to plot"
            )}
          </span>

          {/* Historial de Ends/Sets Scrollable */}
          <div className="w-full max-w-[320px] mx-auto flex flex-col gap-1.5 px-4 z-10 mt-1">
            <span className="text-[9.3px] font-black uppercase text-white tracking-widest text-center">
              {tx("Historial de Sets / Ends", "Sets / Ends History")}
            </span>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none justify-center">
              {[0, 1, 2, 3, 4].map((idx) => {
                const userEnd = userTiros[idx] || [];
                const rivalEnd = rivalTiros[idx] || [];
                
                const userSum = userEnd.reduce((sum: number, b) => sum + getValNumeric(b), 0);
                const rivalSum = rivalEnd.reduce((sum: number, b) => sum + getValNumeric(b), 0);
                
                const isCompleted = userEnd.length === 3 && rivalEnd.length === 3;
                const isCurrent = currentEnd === idx;
                
                if (idx > currentEnd && userEnd.length === 0 && rivalEnd.length === 0) return null;

                return (
                  <div 
                    key={idx}
                    className={`flex flex-col items-center justify-center p-2 rounded-xl border min-w-[65px] transition-all ${
                      isCurrent 
                        ? "border-cyan-neon bg-cyan-neon/10 text-cyan-neon" 
                        : isCompleted 
                          ? "border-neutral-800 bg-neutral-900/60 text-white" 
                          : "border-neutral-900/35 bg-neutral-950/45 text-white"
                    }`}
                  >
                    <span className="text-[11px] uppercase font-black tracking-wider text-white tabular-nums">{String(idx + 1).padStart(2, "0")}</span>
                    <div className="text-[11.6px] font-black mt-0.5 flex gap-1 items-center tabular-nums">
                      <span className="text-cyan-neon">{userEnd.length > 0 ? userSum : "—"}</span>
                      <span className="text-white text-[9.3px] font-normal">vs</span>
                      <span className="text-red-rival">{rivalEnd.length > 0 ? rivalSum : "—"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Mode Arena */}
      {!duelFinished && !isReadyCheckActive && mode === "KEYBOARD" && (
        <div className="flex-1 flex flex-col gap-3 justify-between z-10 relative">
          
          {/* Side-by-side match progress table */}
          <div className="w-full max-w-[320px] mx-auto overflow-x-auto overflow-y-auto border border-white/10 rounded-2xl bg-neutral-950/40 max-h-[140px] z-10 relative">
            <table className="w-full text-start text-[12.8px] border-collapse tabular-nums">
              <thead>
                <tr className="bg-neutral-900/80 text-white font-bold uppercase text-[9.3px] tracking-wider border-b border-white/10 text-center">
                  <th className="py-2 px-1">Set</th>
                  <th className="py-2 px-1">{tx("Tus Tiros", "Your Shots")}</th>
                  <th className="py-2 px-1">{tx("Tú", "You")}</th>
                  <th className="py-2 px-1">{tx("Rival", "Rival")}</th>
                  <th className="py-2 px-1">{tx("Tiros Rival", "Rival Shots")}</th>
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2, 3, 4].map((idx) => {
                  const isCurrent = currentEnd === idx;
                  
                  const userEnd = userTiros[idx] || [];
                  const rivalEnd = rivalTiros[idx] || [];
                  
                  const userSum = userEnd.reduce((sum: number, b) => sum + getValNumeric(b), 0);
                  const rivalSum = rivalEnd.reduce((sum: number, b) => sum + getValNumeric(b), 0);

                  if (idx > currentEnd && userEnd.length === 0 && rivalEnd.length === 0) return null;

                  return (
                    <tr
                      key={idx}
                      className={`border-b border-white/5 transition text-center ${
                        isCurrent ? "bg-cyan-neon/5 border-cyan-neon/20" : ""
                      }`}
                    >
                      <td className="py-2 px-1 font-black text-white tabular-nums">{String(idx + 1).padStart(2, "0")}</td>
                      
                      {/* User shots */}
                      <td className="py-2 px-1">
                        <div className="flex justify-center gap-1">
                          {[0, 1, 2].map((arrowIdx) => {
                            const val = userEnd[arrowIdx];
                            const isEditing = isCurrent && currentArrow === arrowIdx && mode === "KEYBOARD";
                            return (
                              <span
                                key={arrowIdx}
                                className={`w-5 h-5 rounded flex items-center justify-center font-bold text-[10.5px] tabular-nums border ${
                                  val !== undefined
                                    ? "bg-cyan-neon/10 border-cyan-neon/40 text-cyan-neon shadow-glow-cyan"
                                    : isEditing
                                    ? "border-cyan-neon ring-1 ring-cyan-neon animate-pulse"
                                    : "bg-neutral-900 border-white/5 text-white"
                                }`}
                              >
                                {val !== undefined ? val : ""}
                              </span>
                            );
                          })}
                        </div>
                      </td>

                      {/* User Total */}
                      <td className="py-2 px-1 font-extrabold text-cyan-neon tabular-nums">
                        {userEnd.length > 0 ? userSum : "—"}
                      </td>

                      {/* Rival Total */}
                      <td className="py-2 px-1 font-extrabold text-red-rival tabular-nums">
                        {rivalEnd.length > 0 ? rivalSum : "—"}
                      </td>

                      {/* Rival shots */}
                      <td className="py-2 px-1">
                        <div className="flex justify-center gap-1">
                          {[0, 1, 2].map((arrowIdx) => {
                            const val = rivalEnd[arrowIdx];
                            const isLoading = isCurrent && arrowIdx === userEnd.length - 1 && rivalThinking;
                            return (
                              <span
                                key={arrowIdx}
                                className={`w-5 h-5 rounded flex items-center justify-center font-bold text-[10.5px] tabular-nums border ${
                                  val !== undefined
                                    ? "bg-red-rival/10 border-red-rival/40 text-red-rival shadow-glow-red"
                                    : isLoading
                                    ? "border-red-rival/50 text-red-rival animate-spin bg-red-rival/10"
                                    : "bg-neutral-900 border-white/5 text-white"
                                }`}
                              >
                                {val !== undefined ? val : isLoading ? "●" : ""}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Keypad Buttons 4x4 (World Archery Rings Color System) */}
          <div className="grid grid-cols-4 gap-2 mt-2 w-full max-w-[320px] mx-auto select-none tabular-nums">
            {/* Max points (Yellow Gold 10s & 9s) */}
            {["X", "10", "9"].map((key) => (
              <button
                key={key}
                onClick={() => handleScoreInput(key)}
                className="py-3.5 min-h-[48px] rounded-xl border border-yellow-gold/60 bg-yellow-gold/10 text-yellow-gold font-black text-base flex items-center justify-center cursor-pointer hover:bg-yellow-gold/20 active:scale-95 transition"
              >
                {key}
              </button>
            ))}
            {/* Backspace */}
            <button
              onClick={handleBackspace}
              className="py-3.5 min-h-[48px] rounded-xl border border-white/10 bg-[#0D1017] text-white font-black text-base flex items-center justify-center cursor-pointer hover:text-white active:scale-95 transition"
            >
              ⌫
            </button>

            {/* Red points 8-7 */}
            {["8", "7"].map((key) => (
              <button
                key={key}
                onClick={() => handleScoreInput(key)}
                className="py-3.5 min-h-[48px] rounded-xl border border-red-rival/60 bg-red-rival/10 text-red-rival font-black text-base flex items-center justify-center cursor-pointer hover:bg-red-rival/20 active:scale-95 transition"
              >
                {key}
              </button>
            ))}

            {/* Blue points 6-5 */}
            {["6", "5"].map((key) => (
              <button
                key={key}
                onClick={() => handleScoreInput(key)}
                className="py-3.5 min-h-[48px] rounded-xl border border-blue-500/60 bg-blue-500/10 text-cyan-neon font-black text-base flex items-center justify-center cursor-pointer hover:bg-blue-500/20 active:scale-95 transition"
              >
                {key}
              </button>
            ))}

            {/* Dark points 4-3 */}
            {["4", "3"].map((key) => (
              <button
                key={key}
                onClick={() => handleScoreInput(key)}
                className="py-3.5 min-h-[48px] rounded-xl border border-white/15 bg-[#0D1017] text-white font-black text-base flex items-center justify-center cursor-pointer hover:bg-neutral-800 hover:text-white active:scale-95 transition"
              >
                {key}
              </button>
            ))}

            {/* White points 2-1 */}
            {["2", "1"].map((key) => (
              <button
                key={key}
                onClick={() => handleScoreInput(key)}
                className="py-3.5 min-h-[48px] rounded-xl border border-white/40 bg-white/[0.06] text-white font-black text-base flex items-center justify-center cursor-pointer hover:bg-white/15 active:scale-95 transition"
              >
                {key}
              </button>
            ))}

            {/* Miss */}
            <button
              onClick={() => handleScoreInput("M")}
              className="col-span-4 py-3.5 min-h-[44px] rounded-xl border border-white/10 bg-[#0D1017] text-white font-black text-xs flex items-center justify-center uppercase cursor-pointer hover:bg-neutral-800 hover:text-white active:scale-95 transition"
            >
              {tx("Fallo (M)", "Miss (M)")}
            </button>
          </div>
        </div>
      )}

      {/* Action Buttons: Confirm Round (3 States) above Undo Last Shot */}
      {!duelFinished && (() => {
        const endArrows = userTiros[currentEnd] || [];
        const arrowsCount = endArrows.length;
        const endPointsSum = endArrows.reduce((sum: number, val) => sum + getValNumeric(val), 0);
        const isEndConfirmed = !isShootOff && confirmedEndIdx === currentEnd;
        const canConfirmEnd = !isShootOff && arrowsCount === 3 && !isEndConfirmed && !rivalThinking && validationPhase === "IDLE";

        return (
          <div className="flex flex-col gap-2 px-1 z-10 mt-auto">
            {!isShootOff && (
              <button
                type="button"
                onClick={handleConfirmRound}
                disabled={!canConfirmEnd}
                className={`w-full h-12 rounded-2xl flex items-center justify-center gap-2 text-[13px] font-black uppercase tracking-wider transition tabular-nums ${
                  isEndConfirmed
                    ? "bg-[#071912] border border-emerald-400/50 text-emerald-400 cursor-default"
                    : canConfirmEnd
                    ? "bg-cyan-neon hover:bg-[#19c8ff] text-black border border-white/20 cursor-pointer active:scale-[0.98]"
                    : "bg-[#111520] border border-white/[0.08] text-white/45 cursor-not-allowed"
                }`}
              >
                {isEndConfirmed ? (
                  <>
                    <Check size={16} strokeWidth={3} aria-hidden="true" />
                    <span>
                      {isFriendDuel
                        ? tx("Ronda Enviada · Esperando Rival", "Round Sent · Waiting for Opponent")
                        : tx("Ronda Confirmada", "Round Confirmed")}
                    </span>
                  </>
                ) : arrowsCount === 3 ? (
                  <>
                    <Check size={16} strokeWidth={3} aria-hidden="true" />
                    <span>{tx(`Confirmar Ronda · ${endPointsSum} pts`, `Confirm Round · ${endPointsSum} pts`)}</span>
                  </>
                ) : (
                  <span>
                    {tx(
                      `Confirmar Ronda · ${arrowsCount} / 3 Flechas`,
                      `Confirm Round · ${arrowsCount} / 3 Arrows`
                    )}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={handleUndo}
              disabled={
                rivalThinking ||
                isEndConfirmed ||
                (isShootOff && userShootOffShot === null) ||
                (!isShootOff && arrowsCount === 0)
              }
              className="w-full h-12 rounded-2xl bg-neutral-900 border border-white/5 text-white hover:text-red-rival flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-25 disabled:cursor-not-allowed text-xs font-black uppercase tracking-wider"
              title={tx("Deshacer Tiro", "Undo Shot")}
            >
              <RotateCcw size={14} />
              <span>{tx("Deshacer Último Tiro", "Undo Last Shot")}</span>
            </button>
          </div>
        );
      })()}

      {/* Target Zoom Lupa Hovering box (clamped inside viewport bounds) */}
      {lupaState.active && (() => {
        const lupaSize = 130;
        const vw = typeof window !== "undefined" ? window.innerWidth : 360;
        const vh = typeof window !== "undefined" ? window.innerHeight : 640;
        const clampedLeft = Math.max(
          8,
          Math.min(Math.max(8, vw - lupaSize - 8), lupaState.clientX - lupaSize / 2)
        );
        const preferredTop = lupaState.clientY - lupaSize - 15;
        const clampedTop =
          preferredTop < 8
            ? Math.min(Math.max(8, vh - lupaSize - 8), lupaState.clientY + 24)
            : Math.max(8, Math.min(Math.max(8, vh - lupaSize - 8), preferredTop));
        return (
          <div
            className="fixed pointer-events-none z-[99999] border-2 border-yellow-gold/60 rounded-full overflow-hidden shadow-2xl bg-neutral-950"
            style={{
              left: clampedLeft,
              top: clampedTop,
              width: `${lupaSize}px`,
              height: `${lupaSize}px`
            }}
          >
            <svg
              viewBox={`${lupaState.x - 12} ${lupaState.y - 12} 24 24`}
              className="w-full h-full"
            >
              {[...presetRings].sort((a, b) => b.r - a.r).map((ring, idx) => (
                <circle
                  key={idx}
                  cx="50"
                  cy="50"
                  r={ring.r}
                  fill={ring.fill}
                  stroke={ring.stroke}
                  strokeWidth="0.2"
                />
              ))}
              <circle
                cx={lupaState.x}
                cy={lupaState.y}
                r="0.5"
                className="fill-cyan-neon stroke-white stroke-[0.1px]"
              />
              <line x1={lupaState.x - 2} y1={lupaState.y} x2={lupaState.x + 2} y2={lupaState.y} stroke="white" strokeWidth="0.1" />
              <line x1={lupaState.x} y1={lupaState.y - 2} x2={lupaState.x} y2={lupaState.y + 2} stroke="white" strokeWidth="0.1" />
            </svg>
            <div className="absolute bottom-1.5 inset-x-0 text-[11.6px] font-black text-center text-yellow-gold drop-shadow-[0_1px_2px_rgba(0,0,0,1)] uppercase leading-none tabular-nums">
              {lupaState.value}
            </div>
          </div>
        );
      })()}

      {/* VoIP Floating Controller (Online Friend Duels only) */}
      {!duelFinished && isFriendDuel && (
        <div className="fixed bottom-40 end-4 z-[80] flex flex-col items-end gap-2.5 pointer-events-auto">
          {/* Active Call UI badge/explanation */}
          <AnimatePresence>
            {callState === "ACTIVE" && (
              <motion.div
                initial={{ opacity: 0, scale: 0.85, y: 5 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.85, y: 5 }}
                className="bg-[#0D1017]/95 border border-cyan-neon/25 p-2.5 rounded-xl max-w-[170px] shadow-2xl text-[10.5px] text-white leading-snug text-center mb-1 backdrop-blur tabular-nums"
              >
                <span className="text-cyan-neon font-black uppercase tracking-wider block mb-0.5">
                  {tx("VoIP Activo", "VoIP Active")}
                </span>
                {tx(
                  `Llamada de voz en vivo establecida (${formatCallDuration(callDuration)}).`,
                  `Live voice call connected (${formatCallDuration(callDuration)}).`
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex items-center gap-2">
            <AnimatePresence>
              {callState !== "IDLE" && (
                <motion.span
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 10 }}
                  className={`text-[9.3px] bg-[#0D1017]/95 backdrop-blur border font-black px-2.5 py-1 rounded-full uppercase tracking-wider shadow whitespace-nowrap tabular-nums ${
                    callState === "ACTIVE"
                      ? "border-cyan-neon text-cyan-neon"
                      : "border-yellow-gold text-yellow-gold animate-pulse"
                  }`}
                >
                  {callState === "ACTIVE"
                    ? tx(
                        `En línea · ${formatCallDuration(callDuration)}`,
                        `Live · ${formatCallDuration(callDuration)}`
                      )
                    : callState === "DIALING"
                    ? tx("Llamando...", "Calling...")
                    : tx("Sonando...", "Ringing...")}
                </motion.span>
              )}
            </AnimatePresence>

            <motion.button
              whileTap={{ scale: 0.9 }}
              onClick={handleCallAction}
              aria-label={tx("Llamada de voz P2P", "P2P Voice Call")}
              className={`w-12 h-12 rounded-full flex items-center justify-center border cursor-pointer shadow-xl relative overflow-hidden transition-all duration-300 ${
                callState === "ACTIVE"
                  ? "bg-cyan-neon/10 border-cyan-neon text-cyan-neon"
                  : callState === "DIALING" || callState === "RINGING"
                  ? "bg-yellow-gold/10 border-yellow-gold text-yellow-gold animate-pulse animate-bounce"
                  : "bg-neutral-900 border-white/10 text-white hover:text-white"
              }`}
            >
              {callState === "ACTIVE" ? (
                <Phone size={18} className="rotate-[135deg] text-red-500" />
              ) : (
                <Phone size={18} />
              )}

              {/* Status active pulsing dot */}
              {callState === "ACTIVE" && (
                <span className="absolute top-2.5 end-2.5 w-1.5 h-1.5 rounded-full bg-cyan-neon animate-ping" />
              )}
            </motion.button>
          </div>
        </div>
      )}

      {/* VoIP Call Overlay Modal */}
      <AnimatePresence>
        {(callState === "RINGING" || callState === "DIALING") && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/85 backdrop-blur-md flex items-center justify-center p-6"
          >
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              exit="initial"
              className="w-full max-w-[300px] bg-[#0B0D12] border border-white/[0.08] p-6 rounded-3xl flex flex-col items-center text-center gap-5 shadow-2xl relative"
            >
              <div className="w-14 h-14 rounded-2xl bg-cyan-neon/10 border border-cyan-neon/25 flex items-center justify-center text-cyan-neon mt-1">
                <Phone size={24} />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[11.6px] text-cyan-neon font-bold tracking-widest uppercase block">
                  {callState === "RINGING"
                    ? tx("Llamada Entrante", "Incoming Call")
                    : tx("Llamando...", "Calling...")}
                </span>
                <h3 className="text-white text-base font-black tracking-tight">
                  {config.rival.fullName}
                </h3>
                <p className="text-[11.6px] text-white font-medium">
                  {callState === "RINGING"
                    ? tx("Voz en directo P2P", "Live P2P Voice")
                    : tx("Esperando respuesta...", "Waiting for answer...")}
                </p>
              </div>

              <div className="flex w-full gap-3 mt-1">
                {callState === "RINGING" ? (
                  <>
                    <button
                      onClick={declineCall}
                      className="flex-1 py-3 rounded-xl bg-white border border-white text-black hover:bg-neutral-200 font-black text-xs uppercase tracking-wider transition active:scale-95"
                    >
                      {tx("Rechazar", "Decline")}
                    </button>
                    <button
                      onClick={acceptCall}
                      className="flex-1 py-3 rounded-xl bg-cyan-neon text-black font-black text-xs uppercase tracking-wider transition active:scale-95"
                    >
                      {tx("Contestar", "Accept")}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={cancelCall}
                    className="w-full py-3 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider transition active:scale-95"
                  >
                    {tx("Cancelar", "Cancel")}
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Photo Validation Modal Overlay */}
      <AnimatePresence>
        {validationPhase !== "IDLE" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9999] bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          >
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              exit="initial"
              className="w-full max-w-[340px] bg-[#0B0D12] border border-white/[0.08] p-5 rounded-3xl flex flex-col gap-4 shadow-2xl relative overflow-hidden"
            >
              <div className="flex justify-between items-center pb-2 border-b border-white/5">
                <div>
                  <h3 className="text-white text-xs font-black uppercase tracking-wider">
                    {tx(
                      `Validación de Diana - Set ${currentEnd + 1}`,
                      `Target Verification - Set ${currentEnd + 1}`
                    )}
                  </h3>
                  <p className="text-[9.3px] text-white uppercase tracking-widest font-bold">
                    {tx("Revisión de Impactos del Turno", "End Impact Verification")}
                  </p>
                </div>
                <span className="text-[11.6px] text-cyan-neon tabular-nums font-bold bg-cyan-neon/10 px-2 py-0.5 rounded-full border border-cyan-neon/20">
                  {config.distance}m
                </span>
              </div>

              {validationPhase === "UPLOAD" && (
                <div className="flex flex-col gap-3.5">
                  <p className="text-[11.6px] text-white leading-relaxed">
                    {tx(
                      "Sube una foto de tu diana de este set para que tu rival verifique tus puntuaciones.",
                      "Upload a photo of your target for this set so your opponent can verify your scores."
                    )}
                  </p>

                  {/* Upload box */}
                  <label className="border border-dashed border-white/10 hover:border-cyan-neon/40 rounded-2xl p-4 flex flex-col items-center justify-center gap-2 cursor-pointer bg-neutral-900/40 min-h-[110px] relative overflow-hidden group transition-all">
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          try {
                            const base64 = await compressImageToBase64(file);
                            setUserPhoto(base64);

                            if (isFriendDuel) {
                              sendDataMessage({ type: "photo", photo: base64, mode });
                              if (config.id && base64.length <= 125000) {
                                const docRef = doc(db, "active_duels", config.id);
                                updateDoc(docRef, {
                                  [isCreatorRoleRef.current ? "creatorPhoto" : "playerPhoto"]: base64,
                                  updatedAt: Date.now()
                                }).catch((fsErr) =>
                                  logger.warn("Could not write fallback verification photo to Firestore:", fsErr)
                                );
                              }
                            } else {
                              simulateRivalUpload();
                            }
                          } catch (err) {
                            logger.error("Error compressing image:", err);
                            const url = URL.createObjectURL(file);
                            setUserPhoto(url);
                            if (!isFriendDuel) simulateRivalUpload();
                          }
                        }
                      }}
                    />
                    
                    {userPhoto ? (
                      <img
                        src={userPhoto}
                        alt={tx("Tu diana", "Your target")}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <>
                        <span className="text-[11.6px] text-cyan-neon font-black uppercase tracking-widest">
                          {tx("Cámara / Galería", "Camera / Gallery")}
                        </span>
                        <span className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                          {tx("Tomar o subir foto", "Take or upload photo")}
                        </span>
                        <span className="text-[9.3px] text-white">
                          {tx("JPG, PNG hasta 5MB", "JPG, PNG up to 5MB")}
                        </span>
                      </>
                    )}
                  </label>

                  {/* Status Indicator */}
                  <div
                    className={`flex items-center justify-between bg-black/40 px-3 py-2 rounded-xl border border-white/5 text-[10.5px] font-bold${
                      isEs ? "" : " gap-2 flex-wrap"
                    }`}
                  >
                    <span className="text-white">{tx("Tu Estado:", "Your Status:")}</span>
                    <span className={userPhoto ? "text-cyan-neon" : "text-yellow-gold"}>
                      {userPhoto
                        ? tx("Foto Subida", "Photo Uploaded")
                        : tx("Pendiente de foto", "Pending photo")}
                    </span>
                  </div>

                  <div
                    className={`flex items-center justify-between bg-black/40 px-3 py-2 rounded-xl border border-white/5 text-[10.5px] font-bold tabular-nums${
                      isEs ? "" : " gap-2 flex-wrap"
                    }`}
                  >
                    <span className="text-white">{tx("Estado del Rival:", "Opponent Status:")}</span>
                    <span className={rivalPhoto ? "text-cyan-neon" : photoUploadCountdown === 0 ? "text-white" : "text-yellow-gold flex items-center gap-1"}>
                      {rivalPhoto ? (
                        tx("Foto Subida", "Photo Uploaded")
                      ) : photoUploadCountdown === 0 ? (
                        tx("Tiempo agotado (sin foto)", "Timed out (no photo)")
                      ) : (
                        <>
                          <span className="inline-block w-1.5 h-1.5 border border-yellow-gold border-t-transparent animate-spin rounded-full" />
                          <span>
                            {tx(
                              `Esperando rival (${photoUploadCountdown}s)...`,
                              `Waiting for opponent (${photoUploadCountdown}s)...`
                            )}
                          </span>
                        </>
                      )}
                    </span>
                  </div>

                  <button
                    onClick={() => setValidationPhase("REVIEW")}
                    disabled={!userPhoto || (!rivalPhoto && photoUploadCountdown > 0)}
                    className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black disabled:bg-neutral-900 disabled:text-white disabled:border border-white/5 font-extrabold text-xs uppercase tracking-wider cursor-pointer transition active:scale-95 flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <span>
                      {userPhoto && !rivalPhoto && photoUploadCountdown === 0
                        ? tx("Continuar sin Foto Rival", "Continue without Opponent Photo")
                        : tx("Revisar Diana Rival", "Review Opponent Target")}
                    </span>
                    <span>{isRtl ? "←" : "→"}</span>
                  </button>
                </div>
              )}

              {validationPhase === "REVIEW" && (
                <div className="flex flex-col gap-3.5">
                  <p className="text-[11.6px] text-white leading-relaxed [text-wrap:pretty]">
                    {tx(
                      `Compara los impactos declarados por ${config.rival.fullName} en la diana virtual con su foto real.`,
                      `Compare the impacts plotted by ${config.rival.fullName} on the virtual target against their photo.`
                    )}
                  </p>

                  {/* Switcher pills - only show if the rival used TARGET mode */}
                  {rivalInputMode === "TARGET" && (
                    <div className="flex bg-[#090B0E] p-1 rounded-xl border border-white/5 w-full">
                      <button
                        type="button"
                        onClick={() => setReviewTab("PHOTO")}
                        className={`flex-1 h-8 rounded-lg text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition ${
                          reviewTab === "PHOTO"
                            ? "bg-cyan-neon text-black font-black"
                            : "text-white hover:text-white"
                        }`}
                      >
                        {tx("Foto Real", "Target Photo")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewTab("TARGET")}
                        className={`flex-1 h-8 rounded-lg text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition ${
                          reviewTab === "TARGET"
                            ? "bg-cyan-neon text-black font-black"
                            : "text-white hover:text-white"
                        }`}
                      >
                        {tx("Diana Interactiva", "Virtual Target")}
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 items-center">
                    <div className="flex flex-col gap-1 text-center">
                      <span className="text-[9.3px] text-white uppercase font-bold">
                        {rivalInputMode === "TARGET" && reviewTab === "TARGET"
                          ? tx("Diana Interactiva", "Virtual Target")
                          : tx("Foto del Rival", "Opponent Photo")}
                      </span>
                      <div className="w-full aspect-square rounded-xl bg-neutral-900 border border-white/5 flex items-center justify-center overflow-hidden relative">
                        {rivalInputMode === "KEYBOARD" || reviewTab === "PHOTO" ? (
                          rivalPhoto && rivalPhoto !== "rival_done" ? (
                            <img
                              src={rivalPhoto}
                              alt={tx("Foto Campo Rival", "Opponent Target Photo")}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-neutral-900 flex flex-col items-center justify-center text-center p-3 relative">
                              <span className="text-[11.6px] text-white font-extrabold uppercase">
                                {isFriendDuel
                                  ? tx("Sin Foto del Rival", "No Opponent Photo")
                                  : tx("Foto de Campo", "Range Photo")}
                              </span>
                              <span className="text-[9.3px] text-cyan-neon font-bold uppercase mt-1">
                                {isFriendDuel
                                  ? tx("Tiempo de carga agotado", "Upload timed out")
                                  : tx("Duelo con Bot / Solo", "Bot / Solo Match")}
                              </span>
                            </div>
                          )
                        ) : (
                          <div className="absolute inset-0 bg-neutral-950 flex items-center justify-center">
                            <svg viewBox="0 0 100 100" className="w-full h-full p-2">
                              {[...presetRings].sort((a, b) => b.r - a.r).map((ring, idx) => (
                                <circle
                                  key={idx}
                                  cx="50"
                                  cy="50"
                                  r={ring.r}
                                  fill={ring.fill}
                                  stroke={ring.stroke}
                                  strokeWidth="0.2"
                                />
                              ))}
                              
                              {/* Render rival actual impacts if available, otherwise simulated/jittered ones */}
                              {rivalImpacts.filter(imp => imp.endIdx === currentEnd).length > 0 ? (
                                rivalImpacts.filter(imp => imp.endIdx === currentEnd).map((imp, idx) => (
                                  <circle
                                    key={idx}
                                    cx={imp.x}
                                    cy={imp.y}
                                    r="2.2"
                                    fill="#FF2E93"
                                    stroke="#FFFFFF"
                                    strokeWidth="0.5"
                                  />
                                ))
                              ) : (
                                (rivalTiros[currentEnd] || []).map((val, idx) => {
                                  const coords = getCoordinatesForScore(String(val));
                                  const jX = coords.x + (idx - 1) * 2;
                                  const jY = coords.y + (idx % 2 === 0 ? 1 : -1) * 1.5;
                                  return (
                                    <circle
                                      key={idx}
                                      cx={jX}
                                      cy={jY}
                                      r="2"
                                      fill="#E53935"
                                      stroke="#FFFFFF"
                                      strokeWidth="0.4"
                                    />
                                  );
                                })
                              )}
                            </svg>
                          </div>
                        )}
                        <span className="absolute bottom-1 end-1 text-[9.3px] bg-red-rival/80 text-white font-black px-1 py-0.2 rounded uppercase">
                          {tx("DIANA RIVAL", "RIVAL TARGET")}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="text-[9.3px] text-white uppercase font-bold">
                        {tx("Impactos Registrados", "Plotted Impacts")}
                      </span>
                      <div className="bg-neutral-900/60 border border-white/5 p-3 rounded-xl flex flex-col gap-2 tabular-nums">
                        {(rivalTiros[currentEnd] || []).map((val, idx) => (
                          <div key={idx} className="flex justify-between items-center text-xs">
                            <span className="text-white">
                              {tx(`Flecha ${idx + 1}:`, `Arrow ${idx + 1}:`)}
                            </span>
                            <span className="text-white font-black">{val} Pts</span>
                          </div>
                        ))}
                        <div className="h-[1px] bg-white/5 my-1" />
                        <div className="flex justify-between items-center text-xs font-bold text-red-rival">
                          <span>Total End:</span>
                          <span>{(rivalTiros[currentEnd] || []).reduce((sum: number, b) => sum + getValNumeric(b), 0)} Pts</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="text-[9.3px] text-yellow-gold font-bold leading-tight [text-wrap:pretty]">
                    {tx(
                      "Las fotos de validación se eliminarán de forma segura al finalizar el duelo para ahorrar almacenamiento.",
                      "Verification photos are securely deleted once the match ends to save storage."
                    )}
                  </p>

                  <button
                    onClick={() => {
                      setValidationPhase("IDLE");
                      setEndSummary(endSummaryMsg);
                    }}
                    className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-xs uppercase tracking-wider cursor-pointer transition active:scale-95 flex items-center justify-center whitespace-nowrap"
                  >
                    {tx("Aceptar y Validar", "Accept & Verify")}
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* End Complete popup card overlay */}
      <AnimatePresence>
        {endSummary && !duelFinished && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[999] bg-black/75 backdrop-blur-sm flex items-center justify-center p-5"
          >
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              exit="initial"
              className="w-full max-w-[320px] bg-[#0D1017] border border-white/10 p-5 rounded-[32px] flex flex-col items-center text-center gap-4 shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 inset-x-0 h-1 bg-cyan-neon" />
              <h3 className="text-white text-xs font-black uppercase tracking-wider pt-2 tabular-nums">
                {tx(`Fin del Set ${currentEnd + 1}`, `End of Set ${currentEnd + 1}`)}
              </h3>
              <p className="text-xs text-white leading-relaxed px-1 [text-wrap:pretty] tabular-nums">
                {endSummary}
              </p>
              <button
                onClick={handleNextEnd}
                className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95 transition"
              >
                {tx("Siguiente Set", "Next Set")}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Finished Duel Screen */}
      <AnimatePresence>
        {duelFinished && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9999] bg-black/90 backdrop-blur-xl flex items-center justify-center p-4"
          >
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              className="w-full max-w-[350px] bg-[#0D1017] border border-white/10 p-6 rounded-[36px] flex flex-col items-center text-center gap-5 shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 inset-x-0 h-1.5 bg-cyan-neon" />

              <div className="w-16 h-16 rounded-full bg-neutral-900 border border-yellow-gold/40 flex items-center justify-center text-yellow-gold mt-2">
                <Trophy size={28} />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11.6px] text-cyan-neon font-black uppercase tracking-widest leading-none">
                  {tx("Fin de la Eliminatoria Online", "Online Match Complete")}
                </span>
                <h3 className="text-white text-xl font-black uppercase tracking-wide mt-1 [text-wrap:balance]">
                  {winner === "USER"
                    ? tx("¡Victoria Magistral!", "Victory!")
                    : winner === "RIVAL"
                    ? tx("Derrota", "Defeat")
                    : tx("Empate Final", "Final Tie")}
                </h3>
                <p className="text-[12.8px] text-white leading-relaxed px-2 mt-1 [text-wrap:pretty]">
                  {winner === "USER" 
                    ? tx(
                        `Has vencido a ${config.rival.fullName} de ${config.rival.clubName}. ¡Gran desempeño!`,
                        `You defeated ${config.rival.fullName} from ${config.rival.clubName}. Great shooting!`
                      )
                    : winner === "RIVAL"
                    ? tx(
                        `${config.rival.fullName} ha tomado la victoria. ¡Sigue entrenando para la revancha!`,
                        `${config.rival.fullName} took the win. Keep training for the rematch!`
                      )
                    : tx(
                        "Un encuentro reñido que concluye en empate.",
                        "A hard-fought match ending in a tie."
                      )}
                </p>
              </div>

              {/* Match summary points */}
              <div className="w-full bg-neutral-900/60 rounded-2xl border border-white/5 p-4 flex flex-col gap-2 mt-1">
                <div className="flex justify-between items-center text-xs py-1 border-b border-white/[0.04]">
                  <span className="text-white">{tx("Tu Puntuación Total:", "Your Total Score:")}</span>
                  <span className="text-cyan-neon font-black tabular-nums">
                    {userTiros.flat().reduce((sum: number, val) => sum + getValNumeric(val), 0)} pts
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs py-1 border-b border-white/[0.04]">
                  <span className="text-white">{tx("Puntuación Rival:", "Opponent Score:")}</span>
                  <span className="text-red-rival font-black tabular-nums">
                    {rivalTiros.flat().reduce((sum: number, val) => sum + getValNumeric(val), 0)} pts
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs py-1">
                  <span className="text-white">{tx("Volumen Sumado:", "Arrows Logged:")}</span>
                  <span className="text-yellow-gold font-black tabular-nums">
                    +{userTiros.flat().length + (userShootOffShot !== null ? 1 : 0)} {tx("flechas", "arrows")}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 w-full">
                <button
                  onClick={handleShareDuelWhatsApp}
                  className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 whitespace-nowrap transition active:scale-95 cursor-pointer"
                >
                  <Share2 size={16} />
                  <span>{tx("Compartir por Mensajería", "Share via Messaging")}</span>
                </button>
                <button
                  onClick={handleSaveAndExit}
                  className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-98 transition"
                >
                  {tx("Guardar y Volver al Inicio", "Save & Return Home")}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rules Modal Overlay */}
      <AnimatePresence>
        {showRules && (
          <div className="fixed inset-0 z-[99999] bg-black/95 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              className="w-full max-w-[340px] bg-[#0D1017] border border-white/10 p-6 rounded-[36px] flex flex-col gap-4 text-center shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 inset-x-0 h-1.5 bg-cyan-neon" />
              
              <div className="w-12 h-12 rounded-full bg-yellow-gold/10 border border-yellow-gold/30 flex items-center justify-center text-yellow-gold mx-auto mt-2">
                <HelpCircle size={24} />
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] text-cyan-neon font-black tracking-widest uppercase">
                  {tx("Reglamento de la Arena", "Arena Rules")}
                </span>
                <h3 className="text-white text-base font-black uppercase tracking-wide [text-wrap:balance]">
                  {tx("Reglas Oficiales 1v1", "Official 1v1 Rules")}
                </h3>
              </div>

              <div className="flex flex-col gap-3 text-start text-[12.8px] text-white mt-2">
                <div className="flex gap-2.5 items-start">
                  <span className="w-5 h-5 rounded-full bg-cyan-neon/15 border border-cyan-neon/30 text-cyan-neon font-black text-[11.6px] flex items-center justify-center shrink-0 mt-0.5">1</span>
                  <p className="[text-wrap:pretty]">
                    <strong className="text-white font-bold">
                      {tx("Tirada libre de tiempo:", "Self-paced shooting:")}
                    </strong>{" "}
                    {tx(
                      "Guarda tu teléfono en el bolsillo, realiza tus disparos y anota tus puntuaciones directamente al llegar a la paca.",
                      "Keep your phone in your pocket, shoot your end, and plot your arrows directly when you walk up to the target."
                    )}
                  </p>
                </div>
                <div className="flex gap-2.5 items-start">
                  <span className="w-5 h-5 rounded-full bg-cyan-neon/15 border border-cyan-neon/30 text-cyan-neon font-black text-[11.6px] flex items-center justify-center shrink-0 mt-0.5">2</span>
                  <p className="[text-wrap:pretty]">
                    <strong className="text-white font-bold">
                      {tx("Validación fotográfica:", "Photo verification:")}
                    </strong>{" "}
                    {tx(
                      "Al final de cada set, ambos subirán una foto del blanco para validación.",
                      "At the end of each set, both archers upload a target photo for verification."
                    )}
                  </p>
                </div>
                <div className="flex gap-2.5 items-start">
                  <span className="w-5 h-5 rounded-full bg-cyan-neon/15 border border-cyan-neon/30 text-cyan-neon font-black text-[11.6px] flex items-center justify-center shrink-0 mt-0.5">3</span>
                  <p className="[text-wrap:pretty]">
                    <strong className="text-white font-bold">
                      {tx("Limpieza automática:", "Auto cleanup:")}
                    </strong>{" "}
                    {tx(
                      "Las fotos de validación se eliminarán del almacenamiento al finalizar el duelo.",
                      "Verification photos are deleted from storage as soon as the match finishes."
                    )}
                  </p>
                </div>
              </div>

              <button
                onClick={handleDismissRules}
                className="w-full h-11 mt-4 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95 transition"
              >
                {tx("Comprendido y Listo", "Got It · Ready")}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Hidden video element for WebRTC audio playback to force speakerphone routing by default */}
      <video
        ref={remoteAudioRef}
        autoPlay
        playsInline
        muted={false}
        style={{
          position: "fixed",
          bottom: "10px",
          right: "10px",
          width: "4px",
          height: "4px",
          opacity: 0.01,
          pointerEvents: "none",
          zIndex: -100
        }}
      />

      {/* Pausa por Reconexión P2P Overlay */}
      <AnimatePresence>
        {isFriendDuel && !isRivalConnected && !duelFinished && hasConnectedOnce && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[1000] bg-black/90 backdrop-blur-md flex items-center justify-center p-5"
          >
            <motion.div
              variants={popVariants}
              initial="initial"
              animate="animate"
              exit="initial"
              className="w-full max-w-[320px] bg-[#0B0D12] border border-white/[0.08] p-6 rounded-3xl flex flex-col items-center text-center gap-5 shadow-2xl relative"
            >
              <div className="w-12 h-12 rounded-2xl bg-cyan-neon/10 border border-cyan-neon/25 flex items-center justify-center text-cyan-neon">
                <RefreshCw size={20} className="animate-spin text-cyan-neon" />
              </div>
              
              <div className="flex flex-col gap-1">
                <h3 className="text-white text-sm font-black uppercase tracking-wider">
                  {!navigator.onLine
                    ? tx("Sin Conexión a Internet", "No Internet Connection")
                    : tx("Pausa por Reconexión", "Reconnecting")}
                </h3>
                <p className="text-[11.6px] text-white leading-relaxed">
                  {!navigator.onLine
                    ? tx(
                        "Tu dispositivo ha perdido la conexión a internet. Restableciendo enlace...",
                        "Your device lost internet connection. Re-establishing link..."
                      )
                    : tx(
                        `Esperando a que ${config.rival.fullName} se reconecte temporalmente. No se perderá la partida.`,
                        `Waiting for ${config.rival.fullName} to reconnect. Match progress is safe.`
                      )}
                </p>
              </div>

              <div className="flex flex-col w-full gap-2.5 mt-1">
                <div className="w-full py-2.5 rounded-xl bg-neutral-900 border border-white/5 text-cyan-neon font-bold text-[11.6px] uppercase tracking-wider flex items-center justify-center gap-2 tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-neon animate-pulse" />
                  <span>
                    {tx(
                      `Reconectando (${disconnectSeconds}s)...`,
                      `Reconnecting (${disconnectSeconds}s)...`
                    )}
                  </span>
                </div>
                
                {disconnectSeconds >= 30 && (
                  <button
                    onClick={() => {
                      void awardForfeitVictory();
                    }}
                    className="w-full py-2.5 rounded-xl bg-cyan-neon border border-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider cursor-pointer active:scale-95 transition"
                  >
                    {tx("Adjudicar Victoria W.O. y Salir", "Claim W.O. Victory & Exit")}
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
