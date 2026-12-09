---
title: Entscheidungslog
date: 2026-11-25
tags:
  - aktienanalyst
  - entscheidungen
aliases:
  - Log
  - Entscheidungen
---

# Entscheidungslog

Nur datierte, belegte Entscheidungen. Neue Einträge unten anhängen, bestehende Zeilen nicht löschen oder überschreiben. Siehe [[Pflege]].

## 2026-10-05 — Autonom-Merge und Spec-Prefix

Autonom-Merge bei GO/PASS und das Spec-Prefix `fertig_`/`Fertig_` (nie zurück auf `Offen_`) gelten als Standing-Regeln in den Bot-Profilen. Der Profiltext selbst trägt kein Tagesdatum. Das Datum 05.10.2026 ist die Datierung, unter der diese Entscheidung in diesem Vault festgehalten wird; ein eigener Audit-Block mit genau diesem Datum lag unter `/workspace/audit` (nur Box, für Cloud-Agenten nicht lesbar) nicht vor.

Siehe [[Regeln/Autonom-Merge bei GO PASS]] und [[Regeln/Spec-Prefix Fertig_ fertig_]].

## 2026-11-08 — Fünf Cursor-CloudAgents parallel

Philip, 08.11.2026 (Block **CURSOR-TEAMBELEGUNG & AUTONOMER WORK-KREISLAUF** in den Profilen): teamweit insgesamt fünf Cursor-Cloud-Agenten parallel mit noch offenen, baubaren WORK-Specs beschäftigen; [[Team/Bots/Stabschef|Stabschef]] koordiniert die Belegung, keine fünf pro Bot, keine Doppelarbeit. MAIN-CODE-VORPRÜFUNG denselben Tag, 23:29 Europe/Madrid: vor jeder Implementierung main-SHA und vorhandenen Code samt offenen PRs prüfen. CURSOR-AGENTEN-PFLICHT am 09.11.2026 14:01 Europe/Madrid ergänzt die Pflicht, Cursor-Agenten zu nutzen.

Siehe [[Regeln/CloudAgent-Budget zuerst]].

## 2026-11-19 — Git-Historie zuerst, Revert #316, Klarstellung 11:56

