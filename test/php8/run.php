<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/SDK/PHP8/WorkflowWorker.php';

function check(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

function expectException(string $class, callable $operation, string $message): void
{
    try {
        $operation();
    } catch (Throwable $error) {
        check($error instanceof $class, "$message: got " . get_class($error));
        return;
    }
    throw new RuntimeException("$message: no exception was thrown");
}

function requestTestApi(string $url, string $method = 'GET'): mixed
{
    $context = stream_context_create([
        'http' => [
            'method' => $method,
            'ignore_errors' => true,
            'timeout' => 1
        ]
    ]);
    $response = @file_get_contents($url, false, $context);
    if ($response === false) {
        throw new RuntimeException("Unable to call test API at $url");
    }
    return json_decode($response, false, 512, JSON_THROW_ON_ERROR);
}

$apiUrl = getenv('WORKFLOW_TEST_API_URL') ?: 'http://127.0.0.1:8080';
$ready = false;
for ($attempt = 0; $attempt < 50; $attempt++) {
    try {
        requestTestApi("$apiUrl/__ready");
        $ready = true;
        break;
    } catch (Throwable) {
        usleep(100_000);
    }
}
check($ready, 'Fake API did not become ready');

expectException(
    InvalidArgumentException::class,
    static fn() => new WorkflowWorker('', 'token'),
    'Empty API URL is rejected'
);
expectException(
    InvalidArgumentException::class,
    static fn() => new WorkflowWorker('http://fake-api', ''),
    'Empty token is rejected'
);
expectException(
    InvalidArgumentException::class,
    static fn() => new MustRetryException(-1),
    'Negative retryAfterSeconds is rejected'
);

$worker = (new WorkflowWorker($apiUrl, 'php-sdk-test-token', 1))
    ->initializeFromApi('sample', 1);
check(!$worker->isComplete(), 'Worker is incomplete before task assignment');
expectException(
    InvalidArgumentException::class,
    static fn() => $worker->assignMethod('END', static fn(): string => '{}'),
    'END cannot be assigned as a task'
);

$executedTasks = [];
$worker->assignMethod('choose', static function (array $workflowState) use (&$executedTasks): string {
    check($workflowState['state'] === 'running', 'Decision callback receives the running workflow');
    check(!array_key_exists('workflowState', $workflowState), 'Callback input renames workflowState');
    check(array_key_exists('taskStates', $workflowState), 'Callback input exposes task states');
    $executedTasks[] = 'choose';
    return json_encode([
        'state' => 'finished',
        'payload' => ['selected' => 'yes'],
        'conditionResult' => 'yes',
        'filterValue1' => 'case-101'
    ], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('yesTask', static function (array $workflowState) use (&$executedTasks): string {
    check($workflowState['taskStates']['choose']['conditionResult'] === 'yes', 'Selected branch receives decision result');
    $executedTasks[] = 'yesTask';
    return json_encode(['state' => 'finished', 'payload' => ['processed' => true]], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('noTask', static function () use (&$executedTasks): string {
    $executedTasks[] = 'noTask';
    return json_encode(['state' => 'finished', 'payload' => []], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('finish', static function (array $workflowState) use (&$executedTasks): string {
    check($workflowState['taskStates']['noTask']['state'] === 'skipped', 'Unselected branch is marked skipped');
    $executedTasks[] = 'finish';
    return json_encode(['state' => 'finished', 'payload' => ['complete' => true]], JSON_THROW_ON_ERROR);
});
check($worker->isComplete(), 'Worker is complete after all tasks are assigned');

requestTestApi("$apiUrl/__reset", 'POST');
for ($attempt = 0; $attempt < 5; $attempt++) {
    $worker->run(1);
    $workflow = requestTestApi("$apiUrl/__state");
    if ($workflow->state === 'finished') {
        break;
    }
}

check($workflow->state === 'finished', 'Workflow reaches finished state');
check($workflow->workflowState->choose->conditionResult === 'yes', 'Decision result is persisted');
check($workflow->workflowState->noTask->state === 'skipped', 'Unselected task is persisted as skipped');
check($workflow->filterValue1 === 'case-101', 'Workflow filter value is persisted');
check($executedTasks === ['choose', 'yesTask', 'finish'], 'Only selected branch callbacks are executed');

requestTestApi("$apiUrl/__stale", 'POST');
$timeoutWorker = (new WorkflowWorker($apiUrl, 'php-sdk-test-token'))
    ->initializeFromApi('sample', 1);
$timeoutWorker->assignMethod('choose', static fn(): string => '{}', 1);
$timeoutWorker->assignMethod('yesTask', static fn(): string => '{}');
$timeoutWorker->assignMethod('noTask', static fn(): string => '{}');
$timeoutWorker->assignMethod('finish', static fn(): string => '{}');
$runCycle = new ReflectionMethod(WorkflowWorker::class, 'runCycle');
check($runCycle->invoke($timeoutWorker), 'Stale running task is processed');
$workflow = requestTestApi("$apiUrl/__state");
check($workflow->state === 'error', 'Stale task marks the workflow as errored');
check($workflow->workflowState->choose->state === 'error', 'Stale task is marked as errored');
check(
    $workflow->workflowState->choose->payload->errorMessage === 'Task exceeded max. run time (1 seconds).',
    'Stale task uses its assigned maximum run time'
);

requestTestApi("$apiUrl/__reset", 'POST');
$executedTasks = [];
$worker->run(2);
$workflow = requestTestApi("$apiUrl/__state");
check($executedTasks === ['choose', 'yesTask'], 'maxLoops counts task method invocations, not duty cycles');
check($workflow->state === 'running', 'Worker returns after maxLoops before the workflow is complete');
check(!property_exists($workflow->workflowState, 'finish'), 'Tasks beyond maxLoops are left unprocessed');
expectException(
    InvalidArgumentException::class,
    static fn() => $worker->run(-1),
    'Negative maxLoops is rejected'
);

expectException(
    InvalidArgumentException::class,
    static fn() => (new WorkflowWorker($apiUrl, 'php-sdk-test-token'))->initializeFromApi('bad', 1),
    'Invalid flowchart is rejected during initialization'
);

requestTestApi("$apiUrl/__reset", 'POST');
$retryAttempts = 0;
$retryWorker = (new WorkflowWorker($apiUrl, 'php-sdk-test-token', 1))
    ->initializeFromApi('sample', 1);
$retryWorker->assignMethod('choose', static function () use (&$retryAttempts): string {
    $retryAttempts++;
    if ($retryAttempts === 1) {
        throw new MustRetryException(3);
    }
    return json_encode([
        'state' => 'finished',
        'payload' => ['retried' => true],
        'conditionResult' => 'yes'
    ], JSON_THROW_ON_ERROR);
});
$retryWorker->assignMethod('yesTask', static fn(): string => '{}');
$retryWorker->assignMethod('noTask', static fn(): string => '{}');
$retryWorker->assignMethod('finish', static fn(): string => '{}');
$retryWorker->run(1);
$workflow = requestTestApi("$apiUrl/__state");
check($workflow->workflowState->choose->state === 'waiting', 'MustRetryException sets task state to waiting');
check($workflow->workflowState->choose->retryAfterSeconds === 3, 'Retry interval is persisted on the waiting task');
check($workflow->state === 'running', 'Waiting task does not fail the workflow');
check(!$runCycle->invoke($retryWorker), 'Waiting task is not called before its interval expires');
check($retryAttempts === 1, 'Waiting task callback remains deferred');
requestTestApi("$apiUrl/__ageWaiting", 'POST');
check($runCycle->invoke($retryWorker), 'Waiting task is picked up after its interval');
check($retryAttempts === 2, 'Waiting task callback is called after its interval');
$workflow = requestTestApi("$apiUrl/__state");
check(
    $workflow->workflowState->choose->state === 'finished',
    'Retried task can finish normally: ' . json_encode($workflow, JSON_THROW_ON_ERROR)
);

echo "PHP SDK tests passed\n";
