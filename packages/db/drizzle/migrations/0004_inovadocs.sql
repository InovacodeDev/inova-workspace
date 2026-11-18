CREATE TABLE `doc_page_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`r2_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `doc_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_page_attachments_r2_key_unique` ON `doc_page_attachments` (`r2_key`);--> statement-breakpoint
CREATE INDEX `doc_page_attachments_page_idx` ON `doc_page_attachments` (`page_id`);--> statement-breakpoint
CREATE TABLE `doc_page_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`author_id` text NOT NULL,
	`anchor_text` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`resolved` integer DEFAULT false NOT NULL,
	`resolved_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `doc_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `doc_page_comments_page_idx` ON `doc_page_comments` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `doc_page_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`version` integer NOT NULL,
	`title` text NOT NULL,
	`content_markdown` text NOT NULL,
	`change_summary` text DEFAULT '' NOT NULL,
	`author_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `doc_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_page_revisions_page_version_idx` ON `doc_page_revisions` (`page_id`,`version`);--> statement-breakpoint
CREATE TABLE `doc_page_stars` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `doc_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_page_stars_unique_idx` ON `doc_page_stars` (`page_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `doc_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL,
	`parent_id` text,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`icon` text DEFAULT 'FileText' NOT NULL,
	`cover_tone` text DEFAULT 'none' NOT NULL,
	`content_markdown` text DEFAULT '' NOT NULL,
	`excerpt` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'published' NOT NULL,
	`labels_json` text DEFAULT '[]' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`is_locked` integer DEFAULT false NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`published_at` integer,
	`trashed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`space_id`) REFERENCES `doc_spaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `doc_pages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `doc_pages_space_parent_idx` ON `doc_pages` (`space_id`,`parent_id`,`position`);--> statement-breakpoint
CREATE INDEX `doc_pages_space_status_idx` ON `doc_pages` (`space_id`,`status`);--> statement-breakpoint
CREATE TABLE `doc_space_members` (
	`id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'editor' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`space_id`) REFERENCES `doc_spaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_space_members_unique_idx` ON `doc_space_members` (`space_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `doc_space_members_user_idx` ON `doc_space_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `doc_spaces` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`icon` text DEFAULT 'BookOpen' NOT NULL,
	`tone` text DEFAULT 'primary' NOT NULL,
	`visibility` text DEFAULT 'workspace' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_spaces_key_unique` ON `doc_spaces` (`key`);
--> statement-breakpoint
INSERT OR IGNORE INTO `app_features` (`key`, `name`, `description`, `enabled_globally`, `updated_at`) VALUES
	('docs', 'InovaDocs', 'Base de conhecimento, espaços e páginas colaborativas', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);