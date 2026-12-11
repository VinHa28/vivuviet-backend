import express from "express";
import { adminOnly, protect } from "../../middlewares/authMiddleware.js";
import {
  adminGetServices,
  approvePartner,
  createPost,
  deletePost,
  getAdminStats,
  getAllPartners,
  getAllPosts,
  getPartnerDetails,
  getProvinces,
  updateProvince,
  updateProvinceBanner,
  updatePost,
  updatePostStatus,
  updateServiceFlags,
  updateServiceStatus,
} from "./admin.controller.js";
import { loginAdmin } from "../auth/auth.controller.js";
import { getAllUsers } from "../user/user.controller.js";
import {
  adminCreateDestination,
  adminDeleteDestination,
  adminGetDestinations,
  adminUpdateDestination,
} from "../destination/destination.controller.js";
import { upload } from "../../middlewares/uploadMiddleware.js";
import {
  validatePartnerUpdate,
  validateServiceUpdate,
} from "../../middlewares/validationMiddleware.js";

const router = express.Router();

const uploadFields = upload.fields([
  { name: "bannerImage", maxCount: 1 },
  { name: "galleryImages", maxCount: 10 },
]);

// Public: đăng nhập admin. Mọi route phía dưới đều cần token admin.
router.post("/login", loginAdmin);
router.use(protect, adminOnly);

router.get("/stats", getAdminStats);

// Services
router.get("/services", adminGetServices);
router.patch("/services/:id/status", validateServiceUpdate, updateServiceStatus);
router.patch("/services/:id/flags", updateServiceFlags);

// Users/Partners
router.get("/partners", getAllPartners);
router.get("/partners/:id", getPartnerDetails);
router.get("/users", getAllUsers);
router.patch(
  "/partners/update-status/:userId",
  validatePartnerUpdate,
  approvePartner,
);

// Posts
router.get("/posts", getAllPosts);
router.post("/posts", uploadFields, createPost);
router.put("/posts/:id", uploadFields, updatePost);
router.delete("/posts/:id", deletePost);
router.patch("/posts/:id/status", updatePostStatus);

// Provinces (34 tỉnh, không tạo/xoá)
router.get("/provinces", getProvinces);
router.patch("/provinces/:code", updateProvince);
router.put("/provinces/:code/banner", upload.single("bannerImage"), updateProvinceBanner);

// Destinations (điểm đến thuộc tỉnh)
router.get("/destinations", adminGetDestinations);
router.post("/destinations", uploadFields, adminCreateDestination);
router.put("/destinations/:id", uploadFields, adminUpdateDestination);
router.delete("/destinations/:id", adminDeleteDestination);

export default router;
