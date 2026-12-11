import mongoose from "mongoose";
import Destination, { DESTINATION_STATUS } from "./destination.model.js";
import Province from "../province/province.model.js";
import postModel from "../post/post.model.js";
import serviceModel from "../service/service.model.js";
import { legacyProvinceDetail } from "../province/province.controller.js";
import { countDestinationUsage } from "./location.helper.js";
import { deleteFromCloudinary, uploadToCloudinary } from "../../middlewares/uploadMiddleware.js";
import { getPublicIdFromUrl } from "../../utils/cloudinary.js";
import { errorResponse, successResponse } from "../../utils/responseHelper.js";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLOUD_FOLDER = "vivuviet/destinations";
// Trùng các route /destinations/active, /destinations/list
const RESERVED_SLUGS = ["active", "list"];

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/** Chỉ lấy điểm đến của tỉnh đang bật. */
const activeProvinceIds = async (code) => {
  const filter = { isActive: { $ne: false } };
  if (code) filter.code = String(code).toLowerCase();
  return (await Province.find(filter).select("_id").lean()).map((p) => p._id);
};

/**
 * GET /destinations?province=<code> — điểm đến đã publish, sắp theo tên.
 */
export const getPublishedDestinations = async (req, res) => {
  try {
    const provinceIds = await activeProvinceIds(req.query.province);
    const destinations = await Destination.find({
      status: "published",
      province: { $in: provinceIds },
    })
      .select("_id slug name shortDescription banner province")
      .populate("province", "code name")
      .sort({ name: 1 }).collation({ locale: "vi" })
      .lean();

    return successResponse(res, destinations);
  } catch (error) {
    console.error("Error at getPublishedDestinations:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách điểm đến", 500, error);
  }
};

/**
 * GET /destinations/:slug — chi tiết điểm đến đã publish + bài viết, dịch vụ gắn với nó.
 *
 * Legacy: frontend cũ gọi /destinations/<mã tỉnh>. Slug điểm đến không bao giờ trùng mã
 * tỉnh, nên nếu không thấy điểm đến mà thấy tỉnh thì trả body cũ. Xoá nhánh này
 * khi frontend mới đã deploy.
 */
export const getDestinationBySlug = async (req, res) => {
  try {
    const slug = req.params.slug.toLowerCase();
    const destination = await Destination.findOne({ slug, status: "published" })
      .populate("province", "code name isActive")
      .lean();

    if (!destination || destination.province?.isActive === false) {
      const legacy = await legacyProvinceDetail(slug);
      if (legacy) return res.status(200).json(legacy);
      return errorResponse(res, "Không tìm thấy điểm đến", 404);
    }

    const [posts, services] = await Promise.all([
      postModel
        .find({ destination: destination._id, status: "approved" })
        .select("title banner content gallery relatedArticles postedDate createdAt")
        .sort({ createdAt: -1 })
        .lean(),
      serviceModel
        .find({ destination: destination._id, status: "approved" })
        .select("-pendingUpdates -rejectionReason")
        .populate("partner", "businessName logo partnerTier")
        .sort({ isFeatured: -1, isPriority: -1, views: -1 })
        .limit(12)
        .lean(),
    ]);

    const { isActive, ...province } = destination.province;
    return successResponse(res, { ...destination, province, posts, services });
  } catch (error) {
    console.error("Error at getDestinationBySlug:", error);
    return errorResponse(res, "Lỗi khi lấy thông tin điểm đến", 500, error);
  }
};

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

/**
 * Kiểm tra + chuẩn hoá body tạo/sửa. Trả { data } hoặc { error }.
 * `current` là bản ghi đang sửa (undefined khi tạo mới).
 */
