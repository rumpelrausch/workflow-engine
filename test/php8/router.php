<?php
declare(strict_types=1);

const STATE_PATH = '/tmp/workflow-php-tests/workflow.json';
const TEST_TOKEN = 'php-sdk-test-token';

function respond(int $status, $body = null): never
{
    http_response_code($status);
    if ($body !== null) {
        header('Content-Type: application/json');
        echo json_encode($body, JSON_THROW_ON_ERROR);
    }
    exit;
}

function newWorkflow(): stdClass
{
    return (object)[
        'id' => 101,
        'typeName' => 'sample',
        'typeVersion' => 1,
        'state' => 'idle',
        'workflowState' => (object)[]
    ];
}

function readWorkflow(): stdClass
{
    if (!is_file(STATE_PATH)) {
        return newWorkflow();
    }
    return json_decode(file_get_contents(STATE_PATH), false, 512, JSON_THROW_ON_ERROR);
}

function writeWorkflow(stdClass $workflow): void
{
    file_put_contents(STATE_PATH, json_encode($workflow, JSON_THROW_ON_ERROR));
}

$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($path === '/__ready' && $method === 'GET') {
    respond(200, ['ready' => true]);
}
if ($path === '/__reset' && $method === 'POST') {
    $workflow = newWorkflow();
    writeWorkflow($workflow);
    respond(200, $workflow);
}
if ($path === '/__stale' && $method === 'POST') {
    $workflow = newWorkflow();
    $workflow->state = 'running';
    $workflow->workflowState->choose = (object)[
        'state' => 'running',
        'createdAt' => time() - 2,
        'updateDate' => time(),
        'payload' => (object)[]
    ];
    writeWorkflow($workflow);
    respond(200, $workflow);
}
if ($path === '/__ageWaiting' && $method === 'POST') {
    $workflow = readWorkflow();
    $workflow->workflowState->choose->updateDate =
        time() - $workflow->workflowState->choose->retryAfterSeconds;
    writeWorkflow($workflow);
    respond(200, $workflow);
}
if ($path === '/__state' && $method === 'GET') {
    respond(200, readWorkflow());
}
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer ' . TEST_TOKEN) {
    respond(401, ['error' => 'unauthorized']);
}

$segments = array_map(
    'rawurldecode',
    array_values(array_filter(explode('/', trim($path, '/')), static fn(string $part): bool => $part !== ''))
);

if ($method === 'GET' && count($segments) === 3 && $segments[0] === 'workflowDefinition') {
    $definition = $segments[1] === 'bad'
        ? "flowchart TD\n first --> second\n second --> first"
        : "flowchart TD\n choose{Choose} -->|yes| yesTask\n choose -->|no| noTask\n yesTask --> finish\n noTask --> finish\n finish --> END";
    respond(200, ['definition' => $definition]);
}

if ($method === 'GET' && count($segments) === 3 && $segments[0] === 'workflowList') {
    $expectedFilter = "typeName eq 'sample' and typeVersion eq 1 and (state eq 'idle' or state eq 'running')";
    if (
        $segments[1] !== 'maxEntries' ||
        $segments[2] !== '100' ||
        ($_GET['$filter'] ?? null) !== $expectedFilter
    ) {
        respond(422, ['error' => 'unexpected workflow-list filter']);
    }
    $workflow = readWorkflow();
    respond(200, in_array($workflow->state, ['idle', 'running'], true) ? [$workflow] : []);
}

if (count($segments) === 4 && $segments[0] === 'workflow' && $segments[1] === 'state' && $method === 'PATCH') {
    $workflow = readWorkflow();
    $workflow->state = $segments[3];
    writeWorkflow($workflow);
    respond(204);
}

if (
    $segments[0] === 'workflow' &&
    $segments[1] === 'tasks' &&
    $segments[2] === '101' &&
    in_array($method, ['POST', 'PATCH'], true)
) {
    $workflow = readWorkflow();
    $taskId = $segments[3] ?? '';
    if ($method === 'POST' && count($segments) === 4) {
        if (property_exists($workflow->workflowState, $taskId)) {
            respond(409, ['error' => 'task already exists']);
        }
        $body = json_decode(file_get_contents('php://input'), false, 512, JSON_THROW_ON_ERROR);
        $workflow->workflowState->{$taskId} = (object)[
            'state' => 'assigned',
            'createdAt' => time(),
            'updateDate' => time(),
            'payload' => $body->payload ?? (object)[]
        ];
        writeWorkflow($workflow);
        respond(200, $workflow);
    }
    if ($method === 'PATCH' && count($segments) === 5) {
        $state = $segments[4];
        if (!property_exists($workflow->workflowState, $taskId)) {
            respond(404, ['error' => 'task not found']);
        }
        $task = $workflow->workflowState->{$taskId};
        $body = json_decode(file_get_contents('php://input'), false, 512, JSON_THROW_ON_ERROR);
        if ($state === 'running' &&
            ($task->state ?? null) === 'waiting' &&
            time() - $task->updateDate < $task->retryAfterSeconds) {
            respond(422, ['error' => 'retry interval has not elapsed']);
        }
        $task->state = $state;
        $task->updateDate = time();
        if ($state === 'waiting') {
            $task->retryAfterSeconds = $body->retryAfterSeconds;
        } elseif (property_exists($task, 'retryAfterSeconds')) {
            unset($task->retryAfterSeconds);
        }
        if (in_array($state, ['finished', 'error'], true)) {
            $task->payload = $body->payload ?? (object)[];
            if (property_exists($body, 'conditionResult')) {
                $task->conditionResult = $body->conditionResult;
            }
            foreach (['filterValue1', 'filterValue2', 'filterValue3', 'filterValue4'] as $name) {
                if (property_exists($body, $name)) {
                    $workflow->{$name} = $body->{$name};
                }
            }
        }
        writeWorkflow($workflow);
        respond(200, $workflow);
    }
}

respond(404, ['error' => 'not found']);
