import {
  deletePostImages,
  uploadGalleryImages,
  uploadToCloudinary,
} from "../../middlewares/uploadMiddleware.js";

/**
 * Dựng banner + gallery cho bài viết từ request multipart.
 *
 * Body (FormData) mà TextEditorModal gửi:
 * - bannerImage (file), bannerTitle, bannerAlt
 * - galleryImages (file[]) + galleryAlts (string[] theo cùng thứ tự)
 * - existingGallery: JSON string [{ image, alt }] — ảnh cũ muốn giữ (chỉ khi sửa)
 *
 * @param {import("express").Request} req
 * @param {{ folder: string, current?: object }} options
 *   current: bài viết đang sửa (bỏ trống khi tạo mới)
 */
export const buildPostMedia = async (req, { folder, current }) => {
  const { bannerTitle, bannerAlt, existingGallery, galleryAlts } = req.body;
  const files = req.files || {};

  // Banner: giữ ảnh cũ nếu không upload ảnh mới
  const banner = {
    title: bannerTitle ?? current?.banner?.title ?? "",
    alt: bannerAlt ?? current?.banner?.alt ?? "",
    image: current?.banner?.image ?? "",
  };
  if (files.bannerImage?.[0]) {
    const result = await uploadToCloudinary(
      files.bannerImage[0].buffer,
      `${folder}/banners`,
    );
    banner.image = result.secure_url;
  }

  // Gallery: chỉ giữ ảnh cũ thật sự thuộc bài viết (không tin URL tùy ý từ client)
  let gallery = [];
  if (current) {
    const currentImages = new Set((current.gallery || []).map((g) => g.image));
    const kept = parseGallery(existingGallery);
    gallery = kept === null
      ? (current.gallery || []).map((g) => ({ image: g.image, alt: g.alt }))
      : kept.filter((g) => currentImages.has(g.image));
  }

  const uploaded = await uploadGalleryImages(
    files.galleryImages,
    galleryAlts,
    `${folder}/gallery`,
  );

  return { banner, gallery: [...gallery, ...uploaded] };
};

// Sau khi lưu bài đã sửa: xóa trên Cloudinary những ảnh không còn dùng
// (banner bị thay, ảnh gallery bị bỏ). Không chặn response nếu xóa lỗi.
export const cleanupReplacedImages = (oldPost, media) => {
  const stillUsed = new Set([
    media.banner.image,
    ...media.gallery.map((g) => g.image),
  ]);
  const orphan = {
    banner: stillUsed.has(oldPost.banner?.image) ? undefined : oldPost.banner,
    gallery: (oldPost.gallery || []).filter((g) => !stillUsed.has(g.image)),
  };
  return deletePostImages(orphan).catch((err) =>
    console.error("Cleanup images error:", err),
  );
};

// Trả null nếu client không gửi existingGallery (= giữ nguyên gallery cũ).
const parseGallery = (raw) => {
  if (raw === undefined) return null;
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((g) => g && typeof g.image === "string")
      .map((g) => ({ image: g.image, alt: typeof g.alt === "string" ? g.alt : "" }));
  } catch {
    return [];
  }
};
