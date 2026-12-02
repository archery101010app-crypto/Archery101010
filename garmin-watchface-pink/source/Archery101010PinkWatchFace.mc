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

class Archery101010PinkWatchFaceApp extends Application.AppBase {
    private var mView as Archery101010PinkWatchFaceView?;

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        mView = new Archery101010PinkWatchFaceView();
        return [mView];
    }

    function onSettingsChanged() as Void {
        if (mView != null) {
            mView.loadSettings();
            WatchUi.requestUpdate();
        }
    }
}

class Archery101010PinkWatchFaceView extends WatchUi.WatchFace {
    private var mLogo as WatchUi.BitmapResource?;
    private var mThemeId as Lang.Number = 0;
    private var mShowSeconds as Lang.Boolean = true;
    private var mIsSleeping as Lang.Boolean = false;

    function initialize() {
        WatchFace.initialize();
        loadSettings();
    }

    function onLayout(dc as Graphics.Dc) as Void {
        try {
            mLogo = WatchUi.loadResource(Rez.Drawables.Logo101010) as WatchUi.BitmapResource;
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

    function loadSettings() as Void {
        try {
            var t = Properties.getValue("ThemeId");
            if (t != null && t instanceof Lang.Number) {
                mThemeId = t;
            }
            var s = Properties.getValue("ShowSeconds");
            if (s != null && s instanceof Lang.Boolean) {
                mShowSeconds = s;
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

        var hrVal = readHeartRate();
        var batPct = readBatteryPct();
        var dateStr = readShortDate();

        // Clear to pure OLED dark plum-black
        dc.setColor(0x060408, 0x060408);
        dc.clear();

        if (mThemeId == 0) {
            drawThemeRoseGoldDiana(dc, cx, cy, r);
            drawRoseGoldTicks(dc, cx, cy, r);
        } else if (mThemeId == 1) {
            drawThemeTripleSpotPink(dc, cx, cy, r);
            drawPinkHourNumerals(dc, cx, cy, r);
        } else if (mThemeId == 2) {
            drawThemeBerryChrono(dc, cx, cy, r);
            drawBerryTicks(dc, cx, cy, r);
        } else {
            drawThemePinkTargetChic(dc, cx, cy, r);
            drawPinkHourNumerals(dc, cx, cy, r);
        }

        // Official 101010 Logo Pill (+15% Larger)
        drawLogoPill(dc, cx, cy, r);

        // Live Telemetry Widgets
        if (mThemeId == 2) {
            drawBerrySubDials(dc, cx, cy, r, hrVal, batPct);
            drawStepsBottomPill(dc, cx, cy, r, readStepsShort(), dateStr);
        } else {
            drawPinkBottomPill(dc, cx, cy, r, hrVal, dateStr, batPct);
        }

        // Clock Hands: Classic Sword Hands on 01, Modern Carbon Arrow Hands with Vanes on 02, 03 & 04
        if (mThemeId == 0) {
            drawClockHands(dc, cx, cy, r, 0x2A1422, 0xF472B6);
        } else {
            drawArrowHands(dc, cx, cy, r);
        }
    }

    // THEME 0: 01 · ROSE GOLD DIANA (Matte OLED + Deep Rose Target Rings — crisp antialiased)
    private function drawThemeRoseGoldDiana(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 82) / 100;
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x130A14, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x6B2D52, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);

        dc.setColor(0x1E0E1D, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 82) / 100);
        dc.setColor(0x9D386E, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 82) / 100);

        dc.setColor(0x2E1228, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 64) / 100);
        dc.setColor(0xD9468F, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 64) / 100);

        dc.setColor(0x421635, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 46) / 100);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 46) / 100);

        dc.setColor(0x52253B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 28) / 100);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 28) / 100);
        dc.drawCircle(cx, cy, (tr * 14) / 100);
        dc.setPenWidth(1);
    }

    // THEME 1: 02 · TRIPLE SPOT PINK (Vegas 3-Spot Triangle in Pink, Berry Magenta & Champagne Gold on OLED)
    private function drawThemeTripleSpotPink(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        dc.setColor(0x050307, 0x050307);
        dc.clear();
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x3B152C, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (r * 75) / 100);

        var spotR = (r * 21) / 100;
        drawPinkMiniSpot(dc, cx, cy - ((r * 26) / 100), spotR, r);
        drawPinkMiniSpot(dc, cx - ((r * 29) / 100), cy + ((r * 19) / 100), spotR, r);
        drawPinkMiniSpot(dc, cx + ((r * 29) / 100), cy + ((r * 19) / 100), spotR, r);
        dc.setPenWidth(1);
    }

    private function drawPinkMiniSpot(dc as Graphics.Dc, sx as Lang.Number, sy as Lang.Number, sr as Lang.Number, r as Lang.Number) as Void {
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(sx, sy, sr);
        dc.setColor(0x1E0B1A, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(sx, sy, sr);

        dc.setColor(0xDB2777, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(sx, sy, (sr * 80) / 100);
        dc.setColor(0x1E0B1A, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(sx, sy, (sr * 80) / 100);
        dc.drawCircle(sx, sy, (sr * 60) / 100);

        dc.setColor(0xFDE68A, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(sx, sy, (sr * 40) / 100);
        dc.setColor(0x1E0B1A, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(sx, sy, (sr * 40) / 100);
        dc.drawCircle(sx, sy, (sr * 20) / 100);
        dc.setPenWidth(1);
    }

    // THEME 2: 03 · BERRY SPORT CHRONO (Matte OLED + Hot Pink Wireframe Target + 2 Sub-dials)
    private function drawThemeBerryChrono(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 82) / 100;
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x4A1937, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        dc.setColor(0x6E204E, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 78) / 100);
        dc.setColor(0xBE185D, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 56) / 100);
        dc.setColor(0x260A1B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 34) / 100);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 34) / 100);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 16) / 100);
        dc.setPenWidth(1);
    }

    // THEME 3: 04 · DIANA PINK CHIC (Solid Pastel-Glam 10-Ring Target + 1-12 Numerals)
    private function drawThemePinkTargetChic(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 74) / 100;
        dc.setPenWidth((r >= 170) ? 2 : 1);
        // Pearl White 1-2
        dc.setColor(0xFFF5F9, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x2D1528, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        dc.drawCircle(cx, cy, (tr * 90) / 100);
        // Rose Quartz 3-4
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 80) / 100);
        dc.setColor(0x2D1528, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 80) / 100);
        dc.drawCircle(cx, cy, (tr * 70) / 100);
        // Bubblegum Pink 5-6
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 60) / 100);
        dc.setColor(0x2D1528, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 60) / 100);
        dc.drawCircle(cx, cy, (tr * 50) / 100);
        // Berry Magenta 7-8
        dc.setColor(0xDB2777, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 40) / 100);
        dc.setColor(0x2D1528, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 40) / 100);
        dc.drawCircle(cx, cy, (tr * 30) / 100);
        // Champagne Gold 9-10-X
        dc.setColor(0xFDE68A, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 20) / 100);
        dc.setColor(0x2D1528, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 20) / 100);
        dc.drawCircle(cx, cy, (tr * 10) / 100);
        dc.setPenWidth(1);
    }

    private function drawRoseGoldTicks(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var rOut = r - 5;
        for (var h = 0; h < 12; h++) {
            var rad = ((h * 30.0 - 90.0) * Math.PI) / 180.0;
            if (h % 3 == 0) {
                var rIn = rOut - ((r * 9) / 100);
                dc.setColor((h == 6) ? 0xE8B4B8 : 0xF472B6, Graphics.COLOR_TRANSPARENT);
                dc.setPenWidth(3);
                dc.drawLine(
                    cx + (Math.cos(rad) * rIn).toNumber(),
                    cy + (Math.sin(rad) * rIn).toNumber(),
                    cx + (Math.cos(rad) * rOut).toNumber(),
                    cy + (Math.sin(rad) * rOut).toNumber()
                );
            } else {
                var rDot = rOut - ((r * 5) / 100);
                dc.setColor(0xF5D0C5, Graphics.COLOR_TRANSPARENT);
                dc.fillCircle(cx + (Math.cos(rad) * rDot).toNumber(), cy + (Math.sin(rad) * rDot).toNumber(), 2);
            }
        }
        dc.setPenWidth(1);
    }

    private function drawBerryTicks(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var rOut = r - 4;
        for (var i = 0; i < 60; i++) {
            var isCard = (i % 15 == 0);
            var isHour = (i % 5 == 0);
            if (!isHour && i % 2 != 0) { continue; }
            var len = isCard ? ((r * 10) / 100) : (isHour ? ((r * 6) / 100) : ((r * 3) / 100));
            var rIn = rOut - len;
            var rad = ((i * 6.0 - 90.0) * Math.PI) / 180.0;
            var col = isCard ? ((i == 30) ? 0xE8B4B8 : 0xEC4899) : (isHour ? 0xFBCFE8 : 0x4A1937);
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(isCard ? 3 : (isHour ? 2 : 1));
            dc.drawLine(
                cx + (Math.cos(rad) * rIn).toNumber(),
                cy + (Math.sin(rad) * rIn).toNumber(),
                cx + (Math.cos(rad) * rOut).toNumber(),
                cy + (Math.sin(rad) * rOut).toNumber()
            );
        }
        dc.setPenWidth(1);
    }

    private function drawPinkHourNumerals(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var rNum = (r * 87) / 100;
        for (var h = 1; h <= 12; h++) {
            var rad = ((h * 30.0 - 90.0) * Math.PI) / 180.0;
            var nx = cx + (Math.cos(rad) * rNum).toNumber();
            var ny = cy + (Math.sin(rad) * rNum).toNumber();
            var col = 0xFBCFE8;
            if (h == 12 || h == 6) { col = 0xFDE68A; }
            else if (h == 3 || h == 9) { col = 0xF472B6; }
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            dc.drawText(nx, ny, Graphics.FONT_XTINY, h.toString(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    private function drawLogoPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var pillY = (mThemeId == 1 || mThemeId == 3) ? (cy - ((r * 58) / 100)) : (cy - ((r * 64) / 100));
        if (mLogo != null) {
            var lw = mLogo.getWidth();
            var lh = mLogo.getHeight();
            var pw = lw + 22;
            var ph = lh + 12;
            dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.setPenWidth((r >= 170) ? 2 : 1);
            dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.setPenWidth(1);
            dc.drawBitmap(cx - lw / 2, pillY - lh / 2, mLogo);
        }
    }

    // Dynamic Zero-Overlap Pink Bottom Pill (measured with dc.getTextWidthInPixels)
    private function drawPinkBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, dateStr as Lang.String, batPct as Lang.Number) as Void {
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var py = (mThemeId == 1 || mThemeId == 3) ? (cy + ((r * 56) / 100)) : (cy + ((r * 62) / 100));

        var hrTxt = (hrVal > 0) ? hrVal.toString() : "--";
        var batTxt = batPct.toString() + "%";
        var dotR = (r >= 170) ? 4 : 3;
        var dotGap = (r >= 170) ? 6 : 4;
        var sepGap = (r >= 170) ? 18 : 11;
        var padX = (r >= 170) ? 18 : 11;

        var wHrNum = dc.getTextWidthInPixels(hrTxt, font);
        var wHrBlock = (dotR * 2) + dotGap + wHrNum;
        var wDate = dc.getTextWidthInPixels(dateStr, font);
        var wBat = dc.getTextWidthInPixels(batTxt, font);

        var contentW = wHrBlock + sepGap + wDate + sepGap + wBat;
        var pw = contentW + (padX * 2);
        var ph = fh + ((r >= 170) ? 10 : 6);

        dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth(1);

        var curX = cx - (contentW / 2);

        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + dotR, py, dotR);
        curX += (dotR * 2) + dotGap;
        dc.drawText(curX, py, font, hrTxt, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wHrNum;

        dc.setColor(0x9D386E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, dateStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wDate;

        dc.setColor(0x9D386E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        dc.setColor(0xFDE68A, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, batTxt, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Crisp Berry Sub-Dials with Zero Vertical Text Touching
    private function drawBerrySubDials(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, batPct as Lang.Number) as Void {
        var sr = (r * 23) / 100;
        var offX = (r * 48) / 100;
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var dyTop = (fh * 40) / 100;
        var dyBot = (fh * 44) / 100;
        var ringPen = (r >= 170) ? 3 : 2;

        dc.setColor(0x120814, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx - offX, cy, sr);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(ringPen);
        dc.drawCircle(cx - offX, cy, sr);
        dc.setPenWidth(1);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - offX, cy - dyTop, font, (hrVal > 0) ? hrVal.toString() : "--", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - offX, cy + dyBot, font, "BPM", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        dc.setColor(0x120814, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx + offX, cy, sr);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(ringPen);
        dc.drawCircle(cx + offX, cy, sr);
        dc.setPenWidth(1);
        dc.setColor(0xF5D0C5, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + offX, cy - dyTop, font, batPct.toString() + "%", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + offX, cy + dyBot, font, "BAT", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Dynamic Zero-Overlap Steps + Date Pill
    private function drawStepsBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, stepsStr as Lang.String, dateStr as Lang.String) as Void {
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var py = cy + ((r * 62) / 100);
        var sepGap = (r >= 170) ? 18 : 11;
        var padX = (r >= 170) ? 18 : 12;

        var wSteps = dc.getTextWidthInPixels(stepsStr, font);
        var wDate = dc.getTextWidthInPixels(dateStr, font);
        var contentW = wSteps + sepGap + wDate;
        var pw = contentW + (padX * 2);
        var ph = fh + ((r >= 170) ? 10 : 6);

        dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth(1);

        var curX = cx - (contentW / 2);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, stepsStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wSteps;

        dc.setColor(0x9D386E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, dateStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawClockHands(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, bodyColor as Lang.Number, secColor as Lang.Number) as Void {
        var now = System.getClockTime();
        var hourAngle = (((now.hour % 12) + (now.min / 60.0)) * 30.0 - 90.0) * Math.PI / 180.0;
        var minAngle = ((now.min + (now.sec / 60.0)) * 6.0 - 90.0) * Math.PI / 180.0;

        drawSwordHand(dc, cx, cy, hourAngle, (r * 48) / 100, (r * 10) / 100, (r >= 170) ? 9.0 : 5.5, bodyColor);
        drawSwordHand(dc, cx, cy, minAngle, (r * 68) / 100, (r * 12) / 100, (r >= 170) ? 7.0 : 4.5, bodyColor);

        if (mShowSeconds && !mIsSleeping && mThemeId != 2) {
            var secAngle = (now.sec * 6.0 - 90.0) * Math.PI / 180.0;
            var cosS = Math.cos(secAngle);
            var sinS = Math.sin(secAngle);
            var tipLen = (r * 73) / 100;
            var tailLen = (r * 16) / 100;
            var x1 = cx - (cosS * tailLen).toNumber();
            var y1 = cy - (sinS * tailLen).toNumber();
            var x2 = cx + (cosS * tipLen).toNumber();
            var y2 = cy + (sinS * tipLen).toNumber();
            dc.setColor(bodyColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth((r >= 170) ? 5 : 4);
            dc.drawLine(x1, y1, x2, y2);
            dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth((r >= 170) ? 3 : 2);
            dc.drawLine(x1, y1, x2, y2);
            dc.fillCircle(cx - (cosS * ((r * 11) / 100)).toNumber(), cy - (sinS * ((r * 11) / 100)).toNumber(), (r >= 170) ? 4 : 3);
            dc.setPenWidth(1);
        }

        var capR = (r >= 170) ? 9 : 6;
        dc.setColor(bodyColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, capR);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, capR);
        dc.setPenWidth(1);
        dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (capR >= 9) ? 4 : 2);
    }

    private function drawSwordHand(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, angle as Lang.Float or Lang.Double, len as Lang.Number, tail as Lang.Number, halfW as Lang.Float, bodyColor as Lang.Number) as Void {
        var c = Math.cos(angle);
        var s = Math.sin(angle);
        var px = -s;
        var py = c;
        var shoulder = (len * 74) / 100;

        var outerPts = [
            [cx + (c * len).toNumber(), cy + (s * len).toNumber()],
            [cx + (c * shoulder + px * halfW).toNumber(), cy + (s * shoulder + py * halfW).toNumber()],
            [cx - (c * tail - px * (halfW * 0.72)).toNumber(), cy - (s * tail - py * (halfW * 0.72)).toNumber()],
            [cx - (c * tail + px * (halfW * 0.72)).toNumber(), cy - (s * tail + py * (halfW * 0.72)).toNumber()],
            [cx + (c * shoulder - px * halfW).toNumber(), cy + (s * shoulder - py * halfW).toNumber()]
        ];
        dc.setColor(bodyColor, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(outerPts);

        var inW = halfW * 0.45;
        var inTip = (len * 90) / 100;
        var inPts = [
            [cx + (c * inTip).toNumber(), cy + (s * inTip).toNumber()],
            [cx + (c * shoulder + px * inW).toNumber(), cy + (s * shoulder + py * inW).toNumber()],
            [cx + (c * 8 + px * (inW * 0.75)).toNumber(), cy + (s * 8 + py * (inW * 0.75)).toNumber()],
            [cx + (c * 8 - px * (inW * 0.75)).toNumber(), cy + (s * 8 - py * (inW * 0.75)).toNumber()],
            [cx + (c * shoulder - px * inW).toNumber(), cy + (s * shoulder - py * inW).toNumber()]
        ];
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(inPts);
    }

    // Modern Carbon Arrow Hands Pinned Dead-Center with Sleek Aerodynamic Sport Vanes
    private function drawArrowHands(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var isChic = (mThemeId == 3);
        var vaneH = (mThemeId == 2) ? 0xEC4899 : 0xFF1E8E;
        var vaneM = isChic ? 0xFF1E8E : 0xF472B6;
        var vaneS = 0xFDE68A;
        var outlineColor = isChic ? 0x0A0B0F : 0x060408;

        var now = System.getClockTime();
        var hourAngle = (((now.hour % 12) + (now.min / 60.0)) * 30.0 - 90.0) * Math.PI / 180.0;
        var minAngle = ((now.min + (now.sec / 60.0)) * 6.0 - 90.0) * Math.PI / 180.0;

        // kind: 0 = hour, 1 = minute, 2 = seconds
        drawSingleArrowHand(dc, cx, cy, r, hourAngle, 0, vaneH, isChic);
        drawSingleArrowHand(dc, cx, cy, r, minAngle, 1, vaneM, isChic);

        if (mShowSeconds && !mIsSleeping) {
            var secAngle = (now.sec * 6.0 - 90.0) * Math.PI / 180.0;
            drawSingleArrowHand(dc, cx, cy, r, secAngle, 2, vaneS, false);
        }

        // Center Bullseye Pin where all 3 arrows are pinned
        var capR = (r >= 170) ? 7 : 5;
        dc.setColor(outlineColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, capR);
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawCircle(cx, cy, capR);
        dc.setPenWidth(1);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (capR >= 7) ? 3 : 2);
    }

    private function drawSingleArrowHand(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        angle as Lang.Float or Lang.Double,
        kind as Lang.Number,
        vaneColor as Lang.Number,
        darkShaft as Lang.Boolean
    ) as Void {
        var len = (kind == 0) ? ((r * 46) / 100) : ((kind == 1) ? ((r * 65) / 100) : ((r * 70) / 100));
        var shaftW = (kind == 0) ? ((r >= 170) ? 5 : 3) : ((kind == 1) ? ((r >= 170) ? 4 : 2) : ((r >= 170) ? 3 : 2));
        var vaneLen = (kind == 0) ? ((r * 12) / 100) : ((kind == 1) ? ((r * 13) / 100) : ((r * 10) / 100));
        var vaneH = (kind == 0) ? ((r >= 170) ? 8.0 : 5.0) : ((kind == 1) ? ((r >= 170) ? 7.0 : 4.5) : ((r >= 170) ? 5.0 : 3.5));
        var shaftColor = (kind == 2) ? vaneColor : 0xFFFFFF;
        var outlineColor = 0x060408;

        var c = Math.cos(angle);
        var s = Math.sin(angle);
        var px = -s;
        var py = c;

        // Vane geometry near outer nock end (modern parabolic/trapezoidal sport vanes)
        var dTop = len - 4;
        var dBot = dTop - vaneLen;
        if (dBot < 10) { dBot = 10; }
        var dMid = dTop - 5;

        var leftPts = [
            [cx + (c * dBot + px * 1.0).toNumber(), cy + (s * dBot + py * 1.0).toNumber()],
            [cx + (c * dMid + px * (1.0 + vaneH)).toNumber(), cy + (s * dMid + py * (1.0 + vaneH)).toNumber()],
            [cx + (c * dTop + px * (1.0 + vaneH * 0.72)).toNumber(), cy + (s * dTop + py * (1.0 + vaneH * 0.72)).toNumber()],
            [cx + (c * (dTop - 2) + px * 1.0).toNumber(), cy + (s * (dTop - 2) + py * 1.0).toNumber()]
        ];
        var rightPts = [
            [cx + (c * dBot - px * 1.0).toNumber(), cy + (s * dBot - py * 1.0).toNumber()],
            [cx + (c * dMid - px * (1.0 + vaneH)).toNumber(), cy + (s * dMid - py * (1.0 + vaneH)).toNumber()],
            [cx + (c * dTop - px * (1.0 + vaneH * 0.72)).toNumber(), cy + (s * dTop - py * (1.0 + vaneH * 0.72)).toNumber()],
            [cx + (c * (dTop - 2) - px * 1.0).toNumber(), cy + (s * (dTop - 2) - py * 1.0).toNumber()]
        ];

        dc.setColor(vaneColor, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(leftPts);
        dc.fillPolygon(rightPts);

        // Carbon arrow shaft from center pin to outer nock
        var tipX = cx + (c * len).toNumber();
        var tipY = cy + (s * len).toNumber();
        if (darkShaft) {
            dc.setColor(0xE2E8F0, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(shaftW + 2);
            dc.drawLine(cx, cy, tipX, tipY);
            dc.setColor(0x090A0F, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(shaftW);
            dc.drawLine(cx, cy, tipX, tipY);
        } else {
            dc.setColor(outlineColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(shaftW + 2);
            dc.drawLine(cx, cy, tipX, tipY);
            dc.setColor(shaftColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(shaftW);
            dc.drawLine(cx, cy, tipX, tipY);
        }
        dc.setPenWidth(1);

        // Pin nock at outer tip
        var nockR = (shaftW >= 4) ? 3 : 2;
        dc.setColor(vaneColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(tipX, tipY, nockR);
    }

    private function readHeartRate() as Lang.Number {
        try {
            var actInfo = Activity.getActivityInfo();
            if (actInfo != null && actInfo.currentHeartRate != null && actInfo.currentHeartRate > 0) {
                return actInfo.currentHeartRate;
            }
            if (ActivityMonitor has :getHeartRateHistory) {
                var iter = ActivityMonitor.getHeartRateHistory(1, true);
                if (iter != null) {
                    var sample = iter.next();
                    if (sample != null && sample.heartRate != ActivityMonitor.INVALID_HR_SAMPLE && sample.heartRate > 0) {
                        return sample.heartRate;
                    }
                }
            }
        } catch (ex) {}
        return 0;
    }

    private function readBatteryPct() as Lang.Number {
        try {
            var stats = System.getSystemStats();
            if (stats != null && stats.battery != null) {
                return (stats.battery + 0.5).toNumber();
            }
        } catch (ex) {}
        return 100;
    }

    private function readShortDate() as Lang.String {
        var info = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var days = ["DOM", "LUN", "MAR", "MIE", "JUE", "VIE", "SAB"];
        var dIdx = info.day_of_week - 1;
        if (dIdx < 0 || dIdx > 6) { dIdx = 0; }
        return days[dIdx] + " " + info.day.toString();
    }

    private function readStepsShort() as Lang.String {
        try {
            var mon = ActivityMonitor.getInfo();
            if (mon != null && mon.steps != null) {
                var st = mon.steps;
                if (st >= 1000) {
                    return (st / 1000.0).format("%.1f") + "k";
                }
                return st.toString();
            }
        } catch (ex) {}
        return "0";
    }

    private function readStepsFull() as Lang.String {
        try {
            var mon = ActivityMonitor.getInfo();
            if (mon != null && mon.steps != null) {
                return mon.steps.toString();
            }
        } catch (ex) {}
        return "0";
    }
}
