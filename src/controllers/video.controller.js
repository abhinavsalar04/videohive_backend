import { APIError } from "../utils/APIError.js";
import { APIResponse } from "../utils/APIResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { Video, videosVisibleTo } from "../models/video.model.js";
import {
  getPublicIdFromUrl,
  removeFromCloudinary,
  uploadOnCloudinary,
} from "../utils/cloudinary.js";
import mongoose from "mongoose";
import fs from "fs";
import { Like } from "../models/like.model.js";
import { Comment } from "../models/comment.model.js";

const getAllVideos = asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, search, sortBy, sortType } = req.query;
  const { userId } = req.params;

  if (!userId) {
    throw new APIError(400, "UserId is required!");
  }

  const searchRegex = new RegExp(search, "i");
  const searchQuery = {
    owner: userId,
    $and: [videosVisibleTo(req.user._id)],
  };

  if (search?.trim()) {
    searchQuery.$or = [{ title: searchRegex }, { description: searchRegex }];
  }

  const sortingParams = {};
  if (sortBy && sortType) {
    sortingParams[sortBy] = sortType === "asc" ? 1 : -1;
  }

  const documentsCount = await Video.countDocuments(searchQuery);
  const totalPages = Math.max(Math.ceil(documentsCount / limit), 1);
  const skippedDocuments = (page - 1) * limit;

  const videosData = await Video.find(searchQuery)
    .sort(sortingParams)
    .skip(skippedDocuments)
    .limit(limit);

  if (!videosData) {
    throw new APIError(400, "Invalid userId!");
  }

  return res.status(200).json(
    new APIResponse(200, "Videos fetched successfully!", {
      videos: videosData,
      pages: totalPages,
      count: documentsCount,
    })
  );
});

const publishVideo = asyncHandler(async (req, res) => {
  const { title, description } = req.body;
  const { _id } = req.user;

  const videoFileLocalPath = req.files?.videoFile?.[0]?.path;
  const thumbnailFileLocalPath = req.files?.thumbnail?.[0]?.path;

  if (
    [title, description, videoFileLocalPath, thumbnailFileLocalPath]?.some(
      (item) => !item || item?.trim() === ""
    )
  ) {
    throw new APIError(
      400,
      "Title, description, video, thumbnail one of these fields is missing"
    );
  }

  const videoCloudinaryResponse = await uploadOnCloudinary(videoFileLocalPath);

  if (!videoCloudinaryResponse) {
    throw new APIError(500, "Server error! Unable to upload video");
  }

  const thumbnailCloudinaryResponse = await uploadOnCloudinary(
    thumbnailFileLocalPath
  );

  if (!thumbnailCloudinaryResponse) {
    throw new APIError(500, "Server error! Unable to upload thumbnail");
  }

  const publishedVideo = await Video.create({
    title,
    description,
    thumbnail: thumbnailCloudinaryResponse?.url,
    videoFile: videoCloudinaryResponse?.url,
    duration: videoCloudinaryResponse?.duration,
    views: 0,
    isPublished: true,
    owner: _id,
  });

  if (!publishedVideo) {
    throw new APIError(500, "Server error! Unable to publish video");
  }

  return res
    .status(200)
    .json(
      new APIResponse(201, "Video published successfully!", publishedVideo)
    );
});

const getVideoById = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  const { _id: userId } = req?.user

  if (!videoId) {
    throw new APIError(400, "Video Id is required!");
  }

  const video = await Video.findOne({
    _id: videoId,
    ...videosVisibleTo(userId),
  }).select("-owner");
  const videoWithCommentsAndLikes = await Video.aggregate([
    {
      $match: { _id: new mongoose.Types.ObjectId(videoId) }
    },
    {
      $lookup: {
        from: "likes",
        localField: "_id",
        foreignField: "video",
        as: "likes",
      }
    },
    {
      $addFields: {
        likes: {
          $size: "$likes"
        },
      }
    },
  ])

  const isLikedByUser = await Like.exists({ video: videoId, likedBy: userId })
  const mergedVideoData = {
    ...videoWithCommentsAndLikes[0],
    isLiked: !!isLikedByUser
  };

  if (!video) {
    throw new APIError(404, "Video not found!");
  }

  return res
    .status(200)
    .json(new APIResponse(200, "Video details fetched successfully!", mergedVideoData));
});

