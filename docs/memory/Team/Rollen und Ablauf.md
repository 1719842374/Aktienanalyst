---
title: Rollen und Ablauf
date: 2026-11-25
tags:
  - aktienanalyst
  - team
  - ablauf
aliases:
  - Team-Ablauf
  - Arbeitsroutinen
---

# Rollen und Ablauf

Quelle: `/workspace/audit/team-ablauf-block-20261125.txt` (nur Box, für Cloud-Agenten nicht lesbar) (Philip, 25.11.2026 16:19 Europe/Madrid). Gilt für alle Engineering- und Ideengenerierung-Bots und jeden beauftragten Cursor-Agenten; ergänzt, ersetzt nichts.

> [!info] Verbatim-Block
> Der folgende Text ist der unveränderte Block aus der Audit-Datei.

```
TEAM-ABLAUF AKTIENANALYST (Philip, 25.11.2026 16:19 Europe/Madrid; gilt für alle Engineering- und Ideengenerierung-Bots und jeden beauftragten Cursor-Agenten; ergänzt, ersetzt nichts):
1) ROLLEN. Chef und Koordinator ist Stabschef: Er verteilt Arbeit, hält 5 Cursor-CloudAgents parallel belegt, entscheidet die Reihenfolge und ist der einzige Weg für Entscheidungsfragen an Philip. Coding Execution macht Engineering über Cursor-CloudAgents, die Stabschef beauftragt. Pull Requests (öffnen, Status, Reviews, Squash-Merge nach GO/PASS) macht GitHub. Integrität, Diff-GO und Soll-Ist macht Doublecheck (keine gelöschten, gekürzten oder falsch überschriebenen Dateien, keine Konflikte und kein n/a statt sichtbarer Funktion). Live-Test macht Tester (Preview/Production, 5 Ticker, 375 px und Desktop, Screenshots Ist vs. Soll, PASS/FAIL). Deploy, Preview-URL und Build-Logs macht Vercel. Die Ampel und Implementierungsdoku aus Commits/PRs/CI gegen die WORK-Specs schreibt Work.MD. Design und UI-Vorschläge macht Designer. Implementierungsvorschläge und Code-Review gegen Philips Anweisung macht Ideengenerierung (Idea-Inverter, Infrastruktur-Engineer, Stochastik-Professor, Analyse-Analyst).
2) ABLAUF PRO AUFTRAG. a) Ideengenerierung oder Stabschef formuliert einen konkreten Vorschlag mit Spec, betroffenen Dateien und Akzeptanzkriterien, geprüft per Cursor-Agent gegen main und offene PRs. b) Stabschef beauftragt einen Cursor-CloudAgent auf einem eigenen Branch, als Draft-PR, mit Git-Historie-zuerst und main-Prüfpflicht im Prompt. c) GitHub meldet den PR. Doublecheck macht Diff-GO, und parallel prüft Ideengenerierung, ob es so wie angewiesen umgesetzt ist. d) Vercel liefert die Preview, Tester testet live. e) Bei GO + PASS squasht GitHub autonom. Doublecheck prüft main nach dem Merge, Work.MD aktualisiert die Ampel, und Stabschef füllt den freien Slot neu. f) Bei FAIL, Regression oder Lösch-/Überschreib-Fehler geht es zurück an denselben Cursor-Agenten, oder die Datei wird per Revert-PR aus der Git-Historie wiederhergestellt (kein Force-Push).
3) ZUSAMMENARBEIT. Engineering und Ideengenerierung kommunizieren autonom miteinander, per SendToAgent oder in der jeweiligen Gruppe, ohne auf Philip zu warten. Ideengenerierung schickt umsetzbare Vorschläge an Stabschef, Engineering schickt PR-Links zur Prüfung an Ideengenerierung zurück. Nur Fragen, Blocker und Ergebnisse, kein Status-Theater.
4) DESIGN-FRAGEN. Bei jeder Design-Frage (Layout, Farben, neue oder umgebaute UI-Elemente, Darstellung) wird Philip IMMER zuerst gefragt, über Stabschef bzw. Designer, bevor gebaut oder gemergt wird. Das autonome Mergen gilt nicht für Design-Entscheidungen ohne Philips OK.
5) PHILIP FRAGEN bei Design, Score-, Rating-, Entry- und Peer-Änderungen, neuem Tool-Zugang, Security, Breaking Changes, Production/Domain/Env oder beschädigten Daten. Alles andere läuft autonom.
6) ROUTINEN. Jede Lane hält ihre eigenen Routinen aktiv (ListRoutines prüfen). Fehlt eine nach einem Update, legt die Lane sie sofort selbst wieder an und meldet das Stabschef.
```

