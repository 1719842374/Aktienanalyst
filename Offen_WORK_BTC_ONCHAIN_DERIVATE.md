# Offen_WORK_BTC_ONCHAIN_DERIVATE

> **Status: Geparkt (Philip 09.12.2026 19:02):** kein BGeometrics-Abo, On-Chain-Reihen vorerst nicht; P&L to Exchanges, Liquidation-Heatmap, STH/LTH an Börsen verworfen; eigener Bitcoin-Node-Batch später. Lizenz: Coin Metrics Community CC BY-NC, BGeometrics Free nur persönlich – nicht für die App freigegeben. CoinGlass-Heatmap-API ca. 699 $/Monat (nicht 29–35 $). Bekannte Abhängigkeit: #305 ändert dieselbe Chip-Leiste.
>
> **Design-Freigabe Philip 09.12.2026 19:04:** neue Sektion S12 ‚On-Chain & Positionierung‘, Fear & Greed/Miner/Fazit rücken auf 13–15; Parameter wie vorgeschlagen (Whale-z 365 T, Bänder Q20/50/80 über 730 T, Kapitulation Q95 über 365 T, Retail < 10 BTC, Groß ≥ 100 BTC); P/L-Umschalter startet mit ‚Alle‘; Layout (Chips in S11 plus neue Sektion) freigegeben. Bau erst, wenn eine lizenzierte Datenquelle oder der Node-Batch steht.

Status: Offen · Design-Entwurf Designer 09.12.2026 · wartet auf Philips Design-OK
Basis: main dc68b720

## Ziel
On-Chain- und Derivate-Sicht auf Crowded Trades im BTC-Dashboard (#/btc). Nur Anzeige, kein Einfluss auf GIS, GWS und 4/4.

## Soll
1. S11 Chip-Gruppe „On-Chain:“ mit Realized Price (CoinMetrics), STH RP, LTH RP (BGeometrics). Standard aus.
2. Neue Sektion „On-Chain & Positionierung“ direkt nach S11 (Nummer 12; Fear & Greed, Miner, Fazit rücken auf 13–15 — vorbehaltlich Philip).
   Panes: Mega-Whales (Kurs/Konzentration mit adaptiven Bändern/Bestand 10K+), Retail vs. Groß, Börsenbestand, Realisierter G/V mit Umschalter Alle/STH/LTH/STH vs LTH und adaptiver Kapitulation.
3. Crowding-Pane: Unterpane „Liquidationen realisiert (täglich)“ + Karte „Liquidationskarte (Heatmap)“ als abhängig von Datenzugang.
4. Lock-Karten: OTC-Desk-Bestand, STH/LTH P&L an Börsen 24 h.
5. Route GET /api/analyze-btc/onchain, Schema shared/btc-onchain.ts, BTC_ONCHAIN_PARAMS (benannt), Quota-Schutz BGeometrics.
6. Zustände loading/backfilling/ready/error/n/a mit Grund, Copy gemäß Designpaket §5.
7. 375 px ohne Punkte auf dem Kurs; Retry/Umschalter ≥ 44 px.

## Ist (main dc68b720)
- Keine On-Chain-Route, kein Realized Price außer GIS-Proxy 200DMA×0,92 (client/src/lib/btcAnalysis.ts Z. 656–697).
- Crowding-Pane vorhanden (#552/#556), ohne Liquidationen.
- Keine Spec-Zeile in WORK_IMPLEMENTIERUNG_OFFEN.md.

## Abnahme
Tester: 375 + 1280, dark + light, Screenshots Ist vs Soll gegen /workspace/design/btc-onchain/png/*.
Doublecheck: keine bestehende S11-Funktion entfernt, keine Sektion verschwunden, Sidebar/Chat-Sprungziele stimmen nach Renummerierung.
