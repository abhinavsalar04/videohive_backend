# Issues to fix

Tick an item off, or delete it, in the same commit that fixes it.

- [ ] **Deleting a comment or tweet leaves its likes behind**
  - Where: `deleteComment` in `src/controllers/comment.controller.js`, `deleteTweet` in `src/controllers/tweet.controller.js`
  - Fix: delete the matching `Like` documents too, as `deleteVideo` does.
  - Done when: no likes remain for a deleted comment or tweet, and other likes are untouched.

- [ ] **Playlists keep the ID of a deleted video**
  - Where: `deleteVideo` in `src/controllers/video.controller.js`
  - Impact: hidden when a playlist is opened by ID, but `GET /playlists` still returns the ID.
  - Fix: `$pull` the video ID from every playlist before deleting the video.
  - Done when: no playlist contains the ID of a deleted video.

- [ ] **Data from videos deleted before the cleanup fix is still there**
  - What: comments and likes in MongoDB, video files and thumbnails in Cloudinary.
  - Fix: a one-time script that finds comments and likes whose video no longer exists, and Cloudinary files that no document uses. Avatars and cover images are in the same Cloudinary account, so exclude them.
  - Take a database backup and list what would be deleted before deleting anything.
  - Done when: the script finds nothing left to remove.

- [ ] **`getWatchHistory` cannot be used**
  - Where: `src/controllers/user.controller.js`, `src/routes/user.routes.js`
  - Problems: it has no route, `mongoose` is not imported in the controller so it would crash, and nothing ever adds videos to `watchHistory`.
  - Fix: import `mongoose`, add a protected route, record a video when it is watched, and filter the results with `videosVisibleTo` so private videos stay hidden.
  - Done when: a watched video appears in the user's history, and videos hidden from them do not.

- [ ] **No automated tests**
  - Where: `npm test` in `package.json` only prints an error.
  - Fix: start with access control, checking each update and delete endpoint as the owner and as another user.
  - Done when: `npm test` runs these checks against a test database.

## Smaller issues

- [ ] **Replacing a video's thumbnail leaves the old one in Cloudinary.** Remove it in `updateVideo` after the update succeeds.
- [ ] **Channel stats leave out some counts instead of returning `0`.** Add `?? 0` to each field of `channelStats` in `getChannelStats`.
- [ ] **Uploads rejected by validation leave their files in `public/temp`.** Affects `registerUser`, `publishVideo` and `updateVideo`.
- [ ] **Malformed IDs usually return 500 instead of 400.** Handle Mongoose `CastError` and invalid `ObjectId` errors in `src/utils/asyncHandler.js`, then remove the note from the README.
- [ ] **Files of private videos open for anyone who has the Cloudinary link.** Needs Cloudinary's authenticated or signed delivery.
