import mongoose from "mongoose";
import { deletePostImages } from "../../middlewares/uploadMiddleware.js";
import { errorResponse, successResponse } from "../../utils/responseHelper.js";
import {
  LocationError,
  resolveLocation,
  resolveLocationUpdate,
} from "../destination/location.helper.js";
import userModel from "../user/user.model.js";
import { createNotificaiton } from "../notification/notification.service.js";
import postModel from "./post.model.js";
import { buildPostMedia, cleanupReplacedImages } from "./post.service.js";

const PARTNER_FOLDER = "vivuviet/partners";

const notifyAdmins = async (post, partner, isNew) => {
  const admins = await userModel.find({ role: "admin" }).select("_id");
  await Promise.all(
    admins.map((admin) =>
      createNotificaiton({
        recipient: admin._id,
        sender: partner._id,
        title: isNew ? "Bài viết mới chờ duyệt" : "Bài viết được sửa, chờ duyệt lại",
        message: `${partner.businessName || partner.email}: "${post.title}"`,
        type: "NEW_PROPOSAL",
        relatedId: post._id,
        onModel: "Post",
      }),
    ),
  );
};

// Tìm bài viết thuộc partner đang đăng nhập; trả null nếu không có / không phải của họ.
const findOwnPost = async (id, userId) => {
  if (!mongoose.isValidObjectId(id)) return null;
  return postModel.findOne({ _id: id, createdBy: userId, postType: "partner" });
};

export const getPartnerPosts = async (req, res) => {
  try {
    const posts = await postModel
      .find({ createdBy: req.user._id })
      .populate("province", "name code")
      .populate("destination", "name slug")
      .sort({ createdAt: -1 });

    return successResponse(res, posts, "Success", 200);
  } catch (error) {
    console.error("Get partner posts error:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách bài viết", 500, error);
  }
};

export const partnerCreatePost = async (req, res) => {
  try {
    const { title, content } = req.body;

    if (!title?.trim() || !content?.trim()) {
      return errorResponse(res, "Tiêu đề và nội dung không được để trống", 400);
    }
    // `destinationId` là tên field cũ (id tỉnh) của frontend trước khi tách
    const location = await resolveLocation(
      { province: req.body.province ?? req.body.destinationId, destination: req.body.destination },
      { publicOnly: true },
    );

    const media = await buildPostMedia(req, { folder: PARTNER_FOLDER });

    const newPost = await postModel.create({
      ...location,
      title: title.trim(),
      content,
      banner: media.banner,
      gallery: media.gallery,
      postType: "partner",
      createdBy: req.user._id,
      status: "pending",
      postedDate: new Date(),
      relatedArticles: [],
    });

    notifyAdmins(newPost, req.user, true).catch((err) =>
      console.error("Notify admins error:", err),
    );

    return successResponse(
      res,
      newPost,
      "Gửi bài viết thành công. Vui lòng chờ quản trị viên phê duyệt",
      201,
    );
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Partner Create Post Error:", error);
    return errorResponse(
      res,
      "Lỗi hệ thống khi đối tác tạo bài đăng",
      500,
      error,
    );
  }
};

// PUT /posts/:id — partner sửa bài của mình; bài quay về "pending" chờ duyệt lại.
export const partnerUpdatePost = async (req, res) => {
  try {
    const post = await findOwnPost(req.params.id, req.user._id);
    if (!post) return errorResponse(res, "Không tìm thấy bài viết", 404);

    const { title, content } = req.body;
    const location = await resolveLocationUpdate(req.body, post, { publicOnly: true });

    const before = post.toObject();
    const media = await buildPostMedia(req, {
      folder: PARTNER_FOLDER,
      current: before,
    });

    if (title?.trim()) post.title = title.trim();
    if (content?.trim()) post.content = content;
    if (location) post.set(location);
    post.banner = media.banner;
    post.gallery = media.gallery;
    post.status = "pending";
    post.rejectionReason = undefined;

    await post.save();
    cleanupReplacedImages(before, media);
    notifyAdmins(post, req.user, false).catch((err) =>
      console.error("Notify admins error:", err),
    );

    return successResponse(
      res,
      post,
      "Cập nhật thành công, bài viết sẽ hiển thị lại sau khi được duyệt",
    );
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Partner Update Post Error:", error);
    return errorResponse(res, "Lỗi khi cập nhật bài viết", 500, error);
  }
};

// DELETE /posts/:id — partner xóa bài của mình (kèm ảnh trên Cloudinary).
export const partnerDeletePost = async (req, res) => {
  try {
    const post = await findOwnPost(req.params.id, req.user._id);
    if (!post) return errorResponse(res, "Không tìm thấy bài viết", 404);

    await postModel.deleteOne({ _id: post._id });
    await deletePostImages(post);

    return successResponse(res, null, "Đã xóa bài viết");
  } catch (error) {
    console.error("Partner Delete Post Error:", error);
    return errorResponse(res, "Lỗi khi xóa bài viết", 500, error);
  }
};
