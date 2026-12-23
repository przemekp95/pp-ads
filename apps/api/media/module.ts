import { EditorialController } from "./editorial.js";
import { Module } from "@nestjs/common";
import { IngestController } from "./ingest.js";
import { WebhookController } from "./webhook.js";
@Module({
  controllers: [EditorialController, IngestController, WebhookController],
})
export class MediaModule {}
