import mongoose from "mongoose";
import { errorResponse, successResponse } from "../../utils/responseHelper.js";
import notificationModel from "./notification.model.js";

export const getNotifications = async (req, res) => {
  try {
    const userId = req.user._id;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);

    const [notifications, unreadCount] = await Promise.all([
      notificationModel
        .find({ recipient: userId })
        .populate("sender", "email businessName logo")
        .sort({ createdAt: -1 })
        .limit(limit),
      notificationModel.countDocuments({ recipient: userId, isRead: false }),
    ]);

    return successResponse(res, {
      notifications,
      unreadCount,
    });
  } catch (error) {
    console.error("Error fetching notifications:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};

// PATCH /notifications/:id/read — chỉ đánh dấu được thông báo của chính mình
export const markAsRead = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return errorResponse(res, "Không tìm thấy thông báo", 404);
    }

    const notification = await notificationModel.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { $set: { isRead: true } },
      { new: true },
    );
    if (!notification) return errorResponse(res, "Không tìm thấy thông báo", 404);

    return successResponse(res, notification, "Đã đánh dấu đã đọc");
  } catch (error) {
    console.error("Error marking notification:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};

// PATCH /notifications/read-all
export const markAllAsRead = async (req, res) => {
  try {
    const result = await notificationModel.updateMany(
      { recipient: req.user._id, isRead: false },
      { $set: { isRead: true } },
    );
    return successResponse(
      res,
      { modified: result.modifiedCount },
      "Đã đánh dấu tất cả là đã đọc",
    );
  } catch (error) {
    console.error("Error marking all notifications:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};
