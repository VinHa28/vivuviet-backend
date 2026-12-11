import Service from "../service/service.model.js";
import Post from "../post/post.model.js";
import User from "../user/user.model.js";
import Province from "../province/province.model.js";
import Destination from "../destination/destination.model.js";
import {
  successResponse,
  errorResponse,
  paginatedResponse,
} from "../../utils/responseHelper.js";
import userModel from "../user/user.model.js";
import serviceModel from "../service/service.model.js";
import postModel from "../post/post.model.js";
import {
  LocationError,
  resolveLocation,
  resolveLocationUpdate,
} from "../destination/location.helper.js";
import { sendApprovalEmail } from "../../utils/emailService.js";
import {
  deletePostImages,
  uploadGalleryImages,
  uploadToCloudinary,
} from "../../middlewares/uploadMiddleware.js";
import { createNotificaiton } from "../notification/notification.service.js";
import { buildPostMedia, cleanupReplacedImages } from "../post/post.service.js";

// Escape ký tự đặc biệt để chuỗi tìm kiếm không bị hiểu thành regex.
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Chỉ copy những key có trong whitelist và có giá trị (tránh mass assignment).
const pickFields = (source, fields) =>
  Object.fromEntries(
    fields
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, source[key]]),
  );

// Stats
export const getAdminStats = async (req, res) => {
  try {
    // Chạy song song: các truy vấn độc lập với nhau
    const [
      totalServices,
      pendingServices,
      totalPosts,
      pendingPosts,
      activeProvinces,
      publishedDestinations,
      totalUsers,
      pendingUsers,
      servicesByType,
      partnersByTier,
      topServices,
      postsByProvince,
    ] = await Promise.all([
      Service.countDocuments({ status: "approved" }),
      Service.countDocuments({ status: "pending" }),
      Post.countDocuments({ status: "approved" }),
      Post.countDocuments({ status: "pending" }),
      Province.countDocuments({ isActive: { $ne: false } }),
      Destination.countDocuments({ status: "published" }),
      User.countDocuments({ role: "partner", status: "active" }),
      User.countDocuments({ role: "partner", status: "pending" }),
      Service.aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: "$type", count: { $sum: 1 }, views: { $sum: "$views" } } },
        { $sort: { count: -1 } },
      ]),
      User.aggregate([
        { $match: { role: "partner", status: "active" } },
        { $group: { _id: "$partnerTier", count: { $sum: 1 } } },
      ]),
      Service.find({ status: "approved" })
        .sort({ views: -1 })
        .limit(5)
        .select("name views type")
        .populate("partner", "businessName"),
      Post.aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: "$province", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
        {
          $lookup: {
            from: "provinces",
            localField: "_id",
            foreignField: "_id",
            as: "province",
          },
        },
        { $unwind: "$province" },
        { $project: { _id: 0, name: "$province.name", code: "$province.code", count: 1 } },
      ]),
    ]);

    return successResponse(
      res,
      {
        services: {
          total: totalServices,
          pending: pendingServices,
        },
        posts: {
          total: totalPosts,
          pending: pendingPosts,
        },
        users: {
          total: totalUsers,
          pending: pendingUsers,
        },
        activeProvinces,
        publishedDestinations,
        servicesByType: servicesByType.map(({ _id, count, views }) => ({
          type: _id,
          count,
          views,
        })),
        partnersByTier: partnersByTier.map(({ _id, count }) => ({
          tier: _id,
          count,
        })),
        topServices,
        postsByProvince,
      },
      "Lấy thống kê thành công",
    );
  } catch (error) {
    console.error("Error getting stats:", error);
    return errorResponse(res, "Lỗi khi lấy thống kê", 500, error);
  }
};

// Partner management
export const approvePartner = async (req, res) => {
  try {
    const { userId } = req.params;
    const { status, rejectionReason = "" } = req.body; // đã qua validatePartnerUpdate
    const user = await userModel.findById(userId);
    if (!user || user.role !== "partner")
      return errorResponse(res, "Đối tác này không tồn tại", 404);

    user.status = status;
    user.rejectionReason = status === "active" ? undefined : rejectionReason.trim();

    if (status === "active" && !user.subscription?.startDate) {
      user.subscription.startDate = new Date();
    }

    await user.save();

    // Trạng thái đã lưu; email lỗi không rollback, chỉ báo lại cho admin.
    let emailSent = true;
    try {
      await sendApprovalEmail(
        user.email,
        user.businessName,
        status,
        user.rejectionReason,
      );
    } catch (err) {
      emailSent = false;
      console.error("Email error:", err.message);
    }

    const actionLabel = {
      active: "phê duyệt",
      rejected: "từ chối",
      inactive: "tạm dừng",
    }[status];
    return successResponse(
      res,
      {
        id: user._id,
        status: user.status,
        rejectionReason: user.rejectionReason,
        emailSent,
      },
      emailSent
        ? `Đã ${actionLabel} đối tác và gửi email thông báo`
        : `Đã ${actionLabel} đối tác, nhưng gửi email thông báo thất bại`,
    );
  } catch (error) {
    console.error("Approval error:", error);
    return errorResponse(res, "Lỗi hệ thống khi phê duyệt đối tác", 500, error);
  }
};