const validateDestinationBody = async (body, current) => {
  const data = {};

  if (body.name !== undefined) {
    if (!String(body.name).trim()) return { error: "Tên điểm đến không được để trống" };
    data.name = String(body.name).trim();
  }
  if (body.shortDescription !== undefined) data.shortDescription = String(body.shortDescription).trim();

  if (body.slug !== undefined) {
    const slug = String(body.slug).trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      return { error: "Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang (vd: phu-quoc)" };
    }
    if (RESERVED_SLUGS.includes(slug)) return { error: "Slug này là từ khoá hệ thống, hãy chọn slug khác" };
    // Không trùng mã tỉnh để URL /destinations/<mã tỉnh> và /diem-den/<slug> không lẫn nhau
    if (await Province.exists({ code: slug })) return { error: "Slug trùng mã một tỉnh/thành" };
    const dup = await Destination.findOne({ slug }).select("_id");
    if (dup && !dup._id.equals(current?._id)) return { error: "Slug đã được dùng" };
    data.slug = slug;
  }

  if (body.province !== undefined) {
    const province = mongoose.isValidObjectId(body.province)
      ? await Province.findById(body.province).select("_id")
      : await Province.findOne({ code: String(body.province).toLowerCase() }).select("_id");
    if (!province) return { error: "Tỉnh/thành không tồn tại" };
    data.province = province._id;
  }

  if (body.status !== undefined) {
    if (!DESTINATION_STATUS.includes(body.status)) return { error: "Trạng thái không hợp lệ" };
    data.status = body.status;
  }

  if (!current && (!data.name || !data.slug || !data.province)) {
    return { error: "Tên, slug và tỉnh/thành là bắt buộc" };
  }
  return { data };
};

/** GET /admin/destinations?province=&status=&search= */
export const adminGetDestinations = async (req, res) => {
  try {
    const { province, status, search } = req.query;
    const query = {};
    if (province) {
      const p = mongoose.isValidObjectId(province)
        ? { _id: province }
        : { code: String(province).toLowerCase() };
      const doc = await Province.findOne(p).select("_id");
      if (!doc) return successResponse(res, []);
      query.province = doc._id;
    }
    if (status && DESTINATION_STATUS.includes(status)) query.status = status;
    if (search?.trim()) {
      const pattern = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.$or = [{ name: { $regex: pattern, $options: "i" } }, { slug: { $regex: pattern, $options: "i" } }];
    }

    const destinations = await Destination.find(query)
      .populate("province", "code name isActive")
      .sort({ updatedAt: -1 })
      .lean();

    // Số bài viết / dịch vụ gắn với từng điểm đến (để admin biết trước khi xoá)
    const ids = destinations.map((d) => d._id);
    const [postCounts, serviceCounts] = await Promise.all([
      postModel.aggregate([{ $match: { destination: { $in: ids } } }, { $group: { _id: "$destination", n: { $sum: 1 } } }]),
      serviceModel.aggregate([{ $match: { destination: { $in: ids } } }, { $group: { _id: "$destination", n: { $sum: 1 } } }]),
    ]);
    const toMap = (rows) => new Map(rows.map((r) => [String(r._id), r.n]));
    const pc = toMap(postCounts);
    const sc = toMap(serviceCounts);

    return successResponse(
      res,
      destinations.map((d) => ({
        ...d,
        postCount: pc.get(String(d._id)) ?? 0,
        serviceCount: sc.get(String(d._id)) ?? 0,
      })),
    );
  } catch (error) {
    console.error("Error at adminGetDestinations:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách điểm đến", 500, error);
  }
};

/** POST /admin/destinations (multipart: bannerImage, galleryImages[]) */
export const adminCreateDestination = async (req, res) => {
  try {
    const { data, error } = await validateDestinationBody(req.body);
    if (error) return errorResponse(res, error, 400);

    const bannerFile = req.files?.bannerImage?.[0];
    const galleryFiles = req.files?.galleryImages || [];
    if (bannerFile) data.banner = (await uploadToCloudinary(bannerFile.buffer, CLOUD_FOLDER)).secure_url;
    if (galleryFiles.length) {
      const uploads = await Promise.all(galleryFiles.map((f) => uploadToCloudinary(f.buffer, CLOUD_FOLDER)));
      data.gallery = uploads.map((u) => u.secure_url);
    }

    const destination = await Destination.create(data);
    await destination.populate("province", "code name isActive");
    return successResponse(res, destination, "Tạo điểm đến thành công", 201);
  } catch (error) {
    console.error("Error at adminCreateDestination:", error);
    if (error.code === 11000) return errorResponse(res, "Slug đã được dùng", 400);
    return errorResponse(res, "Lỗi khi tạo điểm đến", 500, error);
  }
};

