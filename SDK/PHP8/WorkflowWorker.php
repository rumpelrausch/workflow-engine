<?php

declare(strict_types=1);

final class WorkflowWorker
{
    private const DEFAULT_POLL_INTERVAL_MS = 1000;
    private const DEFAULT_MAX_RUNNING_SECONDS = 60;

    private string $apiUrl;
    private string $token;
    private int $pollIntervalMs;
    private $onError;
    private ?array $flowchart = null;
    private ?string $typeName = null;
    private ?int $typeVersion = null;
    private array $methods = [];
    private bool $stopped = false;
    private int $taskMethodInvocations = 0;

    public function __construct(
        string $apiUrl,
        string $token,
        int $pollIntervalMs = self::DEFAULT_POLL_INTERVAL_MS,
        ?callable $onError = null
    ) {
        if ($apiUrl === '') {
            throw new InvalidArgumentException('apiUrl is required');
        }
        if ($token === '') {
            throw new InvalidArgumentException('token is required');
        }
        if ($pollIntervalMs < 1) {
            throw new InvalidArgumentException('pollIntervalMs must be positive');
        }

        $this->apiUrl = rtrim($apiUrl, '/');
        $this->token = $token;
        $this->pollIntervalMs = $pollIntervalMs;
        $this->onError = $onError;
        if ($this->onError === null) {
            $this->onError = static function (Throwable $error): void {
                error_log((string)$error);
            };
        }
    }

    public function initializeFromApi(string $typeName, int $typeVersion): self
    {
        $this->validateType($typeName, $typeVersion);
        $definition = $this->request(
            '/workflowDefinition/' . rawurlencode($typeName) . '/' . rawurlencode((string)$typeVersion)
        );
        if (!is_object($definition) || !isset($definition->definition) || !is_string($definition->definition)) {
            throw new RuntimeException('Workflow definition API response has no Mermaid definition string');
        }
        $this->flowchart = $this->parseMermaid($definition->definition);
        $this->typeName = $typeName;
        $this->typeVersion = $typeVersion;
        $this->methods = [];
        return $this;
    }

    /**
     * @param callable(array{
     *     id: int,
     *     typeName: string,
     *     typeVersion: int,
     *     createDate: int,
     *     updateDate: int,
     *     state: 'idle'|'running'|'finished'|'error',
     *     filterValue1?: string|null,
     *     filterValue2?: string|null,
     *     filterValue3?: string|null,
     *     filterValue4?: string|null,
     *     payload: array<string, mixed>,
     *     taskStates: array<string, array{
     *         state: 'assigned'|'running'|'finished'|'error'|'retry'|'skipped'|'waiting',
     *         createdAt: int,
     *         updateDate: int,
     *         retryAfterSeconds?: int,
     *         payload: array<string, mixed>,
     *         conditionResult?: string
     *     }>
     * }): string $method
     */
    public function assignMethod(
        string $taskId,
        callable $method,
        int $maxRunningSeconds = self::DEFAULT_MAX_RUNNING_SECONDS
    ): self {
        if ($this->flowchart === null) {
            throw new LogicException('Initialize a workflow before assigning methods');
        }
        if ($taskId === 'END' || !in_array($taskId, array_column($this->flowchart['tasks'], 'id'), true)) {
            throw new InvalidArgumentException("Unknown workflow task \"$taskId\"");
        }
        if ($maxRunningSeconds < 0) {
            throw new InvalidArgumentException('maxRunningSeconds must be a non-negative integer');
        }
        $this->methods[$taskId] = ['method' => $method, 'maxRunningSeconds' => $maxRunningSeconds];
        return $this;
    }

    public function isComplete(): bool
    {
        if ($this->flowchart === null) {
            return false;
        }
        foreach ($this->flowchart['tasks'] as $task) {
            if (!array_key_exists($task['id'], $this->methods)) {
                return false;
            }
        }
        return true;
    }

    public function stop(): void
    {
        $this->stopped = true;
    }

