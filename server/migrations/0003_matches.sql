CREATE TABLE `matches` (
	`track_id` integer PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`title` text,
	`artist` text,
	`album` text,
	`cover` text,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
