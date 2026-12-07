import { createEnv } from '@t3-oss/env-core';
import { z } from 'zod';

// t3-env style: the schema of each key, and the variable standing behind it.
export const env = createEnv({
  server: {
    PAYMENTS_TOPIC: z.string().default('payments.settled'),
    REFUNDS_TOPIC: z.string(),
  },
  runtimeEnv: {
    PAYMENTS_TOPIC: process.env.PAYMENTS_TOPIC,
    REFUNDS_TOPIC: process.env.SHOP_REFUNDS_TOPIC,
  },
});

// The whole environment handed over: each key is the variable of its name.
export const notices = createEnv({
  shared: { NOTICES_TOPIC: z.string() },
  runtimeEnv: process.env,
});