/**
 * PUT /admin/destinations/:id (multipart)
 * - bannerImage: thay banner
 * - galleryImages: thêm ảnh vào gallery
 * - keepGallery: (JSON array URL hoặc lặp field) danh sách ảnh cũ giữ lại; không gửi = giữ hết
 */
export const adminUpdateDestination = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return errorResponse(res, "Không tìm thấy điểm đến", 404);
    const destination = await Destination.findById(req.params.id);
    if (!destination) return errorResponse(res, "Không tìm thấy điểm đến", 404);

    const { data, error } = await validateDestinationBody(req.body, destination);
    if (error) return errorResponse(res, error, 400);

    // Đổi tỉnh khi đã có bài viết/dịch vụ gắn vào sẽ làm lệch cặp (tỉnh, điểm đến) của chúng
    if (data.province && !data.province.equals(destination.province)) {
      const usage = await countDestinationUsage(destination._id);
      if (usage.posts || usage.services) {
        return errorResponse(
          res,
          `Không thể đổi tỉnh: đang có ${usage.posts} bài viết và ${usage.services} dịch vụ gắn với điểm đến này`,
          409,
        );
      }
    }

    const removedImages = [];
    const bannerFile = req.files?.bannerImage?.[0];
    if (bannerFile) {
      if (destination.banner) removedImages.push(destination.banner);
      data.banner = (await uploadToCloudinary(bannerFile.buffer, CLOUD_FOLDER)).secure_url;
    }

    let gallery = destination.gallery || [];
    if (req.body.keepGallery !== undefined) {
      let keep = req.body.keepGallery;
      if (typeof keep === "string") {
        try {
          keep = JSON.parse(keep);
        } catch {
          keep = [keep];
        }
      }
      keep = new Set((Array.isArray(keep) ? keep : [keep]).filter(Boolean));
      removedImages.push(...gallery.filter((url) => !keep.has(url)));
      gallery = gallery.filter((url) => keep.has(url));
    }
    const galleryFiles = req.files?.galleryImages || [];
    if (galleryFiles.length) {
      const uploads = await Promise.all(galleryFiles.map((f) => uploadToCloudinary(f.buffer, CLOUD_FOLDER)));
      gallery = [...gallery, ...uploads.map((u) => u.secure_url)];
    }
    data.gallery = gallery;

    destination.set(data);
    await destination.save();
    await destination.populate("province", "code name isActive");

    for (const url of removedImages) {
      const publicId = getPublicIdFromUrl(url);
      if (publicId) deleteFromCloudinary(publicId).catch(() => {});
    }

    return successResponse(res, destination, "Cập nhật điểm đến thành công");
  } catch (error) {
    console.error("Error at adminUpdateDestination:", error);
    if (error.code === 11000) return errorResponse(res, "Slug đã được dùng", 400);
    return errorResponse(res, "Lỗi khi cập nhật điểm đến", 500, error);
  }
};

/** DELETE /admin/destinations/:id — chặn nếu còn bài viết/dịch vụ tham chiếu. */
export const adminDeleteDestination = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return errorResponse(res, "Không tìm thấy điểm đến", 404);
    const destination = await Destination.findById(req.params.id);
    if (!destination) return errorResponse(res, "Không tìm thấy điểm đến", 404);

    const usage = await countDestinationUsage(destination._id);
    if (usage.posts || usage.services) {
      return errorResponse(
        res,
        `Không thể xoá: đang có ${usage.posts} bài viết và ${usage.services} dịch vụ gắn với điểm đến này. Hãy chuyển chúng sang điểm đến khác hoặc chuyển điểm đến về nháp.`,
        409,
      );
    }

    await destination.deleteOne();
    for (const url of [destination.banner, ...(destination.gallery || [])].filter(Boolean)) {
      const publicId = getPublicIdFromUrl(url);
      if (publicId) deleteFromCloudinary(publicId).catch(() => {});
    }
    return successResponse(res, null, "Đã xoá điểm đến");
  } catch (error) {
    console.error("Error at adminDeleteDestination:", error);
    return errorResponse(res, "Lỗi khi xoá điểm đến", 500, error);
  }
};
