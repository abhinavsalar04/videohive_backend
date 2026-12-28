# VideoHive Backend

REST API for a YouTube-style video platform: accounts, video publishing, comments, likes, playlists, tweets, subscriptions and a channel dashboard.

**Stack:** Node.js (ES modules), Express 4, MongoDB with Mongoose, JWT auth, Multer and Cloudinary for media.

## Setup

### Prerequisites

- **Node.js** (tested on 22)
- **MongoDB**, either local or Atlas
- A **Cloudinary** account. Registration needs an avatar upload, so you cannot create a user without it.

### Steps

```bash
git clone git@github.com:abhinavsalar04/videohive_backend.git
cd videohive_backend

npm install

cp example.env .env    # then fill in the values

# Optional: local MongoDB in Docker
docker run -d --name videohive-mongo -p 27017:27017 mongo:7

npm run dev
```

`mongo:8` images may refuse to start on Linux kernel 6.19 or newer ([SERVER-121912](https://jira.mongodb.org/browse/SERVER-121912)); `mongo:7` works.

Check that it is running:

```bash
curl http://localhost:8000/api/v1/healthCheck
```

### Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Port the server listens on |
| `CORS_ORIGIN` | Frontend origin allowed to send cookies |
| `MONGODB_URI` | Connection string without a database name; `/VideoHive` is appended |
| `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_EXPIRY` | Signing key and lifetime of the access token |
| `REFRESH_TOKEN_SECRET`, `REFRESH_TOKEN_EXPIRY` | Signing key and lifetime of the refresh token |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary credentials |

Because the database name is appended to the end, a `MONGODB_URI` with a query string (`?retryWrites=true`) will not work. Remove the query string.

## Architecture

The code is layered. Each request passes through routes, middlewares and a controller, and controllers use the Mongoose models directly; there is no separate service layer.

```text
src/
├── index.js         Entry point: load env, connect to MongoDB, start the server
├── dotenvConfig.js  Loads .env; imported first so other modules can read it
├── app.js           Express app: global middlewares and route mounting
├── constants.js     Database name, cookie options, default messages
├── db/              MongoDB connection
├── routes/          URL and HTTP method → middlewares → controller
├── middlewares/     verifyJWT (auth) and upload (Multer)
├── controllers/     Validation, business logic, queries, response
├── models/          Mongoose schemas
└── utils/           asyncHandler, APIError, APIResponse, Cloudinary helpers
```

### Data model

```mermaid
erDiagram
    User ||--o{ Video : owns
    User ||--o{ Tweet : owns
    User ||--o{ Comment : writes
    User ||--o{ Playlist : owns
    User ||--o{ Like : gives
    User ||--o{ Subscription : "subscriber / channel"
    Video ||--o{ Comment : has
    Video }o--o{ Playlist : "listed in"
    Video |o--o{ Like : receives
    Comment |o--o{ Like : receives
    Tweet |o--o{ Like : receives
```

- A **channel is a user**. A `Subscription` links two users: `subscriber` and `channel`.
- A `Like` stores `likedBy` plus one target: `video`, `comment` or `tweet`.

## Code flow

### Startup

`index.js` loads `.env`, connects to MongoDB, then starts listening. If the connection fails, the error is logged and the server does not start.

### Request

```mermaid
flowchart LR
    A[Client] --> B["app.js<br/>JSON, CORS, cookies"]
    B --> C[Router]
    C --> D["verifyJWT<br/>protected routes"]
    D --> E["Multer<br/>upload routes"]
    E --> F[Controller]
    F --> G[(MongoDB)]
    F --> H[Cloudinary]
    F --> I[APIResponse]
    D -. error .-> J["asyncHandler<br/>error JSON"]
    F -. error .-> J
```

`asyncHandler` wraps `verifyJWT` and every controller, so they can throw an `APIError` without their own response handling.

```jsonc
// Success
{ "statusCode": 200, "message": "...", "data": {}, "success": true }
// Error
{ "success": false, "message": "..." }
```

### Authentication

1. **Register:** the avatar and optional cover image go to Cloudinary, and a `pre("save")` hook hashes the password with bcrypt.
2. **Login:** the server signs an access token and a refresh token, stores the refresh token on the user, and returns both in the body and as `httpOnly`, `secure` cookies.
3. **Protected request:** `verifyJWT` verifies the access token from the `accessToken` cookie or an `Authorization: Bearer <token>` header, loads the user and sets `req.user`.
4. **Refresh:** the `refreshToken` cookie must match the stored token. Both tokens are then replaced.
5. **Logout:** the stored refresh token and both cookies are cleared.

### File upload

1. Multer saves the file to `public/temp/`.
2. The controller sends it to Cloudinary with `uploadOnCloudinary`.
3. The local copy is deleted, whether or not the upload succeeds.
4. The Cloudinary URL is saved in MongoDB. For videos, the duration also comes from Cloudinary.

## API

Base path: `/api/v1`. Every endpoint needs an access token (cookie or `Authorization: Bearer` header) except those marked **public**.

Only the owner can update or delete a video, comment, playlist or tweet; anyone else gets a 404. A video's owner can also delete any comment on it. Private and unpublished videos are visible only to their owner, and nobody else can like them, comment on them, or read or like their comments.

### Users: `/users`

| Method | Path | Description | Input |
| --- | --- | --- | --- |
| POST | `/register` | Create an account (**public**) | multipart: `username`, `email`, `fullName`, `password`, `avatar`, `coverImage` (optional) |
| POST | `/login` | Log in (**public**) | `email` or `username`, `password` |
| POST | `/refresh-token` | Replace both tokens (**public**) | `refreshToken` cookie |
| POST | `/logout` | Log out | |
| POST | `/change-password` | Change password | `oldPassword`, `newPassword` |
| GET | `/active-user` | Current user | |
| PATCH | `/update-user` | Update details | `fullName`, `email` (both required) |
| PATCH | `/update-avatar` | Replace avatar | multipart: `avatar` |
| PATCH | `/update-cover-image` | Replace cover image | multipart: `coverImage` |
| GET | `/channel/:channel` | Channel profile by username | |

### Videos: `/videos`

| Method | Path | Description | Input |
| --- | --- | --- | --- |
| GET | `/list/:userId` | A user's videos | query: `page`, `limit`, `search`, `sortBy`, `sortType` (`asc` or `desc`) |
| POST | `/publish` | Upload and publish | multipart: `title`, `description`, `videoFile`, `thumbnail` |
| GET | `/:videoId` | Video with like count and `isLiked` | |
| PATCH | `/:videoId` | Update details | multipart: `title`, `description`, `thumbnail` (optional) |
| DELETE | `/:videoId` | Delete the video with its files, comments and likes | |
| PATCH | `/toggle-publish/:videoId` | Toggle `isPublished` | |
| PATCH | `/visibility/:videoId` | Set visibility | `visibility`: `PUBLIC` or `PRIVATE` |

### Comments: `/comments`

| Method | Path | Description | Input |
| --- | --- | --- | --- |
| GET | `/:videoId` | Comments on a video | query: `page`, `limit` |
| POST | `/:videoId` | Add a comment | `content` |
| GET | `/comment/:commentId` | Get one comment | |
| PUT | `/comment/:commentId` | Update | `content` |
| DELETE | `/comment/:commentId` | Delete | |

### Likes: `/likes`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/` | Videos liked by the current user |
| PUT | `/video/:videoId` | Toggle like on a video |
| PUT | `/tweet/:tweetId` | Toggle like on a tweet |
| PUT | `/comment/:commentId` | Toggle like on a comment |

### Playlists: `/playlists`

| Method | Path | Description | Input |
| --- | --- | --- | --- |
| GET | `/` | Current user's playlists | |
| POST | `/` | Create | `title`, `description` |
| GET | `/:playlistId` | Playlist with its videos | |
| PATCH | `/:playlistId` | Update | `title` and/or `description` |
| DELETE | `/:playlistId` | Delete | |
| PATCH | `/:playlistId/:videoId` | Add a video | |
| DELETE | `/:playlistId/:videoId` | Remove a video | |

### Tweets: `/tweets`

| Method | Path | Description | Input |
| --- | --- | --- | --- |
| POST | `/create` | Create | `content` |
| GET | `/user/:userId` | Your own tweets; other user IDs are rejected | |
| GET | `/:tweetId` | Get one tweet | |
| PATCH | `/:tweetId` | Update | `content` |
| DELETE | `/:tweetId` | Delete | |

### Subscriptions: `/subscriptions`

| Method | Path | Description |
| --- | --- | --- |
| GET | `/subscribers/:channelId` | Subscribers of a channel (**public**) |
| GET | `/subscribed-channels` | Channels the current user follows |
| PATCH | `/toggle-subscription/:channelId` | Subscribe or unsubscribe |

### Dashboard and health

| Method | Path | Description |
| --- | --- | --- |
| GET | `/dashboard/channel-stats/:channelId` | Subscriber count of `:channelId`; video and like counts of the current user |
| GET | `/dashboard/channel-videos` | All videos of the current user |
| GET | `/healthCheck` | Service status (**public**) |

## Known limitations

- Malformed IDs in the URL usually return HTTP 500 instead of 400.
- There are no automated tests.