    public function run(?int $maxLoops = null): void
    {
        if ($maxLoops !== null && $maxLoops < 0) {
            throw new InvalidArgumentException('maxLoops must be a non-negative integer');
        }
        if ($this->flowchart === null) {
            throw new LogicException('Initialize a workflow before running');
        }
        if (!$this->isComplete()) {
            $missing = [];
            foreach ($this->flowchart['tasks'] as $task) {
                if (!array_key_exists($task['id'], $this->methods)) {
                    $missing[] = $task['id'];
                }
            }
            throw new LogicException('Assign a method to every workflow task; missing: ' . implode(', ', $missing));
        }

        $this->stopped = false;
        $invocationsAtStart = $this->taskMethodInvocations;
        while (
            !$this->stopped &&
            ($maxLoops === null || $this->taskMethodInvocations - $invocationsAtStart < $maxLoops)
        ) {
            try {
                $didWork = $this->runCycle();
            } catch (Throwable $error) {
                ($this->onError)($error);
                $didWork = false;
            }
            if (!$didWork && !$this->stopped) {
                usleep($this->pollIntervalMs * 1000);
            }
        }
    }

    private function validateType(string $typeName, int $typeVersion): void
    {
        if ($typeName === '') {
            throw new InvalidArgumentException('typeName must not be empty');
        }
    }

    private function parseMermaid(string $text): array
    {
        if (trim($text) === '') {
            throw new InvalidArgumentException('Workflow definition must be non-empty Mermaid flowchart text');
        }

        $nodes = [];
        $edges = [];
        $headerSeen = false;
        $lines = preg_split('/\r?\n/', $text);
        $firstContentLine = null;
        foreach ($lines as $index => $line) {
            if (trim($line) !== '') {
                $firstContentLine = $index;
                break;
            }
        }
        if ($firstContentLine !== null && trim($lines[$firstContentLine]) === '---') {
            $frontmatterEnd = null;
            foreach ($lines as $index => $line) {
                if ($index > $firstContentLine && trim($line) === '---') {
                    $frontmatterEnd = $index;
                    break;
                }
            }
            if ($frontmatterEnd === null) {
                throw new InvalidArgumentException("Mermaid frontmatter is missing its closing '---'");
            }
            $lines = array_slice($lines, $frontmatterEnd + 1);
        }
        foreach ($lines as $index => $line) {
            $line = preg_replace('/;\s*$/', '', trim($line));
            if ($line === '' || str_starts_with($line, '%%')) {
                continue;
            }
            if (!$headerSeen) {
                if (!preg_match('/^(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)$/i', $line)) {
                    throw new InvalidArgumentException("Mermaid definition must start with 'flowchart' or 'graph' and a direction");
                }
                $headerSeen = true;
                continue;
            }

            $lineNumber = $index + 1;
            $edge = $this->splitEdge($line, $lineNumber);
            if ($edge !== null) {
                $from = $this->registerNode($nodes, $edge[0], $lineNumber);
                $to = $this->registerNode($nodes, $edge[1], $lineNumber);
                $edges[] = ['from' => $from, 'to' => $to, 'label' => $edge[2]];
            } else {
                $this->registerNode($nodes, $line, $lineNumber);
            }
        }
        if (!$headerSeen) {
            throw new InvalidArgumentException('Mermaid definition is missing a flowchart header');
        }
        if (!array_key_exists('END', $nodes)) {
            throw new InvalidArgumentException('Workflow definition must contain a node named "END"');
        }

        $predecessors = [];
        $successors = [];
        $incomingEdges = [];
        foreach ($nodes as $id => $_) {
            $predecessors[$id] = [];
            $successors[$id] = [];
            $incomingEdges[$id] = [];
        }
        foreach ($edges as $edge) {
            $from = $edge['from'];
            $to = $edge['to'];
            $predecessors[$to][] = $from;
            $successors[$from][] = $to;
            $incomingEdges[$to][] = $edge;
        }
        if ($successors['END'] !== []) {
            throw new InvalidArgumentException('The "END" node cannot have outgoing edges');
        }

        $indegree = [];
        foreach ($predecessors as $id => $list) {
            $indegree[$id] = count($list);
        }
        $queue = [];
        foreach ($nodes as $id => $_) {
            if ($indegree[$id] === 0) {
                $queue[] = $id;
            }
        }
        $order = [];
        while ($queue !== []) {
            $id = array_shift($queue);
            $order[] = $id;
            foreach ($successors[$id] as $next) {
                $indegree[$next]--;
                if ($indegree[$next] === 0) {
                    $queue[] = $next;
                }
            }
        }
        if (count($order) !== count($nodes)) {
            throw new InvalidArgumentException('Workflow Mermaid graph must not contain cycles');
        }

        $reachesEnd = ['END' => true];
        $reverseQueue = ['END'];
        while ($reverseQueue !== []) {
            $id = array_shift($reverseQueue);
            foreach ($predecessors[$id] as $previous) {
                if (!isset($reachesEnd[$previous])) {
                    $reachesEnd[$previous] = true;
                    $reverseQueue[] = $previous;
                }
            }
        }
        foreach ($nodes as $id => $_) {
            if (!isset($reachesEnd[$id])) {
                throw new InvalidArgumentException("Mermaid node \"$id\" has no path to END");
            }
        }

        $orderedNodes = [];
        foreach ($order as $id) {
            $orderedNodes[] = [
                'id' => (string)$id,
                'payload' => $nodes[$id]['payload'],
                'isDecision' => $nodes[$id]['isDecision']
            ];
        }
        return [
            'nodes' => $orderedNodes,
            'tasks' => array_values(array_filter($orderedNodes, static fn(array $node): bool => $node['id'] !== 'END')),
            'edges' => $edges,
            'predecessors' => $predecessors,
            'incomingEdges' => $incomingEdges
        ];
    }