export const getAllPartners = async (req, res) => {
  try {
    const partners = await User.aggregate([
      {
        $match: {
          role: "partner",
          status: { $ne: "banned" },
        },
      },
      {
        $lookup: {
          from: "services",
          let: { partnerId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$partner", "$$partnerId"] },
                status: "approved",
              },
            },
          ],
          as: "services",
        },
      },
      {
        $lookup: {
          from: "posts",
          let: { partnerId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$createdBy", "$$partnerId"] },
                postType: "partner",
                status: "approved",
              },
            },
          ],
          as: "posts",
        },
      },
      {
        $addFields: {
          totalServices: { $size: "$services" },
          totalPosts: { $size: "$posts" },
        },
      },
      {
        $project: {
          password: 0,
          services: 0,
          posts: 0,
        },
      },
      {
        $sort: { createdAt: -1 },
      },
    ]);

    res.status(200).json({
      count: partners.length,
      data: partners,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "Lỗi hệ thống khi lấy danh sách Đối tác",
    });
  }
};

export const getPartnerDetails = async (req, res) => {
  try {
    const { id } = req.params;

    const [partner, services, posts] = await Promise.all([
      userModel.findById(id).select("-password"),
      serviceModel
        .find({ partner: id })
        .populate("province", "name code")
        .populate("destination", "name slug"),
      postModel
        .find({ createdBy: id, postType: "partner" })
        .populate("province", "name code")
        .populate("destination", "name slug"),
    ]);

    if (!partner) return errorResponse(res, "Không tìm thấy đối tác", 404);

    const statistics = {
      services: {
        total: services.length,
        active: services.filter((s) => s.status === "approved").length,
        pending: services.filter((s) => s.status === "pending").length,
        totalViews: services.reduce((sum, s) => sum + (s.views || 0), 0),
      },
      posts: {
        total: posts.length,
        approved: posts.filter((p) => p.status === "approved").length,
        pending: posts.filter((p) => p.status === "pending").length,
      },
    };

    return res.status(200).json({
      partner,
      services,
      posts,
      statistics,
    });
  } catch (error) {
    return errorResponse(
      res,
      "Lỗi hệ thống khi lấy thông tin đối tác",
      500,
      error,
    );
  }
};

// Services
export const adminGetServices = async (req, res) => {
  try {
    const { status, type, search } = req.query;
    const { province, destination } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 100);

    const query = {};

    if (status) query.status = status;
    if (type) query.type = type;
    if (province) query.province = province;
    if (destination) query.destination = destination;
    if (search?.trim()) {
      query.name = { $regex: escapeRegex(search.trim()), $options: "i" };
    }

    const [services, total] = await Promise.all([
      Service.find(query)
        .populate("partner", "businessName email partnerTier logo")
        .populate("province", "name code")
        .populate("destination", "name slug")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Service.countDocuments(query),
    ]);

    return paginatedResponse(
      res,
      services,
      { total, page, limit },
      "Lấy danh sách dịch vụ thành công",
    );
  } catch (error) {
    console.error("Error fetching services:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách dịch vụ", 500, error);
  }
};

// PATCH /admin/services/:id/status  { status: approved|rejected, rejectionReason }
export const updateServiceStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, rejectionReason = "" } = req.body; // đã qua validateServiceUpdate

    const service = await serviceModel.findById(id);
    if (!service) return errorResponse(res, "Không tìm thấy dịch vụ", 404);

    service.status = status;
    service.rejectionReason =
      status === "rejected" ? rejectionReason.trim() : undefined;
    await service.save();

    const isApproved = status === "approved";
    await createNotificaiton({
      recipient: service.partner,
      sender: req.user._id,
      title: isApproved ? "Dịch vụ đã được duyệt" : "Dịch vụ bị từ chối",
      message: isApproved
        ? `Dịch vụ "${service.name}" đã được duyệt và hiển thị công khai.`
        : `Dịch vụ "${service.name}" bị từ chối. Lý do: ${service.rejectionReason}`,
      type: isApproved ? "SERVICE_APPROVE" : "SERVICE_REJECT",
      relatedId: service._id,
      onModel: "Service",
    });

    return successResponse(
      res,
      service,
      isApproved ? "Đã duyệt dịch vụ" : "Đã từ chối dịch vụ",
    );
  } catch (error) {
    console.error("Error updating service status:", error);
    return errorResponse(res, "Lỗi khi cập nhật trạng thái dịch vụ", 500, error);
  }
};

