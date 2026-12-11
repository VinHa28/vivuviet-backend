import mongoose from "mongoose";
import {
  deleteFromCloudinary,
  toArray,
  uploadToCloudinary,
} from "../../middlewares/uploadMiddleware.js";
import { getPublicIdFromUrl } from "../../utils/cloudinary.js";
import { errorResponse, successResponse } from "../../utils/responseHelper.js";
import serviceModel from "./service.model.js";
import Province from "../province/province.model.js";
import Destination from "../destination/destination.model.js";
import {
  LocationError,
  resolveLocation,
  resolveLocationUpdate,
} from "../destination/location.helper.js";
import userModel from "../user/user.model.js";
import { createNotificaiton } from "../notification/notification.service.js";

// Field partner được phép gửi lên. status/isFeatured/isPriority/views/partner
// do hệ thống hoặc admin quyết định, không lấy từ body.
const EDITABLE_FIELDS = [
  "name",
  "linkAffiliate",
  "type",
  "description",
  "priceFrom",
  "priceTo",
  "address",
  "contactPhone",
];

const pickEditable = (body) => {
  const data = {};
  for (const key of EDITABLE_FIELDS) {
    if (body[key] !== undefined && body[key] !== "") data[key] = body[key];
  }
  if (body.highlights !== undefined) {
    data.highlights = toArray(body.highlights).filter((h) => h?.trim());
  }
  return data;
};

const SORTS = {
  featured: { isFeatured: -1, isPriority: -1, views: -1, updatedAt: -1 },
  newest: { createdAt: -1 },
  popular: { views: -1 },
  "price-low": { priceFrom: 1 },
  "price-high": { priceFrom: -1 },
};

// Báo cho admin khi có dịch vụ mới / dịch vụ sửa cần duyệt lại.
const notifyAdmins = async (service, partner, isNew) => {
  const admins = await userModel.find({ role: "admin" }).select("_id");
  await Promise.all(
    admins.map((admin) =>
      createNotificaiton({
        recipient: admin._id,
        sender: partner._id,
        title: isNew ? "Dịch vụ mới chờ duyệt" : "Dịch vụ được sửa, chờ duyệt lại",
        message: `${partner.businessName || partner.email}: "${service.name}"`,
        type: "NEW_PROPOSAL",
        relatedId: service._id,
        onModel: "Service",
      }),
    ),
  );
};

/**
 * GET /services (public) — chỉ trả dịch vụ đã duyệt.
 * Query: type, province (id hoặc mã tỉnh), destination (id hoặc slug điểm đến), minPrice, maxPrice,
 *        search, sortBy (featured|newest|popular|price-low|price-high), limit
 */
export const getAllServices = async (req, res) => {
  try {
    const { type, minPrice, maxPrice, search, sortBy } = req.query;
    let { province, destination } = req.query;
    const query = { status: "approved" };

    if (type && type !== "all") query.type = type;

    const isSet = (v) => v && v !== "All" && v !== "all";

    // Frontend cũ lọc tỉnh bằng `destination=<mã tỉnh>`
    if (isSet(destination) && !isSet(province) && !mongoose.isValidObjectId(destination)) {
      const isProvinceCode = await Province.exists({ code: String(destination).toLowerCase() });
      if (isProvinceCode) [province, destination] = [destination, undefined];
    }

    if (isSet(province)) {
      const p = mongoose.isValidObjectId(province)
        ? { _id: province }
        : { code: String(province).toLowerCase() };
      const doc = await Province.findOne(p).select("_id");
      if (!doc) return successResponse(res, [], "Success");
      query.province = doc._id;
    }

    if (isSet(destination)) {
      const d = mongoose.isValidObjectId(destination)
        ? { _id: destination }
        : { slug: String(destination).toLowerCase() };
      const doc = await Destination.findOne(d).select("_id");
      if (!doc) return successResponse(res, [], "Success");
      query.destination = doc._id;
    }

    // Khoảng giá giao nhau với [minPrice, maxPrice]
    if (minPrice !== undefined && minPrice !== "") {
      query.$or = [
        { priceTo: { $gte: Number(minPrice) } },
        { priceTo: { $in: [null, 0] }, priceFrom: { $gte: Number(minPrice) } },
      ];
    }
    if (maxPrice !== undefined && maxPrice !== "") {
      query.priceFrom = { $lte: Number(maxPrice) };
    }

    if (search?.trim()) {
      const pattern = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.name = { $regex: pattern, $options: "i" };
    }

    const limit = Math.min(parseInt(req.query.limit) || 200, 200);

    const services = await serviceModel
      .find(query)
      .select("-pendingUpdates -rejectionReason")
      .populate("province", "name code")
      .populate("destination", "name slug")
      .populate("partner", "businessName logo partnerTier")
      .sort(SORTS[sortBy] || SORTS.featured)
      .limit(limit);

    return successResponse(res, services, "Success");
  } catch (error) {
    console.error("Error at getAllServices:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách dịch vụ", 500, error);
  }
};

