CREATE TABLE `ai_connectors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text DEFAULT 'mcp' NOT NULL,
	`mode` text DEFAULT 'global' NOT NULL,
	`user_id` text NOT NULL,
	`token_prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes_json` text DEFAULT '["kanban:read","kanban:write"]' NOT NULL,
	`project_ids_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`last_used_at` integer,
	`expires_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_connectors_token_hash_unique` ON `ai_connectors` (`token_hash`);--> statement-breakpoint
CREATE INDEX `ai_connectors_user_idx` ON `ai_connectors` (`user_id`);--> statement-breakpoint
CREATE INDEX `ai_connectors_status_idx` ON `ai_connectors` (`status`);