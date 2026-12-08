import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrateAlertDispatchSchema } from '../db.js';

test('migrates legacy alert dispatch tables for scenario history', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE alert_dispatches (
      id INTEGER PRIMARY KEY,
      created_at TEXT NOT NULL,
      message TEXT NOT NULL,
      channel TEXT NOT NULL,
      recipient_phone TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_sid TEXT,
      error_message TEXT,
      mode TEXT
    );
  `);
  database.prepare(`
    INSERT INTO alert_dispatches (
      created_at, message, channel, recipient_phone, recipient_name, status
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run('2026-01-01T00:00:00.000Z', 'Legacy message', 'sms', '+919876543210', 'Test', 'sent');

  migrateAlertDispatchSchema(database);
  migrateAlertDispatchSchema(database);

  const columns = database.prepare('PRAGMA table_info(alert_dispatches)').all();
  assert.ok(columns.some((column) => column.name === 'incident_id'));
  assert.ok(columns.some((column) => column.name === 'is_simulated'));
  const migratedRow = database.prepare('SELECT incident_id, is_simulated FROM alert_dispatches').get();
  assert.deepEqual(
    { ...migratedRow },
    { incident_id: null, is_simulated: 0 }
  );
  database.close();
});
