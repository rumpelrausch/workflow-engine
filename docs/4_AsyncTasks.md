# Asynchronous tasks

What if a task has to wait for some external state to arrive?<br>
For example, trigger async creation of a document and only continue
when the creation has been confirmed.

## Short waiting times
The task handling function may just spin-lock over the expected
external state. This would imply a major drawback:<br>
The worker instance itself would be blocked for processing of
other tasks. Worker instances usually are a well-calculated and
limited resource. Blocking an instance impacts the whole system.

This startegy must only be used for short waiting times with
fews loops.

## Longer waiting times
A less blocking approach can be implemented by putting a task
into a "retry after x seconds" state.<br>
The task handling method can trigger this behaviour by throwing
`MustRetryError` (js) / `MustRetryException` (php). This yields
control back to the SDK and frees the worker from handling the
current task. After a configurable time the SDK will call the
task handling method again.

The `maxRunningSeconds` parameter stays valid:<br>
Without a positive return from the task method the SDK sets the
task state to "failed" after `maxRunningSeconds`.

Example:
```php
$worker->assignMethod(
  'createOrder',
  static function (array $workflowState): string {
    $success = false;

    // add code to check for success on every invocation
    
    if(!$success) {
        echo "Waiting for async order creation success\n";

        // call again after 2 seconds
        throw new MustRetryException(2);
    }
    return completed(
        ['orderId' => $orderId, 'order' => $input],
        ['filterValue2' => $orderId]
    );
  },
  10 // forced abort after 10 seconds without success
);
```