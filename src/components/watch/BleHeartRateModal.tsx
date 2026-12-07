"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Activity, ChevronDown, RotateCcw, Unlink, Watch, X } from "lucide-react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";
import {
  CloudWatchPairingStatus,
  WatchConnectionStatus,
  approveWatchLinkCode,
  disconnectWatchClientPairingCode,
  ensurePhoneWatchPairingReady,
  getOrCreatePhoneWatchPairingCode,
  refreshPhoneWatchPairingWindow,
  pingNativeWatch,
  subscribeCloudWatchPairingStatus,
  subscribeWatchConnectionStatus
} from "@/lib/scoring/biometricsEngine";
import { auth } from "@/lib/firebase";
import {
  BleHeartRateStatus,
  connectBleHeartRateDevice,
  disconnectBleHeartRateDevice,
  getBleHeartRateStatus,
  isLikelyCompanionSmartwatch,
  requestWatchAppHeartRate,
  startBleHeartRateScanOrRequest,
  stopBleHeartRateScan,
  subscribeBleHeartRate
} from "@/lib/scoring/bleHeartRateService";

interface BleHeartRateModalProps {
  isOpen: boolean;
  userUid?: string;
  onClose: () => void;
}

export default function BleHeartRateModal({ isOpen, userUid, onClose }: BleHeartRateModalProps) {
  const { language, t, tx } = useLanguage();
  const isEs = language === "es";
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  const syncWatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleId = useId();
  const [evalNowMs, setEvalNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const [status, setStatus] = useState<BleHeartRateStatus>(() => getBleHeartRateStatus());
  const [tappedUnsupported, setTappedUnsupported] = useState(false);
  const [isSyncingWatch, setIsSyncingWatch] = useState(false);
  const [isUnlinkingWatch, setIsUnlinkingWatch] = useState(false);
  const [watchCodeInput, setWatchCodeInput] = useState("");
  const [isApprovingWatchCode, setIsApprovingWatchCode] = useState(false);
  const approvingWatchCodeRef = useRef(false);
  const lastAutoSubmittedCodeRef = useRef("");
  const watchCodeInputRef = useRef<HTMLInputElement | null>(null);
  const [watchLinkFeedback, setWatchLinkFeedback] = useState<{
    kind: "idle" | "sent" | "error";
    text: string;
    errorCode?: string;
  }>({ kind: "idle", text: "" });
  const [watchConnStatus, setWatchConnStatus] = useState<WatchConnectionStatus>({
    isNativeAndroid: false,
    bridgeReady: false,
    connectedNodesCount: 0,
    connectedNodes: [],
    lastMessageAt: 0,
    lastPongAt: 0,
    hasCachedState: false
  });
  const [cloudStatus, setCloudStatus] = useState<CloudWatchPairingStatus>({
    pairingCode: "",
    cloudConnected: false,
    watchLinked: false,
    watchSource: null,
    lastCloudSyncAt: 0,
    lastWatchSeenAt: 0
  });

  useEffect(() => {
    const unsubBle = subscribeBleHeartRate((next) => {
      setStatus(next);
      if (next.supported) {
        setTappedUnsupported(false);
      }
      if (next.state === "connected" && next.source === "wear_os" && next.currentBpm >= 30) {
        setIsSyncingWatch(false);
      }
    });
    const unsubWatch = subscribeWatchConnectionStatus((next) => {
      setWatchConnStatus(next);
      setEvalNowMs(Date.now());
    });
    const unsubCloud = subscribeCloudWatchPairingStatus((next) => {
      setCloudStatus(next);
      setEvalNowMs(Date.now());
    });
    return () => {
      unsubBle();
      unsubWatch();
      unsubCloud();
      if (syncWatchTimerRef.current) {
        clearTimeout(syncWatchTimerRef.current);
        syncWatchTimerRef.current = null;
      }
    };
  }, []);

  // Open/close native <dialog> via showModal() + light-dismiss fallback + mobile back stack
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleNativeClose = () => {
      dialog.returnValue = "";
      setTappedUnsupported(false);
      setIsSyncingWatch(false);
      stopBleHeartRateScan();
      onCloseRef.current();
    };

    dialog.addEventListener("close", handleNativeClose);

    let removeLightDismissFallback: (() => void) | null = null;
    if (
      typeof HTMLDialogElement !== "undefined" &&
      !("closedBy" in HTMLDialogElement.prototype)
    ) {
      const isPointerOutside = (event: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onPointerDown = (event: PointerEvent) => {
        pressedOutside = isPointerOutside(event);
      };
      const onPointerUp = (event: PointerEvent) => {
        if (pressedOutside && isPointerOutside(event) && dialog.open) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener("pointerdown", onPointerDown);
      dialog.addEventListener("pointerup", onPointerUp);
      removeLightDismissFallback = () => {
        dialog.removeEventListener("pointerdown", onPointerDown);
        dialog.removeEventListener("pointerup", onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleNativeClose);
      if (removeLightDismissFallback) removeLightDismissFallback();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setTappedUnsupported(false);
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {}
      }
      const effectiveUid = userUid || auth.currentUser?.uid;
      ensurePhoneWatchPairingReady(effectiveUid);
      if (effectiveUid) {
        refreshPhoneWatchPairingWindow(effectiveUid, true).catch(() => {});
      }
      requestWatchAppHeartRate({ force: true });
      pingNativeWatch();
      const pollWatchTimer = setInterval(() => {
        setEvalNowMs(Date.now());
        requestWatchAppHeartRate({ unmute: false });
        pingNativeWatch();
      }, 6000);
      const refreshPairingWindowTimer = setInterval(() => {
        const curUid = userUid || auth.currentUser?.uid;
        if (curUid) {
          refreshPhoneWatchPairingWindow(curUid, false).catch(() => {});
        }
      }, 60_000);
      const unregisterBack = registerModalDismiss(() => {
        if (dialog.open) {
          dialog.close();
        } else {
          onCloseRef.current();
        }
      });
      return () => {
        clearInterval(pollWatchTimer);
        clearInterval(refreshPairingWindowTimer);
        unregisterBack();
      };
    } else if (dialog.open) {
      stopBleHeartRateScan();
      dialog.close();
    }
  }, [isOpen, userUid]);

  const handleCloseClick = () => {
    setTappedUnsupported(false);
    setIsSyncingWatch(false);
    stopBleHeartRateScan();
    if (dialogRef.current?.open) {
      dialogRef.current.close();
    } else {
      onClose();
    }
  };

  const handleSyncWatchPulseClick = () => {
    setIsSyncingWatch(true);
    const curUid = userUid || auth.currentUser?.uid;
    ensurePhoneWatchPairingReady(curUid);
    if (curUid) {
      refreshPhoneWatchPairingWindow(curUid, true).catch(() => {});
    }
    pingNativeWatch();
    requestWatchAppHeartRate({ force: true });
    if (syncWatchTimerRef.current) {
      clearTimeout(syncWatchTimerRef.current);
    }
    syncWatchTimerRef.current = setTimeout(() => {
      syncWatchTimerRef.current = null;
      setIsSyncingWatch(false);
    }, 3500);
  };

  const handleRefreshPairingCodeClick = () => {
    const uid = userUid || auth.currentUser?.uid;
    if (!uid) return;
    setIsSyncingWatch(true);
    getOrCreatePhoneWatchPairingCode(uid, true)
      .then(() => {
        requestWatchAppHeartRate();
      })
      .finally(() => {
        setIsSyncingWatch(false);
      });
  };

  const handleUnlinkWatchClick = async () => {
    if (isUnlinkingWatch) return;
    setIsUnlinkingWatch(true);
    try {
      disconnectBleHeartRateDevice(true);
      const uid = userUid || auth.currentUser?.uid || "";
      if (uid) {
        await getOrCreatePhoneWatchPairingCode(uid, true).catch(() => {
          try {
            localStorage.removeItem(`archery_watch_pairing_code_${uid}`);
            localStorage.removeItem(`archery_watch_session_token_${uid}`);
          } catch {}
        });
      } else {
        disconnectWatchClientPairingCode();
      }
      setWatchCodeInput("");
      lastAutoSubmittedCodeRef.current = "";
      setWatchLinkFeedback({
        kind: "sent",
        text: tx(
          "Reloj desvinculado. Puedes vincular otro código cuando quieras.",
          "Watch unlinked. You can link a new code anytime."
        )
      });
      setEvalNowMs(Date.now());
    } finally {
      setIsUnlinkingWatch(false);
    }
  };

  const submitWatchCode = async (rawDigits: string) => {
    const clean = rawDigits.replace(/\D/g, "").slice(0, 3);
    if (clean.length !== 3 || approvingWatchCodeRef.current) return;
    approvingWatchCodeRef.current = true;
    setIsApprovingWatchCode(true);
    setWatchLinkFeedback({ kind: "idle", text: "" });
    const res = await approveWatchLinkCode(clean, userUid || auth.currentUser?.uid);
    approvingWatchCodeRef.current = false;
    setIsApprovingWatchCode(false);
    if (res.ok) {
      setWatchCodeInput("");
      lastAutoSubmittedCodeRef.current = "";
      setWatchLinkFeedback({
        kind: "sent",
        text: tx("¡Listo! Confirmando conexión con tu reloj", "Sent! Confirming connection with your watch")
      });
      requestWatchAppHeartRate({ force: true });
    } else if (res.errorCode === "AUTH_REQUIRED") {
      setWatchLinkFeedback({
        kind: "error",
        errorCode: res.errorCode,
        text: tx("Inicia sesión para vincular tu reloj.", "Sign in to link your watch.")
      });
    } else if (res.errorCode === "EXPIRED") {
      setWatchLinkFeedback({
        kind: "error",
        errorCode: res.errorCode,
        text: tx(
          "Código expirado. Toca «Nuevo código» en tu reloj y escríbelo de nuevo.",
          "Code expired. Tap «New code» on your watch and enter it again."
        )
      });
    } else if (res.errorCode === "ALREADY_USED") {
      setWatchLinkFeedback({
        kind: "error",
        errorCode: res.errorCode,
        text: tx(
          "Este código ya fue usado. Genera uno nuevo en tu reloj.",
          "This code was already used. Generate a new one on your watch."
        )
      });
    } else if (res.errorCode === "NOT_FOUND") {
      setWatchLinkFeedback({
        kind: "error",
        errorCode: res.errorCode,
        text: tx(
          "Código no encontrado. Verifica los 3 dígitos en tu reloj.",
          "Code not found. Verify the 3 digits on your watch."
        )
      });
    } else {
      setWatchLinkFeedback({
        kind: "error",
        errorCode: res.errorCode || "NETWORK_ERROR",
        text: tx(
          "No se pudo conectar. Revisa tu conexión a internet y reintenta.",
          "Could not connect. Check your internet connection and retry."
        )
      });
    }
  };

  const handleApproveWatchCodeSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await submitWatchCode(watchCodeInput);
  };

  const handleRetryWatchCode = () => {
    if (
      watchLinkFeedback.errorCode === "EXPIRED" ||
      watchLinkFeedback.errorCode === "ALREADY_USED" ||
      watchCodeInput.length !== 3
    ) {
      setWatchCodeInput("");
      lastAutoSubmittedCodeRef.current = "";
      setWatchLinkFeedback({ kind: "idle", text: "" });
      watchCodeInputRef.current?.focus();
      return;
    }
    lastAutoSubmittedCodeRef.current = watchCodeInput;
    submitWatchCode(watchCodeInput);
  };

  const nowMs = evalNowMs;
  const hasNativeWatchConnected =
    watchConnStatus.bridgeReady &&
    ((watchConnStatus.connectedNodesCount > 0 &&
      (watchConnStatus.watchAppInstalledCount ?? 0) > 0) ||
      (watchConnStatus.lastPongAt > 0 && nowMs - watchConnStatus.lastPongAt <= 3 * 60 * 1000) ||
      (watchConnStatus.lastMessageAt > 0 &&
        nowMs - watchConnStatus.lastMessageAt <= 3 * 60 * 1000));
  const hasCloudWatchConnected =
    cloudStatus.watchLinked &&
    cloudStatus.lastWatchSeenAt > 0 &&
    Math.abs(nowMs - cloudStatus.lastWatchSeenAt) <= 5 * 60 * 1000;
  const isWatchReachable = hasNativeWatchConnected || hasCloudWatchConnected;

  const isConnected = status.state === "connected";
  const isWearConnected = isConnected && status.source === "wear_os" && status.currentBpm >= 30;
  const isBleStrapConnected = isConnected && status.source === "ble";
  const isScanning = status.state === "scanning";
  const isWatchWarmingUp =
    !isWearConnected && status.source === "wear_os" && status.state === "connecting";
  const isExplicitConnecting = status.state === "connecting" && status.source !== "wear_os";
  const isReconnecting = status.state === "reconnecting";
  const isConnecting = isExplicitConnecting || isReconnecting;
  const isWatchSyncInFlight = isSyncingWatch;

  const bleStrapDevices = status.discoveredDevices.filter(
    (dev) => !isLikelyCompanionSmartwatch(dev)
  );

  const statusBadgeText = isConnected
    ? tx("EN VIVO", "LIVE")
    : isWatchWarmingUp
    ? tx("MIDIENDO PULSO", "MEASURING PULSE")
    : isConnecting || isWatchSyncInFlight
    ? tx("CONECTANDO", "CONNECTING")
    : isScanning
    ? t("bleHrScanning")
    : tx("EN ESPERA", "STANDBY");

  // Concise 1-line status indicator for Hero Pulse card (zero clutter, zero truncation)
  const diagnostic = (() => {
    if (!status.supported && tappedUnsupported) {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Activa el Bluetooth", "Turn on Bluetooth")
      };
    }
    if (isWearConnected || (isBleStrapConnected && status.currentBpm >= 30)) {
      return {
        dotColor: "bg-[#00C853]",
        text: tx("En vivo", "Live")
      };
    }
    if (status.contactDetected === false) {
      return {
        dotColor: "bg-[#FFE500]",
        text: tx("Ajusta sobre la piel", "Adjust against skin")
      };
    }
    if (isWatchWarmingUp) {
      return {
        dotColor: "bg-[#00A8F3]",
        text: tx("Midiendo pulso", "Measuring pulse")
      };
    }
    if (status.errorCode === "WEAR_APP_REQUIRED") {
      return {
        dotColor: "bg-[#FFE500]",
        text: tx("Abre la app en tu reloj", "Open app on your watch")
      };
    }
    if (status.errorCode === "CONNECT_FAILED") {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Error al conectar sensor", "Sensor connection failed")
      };
    }
    if (status.errorCode === "NATIVE_SCAN_FAILED") {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Error al buscar Bluetooth", "Bluetooth scan failed")
      };
    }
    if (status.errorCode === "BLE_UNSUPPORTED") {
      return {
        dotColor: "bg-[#FFE500]",
        text: tx("Bluetooth no disponible", "Bluetooth unavailable")
      };
    }
    if (status.errorCode === "WEAR_HR_PERMISSION_DENIED") {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Permite pulso en reloj", "Allow pulse on watch")
      };
    }
    if (status.errorCode === "WEAR_HR_NO_SENSOR") {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Sin sensor disponible", "No sensor available")
      };
    }
    if (status.errorCode === "PERMISSION_DENIED") {
      return {
        dotColor: "bg-[#FF1E1E]",
        text: tx("Permite Bluetooth", "Allow Bluetooth")
      };
    }
    if (status.errorCode === "LOCATION_SERVICES_OFF") {
      return {
        dotColor: "bg-[#FFE500]",
        text: tx("Activa Ubicación", "Turn on Location")
      };
    }
    if (status.errorCode === "HR_BROADCAST_NOT_ENABLED") {
      return {
        dotColor: "bg-[#FFE500]",
        text: tx("Activa transmitir pulso", "Enable HR broadcast")
      };
    }
    if (isScanning) {
      return {
        dotColor: "bg-[#00A8F3]",
        text: t("bleHrScanning")
      };
    }
    if (isWatchSyncInFlight || isConnecting) {
      return {
        dotColor: "bg-[#00A8F3]",
        text: tx("Sincronizando", "Syncing")
      };
    }
    if (isWatchReachable) {
      return {
        dotColor: "bg-[#00A8F3]",
        text: tx("Reloj vinculado", "Watch linked")
      };
    }
    return {
      dotColor: "bg-[#00A8F3]",
      text: tx("En espera", "Standby")
    };
  })();

  const handleScanOrPairClick = () => {
    if (!status.supported) {
      setTappedUnsupported(true);
      return;
    }
    startBleHeartRateScanOrRequest();
  };

  const actionableBleError: {
    message: string;
    retryLabel: string;
    retryAction: "sync" | "connect" | "scan" | "focus_watch";
  } | null = (() => {
    if (isConnected) return null;
    if (status.errorCode === "WEAR_APP_REQUIRED") {
      return {
        message: tx(
          "Abre la app ARCHERY 101010 en tu reloj inteligente para recibir pulso en vivo.",
          "Open the ARCHERY 101010 app on your smartwatch to receive live pulse."
        ),
        retryLabel: tx("Reintentar", "Retry"),
        retryAction: "sync"
      };
    }
    if (status.errorCode === "CONNECT_FAILED") {
      return {
        message: tx(
          "No se pudo conectar al sensor. Acércalo al teléfono y reintenta.",
          "Could not connect to the sensor. Bring it closer to your phone and retry."
        ),
        retryLabel: tx("Reintentar", "Retry"),
        retryAction: "connect"
      };
    }
    if (status.errorCode === "NATIVE_SCAN_FAILED") {
      return {
        message: tx(
          "Error al buscar sensores Bluetooth. Enciende el Bluetooth y reintenta.",
          "Bluetooth scan failed. Turn on Bluetooth and try again."
        ),
        retryLabel: tx("Reintentar", "Retry"),
        retryAction: "scan"
      };
    }
    if (status.errorCode === "BLE_UNSUPPORTED" || (!status.supported && tappedUnsupported)) {
      return {
        message: tx(
          "Bluetooth directo no está disponible aquí. Usa la app de Android o vincula tu reloj con los 3 dígitos.",
          "Direct Bluetooth is not available here. Use the Android app or link your watch with the 3-digit code."
        ),
        retryLabel: tx("Usar código", "Use code"),
        retryAction: "focus_watch"
      };
    }
    return null;
  })();

  const handleActionableBleRetry = () => {
    if (!actionableBleError) return;
    if (actionableBleError.retryAction === "sync") {
      handleSyncWatchPulseClick();
    } else if (actionableBleError.retryAction === "connect") {
      if (status.deviceId && status.source === "ble") {
        connectBleHeartRateDevice(status.deviceId, status.deviceName);
      } else {
        handleScanOrPairClick();
      }
    } else if (actionableBleError.retryAction === "scan") {
      handleScanOrPairClick();
    } else {
      setTappedUnsupported(false);
      watchCodeInputRef.current?.focus();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as any)}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100vw-16px)] max-w-[412px] max-h-[94dvh] p-0 bg-transparent border-0 text-white font-sans overflow-y-auto overscroll-contain outline-none open:block"
    >
      <div
        dir={isEs ? "ltr" : undefined}
        className="w-full bg-[#06080C] border border-white/[0.12] rounded-[28px] p-4 sm:p-5 flex flex-col gap-3.5 relative select-none font-sans"
      >
        {/* Top 101010 tricolor line */}
        <div
          className="absolute top-0 left-12 right-12 h-[2px]"
          style={{
            background:
              "linear-gradient(90deg, transparent, #00A8F3 25%, #FF1E1E 50%, #FFE500 75%, transparent)"
          }}
        />

        {/* Single-Line Brand Header */}
        <div className="w-full flex items-center justify-between gap-2">
          <div dir="ltr" className="flex items-center gap-2.5 min-w-0">
            <img
              src="/images/brand_logo_header.png"
              srcSet="/images/brand_logo_header.png 1x, /images/brand_logo_full.png 2x"
              alt="ARCHERY 101010"
              className="h-[13.5px] sm:h-[14px] w-auto object-contain shrink-0 select-none pointer-events-none [image-rendering:-webkit-optimize-contrast]"
              draggable={false}
            />
            <span
              className={`inline-flex items-center gap-1.5 rounded-full min-h-[26px] px-2.5 py-0.5 border text-[10.5px] font-bold tracking-[0.06em] uppercase leading-tight tabular-nums ${
                isConnected
                  ? "bg-[#051810] border-[#00C853]/65 text-white"
                  : "bg-[#0B0F17] border-[#00A8F3]/45 text-white"
              }`}
            >
              <span
                className={`w-[6px] h-[6px] rounded-full shrink-0 ${
                  isConnected ? "bg-[#00C853]" : "bg-[#00A8F3]"
                }`}
              />
              <span>{isConnected ? statusBadgeText : tx("PULSO", "PULSE")}</span>
            </span>
          </div>

          <button
            type="button"
            onClick={handleCloseClick}
            aria-label={tx("Cerrar sensor de pulso", "Close heart rate sensor")}
            className="min-w-[38px] min-h-[38px] w-[38px] h-[38px] rounded-full bg-[#0E121B] border border-white/[0.12] text-white flex items-center justify-center hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        {/* Hero Pulse Readout Card */}
        <div className="bg-[#0A0D14] border border-white/[0.10] rounded-[22px] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2
              id={titleId}
              className="text-[11.5px] font-extrabold tracking-[0.08em] uppercase text-white leading-tight"
            >
              {t("cardHeartRate")}
            </h2>
            <div
              role="status"
              className="inline-flex items-center gap-1.5 min-w-0"
            >
              <span className={`w-[6px] h-[6px] rounded-full shrink-0 ${diagnostic.dotColor}`} />
              <span className="text-[12px] font-semibold text-white leading-tight break-words">
                {status.deviceName && isConnected ? status.deviceName : diagnostic.text}
              </span>
              {typeof status.batteryPct === "number" && (
                <span className="text-[11px] font-bold text-white bg-[#121621] border border-white/[0.14] px-1.5 py-0.5 rounded-md tabular-nums shrink-0">
                  {status.batteryPct}%
                </span>
              )}
            </div>
          </div>

          <div
            className={`grid ${
              isEs ? "grid-cols-[1.15fr_1fr_1fr]" : "grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]"
            } gap-2.5 items-center`}
          >
            <div dir="ltr" className="flex items-baseline gap-2 pl-0.5">
              <span className="font-sans text-[42px] font-extrabold leading-none tracking-[0.04em] text-white tabular-nums">
                {isConnected && status.currentBpm >= 30 ? status.currentBpm : "--"}
              </span>
              <span className="text-[13px] font-extrabold uppercase tracking-[0.06em] text-[#FF1E1E]">
                BPM
              </span>
            </div>

            <div className="bg-[#06080C] border border-white/[0.10] rounded-2xl px-2 py-2.5 text-center flex flex-col justify-center gap-0.5 min-h-[58px] min-w-0">
              <span className="text-[10px] font-bold tracking-[0.07em] uppercase text-white leading-tight break-words block">
                {isEs ? tx("PROMEDIO", "AVERAGE") : t("cardAverage")}
              </span>
              <span className="text-[18px] font-extrabold tracking-[0.04em] text-white tabular-nums leading-tight block">
                {status.avgHeartRateBpm >= 30 ? status.avgHeartRateBpm : "--"}
              </span>
            </div>

            <div className="bg-[#06080C] border border-white/[0.10] rounded-2xl px-2 py-2.5 text-center flex flex-col justify-center gap-0.5 min-h-[58px] min-w-0">
              <span className="text-[10px] font-bold tracking-[0.07em] uppercase text-white leading-tight break-words block">
                {tx("MÁXIMO", "PEAK")}
              </span>
              <span className="text-[18px] font-extrabold tracking-[0.04em] text-[#FFE500] tabular-nums leading-tight block">
                {status.maxHeartRateBpm >= 30 ? status.maxHeartRateBpm : "--"}
              </span>
            </div>
          </div>
        </div>

        {/* Option 1: Smartwatch Card */}
        <div className="bg-[#0A0D14] border border-white/[0.10] rounded-[22px] p-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-[42px] h-[42px] rounded-[14px] bg-[#07121E] border border-[#00A8F3]/40 flex items-center justify-center shrink-0">
                <Watch size={20} className="text-[#00A8F3]" aria-hidden="true" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[16px] font-bold text-white leading-tight break-words">
                  {tx("Reloj Inteligente", "Smartwatch")}
                </span>
                <span
                  className={`text-[12.5px] font-medium leading-tight break-words mt-0.5 tabular-nums ${
                    isWearConnected
                      ? "text-[#00C853]"
                      : isWatchReachable
                      ? "text-[#00A8F3]"
                      : "text-[#CBD5E1]"
                  }`}
                >
                  {isWearConnected
                    ? `${tx("● En vivo", "● Live")} · ${status.currentBpm} BPM`
                    : hasNativeWatchConnected && isWatchWarmingUp
                    ? tx("Midiendo en muñeca", "Measuring on wrist")
                    : isWatchReachable
                    ? tx("Conectado", "Connected")
                    : tx("Sensor de muñeca", "Wrist sensor")}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={isWatchSyncInFlight}
              onClick={handleSyncWatchPulseClick}
              className={`min-h-[40px] px-3.5 rounded-[13px] font-extrabold text-[12px] uppercase tracking-[0.05em] shrink-0 cursor-pointer active:scale-95 transition disabled:opacity-65 ${
                isWearConnected
                  ? "bg-[#051810] border border-[#00C853]/65 text-white"
                  : "bg-[#00A8F3] hover:brightness-105 text-[#020305]"
              }`}
            >
              {isWearConnected
                ? tx("En vivo", "Live")
                : isWatchSyncInFlight
                ? tx("Sincronizando", "Syncing")
                : isWatchWarmingUp
                ? tx("Reintentar", "Retry")
                : tx("Sincronizar", "Sync")}
            </button>
          </div>

          {!isWearConnected && (
            <form
              onSubmit={handleApproveWatchCodeSubmit}
              className="bg-[#06080C] border border-white/[0.09] rounded-[16px] p-3 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.07em] text-white leading-tight">
                  {tx("Vincular con tu reloj", "Link your watch")}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#FFE500] bg-[#141206] border border-[#FFE500]/35 px-2 py-0.5 rounded-full shrink-0">
                  {tx("3 DÍGITOS", "3 DIGITS")}
                </span>
              </div>

              <p className="text-[12px] font-medium text-[#CBD5E1] leading-snug">
                {tx(
                  "Abre la app en tu reloj y escribe aquí los 3 dígitos que aparecen en pantalla.",
                  "Open the app on your watch and enter the 3 digits shown on screen."
                )}
              </p>

              <div className="flex items-center gap-2">
                <input
                  ref={watchCodeInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={watchCodeInput}
                  onChange={(e) => {
                    const next = e.target.value.replace(/\D/g, "").slice(0, 3);
                    setWatchCodeInput(next);
                    if (watchLinkFeedback.kind !== "idle") {
                      setWatchLinkFeedback({ kind: "idle", text: "" });
                    }
                    if (next.length < 3) {
                      lastAutoSubmittedCodeRef.current = "";
                    } else if (next.length === 3 && next !== lastAutoSubmittedCodeRef.current) {
                      lastAutoSubmittedCodeRef.current = next;
                      submitWatchCode(next);
                    }
                  }}
                  placeholder="000"
                  aria-label={tx("Escribe los 3 dígitos de tu reloj", "Enter the 3 digits from your watch")}
                  dir="ltr"
                  className="w-[108px] h-[44px] rounded-[13px] bg-[#0B0F17] border border-white/[0.16] focus:border-[#00A8F3] text-center font-sans text-[22px] font-extrabold tracking-[0.26em] text-[#FFE500] placeholder:text-white/25 tabular-nums outline-none transition shrink-0"
                />
                <button
                  type="submit"
                  disabled={watchCodeInput.length !== 3 || isApprovingWatchCode}
                  className="flex-1 min-h-[44px] px-3 rounded-[13px] bg-[#00A8F3] hover:brightness-105 text-[#020305] font-extrabold text-[12.5px] uppercase tracking-[0.06em] cursor-pointer active:scale-[0.98] transition disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isApprovingWatchCode
                    ? tx("Vinculando", "Linking")
                    : tx("Vincular", "Link Watch")}
                </button>
              </div>

              {watchLinkFeedback.kind !== "idle" &&
                (!isWatchReachable || watchLinkFeedback.kind === "error") && (
                <div
                  role={watchLinkFeedback.kind === "error" ? "alert" : "status"}
                  className={`rounded-[12px] px-2.5 py-2 border flex items-center justify-between gap-2 text-[11.5px] font-semibold leading-snug ${
                    watchLinkFeedback.kind === "sent"
                      ? "bg-[#061522] border-[#00A8F3]/40 text-white"
                      : "bg-[#151205] border-[#FFE500]/55 text-white"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-[6px] h-[6px] rounded-full shrink-0 ${
                        watchLinkFeedback.kind === "sent" ? "bg-[#00A8F3]" : "bg-[#FFE500]"
                      }`}
                    />
                    <span className="break-words leading-snug">{watchLinkFeedback.text}</span>
                  </div>
                  {watchLinkFeedback.kind === "error" && (
                    <button
                      type="button"
                      onClick={handleRetryWatchCode}
                      className="min-h-[32px] px-2.5 rounded-[8px] bg-white text-black text-[10.5px] font-black uppercase tracking-[0.04em] shrink-0 cursor-pointer active:scale-95 transition"
                    >
                      {tx("Reintentar", "Retry")}
                    </button>
                  )}
                </div>
              )}

              {cloudStatus.pairingCode && (
                <details className="pt-2 border-t border-white/[0.07] group">
                  <summary className="list-none [&::-webkit-details-marker]:hidden flex items-center justify-between gap-2 text-[11.5px] font-bold text-[#CBD5E1] hover:text-white cursor-pointer select-none py-0.5">
                    <span>{tx("¿Vincular desde el reloj?", "Linking from your watch?")}</span>
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className="shrink-0 text-white/80 transition-transform duration-200 group-open:rotate-180"
                    />
                  </summary>
                  <div className="mt-2 bg-[#0B0F17] border border-white/[0.10] rounded-[12px] px-3 py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px] font-semibold text-[#CBD5E1] leading-tight">
                        {tx("Código del celular:", "Phone code:")}
                      </span>
                      <span
                        dir="ltr"
                        className="text-[15px] font-extrabold tracking-[0.18em] text-white tabular-nums leading-none"
                      >
                        {cloudStatus.pairingCode}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isWatchSyncInFlight}
                      onClick={handleRefreshPairingCodeClick}
                      className="min-h-[34px] px-2.5 rounded-[9px] bg-[#141925] border border-white/[0.18] text-white text-[10.5px] font-bold uppercase tracking-[0.05em] inline-flex items-center gap-1 shrink-0 cursor-pointer hover:bg-white/10 transition disabled:opacity-60"
                    >
                      <RotateCcw size={11} aria-hidden="true" />
                      <span>{tx("Nuevo", "New")}</span>
                    </button>
                  </div>
                </details>
              )}
            </form>
          )}

          {(isWatchReachable || cloudStatus.watchLinked || isWearConnected) && (
            <button
              type="button"
              disabled={isUnlinkingWatch}
              onClick={handleUnlinkWatchClick}
              className="w-full min-h-[42px] px-3.5 rounded-[13px] bg-[#0E121B] hover:bg-[#171D2B] border border-white/50 text-white font-extrabold text-[12px] uppercase tracking-[0.05em] inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-55"
            >
              <Unlink size={14} aria-hidden="true" />
              <span>
                {isUnlinkingWatch
                  ? tx("Desvinculando", "Unlinking")
                  : tx("Desvincular reloj", "Unlink watch")}
              </span>
            </button>
          )}
        </div>

        {actionableBleError && (
          <div
            role="alert"
            className="bg-[#151205] border border-[#FFE500]/60 rounded-[16px] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
          >
            <span className="text-[12px] font-bold text-white leading-snug break-words min-w-0">
              {actionableBleError.message}
            </span>
            <button
              type="button"
              onClick={handleActionableBleRetry}
              className="min-h-[36px] px-3 rounded-[10px] bg-white text-black text-[11px] font-black uppercase tracking-[0.05em] shrink-0 cursor-pointer active:scale-95 transition"
            >
              {actionableBleError.retryLabel}
            </button>
          </div>
        )}

        {/* Option 2: Bluetooth Card */}
        <div className="bg-[#0A0D14] border border-white/[0.10] rounded-[22px] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-[42px] h-[42px] rounded-[14px] bg-[#0E121B] border border-white/[0.14] flex items-center justify-center shrink-0">
                <Activity size={20} className="text-white" aria-hidden="true" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[16px] font-bold text-white leading-tight break-words">
                  Bluetooth
                </span>
                <span
                  className={`text-[12.5px] font-medium leading-tight break-words mt-0.5 ${
                    isBleStrapConnected && status.deviceName ? "text-[#00C853]" : "text-[#CBD5E1]"
                  }`}
                >
                  {isBleStrapConnected && status.deviceName
                    ? status.deviceName
                    : tx("Banda de pecho o brazalete", "Chest strap or armband")}
                </span>
              </div>
            </div>

            {isBleStrapConnected ? (
              <button
                type="button"
                onClick={() => disconnectBleHeartRateDevice(true)}
                className="min-h-[40px] px-3.5 rounded-[13px] bg-[#180709] border border-[#FF1E1E]/65 text-white font-extrabold text-[12px] uppercase tracking-[0.05em] shrink-0 cursor-pointer active:scale-95 transition"
              >
                {t("bleHrDisconnect")}
              </button>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                {Boolean(status.deviceId) &&
                  status.source === "ble" &&
                  (isReconnecting || isExplicitConnecting) && (
                    <button
                      type="button"
                      onClick={() => disconnectBleHeartRateDevice(true)}
                      className="min-h-[40px] px-3 rounded-[13px] bg-[#180709] border border-[#FF1E1E]/65 text-white font-extrabold text-[11.5px] uppercase tracking-[0.04em] cursor-pointer active:scale-95 transition"
                    >
                      {tx("Olvidar", "Forget")}
                    </button>
                  )}
                <button
                  type="button"
                  disabled={isExplicitConnecting || isScanning}
                  onClick={handleScanOrPairClick}
                  className="min-h-[40px] px-4 rounded-[13px] bg-[#121722] border border-white/[0.16] hover:border-[#00A8F3]/55 text-white font-extrabold text-[12px] uppercase tracking-[0.05em] cursor-pointer active:scale-95 transition disabled:opacity-60"
                >
                  {isScanning ? t("bleHrScanning") : tx("Buscar", "Scan")}
                </button>
              </div>
            )}
          </div>

          {!isBleStrapConnected && bleStrapDevices.length > 0 && (
            <div className="flex flex-col gap-2 max-h-[156px] overflow-y-auto pt-0.5 pr-0.5">
              {bleStrapDevices.map((dev) => {
                const isThisConnecting = isConnecting && status.deviceId === dev.id;
                return (
                  <div
                    key={dev.id}
                    className="bg-[#06080C] border border-white/[0.10] rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="text-[14.5px] font-bold text-white break-words leading-tight">
                        {dev.name}
                      </span>
                      <span
                        className={`text-[11px] font-bold uppercase tracking-wider mt-0.5 ${
                          dev.hasHrService ? "text-[#00C853]" : "text-[#94A3B8]"
                        }`}
                      >
                        {dev.hasHrService ? tx("● PULSO ACTIVO", "● HR READY") : "BLUETOOTH LE"}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={isThisConnecting}
                      onClick={() => connectBleHeartRateDevice(dev.id, dev.name)}
                      className="min-h-[36px] px-3 rounded-xl bg-[#141925] border border-white/[0.16] hover:border-[#00A8F3]/60 text-white font-bold text-[12px] uppercase tracking-wider shrink-0 cursor-pointer active:scale-95 transition disabled:opacity-60"
                    >
                      {isThisConnecting ? tx("Conectando", "Connecting") : t("bleHrConnect")}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {isWearConnected && (
          <div className="flex items-center gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={() => disconnectBleHeartRateDevice(true)}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#180709] border border-[#FF1E1E]/65 text-white font-bold text-[13.5px] uppercase tracking-wider cursor-pointer active:scale-[0.99] transition"
            >
              {t("bleHrDisconnect")}
            </button>
            <button
              type="button"
              onClick={handleCloseClick}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#00A8F3] hover:brightness-105 text-[#020305] font-extrabold text-[14px] uppercase tracking-wider cursor-pointer active:scale-[0.99] transition"
            >
              {tx("Listo", "Done")}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
