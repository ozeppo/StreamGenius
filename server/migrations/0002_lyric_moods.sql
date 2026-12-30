CREATE TABLE `lyric_moods` (
	`track_id` integer PRIMARY KEY NOT NULL,
	`model` text NOT NULL,
	`scores` text,
	`checked_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
