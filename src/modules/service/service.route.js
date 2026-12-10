import express from "express";
import {
  activePartnerOnly,
  protect,
} from "../../middlewares/authMiddleware.js";
import {
  createPartnerService,
  deleteService,
  getAllServices,
  getPartnerServices,
  getServiceById,
  updatePartnerService,
} from "./service.controller.js";
import { upload } from "../../middlewares/uploadMiddleware.js";

const router = express.Router();

// Public
router.get("/", getAllServices);

// Partner — `/my-services` phải đứng trước `/:id`
router.get("/my-services", protect, getPartnerServices);
router.post(
  "/",
  protect,
  activePartnerOnly,
  upload.single("image"),
  createPartnerService,
);
router.put(
  "/:id",
  protect,
  activePartnerOnly,
  upload.single("image"),
  updatePartnerService,
);
router.delete("/:id", protect, deleteService);

router.get("/:id", getServiceById);

export default router;