    private function registerNode(array &$nodes, string $source, int $lineNumber): string
    {
        $node = $this->parseNode($source, $lineNumber);
        $id = $node['id'];
        if (!array_key_exists($id, $nodes)) {
            $nodes[$id] = $node;
        } elseif ($node['hasShape']) {
            $nodes[$id]['isDecision'] = $node['isDecision'];
            $nodes[$id]['hasShape'] = true;
        }
        return $id;
    }

    private function parseNode(string $source, int $lineNumber): array
    {
        if (!preg_match('/^([A-Za-z0-9_][A-Za-z0-9_-]*)(.*)$/s', trim($source), $match)) {
            throw new InvalidArgumentException("Invalid node declaration on line $lineNumber");
        }
        $id = $match[1];
        $rest = trim($match[2]);
        if ($rest === '') {
            return ['id' => $id, 'payload' => (object)[], 'isDecision' => false, 'hasShape' => false];
        }

        $isDecision = false;
        if (str_starts_with($rest, '((') && str_ends_with($rest, '))')) {
            $label = substr($rest, 2, -2);
        } elseif (str_starts_with($rest, '{{') && str_ends_with($rest, '}}')) {
            $label = substr($rest, 2, -2);
        } elseif ((str_starts_with($rest, '([') && str_ends_with($rest, '])')) ||
            (str_starts_with($rest, '[(') && str_ends_with($rest, ')]'))
        ) {
            $label = substr($rest, 2, -2);
        } elseif ((str_starts_with($rest, '[/') && str_ends_with($rest, '/]')) ||
            (str_starts_with($rest, '[\\') && str_ends_with($rest, '\\]'))
        ) {
            $label = substr($rest, 2, -2);
        } elseif (str_starts_with($rest, '>') && str_ends_with($rest, ']')) {
            $label = substr($rest, 1, -1);
        } else {
            $wrappers = ['[' => ']', '(' => ')', '{' => '}'];
            $open = $rest[0];
            if (!isset($wrappers[$open]) || !str_ends_with($rest, $wrappers[$open])) {
                throw new InvalidArgumentException("Unsupported Mermaid node shape on line $lineNumber");
            }
            $label = substr($rest, 1, -1);
            $isDecision = $open === '{';
        }

        return [
            'id' => $id,
            'payload' => (object)[],
            'isDecision' => $isDecision,
            'hasShape' => true
        ];
    }

