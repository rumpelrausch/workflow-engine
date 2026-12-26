<?php
declare(strict_types=1);

final class WorkflowWorker
{
    private string $apiUrl;
    private string $token;
    private int $pollIntervalMs;
    private int $maxEntries;
    private $onError;
    private ?array $flowchart = null;
    private ?string $typeName = null;
    private ?int $typeVersion = null;
    private array $methods = [];
    private bool $stopped = false;
    private bool $oneShot = false;
    private int $processedTasks = 0;

    public function __construct(
        string $apiUrl,
        string $token,
        int $pollIntervalMs = 1000,
        int $maxEntries = 100,
        ?callable $onError = null
    ) {
        if ($apiUrl === '') {
            throw new InvalidArgumentException('apiUrl is required');
        }
        if ($token === '') {
            throw new InvalidArgumentException('token is required');
        }
        if ($pollIntervalMs < 1 || $maxEntries < 1) {
            throw new InvalidArgumentException('pollIntervalMs and maxEntries must be positive');
        }

        $this->apiUrl = rtrim($apiUrl, '/');
        $this->token = $token;
        $this->pollIntervalMs = $pollIntervalMs;
        $this->maxEntries = $maxEntries;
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
        return $this->initializeWithMermaid($typeName, $typeVersion, $definition->definition);
    }

    public function initializeWithMermaid(string $typeName, int $typeVersion, string $mermaidText): self
    {
        $this->validateType($typeName, $typeVersion);
        $this->flowchart = $this->parseMermaid($mermaidText);
        $this->typeName = $typeName;
        $this->typeVersion = $typeVersion;
        $this->methods = [];
        return $this;
    }

