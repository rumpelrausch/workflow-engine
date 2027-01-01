# Workflow-Worker-SDKs

Die SDKs befinden sich in `Nodejs/` und `PHP8/`. Jeder Worker ist für genau einen Workflow-Typ und eine Version konfiguriert. Er fragt vorhandene Workflow-Instanzen ab und führt Tasks aus, erstellt aber selbst keine Instanzen.

## Format der Workflow-Definition

Definitionen verwenden ein gerichtetes Mermaid-Flowchart mit einem Knoten oder einer Kante pro Zeile. Die Knoten-ID ist zugleich die Task-ID. `END` ist erforderlich, muss ein Senkenknoten sein und ist kein Task. Jeder Task-Knoten muss einen Pfad zu `END` haben; Zyklen sind unzulässig. Entscheidungsrauten wählen beschriftete Zweige anhand ihres `conditionResult` aus. Ein Knoten mit mehreren aktiven Vorgängern wartet, bis alle abgeschlossen sind.

Knotenbeschriftungen dienen nur der Anzeige; das SDK startet Tasks mit einer leeren Payload. Die Definition für „simple-order“ liegt in [`examples/simpleOrder/simpleOrder.mmd`](../examples/simpleOrder/simpleOrder.mmd) und wird über die Workflow-Definitions-API registriert:

```mermaid
---
title: Auftrag anlegen (Beispiel 2)
---
graph TD
    logStart --> logFinished
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    determineDocType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])
```

Der Parser unterstützt derzeit die Richtungsangaben `flowchart` und `graph`, gängige Knotenformen sowie die Kantenoperatoren `-->`, `---`, `==>` und `-.->` (optional mit Beschriftung in der Form `|text|`). Ein Rautenknoten (`{...}`) gilt als Entscheidung: Erfolgreiche Ergebnisse müssen eine Zeichenkette `conditionResult` enthalten, die exakt einer ausgehenden Kantenbeschriftung entspricht. Unbeschriftete ausgehende Kanten bleiben immer aktiv. Jede Kante muss in einer eigenen Zeile stehen.

## Öffentliche SDK-Methoden

| Methode | Node.js | PHP 8 | Zweck |
| --- | --- | --- | --- |
| Konstruktor | `new WorkflowWorker(options)` | `new WorkflowWorker(apiUrl, token, pollIntervalMs = 1000, onError = null)` | Konfiguration des API-Zugriffs und des Abfrageintervalls. Node.js-Optionen: `apiUrl`, `token` und `pollIntervalMs`. |
| `initializeFromApi(typeName, typeVersion)` | asynchron; muss abgewartet werden | direkt | Lädt und validiert die Mermaid-Definition des Typs über die API. |
| `assignMethod(taskId, functionOrCallable, maxRunningSeconds)` | direkt | direkt | Weist einem Task-Knoten außer `END` eine Implementierung und maximale Laufzeit zu. |
| `isComplete()` | direkt | direkt | Gibt zurück, ob für jeden Task-Knoten eine Implementierung zugewiesen wurde. |
| `run(maxLoops)` | asynchron; akzeptiert optionale nicht-negative Ganzzahl | blockierend; akzeptiert `?int $maxLoops = null` | Startet Abfrage und Ausführung der Workflows. `maxLoops` begrenzt die Task-Methodenaufrufe dieses Aufrufs; ohne Angabe läuft die Abfrage unbegrenzt. |
| `stop()` | direkt | direkt | Fordert an, die Abfrageschleife nach dem aktuellen Vorgang zu beenden. |

Initialisierung und Zuweisung geben die Worker-Instanz zurück und können verkettet werden. Node.js exportiert `WorkflowApiError` mit einer `status`-Eigenschaft und `MustRetryError`; PHP stellt `WorkflowApiException` mit `statusCode` und `MustRetryException` bereit.
Da `initializeFromApi()` eine HTTP-Anfrage ausführt, muss das Promise abgewartet werden, bevor `assignMethod()` aufgerufen wird.

