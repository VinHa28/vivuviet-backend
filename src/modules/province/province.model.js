import mongoose from "mongoose";

/**
 * Tỉnh/thành (34 tỉnh) — dữ liệu tham chiếu, tạo bằng script seed, không tạo/xóa qua API.
 * Trước đây collection này tên là `destinations`; script
 * `src/scripts/migrate-province-destination.js` đổi tên và giữ nguyên `_id`.
 */
const provinceSchema = new mongoose.Schema(
  {
    // slug dùng trong URL công khai (/destinations/<code>), không đổi sau khi tạo
    code: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    shortDescription: String,
    gallery: [String],
    banner: String,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export default mongoose.model("Province", provinceSchema, "provinces");
