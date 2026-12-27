# Worker „simpleOrder“ für PHP 8

Dieser containerisierte PHP-8-Worker verhält sich wie das Node.js-Beispiel: Er lädt die registrierte Mermaid-Definition über die API, verarbeitet vorhandene `simpleOrder`-Workflows fortlaufend und wählt zufällig den PDF-, XML- oder TXT-Entscheidungszweig aus. Registriere vor dem Start die Definition aus `../simpleOrder.mmd`. Die Ausführung jedes Tasks dauert etwa zwei Sekunden und entspricht damit dem Node.js-Beispiel.

Kopiere die Beispiel-Umgebungsdatei und passe ihr Bearer-Token an das `BEARER_TOKEN` der API an:

```sh
cp examples/simpleOrder/php8/.env.example examples/simpleOrder/php8/.env
```

Diese Compose-Datei startet nur den Worker und ist unabhängig von der Compose-Datei im Repository-Hauptverzeichnis. Starte die API separat, konfiguriere `WORKFLOW_API_URL` in der `.env` dieses Beispiels auf eine aus Docker erreichbare Adresse (in der Vorlage ist `http://host.docker.internal:3000` eingetragen) und setze `BEARER_TOKEN` passend zur API. Starte den Worker mit folgenden Befehlen:

```sh
cd examples/simpleOrder/php8
docker compose up --build --scale simple-order-php=10
```

Der Worker fragt ausschließlich den konfigurierten Typ und die konfigurierte Version ab; Workflow-Instanzen erstellt er nicht. Erstelle eine Workflow-Instanz `simpleOrder` in Version `2` mit der erreichbaren Host-URL der API und dem passenden Bearer-Token:

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/2 \
  -H 'Authorization: Bearer development-token'
```

Wenn die API anders konfiguriert ist, passe URL und Token in der `.env` des Beispiels an.
