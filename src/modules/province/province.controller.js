import postModel from "../post/post.model.js";
import serviceModel from "../service/service.model.js";
import Destination from "../destination/destination.model.js";
import Province from "./province.model.js";
import { errorResponse, successResponse } from "../../utils/responseHelper.js";

const PROVINCE_FIELDS = "_id code name shortDescription banner gallery";
const DESTINATION_SUMMARY_FIELDS = "_id slug name shortDescription banner";

/**
 * GET /provinces — tỉnh đang bật, kèm số điểm đến đã publish.
 */
export const getProvinces = async (req, res) => {
  try {
    const [provinces, counts] = await Promise.all([
      Province.find({ isActive: { $ne: false } })
        .select(PROVINCE_FIELDS)
        .sort({ name: 1 }).collation({ locale: "vi" })
        .lean(),
      Destination.aggregate([
        { $match: { status: "published" } },
        { $group: { _id: "$province", count: { $sum: 1 } } },
      ]),
    ]);
    const countById = new Map(counts.map((c) => [String(c._id), c.count]));

    return successResponse(
      res,
      provinces.map((p) => ({ ...p, destinationCount: countById.get(String(p._id)) ?? 0 })),
    );
  } catch (error) {
    console.error("Error at getProvinces:", error);
    return errorResponse(res, "Lỗi khi lấy danh sách tỉnh thành", 500, error);
  }
};

/**
 * GET /provinces/:code — trang tỉnh: thông tin tỉnh, điểm đến đã publish,
 * bài viết đã duyệt và dịch vụ nổi bật.
 * Tỉnh đang ẩn vẫn trả 200 với isActive=false và không kèm nội dung, để
 * frontend hiện "Sắp ra mắt" thay vì 404.
 */
export const getProvinceByCode = async (req, res) => {
  try {
    const province = await Province.findOne({ code: req.params.code.toLowerCase() })
      .select(`${PROVINCE_FIELDS} isActive`)
      .lean();
    if (!province) return errorResponse(res, "Không tìm thấy tỉnh thành", 404);

    if (province.isActive === false) {
      return successResponse(res, {
        _id: province._id,
        code: province.code,
        name: province.name,
        isActive: false,
        destinations: [],
        posts: [],
        recommendedServices: [],
      });
    }

    const [destinations, posts, recommendedServices] = await Promise.all([
      Destination.find({ province: province._id, status: "published" })
        .select(DESTINATION_SUMMARY_FIELDS)
        .sort({ name: 1 }).collation({ locale: "vi" })
        .lean(),
      postModel
        .find({ province: province._id, status: "approved" })
        .select("title banner content gallery relatedArticles destination postedDate createdAt")
        .populate("destination", "slug name")
        .sort({ createdAt: -1 })
        .lean(),
      serviceModel
        .find({
          province: province._id,
          status: "approved",
          $or: [{ isPriority: true }, { isFeatured: true }],
        })
        .select("-pendingUpdates -rejectionReason")
        .populate("partner", "businessName logo partnerTier")
        .limit(5)
        .lean(),
    ]);

    return successResponse(res, { ...province, isActive: true, destinations, posts, recommendedServices });
  } catch (error) {
    console.error("Error at getProvinceByCode:", error);
    return errorResponse(res, "Lỗi khi lấy thông tin tỉnh thành", 500, error);
  }
};
