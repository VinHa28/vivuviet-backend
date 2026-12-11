import multer from "multer";
import cloudinary from "../config/cloudinaryConfig.js";
import streamifier from "streamifier";
import { getPublicIdFromUrl } from "../utils/cloudinary.js";

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith("image/")) {
    cb(null, true);
  } else {
    cb(new Error("Chỉ cho phép tải lên hình ảnh!"), false);
  }
};

const upload = multer({
  storage: storage,
  limits: { fileSize: 3 * 1024 * 1024 }, // 3MB
  fileFilter: fileFilter,
});

const uploadToCloudinary = (fileBuffer, folderName = "vivuviet_uploads") => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: folderName,
        resource_type: "auto",
      },
      (error, result) => {
        if (result) resolve(result);
        else reject(error);
      },
    );
    streamifier.createReadStream(fileBuffer).pipe(stream);
  });
};

const deleteFromCloudinary = async (publicId) => {
  try {
    const result = await cloudinary.uploader.destroy(publicId);
    return result;
  } catch (error) {
    console.error("Lỗi khi xóa ảnh trên Cloudinary:", error);
    throw error;
  }
};

// FormData gửi 1 giá trị thì multer trả string, nhiều giá trị thì trả mảng.
const toArray = (value) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// Upload ảnh gallery của bài viết; alt lấy theo thứ tự từ field `galleryAlts`.
const uploadGalleryImages = async (files = [], alts, folderName) => {
  const altList = toArray(alts);
  return Promise.all(
    files.map((file, index) =>
      uploadToCloudinary(file.buffer, folderName).then((result) => ({
        image: result.secure_url,
        alt: altList[index] || "",
      })),
    ),
  );
};

// Xóa banner + gallery của bài viết trên Cloudinary. Dùng allSettled để
// một ảnh lỗi (đã bị xóa tay, sai URL...) không chặn việc xóa bài trong DB.
const deletePostImages = async (post) => {
  const urls = [post.banner?.image, ...(post.gallery || []).map((g) => g.image)];
  const publicIds = urls.map(getPublicIdFromUrl).filter(Boolean);
  const results = await Promise.allSettled(
    publicIds.map((id) => cloudinary.uploader.destroy(id)),
  );
  results
    .filter((r) => r.status === "rejected")
    .forEach((r) => console.error("Không xóa được ảnh Cloudinary:", r.reason));
};

export {
  upload,
  uploadToCloudinary,
  deleteFromCloudinary,
  toArray,
  uploadGalleryImages,
  deletePostImages,
};