    public function assignMethod(string $taskId, callable $method): self
    {
        if ($this->flowchart === null) {
            throw new LogicException('Initialize a workflow before assigning methods');
        }
        if ($taskId === 'END' || !in_array($taskId, array_column($this->flowchart['tasks'], 'id'), true)) {
            throw new InvalidArgumentException("Unknown workflow task \"$taskId\"");
        }
        $this->methods[$taskId] = $method;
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

    public function setOneShot(bool $enabled): self
    {
        $this->oneShot = $enabled;
        return $this;
    }

    public function run(): void
    {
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
        while (!$this->stopped) {
            $processedBeforeCycle = $this->processedTasks;
            try {
                $didWork = $this->runCycle();
            } catch (Throwable $error) {
                ($this->onError)($error);
                $didWork = false;
            }
            if ($this->oneShot && $this->processedTasks > $processedBeforeCycle) {
                break;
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
                $edges[] = [$from, $to];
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
        foreach ($nodes as $id => $_) {
            $predecessors[$id] = [];
            $successors[$id] = [];
        }
        foreach ($edges as [$from, $to]) {
            $predecessors[$to][] = $from;
            $successors[$from][] = $to;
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
            $orderedNodes[] = ['id' => (string)$id, 'payload' => $nodes[$id]['payload']];
        }
        return [
            'nodes' => $orderedNodes,
            'tasks' => array_values(array_filter($orderedNodes, static fn(array $node): bool => $node['id'] !== 'END')),
            'predecessors' => $predecessors
        ];
    }

    private function registerNode(array &$nodes, string $source, int $lineNumber): string
    {
        $node = $this->parseNode($source, $lineNumber);
        $id = $node['id'];
        if (!array_key_exists($id, $nodes)) {
            $nodes[$id] = $node;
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
            return ['id' => $id, 'payload' => (object)[]];
        }

        if (str_starts_with($rest, '((') && str_ends_with($rest, '))')) {
            $label = substr($rest, 2, -2);
        } elseif (str_starts_with($rest, '{{') && str_ends_with($rest, '}}')) {
            $label = substr($rest, 2, -2);
        } elseif ((str_starts_with($rest, '([') && str_ends_with($rest, '])')) ||
            (str_starts_with($rest, '[(') && str_ends_with($rest, ')]'))) {
            $label = substr($rest, 2, -2);
        } elseif ((str_starts_with($rest, '[/') && str_ends_with($rest, '/]')) ||
            (str_starts_with($rest, '[\\') && str_ends_with($rest, '\\]'))) {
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
        }

        return [
            'id' => $id,
            'payload' => (object)[]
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
        if (str_starts_with($right, '|')) {
            $end = strpos($right, '|', 1);
            if ($end === false) {
                throw new InvalidArgumentException("Unterminated edge label on line $lineNumber");
            }
            $right = trim(substr($right, $end + 1));
        }
        if ($left === '' || $right === '') {
            throw new InvalidArgumentException("Missing node at edge on line $lineNumber");
        }
        return [$left, $right];
    }

    private function runCycle(): bool
    {
        $escapedTypeName = str_replace("'", "''", $this->typeName);
        $filterExpression = "typeName eq '$escapedTypeName' and typeVersion eq $this->typeVersion and (state eq 'idle' or state eq 'running')";
        $filter = rawurlencode($filterExpression);
        $workflows = $this->request(
            '/workflowList/maxEntries/' . $this->maxEntries . '?%24filter=' . $filter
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
                if (($taskStates->{$task['id']}->state ?? null) === 'error') {
                    $this->request('/workflow/state/' . rawurlencode($workflowId) . '/error', 'PATCH');
                    return true;
                }
            }

            $endReady = true;
            foreach ($this->flowchart['predecessors']['END'] as $id) {
                if (($taskStates->{$id}->state ?? null) !== 'finished') {
                    $endReady = false;
                    break;
                }
            }
            $allFinished = true;
            foreach ($this->flowchart['tasks'] as $task) {
                if (($taskStates->{$task['id']}->state ?? null) !== 'finished') {
                    $allFinished = false;
                    break;
                }
            }
            if ($allFinished && $endReady) {
                $this->request('/workflow/state/' . rawurlencode($workflowId) . '/finished', 'PATCH');
                return true;
            }

            foreach ($this->flowchart['tasks'] as $task) {
                $hasExistingTask = property_exists($taskStates, $task['id']);
                $existingTaskState = $hasExistingTask
                    ? ($taskStates->{$task['id']}->state ?? null)
                    : null;
                $isRetry = $existingTaskState === 'retry';
                if ($hasExistingTask && !$isRetry) {
                    continue;
                }
                $ready = true;
                foreach ($this->flowchart['predecessors'][$task['id']] as $predecessor) {
                    if (($taskStates->{$predecessor}->state ?? null) !== 'finished') {
                        $ready = false;
                        break;
                    }
                }
                if (!$ready) {
                    continue;
                }

                $created = $workflow;
                if (!$isRetry) {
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

    private function executeTask(string $workflowId, array $task, object $workflow): void
    {
        try {
            $returned = ($this->methods[$task['id']])(json_encode($workflow, JSON_THROW_ON_ERROR));
            if (!is_string($returned)) {
                throw new UnexpectedValueException('Task methods must return a JSON string');
            }
            $result = json_decode($returned, false, 512, JSON_THROW_ON_ERROR);
            if (!is_object($result) || !in_array($result->state ?? null, ['finished', 'error'], true)) {
                throw new UnexpectedValueException('Task result must include state "finished" or "error"');
            }
            $payload = property_exists($result, 'payload') ? $result->payload : (object)[];
            json_encode($payload, JSON_THROW_ON_ERROR);
            foreach (['filterValue1', 'filterValue2', 'filterValue3', 'filterValue4'] as $name) {
                if (property_exists($result, $name) &&
                    $result->{$name} !== null &&
                    (!is_string($result->{$name}) || strlen($result->{$name}) > 255)) {
                    throw new UnexpectedValueException("$name must be a string of at most 255 characters or null");
                }
            }
        } catch (Throwable $error) {
            $result = (object)[
                'state' => 'error',
                'payload' => (object)['errorMessage' => $error->getMessage()]
            ];
        }

        $taskResultBody = ['payload' => $result->payload];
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
        $this->processedTasks++;
        if ($result->state === 'error') {
            $this->request('/workflow/state/' . rawurlencode($workflowId) . '/error', 'PATCH');
            return;
        }

        $taskStates = $updated->workflowState ?? (object)[];
        $allFinished = true;
        foreach ($this->flowchart['tasks'] as $candidate) {
            if (($taskStates->{$candidate['id']}->state ?? null) !== 'finished') {
                $allFinished = false;
                break;
            }
        }
        $endReady = true;
        foreach ($this->flowchart['predecessors']['END'] as $id) {
            if (($taskStates->{$id}->state ?? null) !== 'finished') {
                $endReady = false;
                break;
            }
        }
        if ($allFinished && $endReady) {
            $this->request('/workflow/state/' . rawurlencode($workflowId) . '/finished', 'PATCH');
        }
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
