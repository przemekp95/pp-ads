# PP Ads
Read PLAN.md, docs/D0.md and README.md. Work in a branch based on origin/main.
Use Node from .nvmrc, pinned npm and npm ci. Follow test-first development.
Run ./.codex/check quick during edits and ./.codex/verify before delivery.
The local demo requires Docker Compose, Oracle Free and FFmpeg. Use only synthetic media.
Keep .local private. Never publish credentials, client data or raw logs.
apps/admin consumes HTTP only. apps/api owns Oracle transactions. No production rollout or payments.
