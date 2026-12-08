-- CreateTable
CREATE TABLE "email_gateway_configs" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "provider" TEXT NOT NULL DEFAULT 'sandbox',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "from_name" TEXT NOT NULL DEFAULT 'MyloraStake',
    "from_email" TEXT NOT NULL DEFAULT 'noreply@mylorastake.com',
    "reply_to" TEXT,
    "smtp_host" TEXT,
    "smtp_port" INTEGER NOT NULL DEFAULT 587,
    "smtp_secure" BOOLEAN NOT NULL DEFAULT false,
    "smtp_user" TEXT,
    "smtp_pass_enc" TEXT,
    "api_url" TEXT,
    "api_key_enc" TEXT,
    "updated_by_admin_id" UUID,
    "last_tested_at" TIMESTAMP(3),
    "last_test_status" TEXT,
    "last_test_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_gateway_configs_pkey" PRIMARY KEY ("id")
);