## Signatur des Task-Callbacks

`assignMethod(taskId, callback)` bindet eine Funktion beziehungsweise Callable an einen Mermaid-Task. Das SDK ruft sie auf, nachdem der Task auf `running` gesetzt wurde, und übergibt den vollständigen Workflowzustand als nativen Wert:

```text
Node.js: (workflowState: object) => string | Promise<string>
PHP 8:   callable(array $workflowState): string
```

Der oberste Workflowzustand hat folgende Form (PHP 8 erhält ihn als assoziatives Array):

```ts
type WorkflowState = {
  id: number;
  typeName: string;
  typeVersion: number;
  createDate: number;
  updateDate: number;
  state: "idle" | "running" | "finished" | "error";
  filterValue1?: string | null;
  filterValue2?: string | null;
  filterValue3?: string | null;
  filterValue4?: string | null;
  payload: Record<string, unknown>;
  taskStates: Record<string, {
    state: "assigned" | "running" | "finished" | "error" | "retry" | "skipped" | "waiting";
    createdAt: number;
    updateDate: number;
    retryAfterSeconds?: number;
    payload: Record<string, unknown>;
    conditionResult?: string;
  }>;
};
```

Die Eigenschaft `taskStates` ordnet Task-IDs ihren Snapshots zu. Wartende Einträge enthalten außerdem `retryAfterSeconds`; bei Entscheidungstasks kann `conditionResult` vorhanden sein.

`maxRunningSeconds` ist in Node.js standardmäßig 600 Sekunden und in PHP 8 60 Sekunden; der Wert kann pro Task überschrieben werden. Das SDK vergleicht während der Abfrage und nach Rückkehr des Callbacks die aktuelle Zeit mit dem gespeicherten `createdAt` des Tasks. Bei Überschreitung wird der Status `error` mit `{"errorMessage":"Task exceeded max. run time (<limit> seconds)."}` gespeichert. Es wird kein Timer verwendet; ein laufender Callback wird daher nicht unterbrochen.

Der Callback muss eine JSON-Zeichenkette mit einem Objekt dieser Form zurückgeben:

```jsonc
{
  "state": "finished", // erfolgreiche Ausführung oder "error"
  "payload": {}, // optional; Standardwert ist {}
  "conditionResult": "pdf", // optional, außer bei erfolgreichen Entscheidungsrauten
  "filterValue1": "customer-123", // optional; jeder Wert kann eine Zeichenkette oder null sein
  "filterValue2": null,
  "filterValue3": null,
  "filterValue4": null
}
```

`conditionResult` ist eine Eigenschaft des Ergebnisses auf oberster Ebene und gehört nicht in `payload`. Bei einem erfolgreichen Entscheidungstask ist die Zeichenkette erforderlich und muss exakt einer ausgehenden Kantenbeschriftung entsprechen; unbeschriftete ausgehende Kanten bleiben aktiv. Tasks nicht ausgewählter Zweige werden als `skipped` gespeichert. Filterwerte werden in der Workflow-Instanz persistiert und dürfen höchstens 255 Zeichen lang sein. Eine ausgelöste Ausnahme oder ein ungültiges Ergebnis wird als Task mit Status `error` und einer `errorMessage` in der Payload gespeichert. Auch die explizite Rückgabe von `"error"` markiert den Workflow als fehlerhaft.

Mit `MustRetryError` in Node.js oder `MustRetryException` in PHP 8 kann ein Task ohne Fehlerstatus zurückgestellt werden:

```js
throw new MustRetryError(30);
```

```php
throw new MustRetryException(30);
```

Das ganzzahlige Argument ist `retryAfterSeconds`. Das SDK setzt den Task auf `waiting` und aktualisiert sein persistiertes `updateDate`. Der Callback wird erst erneut aufgerufen, wenn `now - updateDate >= retryAfterSeconds` gilt.

## Node.js