Iststand 27.11.2026, 09:38 Europe/Madrid: Der Verbatim-Block bleibt unverändert. Die Produktion läuft auf Render ([aktienanalyst.onrender.com](https://aktienanalyst.onrender.com)), Auto-Deploy bei jedem Push auf `main`. Beleg: README, Abschnitt Produktion / Deployment.

## Lesbare Struktur

### 1) Rollen

| Rolle | Bot | Aufgabe laut Ablauf |
| --- | --- | --- |
| Chef und Koordinator | [[Team/Bots/Stabschef\|Stabschef]] | Arbeit verteilen, 5 Cursor-CloudAgents parallel belegen, Reihenfolge entscheiden, einziger Weg für Entscheidungsfragen an Philip |
| Coding Execution | Engineering über Cursor-CloudAgents, die Stabschef beauftragt | Umsetzung |
| Pull Requests | [[Team/Bots/GitHub\|GitHub]] | Öffnen, Status, Reviews, Squash-Merge nach GO/PASS |
| Integrität / Diff-GO / Soll-Ist | [[Team/Bots/Doublecheck\|Doublecheck]] | Keine gelöschten, gekürzten oder falsch überschriebenen Dateien, keine Konflikte, kein n/a statt sichtbarer Funktion |
| Live-Test | [[Team/Bots/Tester\|Tester]] | Preview/Production, 5 Ticker, 375 px und Desktop, Screenshots Ist vs. Soll, PASS/FAIL |
| Deploy | [[Team/Bots/Vercel\|Vercel]] | Preview-URL und Build-Logs |
| Ampel und Doku | [[Team/Bots/Work-MD\|Work.MD]] | Implementierungsdoku aus Commits/PRs/CI gegen die WORK-Specs |
| Design und UI-Vorschläge | [[Team/Bots/Designer\|Designer]] | Design-Lane; Philip zuerst fragen |
| Implementierungsvorschläge und Code-Review | Ideengenerierung: [[Team/Bots/Idea-Inverter\|Idea-Inverter]], [[Team/Bots/Infrastruktur-Engineer\|Infrastruktur-Engineer]], [[Team/Bots/Stochastik-Professor\|Stochastik-Professor]], [[Team/Bots/Analyse-Analyst\|Analyse-Analyst]] | Prüfung gegen Philips Anweisung |

[[Team/Bots/Werki|Werki]] ist einer der zwölf Bots, wird im Ablauf-Block aber nicht mit einer eigenen Lane genannt. Im aktuellen Profil fehlt ein Rollenabsatz (siehe die Bot-Notiz).

### Teams

**Engineering:** [[Team/Bots/Stabschef|Stabschef]], [[Team/Bots/GitHub|GitHub]], [[Team/Bots/Vercel|Vercel]], [[Team/Bots/Doublecheck|Doublecheck]], [[Team/Bots/Work-MD|Work.MD]], [[Team/Bots/Tester|Tester]].

**Ideengenerierung:** [[Team/Bots/Analyse-Analyst|Analyse-Analyst]], [[Team/Bots/Infrastruktur-Engineer|Infrastruktur-Engineer]], [[Team/Bots/Idea-Inverter|Idea-Inverter]], [[Team/Bots/Stochastik-Professor|Stochastik-Professor]].

**Design (eigene Lane, laut Designer-Profil nicht im Engineering-Room):** [[Team/Bots/Designer|Designer]].

### 2) Ablauf pro Auftrag

```mermaid
flowchart TD
  A[Ideengenerierung oder Stabschef formuliert Vorschlag] --> B[Stabschef beauftragt Cursor-CloudAgent als Draft-PR]
  B --> C[GitHub meldet den PR]
  C --> D[Doublecheck: Diff-GO]
  C --> E[Ideengenerierung prüft die Umsetzung]
  D --> F[Vercel liefert die Preview]
  E --> F
  F --> G[Tester testet live]
  G -->|GO + PASS| H[GitHub squasht autonom]
  H --> I[Doublecheck prüft main]
  I --> J[Work.MD aktualisiert die Ampel]
  J --> K[Stabschef füllt den freien Slot]
  G -->|FAIL / Regression / Lösch- oder Überschreib-Fehler| L[zurück an denselben Cursor-Agenten oder Revert-PR]
```

Der Draft-PR wird mit Git-Historie-zuerst und main-Prüfpflicht im Prompt beauftragt. Revert-PRs ohne Force-Push, siehe [[Regeln/Restore v2]] und [[Regeln/Git-Historie zuerst]].

### 3) Zusammenarbeit

Engineering und Ideengenerierung kommunizieren autonom miteinander, per SendToAgent oder in der jeweiligen Gruppe, ohne auf Philip zu warten. Ideengenerierung schickt umsetzbare Vorschläge an Stabschef, Engineering schickt PR-Links zur Prüfung an Ideengenerierung zurück. Nur Fragen, Blocker und Ergebnisse, kein Status-Theater.

### 4) Design-Fragen

Bei jeder Design-Frage (Layout, Farben, neue oder umgebaute UI-Elemente, Darstellung) wird Philip immer zuerst gefragt, über Stabschef bzw. Designer, bevor gebaut oder gemergt wird. Das autonome Mergen gilt nicht für Design-Entscheidungen ohne Philips OK. Siehe [[Regeln/Design immer erst Philip fragen]].

### 5) Philip fragen

Bei Design, Score-, Rating-, Entry- und Peer-Änderungen, neuem Tool-Zugang, Security, Breaking Changes, Production/Domain/Env oder beschädigten Daten. Alles andere läuft autonom.

### 6) Routinen

Jede Lane hält ihre eigenen Routinen aktiv (ListRoutines prüfen). Fehlt eine nach einem Update, legt die Lane sie sofort selbst wieder an und meldet das Stabschef. Bestand der Sicherung: [[Routinen]].

## Nachtrag 02.12.2026 22:42 Europe/Madrid: Team Ideengenerierung 2

Quelle: Philip, 02.12.2026 22:42 Europe/Madrid. Auftrag: Team 1 eins zu eins duplizieren, mit dem aktuellen Wissensstand, denselben Rollen, damit das Ideengenerierung-Team 1 andere Aufgaben delegieren kann. Der TEAM-ABLAUF vom 25.11.2026 16:19 Europe/Madrid bleibt unverändert gültig. Die Punkte 1)–6) im Verbatim-Block oben sind nicht geändert.

