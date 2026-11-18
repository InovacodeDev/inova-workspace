CREATE TABLE `github_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_login` text NOT NULL,
	`api_base_url` text DEFAULT 'https://api.github.com' NOT NULL,
	`access_token` text NOT NULL,
	`token_mask` text NOT NULL,
	`webhook_secret` text,
	`status` text DEFAULT 'active' NOT NULL,
	`last_synced_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `github_issue_links` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`issue_id` text,
	`repo_full_name` text NOT NULL,
	`kind` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`html_url` text NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`author_login` text DEFAULT '' NOT NULL,
	`branch_name` text,
	`synced_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issue_id`) REFERENCES `kanban_issues`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_issue_links_repo_num_idx` ON `github_issue_links` (`project_id`,`repo_full_name`,`kind`,`number`);--> statement-breakpoint
CREATE INDEX `github_issue_links_issue_idx` ON `github_issue_links` (`issue_id`);--> statement-breakpoint
CREATE INDEX `github_issue_links_project_idx` ON `github_issue_links` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `github_project_repos` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`connection_id` text,
	`repo_full_name` text NOT NULL,
	`repo_url` text NOT NULL,
	`default_branch` text DEFAULT 'main' NOT NULL,
	`auto_link_by_key` integer DEFAULT true NOT NULL,
	`auto_move_status` integer DEFAULT true NOT NULL,
	`last_synced_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `github_connections`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_project_repos_unique_idx` ON `github_project_repos` (`project_id`,`repo_full_name`);--> statement-breakpoint
CREATE INDEX `github_project_repos_project_idx` ON `github_project_repos` (`project_id`);--> statement-breakpoint
UPDATE `app_features` SET `name` = 'InovaAtlas', `description` = 'Base de conhecimento, espaços e páginas colaborativas' WHERE `key` = 'docs';--> statement-breakpoint
UPDATE `app_features` SET `name` = 'InovaFlow', `description` = 'Gestão ágil de projetos, sprints, quadros, issues e integração GitHub' WHERE `key` = 'kanban';