    private function splitEdge(string $line, int $lineNumber): ?array
    {
        $operators = ['-.->', '==>', '-->', '---'];
        $stack = [];
        $closers = ['[' => ']', '(' => ')', '{' => '}'];
        $quote = null;
        $found = null;
        $length = strlen($line);

        for ($i = 0; $i < $length; $i++) {
            $char = $line[$i];
            if ($quote !== null) {
                if ($char === '\\') {
                    $i++;
                } elseif ($char === $quote) {
                    $quote = null;
                }
                continue;
            }
            if ($char === '"') {
                $quote = $char;
                continue;
            }
            if (isset($closers[$char])) {
                $stack[] = $closers[$char];
                continue;
            }
            if ($stack !== [] && $char === $stack[count($stack) - 1]) {
                array_pop($stack);
                continue;
            }
            if ($stack !== []) {
                continue;
            }
            foreach ($operators as $operator) {
                if (substr($line, $i, strlen($operator)) === $operator) {
                    if ($found !== null) {
                        throw new InvalidArgumentException("Use one Mermaid edge per line (line $lineNumber)");
                    }
                    $found = [$i, $i + strlen($operator)];
                    $i += strlen($operator) - 1;
                    break;
                }
            }
        }
        if ($found === null) {
            return null;
        }

        $left = trim(substr($line, 0, $found[0]));
        $right = trim(substr($line, $found[1]));
        $label = null;
        if (str_starts_with($right, '|')) {
            $end = strpos($right, '|', 1);
            if ($end === false) {
                throw new InvalidArgumentException("Unterminated edge label on line $lineNumber");
            }
            $label = trim(substr($right, 1, $end - 1));
            $right = trim(substr($right, $end + 1));
        }
        if ($left === '' || $right === '') {
            throw new InvalidArgumentException("Missing node at edge on line $lineNumber");
        }
        return [$left, $right, $label];
    }

    private function runCycle(): bool
    {
        $escapedTypeName = str_replace("'", "''", $this->typeName);
        $filterExpression = "typeName eq '$escapedTypeName' and typeVersion eq $this->typeVersion and (state eq 'idle' or state eq 'running')";
        $filter = rawurlencode($filterExpression);
        $workflows = $this->request(
            '/workflowList/maxEntries/100?%24filter=' . $filter
        );
        if (!is_array($workflows)) {
            throw new RuntimeException('Workflow list API response must be an array');
        }
        foreach ($workflows as $index => $workflow) {
            $workflows[$index] = ['workflow' => $workflow, 'index' => $index];
        }
        usort($workflows, static function (array $left, array $right): int {
            $priority = (int)($right['workflow']->state === 'running') - (int)($left['workflow']->state === 'running');
            return $priority !== 0 ? $priority : $left['index'] <=> $right['index'];
        });

        foreach ($workflows as $entry) {
            $workflow = $entry['workflow'];
            $workflowId = (string)$workflow->id;
            $taskStates = $workflow->workflowState ?? (object)[];
            foreach ($this->flowchart['tasks'] as $task) {
                $taskState = $taskStates->{$task['id']} ?? null;
                if (($taskState->state ?? null) !== 'running') {
                    continue;
                }
                $timeoutMessage = $this->taskTimeoutMessage($task['id'], $taskState);
                if ($timeoutMessage !== null) {
                    $this->request(
                        '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']) . '/error',
                        'PATCH',
                        ['payload' => ['errorMessage' => $timeoutMessage]]
                    );
                    $this->request('/workflow/state/' . rawurlencode($workflowId) . '/error', 'PATCH');
                    return true;
                }
            }
            foreach ($this->flowchart['tasks'] as $task) {
                if (($taskStates->{$task['id']}->state ?? null) === 'error') {
                    $this->request('/workflow/state/' . rawurlencode($workflowId) . '/error', 'PATCH');
                    return true;
                }
            }