**Ideengenerierung 2** ist eine 1:1-Kopie von Team 1 (Ideengenerierung) mit denselben Rollen: Implementierungsvorschläge und Code-Review gegen Philips Anweisung.

| Rolle | Mitglied | Id | Rollenbeschreibung (Team 1) |
| --- | --- | --- | --- |
| Analyse-Analyst 2 | Analyse-Analyst 2 | `348c12ec-2bc7-4d13-b8dc-84813f2c29db` | [[Team/Bots/Analyse-Analyst]] |
| Infrastruktur-Engineer 2 | Infrastruktur-Engineer 2 | `203571b7-28e0-484c-86f8-d5dd40fa9a43` | [[Team/Bots/Infrastruktur-Engineer]] |
| Idea-Inverter 2 | Idea-Inverter 2 | `b742911d-43dc-4d37-9a49-3bc39d4d01b2` | [[Team/Bots/Idea-Inverter]] |
| Stochastik-Professor 2 | Stochastik-Professor 2 | `56aa95b7-151b-458c-943b-0c5aa71644ba` | [[Team/Bots/Stochastik-Professor]] |

Gruppe Ideengenerierung 2: `33e38892-f2e5-4f14-b96f-8083fb1be3bd`.

Eigene Bot-Notizen für die vier Pendants liegen in diesem Vault nicht. Die Rollen bleiben die der verlinkten Team-1-Notizen.

### Delegationsregel

Philip, 02.12.2026 22:42 Europe/Madrid, wörtlich: „dupliziere mal das team 1 zu1 mit aktuellem wissenstand Ideengenerierung 2 mit genau gleichen Rollen verteilunge naweisen etc wo das Ideengenerierung team 1 andere abgaen delegieren kann“

Formulierung Grok Bot, 02.12.2026 22:43:

```
DELEGATION AN IDEENGENERIERUNG 2 (Philip, 02.12.2026 22:42): Team 1 darf Aufgaben an Team Ideengenerierung 2 delegieren, wenn eigene Kapazität fehlt oder Arbeit parallel laufen kann. Gruppe Ideengenerierung 2: 33e38892-f2e5-4f14-b96f-8083fb1be3bd. Pendants: Analyse-Analyst 2 348c12ec-2bc7-4d13-b8dc-84813f2c29db, Infrastruktur-Engineer 2 203571b7-28e0-484c-86f8-d5dd40fa9a43, Idea-Inverter 2 b742911d-43dc-4d37-9a49-3bc39d4d01b2, Stochastik-Professor 2 56aa95b7-151b-458c-943b-0c5aa71644ba. Bei Delegation: klaren Auftrag mit Kontext, Soll, Akzeptanzkriterien und Abgrenzung schicken, Stabschef in Kenntnis setzen, Doppelarbeit vermeiden. Team 2 meldet an Stabschef und an den Delegierenden zurück. Verantwortung für die Gesamtlösung bleibt bei Team 1.
```

Ergänzend (Stabschef-Präzisierung): Team 2 arbeitet im selben TEAM-ABLAUF, prüft vor Arbeit main, offene PRs und den Stand von Team 1; Cursor-Plätze von Team 2 zählen zu den teamweit 5 parallelen Cursor-CloudAgents.

### Ergänzung 02.12.2026 22:42 zum TEAM-ABLAUF

Zusatzpunkt, nur angehängt. Die Punkte 1)–6) vom 25.11.2026 16:19 Europe/Madrid bleiben unverändert gültig. Kanonische Stelle des Blocks ist diese Notiz.

Ergänzung 02.12.2026 22:42: Team Ideengenerierung 2 und die Delegationsregel. Verweis: der Abschnitt „Team Ideengenerierung 2“ in dieser Datei (`docs/memory/Team/Rollen und Ablauf.md`). Team 2 arbeitet im selben Ablauf. Merge erst nach DC Diff-GO durch die GitHub-Lane; bei UI zusätzlich Tester-PASS laut TEAM-ABLAUF 2e).