const updateVideo = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  const { _id } = req.user;

  if (!_id) {
    throw new APIError(403, "Invalid user!");
  }

  const { title, description } = req.body;
  const thumbnailFileLocalPath = req?.file?.path;

  if ([title, description]?.some((item) => !item || item?.trim() === "")) {
    throw new APIError(400, "Title or description is missing");
  }

  // check before uploading so a non-owner's file never reaches cloudinary
  const isOwner = await Video.exists({ _id: videoId, owner: _id });
  if (!isOwner) {
    if (thumbnailFileLocalPath) fs.unlinkSync(thumbnailFileLocalPath);
    throw new APIError(404, "Video not found!");
  }

  const thumbnailCloudinaryResponse = thumbnailFileLocalPath
    ? await uploadOnCloudinary(thumbnailFileLocalPath)
    : null;

  if (thumbnailFileLocalPath && !thumbnailCloudinaryResponse) {
    throw new APIError(500, "Server error! Unable to upload thumbnail");
  }

  const publishedVideo = await Video.findOneAndUpdate(
    { _id: videoId, owner: _id },
    // mongoose drops undefined keys, so the old thumbnail stays when none is sent
    { title, description, thumbnail: thumbnailCloudinaryResponse?.url },
    { new: true }
  ).select("-owner");

  if (!publishedVideo) {
    throw new APIError(404, "Video not found!");
  }

  return res
    .status(200)
    .json(
      new APIResponse(201, "Video published successfully!", publishedVideo)
    );
});

const deleteVideo = asyncHandler(async (req, res) => {
  const { videoId } = req.params;

  if (!videoId) {
    throw new APIError(400, "Video Id is required!");
  }

  const video = await Video.findOne({ _id: videoId, owner: req.user._id });

  if (!video) {
    throw new APIError(404, "Video not found!");
  }

  // the video goes last, so if any step fails the owner can retry the delete
  await removeFromCloudinary(getPublicIdFromUrl(video.videoFile), "video");
  // some older videos lost their thumbnail in a past update bug
  if (video.thumbnail) {
    await removeFromCloudinary(getPublicIdFromUrl(video.thumbnail));
  }

  const commentIds = await Comment.distinct("_id", { video: video._id });
  await Like.deleteMany({
    $or: [{ video: video._id }, { comment: { $in: commentIds } }],
  });
  await Comment.deleteMany({ video: video._id });
  await video.deleteOne();

  return res
    .status(200)
    .json(new APIResponse(200, "Video deleted successfully!"));
});

const togglePublishStatus = asyncHandler(async (req, res) => {
  const { videoId } = req.params;

  if (!videoId) {
    throw new APIError(400, "Video Id is required!");
  }

  const video = await Video.findOneAndUpdate({ _id: videoId, owner: req.user._id }, [
    { $set: { isPublished: { $not: ["$isPublished"] } } },
  ], { new: true }).select("-owner");

  if (!video) {
    throw new APIError(404, "Video not found!");
  }

  return res
    .status(200)
    .json(
      new APIResponse(
        200,
        `Video ${video?.isPublished ? "published" : "unpublished"} successfully!`,
        video
      )
    );
});

const updateVideoVisiblity = asyncHandler(async (req, res) => {
  const { videoId } = req.params;
  const { visibility } = req.body
  if (!videoId || !visibility) {
    throw new APIError(400, "Video Id or visibility is required!");
  }

  const video = await Video.findOneAndUpdate({ _id: videoId, owner: req.user._id }, {
    visibility
  }, { new: true }).select("-owner");

  if (!video) {
    throw new APIError(404, "Video not found!");
  }

  return res
    .status(200)
    .json(
      new APIResponse(
        200,
        `Video visiblity made ${video?.visibility} successfully!`,
        video
      )
    );
});

export {
  getAllVideos,
  getVideoById,
  updateVideo,
  deleteVideo,
  publishVideo,
  togglePublishStatus,
  updateVideoVisiblity,
};
