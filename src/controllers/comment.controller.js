import { asyncHandler } from "../utils/asyncHandler.js";
import { APIResponse } from "../utils/APIResponse.js";
import { APIError } from "../utils/APIError.js";
import { Comment } from "../models/comment.model.js";
import { Video, videosVisibleTo } from "../models/video.model.js";
import mongoose from "mongoose";

const ensureVideoIsVisible = async (videoId, userId) => {
  const isVisible = await Video.exists({
    _id: videoId,
    ...videosVisibleTo(userId),
  });
  if (!isVisible) {
    throw new APIError(404, "Video not found!");
  }
};

const addComment = asyncHandler(async (req, res) => {
  const { content } = req.body;
  const { videoId } = req.params;
  const { _id: owner, username, email, avatar, coverImage } = req.user;

  if (!content || !videoId) {
    throw new APIError(400, "Content or videoId is missing!");
  }

  await ensureVideoIsVisible(videoId, owner);

  const createdComment = await Comment.create({
    owner,
    video: videoId,
    content,
  });

  const updatedCommentData = {
    ...createdComment.toObject(),
    owner: { username, email, avatar, coverImage },
  };

  return res
    .status(201)
    .json(
      new APIResponse(201, "Comment added successfully!", updatedCommentData)
    );
});

const updateComment = asyncHandler(async (req, res) => {
  const { content } = req.body;
  const { commentId } = req.params;
  const { _id: owner, username, email, avatar, coverImage } = req.user;

  if (!content || !commentId) {
    throw new APIError(400, "CommentId or content is missing!");
  }

  const updatedComment = await Comment.findOneAndUpdate(
    { _id: commentId, owner },
    {
      content,
    },
    { new: true }
  );

  if(!updatedComment){
    throw new APIError(404, "Comment not found!");
  }
  
  const updatedCommentWithAppendedUserDetails = {
    ...updatedComment.toObject(),
    owner: { username, email, avatar, coverImage },
  };

  console.log(updatedCommentWithAppendedUserDetails, username);

  return res
    .status(200)
    .json(
      new APIResponse(
        200,
        "Comment updated successfully!",
        updatedCommentWithAppendedUserDetails
      )
    );
});

const deleteComment = asyncHandler(async (req, res) => {
  const { commentId } = req?.params;
  if (!commentId) {
    throw new APIError(400, "CommentId is missing!");
  }

  // the comment's author and the video's owner can both delete it
  const comment = await Comment.findById(commentId);
  const canDelete =
    comment &&
    (comment.owner.equals(req.user._id) ||
      (await Video.exists({ _id: comment.video, owner: req.user._id })));
  if (!canDelete) {
    throw new APIError(404, "Comment not found!");
  }

  await comment.deleteOne();

  return res
    .status(200)
    .json(new APIResponse(200, "Comment deleted successfully!"));
});

const getCommentById = asyncHandler(async (req, res) => {
  const { commentId } = req.params;

  if (!commentId) {
    throw new APIError(400, "CommentId is missing!");
  }

  const commentData = await Comment.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(commentId) } },
    {
      $lookup: {
        from: "videos",
        localField: "video",
        foreignField: "_id",
        as: "video",
        pipeline: [
          { $match: videosVisibleTo(req.user._id) },
          {
            $project: {
              _id: 1,
              videoFile: 1,
              thumbnail: 1,
              title: 1,
              description: 1,
              duration: 1,
              views: 1,
              isPublished: 1,
            },
          },
        ],
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "owner",
        foreignField: "_id",
        as: "owner",
        pipeline: [
          {
            $project: {
              _id: 0,
              username: 1,
              email: 1,
              avatar: 1,
              coverImage: 1,
            },
          },
        ],
      },
    },
    {
      $addFields: {
        video: { $first: "$video" },
        owner: { $first: "$owner" },
      },
    },
  ]);

  // video is missing when it is deleted or hidden from this user
  if (!commentData[0]?.video) {
    throw new APIError(404, "Comment not found!");
  }

  return res
    .status(200)
    .json(
      new APIResponse(
        200,
        "Comment data fetched successfully!",
        commentData[0]
      )
    );
});

const getVideoComments = asyncHandler(async (req, res) => {
  const { videoId } = req?.params;
  const { page = 1, limit = 10 } = req?.query;

  await ensureVideoIsVisible(videoId, req.user._id);

  const documentsCount = await Comment.countDocuments({ video: videoId });
  const totalPages = Math.max(Math.ceil(documentsCount / limit), 1);
  const skippedDocuments = (page - 1) * limit;

  const commentsData = await Comment.find({ video: videoId })
    .skip(skippedDocuments)
    .limit(limit);

  if (!commentsData) {
    throw new APIError(400, "Invalid viedoID");
  }

  return res.status(200).json(
    new APIResponse(200, "Comments for video fetched successfully!", {
      comments: commentsData,
      pages: totalPages,
      count: documentsCount,
    })
  );
});

export {
  addComment,
  updateComment,
  deleteComment,
  getCommentById,
  getVideoComments,
};
