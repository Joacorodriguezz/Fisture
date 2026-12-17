CREATE TABLE `calendar_syncs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`match_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_event_id` text,
	`status` text DEFAULT 'pending',
	`last_synced_at` integer,
	`synced_date_time` integer,
	`synced_state` text,
	`synced_venue` text,
	`error_message` text,
	`previous_date_time` integer,
	`date_time_changed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_calendar_syncs_status` ON `calendar_syncs` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_calendar_syncs_user_match` ON `calendar_syncs` (`user_id`,`match_id`);--> statement-breakpoint
CREATE TABLE `league_teams` (
	`league_id` text NOT NULL,
	`team_id` text NOT NULL,
	PRIMARY KEY(`league_id`, `team_id`),
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_league_teams_team` ON `league_teams` (`team_id`);--> statement-breakpoint
CREATE TABLE `leagues` (
	`id` text PRIMARY KEY NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`country` text NOT NULL,
	`logo` text,
	`season` integer NOT NULL,
	`source` text DEFAULT 'football-data' NOT NULL,
	`is_active` integer DEFAULT true,
	`is_featured` integer DEFAULT true NOT NULL,
	`slug` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leagues_external_id_unique` ON `leagues` (`external_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `leagues_slug_idx` ON `leagues` (`slug`);--> statement-breakpoint
CREATE TABLE `matches` (
	`id` text PRIMARY KEY NOT NULL,
	`external_id` text NOT NULL,
	`home_team_id` text NOT NULL,
	`away_team_id` text NOT NULL,
	`league_id` text NOT NULL,
	`date_time` integer NOT NULL,
	`venue` text,
	`status` text DEFAULT 'scheduled',
	`home_score` integer,
	`away_score` integer,
	`round` text,
	`source` text DEFAULT 'football-data' NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s', 'now')),
	FOREIGN KEY (`home_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`away_team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `matches_external_id_unique` ON `matches` (`external_id`);--> statement-breakpoint
CREATE INDEX `idx_matches_date` ON `matches` (`date_time`);--> statement-breakpoint
CREATE INDEX `idx_matches_home_team` ON `matches` (`home_team_id`);--> statement-breakpoint
CREATE INDEX `idx_matches_away_team` ON `matches` (`away_team_id`);--> statement-breakpoint
CREATE INDEX `idx_matches_league_source` ON `matches` (`league_id`,`source`);--> statement-breakpoint
CREATE TABLE `oauth_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_id` text NOT NULL,
	`tenant_id` text,
	`email` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`token_expires_at` integer,
	`created_at` integer DEFAULT (strftime('%s', 'now')),
	`last_login_at` integer DEFAULT (strftime('%s', 'now')),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_identities_provider_id_idx` ON `oauth_identities` (`provider`,`provider_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_identities_user_provider_idx` ON `oauth_identities` (`user_id`,`provider`);--> statement-breakpoint
CREATE INDEX `oauth_identities_user_id_idx` ON `oauth_identities` (`user_id`);--> statement-breakpoint
CREATE TABLE `prode_group_leagues` (
	`group_id` text NOT NULL,
	`league_id` text NOT NULL,
	PRIMARY KEY(`group_id`, `league_id`),
	FOREIGN KEY (`group_id`) REFERENCES `prode_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `prode_group_leagues_league_idx` ON `prode_group_leagues` (`league_id`);--> statement-breakpoint
CREATE TABLE `prode_group_members` (
	`group_id` text NOT NULL,
	`user_id` text NOT NULL,
	`joined_at` integer NOT NULL,
	PRIMARY KEY(`group_id`, `user_id`),
	FOREIGN KEY (`group_id`) REFERENCES `prode_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `prode_group_members_user_idx` ON `prode_group_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `prode_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`invite_code` text NOT NULL,
	`owner_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`prize` text,
	`start_at` integer,
	`updated_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prode_groups_invite_code_unique` ON `prode_groups` (`invite_code`);--> statement-breakpoint
CREATE TABLE `prode_matches` (
	`match_id` text PRIMARY KEY NOT NULL,
	`fase` text NOT NULL,
	`created_at` integer NOT NULL,
	`home_goals_90` integer,
	`away_goals_90` integer,
	`closed_at` integer,
	`pasa` text,
	`auto_home_goals_90` integer,
	`auto_away_goals_90` integer,
	`auto_pasa` text,
	`auto_regla` text,
	`auto_visto_at` integer,
	`auto_confirmado_at` integer,
	`excluded_at` integer,
	`pasada_at` integer,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `prode_predictions` (
	`user_id` text NOT NULL,
	`match_id` text NOT NULL,
	`home_goals` integer NOT NULL,
	`away_goals` integer NOT NULL,
	`pasa` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `match_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_prode_predictions_match` ON `prode_predictions` (`match_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`kind` text DEFAULT 'leagues' NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`status` text NOT NULL,
	`duration_ms` integer,
	`results` text DEFAULT '[]' NOT NULL,
	`issues` text DEFAULT '[]' NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `idx_sync_runs_started` ON `sync_runs` (`started_at`);--> statement-breakpoint
CREATE INDEX `idx_sync_runs_kind_started` ON `sync_runs` (`kind`,`started_at`);--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`short_name` text,
	`logo` text,
	`league_id` text NOT NULL,
	`country` text,
	`source` text DEFAULT 'football-data' NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s', 'now')),
	`slug` text,
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teams_external_id_unique` ON `teams` (`external_id`);--> statement-breakpoint
CREATE INDEX `idx_teams_name` ON `teams` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `teams_slug_idx` ON `teams` (`slug`);--> statement-breakpoint
CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`reminder_60` integer DEFAULT true NOT NULL,
	`reminder_15` integer DEFAULT true NOT NULL,
	`theme` text DEFAULT 'papel' NOT NULL,
	`auto_sync_default` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_teams` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`team_id` text NOT NULL,
	`auto_sync` integer DEFAULT true,
	`created_at` integer DEFAULT (strftime('%s', 'now')),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_user_teams_user` ON `user_teams` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_user_teams_team` ON `user_teams` (`team_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`name` text,
	`image` text,
	`provider` text NOT NULL,
	`provider_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`token_expires_at` integer,
	`created_at` integer DEFAULT (strftime('%s', 'now')),
	`calendar_reconciled_at` integer,
	`calendar_auth_status` text DEFAULT 'ok' NOT NULL,
	`onboarded_at` integer,
	`display_name` text,
	`signup_source` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `idx_users_calendar_reconciled` ON `users` (`calendar_reconciled_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_lower_idx` ON `users` (lower("email"));