"use client";

import React, { useState, useEffect, useRef } from "react";
import { UserProfile, updateProfile } from "@/lib/authService";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Trophy, Search, Plus, Play, ShieldAlert, Users, Trash2, Edit3, Check, Target } from "lucide-react";
import ClubLogoIcon from "../ui/ClubLogoIcon";
import {
  getLocalSessions,
  deleteLocalSession,
  getLocalSetting,
  addToSyncQueue,
  generateResilientId
} from "@/lib/db/indexedDB";
import { showOledAlert, showOledConfirm } from "@/lib/oledDialog";
import { db } from "@/lib/firebase";
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  onSnapshot,
  limit
} from "firebase/firestore";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import { logger } from "@/lib/logger";

const INVITE_TTL_MS = 3 * 60 * 1000;

function extractInviteTimestampMs(val: any): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (val && typeof val.toMillis === "function") return val.toMillis();
  if (val && typeof val.seconds === "number") return val.seconds * 1000;
  return 0;
}

interface MatchplayLobbyViewProps {
  user: UserProfile;
  onBack: () => void;
  onStartDuel: (config: any) => void;
}

import { COUNTRIES } from "@/lib/countries";

const isMockUser = (uid: string, email: string = "", fullName: string = "") => {
  const u = (uid || "").toLowerCase();
  const e = (email || "").toLowerCase();
  const n = (fullName || "").toLowerCase();
  return (
    !u ||
    u.startsWith("riv-") ||
    u.startsWith("usr-") ||
    u.includes("demo") ||
    u.includes("bot") ||
    e.includes("demo") ||
    e.endsWith("@101010.local") ||
    n.includes("demo") ||
    n.startsWith("bot ")
  );
};

// Active simulated bots for Olympic / WA elimination practice
const RIVAL_LIST = [
  {
    uid: "RIV-BOT-1",
    fullName: "Daniela Solano",
    nickname: "dani_solano",
    country: "CR",
    clubName: "Club Halcones",
    clubLogo: "2",
    clubCountry: "CR",
    bowConfig: { type: "Recurve", brand: "Olímpico", model: "Pro", poundage: 42, defaultDistance: 70 },
    rating: "9.1",
    status: "online"
  },
  {
    uid: "RIV-BOT-2",
    fullName: "Carlos Ruiz",
    nickname: "carlos_mx",
    country: "MX",
    clubName: "Nock Archery",
    clubLogo: "3",
    clubCountry: "MX",
    bowConfig: { type: "Compound", brand: "Compuesto", model: "Pro", poundage: 58, defaultDistance: 50 },
    rating: "9.4",
    status: "online"
  },
  {
    uid: "RIV-BOT-3",
    fullName: "Laura Archer",
    nickname: "laura_spain",
    country: "ES",
    clubName: "Real Arquería",
    clubLogo: "1",
    clubCountry: "ES",
    bowConfig: { type: "Recurve", brand: "Olímpico", model: "Pro", poundage: 44, defaultDistance: 70 },
    rating: "9.6",
    status: "online"
  },
  {
    uid: "RIV-BOT-4",
    fullName: "Sebastián Castro",
    nickname: "sebas_barebow",
    country: "CR",
    clubName: "Club Halcones",
    clubLogo: "2",
    clubCountry: "CR",
    bowConfig: { type: "Barebow", brand: "Barebow", model: "Clásico", poundage: 36, defaultDistance: 18 },
    rating: "8.2",
    status: "busy"
  },
  {
    uid: "RIV-BOT-5",
    fullName: "Mateo Pérez",
    nickname: "mateo_flechas",
    country: "CO",
    clubName: "Flechas Andinas",
    clubLogo: "4",
    clubCountry: "CO",
    bowConfig: { type: "Compound", brand: "Compuesto", model: "Élite", poundage: 56, defaultDistance: 50 },
    rating: "8.9",
    status: "online"
  }
];

