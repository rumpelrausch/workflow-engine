# Workflow Engine

Ein Node.js-Dienst zur Koordination von Workflows mit MariaDB als Datenbank. Worker laufen extern; dieser Dienst speichert Workflow-Instanzen und Tasks, führt Worker-Prozesse aber weder aus noch steuert er sie.

## Start

Im Entwicklungsmodus wird das Quellverzeichnis in den API-Container eingebunden. Bei Änderungen am Quellcode startet der Dienst automatisch neu:

```bash
docker compose up --build
```

Im Produktionsmodus werden unveränderliche Images verwendet:

```bash
docker compose -f docker-compose.prod.yml up --build -d
```

API- und Datenbank-Ports, Zugangsdaten für die Datenbank, Bearer-Token, Mutex-Laufzeit und interne Mutex-URL werden aus `.env` gelesen. Kopiere `.env.example` nach `.env` und ändere `BEARER_TOKEN` für einen echten Einsatz.

## Infrastruktur

- `api`: HTTP-API- und SSE-Dienst
- `mariadb`: persistente Speicherung von Workflows und Vorlagen
- `mutex`: interner Mutex-Dienst im Arbeitsspeicher; es wird kein Host-Port veröffentlicht

Die MariaDB-Konfiguration liegt in `mariadb/config`, die Datenbankdateien liegen in `mariadb/data`. Diese Verzeichnisse werden außerhalb der Container eingebunden. Beide Compose-Dateien veröffentlichen die API- und MariaDB-Ports aus `.env`.

## Authentifizierung

Für alle API-Anfragen außer der interaktiven Dokumentation, den SSE-Endpunkten und den HTML-Endpunkten für gerenderte Workflows ist Folgendes erforderlich:

```http
Authorization: Bearer <BEARER_TOKEN>
```

`GET /events/workflow/{workflowId}` ist öffentlich und benötigt kein Bearer-Token.
`GET /docs/api` ist öffentlich und stellt eine durchsuchbare, interaktive API-Dokumentation ohne Bereich zum Ausführen von Endpunkten bereit.
`GET /workflowDefinitionEditor` ist öffentlich und zeigt zunächst die gespeicherten Workflow-Definitionen an; durch Auswahl wird eine Definition im Mermaid-Editor mit Live-Vorschau geöffnet. Die ausgewählte Definition wird im URL-Hash gespeichert, sodass Browser-Zurück/Vorwärts und Direktlinks zwischen Liste und Definitionen navigieren. HTML, CSS, JavaScript und Mermaid-Laufzeit werden vollständig von diesem Dienst bereitgestellt, ohne externe Browser-Ressourcen. Beim Speichern erscheint ein Dialog mit den Feldern `Name` und `Version`. Zum Speichern ist ein Bearer-Token erforderlich; die Schaltfläche ist erst nach erfolgreicher Syntaxprüfung aktiv. Die API prüft dieselbe vom Worker-SDK unterstützte Flowchart-Syntax vor dem Speichern erneut.
Definitionen mit zugehörigen Workflow-Instanzen sind schreibgeschützt und können weder überschrieben noch gelöscht werden. Eine Kopie kann unter einem anderen, ungenutzten Namen und einer anderen Version gespeichert werden; die API erzwingt die Instanzprüfung und antwortet bei Konflikten mit 409.
Auch `GET /workflowDefinition/html/{typeName}/{typeVersion}` ist öffentlich und gibt eine HTML-Seite zurück, die die gespeicherte Mermaid-Definition darstellt.
`GET /workflow/html/{id}` stellt die gespeicherte Mermaid-Definition der Workflow-Instanz dar. Unter dem Mermaid-Titel erscheinen die Workflow-ID und der Gesamtstatus. Abgeschlossene Tasks und der `END`-Knoten eines abgeschlossenen Workflows erhalten ein Häkchen-Symbol; fehlerhafte Tasks und der `END`-Knoten eines fehlerhaften Workflows erhalten ein Warnsymbol. Ein Klick auf einen Task mit einem Status ungleich `idle` schaltet rechts neben dem Knoten die Details ein oder aus: Task-Status, gegebenenfalls Fehlermeldung und anschließend die übrige Payload. Ein Klick auf `END` schaltet den Workflow-Status und `workflow_payload` ein oder aus. Die Seite abonniert den Workflow-SSE-Endpunkt und zeichnet nur bei Änderungen an Task-Status, Payload oder Gesamtstatus neu, wobei Scrollposition und geöffnete Detailanzeige erhalten bleiben. Fehlt der Workflow oder die passende Definition für Typ und Version, wird 404 zurückgegeben.

