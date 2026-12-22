import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const upsertFeatureFlagSchema = z
  .object({
    description: z.string().optional(),
    enabled: z.boolean(),
    /**
     * Structured config attached to flags that declare `payload` in the
     * registry (today only `maintenance_banner`). Sent as a plain object
     * to keep the contract simple; the service validates the shape
     * against the registry entry before persisting.
     */
    payloadJson: z.record(z.string(), z.unknown()).nullish(),
  })
  .strict();
export class UpsertFeatureFlagDto extends createZodDto(upsertFeatureFlagSchema) {}
