# Worker „simpleOrder“ für Node.js

Dieser Worker lädt seine Mermaid-Workflow-Definition über `GET /workflowDefinition/{typeName}/{typeVersion}` und weist allen Task-Knoten außer `END` Implementierungen zu. Registriere vor dem Start die Definition aus `../simpleOrder.mmd` über die API. Die API-Initialisierung ist asynchron und wird abgewartet, bevor Methoden zugewiesen werden. Die Beispiel-Task-Implementierungen protokollieren ihre Arbeit und reichen Beispieldaten zur Bestellung über die Task-Payloads weiter.

Die enthaltene `.env` verwendet die lokale Entwicklungs-API-URL und ein Entwicklungs-Token. Passe sie für deine Umgebung an; verwende das Beispiel-Token nicht außerhalb einer lokalen Entwicklungsumgebung.

Starte die API und installiere die Repository-Abhängigkeiten. Registriere die Definition `simpleOrder` in Version `2` und erstelle anschließend eine Instanz (die Beispielwerte aus `.env` sind hier angegeben):

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/2 \
  -H 'Authorization: Bearer development-token'
```

Der Worker verarbeitet nur bereits vorhandene Instanzen; er erstellt keine Workflows. Starte ihn vom Repository-Hauptverzeichnis aus:

```sh
node examples/simpleOrder/nodejs/worker.js
```

Der Worker fragt ausschließlich Workflows vom Typ `simpleOrder`, Version `2`, mit Status `idle` oder `running` ab. Mit Strg+C wird die Abfrage beendet.

## Docker: 10 Worker parallel

Diese Compose-Datei startet nur die Worker und kann unabhängig von der Compose-Datei im Repository-Hauptverzeichnis verwendet werden. Starte die API separat, kopiere `.env.example` nach `.env`, setze `WORKFLOW_API_URL` auf eine aus Docker erreichbare Adresse (für eine API auf dem Host verwende `http://host.docker.internal:3000`) und setze `BEARER_TOKEN` passend zur API. Stelle sicher, dass die konfigurierte Workflow-Definition registriert ist. Führe die folgenden Befehle in diesem Verzeichnis aus:

```sh
cd examples/simpleOrder/nodejs
cp .env.example .env
# Passe .env an API-URL und Bearer-Token an.
docker compose up --build --scale simple-order-node=10
```

Jeder Container lädt die Definition von der konfigurierten API und verarbeitet fortlaufend ausführbare Tasks. Konflikte beim Erstellen von Tasks werden vom SDK behandelt, sodass die zehn Worker sicher um verfügbare Tasks konkurrieren können. Mit Strg+C werden die Worker beendet.
