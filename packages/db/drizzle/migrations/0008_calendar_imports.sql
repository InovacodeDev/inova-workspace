ALTER TABLE `calendars` ADD `provider` text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `source_type` text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `source_url` text;--> statement-breakpoint
ALTER TABLE `calendars` ADD `is_read_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `sync_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `last_synced_at` integer;--> statement-breakpoint
ALTER TABLE `calendars` ADD `last_sync_status` text DEFAULT 'idle' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `last_sync_error` text;--> statement-breakpoint
ALTER TABLE `calendars` ADD `etag` text;--> statement-breakpoint
CREATE INDEX `calendars_owner_sync_idx` ON `calendars` (`owner_id`,`source_type`,`sync_enabled`);--> statement-breakpoint
ALTER TABLE `events` ADD `external_uid` text;--> statement-breakpoint
ALTER TABLE `events` ADD `exdates_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `events_calendar_ext_uid_idx` ON `events` (`calendar_id`,`external_uid`);