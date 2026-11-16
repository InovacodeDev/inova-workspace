CREATE TABLE `labels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`tone` text DEFAULT 'secondary' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `labels_user_name_idx` ON `labels` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `message_labels` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`label_id` text NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`label_id`) REFERENCES `labels`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_labels_unique_idx` ON `message_labels` (`message_id`,`label_id`);--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`density` text DEFAULT 'comfortable' NOT NULL,
	`group_conversations` integer DEFAULT true NOT NULL,
	`show_preview` integer DEFAULT true NOT NULL,
	`mark_read_on_open` integer DEFAULT false NOT NULL,
	`load_external_images` integer DEFAULT false NOT NULL,
	`language` text DEFAULT 'Português (Brasil)' NOT NULL,
	`time_zone` text DEFAULT 'America/Sao_Paulo' NOT NULL,
	`date_format` text DEFAULT 'DD/MM/AAAA' NOT NULL,
	`first_day_of_week` text DEFAULT 'monday' NOT NULL,
	`signature` text DEFAULT '' NOT NULL,
	`notify_desktop` integer DEFAULT true NOT NULL,
	`notify_sound` integer DEFAULT false NOT NULL,
	`default_event_minutes` integer DEFAULT 30 NOT NULL,
	`default_reminder_minutes` integer DEFAULT 10 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_calendars` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`tone` text DEFAULT 'secondary' NOT NULL,
	`color` text DEFAULT '#0B5BDB' NOT NULL,
	`visible` integer DEFAULT true NOT NULL,
	`time_zone` text DEFAULT 'America/Sao_Paulo' NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_calendars`("id", "owner_id", "name", "tone", "color", "visible", "time_zone") SELECT "id", "owner_id", "name", 'secondary', "color", 1, "time_zone" FROM `calendars`;--> statement-breakpoint
DROP TABLE `calendars`;--> statement-breakpoint
ALTER TABLE `__new_calendars` RENAME TO `calendars`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
ALTER TABLE `events` ADD `meeting_url` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `is_all_day` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `reminder_minutes` integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `my_rsvp` text DEFAULT 'accepted' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `from_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `body_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `body_html` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `category` text DEFAULT 'primary' NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `is_starred` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `snoozed_until` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `invite_event_id` text;--> statement-breakpoint
ALTER TABLE `users` ADD `recovery_email` text;