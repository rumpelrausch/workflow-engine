const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  host: process.env.DB_HOST || "mariadb",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.MARIADB_USER || "workflow",
  password: process.env.MARIADB_PASSWORD || "workflow",
  database: process.env.MARIADB_DATABASE || "workflow",
  waitForConnections: true,
  connectionLimit: 20,
  queueLimit: 0,
  namedPlaceholders: true
});

async function initialize() {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS workflow_templates (
      type_name VARCHAR(255) NOT NULL,
      type_version INT NOT NULL,
      definition LONGTEXT NOT NULL,
      update_date TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (type_name, type_version)
    )
  `);
  const [templateColumns] = await pool.execute(
    `SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflow_templates'`
  );
  const updateDateColumn = templateColumns.find(column => column.COLUMN_NAME === "update_date");
  if (updateDateColumn && ["bigint", "int", "integer"].includes(updateDateColumn.DATA_TYPE.toLowerCase())) {
    const hasTemporaryDate = templateColumns.some(column => column.COLUMN_NAME === "update_date_timestamp");
    if (!hasTemporaryDate) {
      await pool.execute(
        "ALTER TABLE workflow_templates ADD COLUMN update_date_timestamp TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
      );
    }
    await pool.execute(
      "UPDATE workflow_templates SET update_date_timestamp = FROM_UNIXTIME(update_date)"
    );
    await pool.execute(`
      ALTER TABLE workflow_templates
        DROP COLUMN update_date,
        CHANGE COLUMN update_date_timestamp update_date
          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    `);
  } else if (updateDateColumn && !["timestamp", "datetime"].includes(updateDateColumn.DATA_TYPE.toLowerCase())) {
    throw new Error(`Unsupported workflow_templates.update_date type: ${updateDateColumn.DATA_TYPE}`);
  }

  await pool.execute(`
    CREATE TABLE IF NOT EXISTS workflow_instances (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      type_name VARCHAR(255) NOT NULL,
      type_version INT NOT NULL,
      create_date BIGINT UNSIGNED NOT NULL,
      update_date BIGINT UNSIGNED NOT NULL,
      state VARCHAR(16) NOT NULL,
      workflow_payload JSON NOT NULL,
      filter_value1 VARCHAR(255) NULL,
      filter_value2 VARCHAR(255) NULL,
      filter_value3 VARCHAR(255) NULL,
      filter_value4 VARCHAR(255) NULL,
      PRIMARY KEY (id),
      INDEX workflow_lookup (type_name, type_version, state)
    )
  `);

  const [instanceColumns] = await pool.execute(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflow_instances'`
  );
  const existingColumns = new Set(instanceColumns.map(column => column.COLUMN_NAME));
  const workflowPayloadColumn = instanceColumns.find(column => column.COLUMN_NAME === "workflow_payload");
  if (!workflowPayloadColumn) {
    await pool.execute(
      "ALTER TABLE workflow_instances ADD COLUMN workflow_payload JSON NULL"
    );
  }
  if (!workflowPayloadColumn || workflowPayloadColumn.IS_NULLABLE === "YES") {
    await pool.execute(
      "UPDATE workflow_instances SET workflow_payload = JSON_OBJECT() WHERE workflow_payload IS NULL"
    );
    await pool.execute(
      "ALTER TABLE workflow_instances MODIFY COLUMN workflow_payload JSON NOT NULL"
    );
  }
  for (let i = 1; i <= 4; i++) {
    const columnName = `filter_value${i}`;
    if (!existingColumns.has(columnName)) {
      await pool.execute(
        `ALTER TABLE workflow_instances ADD COLUMN ${columnName} VARCHAR(255) NULL`
      );
    }
  }
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS workflow_tasks (
      workflow_id BIGINT UNSIGNED NOT NULL,
      task_name VARCHAR(255) NOT NULL,
      state VARCHAR(16) NOT NULL,
      created_at BIGINT UNSIGNED NOT NULL,
      update_date BIGINT UNSIGNED NOT NULL,
      retry_after_seconds BIGINT UNSIGNED NULL,
      payload JSON NOT NULL,
      condition_result TEXT NULL,
      PRIMARY KEY (workflow_id, task_name),
      CONSTRAINT fk_workflow_task FOREIGN KEY (workflow_id)
        REFERENCES workflow_instances(id) ON DELETE CASCADE
    )
  `);
  const [taskColumns] = await pool.execute(
    `SELECT COLUMN_NAME, IS_NULLABLE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workflow_tasks'`
  );
  const createdAtColumn = taskColumns.find(column => column.COLUMN_NAME === "created_at");
  if (!createdAtColumn) {
    await pool.execute(
      "ALTER TABLE workflow_tasks ADD COLUMN created_at BIGINT UNSIGNED NULL AFTER state"
    );
  }
  await pool.execute(
    "UPDATE workflow_tasks SET created_at = update_date WHERE created_at IS NULL"
  );
  if (!createdAtColumn || createdAtColumn.IS_NULLABLE === "YES") {
    await pool.execute(
      "ALTER TABLE workflow_tasks MODIFY COLUMN created_at BIGINT UNSIGNED NOT NULL"
    );
  }
  if (!taskColumns.some(column => column.COLUMN_NAME === "condition_result")) {
    await pool.execute("ALTER TABLE workflow_tasks ADD COLUMN condition_result TEXT NULL");
  }
  if (!taskColumns.some(column => column.COLUMN_NAME === "retry_after_seconds")) {
    await pool.execute("ALTER TABLE workflow_tasks ADD COLUMN retry_after_seconds BIGINT UNSIGNED NULL");
  }
}

module.exports = { pool, initialize };
