import mongoose from "mongoose";

export const DESTINATION_STATUS = ["draft", "published"];

/**
 * Điểm đến du lịch (Phú Quốc, Hạ Long, Sa Pa...) thuộc một tỉnh.
 * Admin tạo/sửa; chỉ điểm đến `published` của tỉnh đang bật mới hiện ra ngoài.
 */
const destinationSchema = new mongoose.Schema(
  {
    province: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Province",
      required: true,
      index: true,
    },
    // slug dùng trong URL (/diem-den/<slug>); không được trùng mã tỉnh
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    shortDescription: String,
    banner: String,
    gallery: [String],
    status: { type: String, enum: DESTINATION_STATUS, default: "draft" },
  },
  { timestamps: true },
);

export default mongoose.model("Destination", destinationSchema, "destinations");