            if ($this->isWorkflowComplete($taskStates)) {
                $this->request('/workflow/state/' . rawurlencode($workflowId) . '/finished', 'PATCH');
                return true;
            }

            foreach ($this->flowchart['tasks'] as $task) {
                $hasExistingTask = property_exists($taskStates, $task['id']);
                $existingTaskState = $hasExistingTask
                    ? ($taskStates->{$task['id']}->state ?? null)
                    : null;
                $isRetry = $existingTaskState === 'retry';
                $isAssigned = $existingTaskState === 'assigned';
                $isWaitingReady = $existingTaskState === 'waiting' &&
                    $this->isWaitingReady($taskStates->{$task['id']});
                if ($hasExistingTask && !$isRetry && !$isAssigned && !$isWaitingReady) {
                    continue;
                }

                $availability = $this->taskAvailability($task['id'], $taskStates);
                if ($availability === 'blocked') {
                    continue;
                }
                if ($availability === 'skipped') {
                    if (!$hasExistingTask) {
                        try {
                            $this->request(
                                '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']),
                                'POST',
                                ['payload' => $task['payload']]
                            );
                        } catch (WorkflowApiException $error) {
                            if ($error->statusCode === 409) {
                                continue;
                            }
                            throw $error;
                        }
                    }
                    $this->request(
                        '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']) . '/skipped',
                        'PATCH',
                        (object)[]
                    );
                    return true;
                }

                $created = $workflow;
                if (!$isRetry && !$isAssigned && !$isWaitingReady) {
                    try {
                        $created = $this->request(
                            '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']),
                            'POST',
                            ['payload' => $task['payload']]
                        );
                    } catch (WorkflowApiException $error) {
                        if ($error->statusCode === 409) {
                            continue;
                        }
                        throw $error;
                    }
                }

                if ($workflow->state === 'idle') {
                    $this->request('/workflow/state/' . rawurlencode($workflowId) . '/running', 'PATCH');
                }
                $runningWorkflow = $this->request(
                    '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']) . '/running',
                    'PATCH',
                    (object)[]
                );
                $this->executeTask($workflowId, $task, $runningWorkflow ?? $created);
                return true;
            }
        }
        return false;
    }

    private function taskAvailability(string $taskId, object $taskStates): string
    {
        $incoming = $this->flowchart['incomingEdges'][$taskId] ?? [];
        $activePredecessors = 0;
        foreach ($incoming as $edge) {
            $predecessor = $taskStates->{$edge['from']} ?? null;
            $state = $predecessor->state ?? null;
            if ($state === 'skipped') {
                continue;
            }
            if ($state !== 'finished') {
                return 'blocked';
            }
            $sourceIsDecision = false;
            foreach ($this->flowchart['nodes'] as $node) {
                if ($node['id'] === $edge['from']) {
                    $sourceIsDecision = $node['isDecision'];
                    break;
                }
            }
            if (
                $sourceIsDecision && $edge['label'] !== null &&
                ($predecessor->conditionResult ?? null) !== $edge['label']
            ) {
                continue;
            }
            $activePredecessors++;
        }
        return $incoming === [] || $activePredecessors > 0 ? 'ready' : 'skipped';
    }

    private function isWaitingReady(object $taskState): bool
    {
        if (
            !is_int($taskState->updateDate ?? null) ||
            !is_int($taskState->retryAfterSeconds ?? null) ||
            $taskState->retryAfterSeconds < 0
        ) {
            throw new RuntimeException('Waiting task has an invalid updateDate or retryAfterSeconds');
        }
        return time() - $taskState->updateDate >= $taskState->retryAfterSeconds;
    }

    private function isWorkflowComplete(object $taskStates): bool
    {
        foreach ($this->flowchart['tasks'] as $task) {
            if (!in_array($taskStates->{$task['id']}->state ?? null, ['finished', 'skipped'], true)) {
                return false;
            }
        }
        return $this->taskAvailability('END', $taskStates) === 'ready';
    }

    private function executeTask(string $workflowId, array $task, object $workflow): void
    {
        $runningTaskState = $workflow->workflowState->{$task['id']} ?? null;
        try {
            if (!is_int($runningTaskState->createdAt ?? null)) {
                throw new RuntimeException("Running task \"{$task['id']}\" has no valid createdAt");
            }
            $this->taskMethodInvocations++;
            $workflowState = json_decode(
                json_encode($workflow, JSON_THROW_ON_ERROR),
                true,
                512,
                JSON_THROW_ON_ERROR
            );
            $workflowState['taskStates'] = $workflowState['workflowState'] ?? [];
            unset($workflowState['workflowState']);
            $returned = ($this->methods[$task['id']]['method'])($workflowState);
            $timeoutMessage = $this->taskTimeoutMessage($task['id'], $runningTaskState);
            if ($timeoutMessage !== null) {
                throw new RuntimeException($timeoutMessage);
            }
            if (!is_string($returned)) {
                throw new UnexpectedValueException('Task methods must return a JSON string');
            }
            $result = json_decode($returned, false, 512, JSON_THROW_ON_ERROR);
            if (!is_object($result) || !in_array($result->state ?? null, ['finished', 'error'], true)) {
                throw new UnexpectedValueException('Task result must include state "finished" or "error"');
            }
            if (property_exists($result, 'conditionResult') && !is_string($result->conditionResult)) {
                throw new UnexpectedValueException('conditionResult must be a string');
            }
            if ($task['isDecision'] && $result->state === 'finished' && !is_string($result->conditionResult ?? null)) {
                throw new UnexpectedValueException('Decision tasks must return a string conditionResult');
            }
            if ($task['isDecision'] && $result->state === 'finished') {
                $outgoing = array_values(array_filter(
                    $this->flowchart['edges'],
                    static fn(array $edge): bool => $edge['from'] === $task['id']
                ));
                $labeled = array_values(array_filter($outgoing, static fn(array $edge): bool => $edge['label'] !== null));
                $hasDefault = count(array_filter($outgoing, static fn(array $edge): bool => $edge['label'] === null)) > 0;
                $matches = count(array_filter(
                    $labeled,
                    static fn(array $edge): bool => $edge['label'] === $result->conditionResult
                )) > 0;
                if ($labeled !== [] && !$matches && !$hasDefault) {
                    throw new UnexpectedValueException('conditionResult does not match an outgoing decision label');
                }
            }
            $payload = property_exists($result, 'payload') ? $result->payload : (object)[];
            json_encode($payload, JSON_THROW_ON_ERROR);
            foreach (['filterValue1', 'filterValue2', 'filterValue3', 'filterValue4'] as $name) {
                if (
                    property_exists($result, $name) &&
                    $result->{$name} !== null &&
                    (!is_string($result->{$name}) || strlen($result->{$name}) > 255)
                ) {
                    throw new UnexpectedValueException("$name must be a string of at most 255 characters or null");
                }
            }
        } catch (MustRetryException $error) {
            $timeoutMessage = is_int($runningTaskState->createdAt ?? null)
                ? $this->taskTimeoutMessage($task['id'], $runningTaskState)
                : null;
            $result = $timeoutMessage === null
                ? (object)[
                    'state' => 'waiting',
                    'retryAfterSeconds' => $error->retryAfterSeconds
                ]
                : (object)[
                    'state' => 'error',
                    'payload' => (object)['errorMessage' => $timeoutMessage]
                ];
        } catch (Throwable $error) {
            $timeoutMessage = is_int($runningTaskState->createdAt ?? null)
                ? $this->taskTimeoutMessage($task['id'], $runningTaskState)
                : null;
            $result = (object)[
                'state' => 'error',
                'payload' => (object)['errorMessage' => $timeoutMessage ?? $error->getMessage()]
            ];
        }

        if ($result->state === 'waiting') {
            $this->request(
                '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']) . '/waiting',
                'PATCH',
                ['retryAfterSeconds' => $result->retryAfterSeconds]
            );
            return;
        }

        $taskResultBody = ['payload' => $result->payload];
        if (property_exists($result, 'conditionResult')) {
            $taskResultBody['conditionResult'] = $result->conditionResult;
        }
        foreach (['filterValue1', 'filterValue2', 'filterValue3', 'filterValue4'] as $name) {
            if (property_exists($result, $name)) {
                $taskResultBody[$name] = $result->{$name};
            }
        }
        $updated = $this->request(
            '/workflow/tasks/' . rawurlencode($workflowId) . '/' . rawurlencode($task['id']) . '/' . $result->state,
            'PATCH',
            $taskResultBody
        );
        if ($result->state === 'error') {
            $this->request('/workflow/state/' . rawurlencode($workflowId) . '/error', 'PATCH');
            return;
        }

        $taskStates = $updated->workflowState ?? (object)[];
        if ($this->isWorkflowComplete($taskStates)) {
            $this->request('/workflow/state/' . rawurlencode($workflowId) . '/finished', 'PATCH');
        }
    }

    private function taskTimeoutMessage(string $taskId, object $taskState): ?string
    {
        if (!is_int($taskState->createdAt ?? null)) {
            throw new RuntimeException("Running task \"$taskId\" has no valid createdAt");
        }
        $maxRunningSeconds = $this->methods[$taskId]['maxRunningSeconds'];
        return time() - $taskState->createdAt > $maxRunningSeconds
            ? "Task exceeded max. run time ($maxRunningSeconds seconds)."
            : null;
    }

    private function request(string $path, string $method = 'GET', $body = null)
    {
        $headers = [
            'Authorization: Bearer ' . $this->token,
            'Accept: application/json'
        ];
        $options = [
            'method' => $method,
            'header' => implode("\r\n", $headers) . "\r\n",
            'ignore_errors' => true,
            'timeout' => 30,
            'protocol_version' => 1.1
        ];
        if ($body !== null) {
            $options['header'] .= "Content-Type: application/json\r\n";
            $options['content'] = json_encode($body, JSON_THROW_ON_ERROR);
        }

        $context = stream_context_create(['http' => $options]);
        $response = @file_get_contents($this->apiUrl . $path, false, $context);
        $status = 0;
        foreach ($http_response_header ?? [] as $header) {
            if (preg_match('/^HTTP\/\S+\s+(\d{3})/', $header, $match)) {
                $status = (int)$match[1];
            }
        }
        if ($response === false && $status === 0) {
            $lastError = error_get_last();
            throw new RuntimeException('Workflow API request failed: ' . ($lastError['message'] ?? 'unknown transport error'));
        }
        if ($status >= 400) {
            $errorBody = json_decode((string)$response);
            $message = is_object($errorBody) ? ($errorBody->error ?? "HTTP $status") : "HTTP $status";
            throw new WorkflowApiException($status, (string)$message);
        }
        if ($response === '' || $response === false) {
            return null;
        }
        try {
            return json_decode($response, false, 512, JSON_THROW_ON_ERROR);
        } catch (JsonException $error) {
            throw new RuntimeException('Workflow API returned invalid JSON', 0, $error);
        }
    }
}

final class WorkflowApiException extends RuntimeException
{
    public int $statusCode;

    public function __construct(int $statusCode, string $message)
    {
        parent::__construct($message);
        $this->statusCode = $statusCode;
    }
}

final class MustRetryException extends RuntimeException
{
    public int $retryAfterSeconds;

    public function __construct(int $retryAfterSeconds, string $message = 'Task must retry')
    {
        if ($retryAfterSeconds < 0) {
            throw new InvalidArgumentException('retryAfterSeconds must be non-negative');
        }
        parent::__construct($message);
        $this->retryAfterSeconds = $retryAfterSeconds;
    }
}
