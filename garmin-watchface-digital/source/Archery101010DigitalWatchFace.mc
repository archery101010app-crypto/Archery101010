using Toybox.Application;
using Toybox.Application.Properties;
using Toybox.Activity;
using Toybox.ActivityMonitor;
using Toybox.Graphics;
using Toybox.Lang;
using Toybox.Math;
using Toybox.System;
using Toybox.Time;
using Toybox.Time.Gregorian;
using Toybox.WatchUi;

class Archery101010DigitalWatchFaceApp extends Application.AppBase {
    private var mView as Archery101010DigitalWatchFaceView?;

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        mView = new Archery101010DigitalWatchFaceView();
        return [mView];
    }

    function onSettingsChanged() as Void {
        if (mView != null) {
            mView.loadSettings();
            WatchUi.requestUpdate();
        }
    }
}

class Archery101010DigitalWatchFaceView extends WatchUi.WatchFace {
    private var mLogo as WatchUi.BitmapResource or Graphics.BitmapReference or Null = null;
    private var mThemeId as Lang.Number = 0;
    private var mShowSeconds as Lang.Boolean = true;
    private var mIsSleeping as Lang.Boolean = false;

    function initialize() {
        WatchFace.initialize();
        loadSettings();
    }

    function onLayout(dc as Graphics.Dc) as Void {
        try {
            mLogo = WatchUi.loadResource(Rez.Drawables.Logo101010);
        } catch (ex) {
            mLogo = null;
        }
    }

    function onExitSleep() as Void {
        mIsSleeping = false;
        WatchUi.requestUpdate();
    }

