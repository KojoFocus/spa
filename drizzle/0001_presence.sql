CREATE TABLE "room_presence" (
	"socket_id" text NOT NULL,
	"code" text NOT NULL,
	"user_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_presence_socket_id_code_pk" PRIMARY KEY("socket_id","code")
);
--> statement-breakpoint
CREATE INDEX "room_presence_code" ON "room_presence" USING btree ("code");--> statement-breakpoint
CREATE INDEX "room_presence_seen" ON "room_presence" USING btree ("seen_at");