CREATE TABLE `app_features` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`enabled_globally` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`actor_email` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`status` text DEFAULT 'success' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_actor_idx` ON `audit_logs` (`actor_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_action_idx` ON `audit_logs` (`action`,`created_at`);--> statement-breakpoint
CREATE TABLE `user_app_access` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`feature_key` text NOT NULL,
	`enabled` integer NOT NULL,
	`granted_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`feature_key`) REFERENCES `app_features`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`granted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_app_access_unique_idx` ON `user_app_access` (`user_id`,`feature_key`);--> statement-breakpoint
CREATE INDEX `user_app_access_user_idx` ON `user_app_access` (`user_id`);
--> statement-breakpoint
INSERT OR IGNORE INTO `app_features` (`key`, `name`, `description`, `enabled_globally`, `updated_at`) VALUES
	('mail', 'InovaMail', 'Correio eletrônico corporativo e caixas compartilhadas', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
	('calendar', 'InovaAgenda', 'Calendários, eventos e convites', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
	('drive', 'InovaDrive', 'Armazenamento e compartilhamento de arquivos', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
	('sso', 'InovaSSO', 'Provedor OIDC, Passkeys e login único', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000),
	('dash', 'InovaAdmin', 'Painel administrativo do workspace', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