## Vorlagen

Das Vorlagenverzeichnis ist anfangs leer. Vorlagen werden durch `typeName` und die ganzzahlige `typeVersion` identifiziert.

- `GET /workflowDefinition/{typeName}/{typeVersion}`
- `GET /workflowDefinitions`
- `POST /workflowDefinition`
- `POST /workflowDefinition/{typeName}/{typeVersion}` zum Erstellen oder Ersetzen einer Workflow-Definition
- `PATCH /workflowDefinition/{typeName}/{typeVersion}` zum Aktualisieren einer Workflow-Definition
- `DELETE /workflowDefinition/{typeName}/{typeVersion}`

Das Aktualisieren oder Löschen einer Workflow-Definition wird mit 409 abgelehnt, solange Workflow-Instanzen auf ihren Typ und ihre Version verweisen.

Das Feld `definition` einer Vorlage enthält Mermaid-Flowchart-Text. Das Beispiel „simple-order“ ist in [`examples/simpleOrder/simpleOrder.mmd`](examples/simpleOrder/simpleOrder.mmd) definiert:

```mermaid
---
title: Auftrag anlegen (Beispiel 2)
---
graph TD
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    logFinished --> END([END])
```

Zum Erstellen einer Workflow-Instanz muss keine Vorlage vorhanden sein.

## Workflows und Tasks

Workflow-Instanzen bleiben dauerhaft gespeichert. Eine neue Instanz beginnt mit dem Status `idle`, einem leeren `workflowState` und einem Feld `payload`. `POST /workflow/{typeName}/{typeVersion}` kann ein JSON-Feld `payload` enthalten; ohne Angabe ist es `{}`. Jede Instanz hat außerdem vier optionale Zeichenkettenfelder `filterValue1` bis `filterValue4`. Sie werden in MariaDB gespeichert und im Workflow-JSON zurückgegeben; nicht gesetzte Werte sind `null`. Beim Erstellen einer Instanz können diese Felder mitgegeben werden:

```json
{
  "payload": { "source": "checkout", "items": [1, 2] },
  "filterValue1": "customer-123",
  "filterValue2": "region-west"
}
```

Die Werte dürfen höchstens 255 Zeichen lang sein. Die API unterstützt:

- `POST /workflow/{typeName}/{typeVersion}`
- `GET /workflow/{id}`
- `GET /workflowList/maxDays/{maxDays}`
- `GET /workflowList/maxEntries/{maxEntries}`
- `PATCH /workflow/state/{workflowId}/{state}`
- `PATCH /workflow/state/{workflowId}` zum Aktualisieren eines oder mehrerer Filterwerte

Der PATCH-Endpunkt für Filterwerte akzeptiert ein partielles JSON-Objekt mit beliebigen Feldern aus `filterValue1` bis `filterValue4`. Nicht angegebene Werte bleiben unverändert; mit `null` wird ein Feld geleert. Bei Erfolg gibt der Endpunkt 204 zurück und sendet den aktualisierten Workflow-Status an verbundene SSE-Clients.

Beide Workflow-Listen-Endpunkte akzeptieren den optionalen OData-ähnlichen Query-Parameter `$filter`. Ausdrücke können `state`, `typeName`, `typeVersion` und alle Felder `filterValue1` bis `filterValue4` mit `eq`, `ne`, `gt`, `ge`, `lt` oder `le` vergleichen. Zeichenketten für `state` und `typeName` müssen in Anführungszeichen stehen; für `typeVersion` wird eine Ganzzahl verwendet. Wo passend, kann `null` verwendet werden. Numerische Operatoren auf Filterwerten vergleichen deren Zahleninhalt (zum Beispiel `filterValue1 gt 10`); Zeilen mit nichtnumerischen Werten stimmen nicht überein. Vergleiche lassen sich mit `and`, `or`, `not` und Klammern kombinieren. Beispiel:

```text
GET /workflowList/maxEntries/100?$filter=filterValue1%20eq%20'customer-123'%20and%20filterValue2%20ne%20null
```

Es können nur diese sieben Felder verwendet werden. Ungültige Filterausdrücke geben 422 zurück.

Für den Workflow-Status akzeptiert die API die Werte `running`, `finished` und `error`.

Ein Task wird wie folgt erstellt:

