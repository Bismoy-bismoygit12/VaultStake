'use client';

import React from 'react';
import { StakingHub } from '@/components/staking/StakingHub';

export default function HomePage() {
  return <StakingHub showHero initialTab="available" />;
}