- 10:52 Europe/Madrid: [[Regeln/Git-Historie zuerst]] (Quelle `/workspace/audit/git-historie-block-20261119.txt` (nur Box, für Cloud-Agenten nicht lesbar)). Anlass im Block: Branchen-Wachstum in Sektion 9 zeigte n/a.
- 11:31 Europe/Madrid: [[Regeln/Code-Review durch Ideengenerierung]].
- 11:42: Anweisung, den Stand über die Git-Historie wiederherzustellen und nicht neu zu coden (im PR-Body von [#515](https://github.com/1719842374/Aktienanalyst/pull/515) zitiert). Der Absatz „FEHLER = ZURÜCKSETZEN, NICHT NEU CODEN“ wurde um 11:56 ersetzt.
- 11:56 Europe/Madrid: [[Regeln/Restore v2]] — Wiederherstellen gelöschter oder falsch überschriebener Dateien über Git-Historie (Revert-PR, kein Force-Push). Neuen Code schreiben bleibt sonst erwünscht, aber nicht als Ersatz für verlorene Arbeit und nicht als Flicken, wenn die Ursache woanders liegt.
- Entscheidung der Koordination: #316 wird per Revert (#515) zurückgenommen, statt die Sektion-9-Anzeige neu zu coden. API-Stand von #515 und #492: [[Repo/Stand]].

## 2026-11-25 — Team-Ablauf neu, Design-Fragen zuerst an Philip, Obsidian-Gedächtnis

- 16:19 Europe/Madrid: [[Team/Rollen und Ablauf]] (Quelle `/workspace/audit/team-ablauf-block-20261125.txt` (nur Box, für Cloud-Agenten nicht lesbar)). Rollen, PR-Kreislauf, autonome Zusammenarbeit Engineering ↔ Ideengenerierung, Routinen wieder aktiv halten.
- Dieselbe Anweisung: Bei Design-Fragen Philip immer zuerst fragen. Siehe [[Regeln/Design immer erst Philip fragen]].
- Zusätzlich: Projektgedächtnis für Aktienanalyst als Obsidian-Vault auf der Box unter `/workspace/obsidian/Aktienanalyst` (nur Box, für Cloud-Agenten nicht lesbar) (Philips Desktop war beim Anlegen nicht verbunden). Pflege: [[Pflege]], Einstieg: [[00 Start]].

## 2026-11-25 — Tester-PASS Smoke #520 (Revert auf 4220d4e9)

- 16:59 Europe/Madrid: [[Team/Bots/Tester|Tester]] meldet **PASS** für den Smoke von [#520](https://github.com/1719842374/Aktienanalyst/pull/520) auf Head `378ff2a4` (Preview `aktienanalyst-pr-520.onrender.com`, Bundle `index-Cearnm_9.js`, Health-Uptime 916 → 2394 s ohne Neustart). MSFT, AAPL, NVO, TSLA, SHEL.L sowie `#/btc`, `#/gold`, `#/recession`, `#/screener`, `#/compare` bei 1440 und 375 px mit Daten, ohne Same-Origin-API-Fehler.
- Beleg für den S9-Fix: `tamCAGR ?? 5` (`client/src/components/sections/Section7.tsx:40`) zeigt bei MSFT, AAPL, NVO, TSLA unbeschriftet `+5.0%` als Sector Avg und Balken „Branche“; SHEL.L zeigt den beschrifteten Payload-Wert 17 %.
- Quelle: `/workspace/dod-520-378ff2a4/report.md` (nur Box, für Cloud-Agenten nicht lesbar) (Cursor-Agent des Testers).

## 2026-11-26 — Schalter-Sperre für die DCF-Kalibrierung

- 12:38 Europe/Madrid, Philip: Der Schalter `DCF_CALIBRATION.enabled` aus #512 ist eine Code-Konstante. Ein Test muss ihn auf aus festhalten, damit ein späterer PR ihn nicht mit einer Zeile einschaltet und dann ohne Philips Vorher/Nachher-OK ([#523](https://github.com/1719842374/Aktienanalyst/issues/523)) autonom gemergt wird.
- Ist auf `70048c8f`: Den Test gab es schon (`script/test-dcf-calibration.ts:56`), aber kein CI-Workflow hat ihn ausgeführt.
- Umsetzung: CI-Guard [#526](https://github.com/1719842374/Aktienanalyst/pull/526). Außerdem meldet die Integrity-Routine (Punkt 5) jede Änderung an `enabled`, am Guard-Test oder am Workflow als Alarm: HOLD gegen den Squash und Meldung an Philip.

- 2026-11-26 12:50: #526 Zyklus zu (DC Post-Merge KLAR auf 0247d57b, Ampel ## 12:48). Merkposten: Sagt Philip zu #523 Ja, muss die CI-Sperre (script/test-dcf-flag-off.ts + dcf-calibration-test.yml) im selben PR wie das Einschalten angepasst werden, sonst wird main rot. P3-Nachzug: Pfadfilter um currency-format.ts, lynch-dcf-defaults.ts, listing-units.ts, guard-approved-dcf-calibration.ts, test-buffett-robust.ts ergänzen.

## 2026-12-02 — AAPL-Quelle belegt, analyze-route-Stabschef-Frage gestrichen

- 20:36 Europe/Madrid, Philip (Wortlaut): „Tests mit AAPL statt SAP.DE das passt wiel .DE immer noch yahoo ticker sind rest kann gestriche werden“.
- Die Regel „AAPL statt SAP.DE“ bleibt in [[Regeln/Hard Limits]] und in `.cursor/rules/project-memory.mdc`. Der Vermerk „Datierte Quelle wird nachgetragen; gilt bis Philip anders entscheidet.“ wird ersetzt durch: Quelle: Philip 02.12.2026 20:36 Europe/Madrid, Begründung: .DE sind weiterhin Yahoo-Ticker. Eingeführt mit [#530](https://github.com/1719842374/Aktienanalyst/pull/530) (`0f9335e856688fecf11c53d72aaff54670218744`, 02.12.2026 18:05 +01:00), dort Zeile 36 bzw. Zeile 26.
- Ersatzlos gestrichen: „Vor Änderungen an analyze-route.ts Stabschef fragen (Quelle wird mit Philip geklärt)“. Stand vorher in [[Regeln/Hard Limits]] Zeile 31 und in `.cursor/rules/project-memory.mdc` Zeile 21, eingeführt mit demselben Commit #530. Kein Ersatzsatz.
- `researcher.ts` nicht anfassen bleibt unverändert, einschließlich des Vermerks „Datierte Quelle wird nachgetragen; gilt bis Philip anders entscheidet.“

## 2026-12-02 — zweite .L-Datenquelle bleibt

- 21:18 Europe/Madrid, Philip (Antwort „Beide bleiben“): Regel bleibt, Philip 02.12.2026 21:18 Europe/Madrid. „Keine zweite `.L`-Datenquelle. Datierte Quelle wird nachgetragen; gilt bis Philip anders entscheidet.“ steht in [[Regeln/Hard Limits]] und in `.cursor/rules/project-memory.mdc` byte-gleich zu main `0f9335e8`. Die Zeile auf main nennt nicht „Quelle Philip 18.10.2026 14:15“; diese Angabe wurde nicht eingesetzt.

## 2026-12-02 — ETF-Sperre auf dem Aktien-Dashboard bleibt

- 21:18 Europe/Madrid, Philip (Antwort „Beide bleiben“): Regel bleibt, Philip 02.12.2026 21:18 Europe/Madrid. ETF-Sperre im Code bleibt, kein Code-Ticket. „ETFs bleiben auf dem Aktien-Dashboard gesperrt. Datierte Quelle wird nachgetragen; gilt bis Philip anders entscheidet.“ steht in [[Regeln/Hard Limits]] und in `.cursor/rules/project-memory.mdc` byte-gleich zu main `0f9335e8`. Die Zeile auf main nennt nicht „Quelle Philip 25.10.2026“; diese Angabe wurde nicht eingesetzt.

## 2026-12-02 — Team Ideengenerierung 2

- 22:42 Europe/Madrid, Philip: Team Ideengenerierung 2 ist die 1:1-Kopie von Team 1 (Ideengenerierung) mit denselben Rollen. Gruppe `33e38892-f2e5-4f14-b96f-8083fb1be3bd`. Mitglieder: Analyse-Analyst 2 `348c12ec-2bc7-4d13-b8dc-84813f2c29db`, Infrastruktur-Engineer 2 `203571b7-28e0-484c-86f8-d5dd40fa9a43`, Idea-Inverter 2 `b742911d-43dc-4d37-9a49-3bc39d4d01b2`, Stochastik-Professor 2 `56aa95b7-151b-458c-943b-0c5aa71644ba`.
- Philip, 02.12.2026 22:42 Europe/Madrid, wörtlich: „dupliziere mal das team 1 zu1 mit aktuellem wissenstand Ideengenerierung 2 mit genau gleichen Rollen verteilunge naweisen etc wo das Ideengenerierung team 1 andere abgaen delegieren kann“
- Formulierung Grok Bot, 02.12.2026 22:43: Team 1 darf Aufgaben an Team Ideengenerierung 2 delegieren, wenn eigene Kapazität fehlt oder Arbeit parallel laufen kann. Bei Delegation einen klaren Auftrag mit Kontext, Soll, Akzeptanzkriterien und Abgrenzung schicken, Stabschef in Kenntnis setzen, Doppelarbeit vermeiden. Team 2 meldet an Stabschef und an den Delegierenden zurück. Verantwortung für die Gesamtlösung bleibt bei Team 1.
- Stabschef-Präzisierung: Team 2 arbeitet im selben TEAM-ABLAUF vom 25.11.2026, prüft vor Arbeit main, offene PRs und den Stand von Team 1. Cursor-Plätze von Team 2 zählen zu den teamweit 5 parallelen Cursor-CloudAgents. Der Ablauf vom 25.11.2026 bleibt unverändert gültig.
- Siehe [[Team/Rollen und Ablauf]].
