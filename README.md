# VivuViet — Backend API

REST API for **[VivuViet](https://vivuviet.info.vn)**, a travel platform for exploring Vietnam's 34 provinces and the services that local partners offer there.

> A solo project: UI/UX design in Figma, frontend, backend and deployment, all built by one person.

| | |
|---|---|
| **Live site** | [vivuviet.info.vn](https://vivuviet.info.vn) |
| **API** | `https://vivuviet-backend.onrender.com/api` |
| **Frontend repo** | [VinHa28/vivuviet-frontend](https://github.com/VinHa28/vivuviet-frontend) |
| **Design** | [Figma](https://www.figma.com/design/ZNUj0E5Tvmf10UzOO5gxLX/VivuViet) |

## Tech stack

- **Runtime:** Node.js, Express 5, ES modules
- **Database:** MongoDB Atlas with Mongoose 9
- **Auth:** JSON Web Tokens and bcrypt
- **Media:** Multer (in-memory) streamed to Cloudinary
- **Email:** Nodemailer over Gmail SMTP
- **Hosting:** Render

## Features

**Travelers (public)**
- Browse provinces, their destinations, articles, events and partner services
- Filter services by province, destination and type (tour, hotel, homestay, restaurant, transport, experience)

**Partners**
- Register as a partner. The account stays `pending` until an admin reviews it, and the partner receives an approval or rejection email.
- Manage their own services. Every new service, and every edit to one, goes back to admin moderation before it is shown again.
- Premium partners can publish articles, which are also moderated.
- In-app notifications for moderation results

**Admins**
- Approve or reject partners, services and articles
- Manage provinces (show or hide, banner) and destinations (draft or published, banner, gallery)
- Manage events. Their status (`upcoming`, `active`, `ended`) is derived from their dates.
- Dashboard statistics

## Architecture

```mermaid
flowchart LR
    FE["Next.js frontend<br/>(Docker)"] -->|"HTTPS /api"| API["Express API<br/>(Render)"]
    API --> DB[("MongoDB Atlas")]
    API --> CDN["Cloudinary<br/>(images)"]
    API --> SMTP["Gmail SMTP<br/>(emails)"]
```

The code is split into feature modules. Each module owns its model, controller, routes and, where needed, a service.

```
src/
├── app.js                 # Express app: CORS, routes, 404 and error handlers
├── server.js              # Boot: DB → Cloudinary → SMTP → listen
├── config/                # env loading, DB, Cloudinary, mail transporter
├── middlewares/           # auth (protect / role guards), upload, validation
├── modules/
│   ├── auth/              # login, partner registration, current user
│   ├── user/              # partner profiles
│   ├── province/          # 34 provinces
│   ├── destination/       # destinations + location resolution helper
│   ├── service/           # partner services
│   ├── post/              # articles
│   ├── event/             # festivals and events
│   ├── notification/      # in-app notifications
│   └── admin/             # moderation and management endpoints
├── routes/index.js        # mounts every module under /api
├── scripts/               # data migrations and seed data
└── utils/                 # response helper, Cloudinary upload, email, JWT
```

### Data model

```mermaid
erDiagram
    PROVINCE ||--o{ DESTINATION : has
    PROVINCE ||--o{ SERVICE : "located in"
    PROVINCE ||--o{ POST : "about"
    DESTINATION |o--o{ SERVICE : "optionally at"
    DESTINATION |o--o{ POST : "optionally about"
    USER ||--o{ SERVICE : "partner owns"
    USER ||--o{ POST : writes
    USER ||--o{ NOTIFICATION : receives
```

A service or article always belongs to a **province**, and can also point to a **destination** inside that province. The API rejects a destination that does not belong to the given province. Partners can only pick provinces that are shown and destinations that are published.

## API overview

All endpoints are prefixed with `/api`. Responses use one shape:

```json
{ "success": true, "message": "…", "data": { } }
```

| Area | Endpoints | Access |
|---|---|---|
| Auth | `POST /auth/login`, `POST /auth/register-partner`, `GET /auth/me` | Public / logged in |
| Provinces | `GET /provinces`, `GET /provinces/:code` | Public |
| Destinations | `GET /destinations?province=`, `GET /destinations/:slug` | Public |
| Services | `GET /services`, `GET /services/:id` | Public |
| | `GET /services/my-services`, `POST`, `PUT /:id`, `DELETE /:id` | Partner |
| Articles | `GET /posts/partner-posts`, `POST /posts`, `PUT /posts/:id`, `DELETE /posts/:id` | Premium partner |
| Events | `GET /events`, `/events/upcoming`, `/events/active`, `/events/:id` | Public |
| | `POST`, `PUT /:id`, `DELETE /:id` | Admin |
| Users | `GET /users/premium`, `GET /users/profiles`, `PUT /users/profile` | Public / partner |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | Logged in |
| Admin | `/admin/stats`, `/admin/partners`, `/admin/services`, `/admin/posts`, `/admin/provinces`, `/admin/destinations` | Admin |

Errors use the same shape with `success: false` and a matching status code:
- `400` for validation errors, bad uploads (file over 3 MB, not an image) and invalid JSON
- `401` / `403` for authentication and permission errors
- `404` for unknown routes, returned as JSON
- `409` when deleting or moving a destination that is still in use

## Getting started

**Requirements:**
- Node.js 20 or later
- MongoDB, local or Atlas
- A Cloudinary account. The server pings Cloudinary on boot and will not start without valid keys.

```bash
git clone https://github.com/VinHa28/vivuviet-backend.git
cd vivuviet-backend
npm install
cp .env.example .env.development   # then fill in the values
npm run dev                         # http://localhost:5000
```

### Environment variables

The server loads `.env.<NODE_ENV>`, so it reads `.env.development` for `npm run dev` and `.env.production` for `npm start`.

| Variable | Description |
|---|---|
| `PORT` | HTTP port (default `5000`) |
| `MONGO_URI` | MongoDB connection string. Use a separate database for development. |
| `JWT_SECRET` | Secret used to sign tokens |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary credentials |
| `CORS_ALLOWED_ORIGINS` | Comma-separated list of allowed origins, e.g. `http://localhost:3000` |
| `FRONTEND_URL` | Used for links in emails |
| `EMAIL_USER`, `EMAIL_PASS` | Gmail address and App Password. Optional: without them the server only logs a warning. |

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start with nodemon (`NODE_ENV=development`) |
| `npm start` | Start in production mode |
| `npm run migrate:province` | Province and destination migration (see below) |

## Migration: splitting provinces and destinations

The first version stored the 34 provinces as "destinations". Version 2 makes **provinces** and **destinations** separate collections, so a province can contain many destinations. For example, Quảng Ninh contains Hạ Long Bay.

`src/scripts/migrate-province-destination.js` moves the existing data:

- **Dry run by default.** It prints what it would change and writes nothing. Pass `--apply` to write.
- **Idempotent.** Running it again on migrated data changes nothing.
- **Keeps IDs.** Provinces keep the `_id`s of the old documents, so existing references stay valid.
- **Sample data.** `--seed-samples` adds sample destinations.

```bash
npm run migrate:province                 # dry run
npm run migrate:province -- --apply      # write changes
```

Production was migrated without downtime, in this order:
1. Back up the data.
2. Run the dry run.
3. Deploy the API with backward-compatible endpoints.
4. Apply the migration.
5. Release the new frontend.
6. Remove the legacy endpoints.

## Deployment

Render builds and deploys every push to `main` with `npm start`. Production environment variables are set in the Render dashboard.

## Author

**VinhHV**: design, frontend, backend and deployment.
GitHub: [@VinHa28](https://github.com/VinHa28)
