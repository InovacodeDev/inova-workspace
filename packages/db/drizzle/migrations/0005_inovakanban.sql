CREATE TABLE `kanban_columns` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status_key` text NOT NULL,
	`name` text NOT NULL,
	`tone` text DEFAULT 'secondary' NOT NULL,
	`wip_limit` integer,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_columns_project_status_idx` ON `kanban_columns` (`project_id`,`status_key`);--> statement-breakpoint
CREATE INDEX `kanban_columns_project_pos_idx` ON `kanban_columns` (`project_id`,`position`);--> statement-breakpoint
CREATE TABLE `kanban_issue_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`field` text NOT NULL,
	`from_value` text,
	`to_value` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `kanban_issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kanban_issue_activities_issue_idx` ON `kanban_issue_activities` (`issue_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `kanban_issue_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`author_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `kanban_issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kanban_issue_comments_issue_idx` ON `kanban_issue_comments` (`issue_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `kanban_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`sprint_id` text,
	`parent_id` text,
	`issue_number` integer NOT NULL,
	`issue_key` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`type` text DEFAULT 'task' NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`story_points` integer,
	`assignee_id` text,
	`reporter_id` text NOT NULL,
	`labels_json` text DEFAULT '[]' NOT NULL,
	`due_date` integer,
	`position` integer DEFAULT 0 NOT NULL,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`sprint_id`) REFERENCES `kanban_sprints`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`parent_id`) REFERENCES `kanban_issues`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_issues_issue_key_unique` ON `kanban_issues` (`issue_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_issues_project_num_idx` ON `kanban_issues` (`project_id`,`issue_number`);--> statement-breakpoint
CREATE INDEX `kanban_issues_project_status_idx` ON `kanban_issues` (`project_id`,`status`,`position`);--> statement-breakpoint
CREATE INDEX `kanban_issues_sprint_idx` ON `kanban_issues` (`sprint_id`);--> statement-breakpoint
CREATE INDEX `kanban_issues_assignee_idx` ON `kanban_issues` (`assignee_id`);--> statement-breakpoint
CREATE TABLE `kanban_project_members` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_project_members_unique_idx` ON `kanban_project_members` (`project_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `kanban_project_members_user_idx` ON `kanban_project_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `kanban_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`icon` text DEFAULT 'Kanban' NOT NULL,
	`tone` text DEFAULT 'primary' NOT NULL,
	`board_type` text DEFAULT 'scrum' NOT NULL,
	`issue_counter` integer DEFAULT 0 NOT NULL,
	`lead_user_id` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`lead_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kanban_projects_key_unique` ON `kanban_projects` (`key`);--> statement-breakpoint
CREATE TABLE `kanban_sprints` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`goal` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `kanban_projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kanban_sprints_project_status_idx` ON `kanban_sprints` (`project_id`,`status`);
--> statement-breakpoint
INSERT OR IGNORE INTO `app_features` (`key`, `name`, `description`, `enabled_globally`, `updated_at`) VALUES
	('kanban', 'InovaKanban', 'Gestão ágil de projetos, sprints, quadros e issues', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);