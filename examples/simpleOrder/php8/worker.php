<?php
declare(strict_types=1);

require_once dirname(__DIR__, 3) . '/SDK/PHP8/WorkflowWorker.php';

function readWorkflow(string $workflowStateJson): array
{
    return json_decode($workflowStateJson, true, 512, JSON_THROW_ON_ERROR);
}

function completed(array $payload = [], array $additionalParams = []): string
{
    return json_encode(
        array_merge(['state' => 'finished', 'payload' => $payload], $additionalParams),
        JSON_THROW_ON_ERROR
    );
}

$apiUrl = getenv('WORKFLOW_API_URL');
$token = getenv('BEARER_TOKEN');
$typeName = getenv('WORKFLOW_TYPE_NAME') ?: 'simpleOrder';
$typeVersion = (int)(getenv('WORKFLOW_TYPE_VERSION') ?: '2');
$pollIntervalMs = (int)(getenv('WORKFLOW_POLL_INTERVAL_MS') ?: '1000');
$maxEntries = (int)(getenv('WORKFLOW_MAX_ENTRIES') ?: '100');

if ($apiUrl === false || $apiUrl === '') {
    throw new RuntimeException('WORKFLOW_API_URL is required');
}
if ($token === false || $token === '') {
    throw new RuntimeException('BEARER_TOKEN is required');
}

$worker = new WorkflowWorker($apiUrl, $token, $pollIntervalMs, $maxEntries);
$definitionSource = getenv('WORKFLOW_DEFINITION_SOURCE') ?: 'file';
if ($definitionSource === 'api') {
    $worker->initializeFromApi($typeName, $typeVersion);
} elseif ($definitionSource === 'file') {
    $definitionPath = dirname(__DIR__) . '/simpleOrder.mmd';
    $worker->initializeWithMermaid($typeName, $typeVersion, file_get_contents($definitionPath));
} else {
    throw new InvalidArgumentException('WORKFLOW_DEFINITION_SOURCE must be "file" or "api"');
}

$worker->setOneShot(true);
$worker->assignMethod('loadData', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $order = [
        'customer' => 'Example Customer',
        'items' => [['sku' => 'BOOK-001', 'quantity' => 2]]
    ];
    echo "Loaded example order for workflow {$workflow['id']}\n";
    return completed(['order' => $order]);
});
$worker->assignMethod('createOrder', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $input = $workflow['workflowState']['loadData']['payload']['order'];
    $orderId = 'SO-' . $workflow['id'];
    echo "Created order $orderId for {$input['customer']}\n";
    return completed(
        ['orderId' => $orderId, 'order' => $input],
        ['filterValue2' => $orderId]
    );
});
$worker->assignMethod('determineDocType', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $orderId = $workflow['workflowState']['createOrder']['payload']['orderId'];
    echo "Selected PDF format for $orderId\n";
    return completed(['documentType' => 'pdf'], ['conditionResult' => 'xml']);
});
$worker->assignMethod('createOrderPdf', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $orderId = $workflow['workflowState']['createOrder']['payload']['orderId'];
    $pdfPath = "orders/$orderId.pdf";
    echo "Generated example PDF reference $pdfPath\n";
    return completed(['orderId' => $orderId, 'pdfPath' => $pdfPath]);
});
$worker->assignMethod('createOrderXml', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $orderId = $workflow['workflowState']['createOrder']['payload']['orderId'];
    $xmlPath = "orders/$orderId.xml";
    echo "Generated example XML reference $xmlPath\n";
    return completed(['orderId' => $orderId, 'xmlPath' => $xmlPath]);
});
$worker->assignMethod('logFinished', static function (string $workflowStateJson): string {
    $workflow = readWorkflow($workflowStateJson);
    $orderId = $workflow['workflowState']['createOrder']['payload']['orderId'];
    $documentType = $workflow['workflowState']['determineDocType']['conditionResult'];
    $documentPath = $documentType === 'pdf'
        ? $workflow['workflowState']['createOrderPdf']['payload']['pdfPath']
        : $workflow['workflowState']['createOrderXml']['payload']['xmlPath'];
    echo 'Finished ' . $orderId . '; ' . strtoupper($documentType) . " reference: $documentPath\n";
    return completed([
        'orderId' => $orderId,
        'documentType' => $documentType,
        'documentPath' => $documentPath,
        'logged' => true
    ]);
});

if (!$worker->isComplete()) {
    throw new RuntimeException('The simpleOrder workflow is missing task method assignments');
}

echo "Polling for $typeName workflows\n";
$worker->run();
