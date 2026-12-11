import express from "express";
import { upload } from "../../middlewares/uploadMiddleware.js";
import {
  activePartnerOnly,
  premiumPartnerOnly,
  protect,
} from "../../middlewares/authMiddleware.js";
import {
  getPartnerPosts,
  partnerCreatePost,
  partnerDeletePost,
  partnerUpdatePost,
} from "./post.controller.js";

const router = express.Router();

const uploadFields = upload.fields([
  { name: "bannerImage", maxCount: 1 },
  { name: "galleryImages", maxCount: 10 },
]);

// Partner premium đã kích hoạt mới được viết bài
const canWritePosts = [protect, activePartnerOnly, premiumPartnerOnly];

router.get("/partner-posts", protect, getPartnerPosts);
router.post("/", ...canWritePosts, uploadFields, partnerCreatePost);
router.put("/:id", ...canWritePosts, uploadFields, partnerUpdatePost);
router.delete("/:id", protect, partnerDeletePost);

export default router;
