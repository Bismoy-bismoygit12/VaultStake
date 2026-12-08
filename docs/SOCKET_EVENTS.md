# Socket.IO Real-Time Events

Defined in `packages/shared/src/socket-events.ts` and `apps/api/src/sockets/index.ts`.

## Authentication & Rooms

- Handshake validates either the `staking_session` HttpOnly cookie (user) or `adminToken`/`admin_session` JWT (admin).
- Rooms:
  - `user:{userId}` — private to the authenticated user.
  - `admin:{role}` — restricted to `SUPER_ADMIN`, `OPS_FINANCE`, `SUPPORT_CONTENT`.
  - `asset:{assetId}` — asset availability and maintenance updates.

## Events

- **User**: `staking.status_updated`, `unstaking.status_updated`, `unbonding.progress_updated`, `rewards.credited`, `balances.refresh_required`, `transfer.status_updated`, `notification.created`, `asset.availability_changed`, `network.maintenance_updated`.
- **Admin**: `admin.operation.pending`, `admin.operation.failed`, `admin.unbonding.updated`, `admin.reconciliation.alert`, `admin.provider.status`, `admin.dashboard.tick`.

> **Security Rule**: Socket.IO is strictly read-only. Financial operations only execute via authenticated REST endpoints.
