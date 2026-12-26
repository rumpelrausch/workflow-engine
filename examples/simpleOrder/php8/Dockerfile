FROM php:8.3-cli-alpine

WORKDIR /app

COPY SDK/PHP8/WorkflowWorker.php /app/SDK/PHP8/WorkflowWorker.php
COPY examples/simpleOrder/simpleOrder.mmd /app/examples/simpleOrder/simpleOrder.mmd
COPY examples/simpleOrder/php8/worker.php /app/examples/simpleOrder/php8/worker.php
COPY examples/simpleOrder/php8/run.sh /app/examples/simpleOrder/php8/run.sh

WORKDIR /app/examples/simpleOrder/php8
CMD ["sh", "run.sh"]
