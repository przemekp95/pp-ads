import { AbrController } from "./abr-controller.js";
import { VodController } from "./vod.js";
export { closeMediaPool } from "./media-auth.js";
import { PreviewController } from "./preview.js";
import { PublicationController } from "./publication.js";
import { EditorialController } from "./editorial.js";
import { Module } from "@nestjs/common";
import { IngestController } from "./ingest.js";
import { WebhookController } from "./webhook.js";
@Module({
  controllers: [
    AbrController,
    VodController,
    PreviewController,
    PublicationController,
    EditorialController,
    IngestController,
    WebhookController,
  ],
})
export class MediaModule {}
