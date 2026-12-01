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

        if (mThemeId == 1) {
            drawThemeBlushPearlDigital(dc, cx, cy, r, hrVal, dateStr, batPct, readStepsFull());
            return;
        }

        // Clear to pure OLED dark plum-black
        dc.setColor(0x060408, 0x060408);
        dc.clear();

        if (mThemeId == 0) {
            drawThemeRoseGoldDiana(dc, cx, cy, r);
            drawRoseGoldTicks(dc, cx, cy, r);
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

        // Sculpted Sword Hands + Counterbalanced Seconds Needle
        var secColor = (mThemeId == 3) ? 0xFDE68A : 0xF472B6;
        var bodyColor = (mThemeId == 0) ? 0x2A1422 : 0x1E0B1A;
        drawClockHands(dc, cx, cy, r, bodyColor, secColor);
    }

    // THEME 0: 01 · ROSE GOLD DIANA (Matte OLED + Deep Rose Target Rings)
    private function drawThemeRoseGoldDiana(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 82) / 100;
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
    }

    // THEME 1: 02 · BLUSH PEARL DIGITAL (Soft Blush Satin + XL Digital + Battery Arc)
    private function drawThemeBlushPearlDigital(
        dc as Graphics.Dc,
        cx as Lang.Number,
        cy as Lang.Number,
        r as Lang.Number,
        hrVal as Lang.Number,
        dateStr as Lang.String,
        batPct as Lang.Number,
        stepsFull as Lang.String
    ) as Void {
        dc.setColor(0xFDF2F8, 0xFDF2F8);
        dc.clear();

        // Concentric Pastel Satin Rings
        dc.setColor(0xFCE7F3, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (r * 90) / 100);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (r * 70) / 100);
        dc.setColor(0xF9A8D4, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (r * 70) / 100);
        dc.drawCircle(cx, cy, (r * 50) / 100);

        // Outer Berry-Pink Battery Arc
        var arcR = r - 6;
        dc.setPenWidth(5);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, arcR);
        var sweep = (batPct * 360) / 100;
        if (sweep > 358) { sweep = 358; }
        if (sweep >= 4) {
            dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
            dc.drawArc(cx, cy, arcR, Graphics.ARC_CLOCKWISE, 90, (90 - sweep + 360) % 360);
        }
        dc.setPenWidth(1);

        // Top Dark Pill with Official 101010 Logo
        drawLogoPill(dc, cx, cy, r);

        // Date
        dc.setColor(0xBE185D, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - ((r * 32) / 100), Graphics.FONT_XTINY, dateStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Big Digital Time
        var now = System.getClockTime();
        var hr = now.hour;
        if (!System.getDeviceSettings().is24Hour) {
            hr = hr % 12;
            if (hr == 0) { hr = 12; }
        }
        var timeStr = hr.format("%02d") + ":" + now.min.format("%02d");
        dc.setColor(0x1F0E1B, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy - ((r * 2) / 100), Graphics.FONT_NUMBER_HOT, timeStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Steps subtitle
        dc.setColor(0x9D174D, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy + ((r * 28) / 100), Graphics.FONT_XTINY, stepsFull + " PASOS", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Bottom White Pill Chips (BPM & BAT)
        var py = cy + ((r * 54) / 100);
        var pw = (r * 92) / 100;
        var ph = (r >= 170) ? 28 : 22;
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        var hrTxt = (hrVal > 0) ? (hrVal.toString() + " BPM") : "-- BPM";
        dc.setColor(0x831843, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - (pw * 22) / 100, py, Graphics.FONT_XTINY, hrTxt, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(cx + (pw * 24) / 100, py, Graphics.FONT_XTINY, batPct.toString() + "% BAT", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // THEME 2: 03 · BERRY SPORT CHRONO (Matte OLED + Hot Pink Wireframe Target + 2 Sub-dials)
    private function drawThemeBerryChrono(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 82) / 100;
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
    }

    // THEME 3: 04 · DIANA PINK CHIC (Solid Pastel-Glam 10-Ring Target + 1-12 Numerals)
    private function drawThemePinkTargetChic(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 74) / 100;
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
        var pillY = (mThemeId == 3) ? (cy - ((r * 58) / 100)) : (cy - ((r * 64) / 100));
        if (mLogo != null) {
            var lw = mLogo.getWidth();
            var lh = mLogo.getHeight();
            var pw = lw + 18;
            var ph = lh + 10;
            dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.drawBitmap(cx - lw / 2, pillY - lh / 2, mLogo);
        }
    }

    private function drawPinkBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, dateStr as Lang.String, batPct as Lang.Number) as Void {
        var py = (mThemeId == 3) ? (cy + ((r * 56) / 100)) : (cy + ((r * 62) / 100));
        var pw = (r * 98) / 100;
        var ph = (r >= 170) ? 30 : 22;
        dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);

        var hrTxt = (hrVal > 0) ? (hrVal.toString() + " BPM") : "-- BPM";
        var batTxt = batPct.toString() + "%";
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - (pw * 28) / 100, py, Graphics.FONT_XTINY, hrTxt, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + (pw * 4) / 100, py, Graphics.FONT_XTINY, dateStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFDE68A, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + (pw * 34) / 100, py, Graphics.FONT_XTINY, batTxt, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawBerrySubDials(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, batPct as Lang.Number) as Void {
        var sr = (r * 19) / 100;
        var offX = (r * 48) / 100;
        dc.setColor(0x120814, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx - offX, cy, sr);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(2);
        dc.drawCircle(cx - offX, cy, sr);
        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - offX, cy - (sr / 4), Graphics.FONT_XTINY, (hrVal > 0) ? hrVal.toString() : "--", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - offX, cy + (sr / 3), Graphics.FONT_XTINY, "BPM", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        dc.setColor(0x120814, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx + offX, cy, sr);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx + offX, cy, sr);
        dc.setColor(0xF5D0C5, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + offX, cy - (sr / 4), Graphics.FONT_XTINY, batPct.toString() + "%", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFBCFE8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + offX, cy + (sr / 3), Graphics.FONT_XTINY, "BAT", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setPenWidth(1);
    }

    private function drawStepsBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, stepsStr as Lang.String, dateStr as Lang.String) as Void {
        var py = cy + ((r * 62) / 100);
        var pw = (r * 92) / 100;
        var ph = (r >= 170) ? 30 : 22;
        dc.setColor(0x140A13, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setColor(0xEC4899, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);

        dc.setColor(0xF472B6, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - (pw * 18) / 100, py, Graphics.FONT_XTINY, stepsStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + (pw * 24) / 100, py, Graphics.FONT_XTINY, dateStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    private function drawClockHands(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, bodyColor as Lang.Number, secColor as Lang.Number) as Void {
        var now = System.getClockTime();
        var hourAngle = (((now.hour % 12) + (now.min / 60.0)) * 30.0 - 90.0) * Math.PI / 180.0;
        var minAngle = ((now.min + (now.sec / 60.0)) * 6.0 - 90.0) * Math.PI / 180.0;

        drawSwordHand(dc, cx, cy, hourAngle, (r * 48) / 100, (r * 10) / 100, (r >= 170) ? 7.0 : 5.0, bodyColor);
        drawSwordHand(dc, cx, cy, minAngle, (r * 68) / 100, (r * 12) / 100, (r >= 170) ? 5.5 : 4.0, bodyColor);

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
            dc.setPenWidth(4);
            dc.drawLine(x1, y1, x2, y2);
            dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(2);
            dc.drawLine(x1, y1, x2, y2);
            dc.fillCircle(cx - (cosS * ((r * 11) / 100)).toNumber(), cy - (sinS * ((r * 11) / 100)).toNumber(), 3);
            dc.setPenWidth(1);
        }

        var capR = (r >= 170) ? 8 : 6;
        dc.setColor(bodyColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, capR);
        dc.setColor(0xE8B4B8, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, capR);
        dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (capR >= 8) ? 3 : 2);
    }

    private function drawSwordHand(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, angle as Lang.Double, len as Lang.Number, tail as Lang.Number, halfW as Lang.Float, bodyColor as Lang.Number) as Void {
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
