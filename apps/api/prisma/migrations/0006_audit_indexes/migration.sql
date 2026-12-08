-- CreateIndex
CREATE INDEX IF NOT EXISTS "reward_allocations_paid_at_idx" ON "reward_allocations"("paid_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "reward_allocations_user_ref_id_payoutStatus_paid_at_idx" ON "reward_allocations"("user_ref_id", "payoutStatus", "paid_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "staking_requests_provider_ref_idx" ON "staking_requests"("provider_ref");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "staking_transactions_reference_entity_id_idx" ON "staking_transactions"("reference_entity_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "unbonding_records_user_ref_id_position_id_idx" ON "unbonding_records"("user_ref_id", "position_id");
