import userModel from "./user.model.js";
import { successResponse, errorResponse } from "../../utils/responseHelper.js";
import serviceModel from "../service/service.model.js";
import postModel from "../post/post.model.js";
import {
  deleteFromCloudinary,
  uploadToCloudinary,
} from "../../middlewares/uploadMiddleware.js";
import { getPublicIdFromUrl } from "../../utils/cloudinary.js";

export const getAllUsers = async (req, res) => {
  try {
    const { role, tier, search } = req.query;
    let query = {};

    if (role) query.role = role;
    if (tier) query.partnerTier = tier;

    if (search) {
      query.$or = [
        { businessName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const users = await userModel
      .find(query)
      .select("-password")
      .sort({ createdAt: -1 });

    return successResponse(res, users, "Lấy danh sách người dùng thành công");
  } catch (error) {
    console.error("Error getting users:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};

export const getPartnersPremium = async (req, res) => {
  try {
    const users = await userModel
      .find({ partnerTier: "premium", role: "partner", status: "active" })
      .select("businessName logo website fanpage partnerTier priorityRate")
      .sort({ priorityRate: -1 });
    return successResponse(res, users, "Lấy danh sách người dùng thành công");
  } catch (error) {
    console.error("Error getting users:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};

// PUT /users/profile (multipart, optional `logo` file) — partner tự sửa hồ sơ.
// Không cho đổi email, tier, status ở đây.
export const updateMyProfile = async (req, res) => {
  try {
    const user = await userModel.findById(req.user._id);
    if (!user) return errorResponse(res, "Không tìm thấy người dùng", 404);

    const { businessName, phone, website, fanpage } = req.body;

    if (businessName !== undefined) {
      if (businessName.trim().length < 3) {
        return errorResponse(res, "Tên doanh nghiệp phải có ít nhất 3 ký tự", 400);
      }
      user.businessName = businessName.trim();
    }
    if (phone !== undefined && phone !== user.phone) {
      if (!/^[0-9]{10,11}$/.test(phone)) {
        return errorResponse(res, "Số điện thoại không hợp lệ (10-11 chữ số)", 400);
      }
      if (await userModel.exists({ phone, _id: { $ne: user._id } })) {
        return errorResponse(res, "Số điện thoại đã được sử dụng", 400);
      }
      user.phone = phone;
    }
    if (website !== undefined) user.website = website.trim();
    if (fanpage !== undefined) user.fanpage = fanpage.trim();

    const oldLogo = user.logo;
    if (req.file) {
      const result = await uploadToCloudinary(req.file.buffer, "vivuviet/logos");
      user.logo = result.secure_url;
    }

    await user.save();

    if (req.file && oldLogo) {
      const publicId = getPublicIdFromUrl(oldLogo);
      if (publicId) deleteFromCloudinary(publicId).catch(() => {});
    }

    const profile = user.toObject();
    delete profile.password;
    return successResponse(res, profile, "Cập nhật hồ sơ thành công");
  } catch (error) {
    console.error("Error updating profile:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};

export const getPartnerDashboardData = async (req, res) => {
  try {
    const userId = req.user._id;

    const [user, totalServices, totalPosts, serviceViewsAggregate] =
      await Promise.all([
        userModel.findById(userId).select("-password"),
        serviceModel.countDocuments({ partner: userId }),
        postModel.countDocuments({ createdBy: userId, postType: "partner" }),
        serviceModel.aggregate([
          { $match: { partner: userId } },
          { $group: { _id: null, totalViews: { $sum: "$views" } } },
        ]),
      ]);

    if (!user) {
      return errorResponse(res, "Không tìm thấy người dùng", 404);
    }

    const totalViews =
      serviceViewsAggregate.length > 0
        ? serviceViewsAggregate[0].totalViews
        : 0;

    return successResponse(
      res,
      {
        profile: user,
        stats: {
          totalServices,
          totalPosts,
          totalViews,
        },
      },
      "Lấy dữ liệu Dashboard thành công",
      200,
    );
  } catch (error) {
    console.error("Error fetching dashboard data:", error);
    return errorResponse(res, "Lỗi hệ thống", 500, error);
  }
};