// GET /services/:id (public) — chi tiết dịch vụ đã duyệt, tăng lượt xem.
export const getServiceById = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return errorResponse(res, "Không tìm thấy dịch vụ", 404);
    }

    const service = await serviceModel
      .findOneAndUpdate(
        { _id: req.params.id, status: "approved" },
        { $inc: { views: 1 } },
        { new: true },
      )
      .select("-pendingUpdates -rejectionReason")
      .populate("province", "name code")
      .populate("destination", "name slug")
      .populate("partner", "businessName logo partnerTier website fanpage");

    if (!service) return errorResponse(res, "Không tìm thấy dịch vụ", 404);

    return successResponse(res, service, "Success");
  } catch (error) {
    console.error("Error at getServiceById:", error);
    return errorResponse(res, "Lỗi khi lấy chi tiết dịch vụ", 500, error);
  }
};

export const createPartnerService = async (req, res) => {
  try {
    if (!req.file) {
      return errorResponse(res, "Vui lòng cung cấp hình ảnh dịch vụ", 400);
    }

    const data = pickEditable(req.body);
    if (!data.name || !data.linkAffiliate) {
      return errorResponse(res, "Tên và link affiliate là bắt buộc", 400);
    }
    const location = await resolveLocation(
      { province: req.body.province, destination: req.body.destination },
      { publicOnly: req.user.role !== "admin" },
    );

    const uploadResult = await uploadToCloudinary(
      req.file.buffer,
      "vivuviet/services",
    );

    const savedService = await serviceModel.create({
      ...data,
      ...location,
      image: uploadResult.secure_url,
      partner: req.user._id,
      status: "pending",
    });

    notifyAdmins(savedService, req.user, true).catch((err) =>
      console.error("Notify admins error:", err),
    );

    return successResponse(
      res,
      savedService,
      "Yêu cầu tạo dịch vụ đã được gửi và đang chờ duyệt.",
      201,
    );
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Error at createPartnerService:", error);
    if (error.name === "ValidationError") {
      return errorResponse(res, error.message, 400);
    }
    return errorResponse(res, "Có lỗi khi đăng ký dịch vụ", 500, error);
  }
};

export const deleteService = async (req, res) => {
  try {
    const service = await serviceModel.findById(req.params.id);
    if (!service) return errorResponse(res, "Không tìm thấy dịch vụ", 404);

    const isAdmin = req.user.role === "admin";
    const isOwner = service.partner.toString() === req.user._id.toString();
    if (!isAdmin && !isOwner) {
      return errorResponse(res, "Bạn không có quyền xóa dịch vụ này", 403);
    }

    await serviceModel.findByIdAndDelete(service._id);

    // Xóa ảnh sau khi xóa DB: ảnh lỗi chỉ để lại rác, không làm hỏng dữ liệu.
    const publicId = getPublicIdFromUrl(service.image);
    if (publicId) {
      deleteFromCloudinary(publicId).catch(() => {});
    }

    return successResponse(res, null, "Xóa dịch vụ thành công", 200);
  } catch (error) {
    console.error("Error at deleteService:", error);
    return errorResponse(res, "Có lỗi khi xóa dịch vụ", 500, error);
  }
};

export const updatePartnerService = async (req, res) => {
  try {
    const service = await serviceModel.findById(req.params.id);
    if (!service) return errorResponse(res, "Không tìm thấy dịch vụ", 404);

    const isAdmin = req.user.role === "admin";
    if (!isAdmin && service.partner.toString() !== req.user._id.toString()) {
      return errorResponse(res, "Bạn không có quyền chỉnh sửa dịch vụ này", 403);
    }

    const updateData = pickEditable(req.body);
    const location = await resolveLocationUpdate(req.body, service, { publicOnly: !isAdmin });
    if (location) Object.assign(updateData, location);

    const oldImage = service.image;
    if (req.file) {
      const uploadResult = await uploadToCloudinary(
        req.file.buffer,
        "vivuviet/services",
      );
      updateData.image = uploadResult.secure_url;
    }

    service.set(updateData);

    // Partner sửa nội dung -> admin phải duyệt lại trước khi hiển thị.
    if (!isAdmin) {
      service.status = "pending";
      service.rejectionReason = undefined;
    }

    await service.save();

    if (req.file && oldImage) {
      const oldPublicId = getPublicIdFromUrl(oldImage);
      if (oldPublicId) deleteFromCloudinary(oldPublicId).catch(() => {});
    }

    if (!isAdmin) {
      notifyAdmins(service, req.user, false).catch((err) =>
        console.error("Notify admins error:", err),
      );
    }

    return successResponse(
      res,
      service,
      isAdmin
        ? "Cập nhật thành công"
        : "Cập nhật thành công, dịch vụ sẽ hiển thị lại sau khi được duyệt",
      200,
    );
  } catch (error) {
    if (error instanceof LocationError) return errorResponse(res, error.message, error.statusCode);
    console.error("Error at updatePartnerService:", error);
    if (error.name === "ValidationError") {
      return errorResponse(res, error.message, 400);
    }
    return errorResponse(res, "Có lỗi khi cập nhật dịch vụ", 500, error);
  }
};

export const getPartnerServices = async (req, res) => {
  try {
    const services = await serviceModel
      .find({ partner: req.user._id })
      .populate("province", "name code")
      .populate("destination", "name slug")
      .sort({ createdAt: -1 });

    return successResponse(res, services, "Lấy danh sách thành công", 200);
  } catch (error) {
    console.error("Error at getPartnerServices:", error);
    return errorResponse(res, "Có lỗi khi lấy danh sách dịch vụ", 500, error);
  }
};
