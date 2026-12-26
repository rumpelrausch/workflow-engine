FROM php:8.3-cli-alpine

WORKDIR /app

COPY SDK/PHP8/WorkflowWorker.php /app/SDK/PHP8/WorkflowWorker.php
COPY test/php8 /app/test/php8

CMD ["php", "/app/test/php8/run.php"]