```http
POST /workflow/tasks/{workflowId}/{taskName}
Content-Type: application/json

{"payload":{"document":"invoice.pdf"}}
```

Neue Tasks erhalten den Status `assigned`. Doppelte Task-Namen und Konflikte beim Task-Mutex führen zu 409. Mutex-Sperren werden für `TASK_MUTEX_LIFETIME_SECONDS` gehalten (standardmäßig 15 Sekunden) und verwenden den Schlüssel `{workflowId}:{taskName}`.

Der Task-Status wird wie folgt aktualisiert:

```http
PATCH /workflow/tasks/{workflowId}/{taskName}/{state}
Content-Type: application/json

{"payload":{"workerResult":"complete"}}
```

Der Body kann außerdem eine Zeichenkette `conditionResult`, beliebige Felder aus `filterValue1` bis `filterValue4` (Zeichenkette oder `null`) sowie beim Setzen des Status `waiting` den Wert `retryAfterSeconds` enthalten. Das Ergebnis der Bedingung wird im Task-Eintrag unter `workflowState` zurückgegeben. Workflow-Filterwerte werden atomar zusammen mit Task-Status und Payload aktualisiert.

Zulässig sind nur `running`, `finished`, `error`, `retry`, `skipped` und `waiting`. `running` ist aus `assigned`, `retry` oder `running` sowie nach Ablauf der Wartezeit aus `waiting` erlaubt. `waiting` ist aus `running` erlaubt, erfordert ein nicht-negatives ganzzahliges `retryAfterSeconds` und aktualisiert den Task-Zeitstempel. `finished` ist aus `running` oder `finished` erlaubt; `error` aus `running` oder `error`; `retry` aus `error` oder `retry`. Die SDKs verwenden `skipped` für Tasks, die durch einen Entscheidungszweig ausgeschlossen wurden. Ein Task mit Status `retry` reaktiviert den Workflow; Worker führen den Task erneut aus, sobald seine Vorgänger abgeschlossen sind. Ungültige Voraussetzungen oder Filterwerte führen zu 422. Ein ungültiger Status führt zu 428; unbekannte Workflows oder Tasks führen zu 404.

Tasks mit Status `waiting` bleiben Teil eines laufenden Workflows. SDK-Worker rufen sie erst erneut auf, wenn `now - updateDate >= retryAfterSeconds` gilt; `waiting` selbst schlägt weder Task noch Workflow fehl.

Mermaid-Rautenknoten (zum Beispiel `check{Check}`) sind Entscheidungstasks. Ihre Task-Methode muss eine Zeichenkette `conditionResult` zurückgeben; sie wird unter `workflowState[taskName].conditionResult` gespeichert. Ausgehende beschriftete Kanten wie `check -->|approved| accept` werden ausgewählt, wenn ihre Beschriftung exakt dem Ergebnis entspricht. Nicht ausgewählte Tasks erhalten den Status `skipped`. Nachgelagerte Tasks werden ausführbar, sobald alle aktiven Vorgänger abgeschlossen sind.

Wird die Verbindung bei einer Anfrage zum Erstellen eines Tasks getrennt, bevor die Datenbanktransaktion abgeschlossen ist, wird die Anfrage abgebrochen und es bleiben keine Task-Daten erhalten.

## Überwachung

Öffne einen SSE-Stream:

```text
GET /events/workflow/{workflowId}
Accept: text/event-stream
```

Der Stream sendet sofort den vollständigen Workflow-Status und erneut bei Änderungen des Workflow-Status oder beim Hinzufügen beziehungsweise Aktualisieren von Tasks. SSE und HTTP verwenden denselben Express-Prozess, der für mindestens 50 gleichzeitige Verbindungen ausgelegt ist.

## API-Spezifikation

`GET /docs/api` liefert die interaktive API-Dokumentation; `GET /meta` gibt das OpenAPI-JSON-Dokument zurück. Für den JSON-Endpunkt ist ein Bearer-Token erforderlich.

## Worker-SDKs

Die Worker-SDKs für Node.js und PHP 8, Nutzungsbeispiele und die unterstützte Mermaid-Flowchart-Syntax sind in der [`SDK/README_DE.md`](SDK/README_DE.md) dokumentiert.
Das [PHP-8-Beispiel „simple-order“](examples/simpleOrder/php8/README_DE.md) enthält einen Docker-Worker.
Die [Node.js-Version des Beispiels „simple-order“](examples/simpleOrder/nodejs/README_DE.md) beschreibt den Betrieb von zehn Docker-Worker-Replikaten.