```js
const { WorkflowWorker } = require("./SDK/Nodejs/workflow-worker");

const worker = new WorkflowWorker({
  apiUrl: process.env.WORKFLOW_API_URL,
  token: process.env.BEARER_TOKEN,
  pollIntervalMs: 1000
});

await worker.initializeFromApi("document-review", 1);
worker.assignMethod("validate", async workflowState => {
  return JSON.stringify({
    state: "finished",
    payload: { valid: true, workflowId: workflowState.id }
  });
});
worker.assignMethod("save", async () => JSON.stringify({
  state: "finished",
  payload: { saved: true }
}));

if (!worker.isComplete()) throw new Error("Worker has missing task assignments");
await worker.run(10);
```

Worker laden und validieren ihre Mermaid-Definition über die Workflow-Definitions-API. Eingabe, Rückgabefelder und Entscheidungsverhalten sind unter [Signatur des Task-Callbacks](#signatur-des-task-callbacks) beschrieben. Node.js `run(10)` und PHP `$worker->run(10)` kehren nach zehn Task-Methodenaufrufen regulär zurück; null beendet den Aufruf ohne Methodenaufruf. Ohne `maxLoops` wird bis zum Aufruf von `stop()` weiter abgefragt.

## PHP 8

```php
<?php
require_once __DIR__ . '/SDK/PHP8/WorkflowWorker.php';

$worker = new WorkflowWorker(
    getenv('WORKFLOW_API_URL'),
    getenv('BEARER_TOKEN'),
    pollIntervalMs: 1000
);

$worker->initializeFromApi('document-review', 1);
$worker->assignMethod('validate', static function (array $workflowState): string {
    return json_encode([
        'state' => 'finished',
        'payload' => ['valid' => true, 'workflowId' => $workflowState['id']]
    ], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('save', static fn(array $workflowState): string =>
    json_encode(['state' => 'finished', 'payload' => ['saved' => true]], JSON_THROW_ON_ERROR)
);

if (!$worker->isComplete()) {
    throw new RuntimeException('Worker has missing task assignments');
}
$worker->run();
```

Worker laden und validieren ihre Mermaid-Definition über die Workflow-Definitions-API. Eingabe, Rückgabefelder und Entscheidungsverhalten sind unter [Signatur des Task-Callbacks](#signatur-des-task-callbacks) beschrieben. Eine nicht-negative `maxLoops`-Angabe lässt `run()` nach dieser Anzahl von Task-Methodenaufrufen regulär zurückkehren; ohne Angabe läuft die Abfrageschleife bis zum Aufruf von `stop()` weiter.

### PHP-8-Tests in Docker ausführen

Führe die PHP-SDK-Tests vom Repository-Hauptverzeichnis aus. Sie verwenden eine Fake-API und benötigen weder die Engine noch MariaDB oder eine lokale PHP-Installation. Das Skript entfernt anschließend Test-Container, Netzwerk und Volume:

```sh
./test/php8/run-tests.sh
```

## Ablauf eines Worker-Zyklus

Worker fragen bis zu 100 Workflow-Listeneinträge für den konfigurierten `typeName` und `typeVersion` ab, beschränkt auf Instanzen mit Status `idle` oder `running`, wobei laufende Workflows Vorrang haben. Sie erstellen nur Tasks, deren Graph-Voraussetzungen erfüllt sind, verwenden den Task-Erstellungsendpunkt zur Koordination konkurrierender Worker, setzen Tasks auf `running`, rufen die zugewiesene Methode auf und speichern deren Status und Payload. Tasks mit Status `retry` werden erneut ausgeführt, sobald sie im Graph ausführbar sind; wartende Tasks erst nach Ablauf ihres persistierten Retry-Intervalls. Wird ein fehlerhafter Task auf `retry` gesetzt, wird der Workflow reaktiviert. Das SDK setzt Workflow-Instanzen bei Bedarf auf `running`, `finished` oder `error`.