export default function MatchplayLobbyView({ user, onBack, onStartDuel }: MatchplayLobbyViewProps) {
  const { language, t, tx, isRtl } = useLanguage();
  const isEs = language === "es";
  const isNonLatinScript = /^(ko|ja|zh|ru|iw|he|ar)/i.test(language);
  const languageRef = useRef(language);
  languageRef.current = language;
  const txCurrent = (esText: string, enText: string) =>
    languageRef.current === "es" ? esText : enText;

  const userRef = useRef(user);
  userRef.current = user;

  const formatBowLabel = (b?: string) =>
    b === "Recurve"
      ? tx("Recurvo", "Recurve")
      : b === "Compound"
      ? tx("Compuesto", "Compound")
      : "Barebow";

  const formatMatchDate = (timestamp: any) => {
    if (!timestamp) return tx("Fecha N/A", "Date N/A");
    const date = new Date(timestamp);
    return isNaN(date.getTime())
      ? tx("Fecha N/A", "Date N/A")
      : date.toLocaleDateString(language === "es" ? "es-ES" : "en-US");
  };

  const [activeTab, setActiveTab] = useState<"SEARCH" | "DRAFTS" | "HISTORY">("SEARCH");
  const [drafts, setDrafts] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [realUsers, setRealUsers] = useState<UserProfile[]>([]);

  const [bowFilter, setBowFilter] = useState<string>("ALL");
  const [distanceFilter, setDistanceFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);

  // Custom configuration for custom created room
  const initialCustomBow: "Recurve" | "Compound" | "Barebow" = user?.bowConfig?.type || "Barebow";
  const [customBow, setCustomBow] = useState<"Recurve" | "Compound" | "Barebow">(initialCustomBow);
  const [customDistance, setCustomDistance] = useState<number>(
    user?.bowConfig?.defaultDistance ||
      (initialCustomBow === "Recurve" ? 70 : initialCustomBow === "Compound" ? 50 : 18)
  );
  const [botLevel, setBotLevel] = useState<"Rookie" | "Medium" | "High" | "Olympic">("Medium");
  const [duelMode, setDuelMode] = useState<"BOT" | "FRIEND">("FRIEND");
  const [generatedInvite, setGeneratedInvite] = useState<{ code: string; bowType: string; distance: number; system?: string; text: string } | null>(null);
  const [sentInvite, setSentInvite] = useState<any | null>(null);
  const [incomingLobbyInvite, setIncomingLobbyInvite] = useState<any | null>(null);
  const [inviteStatusMessage, setInviteStatusMessage] = useState("");
  const [inviteRemainingSeconds, setInviteRemainingSeconds] = useState<number>(
    Math.floor(INVITE_TTL_MS / 1000)
  );

  const transitioningRoomRef = useRef<string | null>(null);
  const generatedInviteRef = useRef<typeof generatedInvite>(null);
  const sentInviteRef = useRef<any | null>(null);
  useEffect(() => {
    generatedInviteRef.current = generatedInvite;
    sentInviteRef.current = sentInvite;
  }, [generatedInvite, sentInvite]);

  const cancelWaitingRoomAndInvites = async (roomCode?: string, explicitInviteId?: string) => {
    const nowTs = Date.now();
    if (explicitInviteId) {
      await updateDoc(doc(db, "duel_invitations", explicitInviteId), {
        status: "cancelled",
        updatedAt: nowTs
      }).catch(() => {});
    }
    if (!roomCode) return;

    await deleteDoc(doc(db, "active_duels", roomCode)).catch(() => {});

    const curUid = userRef.current?.uid;
    if (curUid && curUid !== "USR-GUEST-OFFLINE") {
      try {
        const qPendingOut = query(
          collection(db, "duel_invitations"),
          where("senderUid", "==", curUid),
          where("status", "==", "pending"),
          limit(25)
        );
        const snap = await getDocs(qPendingOut);
        await Promise.allSettled(
          snap.docs
            .filter((d) => d.data()?.roomCode === roomCode && d.id !== explicitInviteId)
            .map((d) =>
              updateDoc(doc(db, "duel_invitations", d.id), {
                status: "cancelled",
                updatedAt: nowTs
              })
            )
        );
      } catch {
        // ignore offline/cleanup errors
      }
    }
  };

  // Cleanup any unjoined waiting room hosted from this lobby on unmount
  useEffect(() => {
    return () => {
      const pendingGeneratedCode = generatedInviteRef.current?.code;
      if (pendingGeneratedCode && transitioningRoomRef.current !== pendingGeneratedCode) {
        void cancelWaitingRoomAndInvites(pendingGeneratedCode);
      }
      const pendingSent = sentInviteRef.current;
      if (pendingSent?.roomCode && transitioningRoomRef.current !== pendingSent.roomCode) {
        void cancelWaitingRoomAndInvites(pendingSent.roomCode, pendingSent.id);
      }
    };
  }, []);

  // Enforce INVITE_TTL_MS (3 min) on duel_invitations & track valid incoming invites
  useEffect(() => {
    if (!user?.uid || user.uid === "USR-GUEST-OFFLINE") return;
    const currentUid = user.uid;
    let isDisposed = false;
    let unsubIncoming: () => void = () => {};
    let unsubOutgoing: () => void = () => {};

    const attachInviteGuards = async () => {
      try {
        const { auth } = await import("@/lib/firebase");
        if (isDisposed || !auth.currentUser || auth.currentUser.uid !== currentUid) return;

        const qIn = query(
          collection(db, "duel_invitations"),
          where("receiverUid", "==", currentUid),
          where("status", "==", "pending"),
          limit(25)
        );
        unsubIncoming = onSnapshot(
          qIn,
          (snap) => {
            if (isDisposed) return;
            const nowTs = Date.now();
            let newestValid: any | null = null;
            snap.forEach((d) => {
              const data = d.data();
              const createdMs = extractInviteTimestampMs(data?.createdAt);
              if (!createdMs || nowTs - createdMs > INVITE_TTL_MS) {
                updateDoc(doc(db, "duel_invitations", d.id), {
                  status: "cancelled",
                  updatedAt: nowTs
                }).catch(() => {});
                return;
              }
              if (
                !newestValid ||
                createdMs > extractInviteTimestampMs(newestValid.createdAt)
              ) {
                newestValid = { id: d.id, ...data };
              }
            });
            setIncomingLobbyInvite(newestValid);
          },
          () => {}
        );

        const qOut = query(
          collection(db, "duel_invitations"),
          where("senderUid", "==", currentUid),
          where("status", "==", "pending"),
          limit(25)
        );
        unsubOutgoing = onSnapshot(
          qOut,
          (snap) => {
            if (isDisposed) return;
            const nowTs = Date.now();
            snap.forEach((d) => {
              const data = d.data();
              const createdMs = extractInviteTimestampMs(data?.createdAt);
              if (!createdMs || nowTs - createdMs > INVITE_TTL_MS) {
                updateDoc(doc(db, "duel_invitations", d.id), {
                  status: "cancelled",
                  updatedAt: nowTs
                }).catch(() => {});
                if (data?.roomCode) {
                  deleteDoc(doc(db, "active_duels", data.roomCode)).catch(() => {});
                }
              }
            });
          },
          () => {}
        );
      } catch {
        // ignore listener bootstrap errors
      }
    };

    attachInviteGuards();
    const sweepInterval = setInterval(() => {
      setIncomingLobbyInvite((prev: any) => {
        if (!prev) return null;
        const createdMs = extractInviteTimestampMs(prev.createdAt);
        if (!createdMs || Date.now() - createdMs > INVITE_TTL_MS) {
          updateDoc(doc(db, "duel_invitations", prev.id), {
            status: "cancelled",
            updatedAt: Date.now()
          }).catch(() => {});
          return null;
        }
        return prev;
      });
    }, 15000);

    return () => {
      isDisposed = true;
      clearInterval(sweepInterval);
      unsubIncoming();
      unsubOutgoing();
    };
  }, [user?.uid]);

  const handleAcceptLobbyInvite = async (invite: any) => {
    if (!invite?.id || !invite?.roomCode) return;
    const nowTs = Date.now();
    const createdMs = extractInviteTimestampMs(invite.createdAt);
    if (!createdMs || nowTs - createdMs > INVITE_TTL_MS) {
      await updateDoc(doc(db, "duel_invitations", invite.id), {
        status: "cancelled",
        updatedAt: nowTs
      }).catch(() => {});
      setIncomingLobbyInvite(null);
      await showOledAlert(
        tx(
          "Esta invitación expiró. Solicita un nuevo desafío en vivo.",
          "This invitation has expired. Ask for a new live challenge."
        )
      );
      return;
    }

    try {
      const duelRef = doc(db, "active_duels", invite.roomCode);
      const duelSnap = await getDoc(duelRef);
      const duelData = duelSnap.exists() ? duelSnap.data() : null;
      if (
        !duelData ||
        duelData.creatorUid === user.uid ||
        duelData.status !== "waiting" ||
        (duelData.playerUid && duelData.playerUid !== user.uid)
      ) {
        await updateDoc(doc(db, "duel_invitations", invite.id), {
          status: "cancelled",
          updatedAt: nowTs
        }).catch(() => {});
        setIncomingLobbyInvite(null);
        await showOledAlert(
          tx(
            "La sala de duelo ya no está disponible o fue cerrada por el anfitrión.",
            "The match room is no longer available or was closed by the host."
          )
        );
        return;
      }

      await updateDoc(doc(db, "duel_invitations", invite.id), {
        status: "accepted",
        updatedAt: nowTs
      });
      await updateDoc(duelRef, {
        playerUid: user.uid,
        playerName: user.fullName,
        playerConnected: true,
        playerConnectedAt: nowTs,
        status: "active",
        updatedAt: nowTs
      });

      const matchConfig = {
        id: invite.roomCode,
        bowType: duelData.bowType || invite.bowType,
        distance: duelData.distance || invite.distance,
        system:
          duelData.system ||
          invite.system ||
          ((duelData.bowType || invite.bowType) === "Compound" ? "cumulative" : "set"),
        ...(duelData.targetFace || duelData.targetType
          ? {
              targetFace: duelData.targetFace || duelData.targetType,
              targetType: duelData.targetType || duelData.targetFace
            }
          : {}),
        isCreator: false,
        rival: {
          uid: duelData.creatorUid || invite.senderUid,
          fullName:
            duelData.creatorName ||
            invite.senderName ||
            tx("Anfitrión del Duelo", "Match Host"),
          country: duelData.creatorCountry || "CR",
          clubName: tx("Oponente en Línea", "Online Opponent"),
          clubLogo: "0",
          clubCountry: duelData.creatorCountry || "CR",
          rating: 9.0
        }
      };

      transitioningRoomRef.current = invite.roomCode;
      setIncomingLobbyInvite(null);
      onStartDuel(matchConfig);
    } catch (err) {
      logger.error("Error accepting lobby duel invitation:", err);
      await showOledAlert(
        tx(
          "No se pudo unir a la sala del desafío.",
          "Could not join the challenge room."
        )
      );
    }
  };

  // Competitor Gamertag / Alias State for Duels
  const [isEditingAlias, setIsEditingAlias] = useState(false);
  const [currentAlias, setCurrentAlias] = useState(
    user.nickname ||
      user.fullName.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15) ||
      tx("arquero", "archer")
  );

  useEffect(() => {
    if (user.nickname) {
      setCurrentAlias(user.nickname);
    }
  }, [user.nickname]);

  const handleSaveAlias = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanAlias =
      currentAlias.trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 15) ||
      tx("arquero", "archer");
    setCurrentAlias(cleanAlias);
    setIsEditingAlias(false);
    try {
      const updated = await updateProfile(user.uid, { nickname: cleanAlias });
      window.dispatchEvent(new CustomEvent("current-user-updated", { detail: { user: updated } }));
      if (user?.uid && user.uid !== "USR-GUEST-OFFLINE") {
        const now = Date.now();
        await setDoc(
          doc(db, "users_public", user.uid),
          {
            uid: user.uid,
            fullName: user.fullName || "",
            nickname: cleanAlias,
            country: user.country || "CR",
            bowType: user.bowConfig?.type || "Recurve",
            clubId: user.clubId || "",
            clubName: user.clubName || "",
            role: user.role || "archer",
            lastActiveAt: now,
            updatedAt: now
          },
          { merge: true }
        ).catch(() => {});
      }
    } catch (err) {
      logger.error("Error updating matchplay alias:", err);
    }
  };
  // Public lobby presence heartbeat on `users_public` (180s interval, zero PII exposure)
  useEffect(() => {
    if (!user?.uid || user.uid === "USR-GUEST-OFFLINE") return;
    const uid = user.uid;

    const updateLobbyPresence = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      try {
        const { doc, setDoc } = await import("firebase/firestore");
        const { db, auth } = await import("@/lib/firebase");
        if (!auth.currentUser || auth.currentUser.uid !== uid) return;
        const curUser = userRef.current;
        const now = Date.now();
        const docRef = doc(db, "users_public", curUser.uid);
        await setDoc(
          docRef,
          {
            uid: curUser.uid,
            fullName: curUser.fullName || "",
            nickname: curUser.nickname || "",
            country: curUser.country || "CR",
            bowType: curUser.bowConfig?.type || "Recurve",
            clubId: curUser.clubId || "",
            clubName: curUser.clubName || "",
            role: curUser.role || "archer",
            lastActiveAt: now,
            updatedAt: now
          },
          { merge: true }
        );
      } catch (err: any) {
        if (err?.code !== "not-found") {
          logger.warn("[Lobby Presence] Error updating presence:", err);
        }
      }
    };

    const triggerBgSync = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      import("@/lib/db/syncManager")
        .then(({ runSync }) => {
          runSync().catch((err) => logger.warn("[Lobby] Background sync failed:", err));
        })
        .catch((err) => logger.warn("[Lobby] Failed to import syncManager:", err));
    };

    // Run immediately on mount
    updateLobbyPresence();
    triggerBgSync();

    // Set up intervals (180s presence heartbeat, 30s background sync)
    const presenceInterval = setInterval(updateLobbyPresence, 180000);
    const syncInterval = setInterval(triggerBgSync, 30000);

    return () => {
      clearInterval(presenceInterval);
      clearInterval(syncInterval);
    };
  }, [user?.uid]);

  const handleDeleteDraft = async (id: string) => {
    if (
      !(await showOledConfirm(
        tx(
          "¿Seguro que deseas eliminar este duelo activo permanentemente?",
          "Are you sure you want to permanently delete this active match?"
        ),
        {
          confirmLabel: tx("Eliminar", "Delete"),
          cancelLabel: tx("Cancelar", "Cancel")
        }
      ))
    ) {
      return;
    }
    try {
      await deleteLocalSession(id);
      if (typeof navigator === "undefined" || navigator.onLine) {
        await deleteDoc(doc(db, "sessions", id)).catch(() => {});
      }
      if (user?.uid && user.uid !== "USR-GUEST-OFFLINE") {
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "sessions",
          operation: "DELETE",
          payloadId: id,
          payload: null,
          timestamp: Date.now()
        }).catch(() => {});
      }
      // Reload list
      const localSess = await getLocalSessions();
      const duelSessions = localSess.filter(
        (s) =>
          s.isDuel === true &&
          (s.userId === user.uid || s.userUid === user.uid) &&
          s.deletedByArcher !== true
      );
      setDrafts(duelSessions.filter((s) => s.isDraft === true));
    } catch (err) {
      logger.error("Error deleting draft:", err);
    }
  };

  // Fetch drafts and completed history from IndexedDB
  useEffect(() => {
    async function loadDuels() {
      try {
        const localSess = await getLocalSessions();
        const duelSessions = localSess.filter(
          (s) =>
            s.isDuel === true &&
            (s.userId === user.uid || s.userUid === user.uid) &&
            s.deletedByArcher !== true
        );
        
        const activeDrafts = duelSessions.filter((s) => s.isDraft === true);
        const completedHistory = duelSessions.filter((s) => !s.isDraft);
        
        setDrafts(activeDrafts);
        setHistory(completedHistory);
      } catch (err) {
        logger.error("Error loading duels:", err);
      }
    }
    loadDuels();
  }, [user, activeTab]);

  // Load 100% real authenticated users (local cache + live Firestore `users_public` presence)
  useEffect(() => {
    let isMounted = true;
    let unsubCloud: (() => void) | null = null;
    let latestCloudUsers: UserProfile[] = [];

    const mergeAndPublish = async () => {
      try {
        const localList = await getLocalSetting<UserProfile[]>("simulated_users", []);
        const byUid = new Map<string, UserProfile>();
        for (const u of localList) {
          if (u?.uid && u.uid !== user.uid && !isMockUser(u.uid, u.email, u.fullName)) {
            byUid.set(u.uid, u);
          }
        }
        for (const cu of latestCloudUsers) {
          if (cu?.uid && cu.uid !== user.uid && !isMockUser(cu.uid, cu.email, cu.fullName)) {
            byUid.set(cu.uid, { ...(byUid.get(cu.uid) || {}), ...cu });
          }
        }
        if (isMounted) {
          setRealUsers(Array.from(byUid.values()));
        }
      } catch (err) {
        logger.error("Error loading real users for duels:", err);
      }
    };

    mergeAndPublish();

    if (user?.uid && user.uid !== "USR-GUEST-OFFLINE") {
      import("firebase/firestore")
        .then(async ({ collection, query, where, limit, onSnapshot }) => {
          const { db, auth } = await import("@/lib/firebase");
          if (!isMounted || !auth.currentUser) return;
          const tenMinAgo = Date.now() - 10 * 60 * 1000;
          const onlineQuery = query(
            collection(db, "users_public"),
            where("lastActiveAt", ">=", tenMinAgo),
            limit(80)
          );
          unsubCloud = onSnapshot(
            onlineQuery,
            (snap) => {
              latestCloudUsers = snap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id }));
              mergeAndPublish();
            },
            (err) => {
              logger.warn("[Lobby] Live online users listener error:", err);
            }
          );
        })
        .catch((err) => logger.warn("[Lobby] Could not init live online users listener:", err));
    }

    const handleDbChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail?.store === "simulated_users") {
        mergeAndPublish();
      }
    };

    window.addEventListener("local-db-change", handleDbChange);
    return () => {
      isMounted = false;
      if (unsubCloud) unsubCloud();
      window.removeEventListener("local-db-change", handleDbChange);
    };
  }, [user]);

  // Listen for invitation status updates + auto-expire unanswered invites after INVITE_TTL_MS (180s)
  useEffect(() => {
    if (!sentInvite) return;

    let unsubscribe: () => void = () => {};
    let isDisposed = false;
    setInviteRemainingSeconds(Math.floor(INVITE_TTL_MS / 1000));

    const countdownInterval = setInterval(() => {
      setInviteRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);

    const expiryTimer = setTimeout(async () => {
      if (isDisposed) return;
      isDisposed = true;
      unsubscribe();
      clearInterval(countdownInterval);

      try {
        await cancelWaitingRoomAndInvites(sentInvite.roomCode, sentInvite.id);
      } catch (err) {
        logger.warn("Error expiring duel invite:", err);
      } finally {
        setSentInvite(null);
        setInviteStatusMessage("");
        await showOledAlert(
          txCurrent(
            "El desafío en línea expiró automáticamente tras 3 minutos sin respuesta del oponente.",
            "The online challenge expired automatically after 3 minutes with no response."
          )
        );
      }
    }, INVITE_TTL_MS);

    async function listenToInvite() {
      try {
        const inviteRef = doc(db, "duel_invitations", sentInvite.id);
        unsubscribe = onSnapshot(inviteRef, (snap) => {
          if (isDisposed) return;
          if (snap.exists()) {
            const data = snap.data();
            if (data.status === "accepted") {
              isDisposed = true;
              clearTimeout(expiryTimer);
              clearInterval(countdownInterval);

              // Challenger transitions to Arena preserving custom duel settings
              const matchConfig = {
                id: data.roomCode,
                bowType: data.bowType,
                distance: data.distance,
                system: data.system || (data.bowType === "Compound" ? "cumulative" : "set"),
                ...(data.targetFace || data.targetType
                  ? {
                      targetFace: data.targetFace || data.targetType,
                      targetType: data.targetType || data.targetFace
                    }
                  : {}),
                isCreator: true,
                rival: {
                  uid: data.receiverUid,
                  fullName:
                    realUsers.find((u) => u.uid === data.receiverUid)?.fullName ||
                    txCurrent("Oponente en Línea", "Online Opponent"),
                  country: "CR",
                  clubName: txCurrent("Oponente", "Opponent"),
                  clubLogo: "0",
                  clubCountry: "CR",
                  rating: 9.0
                }
              };

              // Clean up invite and mark room as transitioning so unmount does not delete it
              transitioningRoomRef.current = data.roomCode;
              deleteDoc(inviteRef).catch(() => {});

              setSentInvite(null);
              onStartDuel(matchConfig);
            } else if (data.status === "rejected") {
              isDisposed = true;
              clearTimeout(expiryTimer);
              clearInterval(countdownInterval);
              if (sentInvite.roomCode) {
                deleteDoc(doc(db, "active_duels", sentInvite.roomCode)).catch(() => {});
              }
              setInviteStatusMessage(
                txCurrent("El oponente ha rechazado el reto.", "The opponent declined the challenge.")
              );
              setTimeout(() => {
                setSentInvite(null);
              }, 3000);
            } else if (data.status === "cancelled") {
              isDisposed = true;
              clearTimeout(expiryTimer);
              clearInterval(countdownInterval);
              if (sentInvite.roomCode) {
                deleteDoc(doc(db, "active_duels", sentInvite.roomCode)).catch(() => {});
              }
              setSentInvite(null);
            }
          }
        });
      } catch (err) {
        logger.error("Error listening to sent invite:", err);
      }
    }

    listenToInvite();

    return () => {
      isDisposed = true;
      clearTimeout(expiryTimer);
      clearInterval(countdownInterval);
      unsubscribe();
    };
  }, [sentInvite?.id]);

  const handleChallengeRealUser = async (rival: any) => {
    if (!rival?.uid || !user?.uid || rival.uid === user.uid) {
      void showOledAlert(
        tx(
          "No puedes enviarte un reto a tu propia cuenta.",
          "You cannot send a challenge to your own account."
        )
      );
      return;
    }

    setInviteStatusMessage(tx("Enviando reto", "Sending challenge"));

    // Generate matchplay code
    const code =
      "MAT-" +
      Math.random().toString(36).substring(2, 5).toUpperCase() +
      "-" +
      Math.random().toString(36).substring(2, 5).toUpperCase();

    try {
      const inviteId = `INV-${Date.now()}`;
      const rivalBowType = rival?.bowConfig?.type || user?.bowConfig?.type || "Recurve";
      const rivalDistance =
        Number(rival?.bowConfig?.defaultDistance) ||
        (rivalBowType === "Compound" ? 50 : rivalBowType === "Recurve" ? 70 : 18);
      const resolvedSystem = rivalBowType === "Compound" ? "cumulative" : "set";
      const nowTs = Date.now();

      // Write duel room to Firestore FIRST so it exists before recipient receives invitation
      await setDoc(doc(db, "active_duels", code), {
        id: code,
        bowType: rivalBowType,
        distance: rivalDistance,
        system: resolvedSystem,
        ...(user.clubId ? { clubId: user.clubId } : {}),
        creatorUid: user.uid,
        creatorName: user.fullName || user.nickname || "Arquero",
        creatorConnected: true,
        creatorConnectedAt: nowTs,
        playerUid: rival.uid,
        playerName: rival.fullName || "Rival",
        playerConnected: false,
        playerConnectedAt: 0,
        creatorReady: false,
        playerReady: false,
        status: "waiting",
        updatedAt: nowTs
      });

      const inviteData = {
        senderUid: user.uid,
        senderName: user.fullName || user.nickname || "Arquero",
        receiverUid: rival.uid,
        bowType: rivalBowType,
        distance: rivalDistance,
        system: resolvedSystem,
        status: "pending",
        roomCode: code,
        createdAt: nowTs,
        updatedAt: nowTs
      };

      await setDoc(doc(db, "duel_invitations", inviteId), inviteData);

      setSentInvite({ id: inviteId, ...inviteData });
      setInviteStatusMessage(
        tx(
          `Esperando confirmación de ${rival.fullName || "tu oponente"}`,
          `Waiting for ${rival.fullName || "your opponent"} to accept`
        )
      );
    } catch (err) {
      logger.error("Error creating real-time challenge:", err);
      await showOledAlert(
        tx("Error al enviar el reto. Intenta de nuevo.", "Failed to send challenge. Please try again.")
      );
    }
  };

  const containerVariants: any = {
    initial: { opacity: 0 },
    animate: { opacity: 1, transition: { staggerChildren: 0.05 } }
  };

  const cardVariants: any = {
    initial: { opacity: 0, y: 15 },
    animate: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] } }
  };

  // Filter rivals: actual registered users who are currently online via `users_public`
  const filteredRivals = realUsers
    .map((u) => {
      const resolvedBowType = (((u as any).bowType || u.bowConfig?.type || "Recurve") as
        | "Recurve"
        | "Compound"
        | "Barebow");
      const fallbackDistance =
        resolvedBowType === "Compound" ? 50 : resolvedBowType === "Recurve" ? 70 : 18;
      return {
        uid: u.uid || "",
        fullName: u.fullName || "",
        nickname:
          u.nickname ||
          (u.fullName
            ? u.fullName.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15)
            : tx("arquero", "archer")),
        email: u.email || "",
        country: u.country || "CR",
        clubName: u.clubName || tx("Independiente", "Independent"),
        clubLogo: u.clubLogo || "0",
        clubCountry: u.clubCountry || u.country || "CR",
        bowConfig: {
          type: resolvedBowType,
          brand: u.bowConfig?.brand || tx("Olímpico", "Olympic"),
          model: u.bowConfig?.model || tx("Estándar", "Standard"),
          poundage: u.bowConfig?.poundage || 35,
          defaultDistance: u.bowConfig?.defaultDistance || fallbackDistance
        },
        rating: "9.0",
        status:
          u.lastActiveAt && Math.abs(Date.now() - u.lastActiveAt) < 360000
            ? ("online" as const)
            : ("offline" as const),
        lastActiveAt: u.lastActiveAt
      };
    })
    .filter((riv) => {
      // Exclude mock/demo users from the online list
      if (isMockUser(riv.uid, riv.email, riv.fullName)) return false;

      // Exclude the current user themselves
      if (riv.uid === user.uid) return false;

      // Exclude users without a valid name
      if (!riv.fullName || !riv.fullName.trim()) return false;

      const matchesSearch =
        (riv.fullName || "").toLowerCase().includes((searchQuery || "").toLowerCase()) ||
        (riv.clubName || "").toLowerCase().includes((searchQuery || "").toLowerCase());
      const matchesBow = bowFilter === "ALL" || riv.bowConfig.type === bowFilter;

      let matchesDist = true;
      if (distanceFilter !== "ALL") {
        matchesDist = riv.bowConfig.defaultDistance === Number(distanceFilter);
      }

      return matchesSearch && matchesBow && matchesDist && riv.status === "online";
    });

  // Filter practice bots (simulated opponents)
  const practiceBots = RIVAL_LIST.map((riv) => ({
    uid: riv.uid,
    fullName: riv.fullName,
    nickname: (riv as any).nickname || "",
    country: riv.country,
    clubName: riv.clubName,
    clubLogo: riv.clubLogo,
    clubCountry: riv.clubCountry,
    bowConfig: {
      type: riv.bowConfig.type as "Recurve" | "Compound" | "Barebow",
      brand: riv.bowConfig.brand,
      model: riv.bowConfig.model,
      poundage: riv.bowConfig.poundage,
      defaultDistance: riv.bowConfig.defaultDistance
    },
    rating: riv.rating,
    status: "simulated" as const
  })).filter((riv) => {
    const matchesSearch = riv.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          riv.clubName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesBow = bowFilter === "ALL" || riv.bowConfig.type === bowFilter;
    
    let matchesDist = true;
    if (distanceFilter !== "ALL") {
      matchesDist = riv.bowConfig.defaultDistance === Number(distanceFilter);
    }

    return matchesSearch && matchesBow && matchesDist;
  });

  const handleStartSimulatedDuel = (rival: any) => {
    const matchConfig = {
      id: `MATCH-${Date.now()}`,
      bowType: rival.bowConfig.type,
      distance: rival.bowConfig.defaultDistance,
      system: rival.bowConfig.type === "Compound" ? "cumulative" : "set",
      rival: {
        uid: rival.uid,
        fullName: rival.fullName,
        country: rival.country,
        clubName: rival.clubName,
        clubLogo: rival.clubLogo,
        clubCountry: rival.clubCountry,
        rating: Number(rival.rating)
      }
    };
    onStartDuel(matchConfig);
  };

  const handleCreateRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (duelMode === "FRIEND") {
      if (!user?.uid || user.uid === "USR-GUEST-OFFLINE") {
        void showOledAlert(
          tx(
            "Inicia sesión con tu cuenta para crear una sala en línea con código de invitación.",
            "Sign in to your account to create an online room with an invite code."
          )
        );
        return;
      }

      const resolvedSystem = customBow === "Compound" ? "cumulative" : "set";

      // Pick a free 3-digit numeric room code (100-999) that does not collide with an existing room
      let generatedCode = "";
      for (let attempt = 0; attempt < 15; attempt++) {
        const candidate = String(Math.floor(100 + Math.random() * 900));
        try {
          const existingSnap = await getDoc(doc(db, "active_duels", candidate));
          if (!existingSnap.exists()) {
            generatedCode = candidate;
            break;
          }
        } catch {
          // Occupied non-waiting room owned by another player -> try another 3-digit code
        }
      }
      if (!generatedCode) {
        generatedCode = String(Math.floor(100 + Math.random() * 900));
      }

      const isLocalDev =
        typeof window === "undefined" ||
        window.location.origin.includes("localhost") ||
        window.location.origin.includes("127.0.0.1") ||
        window.location.protocol === "file:";
      const shareUrl = !isLocalDev
        ? `${window.location.origin}?join=${generatedCode}`
        : `https://archery101010-c0bb4.web.app?join=${generatedCode}`;

      const shareText = tx(
        `¡Te desafío a una Eliminatoria Online 1 vs 1 en Archery 101010!\n\nFormato: ${formatBowLabel(customBow)} a ${customDistance}m\nCódigo de Sala: ${generatedCode}\n\nEntra al duelo en vivo aquí:\n${shareUrl}`,
        `I challenge you to a Live 1 vs 1 Match on Archery 101010!\n\nFormat: ${formatBowLabel(customBow)} at ${customDistance}m\nRoom Code: ${generatedCode}\n\nJoin the live match here:\n${shareUrl}`
      );

      // Await duel room creation in Firestore BEFORE displaying the room code so guests never hit NOT_FOUND (`AUD-WEB-13`)
      const nowTs = Date.now();
      try {
        await setDoc(doc(db, "active_duels", generatedCode), {
          id: generatedCode,
          bowType: customBow,
          distance: customDistance,
          system: resolvedSystem,
          ...(user.clubId ? { clubId: user.clubId } : {}),
          creatorUid: user.uid,
          creatorName: user.fullName || user.nickname || "Arquero",
          creatorConnected: true,
          creatorConnectedAt: nowTs,
          playerUid: "",
          playerName: "",
          playerConnected: false,
          playerConnectedAt: 0,
          creatorReady: false,
          playerReady: false,
          status: "waiting",
          updatedAt: nowTs
        });
      } catch (err) {
        logger.error("Error creating active duel in Firestore:", err);
        void showOledAlert(
          tx(
            "No se pudo crear la sala en la nube. Verifica tu conexión a internet e inténtalo de nuevo.",
            "Could not create the online room in the cloud. Check your internet connection and try again."
          )
        );
        return;
      }

      setGeneratedInvite({
        code: generatedCode,
        bowType: customBow,
        distance: customDistance,
        system: resolvedSystem,
        text: shareText
      });
      setIsCreatingRoom(false);
      return;
    }
    
    const botRatings = {
      Rookie: 7.2,
      Medium: 8.3,
      High: 9.2,
      Olympic: 9.8
    };
    
    const botNames = {
      Rookie: tx("Bot Novato", "Rookie Bot"),
      Medium: tx("Arquero Medio", "Intermediate Archer"),
      High: tx("Alto Nivel", "High Level Bot"),
      Olympic: tx("Campeón Olímpico", "Olympic Champion")
    };

    const matchConfig = {
      id: `MATCH-${Date.now()}`,
      bowType: customBow,
      distance: customDistance,
      system: customBow === "Compound" ? "cumulative" : "set",
      rival: {
        uid: `RIV-BOT-${botLevel.toUpperCase()}`,
        fullName: botNames[botLevel],
        country: "ES",
        clubName: "101010 Academy",
        clubLogo: "2",
        clubCountry: "ES",
        rating: botRatings[botLevel]
      }
    };
    onStartDuel(matchConfig);
  };

  const handleJoinRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode) return;

    const code = joinCode.toUpperCase().trim();
    
    try {
      const docRef = doc(db, "active_duels", code);
      const docSnap = await getDoc(docRef);
      
      if (!docSnap.exists()) {
        await showOledAlert(
          tx("El código de duelo no existe o es inválido.", "Room code does not exist or is invalid.")
        );
        return;
      }

      const data = docSnap.data();

      if (data.creatorUid === user.uid) {
        await showOledAlert(
          tx(
            "No puedes unirte como rival a tu propia sala de duelo.",
            "You cannot join your own match room as the opponent."
          )
        );
        return;
      }

      if (
        data.status !== "waiting" ||
        (data.playerUid && data.playerUid !== user.uid)
      ) {
        await showOledAlert(
          tx(
            "Esta sala de duelo ya no está disponible o fue cerrada.",
            "This match room is unavailable or already closed."
          )
        );
        return;
      }

      // Update document to connect player
      await updateDoc(docRef, {
        playerUid: user.uid,
        playerName: user.fullName,
        playerConnected: true,
        playerConnectedAt: Date.now(),
        status: "active",
        updatedAt: Date.now()
      });

      const matchConfig = {
        id: data.id || code,
        bowType: data.bowType,
        distance: data.distance,
        system: data.system || (data.bowType === "Compound" ? "cumulative" : "set"),
        ...(data.targetFace || data.targetType
          ? {
              targetFace: data.targetFace || data.targetType,
              targetType: data.targetType || data.targetFace
            }
          : {}),
        isCreator: false,
        rival: {
          uid: data.creatorUid || "RIV-FRIEND-CREATOR",
          fullName: data.creatorName || tx("Anfitrión del Duelo", "Match Host"),
          country: data.creatorCountry || "CR",
          clubName: "Lobby Archery",
          clubLogo: "1",
          clubCountry: data.creatorCountry || "CR",
          rating: 9.2
        }
      };
      transitioningRoomRef.current = data.id || code;
      onStartDuel(matchConfig);
    } catch (err) {
      logger.error("Error joining duel in Firestore:", err);
      await showOledAlert(
        tx(
          "No se pudo conectar al duelo. Verifica tu conexión a internet.",
          "Could not connect to the match. Check your internet connection."
        )
      );
    }
  };

  return (
    <div className="flex flex-col gap-4 py-3 min-h-full relative overflow-hidden">
      {/* Hero Header: Eliminatorias Online 1v1 */}
      <div className="bg-[#0D1017] border border-white/[0.1] rounded-2xl p-4 relative overflow-hidden z-10 flex flex-col gap-2.5">
        <div className="absolute top-0 inset-x-0 h-[3px] flex">
          <div className="flex-1 bg-cyan-neon" />
          <div className="flex-1 bg-red-rival" />
          <div className="flex-1 bg-yellow-gold" />
        </div>

        {/* Row 1: Back button + Live Badge on Start, Alias Pill on End */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-2">
            <button
              onClick={onBack}
              aria-label={tx("Volver", "Back")}
              className="h-8 w-8 rounded-xl bg-[#141923] border border-white/[0.08] text-white hover:text-white flex items-center justify-center cursor-pointer transition shrink-0"
            >
              <ArrowLeft size={15} className={isRtl ? "rotate-180" : ""} />
            </button>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
              <span className="text-[10.5px] text-emerald-400 uppercase tracking-wider font-black whitespace-nowrap">
                {tx("EN VIVO · 1 VS 1", "LIVE · 1 VS 1")}
              </span>
            </div>
          </div>

          {/* Compact Gamertag / Alias Pill */}
          <div className="flex items-center gap-1.5 bg-[#080A0F] border border-white/[0.08] rounded-xl px-2.5 py-1 shrink-0">
            {isEditingAlias ? (
              <form onSubmit={handleSaveAlias} className="flex items-center gap-1">
                <input
                  type="text"
                  autoFocus
                  value={currentAlias}
                  onChange={(e) => setCurrentAlias(e.target.value)}
                  className="h-6 w-24 bg-[#121722] border border-cyan-neon text-cyan-neon tabular-nums font-bold text-xs px-1.5 rounded outline-none"
                  placeholder={tx("alias", "handle")}
                />
                <button
                  type="submit"
                  className="h-6 px-2 rounded bg-cyan-neon text-black font-black text-[10.5px] flex items-center justify-center cursor-pointer"
                >
                  <Check size={11} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsEditingAlias(true)}
                className="flex items-center gap-1.5 text-start cursor-pointer group"
                title={tx("Cambiar tu alias para retos online", "Change your handle for online matches")}
              >
                <span className="text-[12.8px] tabular-nums font-bold text-cyan-neon break-words leading-tight max-w-[110px]">
                  @{currentAlias}
                </span>
                <Edit3 size={10} className="text-white group-hover:text-white transition shrink-0" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Full-width Title & Description (Never squeezed by side buttons) */}
        <div className="flex flex-col gap-1 pt-0.5">
          <h2
            className="text-white text-[16.5px] sm:text-[19.8px] font-black uppercase tracking-wider leading-snug [text-wrap:balance]"
            style={
              isNonLatinScript
                ? undefined
                : { fontFamily: "var(--font-family-logo, 'Good Times', sans-serif)" }
            }
          >
            {tx("ELIMINATORIAS ONLINE", "ONLINE MATCHPLAY")}
          </h2>
          <p className="text-xs text-white leading-relaxed [text-wrap:pretty]">
            {tx(
              "Compite flecha a flecha en tiempo real bajo reglamento oficial WA (Recurvo y Barebow a 6 pts de set · Compuesto a 15 flechas).",
              "Compete arrow-for-arrow in real time under official WA rules (Recurve & Barebow to 6 set pts · Compound 15 arrows)."
            )}
          </p>
        </div>
      </div>

      {/* Live Verified Incoming Duel Invitation Banner (TTL-guarded & room-verified) */}
      {incomingLobbyInvite && (
        <div className="bg-[#0D1017] border border-cyan-neon/35 rounded-2xl p-3.5 z-10 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-black uppercase tracking-widest text-emerald-400">
              {tx("Desafío en Vivo Recibido", "Live Challenge Received")}
            </span>
            <span className="text-[10.5px] font-bold text-cyan-neon tabular-nums">
              {formatBowLabel(incomingLobbyInvite.bowType)} · {incomingLobbyInvite.distance} m
            </span>
          </div>
          <p className="text-xs text-white leading-snug">
            {tx(
              `${incomingLobbyInvite.senderName || "Un arquero"} te invita a competir en la sala ${incomingLobbyInvite.roomCode}.`,
              `${incomingLobbyInvite.senderName || "An archer"} invited you to compete in room ${incomingLobbyInvite.roomCode}.`
            )}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleAcceptLobbyInvite(incomingLobbyInvite)}
              className="h-9 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-[11.6px] uppercase tracking-wider cursor-pointer active:scale-95 transition flex items-center justify-center"
            >
              {tx("Aceptar Reto", "Accept")}
            </button>
            <button
              type="button"
              onClick={async () => {
                const inv = incomingLobbyInvite;
                setIncomingLobbyInvite(null);
                if (inv?.id) {
                  await updateDoc(doc(db, "duel_invitations", inv.id), {
                    status: "rejected",
                    updatedAt: Date.now()
                  }).catch(() => {});
                }
              }}
              className="h-9 rounded-xl bg-[#080A0F] border border-white/[0.1] text-white font-black text-[11.6px] uppercase tracking-wider cursor-pointer active:scale-95 transition flex items-center justify-center"
            >
              {tx("Rechazar", "Decline")}
            </button>
          </div>
        </div>
      )}

      {/* Lobby Tab Bar */}
      <div className="grid grid-cols-3 bg-[#0D1017] border border-white/[0.08] p-1 rounded-xl z-10 gap-1">
        <button
          onClick={() => setActiveTab("SEARCH")}
          className={`h-9 rounded-lg text-[11.6px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center whitespace-nowrap${
            isEs ? "" : " min-w-0 overflow-hidden px-1"
          } ${
            activeTab === "SEARCH"
              ? "bg-cyan-neon text-black"
              : "text-white hover:text-white"
          }`}
        >
          {isEs ? (
            tx("Arena 1 vs 1", "1 vs 1 Arena")
          ) : (
            <span className="break-words leading-tight px-1">{tx("Arena 1 vs 1", "1 vs 1 Arena")}</span>
          )}
        </button>
        <button
          onClick={() => setActiveTab("DRAFTS")}
          className={`h-9 rounded-lg text-[11.6px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap${
            isEs ? "" : " min-w-0 overflow-hidden px-1"
          } ${
            activeTab === "DRAFTS"
              ? "bg-cyan-neon text-black"
              : "text-white hover:text-white"
          }`}
        >
          <span className={isEs ? undefined : "break-words leading-tight"}>{tx("En Curso", "In Progress")}</span>
          {drafts.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full bg-yellow-gold text-black text-[10.5px] font-black leading-none tabular-nums${
                isEs ? "" : " shrink-0"
              }`}
            >
              {drafts.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab("HISTORY")}
          className={`h-9 rounded-lg text-[11.6px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center whitespace-nowrap${
            isEs ? "" : " min-w-0 overflow-hidden px-1"
          } ${
            activeTab === "HISTORY"
              ? "bg-cyan-neon text-black"
              : "text-white hover:text-white"
          }`}
        >
          {isEs ? (
            tx("Historial", "History")
          ) : (
            <span className="break-words leading-tight px-1">{tx("Historial", "History")}</span>
          )}
        </button>
      </div>

      {/* Tab Contents */}
      {activeTab === "SEARCH" && (
        <div className="flex flex-col gap-4 z-10">
          {/* 1. Direct Match Creator Card */}
          <div className="bg-[#0D1017] border border-white/[0.1] rounded-2xl p-4 flex flex-col gap-3.5">
            <div className="flex items-center justify-between flex-wrap gap-1.5">
              <span className="text-xs font-black uppercase tracking-wider text-white whitespace-nowrap">
                {tx("Nueva Eliminatoria", "New Match")}
              </span>
              <span className="text-[12.6px] sm:text-[13.2px] font-bold text-cyan-neon bg-cyan-neon/10 border border-cyan-neon/25 px-2.5 py-0.5 rounded-lg whitespace-nowrap shrink-0 tabular-nums">
                {customBow === "Compound"
                  ? tx("15 Flechas · Acumulado", "15 Arrows · Cumulative")
                  : tx("Sistema de Sets · 6 Pts", "Set System · 6 Pts")}
              </span>
            </div>

            <form onSubmit={handleCreateRoomSubmit} className="flex flex-col gap-3">
              {/* Selector de Modo: Amigo Online vs Bot Olímpico */}
              <div className="grid grid-cols-2 gap-1.5 bg-[#080A0F] p-1 rounded-xl border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setDuelMode("FRIEND")}
                  className={`min-h-[40px] h-10 px-1.5 rounded-lg text-[12px] sm:text-[13.5px] font-black uppercase tracking-tight text-center leading-tight transition-all cursor-pointer flex items-center justify-center sm:whitespace-nowrap min-w-0 ${
                    duelMode === "FRIEND"
                      ? "bg-cyan-neon text-black"
                      : "text-white hover:text-white"
                  }`}
                >
                  <span className="min-w-0">{tx("Contra Amigo Online", "vs Online Friend")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDuelMode("BOT")}
                  className={`min-h-[40px] h-10 px-1.5 rounded-lg text-[12px] sm:text-[13.5px] font-black uppercase tracking-tight text-center leading-tight transition-all cursor-pointer flex items-center justify-center sm:whitespace-nowrap min-w-0 ${
                    duelMode === "BOT"
                      ? "bg-yellow-gold text-black"
                      : "text-white hover:text-white"
                  }`}
                >
                  <span className="min-w-0">{tx("Contra Bot Olímpico", "vs Olympic Bot")}</span>
                </button>
              </div>

              {/* Tactile Bow & Distance Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Modalidad de Arco", "Bow Division")}
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["Recurve", "Compound", "Barebow"] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setCustomBow(b)}
                        className={`h-9 px-1 rounded-xl text-[12.6px] sm:text-[13.2px] tracking-tight font-black uppercase border transition cursor-pointer flex items-center justify-center leading-tight break-words ${
                          customBow === b
                            ? "bg-white/[0.12] border-cyan-neon text-white"
                            : "bg-[#080A0F] border-white/[0.06] text-white hover:text-white"
                        }`}
                      >
                        {formatBowLabel(b)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Distancia Oficial", "Official Distance")}
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([18, 50, 70] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setCustomDistance(d)}
                        className={`h-9 rounded-xl text-[11.6px] font-black uppercase border transition cursor-pointer tabular-nums flex items-center justify-center whitespace-nowrap ${
                          customDistance === d
                            ? "bg-white/[0.12] border-cyan-neon text-white"
                            : "bg-[#080A0F] border-white/[0.06] text-white hover:text-white"
                        }`}
                      >
                        {d} m
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Bot Level Pills or Online Explanation */}
              {duelMode === "BOT" ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Nivel del Oponente Simulado", "Simulated Opponent Level")}
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: "Rookie", label: tx("Novato", "Rookie"), avg: "7.2" },
                        { id: "Medium", label: tx("Medio", "Medium"), avg: "8.3" },
                        { id: "High", label: tx("Alto", "High"), avg: "9.2" },
                        { id: "Olympic", label: tx("Olímpico", "Olympic"), avg: "9.8" }
                      ] as const
                    ).map((lvl) => (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setBotLevel(lvl.id)}
                        className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center transition cursor-pointer ${
                          botLevel === lvl.id
                            ? "bg-yellow-gold/15 border-yellow-gold text-yellow-gold"
                            : "bg-[#080A0F] border-white/[0.06] text-white hover:text-white"
                        }`}
                      >
                        <span className="text-[10.5px] font-black uppercase whitespace-nowrap">{lvl.label}</span>
                        <span className="text-[9.3px] font-bold opacity-80 tabular-nums mt-0.5">
                          {tx("Prom.", "Avg.")} {lvl.avg}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="bg-[#080A0F] border border-white/[0.06] rounded-xl px-3 py-2.5">
                  <p className="text-[12.8px] text-white leading-snug [text-wrap:pretty]">
                    {tx(
                      "Genera una sala en vivo con código y enlace directo para compartir por Mensajería Directa con tu oponente.",
                      "Create a live room with a code and direct link to share via Direct Messaging with your opponent."
                    )}
                  </p>
                </div>
              )}

              <button
                type="submit"
                className={`w-full h-11 px-3 rounded-xl font-black text-xs uppercase tracking-wider cursor-pointer active:scale-98 transition flex items-center justify-center whitespace-nowrap ${
                  duelMode === "FRIEND"
                    ? "bg-cyan-neon hover:bg-[#19c8ff] text-black"
                    : "bg-yellow-gold hover:brightness-105 text-black"
                }`}
              >
                <span className="break-words leading-tight">
                  {duelMode === "FRIEND"
                    ? tx("Crear Sala Online y Enviar Reto", "Create Online Room & Send Challenge")
                    : tx("Iniciar Eliminatoria vs Bot", "Start Match vs Bot")}
                </span>
              </button>
            </form>
          </div>

          {/* 2. Quick Join by Room Code Card (Only in Contra Amigo Online mode) */}
          {duelMode === "FRIEND" && (
            <div className="bg-[#0D1017] border border-white/[0.08] p-4 rounded-2xl flex flex-col gap-2.5">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  {tx("Unirse con Código de Invitación", "Join with Invite Code")}
                </span>
                <span className="text-[12.8px] text-white">
                  {tx(
                    "Si un amigo te envió un código de sala, escríbelo aquí para entrar directo.",
                    "If a friend sent you a room code, enter it here to join directly."
                  )}
                </span>
              </div>
              <form onSubmit={handleJoinRoomSubmit} className="flex gap-2 items-center w-full min-w-0">
                <input
                  type="text"
                  inputMode="numeric"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder={tx("Ej. 482", "e.g. 482")}
                  className="flex-1 min-w-0 h-10 bg-[#080A0F] border border-white/[0.1] focus:border-cyan-neon text-white text-xs px-3 rounded-xl outline-none transition uppercase text-center tabular-nums font-bold select-text"
                />
                <button
                  type="submit"
                  className="h-10 px-4 rounded-xl bg-white/[0.1] hover:bg-cyan-neon hover:text-black border border-white/[0.12] text-white font-black text-[11.6px] uppercase tracking-wider cursor-pointer transition active:scale-95 shrink-0 whitespace-nowrap"
                >
                  {tx("Entrar a Sala", "Join Room")}
                </button>
              </form>
            </div>
          )}

          {/* Search and Filters */}
          <div className="flex flex-col gap-2 pt-1">
            <div className="relative flex items-center">
              <span className="absolute start-3 text-white">
                <Search size={14} />
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  duelMode === "FRIEND"
                    ? tx(
                        "Filtrar arqueros en línea por nombre o club...",
                        "Filter online archers by name or club..."
                      )
                    : tx(
                        "Filtrar bots olímpicos por nombre o club...",
                        "Filter Olympic bots by name or club..."
                      )
                }
                className="w-full h-10 bg-[#0D1017] border border-white/[0.08] text-white text-xs ps-9 pe-4 rounded-xl outline-none focus:border-cyan-neon transition duration-150"
              />
            </div>

            {/* Filter Badges */}
            <div className="grid grid-cols-3 gap-1.5">
              {(["Recurve", "Compound", "Barebow"] as const).map((bow) => (
                <button
                  key={bow}
                  type="button"
                  onClick={() => setBowFilter(bowFilter === bow ? "ALL" : bow)}
                  className={`h-8 rounded-xl text-[11.6px] font-black uppercase transition-all duration-150 border cursor-pointer flex items-center justify-center whitespace-nowrap ${
                    bowFilter === bow
                      ? "bg-cyan-neon/15 border-cyan-neon text-cyan-neon"
                      : "bg-[#0D1017] border-white/[0.07] text-white hover:text-white"
                  }`}
                >
                  {formatBowLabel(bow)}
                </button>
              ))}
            </div>
          </div>

          {/* Rivals List: 100% Real Users in FRIEND mode | Simulated Bots ONLY in BOT mode */}
          <div className="flex flex-col gap-5 flex-1 pb-6">
            {duelMode === "FRIEND" ? (
              /* Real Online Archers ONLY (Zero Bots) */
              <div className="flex flex-col gap-2.5">
                <h4 className="text-white text-xs font-black uppercase tracking-wider ps-1 flex items-center gap-1.5 tabular-nums">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  {tx("Arqueros Conectados en Línea", "Online Archers")} ({filteredRivals.length})
                </h4>

                <motion.div
                  variants={containerVariants}
                  initial="initial"
                  animate="animate"
                  className="flex flex-col gap-2.5"
                >
                  <AnimatePresence>
                    {filteredRivals.length === 0 ? (
                      <motion.div
                        variants={cardVariants}
                        className="bg-[#0D1017] border border-white/[0.06] rounded-2xl p-4 flex flex-col items-center justify-center text-center gap-1"
                      >
                        <Users size={16} className="text-white" />
                        <p className="text-[12.8px] text-white font-semibold">
                          {tx(
                            "No hay otros arqueros reales conectados en el lobby público en este instante.",
                            "No other live archers are connected in the public lobby right now."
                          )}
                        </p>
                        <p className="text-[11.6px] text-white">
                          {tx(
                            "Usa \"Crear Sala Online y Enviar Reto\" arriba para enviar un enlace directo por Mensajería Directa a tu amigo.",
                            "Use \"Create Online Room & Send Challenge\" above to send a direct link via Direct Messaging to your friend."
                          )}
                        </p>
                      </motion.div>
                    ) : (
                      filteredRivals.map((riv) => {
                        const flag = COUNTRIES.find((c) => c.code === riv.country)?.flag || "🇨🇷 CRC";
                        return (
                          <motion.div
                            key={riv.uid}
                            variants={cardVariants}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3 flex justify-between items-center hover:border-cyan-neon/40 transition-all duration-150"
                          >
                            <div className="flex items-center gap-3 w-[70%]">
                              <div className="relative shrink-0">
                                <div className="w-10 h-10 rounded-full bg-[#080A0F] border border-white/[0.1] flex items-center justify-center text-white font-black text-xs">
                                  {riv.fullName.substring(0, 2).toUpperCase()}
                                </div>
                                <span className="absolute -bottom-1 -end-1 text-[9.3px] font-black uppercase tracking-wider bg-[#0D1017] border border-white/15 text-cyan-neon px-1 py-0.5 rounded leading-none whitespace-nowrap">{flag}</span>
                              </div>
                              
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-white text-xs font-bold break-words leading-tight">{riv.fullName}</span>
                                  {riv.nickname && (
                                    <span className="text-cyan-neon tabular-nums text-[10.5px] font-bold">@{riv.nickname}</span>
                                  )}
                                  <span className="text-[9.3px] px-1.5 py-0.5 rounded bg-[#080A0F] border border-white/[0.06] text-yellow-gold font-extrabold uppercase shrink-0">
                                    {formatBowLabel(riv.bowConfig.type)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 mt-0.5 break-words leading-tight text-[11.6px] text-white">
                                  <ClubLogoIcon logo={riv.clubLogo} className="w-3 h-3 shrink-0" />
                                  <span className="break-words leading-tight">{riv.clubName}</span>
                                  <span>·</span>
                                  <span className="shrink-0 tabular-nums">{riv.bowConfig.defaultDistance}m</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1.5">
                              <span className="text-[10.5px] text-emerald-400 font-black tracking-tight">
                                {tx("En línea", "Online")}
                              </span>
                              <button
                                onClick={() => handleChallengeRealUser(riv)}
                                className="px-3.5 py-1.5 rounded-xl text-[11.6px] font-black uppercase tracking-wider cursor-pointer active:scale-95 transition bg-cyan-neon hover:bg-[#19c8ff] text-black"
                              >
                                {tx("Retar 1v1", "Challenge 1v1")}
                              </button>
                            </div>
                          </motion.div>
                        );
                      })
                    )}
                  </AnimatePresence>
                </motion.div>
              </div>
            ) : (
              /* Simulated Practice Bots ONLY when Contra Bot Olímpico is selected */
              <div className="flex flex-col gap-2.5">
                <h4 className="text-white text-xs font-black uppercase tracking-wider ps-1 flex items-center gap-1.5">
                  {tx("Simuladores de Eliminatoria (Bots WA)", "Matchplay Simulators (WA Bots)")}
                </h4>

                <motion.div
                  variants={containerVariants}
                  initial="initial"
                  animate="animate"
                  className="flex flex-col gap-2"
                >
                  {practiceBots.map((riv) => {
                    const flag = COUNTRIES.find((c) => c.code === riv.country)?.flag || "🇨🇷 CRC";
                    return (
                      <motion.div
                        key={riv.uid}
                        variants={cardVariants}
                        className="bg-[#0D1017]/80 border border-white/[0.06] rounded-2xl p-3 flex justify-between items-center hover:border-white/15 transition-all duration-150"
                      >
                        <div className="flex items-center gap-3 w-[70%]">
                          <div className="relative shrink-0">
                            <div className="w-10 h-10 rounded-full bg-[#080A0F] border border-white/[0.08] flex items-center justify-center text-white font-bold text-xs">
                              {riv.fullName.substring(0, 2).toUpperCase()}
                            </div>
                            <span className="absolute -bottom-1 -end-1 text-[9.3px] font-black uppercase tracking-wider bg-[#0D1017] border border-white/15 text-white px-1 py-0.5 rounded leading-none whitespace-nowrap">{flag}</span>
                          </div>
                          
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-white text-xs font-bold break-words leading-tight">{riv.fullName}</span>
                              <span className="text-[9.3px] px-1.5 py-0.5 rounded bg-[#080A0F] border border-white/[0.06] text-white font-bold uppercase shrink-0">
                                {formatBowLabel(riv.bowConfig.type)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 mt-0.5 break-words leading-tight text-[11.6px] text-white">
                              <ClubLogoIcon logo={riv.clubLogo} className="w-3 h-3 shrink-0 opacity-75" />
                              <span className="break-words leading-tight">{riv.clubName}</span>
                              <span>·</span>
                              <span className="shrink-0 tabular-nums">{riv.bowConfig.defaultDistance}m</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1.5">
                          <span className="text-[10.5px] text-yellow-gold font-bold tracking-tight tabular-nums">
                            {tx("Prom.", "Avg.")} {riv.rating}
                          </span>
                          <button
                            onClick={() => handleStartSimulatedDuel(riv)}
                            className="px-3 py-1.5 rounded-xl text-[11.6px] font-black uppercase tracking-wider cursor-pointer active:scale-95 transition bg-white/[0.06] border border-white/[0.1] text-white hover:bg-white/[0.12]"
                          >
                            {tx("Competir", "Compete")}
                          </button>
                        </div>
                      </motion.div>
                    );
                  })}
                </motion.div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "DRAFTS" && (
        <div className="flex flex-col gap-4 z-10 flex-1">
          <h4 className="text-white text-xs font-black uppercase tracking-wider ps-1 flex items-center gap-1.5 tabular-nums">
            <Users size={13} className="text-cyan-neon" />
            {tx("Eliminatorias en Curso", "Matches in Progress")} ({drafts.length})
          </h4>
          
          <div className="flex flex-col gap-2.5">
            {drafts.length === 0 ? (
              <div className="bg-[#0D1017] border border-white/[0.06] rounded-2xl p-6 flex flex-col items-center justify-center text-center gap-2">
                <ShieldAlert size={20} className="text-white" />
                <p className="text-xs text-white">
                  {tx("No tienes eliminatorias en curso guardadas.", "You have no active matches saved.")}
                </p>
              </div>
            ) : (
              drafts.map((dr) => (
                <div
                  key={dr.uid}
                  className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3.5 flex justify-between items-center hover:border-cyan-neon/30 transition-all duration-150"
                >
                  <div className="flex flex-col gap-1 w-[68%]">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-white text-xs font-bold break-words leading-tight">vs {dr.opponent}</span>
                      <span className="text-[9.3px] px-1.5 py-0.5 rounded bg-[#080A0F] border border-white/[0.06] text-cyan-neon font-extrabold uppercase shrink-0">
                        {formatBowLabel(dr.bowConfig?.type)}
                      </span>
                    </div>
                    <span className="text-[11.6px] text-white break-words leading-tight tabular-nums">
                      {dr.opponentClubName} · Set {dr.currentEnd + 1} · {dr.distance} m
                    </span>
                  </div>
                  
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleDeleteDraft(dr.uid)}
                      className="h-8 w-8 rounded-xl border border-white bg-white hover:bg-neutral-200 text-black flex items-center justify-center cursor-pointer transition active:scale-95"
                      title={tx("Eliminar Duelo", "Delete Match")}
                    >
                      <Trash2 size={13} />
                    </button>
                    <button
                      onClick={() => {
                        onStartDuel({
                          ...dr.config,
                          id: dr.uid,
                          currentEnd: dr.currentEnd,
                          currentArrow: dr.currentArrow,
                          userTiros: dr.userTiros,
                          rivalTiros: dr.rivalTiros,
                          userSetPoints: dr.userSetPoints,
                          rivalSetPoints: dr.rivalSetPoints,
                          isShootOff: dr.isShootOff,
                          userShootOffShot: dr.userShootOffShot,
                          rivalShootOffShot: dr.rivalShootOffShot,
                          duelFinished: dr.duelFinished,
                          impacts: dr.impacts
                        });
                      }}
                      className="h-8 px-3.5 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-[11.6px] uppercase tracking-wider cursor-pointer transition active:scale-95 flex items-center justify-center whitespace-nowrap"
                    >
                      {tx("Reanudar", "Resume")}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTab === "HISTORY" && (
        <div className="flex flex-col gap-4 z-10 flex-1">
          <h4 className="text-white text-xs font-black uppercase tracking-wider ps-1 flex items-center gap-1.5 tabular-nums">
            <Trophy size={13} className="text-yellow-gold" />
            {tx("Historial de Eliminatorias", "Matchplay History")} ({history.length})
          </h4>
          
          <div className="flex flex-col gap-2.5">
            {history.length === 0 ? (
              <div className="bg-[#0D1017] border border-white/[0.06] rounded-2xl p-6 flex flex-col items-center justify-center text-center gap-2">
                <ShieldAlert size={20} className="text-white" />
                <p className="text-xs text-white">
                  {tx(
                    "No has completado ninguna eliminatoria todavía.",
                    "You haven't completed any matches yet."
                  )}
                </p>
              </div>
            ) : (
              history.map((h) => {
                const flag = COUNTRIES.find((c) => c.code === h.opponentCountry)?.flag || "🇲🇽 MEX";
                return (
                  <div
                    key={h.uid}
                    className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3.5 flex justify-between items-center"
                  >
                    <div className="flex flex-col gap-1 w-[70%]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-white text-xs font-bold break-words leading-tight">vs {h.opponent} ({flag})</span>
                        <span className="text-[9.3px] px-1.5 py-0.5 rounded bg-[#080A0F] border border-white/[0.06] text-yellow-gold font-extrabold uppercase shrink-0">
                          {formatBowLabel(h.bowConfig?.type)}
                        </span>
                      </div>
                      <span className="text-[11.6px] text-white tabular-nums">
                        {tx("Puntos", "Score")}: {h.score} pts · {h.distance} m · {formatMatchDate(h.timestamp)}
                      </span>
                    </div>
                    
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className={`text-[10.5px] font-black uppercase px-2.5 py-1 rounded-lg border whitespace-nowrap ${
                        h.outcome === "win"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                          : h.outcome === "loss"
                          ? "bg-white border-white text-black"
                          : "bg-white/[0.05] border-white/10 text-white"
                      }`}>
                        {h.outcome === "win"
                          ? tx("Victoria", "Victory")
                          : h.outcome === "loss"
                          ? tx("Derrota", "Defeat")
                          : tx("Empate", "Tie")}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
      
      {/* Bottom spacer */}
      <div className="h-6" />

      {/* Generated Invite Modal */}
      <AnimatePresence>
        {generatedInvite && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#0B0E14] border border-white/[0.1] rounded-3xl p-6 w-full max-w-sm text-center relative shadow-2xl overflow-hidden"
            >
              <div className="absolute top-0 inset-x-0 h-[3px] flex">
                <div className="flex-1 bg-cyan-neon" />
                <div className="flex-1 bg-red-rival" />
                <div className="flex-1 bg-yellow-gold" />
              </div>

              <div className="relative z-10 flex flex-col items-center">
                <span className="text-[11.6px] text-emerald-400 font-black tracking-widest uppercase block mb-1">
                  {tx("Sala Online Creada", "Online Room Created")}
                </span>
                <h3 className="text-white text-[18.4px] leading-tight font-black uppercase tracking-wide">
                  {tx("Eliminatoria 1 vs 1 en Vivo", "Live 1 vs 1 Match")}
                </h3>
                <p className="text-[13.8px] text-white mt-1.5 leading-snug">
                  {tx(
                    "Comparte este código o enlace con tu rival para que se una a la sala.",
                    "Share this code or link with your opponent to join the room."
                  )}
                </p>

                {/* Display Invite Code Box */}
                <div className="my-5 bg-[#080A0F] border border-white/[0.1] p-4 rounded-2xl w-full flex flex-col items-center gap-2">
                  <span className="text-[10.5px] text-white font-bold uppercase tracking-widest">
                    {tx("Código Oficial de Sala", "Official Room Code")}
                  </span>
                  <span className="text-white text-3xl tabular-nums font-black tracking-[0.26em] uppercase select-text">
                    {generatedInvite.code}
                  </span>
                  <span className="text-[11.6px] text-cyan-neon font-bold tabular-nums">
                    {formatBowLabel(generatedInvite.bowType)} · {generatedInvite.distance} m
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 w-full mb-3">
                  <button
                    onClick={async () => {
                      if (typeof navigator !== "undefined" && navigator.share) {
                        try {
                          await navigator.share({
                            title: tx(
                              "Eliminatoria Online 1v1 - Archery 101010",
                              "Online 1v1 Match - Archery 101010"
                            ),
                            text: generatedInvite.text
                          });
                          return;
                        } catch (e) {
                          // Fallback to direct messaging link if dismissed or failed
                        }
                      }
                      const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(generatedInvite.text)}`;
                      window.open(waUrl, "_blank");
                    }}
                    className="h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11.6px] uppercase tracking-wider cursor-pointer active:scale-95 transition flex items-center justify-center whitespace-nowrap px-2"
                  >
                    {tx("Enviar por Mensajería", "Send via Messaging")}
                  </button>
                  <button
                    onClick={async () => {
                      navigator.clipboard.writeText(generatedInvite.code);
                      await showOledAlert(
                        tx("¡Código de sala copiado al portapapeles!", "Room code copied to clipboard!")
                      );
                    }}
                    className="h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white border border-white/[0.1] font-black text-[11.6px] uppercase tracking-wider cursor-pointer active:scale-95 transition flex items-center justify-center whitespace-nowrap px-2"
                  >
                    {tx("Copiar Código", "Copy Code")}
                  </button>
                </div>

                {/* Start Arena button */}
                <button
                  onClick={() => {
                    const matchConfig = {
                      id: generatedInvite.code,
                      bowType: generatedInvite.bowType,
                      distance: generatedInvite.distance,
                      system: generatedInvite.bowType === "Compound" ? "cumulative" : "set",
                      isCreator: true,
                      rival: {
                        uid: "RIV-FRIEND-PLAYER",
                        fullName: tx("Desafiante Invitado", "Invited Challenger"),
                        country: "CR",
                        clubName: tx("Oponente Invitado", "Invited Opponent"),
                        clubLogo: "0",
                        clubCountry: "CR",
                        rating: 9.0
                      }
                    };

                    transitioningRoomRef.current = generatedInvite.code;
                    setGeneratedInvite(null);
                    onStartDuel(matchConfig);
                  }}
                  className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider cursor-pointer active:scale-98 transition flex items-center justify-center whitespace-nowrap"
                >
                  {tx("Entrar a la Sala", "Enter Room")}
                </button>

                <button
                  onClick={() => {
                    const roomCodeToCancel = generatedInvite.code;
                    setGeneratedInvite(null);
                    void cancelWaitingRoomAndInvites(roomCodeToCancel);
                  }}
                  className="text-[11.6px] text-white hover:text-white uppercase font-black tracking-widest mt-4 cursor-pointer"
                >
                  {tx("Cerrar", "Close")}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Challenger waiting overlay modal */}
      <AnimatePresence>
        {sentInvite && (
          <div className="fixed inset-0 z-[99999] bg-black/90 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-[320px] bg-[#0A0B0E] border border-white/10 p-6 rounded-3xl flex flex-col gap-4 text-center shadow-2xl relative overflow-hidden"
            >
              <div className="w-12 h-12 rounded-full bg-cyan-neon/10 border border-cyan-neon/30 flex items-center justify-center text-cyan-neon mx-auto mt-2">
                <Target size={20} />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[10.5px] text-cyan-neon font-black tracking-widest uppercase">
                  {tx("Desafío en Proceso", "Challenge Pending")}
                </span>
                <h3 className="text-white text-base font-black uppercase tracking-wide">
                  {tx("Retando Jugador", "Challenging Archer")}
                </h3>
              </div>

              <p className="text-[12.8px] text-white leading-relaxed px-2">
                {inviteStatusMessage}
              </p>

              {sentInvite.roomCode && (
                <div className="bg-[#080A0F] border border-white/[0.08] rounded-xl px-3 py-1.5 mx-auto">
                  <span className="text-[11px] font-black text-white tabular-nums uppercase tracking-widest select-text">
                    {sentInvite.roomCode}
                  </span>
                </div>
              )}

              <div className="bg-[#12151C] border border-white/[0.08] rounded-xl px-3 py-1.5 mx-auto">
                <span className="text-[11px] font-bold text-cyan-neon tabular-nums uppercase tracking-wider">
                  {tx(
                    `Tiempo restante: ${inviteRemainingSeconds}s`,
                    `Time remaining: ${inviteRemainingSeconds}s`
                  )}
                </span>
              </div>

              <div className="flex flex-col gap-2 mt-1">
                <button
                  onClick={async () => {
                    const inviteToCancel = sentInvite;
                    setSentInvite(null);
                    try {
                      await cancelWaitingRoomAndInvites(
                        inviteToCancel?.roomCode,
                        inviteToCancel?.id
                      );
                    } catch (err) {
                      logger.error("Error cancelling duel invite:", err);
                    }
                  }}
                  className="w-full py-3 rounded-xl bg-neutral-900 border border-white/10 text-white hover:text-white font-black text-xs uppercase tracking-wider cursor-pointer transition"
                >
                  {tx("Cancelar Desafío", "Cancel Challenge")}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
