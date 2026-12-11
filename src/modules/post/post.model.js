import mongoose from "mongoose";
import "../province/province.model.js";
import "../destination/destination.model.js";

const postSchema = new mongoose.Schema(
  {
    // Tỉnh của bài viết. Không đặt required ở schema vì dữ liệu cũ có thể thiếu;
    // controller bắt buộc khi tạo bài mới.
    province: { type: mongoose.Schema.Types.ObjectId, ref: "Province", index: true },
    // Điểm đến (tuỳ chọn) — phải thuộc đúng `province`
    destination: { type: mongoose.Schema.Types.ObjectId, ref: "Destination", index: true },
    title: String,
    content: String,
    banner: {
      title: String,
      image: String,
      alt: String,
    },
    postType: {
      type: String,
      enum: ["partner", "system"],
      required: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: function () {
        return this.postType === "partner";
      },
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    rejectionReason: String,
    postedDate: Date,
    gallery: [
      {
        image: String,
        alt: String,
      },
    ],
    relatedArticles: [],
  },
  { timestamps: true },
);

export default mongoose.model("Post", postSchema, "posts");
