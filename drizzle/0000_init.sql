CREATE TABLE "link_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "match_events" (
	"match_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "match_events_match_id_seq_pk" PRIMARY KEY("match_id","seq")
);
--> statement-breakpoint
CREATE TABLE "match_players" (
	"match_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"user_id" uuid,
	"display_name" text NOT NULL,
	"is_bot" boolean DEFAULT false NOT NULL,
	"team" text,
	"score" integer NOT NULL,
	"won" boolean NOT NULL,
	"rounds_won" integer DEFAULT 0 NOT NULL,
	"dries_declared" integer DEFAULT 0 NOT NULL,
	"dries_won" integer DEFAULT 0 NOT NULL,
	"ogban_committed" integer DEFAULT 0 NOT NULL,
	"ogban_caught" integer DEFAULT 0 NOT NULL,
	"ogban_conceded" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "match_players_match_id_seat_pk" PRIMARY KEY("match_id","seat")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_key" text NOT NULL,
	"mode" text NOT NULL,
	"difficulty" text,
	"target" integer NOT NULL,
	"rounds" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"forfeit" boolean DEFAULT false NOT NULL,
	"winner_seat" integer NOT NULL,
	"room_code" text,
	"team_match_id" uuid,
	"tournament_id" uuid,
	"tournament_round" integer,
	"verified" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"host_id" uuid NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "team_match_members" (
	"team_match_id" uuid NOT NULL,
	"user_id" uuid,
	"display_name" text NOT NULL,
	"team" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "team_match_members_team_match_id_team_position_pk" PRIMARY KEY("team_match_id","team","position")
);
--> statement-breakpoint
CREATE TABLE "team_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_key" text NOT NULL,
	"room_code" text,
	"tournament_id" uuid,
	"tournament_round" integer,
	"team_size" integer NOT NULL,
	"format" text NOT NULL,
	"team_a_name" text NOT NULL,
	"team_b_name" text NOT NULL,
	"winner" text NOT NULL,
	"tables_a" integer NOT NULL,
	"tables_b" integer NOT NULL,
	"points_a" integer NOT NULL,
	"points_b" integer NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tournament_entries" (
	"tournament_id" uuid NOT NULL,
	"user_id" uuid,
	"display_name" text NOT NULL,
	"entry_name" text NOT NULL,
	"seed" integer NOT NULL,
	"finish" text NOT NULL,
	CONSTRAINT "tournament_entries_tournament_id_entry_name_display_name_pk" PRIMARY KEY("tournament_id","entry_name","display_name")
);
--> statement-breakpoint
CREATE TABLE "tournaments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_key" text NOT NULL,
	"room_code" text NOT NULL,
	"name" text NOT NULL,
	"entrants" text NOT NULL,
	"team_size" integer,
	"size" integer NOT NULL,
	"target" integer NOT NULL,
	"champion_name" text NOT NULL,
	"bracket" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text,
	"password_hash" text,
	"display_name" text NOT NULL,
	"is_guest" boolean DEFAULT true NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "link_codes" ADD CONSTRAINT "link_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_players" ADD CONSTRAINT "match_players_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_players" ADD CONSTRAINT "match_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_match_members" ADD CONSTRAINT "team_match_members_team_match_id_team_matches_id_fk" FOREIGN KEY ("team_match_id") REFERENCES "public"."team_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_match_members" ADD CONSTRAINT "team_match_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_entries" ADD CONSTRAINT "tournament_entries_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournament_entries" ADD CONSTRAINT "tournament_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_players_user" ON "match_players" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "matches_source" ON "matches" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "matches_ended" ON "matches" USING btree ("ended_at");--> statement-breakpoint
CREATE INDEX "matches_tournament" ON "matches" USING btree ("tournament_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_code" ON "rooms" USING btree ("code");--> statement-breakpoint
CREATE INDEX "rooms_status" ON "rooms" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sessions_user" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "team_match_members_user" ON "team_match_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_matches_source" ON "team_matches" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "tournament_entries_user" ON "tournament_entries" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tournaments_source" ON "tournaments" USING btree ("source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_lower" ON "users" USING btree (lower("username"));