// PATCH /admin/services/:id/flags  { isFeatured?, isPriority? }
export const updateServiceFlags = async (req, res) => {
  try {
    const update = {};
    for (const key of ["isFeatured", "isPriority"]) {
      if (typeof req.body[key] === "boolean") update[key] = req.body[key];
    }
    if (Object.keys(update).length === 0) {
      return errorResponse(res, "Cần gửi isFeatured hoặc isPriority (boolean)", 400);
    }

    const service = await serviceModel.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true },
    );
    if (!service) return errorResponse(res, "Không tìm thấy dịch vụ", 404);

    return successResponse(res, service, "Cập nhật dịch vụ thành công");
  } catch (error) {
    console.error("Error updating service flags:", error);
    return errorResponse(res, "Lỗi khi cập nhật dịch vụ", 500, error);
  }
};

// Posts
export const getAllPosts = async (req, res) => {
  try {
    const posts = await postModel
      .find()
      .populate("province", "name code")
      .populate("destination", "name slug")
      .populate("createdBy", "businessName email logo partnerTier")
      .sort({ createdAt: -1 });
    res.status(200).json(posts);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Lỗi hệ thống khi lấy danh sách bài đăng" });
  }
};

export const createPost = async (req, res) => {
  try {
    const { title, content, postedDate } = req.body;

    if (!title?.trim() || !content?.trim()) {
      return errorResponse(res, "Tiêu đề và nội dung không được để trống", 400);
    }

    // Admin được chọn cả tỉnh đang ẩn / điểm đến nháp
    const location = await resolveLocation({
      province: req.body.province,
      destination: req.body.destination,
    });

    const media = await buildPostMedia(req, { folder: "vivuviet" });

    const newPost = await postModel.create({
      ...location,
      title: title.trim(),
      content,
      banner: media.banner,
      gallery: media.gallery,
      postType: "system",
      relatedArticles: [],
      postedDate: postedDate || new Date(),
      createdBy: req.user._id,
      status: "approved",
    });

    return successResponse(res, newPost, "Tạo bài viết thành công", 201);
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Admin create post error:", error);
    return errorResponse(res, "Lỗi hệ thống khi tạo bài đăng", 500, error);
  }
};

// Admin sửa được mọi bài (kể cả bài của partner), có thể đổi địa điểm.
export const updatePost = async (req, res) => {
  try {
    const post = await postModel.findById(req.params.id);
    if (!post) return errorResponse(res, "Không tìm thấy bài viết", 404);

    const { title, content } = req.body;
    const location = await resolveLocationUpdate(req.body, post);

    const before = post.toObject();
    const media = await buildPostMedia(req, {
      folder: "vivuviet",
      current: before,
    });

    if (title?.trim()) post.title = title.trim();
    if (content?.trim()) post.content = content;
    if (location) post.set(location);
    post.banner = media.banner;
    post.gallery = media.gallery;

    await post.save();
    cleanupReplacedImages(before, media);

    return successResponse(res, post, "Cập nhật bài viết thành công");
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Update Post Error:", error);
    return errorResponse(res, "Lỗi khi cập nhật bài viết", 500, error);
  }
};

export const deletePost = async (req, res) => {
  try {
    const post = await postModel.findByIdAndDelete(req.params.id);
    if (!post) {
      return errorResponse(res, "Không tìm thấy bài đăng để xóa", 404);
    }

    await deletePostImages(post);

    return successResponse(
      res,
      null,
      "Đã xóa bài viết và toàn bộ hình ảnh liên quan",
    );
  } catch (error) {
    console.error("Delete post error:", error);
    return errorResponse(res, "Lỗi khi xóa bài viết", 500, error);
  }
};