    function onEnterSleep() as Void {
        mIsSleeping = true;
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function loadSettings() as Void {
        try {
            var t = Properties.getValue("ThemeId");
            if (t != null) {
                if (t instanceof Lang.Number) {
                    mThemeId = t;
                } else {
                    var parsedT = t.toNumber();
                    if (parsedT != null) {
                        mThemeId = parsedT;
                    }
                }
            }
            var s = Properties.getValue("ShowSeconds");
            if (s != null) {
                if (s instanceof Lang.Boolean) {
                    mShowSeconds = s;
                } else if (s instanceof Lang.Number) {
                    mShowSeconds = (s != 0);
                }
            }
        } catch (ex) {
            mThemeId = 0;
            mShowSeconds = true;
        }
        if (mThemeId < 0 || mThemeId > 3) {
            mThemeId = 0;
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var cy = h / 2;
        var r = ((w < h) ? w : h) / 2;

        // Pure matte OLED black canvas
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        var clock = System.getClockTime();
        var hr24 = clock.hour;
        var minVal = clock.min;
        var secVal = clock.sec;
        var dispHour = hr24;
        var devSettings = System.getDeviceSettings();
        if (devSettings != null && !devSettings.is24Hour) {
            dispHour = hr24 % 12;
            if (dispHour == 0) {
                dispHour = 12;
            }
        }
        var hStr = dispHour.format("%02d");
        var mStr = minVal.format("%02d");
        var sStr = secVal.format("%02d");
        var showSec = (!mIsSleeping && mShowSeconds);

        var hrVal = readHeartRate();
        var batPct = readBatteryPct();
        var stepsVal = readStepsCount();
        var stepsStr = formatStepsShort(stepsVal);
        var dateStr = readShortDate();

        if (mThemeId == 0) {
            drawThemeTensionArc(dc, cx, cy, r, hStr, mStr, sStr, showSec);
            drawTensionTelemetry(dc, cx, cy, r, hrVal, batPct, stepsStr, dateStr);
        } else if (mThemeId == 1) {
            drawThemeScopeHud(dc, cx, cy, r, secVal, showSec);
            drawScopeHudContent(dc, cx, cy, r, hStr, mStr, sStr, showSec);
            drawScopeHudTelemetry(dc, cx, cy, r, hrVal, batPct, stepsStr, dateStr);
        } else if (mThemeId == 2) {
            drawThemeSplitTarget(dc, cx, cy, r, w, h);
            drawSplitContent(dc, cx, cy, r, hStr, mStr, sStr, showSec);
            drawSplitTelemetry(dc, cx, cy, r, hrVal, batPct, stepsStr, dateStr);
        } else {
            drawThemeKineticPulse(dc, cx, cy, r, secVal, showSec);
            drawKineticContent(dc, cx, cy, r, hStr, mStr, sStr, showSec);
            drawKineticTelemetry(dc, cx, cy, r, hrVal, batPct, stepsStr, dateStr);
        }
    }

    // =========================================================================
    // THEME 0: 01 · ARCO DE TENSIÓN XL
    // Stacked XL digital time + tricolor perimeter arcs (Battery, HR, Steps)
    // =========================================================================
    private function drawThemeTensionArc(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hStr as Lang.String,
        mStr as Lang.String,
        sStr as Lang.String,
        showSec as Lang.Boolean
    ) as Void {
        var rArc = (r * 91) / 100;
        var arcPen = (r >= 175) ? 9 : ((r >= 130) ? 7 : 5);
        var batPct = readBatteryPct();
        var hrVal = readHeartRate();
        var stepsVal = readStepsCount();

        // Subtle inner dashed-style ring + faint horizontal axis
        dc.setPenWidth(1);
        dc.setColor(0x161B24, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (r * 78) / 100);
        dc.drawLine(cx - (r * 45) / 100, cy, cx + (r * 45) / 100, cy);

        // Background track ring
        dc.setPenWidth(arcPen);
        dc.setColor(0x121720, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, rArc);

        // Left Cyan Arc (Battery 0..100%: 225 -> 135 CLOCKWISE)
        dc.setColor(0x102233, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_CLOCKWISE, 225, 135);
        var batSpan = (batPct * 90) / 100;
        if (batSpan < 3) { batSpan = 3; }
        if (batSpan > 90) { batSpan = 90; }
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_CLOCKWISE, 225, 225 - batSpan);

        // Right Red Arc (Heart Rate 45..185 BPM: 315 -> 45 COUNTER_CLOCKWISE)
        dc.setColor(0x281014, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_COUNTER_CLOCKWISE, 315, 45);
        var hrFrac = 55;
        if (hrVal > 0) {
            hrFrac = ((hrVal - 40) * 100) / 145;
            if (hrFrac < 8) { hrFrac = 8; }
            if (hrFrac > 100) { hrFrac = 100; }
        }
        var hrSpan = (hrFrac * 90) / 100;
        var hrEnd = (315 + hrSpan) % 360;
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_COUNTER_CLOCKWISE, 315, hrEnd);

        // Bottom Gold Arc (Steps 0..10000: 240 -> 300 COUNTER_CLOCKWISE)
        var botPen = (arcPen > 6) ? (arcPen - 2) : (arcPen - 1);
        dc.setPenWidth(botPen);
        dc.setColor(0x282307, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_COUNTER_CLOCKWISE, 240, 300);
        var stFrac = (stepsVal * 100) / 10000;
        if (stFrac < 6) { stFrac = 6; }
        if (stFrac > 100) { stFrac = 100; }
        var stSpan = (stFrac * 60) / 100;
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawArc(cx, cy, rArc, Graphics.ARC_COUNTER_CLOCKWISE, 240, 240 + stSpan);
        dc.setPenWidth(1);

        // Top official 101010 logo pill
        drawLogoPillAt(dc, cx, cy - (r * 72) / 100, r, true);

        // Stacked XL Hours (White) + Minutes (Gold) + optional Cyan Seconds
        var bigFont = pickBigNumberFont(dc, r, 60);
        var bigH = dc.getFontHeight(bigFont);
        var stepY = (bigH * 82) / 100;
        var yHour = cy - (stepY / 2) + (r * 2) / 100;
        var yMin = yHour + stepY;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, yHour, bigFont, hStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, yMin, bigFont, mStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        if (showSec) {
            var mW = dc.getTextWidthInPixels(mStr, bigFont);
            var secFont = (r >= 175) ? Graphics.FONT_SMALL : Graphics.FONT_XTINY;
            var secX = cx + (mW / 2) + ((r >= 175) ? 6 : 3);
            var secY = yMin + (bigH * 18) / 100;
            dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
            dc.drawText(secX, secY, secFont, ":" + sStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    private function drawTensionTelemetry(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        batPct as Lang.Number,
        stepsStr as Lang.String,
        dateStr as Lang.String
    ) as Void {
        var microF = Graphics.FONT_XTINY;
        var fH = dc.getFontHeight(microF);

        // Date above stacked hours
        var dateY = cy - (r * 52) / 100;
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, dateY, microF, dateStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Left side: Battery % + BAT
        var sideOffset = (r * 68) / 100;
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - sideOffset, cy - (fH / 2), microF, batPct.toString() + "%", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - sideOffset, cy + (fH / 2), microF, "BAT", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Right side: HR + BPM
        var hrStr = (hrVal > 0) ? hrVal.toString() : "--";
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + sideOffset, cy - (fH / 2), microF, hrStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + sideOffset, cy + (fH / 2), microF, "BPM", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Bottom Steps readout above gold arc
        var botY = cy + (r * 74) / 100;
        var valPart = stepsStr;
        var lblPart = " PASOS";
        var w1 = dc.getTextWidthInPixels(valPart, microF);
        var w2 = dc.getTextWidthInPixels(lblPart, microF);
        var startX = cx - ((w1 + w2) / 2);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(startX, botY, microF, valPart, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xE2E8F0, Graphics.COLOR_TRANSPARENT);
        dc.drawText(startX + w1, botY, microF, lblPart, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // =========================================================================
    // THEME 1: 02 · MIRA DE PRECISIÓN HUD
    // Archery scope ring, red fiber-optic sight pin, green bubble level & HUD
    // =========================================================================
    private function drawThemeScopeHud(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        secVal as Lang.Number,
        showSec as Lang.Boolean
    ) as Void {
        // Outer 60 scope ticks
        var rOut = (r * 95) / 100;
        for (var i = 0; i < 60; i++) {
            var rad = ((i * 6 - 90) * Math.PI) / 180.0;
            var isCard = (i % 15 == 0);
            var isHour = (i % 5 == 0);
            var rIn = isCard ? ((r * 86) / 100) : (isHour ? ((r * 89) / 100) : ((r * 92) / 100));
            var penW = isCard ? ((r >= 170) ? 3 : 2) : (isHour ? 2 : 1);
            var col = isCard ? 0x00A8F3 : (isHour ? 0x64748B : 0x242D3B);
            dc.setPenWidth(penW);
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            var x1 = cx + (Math.cos(rad) * rIn).toNumber();
            var y1 = cy + (Math.sin(rad) * rIn).toNumber();
            var x2 = cx + (Math.cos(rad) * rOut).toNumber();
            var y2 = cy + (Math.sin(rad) * rOut).toNumber();
            dc.drawLine(x1, y1, x2, y2);
        }

        // Scope housing circle
        var rScope = (r * 60) / 100;
        var rInner = (r * 56) / 100;
        var rSec = (r * 66) / 100;

        dc.setColor(0x070B12, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, rScope);
        dc.setPenWidth((r >= 170) ? 5 : 3);
        dc.setColor(0x1E293B, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, rScope);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, rInner);

        // Seconds progress arc around scope
        dc.setPenWidth((r >= 170) ? 3 : 2);
        dc.setColor(0x161D28, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, rSec);
        if (showSec && secVal > 0) {
            var endDeg = 90 - (secVal * 6);
            if (endDeg < 0) { endDeg += 360; }
            dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
            dc.drawArc(cx, cy, rSec, Graphics.ARC_CLOCKWISE, 90, endDeg);
        }

        // Scope outer crosshairs
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(cx - (r * 88) / 100, cy, cx - rScope - 2, cy);
        dc.drawLine(cx + rScope + 2, cy, cx + (r * 88) / 100, cy);
        dc.drawLine(cx, cy - (r * 84) / 100, cx, cy - rScope - 2);
        dc.drawLine(cx, cy + rScope + 2, cx, cy + (r * 84) / 100);

        // Fiber-optic red sight pin on left inside scope
        var pinStart = cx - rInner + 2;
        var pinTip = cx - (r * 45) / 100;
        dc.setPenWidth((r >= 170) ? 3 : 2);
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(pinStart, cy, pinTip, cy);
        dc.fillCircle(pinTip, cy, (r >= 170) ? 5 : 3);

        // Green bubble level bar inside bottom of scope
        var bubW = (r * 36) / 100;
        var bubH = (r >= 170) ? 12 : 8;
        var bubX = cx - (bubW / 2);
        var bubY = cy + (r * 36) / 100;
        dc.setColor(0x0D1712, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(bubX, bubY, bubW, bubH, bubH / 2);
        dc.setPenWidth(1);
        dc.setColor(0x22C55E, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(bubX, bubY, bubW, bubH, bubH / 2);
        var pillW = (bubW * 24) / 100;
        dc.fillRoundedRectangle(cx - (pillW / 2), bubY + 2, pillW, bubH - 4, (bubH - 4) / 2);

        // Top logo pill
        drawLogoPillAt(dc, cx, cy - (r * 74) / 100, r, true);
    }

    private function drawScopeHudContent(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hStr as Lang.String,
        mStr as Lang.String,
        sStr as Lang.String,
        showSec as Lang.Boolean
    ) as Void {
        var maxTimeW = (r * 92) / 100;
        var tFont = pickHorizontalTimeFont(dc, hStr + ":" + mStr, maxTimeW);
        var wH = dc.getTextWidthInPixels(hStr, tFont);
        var wC = dc.getTextWidthInPixels(":", tFont);
        var wM = dc.getTextWidthInPixels(mStr, tFont);
        var totW = wH + wC + wM;
        var x0 = cx - (totW / 2);
        var yTime = cy - (r * 2) / 100;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0, yTime, tFont, hStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH, yTime, tFont, ":", Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH + wC, yTime, tFont, mStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);

        var microF = Graphics.FONT_XTINY;
        var subY = cy + (r * 22) / 100;
        if (showSec) {
            var p1 = sStr + "S · ";
            var p2 = "NIVEL OK";
            var pw1 = dc.getTextWidthInPixels(p1, microF);
            var pw2 = dc.getTextWidthInPixels(p2, microF);
            var sx = cx - ((pw1 + pw2) / 2);
            dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
            dc.drawText(sx, subY, microF, p1, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
            dc.setColor(0x22C55E, Graphics.COLOR_TRANSPARENT);
            dc.drawText(sx + pw1, subY, microF, p2, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        } else {
            dc.setColor(0x22C55E, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, subY, microF, "NIVEL OK", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    private function drawScopeHudTelemetry(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        batPct as Lang.Number,
        stepsStr as Lang.String,
        dateStr as Lang.String
    ) as Void {
        var microF = Graphics.FONT_XTINY;
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - (r * 28) / 100, microF, dateStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Bottom telemetry pill: HR | STEPS | BAT
        var botY = cy + (r * 76) / 100;
        drawCompactTriPill(dc, cx, botY, r, hrVal, stepsStr, batPct);
    }

    // =========================================================================
    // THEME 2: 03 · DIANA PARTIDA SPLIT
    // Upper-half Olympic 10-ring target + crisp equator + lower OLED XL time
    // =========================================================================
    private function drawThemeSplitTarget(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        w as Lang.Number,
        h as Lang.Number
    ) as Void {
        var tr = (r * 94) / 100;
        var ringPen = (r >= 170) ? 2 : 1;
        dc.setPenWidth(ringPen);

        // Full Olympic target centered at (cx, cy)
        dc.setColor(0xF1F3F6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        dc.drawCircle(cx, cy, (tr * 90) / 100);

        dc.setColor(0x13161C, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 80) / 100);
        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 70) / 100);

        dc.setColor(0x009FE3, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 60) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 60) / 100);
        dc.drawCircle(cx, cy, (tr * 50) / 100);

        dc.setColor(0xE31E24, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 40) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 40) / 100);
        dc.drawCircle(cx, cy, (tr * 30) / 100);

        dc.setColor(0xFFD400, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 20) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 20) / 100);
        dc.drawCircle(cx, cy, (tr * 10) / 100);

        // Cleanly mask lower half to pure OLED black
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.fillRectangle(0, cy, w, h - cy);

        // Crisp white equator horizon divider
        dc.setPenWidth((r >= 170) ? 3 : 2);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(cx - tr, cy, cx + tr, cy);

        // Bullseye gold-rimmed pin on horizon center
        var pinR = (r >= 170) ? 6 : 4;
        dc.setColor(0x030508, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, pinR);
        dc.setPenWidth(2);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, pinR);
        dc.setPenWidth(1);

        // Top 101010 logo pill inside upper half
        drawLogoPillAt(dc, cx, cy - (r * 68) / 100, r, true);
    }

    private function drawSplitContent(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hStr as Lang.String,
        mStr as Lang.String,
        sStr as Lang.String,
        showSec as Lang.Boolean
    ) as Void {
        var maxTimeW = (r * 135) / 100;
        var tFont = pickHorizontalTimeFont(dc, hStr + ":" + mStr, maxTimeW);
        var wH = dc.getTextWidthInPixels(hStr, tFont);
        var wC = dc.getTextWidthInPixels(":", tFont);
        var wM = dc.getTextWidthInPixels(mStr, tFont);
        var x0 = cx - ((wH + wC + wM) / 2);
        var yTime = cy + (r * 25) / 100;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0, yTime, tFont, hStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH, yTime, tFont, ":", Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH + wC, yTime, tFont, mStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);

        var microF = Graphics.FONT_XTINY;
        var dateLine = readShortDate();
        if (showSec) {
            dateLine = dateLine + " · " + sStr + "S";
        }
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + (r * 78) / 100, microF, dateLine, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawSplitTelemetry(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        batPct as Lang.Number,
        stepsStr as Lang.String,
        dateStr as Lang.String
    ) as Void {
        drawCompactTriPill(dc, cx, cy + (r * 58) / 100, r, hrVal, stepsStr, batPct);
    }

    // =========================================================================
    // THEME 3: 04 · PULSO CINÉTICO XL (SIN FLECHAS — APPROVED V2)
    // 60-second tricolor kinetic perimeter dots + matte OLED panel + tricolor bars
    // =========================================================================
    private function drawThemeKineticPulse(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        secVal as Lang.Number,
        showSec as Lang.Boolean
    ) as Void {
        // 60 kinetic perimeter dots
        var rDot = (r * 92) / 100;
        var bigDotR = (r >= 175) ? 4 : 3;
        var smDotR = (r >= 175) ? 2 : 1;
        for (var i = 0; i < 60; i++) {
            var rad = ((i * 6 - 90) * Math.PI) / 180.0;
            var dx = cx + (Math.cos(rad) * rDot).toNumber();
            var dy = cy + (Math.sin(rad) * rDot).toNumber();
            var isMajor = (i % 5 == 0);
            var lit = showSec ? (i <= secVal) : isMajor;
            var col = 0x222833;
            if (lit) {
                col = (i < 15) ? 0x00A8F3 : ((i < 30) ? 0xFF2E2E : 0xFFE500);
            }
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(dx, dy, isMajor ? bigDotR : smDotR);
        }

        // Subtle inner precision ring
        dc.setPenWidth(1);
        dc.setColor(0x181E29, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (r * 84) / 100);

        // Matte OLED central rounded panel (ZERO arrows)
        var panW = (r * 150) / 100;
        var panH = (r * 76) / 100;
        var panX = cx - (panW / 2);
        var panY = cy - (panH / 2);
        var panRad = (r >= 170) ? 22 : 14;
        dc.setColor(0x080C12, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(panX, panY, panW, panH, panRad);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x283244, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(panX, panY, panW, panH, panRad);

        // Crisp tricolor micro-accent bars top & bottom of panel
        var barW = (r * 14) / 100;
        var barGap = (r * 3) / 100;
        var barH = (r >= 170) ? 4 : 3;
        var startBarX = cx - ((barW * 3 + barGap * 2) / 2);
        var topBarY = panY - (barH / 2);
        var botBarY = panY + panH - (barH / 2);

        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(startBarX, topBarY, barW, barH);
        dc.fillRectangle(startBarX, botBarY, barW, barH);

        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(startBarX + barW + barGap, topBarY, barW, barH);
        dc.fillRectangle(startBarX + barW + barGap, botBarY, barW, barH);

        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.fillRectangle(startBarX + (barW + barGap) * 2, topBarY, barW, barH);
        dc.fillRectangle(startBarX + (barW + barGap) * 2, botBarY, barW, barH);
        dc.setPenWidth(1);

        // Top official 101010 logo pill
        drawLogoPillAt(dc, cx, cy - (r * 64) / 100, r, true);
    }

    private function drawKineticContent(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hStr as Lang.String,
        mStr as Lang.String,
        sStr as Lang.String,
        showSec as Lang.Boolean
    ) as Void {
        var microF = Graphics.FONT_XTINY;
        var topLine = readShortDate();
        if (showSec) {
            topLine = topLine + " · " + sStr + "S";
        }
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - (r * 26) / 100, microF, topLine, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Bicolor XL time: White Hours + Red Colon + Gold Minutes
        var maxTimeW = (r * 134) / 100;
        var tFont = pickHorizontalTimeFont(dc, hStr + ":" + mStr, maxTimeW);
        var wH = dc.getTextWidthInPixels(hStr, tFont);
        var wC = dc.getTextWidthInPixels(":", tFont);
        var wM = dc.getTextWidthInPixels(mStr, tFont);
        var x0 = cx - ((wH + wC + wM) / 2);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0, cy, tFont, hStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH, cy, tFont, ":", Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x0 + wH + wC, cy, tFont, mStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawKineticTelemetry(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        batPct as Lang.Number,
        stepsStr as Lang.String,
        dateStr as Lang.String
    ) as Void {
        var microF = Graphics.FONT_XTINY;
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + (r * 27) / 100, microF, stepsStr + " PASOS", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Bottom twin pods: BPM (Red border) + BAT (Gold border)
        var fH = dc.getFontHeight(microF);
        var podH = fH + ((r >= 170) ? 10 : 6);
        var padX = (r >= 170) ? 12 : 7;
        var gap = (r >= 170) ? 10 : 6;
        var hrText = (hrVal > 0) ? (hrVal.toString() + " BPM") : "-- BPM";
        var batText = batPct.toString() + "% BAT";
        var wHr = dc.getTextWidthInPixels(hrText, microF) + (padX * 2);
        var wBat = dc.getTextWidthInPixels(batText, microF) + (padX * 2);
        var totalW = wHr + gap + wBat;
        var xLeft = cx - (totalW / 2);
        var podY = cy + (r * 62) / 100 - (podH / 2);

        // Left BPM pod
        dc.setColor(0x090D14, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(xLeft, podY, wHr, podH, podH / 2);
        dc.setPenWidth(1);
        dc.setColor(0x882026, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(xLeft, podY, wHr, podH, podH / 2);
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.drawText(xLeft + (wHr / 2), podY + (podH / 2), microF, hrText, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Right BAT pod
        var xRight = xLeft + wHr + gap;
        dc.setColor(0x090D14, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(xRight, podY, wBat, podH, podH / 2);
        dc.setColor(0x887B14, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(xRight, podY, wBat, podH, podH / 2);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(xRight + (wBat / 2), podY + (podH / 2), microF, batText, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // =========================================================================
    // SHARED HELPERS (Dynamic font sizing, official logo pill & telemetry)
    // =========================================================================
    (:typecheck(false))
    private function drawLogoPillAt(
        dc as Graphics.Dc,
        cx as Lang.Number,
        yCenter as Lang.Number,
        r as Lang.Number,
        withPill as Lang.Boolean
    ) as Void {
        var logoRes = mLogo;
        if (logoRes != null) {
            try {
                var lw = logoRes.getWidth();
                var lh = logoRes.getHeight();
                if (withPill) {
                    var pw = lw + ((r >= 170) ? 20 : 12);
                    var ph = lh + ((r >= 170) ? 10 : 6);
                    dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
                    dc.fillRoundedRectangle(cx - (pw / 2), yCenter - (ph / 2), pw, ph, ph / 2);
                    dc.setPenWidth(1);
                    dc.setColor(0x3B4454, Graphics.COLOR_TRANSPARENT);
                    dc.drawRoundedRectangle(cx - (pw / 2), yCenter - (ph / 2), pw, ph, ph / 2);
                }
                dc.drawBitmap(cx - (lw / 2), yCenter - (lh / 2), logoRes);
                return;
            } catch (exLogo) {}
        }
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, yCenter, Graphics.FONT_XTINY, "101010", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawCompactTriPill(
        dc as Graphics.Dc,
        cx as Lang.Number,
        yCenter as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        stepsStr as Lang.String,
        batPct as Lang.Number
    ) as Void {
        var microF = Graphics.FONT_XTINY;
        var fH = dc.getFontHeight(microF);
        var hrStr = (hrVal > 0) ? hrVal.toString() : "--";
        var batStr = batPct.toString() + "%";
        var sep = "  ";
        var w1 = dc.getTextWidthInPixels(hrStr, microF);
        var ws = dc.getTextWidthInPixels(sep, microF);
        var w2 = dc.getTextWidthInPixels(stepsStr, microF);
        var w3 = dc.getTextWidthInPixels(batStr, microF);
        var dotSpace = (r >= 170) ? 10 : 7;
        var totW = dotSpace + w1 + ws + w2 + ws + w3;
        var padX = (r >= 170) ? 14 : 9;
        var pillW = totW + (padX * 2);
        var pillH = fH + ((r >= 170) ? 10 : 6);

        dc.setColor(0x0A0E15, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - (pillW / 2), yCenter - (pillH / 2), pillW, pillH, pillH / 2);
        dc.setPenWidth(1);
        dc.setColor(0x2B3548, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - (pillW / 2), yCenter - (pillH / 2), pillW, pillH, pillH / 2);

        var curX = cx - (totW / 2);
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + 2, yCenter, (r >= 170) ? 3 : 2);
        curX += dotSpace;
        dc.drawText(curX, yCenter, microF, hrStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += w1 + ws;
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, yCenter, microF, stepsStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += w2 + ws;
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, yCenter, microF, batStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function pickBigNumberFont(dc as Graphics.Dc, r as Lang.Number, maxHeightPct as Lang.Number) as Graphics.FontDefinition {
        var maxH = (r * maxHeightPct) / 100;
        if (dc.getFontHeight(Graphics.FONT_NUMBER_THAI_HOT) <= maxH) {
            return Graphics.FONT_NUMBER_THAI_HOT;
        }
        if (dc.getFontHeight(Graphics.FONT_NUMBER_HOT) <= maxH) {
            return Graphics.FONT_NUMBER_HOT;
        }
        return Graphics.FONT_NUMBER_MEDIUM;
    }

    private function pickHorizontalTimeFont(dc as Graphics.Dc, sample as Lang.String, maxW as Lang.Number) as Graphics.FontDefinition {
        if (dc.getTextWidthInPixels(sample, Graphics.FONT_NUMBER_THAI_HOT) <= maxW) {
            return Graphics.FONT_NUMBER_THAI_HOT;
        }
        if (dc.getTextWidthInPixels(sample, Graphics.FONT_NUMBER_HOT) <= maxW) {
            return Graphics.FONT_NUMBER_HOT;
        }
        if (dc.getTextWidthInPixels(sample, Graphics.FONT_NUMBER_MEDIUM) <= maxW) {
            return Graphics.FONT_NUMBER_MEDIUM;
        }
        return Graphics.FONT_NUMBER_MILD;
    }

    private function readHeartRate() as Lang.Number {
        try {
            var act = Activity.getActivityInfo();
            if (act != null && act.currentHeartRate != null && act.currentHeartRate > 0) {
                return act.currentHeartRate;
            }
        } catch (ex) {}
        try {
            if (ActivityMonitor has :getHeartRateHistory) {
                var iter = ActivityMonitor.getHeartRateHistory(1, true);
                if (iter != null) {
                    var s = iter.next();
                    if (s != null && s.heartRate != null && s.heartRate != ActivityMonitor.INVALID_HR_SAMPLE && s.heartRate > 0) {
                        return s.heartRate;
                    }
                }
            }
        } catch (ex2) {}
        return 0;
    }

    private function readBatteryPct() as Lang.Number {
        try {
            var stats = System.getSystemStats();
            if (stats != null && stats.battery != null) {
                var b = stats.battery.toNumber();
                if (b < 0) { return 0; }
                if (b > 100) { return 100; }
                return b;
            }
        } catch (ex) {}
        return 100;
    }

    private function readStepsCount() as Lang.Number {
        try {
            var info = ActivityMonitor.getInfo();
            if (info != null && info.steps != null) {
                return info.steps;
            }
        } catch (ex) {}
        return 0;
    }

    private function formatStepsShort(steps as Lang.Number) as Lang.String {
        if (steps >= 1000) {
            var k = steps.toFloat() / 1000.0;
            return k.format("%.1f") + "K";
        }
        return steps.toString();
    }

    private function readShortDate() as Lang.String {
        var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var dows = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
        var months = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];
        var dowIdx = (now.day_of_week >= 1 && now.day_of_week <= 7) ? (now.day_of_week - 1) : 0;
        var monIdx = (now.month >= 1 && now.month <= 12) ? (now.month - 1) : 0;
        return dows[dowIdx] + " " + now.day.format("%02d") + " " + months[monIdx];
    }
}
