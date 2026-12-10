import express from "express";
import {
  getPartnerDashboardData,
  getPartnersPremium,
  updateMyProfile,
} from "./user.controller.js";
import { protect } from "../../middlewares/authMiddleware.js";
import { upload } from "../../middlewares/uploadMiddleware.js";

const router = express.Router();

router.get("/premium", getPartnersPremium);
router.get("/profiles", protect, getPartnerDashboardData);
router.put("/profile", protect, upload.single("logo"), updateMyProfile);

export default router;