// PATCH /admin/posts/:id/status  { status: approved|rejected, rejectionReason }
export const updatePostStatus = async (req, res) => {
  try {
    const { status, rejectionReason = "" } = req.body;
    if (!["approved", "rejected"].includes(status)) {
      return errorResponse(res, "Trạng thái không hợp lệ (approved hoặc rejected)", 400);
    }
    if (status === "rejected" && rejectionReason.trim().length < 10) {
      return errorResponse(res, "Lý do từ chối phải có ít nhất 10 ký tự", 400);
    }

    const post = await postModel.findById(req.params.id);
    if (!post) return errorResponse(res, "Không tìm thấy bài đăng", 404);

    post.status = status;
    post.rejectionReason =
      status === "rejected" ? rejectionReason.trim() : undefined;
    await post.save();

    // Bài của partner thì báo cho partner biết kết quả
    if (post.postType === "partner" && post.createdBy) {
      const isApproved = status === "approved";
      await createNotificaiton({
        recipient: post.createdBy,
        sender: req.user._id,
        title: isApproved ? "Bài viết đã được duyệt" : "Bài viết bị từ chối",
        message: isApproved
          ? `Bài viết "${post.title}" đã được duyệt và hiển thị công khai.`
          : `Bài viết "${post.title}" bị từ chối. Lý do: ${post.rejectionReason}`,
        type: isApproved ? "POST_APPROVE" : "POST_REJECT",
        relatedId: post._id,
        onModel: "Post",
      });
    }

    return successResponse(
      res,
      post,
      status === "approved" ? "Đã phê duyệt bài viết" : "Đã từ chối bài viết",
    );
  } catch (error) {
    console.error("Update post status error:", error);
    return errorResponse(res, "Lỗi khi cập nhật trạng thái", 500, error);
  }
};

// Provinces — 34 tỉnh có sẵn từ seed; admin chỉ sửa nội dung, bật/tắt, đổi banner.
export const getProvinces = async (req, res) => {
  try {
    const [provinces, counts] = await Promise.all([
      Province.find().sort({ name: 1 }).collation({ locale: "vi" }).lean(),
      Destination.aggregate([
        { $group: { _id: "$province", total: { $sum: 1 }, published: { $sum: { $cond: [{ $eq: ["$status", "published"] }, 1, 0] } } } },
      ]),
    ]);
    const countById = new Map(counts.map((c) => [String(c._id), c]));
    return successResponse(
      res,
      provinces.map((p) => ({
        ...p,
        destinationCount: countById.get(String(p._id))?.total ?? 0,
        publishedDestinationCount: countById.get(String(p._id))?.published ?? 0,
      })),
    );
  } catch (error) {
    return errorResponse(res, "Lỗi hệ thống khi lấy danh sách tỉnh thành", 500, error);
  }
};

// Admin chỉ sửa nội dung hiển thị; `code` là slug trên URL nên không cho đổi.
export const updateProvince = async (req, res) => {
  try {
    const updateData = pickFields(req.body, ["name", "shortDescription", "isActive"]);
    if (updateData.isActive !== undefined) {
      updateData.isActive = updateData.isActive === true || updateData.isActive === "true";
    }
    if (updateData.name !== undefined && !String(updateData.name).trim()) {
      return errorResponse(res, "Tên tỉnh/thành không được để trống", 400);
    }

    const province = await Province.findOneAndUpdate(
      { code: req.params.code },
      { $set: updateData },
      { new: true, runValidators: true },
    );
    if (!province) return errorResponse(res, "Tỉnh/thành này không tồn tại", 404);

    return successResponse(res, province, "Cập nhật tỉnh/thành thành công");
  } catch (error) {
    return errorResponse(res, "Lỗi hệ thống khi cập nhật thông tin tỉnh thành", 500, error);
  }
};

// PUT /admin/provinces/:code/banner  (multipart: bannerImage)
export const updateProvinceBanner = async (req, res) => {
  try {
    const file = req.file;
    if (!file) return errorResponse(res, "Vui lòng chọn ảnh banner", 400);

    const province = await Province.findOne({ code: req.params.code });
    if (!province) return errorResponse(res, "Tỉnh/thành này không tồn tại", 404);

    const result = await uploadToCloudinary(file.buffer, "vivuviet/provinces");
    const oldBanner = province.banner;
    province.banner = result.secure_url;
    await province.save();

    if (oldBanner) {
      deletePostImages({ banner: { image: oldBanner } }).catch(() => {});
    }

    return successResponse(res, province, "Cập nhật ảnh banner thành công");
  } catch (error) {
    console.error("Update province banner error:", error);
    return errorResponse(res, "Lỗi khi cập nhật ảnh banner", 500, error);
  }
};
