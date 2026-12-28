CREATE TABLE `annual_referrals` (
	`request_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`decision_revision` int unsigned NOT NULL,
	`settlement_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`actor_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	`covered_numerator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`covered_denominator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`shortfall_numerator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`shortfall_denominator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	CONSTRAINT `annual_referrals_request_id_decision_revision_pk` PRIMARY KEY(`request_id`,`decision_revision`)
);
--> statement-breakpoint
CREATE TABLE `leave_requests` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`issuance_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`policy_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`submitted_by` char(36) character set ascii collate ascii_bin NOT NULL,
	`submitted_at` datetime(3) NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`days` int unsigned NOT NULL,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`revision` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `leave_requests_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_request_number` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE TABLE `settlements` (
	`id` char(36) character set ascii collate ascii_bin NOT NULL,
	`employee_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`issuance_id` char(36) character set ascii collate ascii_bin NOT NULL,
	`starts_on` date NOT NULL,
	`ends_on` date NOT NULL,
	`unit` varchar(12) character set ascii collate ascii_bin NOT NULL,
	`state` varchar(24) character set ascii collate ascii_bin NOT NULL,
	`amount_numerator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`amount_denominator` varchar(96) character set ascii collate ascii_bin NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`revision` int unsigned NOT NULL DEFAULT 1,
	CONSTRAINT `settlements_id_pk` PRIMARY KEY(`id`),
	CONSTRAINT `uq_settlement_number` UNIQUE(`issuance_id`)
);
--> statement-breakpoint
CREATE INDEX `ix_referral_settlement` ON `annual_referrals` (`settlement_id`);
--> statement-breakpoint
CREATE INDEX `ix_referral_actor` ON `annual_referrals` (`actor_id`,`recorded_at`);
--> statement-breakpoint
CREATE INDEX `ix_request_overlap` ON `leave_requests` (`employee_id`,`state`,`starts_on`);
--> statement-breakpoint
CREATE INDEX `ix_request_policy` ON `leave_requests` (`policy_id`);
--> statement-breakpoint
CREATE INDEX `ix_request_submitter` ON `leave_requests` (`submitted_by`,`submitted_at`);
--> statement-breakpoint
CREATE INDEX `ix_settlement_queue` ON `settlements` (`state`,`created_at`,`id`);
--> statement-breakpoint
CREATE INDEX `ix_settlement_employee` ON `settlements` (`employee_id`,`starts_on`,`ends_on`);
--> statement-breakpoint
ALTER TABLE `annual_referrals` ADD CONSTRAINT `annual_referrals_request_id_leave_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `leave_requests`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_referrals` ADD CONSTRAINT `annual_referrals_settlement_id_settlements_id_fk` FOREIGN KEY (`settlement_id`) REFERENCES `settlements`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `annual_referrals` ADD CONSTRAINT `annual_referrals_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_requests` ADD CONSTRAINT `leave_requests_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_requests` ADD CONSTRAINT `leave_requests_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_requests` ADD CONSTRAINT `leave_requests_policy_id_annual_policies_id_fk` FOREIGN KEY (`policy_id`) REFERENCES `annual_policies`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `leave_requests` ADD CONSTRAINT `leave_requests_submitted_by_users_id_fk` FOREIGN KEY (`submitted_by`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `settlements` ADD CONSTRAINT `settlements_employee_id_employees_id_fk` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE restrict ON UPDATE restrict;
--> statement-breakpoint
ALTER TABLE `settlements` ADD CONSTRAINT `settlements_issuance_id_numbering_issuances_id_fk` FOREIGN KEY (`issuance_id`) REFERENCES `numbering_issuances`(`id`) ON DELETE restrict ON UPDATE restrict;
