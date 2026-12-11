import mongoose from "mongoose";
import Province from "../province/province.model.js";
import Destination from "./destination.model.js";

/** Lỗi do dữ liệu tỉnh/điểm đến client gửi lên không hợp lệ (trả 400). */
export class LocationError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = "LocationError";
    this.statusCode = statusCode;
  }
}

const isBlank = (v) => v === undefined || v === null || v === "" || v === "null";

// id hoặc mã tỉnh (code)
const findProvince = (value) =>
  mongoose.isValidObjectId(value)
    ? Province.findById(value)
    : Province.findOne({ code: String(value).toLowerCase() });

// id hoặc slug điểm đến
const findDestination = (value) =>
  mongoose.isValidObjectId(value)
    ? Destination.findById(value)
    : Destination.findOne({ slug: String(value).toLowerCase() });

/**
 * Chuẩn hoá cặp (tỉnh, điểm đến) cho post/service.
 *
 * - `province`: id hoặc mã tỉnh. Bắt buộc, trừ khi suy ra được từ điểm đến.
 * - `destination`: id hoặc slug, tuỳ chọn; nếu có phải thuộc đúng tỉnh.
 * - `publicOnly`: partner chỉ được chọn tỉnh đang bật và điểm đến đã publish;
 *   admin thì chọn được tất cả.
 *
 * Tương thích frontend cũ (trước khi tách): giá trị `destination` gửi lên thực chất là id
 * tỉnh. Nếu không thấy điểm đến nhưng thấy tỉnh và chưa có `province`, coi như đó là tỉnh.
 *
 * @returns {Promise<{ province: ObjectId, destination: ObjectId | null }>}
 */
export async function resolveLocation({ province, destination }, { publicOnly = false } = {}) {
  let provinceDoc = null;
  let destinationDoc = null;

  if (!isBlank(destination)) {
    destinationDoc = await findDestination(destination);
    if (!destinationDoc && isBlank(province)) {
      provinceDoc = await findProvince(destination); // legacy: "destination" là tỉnh
    }
    if (!destinationDoc && !provinceDoc) throw new LocationError("Điểm đến không tồn tại");
    if (destinationDoc && publicOnly && destinationDoc.status !== "published") {
      throw new LocationError("Điểm đến chưa được công bố");
    }
  }

  if (!isBlank(province)) {
    provinceDoc = await findProvince(province);
    if (!provinceDoc) throw new LocationError("Tỉnh/thành không tồn tại");
  } else if (!provinceDoc && destinationDoc) {
    provinceDoc = await Province.findById(destinationDoc.province);
  }

  if (!provinceDoc) throw new LocationError("Vui lòng chọn tỉnh/thành");
  if (publicOnly && provinceDoc.isActive === false) {
    throw new LocationError("Tỉnh/thành này đang tạm ẩn");
  }
  if (destinationDoc && !destinationDoc.province.equals(provinceDoc._id)) {
    throw new LocationError("Điểm đến không thuộc tỉnh/thành đã chọn");
  }

  return { province: provinceDoc._id, destination: destinationDoc?._id ?? null };
}

/**
 * Dùng khi cập nhật: chỉ xử lý nếu body có gửi `province`/`destination`
 * (hoặc `destinationId` của frontend cũ). Đổi tỉnh mà không gửi điểm đến thì
 * điểm đến cũ bị bỏ (vì nó thuộc tỉnh cũ).
 *
 * @returns {Promise<null | { province, destination }>} null nếu không đổi vị trí
 */
export async function resolveLocationUpdate(body, current, options) {
  const province = body.province ?? body.destinationId;
  const hasProvince = province !== undefined;
  const hasDestination = body.destination !== undefined;
  if (!hasProvince && !hasDestination) return null;

  const provinceChanged = hasProvince && String(province) !== String(current.province);
  const input = {
    // Chỉ gửi destination (kể cả kiểu legacy là id tỉnh) -> để resolveLocation tự suy ra tỉnh
    province: hasProvince ? province : hasDestination && !isBlank(body.destination) ? undefined : current.province,
    destination: hasDestination ? body.destination : provinceChanged ? null : current.destination,
  };

  // Giữ nguyên vị trí cũ thì không bắt kiểm tra "đang bật/đã publish" lại:
  // partner sửa tiêu đề bài viết ở tỉnh vừa bị ẩn vẫn phải lưu được.
  const resolved = await resolveLocation(input);
  const unchanged =
    resolved.province.equals(current.province) &&
    String(resolved.destination ?? "") === String(current.destination ?? "");
  if (unchanged || !options?.publicOnly) return resolved;
  return resolveLocation(input, options);
}

/** Đếm post/service đang tham chiếu một điểm đến (chặn xoá). */
export async function countDestinationUsage(destinationId) {
  const [posts, services] = await Promise.all([
    mongoose.model("Post").countDocuments({ destination: destinationId }),
    mongoose.model("Service").countDocuments({ destination: destinationId }),
  ]);
  return { posts, services };
}
