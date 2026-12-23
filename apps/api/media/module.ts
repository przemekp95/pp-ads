import { PublicationController } from "./publication.js";
import { EditorialController } from "./editorial.js";
import { Module } from "@nestjs/common";
import { IngestController } from "./ingest.js";
import { WebhookController } from "./webhook.js";
@Module({
  controllers: [
    PublicationController,
    EditorialController,
    IngestController,
    WebhookController,
  ],
})
export class MediaModule {}
