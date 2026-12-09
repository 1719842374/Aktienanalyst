# Offen_WORK_TA_MARKTPHASEN — Marktphasen im BTC-TA-Chart

**Status:** Offen. Design-OK Philip 09.12.2026 19:16/19:17 Europe/Madrid. Nicht `fertig_`, bis Merge und Tester-PASS.
**Basis:** main `2132fc7f` (#557). Gebaut wird nur P1 + P2 + P3 (BTC). P4a Gold und P4b Aktien/ETF werden nicht gebaut.
**Mocks:** `docs/design/btc-marktphasen/` (nur BTC, Zustände, Parameter).

## Philip, verbindlich

1. Default bleibt der heutige Chart: lineare Achse, keine Boxen, keine Labels, keine Liste. Die Phasen erscheinen nur nach dem Chip „Marktphasen“.
2. Die Log-Skala geht mit dem Chip an und mit dem Chip wieder aus. Boxen nur auf der Log-Achse. Keine Persistenz. Kein eigener Log-Chip: die Skala ist an den Phasen-Chip gekoppelt, ein zweiter Schalter wäre ein Zustand, den die Freigabe nicht vorsieht.
3. Nur BTC. Gold, Aktien und ETF bleiben unberührt.
4. BTC-Schwelle: jede Korrektur ab −50 %. Crypto-Parameter: `BEAR_DRAWDOWN_THRESHOLD` 0,50, `BULL_RALLY_THRESHOLD` 0,50, `MIN_BEAR_DAYS` 0, `V_RECOVERY_MERGE_DAYS` 0, `MIN_HISTORY_DAYS` 1460. Auf der blockchain.info-Tagesreihe bis 2026-12-09 sind das 14 Bären und 28 Phasen. Die Parameter werden nicht an eine andere Zählung angepasst.
5. Layout wie die Mocks: Chip Himmelblau (`sky-400`), Gruppe „Zyklus:“ nach „Bilanz:“, QE/QT auf 50 % gedimmt wenn beides an (ohne `qeQtBands.tsx` zu ändern), Pillen ohne Absolut-Dollar. Keine roten oder grünen Punkte auf der Kurslinie, weder mobil noch auf dem Desktop.
6. Kein Score-, Rating-, Entry- oder Peer-Eingriff. Kein Server, kein Schema, kein neuer Endpunkt. Die Phasenrechnung läuft im Browser auf `technicalChartFull`. Sektionsnummer der TA bleibt 11 (S12 On-Chain ist geparkt).

## Soll

1. `shared/market-phases.ts`: Zickzack nach Lunde/Timmermann auf Schlusskursen, benannte Parameter je Asset-Klasse. Crypto wie oben. Index, Gold und Einzelaktie (σ-skaliert, 0,35…0,60) bleiben in der Logik, sind aber nicht verdrahtet.
2. `client/src/components/marketPhases.tsx`: Chip, `ReferenceArea`-Boxen, Pillen, Legende, Tooltip, Zustände loading / ready / n/a / error. Laufende Phase gestrichelt und mit „laufend“.
3. `BTCDashboard.tsx`, Sektion 11 (`Section10TechnicalChart`): Chip in der Gruppe „Zyklus:“. Phasen aus der vollen, nicht gesampelten Reihe. Boxen auf das sichtbare Fenster geklemmt. Legendentitel „Bär ab −50 % / Bulle ab +50 %“.

## Ist vor dem Bau (main `2132fc7f`)

- Keine Marktphasen-Datei, keine Boxen, keine Log-Achse. QE/QT liegt in `qeQtBands.tsx`.
- Datenkette: blockchain.info → `server/btc-spot.ts` → `GET /api/analyze-btc/spot-history` → `client/src/lib/btcAnalysis.ts` → `technicalChartFull`.
- TA-Karte bleibt `number={11}`. S12 On-Chain steht nur als geparkte Spec (`Offen_WORK_BTC_ONCHAIN_DERIVATE.md`).

## Nicht-Ziele

Kein Gold-Chart, kein `TechnicalChart.tsx`, kein `GoldPriceChart.tsx`, kein `qeQtBands.tsx`, kein `shared/schema.ts`, kein `server/analyze-route.ts`, kein `server/researcher.ts`, kein `shared/gold-qe-qt.ts`. Keine Prognose: „laufend“ beschreibt die offene Phase.

## Akzeptanz

Tests `script/test-market-phases.ts` und `script/test-market-phases-ui.ts` grün. `script/test-btc-ta-qe-qt.ts`: Verhaltens-Pins grün. Default-Chart linear und ohne Boxen. Chip an: Log-Skala und die Bären der −50 %-Rechnung. Chip aus: wieder linear. Laufende Phase gestrichelt.
