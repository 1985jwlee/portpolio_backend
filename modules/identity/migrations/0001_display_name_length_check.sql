ALTER TABLE "identity"."user_account" ADD CONSTRAINT "user_account_display_name_length_check" CHECK (char_length("display_name") <= 40);
